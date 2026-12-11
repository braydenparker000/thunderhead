// The files a mind session reads (RUNTIME.md §2): mind/CONSTITUTION.md is the constitution's loaded
// text byte for byte (CONSTITUTION.md rule 2) and stays ≤ 5,000 characters (rule 3); mind/ROLES.md
// has the chat, night, checkin and reflex sections and stays ≤ 10,000 characters; the hooks block the owner
// pastes names only hooks that exist, and the pasted copy is that block.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {ROOT} from './helpers.mjs';

const read = path => readFileSync(join(ROOT, path), 'utf8');

test('mind/CONSTITUTION.md is the loaded text of docs/mind/CONSTITUTION.md, byte for byte', () => {
  const doc = read('docs/mind/CONSTITUTION.md');
  const start = doc.indexOf('```markdown\n') + '```markdown\n'.length;
  const block = doc.slice(start, doc.indexOf('\n```\n', start) + 1);
  assert.equal(read('mind/CONSTITUTION.md'), block);
  assert.ok(block.length <= 5000, `${block.length} characters`);
});

test('mind/ROLES.md has the four role sections, stays under 10,000 characters, and each leaves room for the voice page', () => {
  const roles = read('mind/ROLES.md');
  assert.deepEqual(roles.match(/^## .+$/gm), ['## chat', '## night', '## checkin', '## reflex']);
  assert.ok(roles.length <= 10_000, `${roles.length} characters`);
  // The start prints one role section and the voice page (up to 4,000 characters) as one piece of
  // at most 9,500 (hooks/session-start.mjs): a section over 5,300 would cut the page.
  for (const part of roles.split(/\n(?=## )/).slice(1)) assert.ok(part.length <= 5300, `${part.split('\n', 1)[0]}: ${part.length} characters`);
});

test('the night section walks the contract\'s steps: each built step in order, and the commands th has', () => {
  const roles = read('mind/ROLES.md');
  const night = roles.slice(roles.indexOf('## night'), roles.indexOf('## checkin'));
  const contract = JSON.parse(read('mind/cli/contract.json')).night;
  // A step whose work is somewhere else (8: the Briefing page's tile, deferred) has no bullet.
  const built = contract.steps.filter(s => contract.built_phases.includes(s.phase) && !s.deferred).map(s => s.step);
  const named = [...night.matchAll(/^ {3}- (\d+) /gm)].map(m => Number(m[1]));
  assert.deepEqual(named, built, 'one bullet per built step, in order');
  for (const cmd of ['th night start', 'th night step <n> done', 'th night done', 'th day', 'th daynote', 'th facts --batch - --night', 'th report'])
    assert.ok(night.includes(cmd), cmd);
  assert.match(night, new RegExp(`at ${contract.budget_min.hard} \\(${contract.budget_min.sunday_hard} on the`));
});

test('the hooks block to paste names hooks that exist, and the pasted copy is that block', () => {
  const block = JSON.parse(read('mind/hooks/settings.example.json'));
  for (const entries of Object.values(block.hooks))
    for (const e of entries)
      for (const h of e.hooks) {
        const file = /mind\/hooks\/([a-z-]+\.mjs)/.exec(h.command)?.[1];
        assert.ok(file && existsSync(join(ROOT, 'mind/hooks', file)), h.command);
      }
  // The owner pastes .claude/settings.json (SETUP.md K1, M1); nothing here writes it. Once it is
  // there, it holds exactly this block, so the hooks that run are the ones these tests cover. A hook
  // event added since the owner's last paste may be missing until the next one (PENDING, with the
  // SETUP step that brings it), or still be the older paste; nothing else may differ.
  const PENDING = ['PreToolUse', 'PostToolUse']; // P4 stages C and C.5, SETUP.md M1
  const settled = hooks => Object.fromEntries(Object.entries(hooks).filter(([k]) => !PENDING.includes(k)));
  if (existsSync(join(ROOT, '.claude/settings.json'))) {
    const pasted = JSON.parse(read('.claude/settings.json')).hooks;
    assert.deepEqual(settled(pasted), settled(block.hooks), 'the pasted hooks are mind/hooks/settings.example.json (less a pending event)');
  }
  // The text SETUP.md M1 asks the owner to paste is exactly this block.
  const m1 = /### M1\.[\s\S]*?```json\n([\s\S]*?)```/.exec(read('docs/process/SETUP.md'))?.[1] ?? '';
  assert.deepEqual(JSON.parse(m1.replace(/^ {3}/gm, '')), block);
});
