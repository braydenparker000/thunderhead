// The fake Worker's other mind-facing routes: notes, taint, files, search, memory, proposals, verbs,
// ledger, surfaces, pushes, work orders, night, ops. Shapes follow docs/engineering/API.md §11.
import {randomUUID, createHash} from 'node:crypto';
import {HttpError, hash} from './fake-worker.mjs';

const ALL = ['chat', 'night', 'reflex'];
const CN = ['chat', 'night'];
const EXECUTORS = ['verb', 'memory.forget', 'memory.apply_batch', 'agents.revoke', 'files.delete', 'ops.restore', 'music.delete_from_catalog', 'permit.allow', 'routine.propose', 'repo.change'];
const ASK_FIRST_VERBS = ['music.delete_playlist', 'files.delete'];
const actorOf = role => `mind:${role}`;

const fileRecord = (id, f) => ({ref: `file:${id}`, name: f.name, type: f.type, bytes: f.bytes.length,
  ...(f.seconds ? {seconds: f.seconds} : {}), ...(f.text ? {text: f.text} : {})});

/** @param {any} ctl the fake's control object */
export function extraRoutes(ctl) {
  const s = ctl.state;
  s.checkins = [];
  const idem = (map, id, body, make) => {
    const h = hash(body);
    if (map.has(id)) { const prev = map.get(id); if (prev.hash !== h) throw new HttpError(409, 'conflict'); return [200, prev.value]; }
    const value = make();
    map.set(id, {hash: h, value});
    return [201, value];
  };
  const refExists = ref => {
    const [kind, id] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)];
    if (kind === 'msg') return s.messages.find(m => m.id === id) || null;
    if (kind === 'day') return {origin: 'worker'};
    return null;
  };
  const tainted = session => s.tainted.has(session);
  /** MEMORY.md §6 M11: the label a write gets; a session that read outside text writes `outside`. */
  const label = (session, source, old = null) =>
    tainted(session) || source === 'inferred' || old?.provenance === 'outside' ? 'outside' : source === 'observed' ? 'observed' : 'owner';
  const noted = session => (tainted(session) ? 'outside' : 'owner');

  function validateAdd(op, i, session) {
    const ev = op.evidence || [];
    if (!ev.length || ev.length > 20 || ev.some(r => !refExists(r))) return {i, reason: 'bad_evidence'};
    if (op.source === 'user' && ev.some(r => refExists(r)?.origin !== 'owner_device')) return {i, reason: 'not_owner_evidence'};
    if (op.kind === 'rule' && op.source !== 'user') return {i, reason: 'rule_needs_owner'};
    if (op.kind === 'rule' && label(session, op.source) === 'outside') return {i, reason: 'outside_rule'};
    if (String(op.text || '').length > 280) return {i, reason: 'too_long'};
    return null;
  }

  return [
    // The senses' fixed questions (API.md §11.14): a test sets s.senseRows (a day's summary) and
    // s.routineRows (the routines, kept with the params asked in s.routinesAsked) to what they answer.
    ['POST', /^\/v1\/senses\/query$/, ALL, ({body}) => {
      const own = ['day_summary', 'routines'].includes(body?.name);
      const other = !own ? ctl.senseQuery?.(body) : null;
      if (other) return [200, other];
      if (!own) throw new HttpError(422, 'validation');
      if (body.name === 'routines') {
        s.routinesAsked = body.params;
        return [200, {rows: s.routineRows ?? [], rows_read: 1}];
      }
      return [200, {rows: s.senseRows ?? [], rows_read: 1}];
    }],
    // The watchdogs (OPERATIONS.md §8.2): a test sets s.watchdogs to the items it needs.
    ['GET', /^\/v1\/ops\/watchdogs$/, ALL, () => [200, {items: s.watchdogs}]],
    ['POST', /^\/v1\/ops\/watchdogs\/([^/]+)\/handled$/, ALL, ({body, params, session}) => {
      const item = s.watchdogs.find(w => w.name === decodeURIComponent(params[0]));
      if (!item) throw new HttpError(404, 'not_found');
      if (item.state !== 'tripped') throw new HttpError(409, 'conflict');
      item.handled = {at: ctl.now(), outcome: body.outcome, note: body.note, session};
      return [200, item];
    }],
    ['POST', /^\/v1\/ops\/watchdogs\/([^/]+)\/drill$/, ['chat'], ({params}) => {
      const item = s.watchdogs.find(w => w.name === decodeURIComponent(params[0]));
      if (!item) throw new HttpError(404, 'not_found');
      if (item.state === 'tripped') throw new HttpError(409, 'conflict');
      Object.assign(item, {state: 'tripped', detail: 'a drill: tripped by hand, nothing is wrong', since: ctl.now(), handled: null});
      return [200, {item, wake_id: 'wake-drill', fired: 'fired'}];
    }],
    ['POST', /^\/v1\/mind\/notes$/, ALL, ({body, session}) => {
      if (!body.id || typeof body.body !== 'string' || body.body.split(/\s+/).filter(Boolean).length > 120) throw new HttpError(422, 'validation');
      if (!s.notes.some(n => n.id === body.id)) s.notes.push({...body, session, at: ctl.now(), provenance: noted(session)});
      return [201, {id: body.id, provenance: s.notes.find(n => n.id === body.id).provenance}];
    }],
    ['POST', /^\/v1\/mind\/taint$/, ALL, ({session, body}) => {
      s.tainted.add(session);
      (s.taintSources ??= new Map()).set(session, [...(s.taintSources.get(session) ?? []), body?.source]);
      return {tainted: true};
    }],
    // Chat files (API.md §11.7): the record answers as a message carries it; the bytes come back
    // only through GET with the caller's token.
    ['PUT', /^\/v1\/files\/([^/]+)$/, ['chat'], ({params, raw, req}) => {
      const sha = createHash('sha256').update(raw).digest('hex');
      if (sha !== req.headers['th-sha256']) throw new HttpError(422, 'validation', 'sha256 mismatch');
      if (raw.length > 25 * 1024 * 1024) throw new HttpError(413, 'too_large');
      const had = s.files.get(params[0]);
      if (had) { if (had.sha !== sha) throw new HttpError(409, 'conflict'); return [200, fileRecord(params[0], had)]; }
      const type = (req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim().toLowerCase();
      const f = {bytes: raw, sha, type, name: decodeURIComponent(req.headers['th-file-name'] || '')};
      s.files.set(params[0], f);
      return [201, fileRecord(params[0], f)];
    }],
    ['GET', /^\/v1\/files\/([^/]+)$/, CN, ({params, query}) => {
      const f = s.files.get(params[0]);
      if (!f) throw new HttpError(404, 'not_found');
      if (query.get('meta') === '1') return fileRecord(params[0], f);
      return {raw: f.bytes, headers: {'Content-Type': f.type, ETag: `"${f.sha}"`}};
    }],
    ['GET', /^\/v1\/search$/, CN, ({query}) => {
      const q = (query.get('q') || '').toLowerCase();
      const sources = (query.get('sources') || query.get('kind') || '').split(',').filter(Boolean);
      if (!q || q.length > 200) throw new HttpError(422, 'validation');
      if (sources.some(x => !['messages', 'facts', 'day_notes', 'library'].includes(x))) throw new HttpError(422, 'validation', 'unknown source');
      const want = x => !sources.length || sources.includes(x);
      const items = [];
      if (want('messages')) for (const m of s.messages) if (m.body.toLowerCase().includes(q)) items.push({source: 'messages', ref: `msg:${m.id}`, snippet: m.body.slice(0, 200), at: m.created_at, score: 1, thread_id: m.thread_id, provenance: m.author === 'owner' ? 'owner' : 'outside'});
      if (want('facts')) for (const f of s.facts) if (!f.superseded_at && f.text.toLowerCase().includes(q)) items.push({source: 'facts', ref: `fact:${f.id}`, snippet: f.text, at: f.recorded_at, score: 2, provenance: f.provenance ?? 'owner'});
      return {items: items.slice(0, Number(query.get('limit')) || 20)};
    }],
    ['POST', /^\/v1\/memory\/ops$/, CN, ({body, role, session}) => {
      const ops = body.ops || [];
      if (!body.batch_id || !ops.length || ops.length > 50) throw new HttpError(422, 'validation');
      // API.md §11.13: each op is validated on its own; valid ops apply, rejected ones are listed;
      // all rejected → 422. A session that read outside text writes, labelled `outside` (M11).
      const rejected = [];
      ops.forEach((op, i) => {
        let reason = null;
        const old = s.facts.find(f => f.id === op.id && !f.superseded_at);
        if (op.op === 'add') reason = validateAdd(op, i, session)?.reason ?? null;
        else if (op.op === 'confirm' || op.op === 'supersede') {
          if (!old) reason = 'unknown_ref';
          else if (op.op === 'supersede' && label(session, op.new?.source ?? old.source, old) === 'outside')
            reason = old.kind === 'rule' ? 'outside_rule' : old.provenance !== 'outside' ? 'outside_supersede' : null;
        } else reason = 'device_only';
        if (reason) rejected.push({i, reason});
      });
      if (rejected.length === ops.length) throw new HttpError(422, 'validation', rejected.map(r => r.reason).join(','));
      const valid = new Set(ops.map((_, i) => i).filter(i => !rejected.some(r => r.i === i)));
      return idem(s.batches, body.batch_id, body, () => {
        const applied = [], proposals = [];
        ops.forEach((op, i) => {
          if (!valid.has(i)) return;
          if (op.op === 'add') {
            if (op.source === 'inferred' && op.sensitivity === 1) { proposals.push({i, proposal_id: randomUUID()}); return; }
            const provenance = label(session, op.source);
            s.facts.push({...op, op: undefined, recorded_at: ctl.now(), superseded_at: null, provenance});
            applied.push({i, fact_id: op.id, ledger_id: ctl.addLedger(actorOf(role), 'memory', `remember ${op.id}`).id, provenance});
          } else if (op.op === 'confirm') {
            const f = s.facts.find(x => x.id === op.id); f.last_confirmed = ctl.now();
            applied.push({i, fact_id: f.id, ledger_id: ctl.addLedger(actorOf(role), 'memory', `confirm ${f.id}`).id, provenance: f.provenance ?? 'owner'});
          } else {
            const old = s.facts.find(x => x.id === op.id);
            const fresh = {kind: old.kind, subject: old.subject, source: old.source, sensitivity: old.sensitivity, ...Object.fromEntries(Object.entries(op.new).filter(([, v]) => v !== undefined))};
            if (old.source === 'user' && fresh.source !== 'user') { proposals.push({i, proposal_id: randomUUID()}); return; }
            old.superseded_at = ctl.now(); old.superseded_by = fresh.id;
            const provenance = label(session, fresh.source, old);
            s.facts.push({...fresh, recorded_at: ctl.now(), superseded_at: null, provenance});
            applied.push({i, fact_id: fresh.id, ledger_id: ctl.addLedger(actorOf(role), 'memory', `supersede ${old.id}`).id, provenance});
          }
        });
        return {applied, proposals, rejected};
      });
    }],
    ['GET', /^\/v1\/memory\/open-threads$/, CN, ({query}) => ({items: [...s.openThreads.values()].filter(t => query.get('status') === 'all' || t.status === 'open')})],
    ['PUT', /^\/v1\/memory\/open-threads\/([^/]+)$/, CN, ({params, body, session}) => {
      if (!body.text || !Array.isArray(body.evidence) || !body.evidence.length) throw new HttpError(422, 'validation');
      const row = {id: params[0], status: 'open', ...body, provenance: noted(session)};
      s.openThreads.set(params[0], row);
      return row;
    }],
    ['PATCH', /^\/v1\/memory\/open-threads\/([^/]+)$/, CN, ({params, body}) => {
      const row = s.openThreads.get(params[0]);
      if (!row) throw new HttpError(404, 'not_found');
      if (!['done', 'dropped'].includes(body.status) || (body.status === 'dropped' && !body.why)) throw new HttpError(422, 'validation');
      return Object.assign(row, {status: body.status, closed_why: body.why ?? null});
    }],
    ['PUT', /^\/v1\/memory\/day-notes\/([^/]+)$/, ['night'], ({params, body, session}) => {
      if (!body.summary || !(body.importance >= 1 && body.importance <= 10)) throw new HttpError(422, 'validation');
      const had = s.dayNotes.get(params[0]);
      if (had?.written_by === 'owner') return {day: params[0], ...had, kept_owner_edit: true};
      const version = (had?.version || 0) + 1;
      s.dayNotes.set(params[0], {...body, version, provenance: noted(session)});
      return {day: params[0], version, provenance: noted(session)};
    }],
    ['PUT', /^\/v1\/memory\/day-notes\/([^/]+)\/voice$/, ['night'], ({params, body}) => {
      const had = s.dayNotes.get(params[0]);
      if (!had) throw new HttpError(404, 'not_found');
      if (!body.line || body.line.length > 200) throw new HttpError(422, 'validation');
      had.voice = body.line;
      return {day: params[0], voice: body.line};
    }],
    // The night's input as the Worker gives it: counts, then pages after an opaque cursor
    // (`s.dayPage` rows a page, 200 unless a test makes it smaller).
    ['GET', /^\/v1\/mind\/day\/([^/]+)$/, ['night'], ({params, query}) => {
      const part = query.get('part');
      const by = a => s.messages.filter(m => m.author === a).length;
      if (part === 'stats') return {day: params[0], from: 0, to: 1, messages: s.messages.length, owner: by('owner'), mind: by('mind'),
        system: by('system'), muse: by('muse'), ledger: s.ledger.length, notes: s.notes.length};
      const rows = {messages: s.messages, ledger: s.ledger, notes: s.notes}[part];
      if (!rows) throw new HttpError(422, 'validation');
      const size = Math.min(Number(query.get('limit')) || 200, s.dayPage ?? 200);
      const start = query.get('cursor') ? Number(query.get('cursor').slice(1)) : 0;
      return {items: rows.slice(start, start + size), next: start + size < rows.length ? `c${start + size}` : null};
    }],
    // A check-in's message and end (backend areas/mind/checkin-session.ts): recorded as sent.
    ['POST', /^\/v1\/mind\/checkin$/, ['night'], ({body, session}) => {
      s.checkins.push({session, ...body});
      return body.action === 'say' ? {message_id: body.id, thread_id: 't-today'} : {outcome: body.nothing ? 'nothing' : 'said', slot: '12:30'};
    }],
    // The run record: steps in the list's order (5, health, before 12, the report; 11, the songs,
    // between 9 and 10; 409 with resume_from), 8 and 9 skipped as not built and not Sunday, a cursor
    // for step 4, `through` closing every open step up to its own, done closing the rest (as done; with
    // --partial, as cut) at 14, past every step's number. Every call is kept in `nightCalls`.
    ['POST', /^\/v1\/mind\/night$/, ['night'], ({body}) => {
      const ORDER = [1, 2, 3, 4, 7, 13, 5, 12, 6, 8, 9, 11, 10];
      const SKIP = [8, 9];
      const pos = n => (ORDER.includes(n) ? ORDER.indexOf(n) : ORDER.length);
      const run = s.night.get(body.day) || {resume: 1, done: false, cursors: {}, skipped: [], closed: []};
      (s.nightCalls ??= []).push(body);
      const answer = () => ({resume_from: run.resume, done: run.done, cursor: run.cursors[run.resume] ?? null, skipped: [...run.skipped].sort((a, b) => a - b)});
      const advance = () => {
        run.closed.push(run.resume);
        run.resume = ORDER[pos(run.resume) + 1];
        while (SKIP.includes(run.resume)) { run.skipped.push(run.resume); run.resume = ORDER[pos(run.resume) + 1]; }
      };
      s.night.set(body.day, run);
      if (run.done) return answer();
      if (body.action === 'through' && (body.step === 10 || !ORDER.includes(body.step))) throw new HttpError(422, 'validation', 'step');
      if ((body.action === 'step_done' || body.action === 'cursor') && pos(body.step) > pos(run.resume))
        throw new HttpError(409, 'conflict', 'a step out of order', {resume_from: run.resume});
      if (body.action === 'step_done' && body.step === run.resume) advance();
      if (body.action === 'through') while (pos(run.resume) <= pos(body.step)) advance();
      if (body.action === 'cursor' && body.step === run.resume) run.cursors[body.step] = body.cursor;
      if (body.action === 'done') {
        for (const n of ORDER.slice(pos(run.resume), pos(10))) {
          if (SKIP.includes(n) || body.partial) { if (!run.skipped.includes(n)) run.skipped.push(n); } else run.closed.push(n);
        }
        run.closed.push(10);
        run.resume = 14;
        run.done = true;
      }
      return answer();
    }],
    ['PUT', /^\/v1\/proposals\/([^/]+)$/, ALL, ({params, body, role}) => {
      // An arrangement's card (class permit) carries odds, 0.05–0.95 (BEHAVIOR.md §4).
      if ((body.class === 'permit' || body.class === 'routine') && !(body.odds >= 0.05 && body.odds <= 0.95)) throw new HttpError(422, 'validation', 'odds', [{path: 'odds', issue: 'required on a permit card'}]);
      const ok = ['delete', 'money', 'access', 'reach_people', 'permit', 'routine', 'memory_big'].includes(body.class) && body.question?.length <= 80 &&
        body.why?.length <= 140 && body.if_ignored && Array.isArray(body.options) && body.options.length === 2 && EXECUTORS.includes(body.spec?.op);
      if (!ok) throw new HttpError(422, 'validation', 'card');
      if (!s.proposals.has(params[0]) && [...s.proposals.values()].filter(p => p.value.status === 'waiting').length >= 10) throw new HttpError(409, 'decision_budget');
      return idem(s.proposals, params[0], body, () => ({id: params[0], ...body, created_by: actorOf(role), created_at: ctl.now(), seq: ++s.seq, spec_hash: hash(body.spec), status: 'waiting'}));
    }],
    ['POST', /^\/v1\/proposals\/([^/]+)\/cancel$/, ALL, ({params}) => {
      const p = s.proposals.get(params[0])?.value;
      if (!p) throw new HttpError(404, 'not_found');
      if (p.status !== 'waiting') throw new HttpError(409, 'already_decided');
      p.status = 'cancelled';
      return {status: 'cancelled'};
    }],
    // Routines (API.md §11.11): what a test put in `state.routines`; the mind switches one off only.
    ['GET', /^\/v1\/routines$/, CN, () => ({items: [...(s.routines ??= new Map()).values()]})],
    ['POST', /^\/v1\/routines\/([^/]+)\/switch$/, CN, ({params, body}) => {
      const r = (s.routines ??= new Map()).get(params[0]);
      if (!r) throw new HttpError(404, 'not_found');
      if (body.on) throw new HttpError(403, 'forbidden', 'only the owner switches a routine on');
      r.on = false;
      return r;
    }],
    ['GET', /^\/v1\/proposals$/, ALL, ({query}) => ({items: [...s.proposals.values()].map(p => p.value)
      .filter(p => query.get('status') === 'all' || p.status === (query.get('status') || 'waiting')), next: null})],
    ['POST', /^\/v1\/proposals\/([^/]+)\/decide$/, ['chat'], ({params, body}) => {
      const p = s.proposals.get(params[0])?.value;
      if (!p) throw new HttpError(404, 'not_found');
      if (!body.by_message) throw new HttpError(422, 'validation', 'by_message is required from mind:chat');
      if (p.status !== 'waiting') throw new HttpError(409, 'already_decided');
      if (body.spec_hash !== p.spec_hash) throw new HttpError(409, 'spec_mismatch');
      const m = s.messages.find(x => x.id === body.by_message);
      if (!m || m.origin !== 'owner_device' || m.seq < p.seq) throw new HttpError(403, 'not_owner_words');
      // An ask-first card or a repo.change takes only the owner's newest message (decide.ts needsLatest);
      // a card outside the ask-first classes takes any of the owner's device messages after it.
      const newest = s.messages.filter(x => x.author === 'owner').reduce((a, x) => (!a || x.seq > a.seq ? x : a), null);
      if ((p.class !== 'memory_big' || p.spec?.op === 'repo.change') && newest?.id !== m.id) throw new HttpError(403, 'not_owner_words');
      // The laws take a tap only: the laws pin, and a repo.change that touches mind/CONSTITUTION.md.
      if (p.spec?.op === 'laws.pin' || (p.spec?.op === 'repo.change' && p.spec.args?.paths?.includes('mind/CONSTITUTION.md'))) throw new HttpError(403, 'not_owner_words');
      // A repo.change runs in Core at approval, so it comes back executed (decide.ts).
      const yes = p.spec?.op === 'repo.change' ? 'executed' : 'approved';
      Object.assign(p, {status: body.decision === 'reject' ? 'rejected' : yes, decided_via: 'words', decided_message_id: m.id});
      return {status: p.status, ledger_id: ctl.addLedger('owner', 'proposal', `decide ${p.id}`, `msg:${m.id}`, {proposal_id: p.id}).id};
    }],
    ['PUT', /^\/v1\/verbs\/([^/]+)$/, CN, ({params, body, role}) => {
      if (typeof body.why !== 'string' || body.why.length < 8 || body.why.length > 200) throw new HttpError(422, 'validation', 'why');
      if (ASK_FIRST_VERBS.includes(body.verb) && s.proposals.get(body.proposal_id)?.value.status !== 'approved') throw new HttpError(403, 'proposal_required');
      // The watches run in the Worker, done at once (fake-watches.mjs).
      if (String(body.verb).startsWith('watch.')) return ctl.watchVerb(params[0], body, actorOf(role));
      // Later (API.md §11.11): a scheduled row with no ledger row; at most 20 wait.
      if (body.fire_at !== undefined) {
        if ([...s.verbs.values()].filter(v => v.value.status === 'scheduled').length >= 20) throw new HttpError(429, 'too_many_scheduled');
        const fire = Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(body.fire_at) ? body.fire_at : `${body.fire_at}Z`);
        return idem(s.verbs, params[0], body, () => ({id: params[0], ...body, actor: actorOf(role), status: 'scheduled', fire_at: fire, shifted: false, ledger_id: null}));
      }
      return idem(s.verbs, params[0], body, () => ({id: params[0], ...body, actor: actorOf(role), status: 'pending', ledger_id: ctl.addLedger(actorOf(role), 'verb', body.verb).id}));
    }],
    ['POST', /^\/v1\/verbs\/plan$/, CN, ({body, role}) => {
      if (!Array.isArray(body.steps) || body.steps.length < 2 || body.steps.length > 8 || !body.what) throw new HttpError(422, 'validation', 'steps');
      if (s.verbs.has(body.id) && s.verbs.get(body.id).value.verb !== 'plan.run') throw new HttpError(409, 'conflict');
      const [code, plan] = idem(s.verbs, body.id, body, () => {
        const later = body.fire_at !== undefined;
        const steps = body.steps.map(st => ({verb: st.verb, schema: st.schema, verb_id: later ? null : randomUUID(), status: later ? null : 'done', ledger_id: later ? null : ctl.addLedger(actorOf(role), 'verb', `${st.verb} done`, `plan:${body.id}`).id}));
        return {id: body.id, verb: 'plan.run', args: {what: body.what, steps: body.steps}, actor: actorOf(role), status: later ? 'scheduled' : 'done', what: body.what, why: body.why,
          fire_at: later ? Date.parse(body.fire_at) : null, steps, ledger_id: later ? null : ctl.addLedger(actorOf(role), 'plan', body.what).id, error: null,
          permit: {action: 'plan.run', class: 'music', position: 'quiet'}, ...(later ? {shifted: false} : {})};
      });
      return [code, plan];
    }],
    ['GET', /^\/v1\/verbs\/scheduled$/, CN, () => ({items: [...s.verbs.values()].map(v => v.value).filter(v => v.status === 'scheduled')
      .sort((a, b) => a.fire_at - b.fire_at).map(v => ({id: v.id, verb: v.verb, args: v.args, fire_at: v.fire_at, status: v.status, created_at: 0}))})],
    // One verb as it stands (after `scheduled`, which is not an id); `ctl.onVerbRead` lets a test move it on.
    ['GET', /^\/v1\/verbs\/([^/]+)$/, CN, ({params}) => {
      const v = s.verbs.get(params[0])?.value;
      if (!v) throw new HttpError(404, 'not_found');
      ctl.onVerbRead?.(v);
      return {result: null, error: null, ...v};
    }],
    ['POST', /^\/v1\/verbs\/([^/]+)\/cancel$/, CN, ({params, role}) => {
      const v = s.verbs.get(params[0])?.value;
      if (!v) throw new HttpError(404, 'not_found');
      if (v.actor !== actorOf(role)) throw new HttpError(403, 'forbidden');
      if (v.status !== 'scheduled' && v.status !== 'cancelled') throw new HttpError(409, 'already_decided');
      v.status = 'cancelled';
      return {id: v.id, verb: v.verb, status: v.status};
    }],
    ['GET', /^\/v1\/ledger$/, ALL, ({query}) => {
      const since = Number(query.get('since')) || 0, kind = query.get('kind');
      return {items: [...s.ledger].reverse().filter(r => r.at >= since && (!kind || r.kind === kind)), next: null};
    }],
    ['POST', /^\/v1\/ledger\/([^/]+)\/undo$/, ['chat'], ({params}) => {
      const row = s.ledger.find(r => r.id === params[0]);
      if (!row) throw new HttpError(404, 'not_found');
      if (row.status === 'undone') throw new HttpError(409, 'already_undone');
      row.status = 'undone';
      return {undo_ledger_id: ctl.addLedger('mind:chat', 'undo', `undo ${row.id}`).id, status: 'undone'};
    }],
    ['PUT', /^\/v1\/surfaces\/([^/]+)\/([^/]+)$/, CN, ({params, body, role}) => {
      if (!body.why || body.why.length < 8 || !body.topic_key) throw new HttpError(422, 'validation');
      // A topic that rests (options.quietTopics: topic → the day it reopens), as the Worker answers.
      const reopens = ctl.options.quietTopics?.[body.topic_key];
      if (reopens) throw new HttpError(422, 'topic_quiet', 'This topic rests.', {until: Date.parse(`${reopens}T00:00:00Z`), reopens});
      const row = {app: params[0], slot: params[1], ...body, written_at: ctl.now(), ledger_id: ctl.addLedger(actorOf(role), 'arrangement', `${params[0]}/${params[1]}`).id};
      s.surfaces.set(`${params[0]}/${params[1]}`, row);
      return row;
    }],
    ['GET', /^\/v1\/surfaces$/, ALL, () => ({items: [...s.surfaces.values()], seq: s.seq})],
    ['GET', /^\/v1\/insight\/topics$/, CN, () => ({window_days: 30, items: Object.entries(ctl.options.quietTopics ?? {}).map(([topic_key, reopens]) => ({
      topic_key, places: ['home'], kept: 0, undone: 0, ignored: 3, unseen: 0, waiting: 0, streak: 3, quiet_until: Date.parse(`${reopens}T00:00:00Z`), reopens, said: false}))})],
    ['POST', /^\/v1\/surfaces\/topics\/([^/]+)\/said$/, CN, ({params}) => {
      if (!ctl.options.quietTopics?.[params[0]]) throw new HttpError(404, 'not_found');
      return {topic_key: params[0], said_at: ctl.now()};
    }],
    ['POST', /^\/v1\/surfaces\/topics\/([^/]+)\/reopen$/, ['chat'], ({params, body}) => {
      const m = s.messages.find(x => x.id === body.by_message);
      if (!m || m.origin !== 'owner_device') throw new HttpError(403, 'not_owner_words');
      delete ctl.options.quietTopics?.[params[0]];
      return {topic_key: params[0], ledger_id: ctl.addLedger('owner', 'arrangement', `topic ${params[0]} reopened`, `msg:${m.id}`).id};
    }],
    ['DELETE', /^\/v1\/surfaces\/([^/]+)\/([^/]+)$/, CN, ({params}) => {
      s.surfaces.delete(`${params[0]}/${params[1]}`);
      return null;
    }],
    ['PUT', /^\/v1\/pushes\/([^/]+)$/, ['chat'], ({params, body}) => {
      if (ctl.options.quietHours) throw new HttpError(409, 'quiet_hours');
      return idem(s.pushes, params[0], body, () => ({queued_until: ctl.now() + 60_000}));
    }],
    ['PUT', /^\/v1\/predictions\/([^/]+)$/, ['night'], ({params, body}) =>
      idem(s.predictions, params[0], body, () => ({id: params[0], ...body, outcome: null, base: null, resolved_at: null}))],
    ['GET', /^\/v1\/predictions$/, ALL, () => ({items: [...s.predictions.values()].map(p => p.value)})],
    ['GET', /^\/v1\/predictions\/skill$/, ALL, () => ({categories: []})],
    ['PUT', /^\/v1\/work\/orders\/([^/]+)$/, CN, ({params, body}) => {
      const extra = Object.keys(body).filter(k => !['kind', 'title', 'spec', 'deadline_at', 'time_limit_min', 'source_message_id'].includes(k));
      if (extra.length || body.kind !== 'muse.request' || !body.title || body.title.length > 80 || body.spec?.v !== 1 ||
        typeof body.spec.words !== 'string' || body.spec.words.length > 4000 || !Number.isFinite(body.deadline_at)) throw new HttpError(422, 'validation');
      return idem(s.orders, params[0], body, () => ({id: params[0], ...body, assignee: 'muse', status: 'queued', state: 'asked', message_id: null, origin: 'muse'}));
    }],
    ['GET', /^\/v1\/work\/orders$/, ALL, () => ({items: [...s.orders.values()].map(o => o.value), next: null})],
    ['GET', /^\/v1\/work\/orders\/([^/]+)$/, ALL, ({params}) => {
      const o = s.orders.get(params[0])?.value;
      if (!o) throw new HttpError(404, 'not_found');
      return o;
    }],
    ['POST', /^\/v1\/work\/orders\/([^/]+)\/cancel$/, CN, ({params, body}) => {
      if (!body.why || body.why.length < 8) throw new HttpError(422, 'validation');
      const o = s.orders.get(params[0])?.value;
      if (!o) throw new HttpError(404, 'not_found');
      o.status = 'cancelled';
      return {status: 'cancelled'};
    }],
    ['GET', /^\/v1\/ops\/meter$/, ALL, () => ({items: [], today: {day: '2026-10-31', rows_read: 1_200_000, rows_written: 9_000,
      read_pct: 25, written_pct: 13, pct: 25, hold_until: null}})],
    ['GET', /^\/v1\/ops\/health\/deep$/, ALL, () => ({ok: true, version: {id: 'fake', tag: null}, errors_open: s.errors.length, wakes_today: s.wakes.length})],
    ['GET', /^\/v1\/ops\/errors$/, ALL, ({query}) => ({items: s.errors.filter(e => (e.last_at ?? e.at) >= (Number(query.get('since')) || 0)), next: null})],
  ];
}
