// @ts-check
// A reply's Markdown as the Book of Hours' hand writes it (items/index.js): the words without their marks, the fenced
// code and the music picks taken out, the book citations numbered; and the way from a citation into Study.

/** @typedef {import('../../book.js').BookCode} BookCode */

const PICK_RE = /\(pick:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;
const CITE_RE = /\[\[book:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})#p(\d{1,5})\.b(\d{1,4})\]\]/gi;
const BOOK_REF_RE = /^book:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})#p(\d{1,5})\.b(\d{1,4})$/i;

/** A reply's words as the hand writes them: no marks of emphasis, headings, code or links; its paragraphs and a
 * list's items each on a line of their own. @param {string} s */
export function plain(s) {
  return s
    .replace(/\r/g, '')
    .replace(/```[^\n]*\n?([\s\S]*?)```/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*(?:[-*+•]|\d{1,3}[.)])\s+/gm, '\n')
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[\s(])[*_](?=\S)([^*_\n]*?\S)[*_](?=[\s).,;:!?]|$)/gm, '$1$2')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Splits a reply's raw Markdown into clean manuscript prose, fenced code blocks, and inline music pick IDs.
 * @param {string} raw */
export function extractReplyParts(raw) {
  /** @type {BookCode[]} */
  const codeBlocks = [];
  /** @type {string[]} */
  const picks = [];
  const withoutCode = raw.replace(/\r/g, '').replace(/```([\w+#.-]{0,20})[^\n]*\n([\s\S]*?)```/g, (_, lang, body) => {
    const text = String(body || '').replace(/\n$/, '');
    if (text.trim()) codeBlocks.push(lang ? { lang, text } : { text });
    return '\n';
  });
  const withoutPicks = withoutCode.replace(PICK_RE, (_, id) => {
    if (!picks.includes(id)) picks.push(id);
    return '';
  });
  let citeIdx = 0;
  const withoutCites = withoutPicks.replace(CITE_RE, () => `[${++citeIdx}]`);
  return { text: plain(withoutCites), codeBlocks, picks };
}

/** Turns a `book:<id>#p<pg>.b<bk>` citation ref into a safe Study path, or null. @param {string} ref */
export function studyCitePath(ref) {
  const m = BOOK_REF_RE.exec(String(ref || '').trim());
  return m ? `/study/?book=${m[1]}&page=${m[2]}&block=${m[3]}` : null;
}
