// @ts-check
// The groups an Edit is copied, pasted, synced, styled and reset by (docs/design/EDITOR-ARCHITECTURE.md §2.7). A group is
// a set of Edit paths; copying a group takes those paths whole, pasting lays them whole. What belongs to where a
// picture is (its crop, its layers, its spots) is not in "Copy all" by default; the photo's own `start` and its legacy
// quirks (`process.compat`) are in no group at all: they are the photo's, never another's.
import { getAt, setAt, clone } from './paths.js';

/** @typedef {import('./types.js').Edit} Edit */
/** @typedef {{ id: string, label: string, paths: string[], all: boolean }} Group */
/** @type {Group[]} */
export const GROUPS = [
  { id: 'wb', label: 'White balance', paths: ['wb'], all: true },
  { id: 'light', label: 'Light', paths: ['light', 'curves', 'levels'], all: true },
  { id: 'presence', label: 'Presence', paths: ['presence'], all: true },
  { id: 'color', label: 'Color', paths: ['color'], all: true },
  { id: 'sharpen', label: 'Detail: sharpening', paths: ['detail.sharpen'], all: true },
  { id: 'noise', label: 'Detail: noise', paths: ['detail.noise'], all: true },
  { id: 'optics', label: 'Optics', paths: ['optics'], all: true },
  { id: 'geometry', label: 'Geometry', paths: ['geometry'], all: false },
  { id: 'effects', label: 'Effects', paths: ['effects'], all: true },
  { id: 'look', label: 'Look', paths: ['look'], all: true },
  { id: 'layers', label: 'Layers', paths: ['layers'], all: false },
  { id: 'retouch', label: 'Retouch', paths: ['retouch'], all: false },
  { id: 'process', label: 'Process', paths: ['process.v'], all: true },
];
const byId = new Map(GROUPS.map((g) => [g.id, g]));
/** A group by id. @param {string} id */
export const group = (id) => byId.get(id) || null;
/** The groups "Copy all" takes. */
export const DEFAULT_GROUPS = GROUPS.filter((g) => g.all).map((g) => g.id);
/** Every group id. */
export const ALL_GROUPS = GROUPS.map((g) => g.id);
/** The group a path of an Edit belongs to ('light.exposure' → 'light', 'process.compat' → null). @param {string} path */
export function groupOf(path) {
  for (const g of GROUPS) for (const p of g.paths) if (path === p || path.startsWith(`${p}.`)) return g.id;
  return null;
}
/** Only the ids that name groups, in the table's order. @param {Iterable<string>} ids */
export const known = (ids) => { const want = new Set(ids); return ALL_GROUPS.filter((g) => want.has(g)); };

/** The part of an Edit the groups hold: a partial Edit with each group's paths copied whole.
 * @param {Edit} edit @param {Iterable<string>} groups @returns {Partial<Edit>} */
export function pick(edit, groups) {
  /** @type {any} */
  let out = {};
  for (const id of known(groups)) for (const p of /** @type {Group} */ (group(id)).paths) { const v = getAt(edit, p); if (v !== undefined) out = setAt(out, p, clone(v)); }
  return out;
}
/** `edit` with the groups' paths laid from `part` (a partial Edit, as `pick` makes). `whole` (paste, sync): each
 * group path `part` holds replaces the edit's outright. Otherwise (a style) the two are merged leaf by leaf: a leaf
 * `part` does not hold is left as `edit` has it, so a style that holds only Exposure moves only Exposure. Lists and
 * curves are leaves. @param {Edit} edit @param {Partial<Edit>} part @param {Iterable<string>} groups @param {{ whole?: boolean }} [o] @returns {Edit} */
export function lay(edit, part, groups, o = {}) {
  let out = edit;
  /** @param {string} p @param {any} v */
  const merge = (p, v) => {
    const now = getAt(out, p);
    if (!o.whole && isObj(v) && isObj(now) && !/^(curves|geometry\.rect|optics\.defringe\.\w+Hue)$/.test(p)) { for (const [k, x] of Object.entries(v)) if (x !== undefined) merge(`${p}.${k}`, x); }
    else out = setAt(out, p, clone(v));
  };
  for (const id of known(groups)) for (const p of /** @type {Group} */ (group(id)).paths) { const v = getAt(part, p); if (v !== undefined) merge(p, v); }
  return out;
}
const isObj = (/** @type {unknown} */ v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** Every leaf path a partial Edit holds inside the groups (numbers, strings, booleans, lists, curves, null). @param {Partial<Edit>} part @param {Iterable<string>} groups */
export function leaves(part, groups) {
  const out = /** @type {string[]} */ ([]);
  /** @param {string} p @param {any} v */
  const walk = (p, v) => { if (isObj(v) && p !== 'curves' && p !== 'geometry.rect') for (const [k, x] of Object.entries(v)) walk(`${p}.${k}`, x); else if (v !== undefined) out.push(p); };
  for (const id of known(groups)) for (const p of /** @type {Group} */ (group(id)).paths) walk(p, getAt(part, p));
  return out;
}
/** The groups a partial Edit holds anything of. @param {Partial<Edit>} part */
export const held = (part) => GROUPS.filter((g) => g.paths.some((p) => getAt(part, p) !== undefined)).map((g) => g.id);
