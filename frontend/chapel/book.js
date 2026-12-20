// @ts-check
// The Book of Hours' pages, written as ink. Each page is drawn into a transparent canvas that the chapel
// multiplies over the rendered paper (surfaces.js), so the paper's grain and the candles' light stay the
// render's own and the ink only darkens them; the colours here are what each ink does to the paper under it,
// measured from round 3's pages. One day is one spread: the conversation on the right-hand page (recto), the
// day's Briefing on the left (verso); the right-hand leaf turns to show the Table, the book's index.
//
// The design is round 3's (the spaces repository, chapel/book/): Felipa, an Elizabethan italic, is the
// book's hand; Bilbo Swash Caps the asker's; UnifrakturCook the rubrics; IM FELL English the gilded initials;
// EB Garamond the versicle, the pilcrows and the fleurons. The first four reserve their names, so their
// subsets here are renamed (fonts/, each with its licence): Hours Hand, Hours Swash, Hours Rubric and Hours
// Initials.
//
// This file is the book's public face; the book itself lives in book/: geometry.js (the page and its places),
// days.js, inks.js, hands.js, text.js (the hand: setting and drawing words), initial.js and ornament.js, the
// conversation in chat/ (index.js lays out and paints it over the kinds in chat/kinds/, a reply composed of the
// parts in chat/parts/), writing.js (the foot), briefing.js (the verso) and table.js (the Table).

export { drawBriefing, drawVerso } from './book/briefing.js';
export { chatFade, drawChatBody, layoutChat } from './book/chat/index.js';
export { clockRubric, DAYS, dayLine, MONTHS, roman, runningHead } from './book/days.js';
export { CATCH, END_Y, inside, PAGE, RECTO, ROOM, SCROLL_TOP, VERSO } from './book/geometry.js';
export { FACES, HANDS, loadFaces } from './book/hands.js';
export { INKS } from './book/inks.js';
export { initial, seal } from './book/ornament.js';
export { drawTable, tableEntryAt, tableFullLayout, tableGroups, tableLayout } from './book/table.js';
export { blank, drawPara, runOn, setPara } from './book/text.js';
export {
  chatEndY,
  draftCharAt,
  drawChat,
  drawWritingArea,
  layoutDraftLines,
  SEAL,
  WRITING,
} from './book/writing.js';

/** @typedef {import('./book/inks.js').RGB} RGB */
/** @typedef {import('./book/inks.js').Ink} Ink */
/** @typedef {import('./book/hands.js').Hand} Hand */
/** @typedef {import('./book/text.js').Word} Word */
/** @typedef {import('./book/text.js').Para} Para */
/** @typedef {import('./book/text.js').Pen} Pen */
/** @typedef {import('./book/types.js').BookAttachment} BookAttachment */
/** @typedef {import('./book/types.js').BookCode} BookCode */
/** @typedef {import('./book/types.js').BookCite} BookCite */
/** @typedef {import('./book/types.js').BookChip} BookChip */
/** @typedef {import('./book/types.js').BookFollow} BookFollow */
/** @typedef {import('./book/types.js').Item} Item */
/** @typedef {import('./book/types.js').PageHit} PageHit */
/** @typedef {import('./book/briefing.js').Briefing} Briefing */
/** @typedef {import('./book/table.js').TableGroup} TableGroup */
