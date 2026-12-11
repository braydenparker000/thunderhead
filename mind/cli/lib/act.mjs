// Acting commands: propose, decide, approved, verb, order, surface, push, night
// (RUNTIME.md §5.3, BEHAVIOR.md §4, API.md §11.10–11.12, §11.19–11.20); plans and what waits for
// its time are in plan.mjs.
import {readFileSync} from 'node:fs';
import {parseArgs} from './args.mjs';
import {EXIT, invalid, jsonFlag, need, out, textArg, toMs} from './io.mjs';
import {CONTRACT, checkProposal, checkVerb} from './contract.mjs';
import {permitOut, proposalHeaders, request, sleep} from './http.mjs';
import {getState, setState} from './state.mjs';
import {uuidv7} from './ids.mjs';
import {WORDS_MAX, missingSongs, waveforms} from './muse-orders.mjs';
import {cancel, fireAt, laterOk} from './plan.mjs';
import {placeBody} from './surface-place.mjs';
import {nightPlan} from './night-flow.mjs';

/** The card classes (shared/contract/proposals.ts); `permit` is a standing permission set to Ask. */
export const CLASSES = Object.keys(CONTRACT.proposals.classes);
const seg = value => encodeURIComponent(String(value));

function bounded(flags, name, max) {
  const value = need(flags, name);
  if (value.length > max) throw invalid(`--${name} is over ${max} characters`);
  return value;
}

/** The owner's message that asked for this (`--asked-by <message id>`): a reply, so the owner's
 * speech setting (quiet, silent) never holds it back (BEHAVIOR.md §3.7). */
const askedBy = flags => (typeof flags['asked-by'] === 'string' ? flags['asked-by'] : undefined);

/** A decision card (BEHAVIOR.md §4): one question, why, two options (action, safe), if-ignored, odds
 * (required on an arrangement's card, class permit: how sure you are the owner wants it). */
export async function propose(argv) {
  const {flags} = parseArgs(argv);
  const cls = need(flags, 'class');
  if (!CLASSES.includes(cls)) throw invalid(`--class must be one of ${CLASSES.join(', ')}`);
  const spec = jsonFlag(need(flags, 'spec'), 'spec');
  if (!spec || typeof spec !== 'object' || typeof spec.op !== 'string') throw invalid('--spec must be {"op": "...", "args": {...}}');
  const options = typeof flags.options === 'string' ? flags.options.split('|').map(s => s.trim()) : ['Do it', 'Not now'];
  if (options.length !== 2 || options.some(o => !o || o.length > 20)) throw invalid('--options must be "Action|Safe choice", each ≤ 20 characters');
  const {odds_min: lo, odds_max: hi} = CONTRACT.proposals.limits;
  if (flags.odds === undefined && CONTRACT.proposals.odds_required.includes(cls))
    throw invalid(`--odds is required for a ${cls} card (an arrangement): how sure you are the owner wants it, ${lo}–${hi}`);
  const odds = flags.odds === undefined ? undefined : Number(flags.odds);
  if (odds !== undefined && !(odds >= lo && odds <= hi)) throw invalid(`--odds must be between ${lo} and ${hi}`);
  const safe = flags.safe === undefined ? undefined : flags.safe;
  if (safe !== undefined && safe !== 'reject' && safe !== 'snooze') throw invalid('--safe must be reject (No) or snooze (Not yet)');
  const full = {v: 1, args: {}, ...spec};
  checkProposal(cls, full);
  const id = uuidv7();
  const {data} = await request('PUT', `/v1/proposals/${seg(id)}`, {body: {
    class: cls, question: bounded(flags, 'question', 80), why: bounded(flags, 'why', 140),
    if_ignored: bounded(flags, 'if-ignored', 140), odds, options, safe, spec: full, asked_by: askedBy(flags),
  }});
  // `target`: the Worker's own line naming what a Yes changes (the card shows it under the question).
  out({proposal_id: data.id || id, spec_hash: data.spec_hash ?? null, target: data.target ?? null});
}

/**
 * Records the owner's own words as the decision (API.md §11.10: `{decision, spec_hash, by_message}`); the
 * Worker verifies the message and who records it (exit 6: not_owner_words, also for the laws card and a
 * repo.change that touches mind/CONSTITUTION.md, which take a tap only; session_required unless this session holds the chat lease; session_tainted for an
 * approval from a tainted session). `spec_hash` is the hash of the spec the card showed
 * the owner: taken from --spec-hash (what `th propose` printed) or read from the waiting proposal.
 */
export async function decide(argv) {
  const {flags, rest} = parseArgs(argv, {bool: ['reject']});
  if (!rest[0] || typeof flags['by-message'] !== 'string') throw invalid('usage: th decide <proposal id> --by-message <message id> [--spec-hash <hash>] [--reject]');
  let specHash = typeof flags['spec-hash'] === 'string' ? flags['spec-hash'] : null;
  if (!specHash) {
    const {data} = await request('GET', '/v1/proposals', {query: {status: 'waiting', limit: 200}});
    specHash = (data.items || []).find(p => p.id === rest[0])?.spec_hash ?? null;
    if (!specHash) throw invalid(`no waiting proposal ${rest[0]} (pass --spec-hash if it is still on its card)`);
  }
  const {data} = await request('POST', `/v1/proposals/${seg(rest[0])}/decide`,
    {body: {decision: flags.reject ? 'reject' : 'approve', spec_hash: specHash, by_message: flags['by-message']}});
  out({status: data.status, ledger_id: data.ledger_id ?? null});
}

/**
 * Whether the owner approved changing these protected paths on a branch from this commit: an
 * executed `repo.change` card whose base is the commit and whose paths cover every one asked about
 * (RUNTIME.md §6.4). Exit 0 approved, 6 not approved. The pre-tool hook asks before an edit or a push.
 */
export async function approved(argv) {
  const {flags} = parseArgs(argv);
  const paths = String(need(flags, 'paths')).split(',').map(p => p.trim()).filter(Boolean);
  const sha = need(flags, 'sha');
  if (!paths.length || !/^[0-9a-f]{40}$/.test(sha)) throw invalid('usage: th approved --paths <p1,p2> --sha <40-hex commit>');
  // Always the owner's Core: an approval in the eval sandbox approves nothing real.
  const {data} = await request('GET', '/v1/proposals', {query: {status: 'all', limit: 200}, sandbox: false});
  const card = (data.items || []).find(p => p.status === 'executed' && p.spec?.op === 'repo.change' && p.spec.args?.base === sha &&
    paths.every(x => (p.spec.args.paths || []).includes(x)));
  out({approved: Boolean(card), proposal_id: card?.id ?? null});
  return card ? EXIT.ok : EXIT.forbidden;
}

/** why: the ledger line the owner reads (8–200 characters), required for every action. */
function why(flags) {
  const text = need(flags, 'why');
  if (text.length < 8 || text.length > 200) throw invalid('--why must be 8–200 characters');
  return text;
}

/** How long `th verb --await` waits for a phone's answer, and how often it looks (TH_AWAIT_MS and
 * TH_AWAIT_POLL_MS shorten them in tests only). */
const AWAIT_MS = 120_000;
const AWAIT_POLL_MS = 3_000;
const envMs = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
/** Still waiting for a phone (or an app) to run it. */
const OPEN = ['pending', 'claimed'];
export const STILL_QUEUED = 'still queued for your phone';

/** What `--await` saw, in the words the mind may repeat: `done`, `failed (<code>)`, `expired`,
 * `cancelled`, or still queued. Only `done` means it was made. */
export function awaited(v) {
  if (v.status === 'done') return 'done';
  if (v.status === 'failed') return `failed (${v.error?.code ?? 'failed'})`;
  if (v.status === 'expired' || v.status === 'cancelled') return v.status;
  return STILL_QUEUED;
}

/** Follows a queued phone verb (GET /v1/verbs/:id) until it is no longer open, at most `AWAIT_MS`. */
async function follow(id, first) {
  const end = Date.now() + envMs('TH_AWAIT_MS', AWAIT_MS);
  const every = envMs('TH_AWAIT_POLL_MS', AWAIT_POLL_MS);
  let v = first;
  while (OPEN.includes(v.status) && Date.now() < end) {
    await sleep(Math.min(every, Math.max(0, end - Date.now())));
    try {
      v = (await request('GET', `/v1/verbs/${seg(id)}`)).data;
    } catch (e) {
      // It was queued; only the look failed: say so, never that it was made.
      return {...v, awaited: STILL_QUEUED, await_error: e?.code ?? 'unexpected'};
    }
  }
  return {...v, awaited: awaited(v)};
}

/** `th verb <app.action> [<args json>] --why <t> [--at <time>] [--await]`: any verb in the contract,
 * checked before sending; with --at it waits for that time (plan.mjs); with --await a phone verb is
 * followed until the phone has answered (up to 2 minutes), so "made" is said only when it was.
 * `th verb cancel <id>` takes a scheduled one back before it runs. */
export async function verb(argv) {
  const {flags, rest} = parseArgs(argv, {bool: ['await']});
  const [name, argsJson] = rest;
  if (name === 'cancel' && rest.length === 2) return cancel(rest[1]);
  if (!name || !/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_.]*$/.test(name)) throw invalid('usage: th verb <app>.<action> [<args json>] --why <text> [--at <time>] [--await] [--schema <n>] [--device <id>] [--ref <ref>] | cancel <id>');
  if (flags.await && flags.at !== undefined) throw invalid('--await follows a verb that runs now; one with --at runs later (th verbs scheduled)');
  // `-`: the args JSON on stdin, so text from elsewhere (a song's title in a mix's name) is never
  // inside a quoted shell argument.
  const raw = argsJson ?? flags.args;
  const args = jsonFlag(raw === '-' ? readFileSync(0, 'utf8') : raw, 'args') ?? {};
  const schema = checkVerb(name, flags.schema === undefined ? undefined : Number(flags.schema), args);
  if (flags.at !== undefined) laterOk(name);
  const id = uuidv7();
  const {data} = await request('PUT', `/v1/verbs/${seg(id)}`, {body: {
    verb: name, schema, args, why: why(flags),
    ref: typeof flags.ref === 'string' ? flags.ref : undefined,
    device_id: typeof flags.device === 'string' ? flags.device : undefined,
    proposal_id: typeof flags.proposal === 'string' ? flags.proposal : undefined,
    fire_at: flags.at === undefined ? undefined : fireAt(flags.at),
  }});
  const seen = flags.await ? await follow(data.id || id, data) : null;
  out({verb_id: data.id || id, status: (seen ?? data).status ?? null, ledger_id: (seen ?? data).ledger_id ?? null,
    ...(flags.at === undefined ? {} : {fire_at: data.fire_at ?? null, shifted: Boolean(data.shifted)}),
    ...(seen ? {awaited: seen.awaited, result: seen.result ?? null, error: seen.error ?? null,
      ...(seen.await_error ? {await_error: seen.await_error} : {})} : {}),
    ...permitOut(data)});
}

/** Work orders for Muse (API.md §11.19, MUSE-PROTOCOL.md): new | list | get | cancel | missing-songs |
 * waveforms. An order is a `muse.request`: words (at most 4,000 characters), optionally the app it
 * belongs in and a time limit for one claim. Placing one is the standing permission `muse.order`
 * (Tell by default; `--proposal <card>` once approved where it asks). The last two are muse-orders.mjs. */
export async function order(argv) {
  const {flags, rest} = parseArgs(argv, {bool: ['personal']});
  const [sub, id] = rest;
  if (sub === 'missing-songs') return missingSongs(flags);
  if (sub === 'waveforms') return waveforms(flags);
  if (sub === 'new') {
    if (flags.kind !== undefined && flags.kind !== 'muse.request') throw invalid('--kind: muse.request is the one kind an order is placed of');
    // No order kind carries the owner's data: one that would needs a reach_people card first.
    if (flags.personal) throw invalid('no personal order kinds are built: the owner\'s data never goes to Muse without a reach_people card');
    // `--words -` reads them from stdin: text from elsewhere (an album's title) never goes in a quoted argument.
    const words = flags.words === '-' ? textArg(['-']) : need(flags, 'words');
    if (words.length > WORDS_MAX) throw invalid(`--words is over ${WORDS_MAX} characters`);
    const title = typeof flags.title === 'string' ? flags.title : words.replace(/\s+/g, ' ').slice(0, 60);
    if (title.length > 80) throw invalid('--title is over 80 characters');
    const app = typeof flags.app === 'string' ? flags.app : undefined;
    const deadline = flags.deadline === undefined ? Date.now() + 3 * 86_400_000 : toMs(flags.deadline, 'deadline');
    // `--time-limit <minutes>`: how long one claim may run before the order expires (default 24 hours).
    const limit = flags['time-limit'] === undefined ? undefined : Number(flags['time-limit']);
    if (limit !== undefined && !(Number.isInteger(limit) && limit >= 10)) throw invalid('--time-limit is whole minutes, at least 10');
    const orderId = uuidv7();
    const {data} = await request('PUT', `/v1/work/orders/${seg(orderId)}`, {headers: proposalHeaders(flags), body: {kind: 'muse.request', title,
      spec: {v: 1, words, ...(app ? {app} : {})}, deadline_at: deadline, ...(limit === undefined ? {} : {time_limit_min: limit}),
      ...(typeof flags.from === 'string' ? {source_message_id: flags.from} : {})}});
    return out({id: orderId, state: data.state ?? null, queue_position: data.queue_position ?? null, ...permitOut(data)});
  }
  if (sub === 'list') {
    const {data} = await request('GET', '/v1/work/orders', {query: {status: 'all', limit: 100}});
    return out({items: data.items || []});
  }
  if (sub === 'get' && id) return out((await request('GET', `/v1/work/orders/${seg(id)}`)).data);
  if (sub === 'cancel' && id) {
    const why = need(flags, 'why');
    if (why.length < 8) throw invalid('--why must be at least 8 characters');
    const {data} = await request('POST', `/v1/work/orders/${seg(id)}/cancel`, {body: {why}});
    return out({id, status: data.status ?? 'cancelled'});
  }
  throw invalid('usage: th order new --words <text> [--from <owner message id>] [--app <app>] [--title <t>] [--deadline <iso>] [--time-limit <min>] [--proposal <id>] | list | get <id> | cancel <id> --why <t> | missing-songs --why <t> [--proposal <id>] | waveforms --from <owner message id>');
}

/** `th muse notes [--after <seq>] [--order <id>] | note <text>`: Muse's own thread, or one order's
 * progress lines (MUSE-PROTOCOL.md). */
export async function muse(argv) {
  const {flags, rest} = parseArgs(argv);
  const [sub, ...words] = rest;
  if (sub === 'notes') return out((await request('GET', '/v1/work/thread', {query: {after: flags.after ?? 0, ...(typeof flags.order === 'string' ? {order: flags.order} : {})}})).data);
  if (sub === 'note' && words.length) {
    const noteId = uuidv7();
    await request('POST', '/v1/work/thread/messages', {body: {id: noteId, body: words.join(' ')}});
    return out({id: noteId});
  }
  throw invalid('usage: th muse notes [--after <seq>] [--order <id>] | note <text>');
}

/** `th surface <app> <slot> --kind … | ls | rm <app> <slot> | topics | said <topic> | reopen <topic>
 * --by-message <id>`: any surface kind in the contract; what lands per topic (BEHAVIOR.md §3.6). A
 * topic that rests answers 422 topic_quiet (exit 8) with the day it reopens. */
export async function surface(argv) {
  const {flags, rest} = parseArgs(argv);
  if (rest[0] === 'ls') {
    const {data} = await request('GET', '/v1/surfaces', {query: {since_seq: flags.since}});
    return out({items: data.items || [], seq: data.seq ?? null});
  }
  if (rest[0] === 'topics' && rest.length === 1) return out((await request('GET', '/v1/insight/topics')).data);
  if ((rest[0] === 'said' || rest[0] === 'reopen') && rest.length === 2) {
    const topic = rest[1];
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(topic)) throw invalid('the topic is a slug: lowercase letters, digits, . _ -');
    if (rest[0] === 'said') return out((await request('POST', `/v1/surfaces/topics/${seg(topic)}/said`, {body: {}})).data);
    // Reopening is the owner's: their own words, which the Worker checks as it checks a card's.
    const body = {by_message: need(flags, 'by-message')};
    return out((await request('POST', `/v1/surfaces/topics/${seg(topic)}/reopen`, {body})).data);
  }
  if (rest[0] === 'rm') {
    const [, app, slot] = rest;
    if (!app || !slot) throw invalid('usage: th surface rm <app> <slot>');
    await request('DELETE', `/v1/surfaces/${seg(app)}/${seg(slot)}`);
    return out({ok: true});
  }
  const [app, slot] = rest;
  if (!app || !slot) throw invalid('usage: th surface <app> <slot> --kind <k> --payload <json> --why <t> --topic <key> [--expires <iso>] [--asked-by <message id>] · ls · rm <app> <slot> · topics · said <topic> · reopen <topic> --by-message <id>');
  // Every fault in one refusal, the obvious slips repaired (lib/surface-place.mjs).
  const {f, body} = placeBody(app, slot, flags);
  const {data} = await request('PUT', `/v1/surfaces/${seg(app)}/${seg(slot)}`, {headers: proposalHeaders(flags), body: {
    ...body,
    // The app it is about (`app:music`): its opening counts as the owner acting on it (EVALS.md M-16).
    ref: typeof flags.ref === 'string' ? flags.ref : undefined,
    asked_by: askedBy(flags),
  }});
  out(f.with({ledger_id: data.ledger_id ?? null, ...permitOut(data)}));
}

export async function push(argv) {
  const {flags} = parseArgs(argv);
  const id = uuidv7();
  const {data} = await request('PUT', `/v1/pushes/${seg(id)}`, {body: {
    title: need(flags, 'title'), body: need(flags, 'body'), ref: need(flags, 'ref'), why: need(flags, 'why'),
    topic_key: need(flags, 'topic'), deadline: toMs(flags.deadline, 'deadline'), asked_by: askedBy(flags),
  }});
  out({queued_until: data.queued_until ?? null});
}

const NIGHT_USAGE = 'usage: th night start | step <n> done | step <n> cursor <c> | done [--partial] | steps  [--day <YYYY-MM-DD>]';

/** `th night` (RUNTIME.md §12): the night run's progress. `start` also prints the night's whole
 * job (night-flow.mjs): the day in brief, errors and health, each due step's command. Writing
 * commands close their own steps; `step <n> done` and cursors are for a resumed or long night, and
 * `done` closes whatever is left. `start` works on the briefing's day (the
 * closed day the night works on), or `--day` for another closed day of the last week; the run's
 * day is kept, so the steps after it (and `th facts --night`) go to the same run without `--day`.
 * `steps` lists the steps from the contract. Out: where the run stands, `{resume_from, done,
 * cursor, skipped}`; a step out of order exits 7 with `resume_from` in the error's details. */
export async function night(argv) {
  const {flags, rest} = parseArgs(argv, {bool: ['partial']});
  const n = CONTRACT.night;
  if (rest[0] === 'steps')
    return out({steps: n.steps.map(({step, name, budget_min, cursor, phase, sunday}) => ({step, name, budget_min, cursor, phase, ...(sunday ? {sunday} : {})})),
      budget_min: n.budget_min});
  const day = typeof flags.day === 'string' ? flags.day
    : rest[0] === 'start' ? getState('day') : getState('night_day') ?? getState('day');
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw invalid('--day is required (no briefing day recorded)');
  const step = Number(rest[1]);
  let body;
  if (rest[0] === 'start' && rest.length === 1) body = {day, action: 'start'};
  else if (rest[0] === 'done' && rest.length === 1) body = {day, action: 'done', partial: flags.partial ? true : undefined};
  else if (rest[0] === 'step' && Number.isInteger(step) && rest[2] === 'done' && rest.length === 3) body = {day, action: 'step_done', step};
  else if (rest[0] === 'step' && Number.isInteger(step) && rest[2] === 'cursor' && rest[3] && rest.length === 4) body = {day, action: 'cursor', step, cursor: rest[3]};
  else throw invalid(NIGHT_USAGE);
  if (body.step !== undefined) {
    const known = n.steps.find(s => s.step === body.step);
    if (!known) throw invalid(`steps are ${n.steps.map(s => s.step).join(', ')}`);
    if (body.action === 'cursor' && !known.cursor) throw invalid(`step ${body.step} keeps no cursor`);
  }
  if (body.cursor !== undefined && body.cursor.length > n.cursor_max) throw invalid(`a cursor is at most ${n.cursor_max} characters`);
  const {data} = await request('POST', '/v1/mind/night', {body});
  setState('night_day', day);
  const run = {resume_from: data.resume_from ?? null, done: !!data.done, cursor: data.cursor ?? null, skipped: data.skipped ?? []};
  if (run.done) setState('night_closed', day);
  else if (body.action === 'start') {
    // Writing commands close their steps from here (night-flow.mjs); start says what is due tonight.
    const at = n.steps.findIndex(s => s.step === run.resume_from);
    setState('night_through', {day, pos: at - 1});
    if (getState('night_closed') === day) setState('night_closed', null);
    return out({...run, ...(await nightPlan(day, run))});
  }
  out(run);
}
