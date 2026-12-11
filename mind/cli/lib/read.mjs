// th read: the reader subagent's answers (RUNTIME.md §6.6; BEHAVIOR.md §11 rule 6). `th read --kinds`
// lists the kinds the reader (.claude/agents/reader.md) answers in, from the contract. `th read
// --check <kind>` takes its answer (stdin, `--json` or `--file`), checks it against the kind's
// schema and the rules a schema can't say, and prints the checked object: the only thing the
// session works from. No answer marks the session (owner, 2026-12-11). What is only too long (a
// field over its limit, too many points or links, too many quoted sentences) is cut to fit, and
// `trimmed` says what was cut. One that still does not pass: exit 8 names the first problem in plain
// words with its fix, for the session to send the helper once.
import {readFileSync} from 'node:fs';
import {parseArgs} from './args.mjs';
import {CONTRACT} from './contract.mjs';
import {invalid, out} from './io.mjs';
import {check} from './schema.mjs';

const READER = CONTRACT.reader;

/** The answer as the session passed it on: one JSON object, perhaps inside a code fence. */
export function parseAnswer(text) {
  const t = String(text).trim().replace(/^```(?:json)?[ \t]*\n?/, '').replace(/\n?```$/, '').trim();
  try {
    const v = JSON.parse(t);
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch { /* below */ }
  throw invalid('the reader’s answer is not one JSON object');
}

const sentences = s => (String(s).match(/[.!?]+(?=["'”’)\]]*(\s|$))/g) ?? []).length || 1;

/** Every URL or path an answer names. */
const sourcesOf = a => [a.source, ...(a.links ?? []), ...(a.sources ?? []), ...(a.items ?? []).map(i => i?.source)]
  .filter(s => typeof s === 'string');

/** The key of a field that names a source (a URL or path): never cut, since a cut address is a
 * wrong one. */
const SOURCE_KEYS = new Set(['source', 'links', 'sources']);

/** A string cut to `max` UTF-16 units with an ellipsis, at a word's end when one is near, never
 * through a surrogate pair. */
export function cut(text, max) {
  if (text.length <= max) return text;
  let s = text.slice(0, Math.max(0, max - 1));
  if (/[\uD800-\uDBFF]$/.test(s)) s = s.slice(0, -1);
  const space = s.search(/\s\S*$/);
  if (space > max * 0.8) s = s.slice(0, space);
  return `${s.trimEnd()}…`;
}

/** The quote's first `n` sentences, word for word (it stays a quote). */
function firstSentences(text, n) {
  const re = /[.!?]+["'”’)\]]*(?=\s|$)/g;
  let m;
  let end = text.length;
  for (let i = 0; i < n && (m = re.exec(text)); i++) end = m.index + m[0].length;
  return text.slice(0, end).trim();
}

/** The branch of a schema a value takes (a nullable field is anyOf string or null). */
const branchOf = (value, schema) =>
  Array.isArray(schema?.anyOf) ? schema.anyOf.find(s => check(value, {...s, maxLength: undefined, maxItems: undefined}) === null) ?? schema : schema;

/** Fits `value` to `schema` where it is only too long: a string over its maxLength is cut (a source
 * never), an array over its maxItems keeps its first items. Each cut is a note in `notes`. */
function fit(value, schema, path, notes, source = false) {
  const s = branchOf(value, schema);
  if (typeof value === 'string' && !source && s?.maxLength !== undefined && value.length > s.maxLength) {
    notes.push(`${path}: cut from ${value.length} to ${s.maxLength} characters`);
    return cut(value, s.maxLength);
  }
  if (Array.isArray(value)) {
    let items = value;
    if (s?.maxItems !== undefined && items.length > s.maxItems) {
      notes.push(`${path}: kept the first ${s.maxItems} of ${items.length}`);
      items = items.slice(0, s.maxItems);
    }
    return items.map((v, i) => fit(v, s?.items, `${path}[${i}]`, notes, source));
  }
  if (value && typeof value === 'object') {
    const props = s?.properties ?? {};
    return Object.fromEntries(Object.entries(value).map(([k, v]) =>
      [k, k in props ? fit(v, props[k], path ? `${path}.${k}` : k, notes, SOURCE_KEYS.has(k)) : v]));
  }
  return value;
}

/** The answer cut to fit its kind where it is only too long, and what was cut. Nothing else is
 * changed: what is wrong in another way is still refused (`problem`). */
export function trim(kind, a) {
  const spec = READER.kinds[kind];
  /** @type {string[]} */
  const notes = [];
  if (!spec || !a || typeof a !== 'object' || Array.isArray(a)) return {answer: a, trimmed: notes};
  const answer = fit(a, spec.schema, '', notes);
  const max = READER.limits.quote_sentences;
  if (typeof answer.quote === 'string' && sentences(answer.quote) > max) {
    notes.push(`quote: kept the first ${max} of ${sentences(answer.quote)} sentences`);
    answer.quote = firstSentences(answer.quote, max);
  }
  return {answer, trimmed: notes};
}

/** What the helper should do about a problem, in plain words. */
export function fixFor(why) {
  const w = String(why);
  if (/query or fragment/.test(w)) return 'give that address without its ?… or #… part, or leave the link out';
  if (/not one JSON object/.test(w)) return 'answer with the one JSON object only, nothing before or after it';
  const field = /^([\w.[\]]+): (.*)$/.exec(w);
  if (!field) return 'answer again in the kind’s shape';
  const [, path, issue] = field;
  if (/not a known field/.test(issue)) return `leave out "${path}": the kind has no such field`;
  if (/required/.test(issue)) return `add "${path}"`;
  if (/^instructions_note/.test(path)) return issue;
  if (/^(source|links|sources|items\[\d+\]\.source)/.test(path) && /at most/.test(issue))
    return `give a shorter address for "${path}" (no query), or leave it out`;
  return `make "${path}" fit: ${issue}`;
}

/** The first problem with an answer of this kind, or null. */
export function problem(kind, a) {
  const spec = READER.kinds[kind];
  if (!spec) return `no reader kind "${kind}" (th read --kinds)`;
  const p = check(a, spec.schema);
  if (p) return p;
  const leak = sourcesOf(a).find(s => /[?#]/.test(s));
  if (leak) return `a source or link carries a query or fragment (${leak.slice(0, 80)})`;
  if (typeof a.quote === 'string' && sentences(a.quote) > READER.limits.quote_sentences)
    return `quote: at most ${READER.limits.quote_sentences} sentence${READER.limits.quote_sentences === 1 ? '' : 's'}`;
  if ('instructions_seen' in a && a.instructions_seen !== (a.instructions_note !== null))
    return a.instructions_seen ? 'instructions_note: say in a few words what they asked for' : 'instructions_note: null when none were seen';
  return null;
}

export async function read(argv) {
  const {flags} = parseArgs(argv, {bool: ['kinds']});
  if (flags.kinds) {
    return out({kinds: Object.fromEntries(Object.entries(READER.kinds).map(([n, k]) => [n, k.doc])), limits: READER.limits,
      agent: '.claude/agents/reader.md'});
  }
  const kind = typeof flags.check === 'string' ? flags.check : null;
  if (!kind) throw invalid('usage: th read --kinds | th read --check <kind> [--json <answer> | --file <path>] (else stdin)');
  const text = typeof flags.json === 'string' ? flags.json : readFileSync(typeof flags.file === 'string' ? flags.file : 0, 'utf8');
  // No answer marks the session, passed or refused (owner, 2026-12-11).
  if (!READER.kinds[kind]) throw invalid(`no reader kind "${kind}" (th read --kinds)`); // the mind's slip, not the reader's
  let answer;
  let why;
  let trimmed = [];
  try {
    ({answer, trimmed} = trim(kind, parseAnswer(text)));
    why = problem(kind, answer);
  } catch (e) { why = e?.message || 'not one JSON object'; }
  if (why) {
    const problemText = String(why).replace(/^reader answer refused: /, '');
    const fix = fixFor(problemText);
    // Plain words the session passes on: the helper fixes this one thing and answers again, once.
    const e = invalid(`reader answer refused: ${problemText}. Fix: ${fix}. Ask the helper once more with this line; ` +
      'if that answer is refused too, go on without it and say you could not read it.');
    e.details = {problem: problemText, fix, retry: 'once'};
    throw e;
  }
  out({ok: true, kind, answer, ...(trimmed.length ? {trimmed} : {})});
}
