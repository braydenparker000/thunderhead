// @ts-check
// Photos opened for a look only (the self-test's picked RAF, lab/selftest/run.js): the file held in this page's memory
// under an id of its own, never written anywhere. app/store.js serves its bytes from here and keeps its record in memory
// only (never in IndexedDB, never in OPFS, so never in the Library); doc/store.js writes no document or history for it;
// copy-kept.js keeps no copy of it. Gone when the page closes.

/** The files open for a look, by id. @type {Map<string, File>} */
export const visiting = new Map();
/** Whether `id` is a photo open for a look only. @param {string} id */
export const isVisit = (id) => visiting.has(id);
