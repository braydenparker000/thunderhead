// @ts-check
// The Book of Hours' pages in page units (pu): the page, the text block of each page, the band the conversation
// scrolls in, its line spacing, and the places a tap goes on every page (the room's note, the catchwords). The
// foot's own places (the writing line, the foot tools, the seal) are writing.js's.

/** A page in page units (pu); the canvas may be any size of the same shape. */
export const PAGE = { W: 1400, H: 1960 };
/** The text block of each page, in pu from the page's left edge (the recto's is its gutter). */
export const RECTO = { x0: 80, x1: 988 };
export const VERSO = { x0: PAGE.W - 988, x1: PAGE.W - 80 };
/** The conversation scrolls between the running head and the writing line: its newest line rests on END_Y. */
export const SCROLL_TOP = 168;
export const END_Y = 1636;
/** The conversation's line spacing (pu): one line of the body hand. */
export const LEAD = 46;

/** The catchword at the foot of the Briefing and of the Table: back to this day (its corner of the page, to the
 * page's edge). */
export const CATCH = {
  verso: { x0: VERSO.x1 - 330, x1: PAGE.W, y0: PAGE.H - 140, y1: PAGE.H },
  table: { x0: RECTO.x1 - 330, x1: PAGE.W, y0: PAGE.H - 140, y1: PAGE.H },
};

/** The way back to the room at the top of every page (owner, 2026-12-16: "a button to leave the book view"):
 * its corner of the page, to the page's edge. */
export const ROOM = {
  recto: { x0: 0, x1: RECTO.x0 + 330, y0: 0, y1: 120 },
  verso: { x0: VERSO.x0 - 140, x1: VERSO.x0 + 330, y0: 0, y1: 120 },
};

/** Whether a point (pu) is inside a place on a page. @param {{ x: number, y: number }} p
 * @param {{ x0: number, x1: number, y0: number, y1: number }} r */
export const inside = (p, r) => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;
