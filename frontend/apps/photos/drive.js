// @ts-check
// Retired (2026-11-30): the old Photos app and its uploads to Google Drive are gone (Photos is the editor at
// /lab/editor/, its Library on the phone). This stub is kept only so the editor's backup module
// (lab/editor/app/backup.js, which goes next) still resolves its import; every call fails plainly.
const gone = () => Promise.reject(new Error('Backup to Google Drive was retired with the old Photos app.'));
/** @type {(...a: unknown[]) => Promise<never>} */
export const findByName = gone;
/** @type {(...a: unknown[]) => Promise<never>} */
export const replace = gone;
/** @type {(...a: unknown[]) => Promise<never>} */
export const upload = gone;
