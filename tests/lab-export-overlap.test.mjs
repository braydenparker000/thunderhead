// Unit tests for Phase 3 export pipelining: overlapped keep.put persistence (with 1-in-flight backpressure & clean
// flush before return/abort) and PART=480 sensor-origin alignment against STARFISH_CORE=960.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { develop, EDGE } from '../frontend/lab/engine/export.js';
import { createViewport } from '../frontend/lab/engine/graph/present.js';
import { openPhoto, createEngine, registerNode } from '../frontend/lab/engine/graph/index.js';
import { sensorOrigin, STARFISH_CORE } from '../frontend/lab/engine/graph/grid.js';

test('export.js overlaps keep.put with next-band GPU work, caps at 1 in-flight, and flushes before resolving', async () => {
  const W = 64, H = 96, bandH = 32;
  const events = [];
  let inFlight = 0, maxInFlight = 0, putCount = 0;
  /** @type {Map<number, { data: Uint16Array, done: boolean }>} */
  const stored = new Map();
  const deferred = [];

  const big = {
    width: W, height: H, raw: false,
    view: async () => {
      let last = null;
      return {
        net: false, lost: '', ahead: null, helpers: 0, ops: null, laid: () => 0,
        room: () => [W + 2 * EDGE, bandH + 2 * EDGE],
        region: async (X, Y, cw, ch) => {
          const bandIdx = Math.max(0, Math.floor((Y + EDGE) / bandH));
          events.push(`gpu:${bandIdx}`);
          // Release previous band's keep.put only after next band's GPU work has started -> proves real overlap!
          if (deferred.length) deferred.shift()();
          last = new Uint16Array(cw * ch * 4).fill(1000 + bandIdx * 100);
          return { X, Y, cw, ch };
        },
        halves: async () => last,
        dispose: () => {},
      };
    },
  };

  const keep = {
    get: async () => null,
    put: async (y, n, w, band) => {
      const idx = y / bandH;
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      events.push(`put-start:${idx}`);
      const snap = band.slice();
      await new Promise((r) => {
        if (idx < 2) deferred.push(r);
        else setTimeout(r, 15);
      });
      stored.set(y, { data: snap, done: true });
      putCount++; inFlight--;
      events.push(`put-end:${idx}`);
    },
    clear: async () => {},
  };

  let rowsWritten = 0;
  const jobs = [{
    long: H,
    open: () => ({
      rows: async (_rgb, n) => { rowsWritten += n; },
      done: async () => new Blob([new Uint8Array([1, 2, 3])]),
    }),
  }];

  const out = await develop(/** @type {any} */ (big), jobs, undefined, null, false, { worker: false, keep });
  assert.equal(out.length, 1);
  assert.equal(rowsWritten, H);
  assert.equal(putCount, 3, 'all 3 bands persisted before develop() resolved');
  assert.equal(maxInFlight, 1, 'at most 1 keep.put write in flight at a time');
  assert.ok(events.indexOf('gpu:1') < events.indexOf('put-end:0'), `band 1 GPU must overlap band 0 keep.put: ${events.join(', ')}`);
  assert.ok(events.indexOf('gpu:2') < events.indexOf('put-end:1'), `band 2 GPU must overlap band 1 keep.put: ${events.join(', ')}`);
  assert.equal(stored.get(0).data[0], 1000);
  assert.equal(stored.get(32).data[0], 1100);
  assert.equal(stored.get(64).data[0], 1200);
});

test('present.js progressive Starfish reveal uses PART=480 cells aligned to sensorOrigin (never straddling 960-px blocks)', async () => {
  const srcId = 'test.part480.src', id = 'test.part480.out';
  registerNode({
    id: srcId, domain: 'sensor', cache: 'n1', cost: 'B', words: 1, precision: 'rgba8', stage: 'demosaic', variants: { m2: true },
    inputs: () => [], keyFields: () => ({}), producer: (tier) => tier,
    cpu: async (job) => { job.out.store.data.fill(0xff112233); },
  });
  registerNode({
    id, domain: 'picture', cache: null, cost: 'A', words: 1, precision: 'rgba8', stage: 'output', variants: { m0: true },
    inputs: (c) => (c.level === 0 ? [{ id: srcId, level: 0 }] : []),
    need: (r, c) => (c.level === 0 ? { [srcId]: r } : {}),
    keyFields: () => ({}),
    cpu: async (job) => { job.out.store.data.fill(0xff112233); },
  });
  const engine = createEngine({ backend: 'cpu' });
  const phase = [1, 2]; // sensorOrigin([1, 2]) === [5, 4]
  const [ox, oy] = sensorOrigin(phase);
  const photo = await openPhoto({ id: 'p480', kind: 'raf', kept: { meta: { width: 2400, height: 1800, phase, xtrans: true } } }, { engine, sink: id });
  const parts = [], layers = [];
  const sink = {
    draw: (l) => layers.push(l),
    part: (p) => parts.push(p.cell),
  };
  const vp = createViewport(photo, sink, { frame: () => Promise.resolve(), around: false });
  const edit = {};
  vp.show(edit, { zoom: 0.25, cx: 1200, cy: 900, w: 600, h: 450 }, 'best');
  for (let i = 0; i < 80 && !layers.some((l) => l.tier === 'full'); i++) await new Promise((r) => setTimeout(r, 15));
  vp.show(edit, { zoom: 1, cx: 965, cy: 964, w: 900, h: 700 }, 'best');
  for (let i = 0; i < 80 && !layers.some((l) => l.level === 0 && l.tier === 'best'); i++) await new Promise((r) => setTimeout(r, 15));
  assert.ok(parts.length > 0, 'progressive parts emitted');
  for (const c of parts) {
    assert.ok(c.w <= 480 && c.h <= 480, `part size <= 480 (${c.w}x${c.h})`);
    // Every interior part boundary falls on ox + 480*k (exact half of STARFISH_CORE=960), so no cell ever crosses a 960 block seam!
    const bx0 = Math.floor((c.x - ox) / STARFISH_CORE), bx1 = Math.floor((c.x + c.w - 1 - ox) / STARFISH_CORE);
    const by0 = Math.floor((c.y - oy) / STARFISH_CORE), by1 = Math.floor((c.y + c.h - 1 - oy) / STARFISH_CORE);
    assert.equal(bx0, bx1, `cell x=[${c.x},${c.x + c.w}) must stay inside 1 Starfish 960-px block (ox=${ox})`);
    assert.equal(by0, by1, `cell y=[${c.y},${c.y + c.h}) must stay inside 1 Starfish 960-px block (oy=${oy})`);
  }
  vp.dispose();
  photo.close();
});
