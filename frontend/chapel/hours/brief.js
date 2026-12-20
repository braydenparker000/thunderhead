// @ts-check
// The Briefing on the left page of the Book of Hours and the Table of conversations under the leaf, from what home
// keeps of them (hours.js): pure, as the book's tests take them.
import { tableGroups } from '../book.js';

/** @typedef {import('../book.js').Briefing} Briefing */
/** @typedef {import('../book.js').TableGroup} TableGroup */
/** @typedef {import('../../../shared/contract/briefing.ts').BriefingResponse} BriefingResponse */
/** @typedef {import('../../../shared/contract/api.ts').Thread} Thread */

/** The time of a moment as the book writes it, by the owner's clock setting ("18.30", or "6.30 pm").
 * @param {number} ms @param {boolean} twelve */
export function clockOf(ms, twelve) {
  const d = new Date(ms);
  const h = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, '0');
  return twelve ? `${h % 12 || 12}.${mm} ${h < 12 ? 'am' : 'pm'}` : `${String(h).padStart(2, '0')}.${mm}`;
}

/**
 * The left page from the Briefing (GET /v1/briefing, BriefingResponse).
 * @param {BriefingResponse} b @param {Date} date @param {boolean} [twelve]
 * @returns {Briefing}
 */
export function briefingFrom(b, date, twelve = false) {
  /** @type {Briefing['sections']} */
  const sections = [];
  const w = b.weather;
  if (w && (w.temp || w.detail)) {
    const next = w.temp && w.tomorrow ? ` Tomorrow ${w.tomorrow.high}° and ${w.tomorrow.low}°.` : '';
    sections.push({ head: 'The weather', text: `${w.temp ? `${w.temp}. ` : ''}${w.detail}${next}`.trim() });
  }
  for (const t of b.tiles ?? []) {
    if (t.kind === 'calendar') {
      /** @type {[string, string][]} */
      const rows = t.today.map((e) => [e.all_day ? 'All day' : clockOf(e.start, twelve), e.title]);
      if (t.tomorrow)
        rows.push([
          'Tomorrow',
          `${t.tomorrow.all_day ? '' : `${clockOf(t.tomorrow.start, twelve)} `}${t.tomorrow.title}`,
        ]);
      sections.push(rows.length ? { head: 'This day', rows } : { head: 'This day', text: t.notice ?? t.detail });
    } else if (t.kind === 'due') {
      const rows = t.items.slice(0, 5).map((r) => /** @type {[string, string]} */ ([clockOf(r.at, twelve), r.text]));
      sections.push(
        rows.length ? { head: 'Things due', rows } : { head: 'Things due', text: `${t.value}. ${t.detail}` },
      );
    } else if (t.kind === 'report') {
      sections.push({ head: 'The night', text: [t.value, t.detail].filter(Boolean).join('. ') });
    } else if (t.kind === 'waiting') {
      sections.push({ head: 'Waiting on you', text: [t.value, t.detail].filter(Boolean).join('. ') });
    } else if (t.kind === 'holiday') {
      sections.push({ head: 'Holidays', text: `${t.value}, ${t.detail}.` });
    } else if (t.kind === 'night') {
      sections.push({ head: t.label, text: [t.value, t.detail].filter(Boolean).join('. ') });
    }
  }
  const wrong = [...(b.alarms ?? []), b.night, b.muse, b.quota].filter(Boolean).join(' ');
  if (wrong) sections.push({ head: 'Not working right', text: wrong });
  return { date, sections };
}

/**
 * The Table from the book's conversations, newest first.
 * @param {Thread[]} threads @param {Date} today @param {(t: Thread) => string} title
 * @returns {TableGroup[]}
 */
export function tableFrom(threads, today, title) {
  const list = threads
    .filter((t) => t.kind !== 'off_record')
    .sort((a, b) => b.updated_at - a.updated_at)
    .map((t) => ({ title: title(t), at: new Date(t.updated_at), id: t.id }));
  return tableGroups(list, today);
}
