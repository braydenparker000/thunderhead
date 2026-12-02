// The editor's old address (/lab/editor/) forwards to /photos/ and keeps the query string and hash
// (docs/design/EDITOR-ARCHITECTURE.md §3.8 #5). No browser: redirect.js is run with a stand-in `location`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const SRC = await readFile(new URL('../frontend/lab/editor/redirect.js', import.meta.url), 'utf8');
const go = (search, hash = '') => {
  /** @type {string[]} */ const to = [];
  vm.runInNewContext(SRC, { location: { search, hash, replace: (/** @type {string} */ u) => to.push(u) } });
  return to;
};

test('/lab/editor/?open=x lands on /photos/?open=x', () => assert.deepEqual(go('?open=x'), ['/photos/?open=x']));
test('with no query it lands on /photos/, and a hash is kept', () => {
  assert.deepEqual(go(''), ['/photos/']);
  assert.deepEqual(go('?open=a', '#b'), ['/photos/?open=a#b']);
});
test('the page links to /photos/ for a phone that runs no script', async () => {
  assert.match(await readFile(new URL('../frontend/lab/editor/index.html', import.meta.url), 'utf8'), /<a href="\/photos\/">/);
});

test('the registry maps an old /lab/editor/ link to /photos/', async () => {
  const { landing, deepLink } = await import('../frontend/th/registry/apps.js');
  assert.equal(landing('/lab/editor/?open=x'), '/photos/?open=x');
  assert.equal(landing('/lab/editor/'), '/photos/');
  assert.equal(landing('/music/'), '/music/');
  assert.equal(deepLink('photos', '/lab/editor/?open=x'), '/photos/?open=x');
  assert.equal(deepLink('photos', '/photos/?open=x'), '/photos/?open=x');
});
