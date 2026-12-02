// @ts-check
// The editor's event bus between packages (docs/design/EDITOR-ARCHITECTURE.md §7.2): a name and a detail, nothing
// else. A package emits what it owns and listens to what it needs; no package reaches into another's module state.
// Names are `<area>:<what>`; the details are typed below, and a new event is added to `BusEvents` by its owner.
// (The doc's own changes go on `doc/open.js` `events`; the session's on `session.js` `events`: those stay.)

/** Every bus event and its detail.
 * @typedef {{
 *   'export:progress': { done: number, of: number, eta: number | null },   // WP4 → WP6/WP7
 *   'viewer:zoom': { zoom: number, cx: number, cy: number },               // WP10 → WP7/WP8 (picture-normalised centre)
 *   'viewer:stage': { shown: string, making: string | null, why?: string }, // WP10: graph/present.js StageInfo
 *   'library:open': { id: string },                                         // WP9 → WP6/WP10
 *   'library:survey': { ids: string[] },                                    // WP9 → WP6/WP10
 *   'route': { route: object, overlay?: object | null },                   // WP6: the router's new place (§3.2)
 * }} BusEvents */

const target = new EventTarget();

/** Tells every listener of `type`, synchronously, in the order they listened.
 * @template {keyof BusEvents} K @param {K} type @param {BusEvents[K]} detail */
export function emit(type, detail) { target.dispatchEvent(new CustomEvent(type, { detail })); }

/** Listens to `type`; returns the function that stops listening. A listener that throws does not stop the others
 * (the browser reports it, as for any event listener).
 * @template {keyof BusEvents} K @param {K} type @param {(detail: BusEvents[K]) => void} fn
 * @param {{ signal?: AbortSignal, once?: boolean }} [o] @returns {() => void} */
export function on(type, fn, o = {}) {
  const h = (/** @type {Event} */ e) => fn(/** @type {CustomEvent<BusEvents[K]>} */ (e).detail);
  target.addEventListener(type, h, { signal: o.signal, once: o.once });
  return () => target.removeEventListener(type, h);
}

/** The next `type`'s detail. @template {keyof BusEvents} K @param {K} type @param {AbortSignal} [signal]
 * @returns {Promise<BusEvents[K]>} */
export const next = (type, signal) => new Promise((res, rej) => {
  if (signal?.aborted) { rej(signal.reason); return; }
  const off = on(type, (d) => { signal?.removeEventListener('abort', stop); res(d); }, { once: true });
  const stop = () => { off(); rej(signal?.reason); };
  signal?.addEventListener('abort', stop, { once: true });
});
