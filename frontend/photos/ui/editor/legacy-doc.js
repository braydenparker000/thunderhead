// @ts-check
// Today's session seen as the edit document (wave 1 of docs/design/EDITOR-ARCHITECTURE.md §7.3): the tools speak the
// document's paths ('light.exposure', 'color.mixer.red.h', 'curves.rgb'); until the session draws from doc/open.js
// (WP5, wave 2) each path is read and written as today's value of the same meaning (doc/legacy.js `pathsOf`, the
// renaming the migration uses, so nothing is rescaled), drawn and saved the way today's boards do it (app/adjust.js):
// the value set, `changed`, `draw` (one draft frame a display frame while a finger is down: app/pace.js), `save` (held
// while a finger is down and noted as one history step as it lifts). Nothing here imports another package: deps.js
// hands in the modules, so this file is the whole of the fallback and can be deleted with it.

/** The face the tools use, whichever is behind it.
 * @typedef {{ mode: 'doc' | 'session', ready: () => boolean,
 *   get: (path: string) => any, startOf: (path: string) => any, shotOf: (path: string) => number | undefined, edited: (path: string) => boolean,
 *   renders: (path: string) => boolean,
 *   input: (path: string, v: any, gesture: string) => void, commit: (path: string, v: any, gesture: string, label?: string) => void,
 *   batch: (pairs: [string, any][], label: string, gesture?: string) => void, drop: (gesture: string) => unknown, reset: (paths: string[], label: string) => void,
 *   compare: (paths: string[] | '*', on: boolean) => void,
 *   edit: () => any, replace: (edit: any, label: string, gesture?: string) => void,
 *   undo: () => string, redo: () => string, canUndo: () => boolean, canRedo: () => boolean,
 *   history: () => { items: { label: string, t?: number }[], at: number, base: string }, goto: (i: number) => void,
 *   variants: () => { id: string, name: string, current: boolean }[], newVariant: (fromId?: string, name?: string) => string, switchVariant: (id: string) => void,
 *   renameVariant: (id: string, name: string) => void, deleteVariant: (id: string) => void,
 *   snapshots: () => { id: string, name: string }[], snapshot: (name: string) => string, applySnapshot: (id: string) => void, editSnapshot?: (id: string, name?: string) => void,
 *   onChange: (fn: () => void) => () => void, zero?: () => Record<string, number>, comparing?: () => boolean }} DocLike */

const CURVE = /** @type {Record<string, string>} */ ({ rgb: 'RGB', luma: 'Luma', r: 'R', g: 'G', b: 'B' });
/** Paths the old engine holds only as the mirror of another (one value served both: doc/legacy.js PATHS). */
const MIRRORS = new Set(['detail.noise.starfish', 'optics.defringe.greenAmount']);

/** @param {any} S app/session.js @param {any} legacy app/doc/legacy.js @param {any} schema app/doc/schema.js
 * @param {{ pick: Function, lay: Function, held: Function, controlAt: Function, control: Function }} doc @returns {DocLike} */
export function sessionDoc(S, legacy, schema, doc) {
  /** path → today's value name ('light.exposure' → 'Exposure'; 'look.amount' → 'Amount'; 'look.lut.amount' → 'Cube') */
  const NAME = /** @type {Record<string, string>} */ ({ 'look.lut.amount': 'Cube' });
  for (const n of legacy.ORDER) for (const p of legacy.pathsOf(n)) NAME[p] ??= n;
  const MODE = /** @type {Record<string, string>} */ ({ 'As shot': 'shot', Auto: 'auto', Custom: 'custom', Daylight: 'daylight', Cloudy: 'cloudy', Shade: 'shade', Tungsten: 'tungsten', Fluorescent: 'fluorescent', Flash: 'flash' });
  const cur = () => S.current();
  const shotWb = () => { try { return S.shotWb(); } catch { return [5500, 0]; } };
  /** Where a value starts for this photo (app/adjust.js `start`, which it does not export). @param {string} n */
  const startByName = (n) => {
    const c = cur();
    if (n === 'Temp') return shotWb()[0];
    if (n === 'Tint') return shotWb()[1];
    if (n === 'Noise') return c?.noise0 || 0;
    if (c?.start && n in c.start) return c.start[n];
    if (c?.plain && n in S.STILL) return S.STILL[n];
    return S.ZERO[n] ?? 0;
  };
  /** @param {string} p */
  const curveCh = (p) => (p.startsWith('curves.') ? CURVE[p.slice(7)] : '');
  /** Sets today's value `n`; saved as a step named as the old boards name it (held while a finger is down). @param {string} n @param {number} v */
  function setName(n, v) {
    const c = cur();
    if (!c || c.values[n] === v) return false;
    c.values[n] = v;
    if (n === 'Temp' || n === 'Tint') S.custom();
    S.changed(); S.draw(); S.save(n, n, S.text(n));
    return true;
  }
  /** @param {string} p @param {any} v */
  function write(p, v) {
    const c = cur();
    if (!c) return;
    const ch = curveCh(p);
    if (ch) { const now = S.curve()?.[ch]; if (JSON.stringify(now) !== JSON.stringify(v)) S.setCurve(ch, v && v.length ? v : null); return; }
    if (p === 'curves') { if (v === null && S.curve()) S.setCurve(); return; }
    if (p === 'wb.mode') { const name = Object.keys(MODE).find((k) => MODE[k] === v); if (name && name !== 'Custom' && name !== c.wb) S.setWb(name); return; }
    if (p === 'look.profile') { if (v && v !== S.look()) S.pickLook(v); return; }
    if (p === 'look.lut.id') { if ((v || '') !== S.cubeOn()) S.pickCube(v || S.cubeOn()); return; }
    const n = NAME[p];
    if (n && typeof v === 'number') setName(n, v);
    else if (!n) { extra.set(p, v); S.changed(); }   // (a control the old engine has no value for: held for this session only, for `?wip=1`)
  }
  /** What the old engine cannot hold, by path (only `?wip=1` shows controls that set it). */
  const extra = /** @type {Map<string, any>} */ (new Map());
  /** @param {string} p */
  function read(p) {
    const c = cur();
    const ch = curveCh(p);
    if (ch) return S.curve()?.[ch] || null;
    if (p === 'curves') return S.curve() || null;
    if (p === 'wb.mode') return MODE[c?.wb || 'As shot'] || 'custom';
    if (p === 'look.profile') return S.look();
    if (p === 'look.lut.id') return S.cubeOn();
    const n = NAME[p];
    if (n) return c ? (c.values[n] ?? S.ZERO[n] ?? 0) : startByName(n);
    if (extra.has(p)) return extra.get(p);
    return p === 'color.ranges' ? [] : doc.controlAt(p)?.def;
  }
  /** @param {string} p */
  function startOf(p) {
    if (curveCh(p) || p === 'curves') return null;
    if (p === 'wb.mode') return 'shot';
    if (p === 'look.profile') return S.look();
    if (p === 'look.lut.id') return '';
    const n = NAME[p];
    return n ? startByName(n) : doc.controlAt(p)?.def;
  }
  const same = (/** @type {any} */ a, /** @type {any} */ b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 : JSON.stringify(a) === JSON.stringify(b));
  /** Whether a curve channel is straight (the identity). @param {any} pts */
  const straight = (pts) => !pts || (Array.isArray(pts) && pts.every((/** @type {number[]} */ q) => Math.abs(q[0] - q[1]) < 1e-4));

  // before/after: the values shown at their start for as long as a finger holds, never saved
  /** @type {null | { values: Record<string, number>, curve: any, masks: any, spots: any, cube: string, all: boolean }} */
  let held = null;
  /** @param {string[] | '*'} paths @param {boolean} on */
  function compare(paths, on) {
    const c = cur();
    if (!c) return;
    if (on && !held) {
      held = { values: { ...c.values }, curve: c.curve, masks: c.masks, spots: c.spots, cube: c.cube, all: paths === '*' };
      const names = paths === '*' ? Object.keys(c.values) : paths.map((p) => NAME[p]).filter(Boolean);
      for (const n of names) c.values[n] = startByName(n);
      if (paths === '*') { c.curve = null; c.masks = []; c.spots = []; S.hold(true); }
      else {
        for (const p of paths) if (curveCh(p) || p === 'curves') c.curve = p === 'curves' ? null : (c.curve ? { ...c.curve, [curveCh(p)]: null } : null);
        if (names.includes('Temp') || names.includes('Tint')) S.white();
        S.changed(); S.draw();
      }
    } else if (!on && held) {
      const h = held; held = null;
      Object.assign(c, { values: h.values, curve: h.curve, masks: h.masks, spots: h.spots });
      if (h.all) S.hold(false); else { S.white(); S.changed(); S.draw(); }
    }
  }
  const kindOf = () => (cur()?.plain ? 'jpeg' : 'raf');
  /** The session's edit as a document Edit (for copy, paste and styles: doc/groups.js works on Edits). */
  const edit = () => (cur() ? legacy.fromState(S.state(), schema.emptyEdit(kindOf())) : null);

  return {
    mode: 'session',
    ready: () => !!cur(),
    get: read, startOf,
    shotOf: (p) => (p === 'wb.temp' ? shotWb()[0] : p === 'wb.tint' ? shotWb()[1] : undefined),
    edited: (p) => (curveCh(p) ? !straight(read(p)) : p === 'curves' ? !!S.curve() && Object.values(S.curve()).some((x) => !straight(x)) : !same(read(p), startOf(p))),
    renders: (p) => !MIRRORS.has(p) && (!!NAME[p] || !!curveCh(p) || ['wb.mode', 'look.profile', 'look.lut.id', 'curves'].includes(p)),
    input: (p, v) => write(p, v),
    commit: (p, v) => write(p, v),
    drop: () => false,
    batch: (pairs, name) => {
      const c = cur();
      if (!c) return;
      const patch = /** @type {Record<string, number>} */ ({});
      for (const [p, v] of pairs) { const n = NAME[p]; if (n && typeof v === 'number') { if (c.values[n] !== v) patch[n] = v; } else write(p, v); }   // (what a drag already set is not a second step)
      if (Object.keys(patch).length) { S.setValues(patch, '', name); if ('Temp' in patch || 'Tint' in patch) S.custom(); }
    },
    reset: (paths, name) => {
      const c = cur();
      if (!c) return;
      if (paths.some((p) => p.startsWith('wb.'))) S.setWb('As shot');
      const patch = /** @type {Record<string, number>} */ ({});
      for (const p of paths) { const n = NAME[p]; if (n && n !== 'Temp' && n !== 'Tint') patch[n] = startByName(n); }
      if (paths.some((p) => p === 'curves' || curveCh(p))) { const left = { ...(S.curve() || {}) }; for (const p of paths) if (curveCh(p)) delete left[curveCh(p)]; if (paths.includes('curves') || !Object.keys(left).length) S.setCurve(); else for (const p of paths) if (curveCh(p) && S.curve()?.[curveCh(p)]) S.setCurve(curveCh(p), null); }
      if (paths.includes('look.lut.id') && S.cubeOn()) S.pickCube(S.cubeOn());
      for (const p of paths) if (extra.delete(p)) S.changed();
      if (Object.keys(patch).length) S.setValues(patch, '', name);
    },
    compare,
    comparing: () => !!held,
    edit,
    replace: (e, name) => { if (cur() && e) S.lay(legacy.toState(e), name); },
    undo: () => { const h = S.history(), st = h.steps[h.at]; if (!st || h.at <= 0) return ''; S.undo(); return `${st.name}${st.val ? ` ${st.val}` : ''}`; },
    redo: () => { const h = S.history(), st = h.steps[h.at + 1]; if (!st) return ''; S.goto(h.at + 1); return `${st.name}${st.val ? ` ${st.val}` : ''}`; },
    canUndo: () => S.history().at > 0,
    canRedo: () => { const h = S.history(); return h.at < h.steps.length - 1; },
    history: () => { const h = S.history(); return { items: h.steps.slice(1).map((/** @type {any} */ s) => ({ label: `${s.name}${s.val ? ` ${s.val}` : ''}` })), at: h.at, base: h.steps[0] ? `${h.steps[0].name}` : 'Opened' }; },
    goto: (i) => S.goto(i),
    variants: () => (cur() ? [{ id: 'v1', name: 'Main', current: true }] : []),
    newVariant: () => '', switchVariant: () => {}, renameVariant: () => {}, deleteVariant: () => {},
    // today's "versions" are named whole states: the document's snapshots (they migrate to variants, §2.6)
    snapshots: () => S.versions().slice(1).map((/** @type {any} */ v, /** @type {number} */ i) => ({ id: String(i + 1), name: v.name, on: v.on })),
    snapshot: () => { S.keep(); return String(S.versions().length - 1); },
    applySnapshot: (id) => S.version(Number(id)),
    onChange: (fn) => { const f = () => fn(); S.events.addEventListener('change', f); return () => S.events.removeEventListener('change', f); },
    zero: () => ({ ...S.ZERO }),
  };
}
/** The label a path's change is noted under (exported for the History list's tests). */
export const _test = { CURVE, MIRRORS };
