import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('pace.js clears runOn on blur/visibilitychange and returns working unsubscribe from onLift', async () => {
  const listeners = new Map();
  const prevAdd = globalThis.addEventListener;
  const prevDoc = globalThis.document;
  globalThis.addEventListener = (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
  };
  const attrs = new Set();
  globalThis.document = {
    visibilityState: 'visible',
    documentElement: {
      hasAttribute: (k) => attrs.has(k),
      toggleAttribute: (k, on) => (on ? attrs.add(k) : attrs.delete(k)),
    },
  };
  try {
    const pace = await import(`../frontend/photos/app/pace.js?pr5=${Date.now()}`);
    let lifts = 0;
    const unsub = pace.onLift(() => {
      lifts++;
    });
    assert.equal(typeof unsub, 'function');
    pace.runningOn(true);
    assert.equal(pace.running(), true);
    assert.equal(attrs.has('data-drafting'), true);
    for (const fn of listeners.get('blur') || []) fn();
    assert.equal(pace.running(), false, 'blur clears runOn');
    assert.equal(attrs.has('data-drafting'), false);
    assert.equal(lifts, 1);

    unsub();
    pace.runningOn(true);
    for (const fn of listeners.get('blur') || []) fn();
    assert.equal(lifts, 1, 'unsubscribed onLift handler does not fire again');
  } finally {
    globalThis.addEventListener = prevAdd;
    globalThis.document = prevDoc;
  }
});

test('PR 5 Track A source invariants: dial, graph-draw, pick, screen, tools, layers, viewer, session', () => {
  const dial = read('frontend/photos/ui/controls/dial.js');
  assert.match(dial, /lostpointercapture/);
  assert.match(dial, /destroy\(\)/);

  const gdraw = read('frontend/photos/ui/viewer/graph-draw.js');
  assert.match(gdraw, /vp\.moving\(!resting\)/, 'pan/pinch suppresses render while fingers move photo');
  assert.match(gdraw, /th-graph-lost/);
  assert.match(gdraw, /th-gpu-oom/);
  assert.match(gdraw, /const offLift = D\.onLift\(/);
  assert.match(gdraw, /vw-graph-err/);

  const pick = read('frontend/photos/ui/editor/pick.js');
  assert.match(pick, /vw\.toPicture\(e\.clientX, e\.clientY\)/);

  const screen = read('frontend/photos/ui/editor/screen.js');
  assert.match(screen, /d\.destroy\(\)/);
  assert.match(screen, /activeEvents\.removeEventListener\('active', syncDial\)/);
  assert.match(screen, /deps\.settingEvents\.removeEventListener\('change', syncDial\)/);

  const colorEd = read('frontend/photos/ui/tools/color-editor.js');
  assert.match(colorEd, /export function clearRangeView/);
  assert.match(colorEd, /pid !== rangePhoto/);

  const looks = read('frontend/photos/ui/tools/looks.js');
  assert.match(looks, /function syncStylePhoto/);
  assert.match(looks, /kinds = \(\) => KINDS\.filter\(\(\[k\]\) => deps\.photo\(\)\?\.kind !== 'jpeg' \|\| k === 'styles' \|\| k === 'luts'\)/);   // (what a JPEG has no use for is not there, rather than a note in its place)
  assert.doesNotMatch(looks, /s\.el\.replaceChildren\(note\('A JPEG/);

  const light = read('frontend/photos/ui/tools/light.js');
  const curves = read('frontend/photos/ui/tools/curves.js');
  assert.match(light, /getClientRects\(\)\.length > 0/);
  assert.match(curves, /getClientRects\(\)\.length > 0/);

  const mask = read('frontend/photos/ui/layers/mask.js');
  assert.match(mask, /strokes\?\.length/);
  assert.match(mask, /\$\{x\.id\}:\$\{x\.kind\}:\$\{x\.op\}/);

  const adjust = read('frontend/photos/ui/layers/adjust.js');
  assert.match(adjust, /if \(was && was\.control\.label === d\.label/);   // (the same control: its slider is moved, never made again under a finger)

  const list = read('frontend/photos/ui/layers/list.js');
  assert.match(list, /closeActivePop\?\.\(\)/);
  assert.match(list, /listKey !== lastListKey/);

  const view = read('frontend/photos/ui/layers/view.js');
  assert.match(view, /deps\.settingsReady\.then/);

  const spots = read('frontend/photos/ui/layers/spots.js');
  const add = read('frontend/photos/ui/layers/add.js');
  const crop = read('frontend/photos/ui/tools/crop.js');
  const files = read('frontend/photos/ui/editor/files.js');
  assert.match(spots, /deps\.engine\.id\(\) !== pid/);
  assert.match(add, /deps\.engine\.id\(\) === pid/);
  assert.match(crop, /deps\.engine\.id\(\) !== pid/);
  assert.match(files, /\(deps\.photo\(\)\?\.id \|\| ''\) !== pid/);

  const compare = read('frontend/photos/ui/viewer/compare.js');
  assert.match(compare, /L !== savedLayout/);
  assert.match(compare, /closeMenu\?\.\(\)/);

  const survey = read('frontend/photos/ui/viewer/survey.js');
  assert.match(survey, /surveyRo\?\.disconnect\(\)/);

  const zoom = read('frontend/photos/app/zoom.js');
  const extIdx = zoom.indexOf('if (opts.external)');
  const mapIdx = zoom.indexOf('mapImg.src =');
  assert.ok(extIdx > 0 && mapIdx > extIdx, 'opts.external returns before legacy minimap tile');

  const session = read('frontend/photos/app/session.js');
  assert.match(session, /doc\.current\(\)\?\.photo !== cur\.id/);
  assert.match(session, /addEventListener\('th-graph-lost'/);
  assert.match(session, /sz !== graphSz/);
});
