// @ts-check
// Settings › Photos (PHOTOS.md): the editor's own settings from the catalogue. The old app's Google Drive
// connection and Recently deleted left with it (2026-11-30); its photos stay where they were.
import { renderGroup } from './catalog.js';

/** @param {HTMLElement} body */
export const page = (body) => renderGroup(body, 'photos');
