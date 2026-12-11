// `th reply` and `th listen`: the chat loop in one round trip per reply.
//
// th reply [--to <message id>] [--minutes N] [every th say option] <<'EOF' … EOF
//   sends the answer on stdin exactly as `th say today --reply-to <id> -` does (printing its {"id"}),
//   then listens as `th listen`. Without --to: the newest owner message handed to this session and
//   not yet answered (what the wait last printed; else the Worker's unanswered list). A failed send
//   exits with its own error and code and does not listen. A listen that fails after the send says
//   the answer went (`sent`) and to run th listen.
// th reply --keep-working …: sends the same way but does not listen: for an answer the mind follows
//   with more work on it ("On it, back in a few minutes"). th keeps the session's lease meanwhile;
//   it ends with th reply or th listen.
// th listen [--minutes N]: the listening half alone (default 9 minutes). Exit 0/4/5 as th wait,
//   3 {"quiet":{"idle_min","closes_in_min"}} after N quiet minutes, 12 {"closed":…} at the cut-off.
import {parseArgs} from './args.mjs';
import {EXIT, ThError, invalid} from './io.mjs';
import {request, waitingNotice} from './http.mjs';
import {handedOver} from './keepalive.mjs';
import {say} from './conv.mjs';
import {LISTEN_MINUTES, handed, listenLoop} from './wait.mjs';

/** The flags reply keeps for itself; every other argument goes to th say as given. */
const OWN = ['to', 'minutes', 'keep-working'];
/** reply's flags that take no value. */
const BOOL = ['keep-working'];

function strip(argv) {
  const kept = [];
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].startsWith('--') ? argv[i].slice(2).split('=')[0] : null;
    if (name === 'reply-to') throw invalid('th reply takes --to <message id>');
    if (!OWN.includes(name)) { kept.push(argv[i]); continue; }
    if (!BOOL.includes(name) && !argv[i].includes('=') && i + 1 < argv.length && !argv[i + 1].startsWith('--')) i++;
  }
  return kept;
}

function minutesOf(flags) {
  if (flags.minutes === undefined) return LISTEN_MINUTES;
  const n = Number(flags.minutes);
  if (!(n > 0)) throw invalid('--minutes must be a positive number');
  return n;
}

async function newestUnanswered() {
  const local = handed().at(-1)?.id;
  if (local) return local;
  try {
    const {data} = await request('GET', '/v1/mind/pending', {retry: false});
    return Array.isArray(data?.unanswered) ? data.unanswered.at(-1) ?? null : null;
  } catch { return null; }
}

export async function listen(argv) {
  const {flags} = parseArgs(argv);
  return listenLoop({minutes: minutesOf(flags), cutoff: true, quiet: true});
}

export async function reply(argv) {
  const {flags, rest} = parseArgs(argv, {repeat: ['attach'], bool: BOOL});
  const keepWorking = flags['keep-working'] === true || flags['keep-working'] === 'true';
  if (keepWorking && flags.minutes !== undefined) throw invalid('th reply --keep-working does not listen: drop --minutes');
  const minutes = keepWorking ? 0 : minutesOf(flags);
  const sayArgs = strip(argv);
  if (rest.some(r => r !== '-')) throw invalid("th reply reads the answer from stdin: th reply [--to <id>] <<'EOF' … EOF");
  const to = typeof flags.to === 'string' ? flags.to : await newestUnanswered();
  if (!to) throw invalid('no owner message is waiting for an answer here: name one with --to, or run th listen');
  await say(['today', '--reply-to', to, ...sayArgs.filter(a => a !== '-'), '-']);
  if (keepWorking) {
    // Sent; the session works on, so th keeps its lease (no hand-over: nothing new was taken).
    await handedOver();
    waitingNotice();
    return EXIT.ok;
  }
  let code;
  try {
    code = await listenLoop({minutes, cutoff: true, quiet: true});
  } catch (error) {
    if (error instanceof ThError) error.message = `the answer was sent; listening failed: ${error.message}. Run th listen`;
    throw error;
  }
  return typeof code === 'number' ? code : EXIT.ok;
}
