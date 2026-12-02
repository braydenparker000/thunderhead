// @ts-check
// Wave 1 only (docs/design/EDITOR-ARCHITECTURE.md §7.3): the new UI, built on doc/open.js, run over today's editor. The
// photo's legacy record stays the truth until session.js moves onto documents (wave 2): the open document is made from
// it in memory (`adoptLegacy`, nothing written to `docs`), and each change of the document is put on the running
// session as the State it knows (`mirror`), through the functions it already exports, so it draws and saves the
// record as it always has. This module imports nothing of session.js (§7.1): the host passes its functions in.
import { adopt, current, events } from './open.js';
import { fromLegacy } from './migrate.js';
import { emptyDoc, emptyEdit } from './schema.js';
import { toState } from './legacy.js';
import { same } from './paths.js';

/** @typedef {import('./legacy.js').State} State */
/** What of session.js the mirror uses: `state()` (the edit as it stands), `lay(st, name)` (a whole edit on, one step of
 * its history) and `setValues(patch, key, name, val)` (values only; `key` keeps a drag one step).
 * @typedef {{ state(): State, lay(st: State, name: string): void, setValues(patch: Record<string, number>, key: string, name: string, val?: string): void }} Session */

/** Opens the document of a photo from its legacy record (the session's `edits` record, or none for a new photo), in
 * memory only. @param {string} photo @param {unknown} record @param {'raf' | 'jpeg' | 'stack'} kind */
export function adoptLegacy(photo, record, kind) {
  const m = fromLegacy(record, kind, { photo });
  if (m) adopt(m.doc, m.histories, { kind, sink: null }); else adopt(emptyDoc(photo, emptyEdit(kind)), {}, { kind, sink: null });
}
/** Puts every change of the open document on the session; returns the function that stops it. A change that moves
 * values alone goes as `setValues` (so a drag is one step there too, keyed by its path); anything else as `lay`. Changes
 * the session itself made (`source` 'open') are not sent back. @param {Session} session */
export function mirror(session) {
  /** @param {Event} ev */
  const hear = (ev) => {
    const { op, source } = /** @type {CustomEvent<import('./types.js').Change>} */ (ev).detail, c = current();
    if (!c || source === 'open') return;
    const st = toState(c.edit), now = session.state(), label = op?.label || 'Edit';
    const { values: a, ...restA } = st, { values: b, ...restB } = now;
    if (same(restA, { ...restB, cube: restB.cube || '', curve: restB.curve || null, geo: restB.geo || null })) {
      const patch = Object.fromEntries(Object.entries(a).filter(([k, v]) => b[k] !== v));
      if (Object.keys(patch).length) session.setValues(patch, op?.k === 'set' ? op.p : '', label);
    } else session.lay(st, label);
  };
  events.addEventListener('change', hear);
  return () => events.removeEventListener('change', hear);
}
