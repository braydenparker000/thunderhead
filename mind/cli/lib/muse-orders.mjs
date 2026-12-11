// Two Muse orders the mind places whole (MUSE-PROTOCOL.md, mind/skills/muse.md):
// - `th order missing-songs --why <t> [--proposal <card>]`: the songs the owner's playlists name that
//   the library lacks (imported entries never matched, GET /v1/music/playlists/missing), in one
//   `muse.order_personal` (they are the owner's data, so always the owner's card first);
// - `th order waveforms --from <their message id>`: every song's seek-bar waveform measured again
//   (MUSE-WAVEFORMS.md), placed on the owner's word as a plain order: Muse checks one song and goes on
//   without a second approval. 30 days, and one claim may run all of them.
import {invalid, need, out} from './io.mjs';
import {permitOut, proposalHeaders, request} from './http.mjs';
import {uuidv7} from './ids.mjs';

/** WORK_LIMITS (shared/contract/work.ts): an order's words, its title, its longest deadline. */
export const WORDS_MAX = 4000;
const TITLE_MAX = 60;
const DAY = 86_400_000;
const DEADLINE_DAYS = 30;
const seg = value => encodeURIComponent(String(value));

/** The words of the missing-songs order: what to do, then one song a line until the words are full. */
export function missingWords(m) {
  const head = `Find and upload these songs. The owner's playlists name them, but the library does not have them. ` +
    'Each line is the imported file it came from (artist / album / file name); match it to the real recording. ' +
    'Before you start, say back how many you will look for.';
  const lines = [];
  let used = head.length;
  for (const it of m.items) {
    const line = `\n- ${it.label}`;
    if (used + line.length + 80 > WORDS_MAX) break;
    lines.push(line);
    used += line.length;
  }
  const rest = m.total - lines.length;
  const tail = rest > 0 ? `\n(The first ${lines.length} of ${m.total} missing songs; the others are not in this order.)` : '';
  return {words: head + lines.join('') + tail, listed: lines.length};
}

/** `th order missing-songs`: one order for the songs missing from the playlists. */
export async function missingSongs(flags) {
  const {data} = await request('GET', '/v1/music/playlists/missing');
  if (!data?.items?.length) return out({placed: false, total: 0, playlists: data?.playlists ?? 0});
  const why = need(flags, 'why');
  if (why.length < 8 || why.length > 200) throw invalid('--why must be 8–200 characters');
  const {words, listed} = missingWords(data);
  const id = uuidv7();
  const args = {title: 'Songs missing from the playlists'.slice(0, TITLE_MAX), words, app: 'music'};
  const {data: put} = await request('PUT', `/v1/verbs/${seg(id)}`, {body: {
    verb: 'muse.order_personal', schema: 1, args, why,
    proposal_id: typeof flags.proposal === 'string' ? flags.proposal : undefined,
  }});
  return out({placed: true, order_id: id, status: put.status ?? null, listed, total: data.total,
    playlists: data.playlists, ...permitOut(put)});
}

/** The words of the waveform order (MUSE-WAVEFORMS.md §2–§6). */
export const WAVEFORM_WORDS = "Measure every song's seek-bar waveform again, exactly as MUSE-WAVEFORMS.md says: the recipe in " +
  '§2, where to send it in §3, the whole catalog in §4 at most 2,000 songs a day. The owner asked for the whole run: check ' +
  'one song first (§6, steps 1 to 3), put its id in a progress line, then go straight on to the rest without waiting for ' +
  'another word. Songs with no waveform first, then those not marked rms. A progress line with the counts done and left ' +
  "at least every 10 minutes while you work, and a heartbeat at least every 20 minutes while you wait for the next day's " +
  'budget. Finish with a result: added.songs the songs sent, note how many you could not send and why.';

/** `th order waveforms --from <their message id>`: the backfill, on the owner's word. */
export async function waveforms(flags) {
  const from = need(flags, 'from');
  const now = Date.now();
  const deadline = now + DEADLINE_DAYS * DAY;
  const id = uuidv7();
  const {data} = await request('PUT', `/v1/work/orders/${seg(id)}`, {headers: proposalHeaders(flags), body: {
    kind: 'muse.request', title: "Every song's waveform, measured again", spec: {v: 1, words: WAVEFORM_WORDS, app: 'music'},
    // One claim may run the whole month: an hour short of the deadline, so the limit never passes it.
    deadline_at: deadline, time_limit_min: Math.floor((deadline - now) / 60_000) - 60, source_message_id: from,
  }});
  return out({id, state: data.state ?? null, queue_position: data.queue_position ?? null, ...permitOut(data)});
}
