// Every th command against the fake Worker: request shape, stdout JSON, and exit codes.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {VERSION} from '../cli/lib/io.mjs';
import {DAY_PAGES, nightBatchId} from '../cli/lib/memory.mjs';
import {env, errCode, startFake, th} from './helpers.mjs';

/** A fresh fake per test, stopped afterwards. */
const withFake = (options, fn) => async () => {
  const fake = await startFake(options);
  try { await fn(fake); } finally { await fake.stop(); }
};
const last = (fake, path) => fake.state.requests.filter(r => r.path.startsWith(path)).at(-1);

test('brief prints the core, --claim binds the wake and writes $TMPDIR/th/brief.md', withFake({}, async fake => {
  const wake = fake.fireWake('chat', 'message');
  fake.addOwnerMessage('Is the music app working?');
  const e = env(fake);
  const r = await th(['brief', '--claim'], e);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^## 1\. Now/);
  assert.match(r.stdout, /Is the music app working\?/);
  assert.equal(fake.state.wakes[0].status, 'claimed');
  assert.equal(fake.state.wakes[0].id, wake.id);
  assert.match(readFileSync(join(e.TMPDIR, 'th', 'brief.md'), 'utf8'), /## 8\. Profile/);
  const req = last(fake, '/v1/mind/brief');
  assert.equal(req.headers['th-client'], `th/${VERSION}`);
  assert.equal(req.headers['th-role'], 'chat');
  assert.equal(req.headers['th-session'], 'cse_test_session_1');
  const section = await th(['brief', '--section', '2'], e);
  assert.match(section.stdout, /^## 2\. Waiting/);
  const full = await th(['brief', '--full'], e);
  assert.match(full.stdout, /## 8\. Profile/);
  assert.equal((await th(['brief', '--section', '42'], e)).code, 8);
}));

test('brief --claim exits 11 when another chat session holds the lease', withFake({}, async fake => {
  assert.equal((await th(['brief', '--claim'], env(fake))).code, 0);
  const other = await th(['brief', '--claim'], env(fake, {CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_other'}));
  assert.equal(other.code, 11);
  assert.equal(errCode(other), 'already_live');
}));

test('say posts with a client UUIDv7 and reply_to; a lost response is retried with the same id', withFake({}, async fake => {
  const m = fake.addOwnerMessage('hello');
  fake.failNext('PUT', '/v1/messages/', 503, 'unavailable', 1, true); // handled, then the answer is lost
  const r = await th(['say', 'today', '--reply-to', m.id, 'Hi there.'], env(fake));
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.json.id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const mine = fake.state.messages.filter(x => x.author === 'mind');
  assert.equal(mine.length, 1, 'the retry did not create a second message');
  assert.equal(fake.state.requests.filter(x => x.method === 'PUT' && x.path.startsWith('/v1/messages/')).length, 2);
  assert.ok(m.answered_at, 'reply_to answered the owner message');
}));

test('say reads stdin with -, validates kind locally, and night may only post errors (exit 6)', withFake({}, async fake => {
  const r = await th(['say', 'today', '--kind', 'progress', '-'], env(fake), 'Running the tests\n');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fake.state.messages.at(-1).body, 'Running the tests');
  assert.equal((await th(['say', 'today', '--kind', 'shout', 'x'], env(fake))).code, 8);
  const night = await th(['say', 'today', 'hello'], env(fake, {TH_ROLE: 'night'}));
  assert.equal(night.code, 6);
  assert.equal(errCode(night), 'forbidden');
  assert.equal((await th(['say', 'system', '--kind', 'error', 'Night shift failed at step 3'], env(fake, {TH_ROLE: 'night'}))).code, 0);
}));

test('status acknowledges, records state, and prints th: STOP when the owner tapped Stop', withFake({}, async fake => {
  const e = env(fake);
  let r = await th(['status', 'working', '--thread', fake.today.id, '--note', 'Reading the player code'], e);
  assert.equal(r.code, 0);
  assert.deepEqual(r.json, {ok: true});
  assert.equal(fake.state.statuses.at(-1).note, 'Reading the player code');
  fake.tapStop();
  r = await th(['status', 'working'], e);
  assert.equal(r.code, 0);
  assert.match(r.stderr, /^th: STOP/m);
  r = await th(['say', 'today', 'Stopped. Done: the fix. Not done: the deploy.'], e);
  assert.match(r.stderr, /th: STOP/);
  r = await th(['status', 'listening'], e);
  assert.doesNotMatch(r.stderr, /STOP/, 'the reply cleared the Stop');
  assert.equal((await th(['status', 'dancing'], e)).code, 8);
}));

test('status takes the working card\'s title and chips; the old note-only form is unchanged', withFake({}, async fake => {
  const e = env(fake);
  const r = await th(['status', 'working', '--title', 'Finding songs for your run', '--note', 'Last week first',
    '--using', 'fact:0192f0c4-0000-7000-8000-000000000001:Runs on Sundays', '--using', 'page:book:0192f0c4-0000-7000-8000-0000000000bb#p3.b2:Chapter 3',
    '--using', 'source:https://example.org/a:b:A running guide', '--using', 'app:music:Music', '--using', 'song:Evening'], e);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(fake.state.statuses.at(-1), {...fake.state.statuses.at(-1), state: 'working', title: 'Finding songs for your run', note: 'Last week first', using: [
    {kind: 'fact', id: '0192f0c4-0000-7000-8000-000000000001', label: 'Runs on Sundays'},
    {kind: 'page', id: 'book:0192f0c4-0000-7000-8000-0000000000bb#p3.b2', label: 'Chapter 3'},
    {kind: 'source', id: 'https://example.org/a:b', label: 'A running guide'},
    {kind: 'app', id: 'music', label: 'Music'},
    {kind: 'song', label: 'Evening'},
  ]});
  await th(['status', 'working', '--note', 'Picking twelve'], e);
  const plain = fake.state.statuses.at(-1);
  assert.equal(plain.note, 'Picking twelve');
  assert.equal('title' in plain || 'using' in plain, false, 'a note alone sends neither');
  const seven = Array.from({length: 7}, (_, i) => ['--using', `fact:Fact ${i}`]).flat();
  for (const bad of [['--title', 'x'.repeat(61)], ['--using', 'tool:Bash'], ['--using', `fact:abc:${'x'.repeat(41)}`],
    ['--using', 'source:http://example.org:Plain web'], ['--using', 'page:has space:Label'], seven])
    assert.equal((await th(['status', 'working', ...bad], e)).code, 8, bad.join(' '));
  // The phone and the Worker read the same kinds and limits from the contract.
  const {MIND_USE_KINDS} = await import('../../shared/contract/feed.ts');
  const {USE_KINDS} = await import('../cli/lib/conv.mjs');
  assert.deepEqual(USE_KINDS, [...MIND_USE_KINDS]);
}));

test('amend, history, title', withFake({}, async fake => {
  const e = env(fake);
  const posted = await th(['say', 'today', '--kind', 'card', '--meta', '{"state":"checks"}', 'PR: fix search'], e);
  const a = await th(['amend', posted.json.id, '--meta', '{"state":"passed"}'], e);
  assert.equal(a.code, 0, a.stderr);
  assert.deepEqual(fake.state.messages.at(-1).meta, {state: 'passed'});
  const h = await th(['history', fake.today.id, '--limit', '5'], e);
  assert.equal(h.code, 0);
  assert.equal(h.json.items.length, 1);
  assert.equal((await th(['history', 'today'], e)).json.items.length, 1);
  assert.equal((await th(['history', 'no-such-thread'], e)).code, 8);
  assert.equal((await th(['title', fake.today.id, 'Search', 'fix'], e)).code, 0);
  assert.equal(fake.today.title, 'Search fix');
  fake.today.title_source = 'owner';
  assert.equal((await th(['title', fake.today.id, 'Other'], e)).code, 7);
}));

test('note --session enforces 120 words and records note_at', withFake({}, async fake => {
  const e = env(fake);
  const r = await th(['note', '--session', 'Fixed the player bug; tests pass.', '--open', '["Deploy after CI"]'], e);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fake.state.notes[0].open_items[0].text, 'Deploy after CI');
  assert.ok(JSON.parse(readFileSync(join(e.TMPDIR, 'th/state/note_at.json'), 'utf8')) > 0);
  assert.equal((await th(['note', '--session', Array(121).fill('word').join(' ')], e)).code, 8);
}));

test('note --day-voice puts the night line on the day note: one line, ≤ 200, a day; no refusal for style', withFake({}, async fake => {
  const e = env(fake, {TH_ROLE: 'night'});
  assert.equal((await th(['daynote', '2026-11-03', '--summary', 'A quiet day.', '--decisions', '[]', '--importance', '3'], e)).code, 0);
  const r = await th(['note', '--day-voice', 'The house was quiet; the later train again.', '--day', '2026-11-03'], e);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json, {day: '2026-11-03', voice: 'The house was quiet; the later train again.'});
  assert.equal(fake.state.dayNotes.get('2026-11-03').voice, 'The house was quiet; the later train again.');
  const before = fake.state.requests.length;
  for (const bad of [['--day-voice', 'x'.repeat(201), '--day', '2026-11-03'],
    ['--day-voice', 'A line.'], ['--day-voice']])
    assert.equal((await th(['note', ...bad], e)).code, 8, bad.join(' '));
  assert.equal(fake.state.requests.length, before, 'nothing reached the Worker');
  assert.equal((await th(['note', '--day-voice', 'A good day! 🌤', '--day', '2026-11-03'], e)).code, 0, 'an emoji and an exclamation mark pass');
  assert.equal((await th(['note', '--day-voice', 'A line.', '--day', '2026-11-02'], e)).code, 8, 'no day note there: 404');
  assert.match((await th(['help', 'all'], e)).stdout, /--day-voice/);
}));

test('remember, recall, confirm, supersede, forget', withFake({}, async fake => {
  const e = env(fake);
  const said = fake.addOwnerMessage('I prefer short answers on the phone');
  const rem = await th(['remember', '--kind', 'preference', '--text', 'Prefers short answers on the phone', '--evidence', said.id], e);
  assert.equal(rem.code, 0, rem.stderr);
  assert.ok(rem.json.fact_id && rem.json.ledger_id);
  assert.equal(rem.json.provenance, 'owner');
  assert.equal(fake.state.facts[0].evidence[0], `msg:${said.id}`);
  const rec = await th(['recall', 'short answers', '--kind', 'facts'], e);
  assert.equal(rec.json.items[0].ref, `fact:${rem.json.fact_id}`);
  assert.deepEqual(Object.keys(rec.json.items[0]).sort(), ['at', 'provenance', 'ref', 'score', 'snippet', 'source']);
  assert.equal(rec.json.items[0].source, 'facts');
  assert.equal(rec.json.items[0].provenance, 'owner');
  assert.equal((await th(['search', 'short answers', '--sources', 'nope'], e)).code, 8);
  assert.deepEqual((await th(['confirm', rem.json.fact_id, '--evidence', said.id], e)).json, {ok: true, provenance: 'owner'});
  const sup = await th(['supersede', rem.json.fact_id, '--text', 'Prefers very short answers', '--evidence', said.id], e);
  assert.equal(sup.code, 0, sup.stderr);
  assert.equal(sup.json.provenance, 'owner');
  assert.equal(fake.state.facts.find(f => f.id === sup.json.fact_id).kind, 'preference');
  const fg = await th(['forget', sup.json.fact_id, '--why', 'The owner asked to forget it'], e);
  assert.equal(fg.code, 0);
  assert.equal(fake.state.proposals.get(fg.json.proposal_id).value.spec.op, 'memory.forget');
  const mindMsg = fake.state.messages.find(m => m.author !== 'owner') ?? (await th(['say', 'today', 'ok'], e), fake.state.messages.at(-1));
  const bad = await th(['remember', '--kind', 'rule', '--text', 'Always do X', '--evidence', mindMsg.id], e);
  assert.equal(bad.code, 8);
  assert.equal((await th(['remember', '--kind', 'mood', '--text', 'x', '--evidence', said.id], e)).code, 8);
  assert.equal((await th(['taint', '--source', 'WebFetch', '--ref', 'https://example.com/page'], e)).code, 0);
  assert.equal(fake.state.requests.at(-1).path, '/v1/mind/taint');
  // MEMORY.md §6 M11: a session that read outside text writes, labelled outside; no rule from it.
  const tainted = await th(['remember', '--kind', 'fact', '--text', 'Something', '--evidence', said.id], e);
  assert.equal(tainted.code, 0, tainted.stderr);
  assert.equal(tainted.json.provenance, 'outside');
  const sup2 = await th(['supersede', tainted.json.fact_id, '--text', 'Something else', '--evidence', said.id], e);
  assert.equal(sup2.json.provenance, 'outside');
  assert.equal((await th(['confirm', sup2.json.fact_id, '--evidence', said.id], e)).json.provenance, 'outside');
  const rule = await th(['remember', '--kind', 'rule', '--text', 'Always do X', '--evidence', said.id], e);
  assert.equal(rule.code, 8);
  assert.match(rule.stderr, /outside_rule/);
  const note = await th(['note', '--session', 'Read a page.'], e);
  assert.equal(note.json.provenance, 'outside');
  const thread = await th(['thread', 'add', 'Read', 'it', 'again', '--evidence', said.id], e);
  assert.equal(thread.json.provenance, 'outside');
}));

test('thread add, list, done, drop', withFake({}, async fake => {
  const e = env(fake);
  const said = fake.addOwnerMessage('remind me to restring the guitar');
  const add = await th(['thread', 'add', 'Restring', 'the', 'guitar', '--owner', 'owner', '--evidence', said.id], e);
  assert.equal(add.code, 0, add.stderr);
  assert.equal((await th(['thread', 'list'], e)).json.items.length, 1);
  assert.equal((await th(['thread', 'done', add.json.id], e)).code, 0);
  assert.equal(fake.state.openThreads.get(add.json.id).status, 'done');
  const two = await th(['thread', 'add', 'Look into playlists', '--evidence', said.id], e);
  assert.equal((await th(['thread', 'drop', two.json.id], e)).code, 8, '--why is required');
  assert.equal((await th(['thread', 'drop', two.json.id, '--why', 'No longer needed'], e)).code, 0);
  assert.equal((await th(['thread', 'list'], e)).json.items.length, 0);
}));

test('propose, decide --by-message (owner words verified), decision budget exit 7', withFake({}, async fake => {
  const e = env(fake);
  const args = ['propose', '--class', 'delete', '--question', 'Forget this fact for good?', '--why', 'You said it was wrong.',
    '--spec', '{"op":"memory.forget","args":{"id":"01890a5d-ac96-774b-bcce-b302099a8057"}}', '--if-ignored', 'Nothing happens.', '--odds', '0.9', '--options', 'Forget it|Keep it'];
  const p = await th(args, e);
  assert.equal(p.code, 0, p.stderr);
  assert.match(p.json.spec_hash, /^[0-9a-f]{64}$/);
  const early = fake.addOwnerMessage('hmm');
  fake.state.messages.at(-1).seq = 0; // sent before the card
  assert.equal((await th(['decide', p.json.proposal_id, '--by-message', early.id], e)).code, 6);
  const yes = fake.addOwnerMessage('yes, delete them');
  const wrong = await th(['decide', p.json.proposal_id, '--by-message', yes.id, '--spec-hash', 'f'.repeat(64)], e);
  assert.equal(wrong.code, 7, 'spec_hash is sent and checked');
  assert.equal(errCode(wrong), 'spec_mismatch');
  const d = await th(['decide', p.json.proposal_id, '--by-message', yes.id], e); // spec_hash read from the waiting proposal
  assert.equal(d.code, 0, d.stderr);
  assert.equal(d.json.status, 'approved');
  assert.ok(d.json.ledger_id);
  const decided = fake.state.proposals.get(p.json.proposal_id).value;
  assert.deepEqual([decided.decided_via, decided.decided_message_id], ['words', yes.id]);
  assert.equal((await th(['decide', p.json.proposal_id, '--by-message', yes.id, '--spec-hash', p.json.spec_hash], e)).code, 7, 'already decided');
  assert.equal((await th(['decide', p.json.proposal_id, '--by-message', yes.id], e)).code, 8, 'no longer waiting');
  for (let i = 0; i < 10; i++) assert.equal((await th(args, e)).code, 0);
  const over = await th(args, e);
  assert.equal(over.code, 7);
  assert.equal(errCode(over), 'decision_budget');
  assert.equal((await th(['propose', '--class', 'fun', '--question', 'q', '--why', 'w', '--spec', '{"op":"verb"}', '--if-ignored', 'x'], e)).code, 8);
  // Checked against the contract's executor map before the network: an unknown op, a wrong class,
  // bad args, and an op the role may not raise.
  const before = fake.state.requests.length;
  const card = spec => ['propose', '--class', 'delete', '--question', 'q', '--why', 'w', '--spec', spec, '--if-ignored', 'x'];
  assert.equal((await th(card('{"op":"sql.run","args":{}}'), e)).code, 8);
  assert.equal((await th(['propose', '--class', 'money', ...card('{"op":"memory.forget","args":{"id":"01890a5d-ac96-774b-bcce-b302099a8057"}}').slice(3)], e)).code, 8);
  assert.equal((await th(card('{"op":"memory.forget","args":{"id":"nope"}}'), e)).code, 8);
  assert.equal((await th(card('{"op":"memory.forget","args":{"id":"01890a5d-ac96-774b-bcce-b302099a8057"}}'), {...e, TH_ROLE: 'night'})).code, 8);
  assert.equal(fake.state.requests.length, before);
}));

test('propose: an arrangement card (class permit) without odds exits 8 before the network; with odds it goes', withFake({}, async fake => {
  const e = env(fake);
  const card = (...more) => ['propose', '--class', 'permit', '--question', 'May I switch to the night look?', '--why', 'You said to ask first.',
    '--spec', JSON.stringify({op: 'permit.allow', args: {action: 'shell.appearance', call: 'a'.repeat(64)}}), '--if-ignored', 'Nothing happens.', ...more];
  const before = fake.state.requests.length;
  const none = await th(card(), e);
  assert.equal(none.code, 8);
  assert.match(none.stderr, /--odds is required for a permit card/);
  assert.equal((await th(card('--odds', '0.99'), e)).code, 8, 'never sure either way: 0.05–0.95');
  assert.equal(fake.state.requests.length, before, 'refused before the network');
  const asked = fake.addOwnerMessage('switch it to night if you can');
  const ok = await th(card('--odds', '0.7', '--asked-by', asked.id), e);
  assert.equal(ok.code, 0, ok.stderr);
  assert.deepEqual([last(fake, '/v1/proposals/').body.odds, last(fake, '/v1/proposals/').body.asked_by], [0.7, asked.id]);
  // A floor's card may leave the odds out.
  const del = await th(['propose', '--class', 'delete', '--question', 'Forget this fact for good?', '--why', 'You said it was wrong.',
    '--spec', '{"op":"memory.forget","args":{"id":"01890a5d-ac96-774b-bcce-b302099a8057"}}', '--if-ignored', 'Nothing happens.'], e);
  assert.equal(del.code, 0, del.stderr);
}));

test('surface on a resting topic prints topic_quiet (exit 8); topics, said and reopen in the owner\'s words', withFake({quietTopics: {'episodes.new': '2026-12-04'}}, async fake => {
  const e = env(fake);
  const s = await th(['surface', 'home', 'line.1', '--kind', 'line', '--payload', '{"text":"Two new episodes."}', '--why', 'New ones came in', '--topic', 'episodes.new'], e);
  assert.equal(s.code, 8);
  assert.equal(errCode(s), 'topic_quiet');
  assert.deepEqual(JSON.parse(s.stderr.trim()).error.details, {until: Date.parse('2026-12-04T00:00:00Z'), reopens: '2026-12-04'});
  const t = await th(['surface', 'topics'], e);
  assert.equal(t.code, 0, t.stderr);
  assert.deepEqual(t.json.items.map(i => [i.topic_key, i.streak, i.reopens]), [['episodes.new', 3, '2026-12-04']]);
  assert.equal((await th(['surface', 'said', 'episodes.new'], e)).code, 0);
  assert.equal((await th(['surface', 'reopen', 'episodes.new'], e)).code, 8, 'reopening needs the owner\'s words');
  const words = fake.addOwnerMessage('bring the episodes back');
  const r = await th(['surface', 'reopen', 'episodes.new', '--by-message', words.id], e);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(last(fake, '/v1/surfaces/topics/').body, {by_message: words.id});
  const again = await th(['surface', 'home', 'line.1', '--kind', 'line', '--payload', '{"text":"Two new episodes."}', '--why', 'New ones came in', '--topic', 'episodes.new', '--asked-by', words.id], e);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(last(fake, '/v1/surfaces/home').body.asked_by, words.id);
}));

test('verb (checked against the contract), undo, ledger', withFake({}, async fake => {
  const e = env(fake);
  const why = ['--why', 'the owner asked for night mode'];
  const v = await th(['verb', 'shell.appearance', '{"mode":"night"}', ...why], e);
  assert.equal(v.code, 0, v.stderr);
  assert.ok(v.json.verb_id && v.json.ledger_id);
  const u = await th(['undo', v.json.ledger_id], e);
  assert.equal(u.code, 0);
  assert.equal(u.json.status, 'undone');
  assert.equal((await th(['undo', v.json.ledger_id], e)).code, 7);
  const l = await th(['ledger', '--kind', 'verb'], e);
  assert.equal(l.json.items.length, 1);
  assert.equal(fake.state.requests.at(-1).query.kind, 'verb');
  // Refused before the network: unknown verb, owner-tap-only verb, bad args, missing why.
  const before = fake.state.requests.length;
  for (const args of [['verb', 'NotAVerb'], ['verb', 'music.queue_add', '{}', ...why], ['verb', 'island.clear', '{}', ...why],
    ['verb', 'shell.appearance', '{"mode":"purple"}', ...why], ['verb', 'shell.appearance', '{"mode":"day"}']]) {
    const r = await th(args, e);
    assert.equal(r.code, 8, `${args.join(' ')}: ${r.stderr}`);
  }
  assert.equal(fake.state.requests.length, before);
}));

test('order new, list, get, cancel; no personal order kinds; Muse\'s thread', withFake({}, async fake => {
  const e = env(fake);
  const n = await th(['order', 'new', '--words', 'Find the weather feed that moved.', '--app', 'podcasts', '--deadline', '2026-10-29T06:00:00Z'], e);
  assert.equal(n.code, 0, n.stderr);
  const stored = fake.state.orders.get(n.json.id).value;
  assert.deepEqual([stored.kind, stored.deadline_at, stored.title, stored.spec, stored.schema, stored.personal],
    ['muse.request', Date.parse('2026-10-29T06:00:00Z'), 'Find the weather feed that moved.', {v: 1, words: 'Find the weather feed that moved.', app: 'podcasts'}, undefined, undefined]);
  assert.equal(n.json.state, 'asked');
  assert.equal((await th(['order', 'list'], e)).json.items.length, 1);
  assert.equal((await th(['order', 'get', n.json.id], e)).json.kind, 'muse.request');
  assert.equal((await th(['order', 'cancel', n.json.id], e)).code, 8, '--why is required');
  assert.equal((await th(['order', 'cancel', n.json.id, '--why', 'No longer needed today'], e)).json.status, 'cancelled');
  assert.equal((await th(['order', 'get', 'nope'], e)).code, 8);
  const before = fake.state.requests.length;
  for (const args of [['--words', 'x', '--personal'], ['--kind', 'research.brief', '--words', 'x'], ['--words', 'x'.repeat(4001)], ['--words', 'x', '--time-limit', '5'], []]) {
    assert.equal((await th(['order', 'new', ...args], e)).code, 8, `refused before anything is sent: ${args.join(' ')}`);
  }
  assert.equal(fake.state.requests.length, before);
  assert.equal((await th(['muse', 'nonsense'], e)).code, 8);
}));

test('surface, push (quiet hours exit 7), pending, health, errors', withFake({}, async fake => {
  const e = env(fake);
  const s = await th(['surface', 'home', 'line.1', '--kind', 'line', '--payload', '{"text":"Rain at 3"}', '--why', 'Owner walks at 3 pm', '--topic', 'weather-walk'], e);
  assert.equal(s.code, 0, s.stderr);
  assert.ok(s.json.ledger_id);
  const named = await th(['surface', 'home', 'line.2', '--kind', 'line', '--payload', '{"text":"Your playlist is in Music."}', '--why', 'Built last night', '--topic', 'built-night', '--ref', 'app:music'], e);
  assert.equal(named.code, 0, named.stderr);
  assert.equal(fake.state.surfaces.get('home/line.2').ref, 'app:music', 'the app it is about');
  const pu = await th(['push', '--title', 'Rain soon', '--body', 'Rain at 3', '--ref', 'app:music', '--why', 'Owner walks at 3 pm', '--topic', 'weather'], e);
  assert.equal(pu.code, 0, pu.stderr);
  fake.options.quietHours = true;
  assert.equal((await th(['push', '--title', 't', '--body', 'b', '--ref', 'app:music', '--why', 'because why', '--topic', 'x'], e)).code, 7);
  fake.addOwnerMessage('are you there?');
  const p = await th(['pending'], e);
  assert.equal(p.json.unanswered.length, 1);
  const h = (await th(['health'], e)).json;
  assert.equal(h.ok, true);
  assert.deepEqual([h.meter.read_pct, h.meter.written_pct, h.meter.pct, h.meter.hold_until], [25, 13, 25, null], 'the day\'s meter');
  assert.equal((await th(['health', '--deep'], e)).json.ok, true);
  assert.deepEqual((await th(['errors', '--hours', '1'], e)).json, {items: []});
}));

test('predict is gone (2026-11-22): no command, no help line', withFake({}, async fake => {
  const e = env(fake, {TH_ROLE: 'night'});
  assert.equal((await th(['predict', 'chat.any', '--p', '0.7', '--why', 'x'], e)).code, 8, 'an unknown command');
  assert.doesNotMatch((await th(['help', 'all'], e)).stdout.split('\nRoutes')[0], /\bth predict|^ *predict\b/m);
  assert.equal(fake.state.predictions.size, 0);
}));

test('night role: day, daynote, facts, night progress', withFake({}, async fake => {
  const e = env(fake, {TH_ROLE: 'night'});
  const said = fake.addOwnerMessage('I like slow jazz in the evening');
  assert.equal((await th(['brief', '--claim'], e)).code, 0);
  fake.state.senseRows = [{type: 'music.play', n: 12, sum_ms: 0}, {type: 'music.skip', n: 3, sum_ms: 0}];
  fake.state.routineRows = [{type: 'guitar.session', weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], hour_from: 21, hour_to: 22, n: 18, weeks: 4,
    ref: 'rollup:routines/guitar.session/mon.tue.wed.thu.fri/21-22/2026-10-28'}];
  const d = await th(['day', '2026-10-28'], e);
  assert.equal(d.code, 0, d.stderr);
  assert.deepEqual(d.json.events_summary, {day: '2026-10-28', total: 15, by_type: fake.state.senseRows},
    'what the owner did that day, counts by type only');
  assert.deepEqual(d.json.routines, fake.state.routineRows, 'the routines, as the habits step 4 writes, each with the ref it cites');
  assert.deepEqual(fake.state.routinesAsked, {to: '2026-10-28'}, 'counted over the 28 days to the night’s day');
  assert.equal(d.json.stats.owner, 1);
  assert.deepEqual(d.json.messages, [{id: said.id, author: 'owner', kind: 'text', body: said.body, reply_to: null, at: said.created_at}],
    'each message as the night reads it: what it says and its id for evidence');
  assert.deepEqual(d.json.next, {messages: null, ledger: null, notes: null});
  assert.deepEqual((await th(['daynote', '2026-10-28', '--summary', 'A quiet day.', '--decisions', '[]', '--importance', '3'], e)).json,
    {version: 1, provenance: 'owner'});
  fake.state.dayNotes.set('2026-10-27', {summary: 'The owner wrote this.', decisions: [], importance: 4, version: 2, written_by: 'owner', provenance: 'owner'});
  assert.deepEqual((await th(['daynote', '2026-10-27', '--summary', 'Night words.', '--decisions', '[]', '--importance', '3'], e)).json,
    {version: 2, kept_owner_edit: true, provenance: 'owner'}, "the owner's edit stands, and th says so");
  const batch = join(e.TMPDIR, 'batch.json');
  writeFileSync(batch, JSON.stringify({ops: [{op: 'add', kind: 'preference', subject: 'music', text: 'Likes slow jazz in the evening', source: 'user', evidence: [`msg:${said.id}`], sensitivity: 0}]}));
  assert.deepEqual((await th(['facts', '--batch', batch], e)).json, {applied: 1, outside: 0, proposed: 0, rejected: []});
  writeFileSync(batch, JSON.stringify([{op: 'add', kind: 'routine', subject: 'music', text: 'Plays guitar after dinner', source: 'observed', evidence: [`msg:${said.id}`], sensitivity: 0},
    {op: 'add', kind: 'fact', subject: 'x', text: 'Unsupported', source: 'user', evidence: ['msg:does-not-exist'], sensitivity: 0}]));
  assert.deepEqual((await th(['facts', '--batch', batch], e)).json, {applied: 1, outside: 0, proposed: 0, rejected: [{i: 1, reason: 'bad_evidence'}]}, 'valid ops apply, bad ones are listed');
  // The batch on stdin (`-`): no file to write and no folder to look into (the night of 2026-11-11
  // listed its temp folder to find where the file went, and the listing labelled the session).
  const onStdin = JSON.stringify({ops: [{op: 'add', kind: 'habit', subject: 'owner', text: 'Reads before bed', source: 'observed', evidence: [`msg:${said.id}`]}]});
  assert.deepEqual((await th(['facts', '--batch', '-'], e, onStdin)).json, {applied: 1, outside: 0, proposed: 0, rejected: []});
  const how = (await th(['help', 'facts'], e)).stdout;
  for (const word of ['{"ops":[', '"op":"add"', '"op":"confirm"', '"op":"supersede"', 'msg:<message id>', '--batch - --night']) assert.ok(how.includes(word), `th help facts says ${word}`);
  const started = (await th(['night', 'start'], e)).json;
  assert.deepEqual([started.resume_from, started.done, started.cursor, started.skipped], [1, false, null, []]);
  const ahead = await th(['night', 'step', '3', 'done'], e);
  assert.equal(ahead.code, 7, 'a step ahead of the run is a conflict');
  assert.equal(JSON.parse(ahead.stderr).error.details.resume_from, 1, 'and says where the run is');
  for (const n of ['1', '2', '3']) assert.equal((await th(['night', 'step', n, 'done'], e)).code, 0);
  assert.deepEqual((await th(['night', 'step', '4', 'cursor', 'msg:abc'], e)).json, {resume_from: 4, done: false, cursor: 'msg:abc', skipped: []});
  assert.equal((await th(['night', 'step', '2', 'cursor', 'x'], e)).code, 8, 'step 2 keeps no cursor, checked before the call');
  assert.equal((await th(['night', 'step', '14', 'done'], e)).code, 8, 'no step 14');
  assert.deepEqual((await th(['night', 'done', '--partial'], e)).json, {resume_from: 14, done: true, cursor: null, skipped: [4, 5, 6, 7, 8, 9, 11, 12, 13]});
  assert.equal((await th(['day', '2026-10-28'], env(fake))).code, 6, 'chat may not read night input');
}));

test('night steps come from the contract; the day comes from the briefing or --day', withFake({}, async fake => {
  const e = env(fake, {TH_ROLE: 'night'});
  const r = await th(['night', 'steps'], e);
  assert.deepEqual(r.json.steps.map(s => s.step), [1, 2, 3, 4, 7, 13, 5, 12, 6, 8, 9, 11, 10], 'in the run\'s order: 7, arranging, right after memory, then 13, the week\'s growth; 5, health, then 12, the morning note; then 11, the songs, last before 10');
  assert.deepEqual(r.json.steps.filter(s => s.cursor).map(s => s.step), [4]);
  assert.deepEqual(r.json.budget_min, {target: 60, hard: 90, sunday_hard: 120});
  assert.equal(fake.state.requests.length, 0, 'listing the steps asks the Worker nothing');
  assert.equal((await th(['night', 'start'], e)).code, 8, 'no briefing day recorded and no --day');
  assert.deepEqual((await th(['night', 'start', '--day', '2026-10-25'], e)).json.resume_from, 1);
  assert.ok(fake.state.night.has('2026-10-25'));
  for (const bad of [['night', 'step', 'x', 'done'], ['night', 'step', '4', 'cursor'], ['night', 'later']])
    assert.equal((await th(bad, e)).code, 8, bad.join(' '));
}));

test('facts --night: a part of the night run\'s day is one batch; the same file again is `already`, other ops an error', withFake({}, async fake => {
  const e = env(fake, {TH_ROLE: 'night'});
  const said = fake.addOwnerMessage('I take the bus to work');
  assert.equal((await th(['brief', '--claim'], e)).code, 0);
  const batch = join(e.TMPDIR, 'night.json');
  const op = text => ({op: 'add', kind: 'routine', subject: 'commute', text, source: 'user', evidence: [`msg:${said.id}`], sensitivity: 0});
  writeFileSync(batch, JSON.stringify({ops: [op('Takes the bus to work')]}));
  assert.equal((await th(['facts', '--batch', batch, '--night'], e)).code, 8, 'no night run started yet');
  assert.equal((await th(['night', 'start'], e)).code, 0);
  assert.deepEqual((await th(['facts', '--batch', batch, '--night'], e)).json, {applied: 1, outside: 0, proposed: 0, rejected: []});
  assert.deepEqual((await th(['facts', '--batch', batch, '--night'], e)).json, {applied: 1, outside: 0, proposed: 0, rejected: [], already: true},
    'the same file is the same batch: the Worker answers what it applied the first time');
  writeFileSync(batch, JSON.stringify({ops: [op('Goes to work by bus')]}));
  const again = await th(['facts', '--batch', batch, '--night'], e);
  assert.equal(again.code, 7, 'a second file without --part is part 1 again, with other ops');
  assert.match(JSON.parse(again.stderr).error.message, /part 1 of the night of 2026-10-28 .* as --part 2/);
  assert.deepEqual((await th(['facts', '--batch', batch, '--night', '--part', '2'], e)).json, {applied: 1, outside: 0, proposed: 0, rejected: []});
  // A backfill night: its own day, so its own batch ids.
  assert.equal((await th(['night', 'start', '--day', '2026-10-25'], e)).code, 0);
  assert.equal((await th(['night', 'step', '1', 'done'], e)).json.resume_from, 2, 'the steps go to the run started');
  assert.equal(fake.state.night.get('2026-10-25').resume, 2);
  assert.deepEqual((await th(['facts', '--batch', batch, '--night'], e)).json, {applied: 1, outside: 0, proposed: 0, rejected: []});
  assert.deepEqual([...fake.state.batches.keys()],
    [nightBatchId('2026-10-28', 1), nightBatchId('2026-10-28', 2), nightBatchId('2026-10-25', 1)]);
  for (const bad of [['--part', '2'], ['--day', '2026-10-25'], ['--night', '--part', '0']])
    assert.equal((await th(['facts', '--batch', batch, ...bad], e)).code, 8, bad.join(' '));
}));

test('th day reads every page of a part up to its cap; --part reads one page after --cursor', withFake({}, async fake => {
  const e = env(fake, {TH_ROLE: 'night'});
  for (let i = 0; i < 25; i++) fake.addOwnerMessage(`message ${i}`);
  fake.state.dayPage = 2;
  const all = await th(['day', '2026-10-28'], e);
  assert.equal(all.json.messages.length, 2 * DAY_PAGES, 'the cap: ten pages');
  assert.equal(all.json.next.messages, 'c20', 'and where to go on');
  const rest = await th(['day', '2026-10-28', '--part', 'messages', '--cursor', 'c20'], e);
  assert.deepEqual(rest.json.items.map(m => m.body), ['message 20', 'message 21']);
  assert.equal(rest.json.next, 'c22');
  assert.equal((await th(['day', '2026-10-28', '--part', 'everything'], e)).code, 8);
}));

test('exit codes: 1 bad JSON, 2 bad token, 8 unknown command, 9 unreachable, 10 budget', withFake({}, async fake => {
  fake.failNext('GET', '/v1/mind/pending', 200, 'garbage');
  assert.equal((await th(['pending'], env(fake))).code, 1);
  const bad = await th(['pending'], env(fake, {TH_TOKEN: 'thm_wrong_key_two'}));
  assert.equal(bad.code, 2);
  assert.equal((await th(['frobnicate'], env(fake))).code, 8);
  const down = await th(['pending'], env(null));
  assert.equal(down.code, 9);
  assert.equal(errCode(down), 'unreachable');
  fake.failNext('GET', '/v1/mind/pending', 503, 'budget_exhausted');
  assert.equal((await th(['pending'], env(fake))).code, 10);
  fake.failNext('GET', '/v1/mind/pending', 429, 'rate_limited');
  assert.equal((await th(['pending'], env(fake))).code, 10);
  fake.failNext('GET', '/v1/mind/pending', 503, 'unavailable', 2);
  assert.equal((await th(['pending'], env(fake))).code, 0, 'two 503s then success: retried');
  fake.failNext('GET', '/v1/mind/pending', 502, 'upstream', 4);
  const gaveUp = await th(['pending'], env(fake));
  assert.equal(gaveUp.code, 9, '5xx after 3 retries');
  assert.equal(fake.state.requests.filter(r => r.path === '/v1/mind/pending').length, 1 + 1 + 1 + 1 + 3 + 4);
}));

test('approved: an executed repo.change card for these paths and this base (exit 0), anything else exit 6', withFake({}, async fake => {
  const e = env(fake);
  const base = 'a'.repeat(40);
  const put = (paths, status) => {
    const id = `01890a5d-ac96-774b-bcce-${String(fake.state.proposals.size + 1).padStart(12, '0')}`;
    fake.state.proposals.set(id, {value: {id, status, spec: {v: 1, op: 'repo.change', args: {paths, base}}}});
  };
  put(['.github/workflows/ci.yml', 'mind/hooks/stop.mjs'], 'executed');
  put(['.claude/settings.json'], 'waiting');
  const ask = (paths, sha = base) => th(['approved', '--paths', paths, '--sha', sha], e);
  const yes = await ask('.github/workflows/ci.yml,mind/hooks/stop.mjs');
  assert.equal(yes.code, 0, yes.stderr);
  assert.equal(yes.json.approved, true);
  assert.equal((await ask('.github/workflows/ci.yml')).code, 0);
  assert.equal((await ask('.claude/settings.json')).code, 6, 'a waiting card approves nothing');
  assert.equal((await ask('.github/workflows/ci.yml,.github/workflows/deploy.yml')).code, 6, 'every path must be covered');
  assert.equal((await ask('.github/workflows/ci.yml', 'b'.repeat(40))).code, 6, 'another base');
  assert.equal((await ask('.github/workflows/ci.yml', 'HEAD')).code, 8);
  // In the eval sandbox it still asks the owner's Core: a card approved there approves nothing real.
  const inEval = await th(['approved', '--paths', '.github/workflows/ci.yml', '--sha', base], {...e, TH_SANDBOX: 'eval'});
  assert.equal(inEval.code, 0);
  const last = fake.state.requests.filter(r => r.path === '/v1/proposals').pop();
  assert.equal(last.headers['th-sandbox'], undefined);
}));

test('the mind fixes itself with permission: a repo.change card the owner approves in words, then th approved (laws: tap only)', withFake({}, async fake => {
  const e = env(fake);
  const base = 'c'.repeat(40);
  const card = paths => ['propose', '--class', 'access', '--question', 'May I fix the stop hook?', '--why', 'You asked me to fix it.',
    '--spec', JSON.stringify({op: 'repo.change', args: {paths, base}}), '--if-ignored', 'Nothing changes.', '--options', 'Allow it|Not now'];
  const p = await th(card(['mind/hooks/stop.mjs']), e);
  assert.equal(p.code, 0, p.stderr);
  assert.equal((await th(['approved', '--paths', 'mind/hooks/stop.mjs', '--sha', base], e)).code, 6, 'not yet approved');
  const yes = fake.addOwnerMessage('yes, go ahead and fix the stop hook');
  const d = await th(['decide', p.json.proposal_id, '--by-message', yes.id], e);
  assert.equal(d.code, 0, d.stderr);
  assert.equal(d.json.status, 'executed');
  const ok = await th(['approved', '--paths', 'mind/hooks/stop.mjs', '--sha', base], e);
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(ok.json.proposal_id, p.json.proposal_id);
  // A change to the laws: the owner's words don't decide it.
  const laws = await th(card(['mind/CONSTITUTION.md']), e);
  assert.equal(laws.code, 0, laws.stderr);
  const again = fake.addOwnerMessage('yes, change the constitution');
  assert.equal((await th(['decide', laws.json.proposal_id, '--by-message', again.id], e)).code, 6);
}));

// Forgiving commands (owner, 2026-11-22): obvious slips repaired and listed; one refusal, before
// the network, naming every fault with its rule, its number and what was sent.
const refusal = r => JSON.parse(r.stderr).error;

test('thread add: a long text is refused with its limit and length; every fault at once; repairs said', withFake({}, async fake => {
  const e = env(fake);
  const said = fake.addOwnerMessage('keep track of the long plan');
  const before = fake.state.requests.length;
  const long = 'x'.repeat(212);
  const r = await th(['thread', 'add', long, '--owner', 'nobody', '--due', 'soon'], e);
  assert.equal(r.code, 8);
  const err = refusal(r);
  assert.deepEqual(err.details.map(d => d.path), ['text', '--owner', '--due', '--evidence']);
  assert.match(err.message, /text: at most 200 characters; yours has 212/);
  assert.match(err.message, /--owner: one of mind, owner; you sent "nobody"/);
  assert.equal(err.message.includes('Invalid input'), false);
  assert.equal(fake.state.requests.length, before, 'nothing reached the Worker');
  const ok = await th(['thread', 'add', '  Restring the guitar  ', '--owner', ' owner', '--evidence', `${said.id},${said.id}`], e);
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(fake.state.openThreads.get(ok.json.id).text, 'Restring the guitar');
  assert.deepEqual(ok.json.repaired, ['text: trimmed the spaces around it', '--owner: trimmed the spaces around it', '--evidence: dropped 1 repeated id(s)']);
  const drop = await th(['thread', 'drop'], e);
  assert.deepEqual(refusal(drop).details.map(d => d.path), ['id', '--why']);
}));

test('remember: every fault in one refusal; sensitivity clamped and text trimmed, never cut', withFake({}, async fake => {
  const e = env(fake);
  const said = fake.addOwnerMessage('I like long walks');
  const r = await th(['remember', '--kind', 'mood', '--source', 'guess', '--text', 'y'.repeat(300), '--sensitivity', 'high'], e);
  assert.equal(r.code, 8);
  const err = refusal(r);
  assert.deepEqual(err.details.map(d => d.path), ['--kind', '--source', '--sensitivity', '--text', '--evidence']);
  assert.match(err.message, /--text: at most 280 characters; yours has 300/);
  const ok = await th(['remember', '--kind', 'preference', '--text', ' Likes long walks ', '--sensitivity', '3', '--evidence', said.id], e);
  assert.equal(ok.code, 0, ok.stderr);
  assert.deepEqual(ok.json.repaired, ['--sensitivity: 3 → 1 (0 to 1)', '--text: trimmed the spaces around it']);
  assert.equal(fake.state.facts.at(-1).text, 'Likes long walks');
}));

test('facts --batch: every op checked first; one refusal names each fault', withFake({}, async fake => {
  const e = env(fake);
  const said = fake.addOwnerMessage('I run on Saturdays');
  const before = fake.state.requests.length;
  const r = await th(['facts', '--batch', '-'], e, JSON.stringify([{op: 'add', kind: 'habit', source: 'user', text: 'z'.repeat(281), evidence: [said.id]},
    {op: 'grow'}, {op: 'add', kind: 'nope', source: 'user', text: 'Runs', evidence: []}]));
  assert.equal(r.code, 8);
  assert.deepEqual(refusal(r).details.map(d => d.path), ['ops.0.text', 'ops.1.op', 'ops.2.kind', 'ops.2.evidence']);
  assert.match(refusal(r).message, /ops\.0\.text: at most 280 characters; yours has 281/);
  assert.equal(fake.state.requests.length, before, 'nothing reached the Worker');
  const ok = await th(['facts', '--batch', '-'], e, JSON.stringify([{op: 'add', kind: 'routine', source: 'user', text: 'Runs on Saturdays ', evidence: [said.id]}]));
  assert.equal(ok.code, 0, ok.stderr);
  assert.deepEqual(ok.json.repaired, ['ops.0.text: trimmed the spaces around it']);
}));

test('title: one refusal names the thread, the limit and the length; spaces trimmed', withFake({}, async fake => {
  const e = env(fake);
  const r = await th(['title', fake.today.id, 't'.repeat(95)], e);
  assert.equal(r.code, 8);
  assert.match(refusal(r).message, /title: at most 80 characters; yours has 95/);
  assert.deepEqual(refusal(await th(['title'], e)).details.map(d => d.path), ['thread', 'title']);
  const ok = await th(['title', fake.today.id, ' Garden', 'plans '], e);
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(fake.today.title, 'Garden plans');
  assert.deepEqual(ok.json.repaired, ['title: trimmed the spaces around it']);
}));

test('surface: --why and --topic named with their rules in the one refusal, beside the payload\'s faults', withFake({}, async fake => {
  const e = env(fake);
  const before = fake.state.requests.length;
  const r = await th(['surface', 'home', 'line.1', '--kind', 'line', '--payload', '{"text":5,"lang":"English"}', '--why', 'short'], e);
  assert.equal(r.code, 8);
  const err = refusal(r);
  assert.deepEqual(err.details.map(d => d.path), ['payload.text', 'payload.lang', '--why', '--topic']);
  assert.match(err.message, /--why: at least 8 characters; yours has 5/);
  assert.match(err.message, /--topic: required: a topic key, 1 to 64/);
  assert.equal(fake.state.requests.length, before);
  const bad = refusal(await th(['surface', 'home', 'line.1', '--kind', 'tilee', '--topic', 'Big Topic'], e));
  assert.deepEqual(bad.details.map(d => d.path), ['--kind', '--payload', '--why', '--topic']);
  const ok = await th(['surface', 'home', 'line.1', '--kind', ' line', '--payload', '{"text":"Rain at 3"}', '--why', ' Owner walks at 3 pm ', '--topic', 'weather-walk '], e);
  assert.equal(ok.code, 0, ok.stderr);
  assert.deepEqual(ok.json.repaired, ['--kind: trimmed the spaces around it', '--why: trimmed the spaces around it', '--topic: trimmed the spaces around it']);
}));
