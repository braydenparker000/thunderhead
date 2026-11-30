// @ts-check
// Retired (2026-11-30): the old Photos app's import into its Drive-backed shelf is gone (Photos is the editor
// at /lab/editor/, its Library on the phone). This stub is kept only so the editor's backup module
// (lab/editor/app/backup.js, which goes next) still resolves its import; an import fails plainly.
/** @type {(...a: unknown[]) => Promise<never>} */
export const importFiles = () => Promise.reject(new Error('Backup to Google Drive was retired with the old Photos app.'));
