// @ts-check
// The Table, under the recto's leaf: the book's conversations by day, each with its folio, scrollable when long; where
// its entries stand and which one a tap is on; and its groups from a list of conversations.
import { DAYS, MONTHS, roman } from './days.js';
import { LEAD, PAGE, RECTO } from './geometry.js';
import { fontOf, HANDS } from './hands.js';
import { css, INKS } from './inks.js';
import { catchword, headRule, roomNote } from './ornament.js';
import { blank, line, widthOf } from './text.js';

/** @typedef {{ head: string, entries: { title: string, folio: number, id?: string }[] }} TableGroup */

/**
 * Where the Table's heads and entries stand (their baselines, pu); what would run past the foot is left out
 * (first-page view). @param {TableGroup[]} groups
 * @returns {{ heads: { y: number, head: string }[], rows: { y: number, entry: TableGroup['entries'][number] }[],
 *   end: number }}
 */
export function tableLayout(groups) {
  const lead = LEAD * 0.98;
  /** @type {{ y: number, head: string }[]} */
  const heads = [];
  /** @type {{ y: number, entry: TableGroup['entries'][number] }[]} */
  const rows = [];
  let y = 420;
  for (const g of groups) {
    if (y > PAGE.H - 240) break;
    heads.push({ y, head: g.head });
    y += lead;
    for (const entry of g.entries) {
      if (y > PAGE.H - 200) break;
      rows.push({ y, entry });
      y += lead;
    }
    y += 22;
  }
  return { heads, rows, end: y };
}

/** Full scrollable Table layout across all groups without truncating at the page foot.
 * @param {TableGroup[]} groups */
export function tableFullLayout(groups) {
  const lead = LEAD * 0.98;
  /** @type {{ y: number, head: string }[]} */
  const heads = [];
  /** @type {{ y: number, entry: TableGroup['entries'][number] }[]} */
  const rows = [];
  let y = 420;
  for (const g of groups) {
    heads.push({ y, head: g.head });
    y += lead;
    for (const entry of g.entries) {
      rows.push({ y, entry });
      y += lead;
    }
    y += 22;
  }
  return { heads, rows, end: y };
}

/** The Table's entry under a point of its page (pu), accounting for scroll offset.
 * @param {TableGroup[]} groups @param {number} y @param {number} [scroll] */
export function tableEntryAt(groups, y, scroll = 0) {
  const lead = LEAD * 0.98;
  if (y < 360 || y > PAGE.H - 150) return null;
  const lay = scroll > 0 ? tableFullLayout(groups) : tableLayout(groups);
  return lay.rows.find((r) => y + scroll > r.y - lead * 0.72 && y + scroll <= r.y + lead * 0.28)?.entry ?? null;
}

/**
 * The Table: the book's conversations by day, each with its folio, scrollable when long.
 * @param {CanvasRenderingContext2D} ctx @param {{ groups: TableGroup[], scroll?: number }} t
 */
export function drawTable(ctx, t) {
  blank(ctx);
  const { x0, x1 } = RECTO;
  const mid = (x0 + x1) / 2;
  const scroll = t.scroll ?? 0;
  const top = 355;
  const foot = PAGE.H - 160;
  const fade = (/** @type {number} */ yy) =>
    Math.min(1, Math.max(0, (yy - top) / 65)) * Math.min(1, Math.max(0, (foot + 10 - yy) / 55));
  const entry = { ...HANDS.body, size: HANDS.body.size * 0.9 };
  const folio = { ...HANDS.body, size: HANDS.body.size * 0.86 };
  const lay = tableFullLayout(t.groups);
  for (const { y, head } of lay.heads) {
    const yy = y - scroll;
    if (yy < top - 10 || yy > foot + 10) continue;
    const a = fade(yy);
    if (a <= 0.01) continue;
    line(ctx, HANDS.pilcrow, '¶', x0, yy, { fade: () => a });
    line(ctx, { ...HANDS.rubric, size: 30 }, head, x0 + 28, yy, { fade: () => a });
  }
  for (const { y, entry: e } of lay.rows) {
    const yy = y - scroll;
    if (yy < top - 10 || yy > foot + 10) continue;
    const a = fade(yy);
    if (a <= 0.01) continue;
    const f = roman(e.folio);
    const wf = widthOf(ctx, folio, f);
    let title = e.title;
    const room = x1 - wf - 60 - (x0 + 40);
    while (title.length > 4 && widthOf(ctx, entry, title) > room) title = `${title.slice(0, -2).trimEnd()}…`;
    line(ctx, entry, title, x0 + 40, yy, { fade: () => a });
    line(ctx, folio, f, x1 - wf, yy, { fade: () => a });
    const wn = widthOf(ctx, entry, title);
    ctx.font = fontOf(HANDS.dot);
    ctx.fillStyle = css(INKS.iron.dense, 0.8 * a);
    for (let x = x0 + 40 + wn + 20; x < x1 - wf - 26; x += 21) ctx.fillText('.', x, yy);
  }
  const endY = lay.end + 50 - scroll;
  if (endY >= top && endY <= foot + 30) line(ctx, HANDS.red, 's. d. g.', mid, endY, { align: 'center', fade });
  roomNote(ctx, x0);
  line(ctx, { ...HANDS.head, size: 78, rot: 0.15 }, 'The Table', mid, 214, { align: 'center' });
  line(ctx, { ...HANDS.red, size: HANDS.body.size * 0.86 }, 'of the conversations in this book', mid, 276, {
    align: 'center',
  });
  headRule(ctx, x0, x1, 312);
  catchword(ctx, x1);
  return { height: Math.max(0, lay.end - 420) };
}

/**
 * The Table's groups from a list of conversations, newest first: this day, the days of the past week by
 * name, earlier in the month, then by month. Folios count up from the book's first conversation.
 * @param {{ title: string, at: Date, id?: string }[]} list @param {Date} today @returns {TableGroup[]}
 */
export function tableGroups(list, today) {
  /** @type {TableGroup[]} */
  const groups = [];
  const day0 = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  for (const [i, c] of list.entries()) {
    const d = new Date(c.at.getFullYear(), c.at.getMonth(), c.at.getDate());
    const ago = Math.round((day0 - d.getTime()) / 864e5);
    const sameMonth = d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear();
    const head =
      ago <= 0
        ? 'This day'
        : ago < 7
          ? `${DAYS[d.getDay()]}, the ${roman(d.getDate())}.`
          : sameMonth
            ? `Earlier in ${MONTHS[d.getMonth()]}`
            : MONTHS[d.getMonth()] + (d.getFullYear() === today.getFullYear() ? '' : `, ${roman(d.getFullYear())}`);
    const last = groups[groups.length - 1];
    const e = { title: c.title, folio: list.length - i, ...(c.id ? { id: c.id } : {}) };
    if (last && last.head === head) last.entries.push(e);
    else groups.push({ head, entries: [e] });
  }
  return groups;
}
