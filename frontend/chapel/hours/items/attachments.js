// @ts-check
// An attachment as the Book of Hours draws it (items/index.js, and the pending strip at the page's foot, media.js).

/** @typedef {import('../../book.js').BookAttachment} BookAttachment */

/** Normalizes a server Attachment or local LocalFile into a BookAttachment descriptor. @param {any} a
 * @returns {BookAttachment} */
export function normalizeAttachment(a) {
  const id = typeof a.ref === 'string' ? a.ref.replace(/^file:/, '') : String(a.id ?? '');
  return {
    id,
    name: String(a.name || 'Attachment'),
    type: String(a.type || 'application/octet-stream'),
    bytes: Number(a.bytes || 0),
    ...(a.seconds != null ? { seconds: Number(a.seconds) } : {}),
    ...(a.text ? { text: String(a.text) } : {}),
    ...(a.thumb ? { thumb: String(a.thumb) } : {}),
  };
}
