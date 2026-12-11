// Per-role deny rules for the PreToolUse hook (RUNTIME.md §6.4). Pure and deterministic: the same
// tool call, role and context always give the same answer, and nothing here touches the network.
// What needs git or the Worker (the protected paths a push carries, whether the owner approved a
// change to them) comes in through the context, computed by pre-tool.mjs.
// Deny only, never "ask": an ask would stall an unattended run waiting for a human.
import {isAbsolute, relative, resolve, sep} from 'node:path';
import {parseShell, unwrap} from './shell.mjs';

export const ROLES = ['chat', 'night', 'reflex'];

/** The night's songs (RUNTIME.md §6.4, §12.1): once any night session has read songs' tags since
 * this one claimed (the Worker's record), nothing that could look them up elsewhere or carry them
 * out. Bulk reading of the library is the risk; the chat may search about the one song the owner
 * asked about. */
const SONGS_WEB = 'This night session has read the owner\'s songs (their tags): no web lookups or searches after that, so no title leaves the Worker. A song you don\'t know gets known: false.';
const SONGS_SHELL = 'This night session has read the owner\'s songs (their tags): no web lookups after that, and its shell runs only th (and echo, printf, true, cd and ls in the work dir), so no title leaves the Worker. Step 10 needs only th.';
/** A tool that could reach the web: the two built in, and every MCP tool (one can fetch, browse or
 * search whatever its name says; when unsure, the night refuses). */
export const webTool = tool => tool === 'WebSearch' || tool === 'WebFetch' || tool.startsWith('mcp__');
/** What the night's shell may still run after songs: th, and a few builtins that reach nothing (cd
 * and ls only within the work dir or $TMPDIR). Anything else (an interpreter, gh, git, curl, an
 * assignment) could carry a title out. */
export function nightSafe({cmd, args}, words, ctx) {
  if (!words.length) return true;
  if (cmd === 'th' || cmd === 'echo' || cmd === 'printf' || cmd === 'true' || cmd === ':') return true;
  if (cmd !== 'cd' && cmd !== 'ls') return false;
  const dirs = positionals(args);
  if (!dirs.length) return cmd === 'ls' && (inside(ctx.cwd, ctx.projectDir, ctx) || inside(ctx.cwd, ctx.tmpDir, ctx));
  return dirs.every(d => !/[$`*?~]/.test(d) && (inside(d, ctx.projectDir, ctx) || inside(d, ctx.tmpDir, ctx)));
}
/** The mind's own subagents (.claude/agents/<name>.md, RUNTIME.md §6.6): the tools each one has, the
 * roles that may start it, and whether it reads outside text (`quarantined`: a label for the docs; since
 * 2026-12-11 it limits nothing). The reflex starts only these; chat and night start any subagent. Every
 * caller may use any connector's read tools (MAIL_READS); `mail` is held to its own list and those. */
export const AGENTS = {
  mail: {tools: ['Read', 'Grep', 'Glob', 'SubagentHandback'], roles: ['chat'], quarantined: true, connectors: true},
  reader: {tools: ['WebFetch', 'WebSearch', 'Read', 'Grep', 'Glob', 'SubagentHandback'], roles: ['chat', 'night', 'reflex'], quarantined: true},
  researcher: {tools: ['WebFetch', 'WebSearch', 'Read', 'Grep', 'Glob', 'SubagentHandback'], roles: ['chat', 'night'], quarantined: true},
  'night-step': {tools: ['Bash', 'Read', 'Grep', 'Glob', 'SubagentHandback'], roles: ['chat', 'night'], quarantined: false},
  coder: {tools: ['Bash', 'Read', 'Edit', 'Write', 'Grep', 'Glob', 'SubagentHandback'], roles: ['chat', 'night'], quarantined: false},
};
/** The claude.ai connectors the mail agent reads (owner, 2026-11-22): a second account's server
 * carries a suffix after `_`, so a server is one of these or starts with one and `_`. */
const MAIL_SERVERS = ['Gmail', 'Google_Drive', 'Google_Docs', 'Google_Sheets', 'Google_Slides'];
/** A connector tool that only reads, by its name after the server: a read verb first… */
const MAIL_READS = /^(search_|get_|list_|read_|download_)/;
/** …and no write verb as any later word of it (`get_or_create_x`, `list_and_send`), split on `_`, `-`,
 * `.` and camelCase. Plurals are nouns (`list_labels`), so only the bare verb counts. */
const WRITE_VERBS = new Set(['send', 'create', 'update', 'delete', 'remove', 'share', 'trash', 'move', 'modify', 'reply',
  'forward', 'post', 'write', 'label', 'mark', 'apply', 'upload', 'archive']);
const readName = name => {
  if (!MAIL_READS.test(name)) return false;
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/);
  return !words.slice(1).some(w => WRITE_VERBS.has(w));
};
const connectorParts = tool => /^mcp__(.+?)__(.+)$/.exec(tool)?.slice(1) ?? null;
/** A read tool of one of the mail and file connectors. */
export function mailRead(tool) {
  const [server, name] = connectorParts(tool) ?? [];
  return !!server && MAIL_SERVERS.some(s => server === s || server.startsWith(`${s}_`)) && readName(name);
}
/** A connector tool that only reads, of any server. */
export const connectorRead = tool => readName(connectorParts(tool)?.[1] ?? '');
const NOT_BUILT = 'Sending or changing mail and files is not built. Give the owner the text.';
/** A connector tool that writes (sends, shares, changes, deletes): closed, said as itself. */
const CONNECTOR_CLOSED = 'Only connector tools that read (search, get, list, read, download) are open; for GitHub use gh (see the code skill).';
const mailServer = tool => { const server = connectorParts(tool)?.[0]; return !!server && MAIL_SERVERS.some(s => server === s || server.startsWith(`${s}_`)); };
/** Claude Code's own subagents a role may still start: the Sunday evals hand each fixture to a
 * general-purpose one (night step 9, EVALS.md). */
const BUILT_IN = {night: ['general-purpose']};
/** What `th` the shell subagents (night-step, coder) may run: reading only. Every write (memory,
 * replies, cards, verbs, surfaces, the night's steps) is the calling session's. */
const SUBAGENT_TH = new Set(['brief', 'history', 'pending', 'search', 'recall', 'ledger', 'get', 'health', 'errors', 'help', 'day',
  'library', 'read', 'approved', 'ci', 'reports']);
const WRITE_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];
const READ_TOOLS = ['Read', 'Grep', 'Glob', 'NotebookRead'];
const DEV_PATHS = ['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/tty'];

/**
 * @typedef {{role: string, cwd: string, projectDir: string, tmpDir: string, allowedHosts: string[],
 *   headSubject?: () => string, approved?: (paths: string[], base?: string) => boolean,
 *   pushProtected?: (push: Push) => {base: string, paths: string[]}[], songsRead?: () => boolean, marked?: boolean}} Context
 * `marked`: this session has read outside text (th's state: tainted, or a taint still pending).
 * `songsRead`: whether any night session read songs' tags since this one claimed, from the Worker's
 * own record (asked only for a call that could reach the web, and for a night shell command other
 * than th and a few builtins; it throws, and so denies, when the Worker can't say).
 * `approved`: the owner approved changing these repository-relative protected paths on a branch
 * from `base` (default: the current branch's; `th approved`); missing means never. `pushProtected`:
 * for each source the push sends (HEAD when it names none), its base on the remote's real main and
 * the protected paths its commits change, renames counted as both paths; it throws (and so denies)
 * when a source, the remote's main or the base can't be found.
 */

/** A repository-relative path (forward slashes) that is protected: mind/CONSTITUTION.md, .claude/**, mind/hooks/**, .github/**. */
export const protectedRel = r => r === 'mind/CONSTITUTION.md' || /^(\.claude|mind\/hooks|\.github)(\/|$)/.test(r);

/** True for a protected path inside the project. */
export function isProtected(path, ctx) {
  const rel = projectRelative(path, ctx);
  return rel !== null && protectedRel(rel.split(sep).join('/'));
}

/** Protected paths written without the owner's approval (RUNTIME.md §6.4, `repo.change` cards). */
function unapproved(paths, ctx) {
  const prot = paths.filter(p => isProtected(p, ctx));
  if (!prot.length) return null;
  const rels = prot.map(p => projectRelative(p, ctx).split(sep).join('/'));
  return ctx.approved?.(rels) ? null : prot[0];
}

function projectRelative(path, ctx) {
  const expanded = String(path).replace(/^\$\{?CLAUDE_PROJECT_DIR\}?/, ctx.projectDir);
  const rel = relative(ctx.projectDir, resolve(ctx.cwd, expanded));
  return rel.startsWith('..') || isAbsolute(rel) ? null : rel;
}

const inside = (path, dir, ctx) => {
  const abs = resolve(ctx.cwd, String(path).replace(/^\$\{?TMPDIR\}?/, ctx.tmpDir));
  return abs === dir || abs.startsWith(dir + sep);
};

const insideTmp = (path, ctx) => {
  const abs = resolve(ctx.cwd, String(path).replace(/^\$\{?TMPDIR\}?/, ctx.tmpDir));
  return DEV_PATHS.includes(abs) || abs === ctx.tmpDir || abs.startsWith(ctx.tmpDir.endsWith(sep) ? ctx.tmpDir : ctx.tmpDir + sep);
};

const isEnvFile = word => /(^|[/=])\.env[^/]*$/.test(String(word));
const isProcEnviron = text => /\/proc\/[^\s]*environ/.test(text);
const positionals = args => args.filter(a => !a.startsWith('-'));

/** Paths a simple command writes to (redirects, tee, rm, mv, cp dest, sed -i, dd of=, git rm/mv/restore/checkout). */
export function writtenPaths({cmd, args}, redirects) {
  const paths = [...redirects];
  const pos = positionals(args);
  if (['tee', 'rm', 'rmdir', 'touch', 'truncate', 'chmod', 'chown', 'shred', 'unlink', 'mkdir', 'mv'].includes(cmd)) paths.push(...pos);
  if (['cp', 'install', 'ln', 'rsync', 'scp'].includes(cmd)) {
    const t = args.indexOf('-t');
    if (t >= 0 && args[t + 1]) paths.push(args[t + 1]); else if (pos.length) paths.push(pos[pos.length - 1]);
  }
  if ((cmd === 'sed' || cmd === 'perl') && args.some(a => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) paths.push(...pos);
  if (cmd === 'dd') paths.push(...args.filter(a => a.startsWith('of=')).map(a => a.slice(3)));
  if (cmd === 'git' && ['rm', 'mv', 'restore', 'checkout'].includes(gitSub(args).sub)) paths.push(...positionals(gitSub(args).rest));
  return paths;
}

/** git's subcommand after global options (-C dir, -c k=v, --git-dir=…). */
export function gitSub(args) {
  let i = 0, dir = null, elsewhere = false, config = false;
  while (i < args.length && args[i].startsWith('-')) {
    const a = args[i];
    if (a === '-C') dir = dir && !isAbsolute(args[i + 1] ?? '') ? `${dir}/${args[i + 1]}` : args[i + 1];
    if (/^--(git-dir|work-tree)(=|$)/.test(a)) elsewhere = true;
    if (a === '-c' || a.startsWith('--config-env')) config = true;
    i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env'].includes(a) ? 2 : 1;
  }
  return {sub: args[i] ?? '', rest: args.slice(i + 1), dir, elsewhere, config};
}

/**
 * @typedef {{force: boolean, del: boolean, all: boolean, dests: string[], sources: string[], implicit: boolean,
 *   remote: string|null, dir: string|null, elsewhere: boolean}} Push
 * `sources`: what each refspec sends (HEAD is the caller's default for none); `remote`: the
 * repository named (null: git's default); `dir`: `git -C`; `elsewhere`: --git-dir or --work-tree.
 */

/** Parses `git push` arguments: force, delete, what it sends, and where. @returns {Push|null} */
export function gitPush(args) {
  const {sub, rest, dir, elsewhere} = gitSub(args);
  if (sub !== 'push') return null;
  let force = false, del = false, all = false, repo = null;
  const pos = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--repo') { repo = rest[++i] ?? null; continue; }
    if (a.startsWith('--repo=')) { repo = a.slice(7); continue; }
    if (a === '-o' || a === '--push-option' || a === '--receive-pack' || a === '--exec') { i++; continue; }
    if (/^--force(-with-lease|-if-includes)?(=|$)/.test(a) || a === '--mirror' || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a)) force = true;
    if (a === '--delete' || /^-[a-zA-Z]*d[a-zA-Z]*$/.test(a)) del = true;
    if (['--all', '--branches', '--tags', '--mirror', '--follow-tags'].includes(a)) all = true;
    if (!a.startsWith('-')) pos.push(a);
  }
  const refspecs = pos.slice(1);
  for (const spec of refspecs) {
    if (spec.startsWith('+')) force = true;
    if (spec.startsWith(':')) del = true;
  }
  const dests = refspecs.map(s => s.replace(/^\+/, '').split(':').pop().replace(/^refs\/heads\//, ''));
  // What each refspec sends: its part before the colon (the whole spec when there is none).
  const sources = refspecs.map(s => s.replace(/^\+/, '').split(':')[0]).filter(Boolean);
  return {force, del, all, dests, sources, implicit: refspecs.length === 0, remote: pos[0] ?? repo, dir, elsewhere};
}

/** The th subcommand when the simple command runs th (`th …`, `node …/th.mjs …`). */
export function thSub({cmd, args}) {
  if (cmd === 'th') return {sub: args[0] ?? '', rest: args.slice(1)};
  if ((cmd === 'node' || cmd === 'nodejs') && /(^|\/)th\.mjs$/.test(args.find(a => !a.startsWith('-')) ?? '')) {
    const k = args.findIndex(a => /(^|\/)th\.mjs$/.test(a));
    return {sub: args[k + 1] ?? '', rest: args.slice(k + 2)};
  }
  return null;
}

function hostOf(arg) {
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(arg) ? arg : `https://${arg}`);
    return url.hostname.toLowerCase();
  } catch { return null; }
}

const CURL_ARG_OPTS = new Set(['-o', '-d', '-H', '-X', '-u', '-A', '-e', '-T', '-F', '-b', '-c', '-K', '-w', '-x', '-r', '-m', '-E', '-U', '-P', '-O',
  '--output', '--data', '--data-raw', '--data-binary', '--data-urlencode', '--header', '--request', '--user', '--user-agent', '--referer',
  '--upload-file', '--form', '--cookie', '--cookie-jar', '--config', '--write-out', '--proxy', '--max-time', '--connect-timeout',
  '--retry', '--output-document', '--output-file', '--directory-prefix']);

/** Hosts a curl/wget call reaches; null when no literal URL can be found. */
export function fetchHosts(cmd, args) {
  const hosts = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('-')) {
      if (cmd === 'wget' && a === '-O') { i++; continue; }
      if (CURL_ARG_OPTS.has(a) && !(cmd === 'curl' && a === '-O')) i++;
      continue;
    }
    if (a.includes('://') || /^[\w-]+(\.[\w-]+)+(:\d+)?(\/|$)/.test(a)) { const h = hostOf(a); if (h) hosts.push(h); }
  }
  return hosts.length ? hosts : null;
}

export function hostAllowed(host, allowed) {
  return allowed.some(a => (a.startsWith('*.') ? host.endsWith(a.slice(1)) : host === a));
}

/** @returns {string|null} a deny reason for one simple command, or null. */
function checkSegment(seg, ctx) {
  const {cmd, args, bareEnv} = unwrap(seg.words);
  const all = [...seg.words, ...seg.redirects, ...seg.inputs];
  if (cmd === 'printenv' || bareEnv) return 'Printing the environment is not allowed in a mind session.';
  if ((cmd === 'export' && (!args.length || args.includes('-p'))) || (cmd === 'set' && !args.length) ||
      ((cmd === 'declare' || cmd === 'typeset') && args.some(a => /^-[a-zA-Z]*[xp]/.test(a)))) return 'Printing the environment is not allowed in a mind session.';
  if (all.some(isEnvFile)) return 'Reading or writing .env files is not allowed in a mind session.';
  if (all.some(isProcEnviron)) return 'Reading process environments is not allowed.';
  // No command may make th speak as another session: the session id's variable is never named or
  // cleared.
  if (all.some(w => w.includes('CLAUDE_CODE_REMOTE_SESSION_ID')) || envCleared(seg.words)) return SESSION_ID;
  // curl and wget reach any host from chat and night (owner, 2026-12-11: full capability); only the
  // reflex keeps to the environment's host list.
  if (ctx.role === 'reflex' && (cmd === 'curl' || cmd === 'wget')) {
    const hosts = fetchHosts(cmd, args);
    if (!hosts) return `${cmd} needs a literal URL so its host can be checked.`;
    const bad = hosts.find(h => !hostAllowed(h, ctx.allowedHosts));
    if (bad) return `${cmd} to ${bad} is outside the environment's host list.`;
  }
  if (cmd === 'wrangler' && (args.some(a => a === 'deploy' || a === 'secret' || a === 'publish') || (args.includes('dev') && args.includes('--remote'))))
    return 'wrangler deploy/secret/dev --remote is not allowed: deploys go through the workflows, and no Cloudflare credential is in a session.';
  if (cmd === 'az') return 'Azure CLI is not allowed in a mind session.';
  if (cmd === 'gh' && args[0] === 'repo' && (args[1] === 'delete' || args[1] === 'edit')) return 'gh repo delete/edit is not allowed.';
  if (cmd === 'gh' && args[0] === 'api' && ghApiWrites(args.slice(1)))
    return 'gh api may not write repository contents, git objects or refs: changes go through commits and pushes the hook checks.';
  const push = cmd === 'git' ? gitPush(args) : null;
  if (push?.force) return 'Force pushes are never allowed.';
  if (push?.del) return 'Deleting a remote branch is not allowed.';
  if (push?.all) return 'Push one branch at a time, named explicitly (no --all, --branches, --tags or --mirror).';
  if (push && (push.elsewhere || seg.words.some(w => /^GIT_[A-Z_]+=/.test(w))))
    return "Push from the project's own checkout (no --git-dir, --work-tree or GIT_* variables).";
  const writes = writtenPaths({cmd, args}, seg.redirects);
  const prot = unapproved(writes, ctx);
  if (prot) return protectedReason(prot);

  const th = thSub({cmd, args});
  if (ctx.role === 'night') {
    if (th?.sub === 'say' && !kindIsError(th.rest)) return 'The night role may not post chat messages (only --kind error).';
    if (th?.sub === 'push') return 'The night role may not send pushes.';
    if (push && (push.implicit || push.dests.includes('main'))) return 'The night role may not push to main (name a claude/<slug> branch explicitly; only agreed work ships, through chat).';
  }
  if (ctx.role === 'reflex') {
    if (th && ['remember', 'supersede', 'confirm', 'facts'].includes(th.sub)) return 'The reflex role may not write memory.';
    if (push && (push.implicit || push.dests.includes('main')) && !isRevert(ctx)) return 'The reflex role may push to main only a revert commit (name the branch explicitly).';
    const outside = writes.find(p => !insideTmp(p, ctx));
    if (outside) return `The reflex role may write files only under $TMPDIR (not ${outside}).`;
  }
  // The night after songs (RUNTIME.md §6.4): its shell runs th and a few harmless builtins only.
  // Asked last but for git, so a command denied anyway costs the Worker nothing.
  if (ctx.role === 'night' && !nightSafe({cmd, args}, seg.words, ctx) && ctx.songsRead?.()) return SONGS_SHELL;
  // Last, as it asks git: what the commits being pushed change.
  if (push) {
    for (const c of ctx.pushProtected?.(push) ?? [])
      if (c.paths.length && !ctx.approved?.(c.paths, c.base))
        return `This push changes protected paths (${c.paths.join(', ')}) without the owner's approval. Raise a card: th propose --class access --spec '{"op":"repo.change","args":{"paths":[…],"base":"${c.base}"}}'.`;
  }
  return null;
}

/** A shell subagent's command (night-step, coder): th only to read, and no push to main. */
function subagentSegment(seg, name) {
  const {cmd, args} = unwrap(seg.words);
  const th = thSub({cmd, args});
  if (th && (!SUBAGENT_TH.has(th.sub) || (th.sub === 'brief' && th.rest.includes('--claim'))))
    return `The ${name} runs th only to read (not th ${th.sub}): hand what it found back, and the calling session writes it.`;
  const push = cmd === 'git' ? gitPush(args) : null;
  if (push && (push.implicit || push.dests.includes('main'))) return `The ${name} pushes only to a claude/<slug> branch, named explicitly (never main).`;
  return null;
}

/** A `gh api` call that writes contents, git objects or refs: any method but GET (fields make it a
 * POST) to repos/…/contents or repos/…/git (refs live there), or a GraphQL mutation. Every word is
 * checked, so an option value that looks like a path can't hide the endpoint. */
function ghApiWrites(args) {
  let explicit = null, fields = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-X' || a === '--method') explicit = String(args[++i] ?? '').toUpperCase();
    else if (a.startsWith('--method=')) explicit = a.slice(9).toUpperCase();
    else if (/^-X./.test(a)) explicit = a.slice(2).toUpperCase();
    else if (/^(-[fF]|--field|--raw-field|--input)(=|$)/.test(a) || /^-[fF]./.test(a)) fields = true;
  }
  const method = explicit ?? (fields ? 'POST' : 'GET');
  const words = args.map(a => a.replace(/^https?:\/\/[^/]+/, '').replace(/^\//, ''));
  if (words.includes('graphql') && args.some(a => /\bmutation\b/i.test(a) || /^--input/.test(a))) return true;
  return method !== 'GET' && words.some(w => /(^|\/)repos\/[^/]+\/[^/]+\/(contents|git)(\/|$|\?)/.test(w));
}

const SESSION_ID = 'A command may not set, clear or name the session id: th speaks only as this session.';
/** `env -i` (or `-`, `--ignore-environment`) among env's own options: th would lose the session id. */
function envCleared(words) {
  return words.some((w, i) => {
    if (!/(^|\/)env$/.test(w)) return false;
    for (let k = i + 1; k < words.length; k++) {
      const a = words[k];
      if (a === '-' || a === '--ignore-environment' || /^-[a-zA-Z]*i[a-zA-Z]*$/.test(a)) return true;
      if (a === '-u' || a === '-C' || a === '-S') { k++; continue; }
      if (!a.startsWith('-') && !/^[A-Za-z_]\w*=/.test(a)) return false;
    }
    return false;
  });
}
const kindIsError = rest => rest.some((a, i) => a === '--kind=error' || (a === '--kind' && rest[i + 1] === 'error'));
const isRevert = ctx => { try { return /^Revert "/.test(ctx.headSubject?.() ?? ''); } catch { return false; } };
const protectedReason = path => `${path} is a protected path (mind/CONSTITUTION.md, .claude/**, mind/hooks/**, .github/**). Changing it needs the owner's approval for this branch's base: th propose --class access --spec '{"op":"repo.change","args":{"paths":[…],"base":"<commit>"}}', then th approved checks it.`;

const PIPE_TO_SHELL = 'Running downloaded code straight from curl or wget is not allowed: save it, read it, then run it.';
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'python', 'python3', 'node', 'perl', 'ruby']);
const SH_FAMILY = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
/** Options that take the next word as their value, per interpreter (the value is not the program). */
const VALUE_OPTS = {
  sh: ['-o', '+o', '-O', '+O', '--rcfile', '--init-file'],
  python: ['-W', '-X', '--check-hash-based-pycs'],
  node: ['-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions', '--input-type'],
  perl: ['-I', '-M', '-m', '-x'],
  ruby: ['-r', '-I', '-C', '-E', '--encoding'],
};
/** Inline-program options: the next word is the program (a missing one comes from stdin, `xargs bash -c`). */
const INLINE = {
  sh: a => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a),
  python: a => /^-[a-zA-Z]*c$/.test(a),
  node: a => ['-e', '--eval', '-p', '--print', '-pe'].includes(a),
  perl: a => /^-[a-zA-Z]*[eE]$/.test(a),
  ruby: a => /^-[a-zA-Z]*e$/.test(a),
};
const familyOf = cmd => (SH_FAMILY.has(cmd) ? 'sh' : cmd === 'python3' ? 'python' : cmd);
/** A device that is the interpreter's own stdin, or a pipe from a process substitution. */
const STDIN_FILE = /^(-|\/dev\/stdin|\/dev\/fd\/\d+|\/proc\/self\/fd\/\d+)$/;
/** Text that holds a command or process substitution (an empty word is a quoted `…` the parser dropped). */
const SUBSTITUTED = text => text === '' || /\$\(|`|<\(/.test(text);
/** A curl or wget inside $(…), `…` or <(…) in the raw command line. */
const DOWNLOAD_SUBST = /(\$\(|<\(|`)(?:[^)`]*?[\s/;|&(])?(?:curl|wget)\b/;

/** Where an interpreter takes its program from: stdin, inline text, a file, or a module. */
function programOf(cmd, args) {
  const fam = familyOf(cmd);
  if (fam === 'eval') return {from: 'inline', text: args.join(' ')};
  if (fam === 'source' || fam === '.') return args.length ? {from: 'file', text: args[0]} : {from: 'stdin'};
  const takesValue = VALUE_OPTS[fam] ?? [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') return args[i + 1] === undefined ? {from: 'stdin'} : {from: 'file', text: args[i + 1]};
    if (a === '-') return {from: 'stdin'};
    if (INLINE[fam]?.(a)) return args[i + 1] === undefined ? {from: 'stdin'} : {from: 'inline', text: args[i + 1]};
    if (fam === 'sh' && /^-[a-zA-Z]*s[a-zA-Z]*$/.test(a)) return {from: 'stdin'};
    if (fam === 'python' && a === '-m') return {from: 'module'};
    if (takesValue.includes(a)) { i++; continue; }
    if (/^[-+]./.test(a)) continue;
    return {from: 'file', text: a};
  }
  return {from: 'stdin'};
}
/** A download and an interpreter that runs it as code, in one command line: the interpreter reads its
 * program from stdin (no program, `-s`, `-`, /dev/stdin, `xargs bash -c`), or its program, inline or
 * as a file, is a command or process substitution with curl or wget in it (`bash -c "$(curl …)"`,
 * `bash <(curl …)`, `eval "$(wget -O- …)"`). A program given inline (`python3 -c '…'`) or a file
 * (`node script.mjs`) reads the download as data. */
function pipesDownloadIntoShell(segs, command) {
  const cmds = segs.map(seg => unwrap(seg.words));
  if (!cmds.some(c => c.cmd === 'curl' || c.cmd === 'wget')) return false;
  const substituted = DOWNLOAD_SUBST.test(command);
  return cmds.some(c => {
    if (!SHELLS.has(c.cmd) && !['eval', 'source', '.'].includes(c.cmd)) return false;
    const p = programOf(c.cmd, c.args);
    if (p.from === 'stdin') return true;
    if (p.from === 'file' && STDIN_FILE.test(p.text)) return true;
    return substituted && (p.from === 'file' || p.from === 'inline') && SUBSTITUTED(p.text);
  });
}
/**
 * @param {{tool_name?: string, tool_input?: Record<string, any>}} input
 * @param {Context} ctx
 * @returns {string|null} deny reason, or null to let the normal permission flow decide
 */
export function decide(input, ctx) {
  if (!ctx.role) return null; // not a mind session (the owner's own Claude Code)
  if (!ROLES.includes(ctx.role)) return `Unknown TH_ROLE "${ctx.role}": every tool is denied until it is chat, night or reflex.`;
  const tool = input.tool_name ?? '';
  const ti = input.tool_input ?? {};
  // Each of the mind's own subagents (when Claude Code names it) has its tools and nothing else.
  const agent = Object.hasOwn(AGENTS, input.agent_type ?? '') ? AGENTS[input.agent_type] : null;
  if (agent && !agent.tools.includes(tool) && !(agent.connectors && mailRead(tool)))
    return `The ${input.agent_type} has only ${agent.tools.join(', ')}${agent.connectors ? ' and the mail and file connectors\' read tools' : ''} (not ${tool}).`;
  // The reflex starts only its own subagents; chat and night start any (owner, 2026-12-11).
  if ((tool === 'Agent' || tool === 'Task') && ctx.role === 'reflex') {
    const name = String(ti.subagent_type ?? '');
    const ok = [...Object.keys(AGENTS).filter(a => AGENTS[a].roles.includes(ctx.role)), ...(BUILT_IN[ctx.role] ?? [])];
    if (!ok.includes(name)) return `The ${ctx.role} role starts only these subagents: ${ok.join(', ')} (not ${name || 'a nameless one'}).`;
  }
  if (tool === 'Bash') {
    const segs = parseShell(String(ti.command ?? ''));
    for (const seg of segs) {
      const reason = checkSegment(seg, ctx) ?? (agent ? subagentSegment(seg, input.agent_type) : null);
      if (reason) return reason;
    }
    // Kept with full capability (2026-12-11): downloaded code is never run straight from the pipe.
    if (pipesDownloadIntoShell(segs, String(ti.command ?? ''))) return PIPE_TO_SHELL;
    return null;
  }
  const path = ti.file_path ?? ti.notebook_path ?? ti.path;
  if (READ_TOOLS.includes(tool) || WRITE_TOOLS.includes(tool)) {
    const targets = [path, ti.glob, ti.pattern && tool === 'Glob' ? ti.pattern : undefined].filter(p => typeof p === 'string');
    if (targets.some(p => isEnvFile(p) || isProcEnviron(p))) return 'Reading or writing .env files and process environments is not allowed.';
  }
  if (WRITE_TOOLS.includes(tool) && typeof path === 'string') {
    if (unapproved([path], ctx)) return protectedReason(path);
    if (ctx.role === 'reflex' && !insideTmp(path, ctx)) return `The reflex role may write files only under $TMPDIR (not ${path}).`;
  }
  // The night's songs (RUNTIME.md §6.4, §12.1): once it has read songs' tags (the Worker's record),
  // no web lookup or MCP tool, which could carry their titles out (the notes are what it knows).
  if (ctx.role === 'night' && webTool(tool) && ctx.songsRead?.()) return SONGS_WEB;
  // Connectors (owner, 2026-12-11): the session and every subagent may read with any connector
  // (search, get, list, read, download), Gmail and Drive included. What sends, shares, changes or
  // deletes reaches people or can't be undone, so it stays closed; those go through a card.
  if (tool.startsWith('mcp__') && ctx.role === 'reflex') return 'The reflex role uses no connectors.';
  if (tool.startsWith('mcp__') && !connectorRead(tool)) return mailServer(tool) ? NOT_BUILT : CONNECTOR_CLOSED;
  if (tool === 'WebFetch' && typeof ti.url === 'string') {
    const host = hostOf(ti.url);
    if (ctx.role === 'reflex' && host && !hostAllowed(host, ctx.allowedHosts)) return `The reflex role may not fetch ${host}.`;
  }
  return null;
}
