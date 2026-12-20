// @ts-check
// Find in today, over the open Book of Hours (hours.js): a DOM bar whose matches the page marks. `h` is the book's
// context (hours/types.js).

/** @typedef {import('./types.js').HoursContext} HoursContext */

/** Find; the bar closes on destroy. @param {HoursContext} h */
export function createFind(h) {
  const { view, q } = h;

  // --- Find in Today bar (dark vellum & brass) ----------------------------------------------------------------
  /** @type {HTMLElement | null} */
  let findBar = null;
  let findQuery = '';
  /** @type {number[]} */
  let findHits = [];
  let findPos = 0;

  function recomputeFind(scroll = false) {
    const needle = findQuery.trim().toLowerCase();
    findHits = [];
    if (needle) {
      h.items.forEach((it, idx) => {
        if (it.kind === 'rubric' || it.kind === 'thinking') return;
        const hay = ((it.kind === 'reply' ? it.rawBody : '') || it.text || '').toLowerCase();
        if (hay.includes(needle)) findHits.push(idx);
      });
    }
    if (findPos >= findHits.length) findPos = Math.max(0, findHits.length - 1);
    const activeIdx = findHits.length ? findHits[findPos] : -1;
    view.setMeta({ find: findQuery, findIndex: activeIdx });
    if (scroll && activeIdx >= 0) view.scrollToItem(activeIdx);
    const cnt = findBar?.querySelector('.cf-cnt');
    if (cnt) cnt.textContent = findQuery.trim() ? (findHits.length ? `${findPos + 1} / ${findHits.length}` : '0') : '';
  }

  function closeFind() {
    if (!findBar) return;
    findBar.remove();
    findBar = null;
    findQuery = '';
    findHits = [];
    findPos = 0;
    view.setMeta({ find: '', findIndex: -1 });
  }
  h.teardown(closeFind);

  function openFind() {
    if (findBar) {
      /** @type {HTMLInputElement | null} */ (findBar.querySelector('input'))?.focus();
      return;
    }
    h.sheets.closeOverlay();
    q.blur();
    const bar = document.createElement('div');
    bar.className = 'chapel-find';
    bar.setAttribute('role', 'search');
    bar.setAttribute('aria-label', 'Find in today');
    const inp = document.createElement('input');
    inp.type = 'search';
    inp.placeholder = 'Find in today…';
    inp.value = findQuery;
    const cnt = document.createElement('span');
    cnt.className = 'cf-cnt';
    const prev = document.createElement('button');
    prev.type = 'button';
    prev.textContent = '↑';
    prev.setAttribute('aria-label', 'Previous match');
    const next = document.createElement('button');
    next.type = 'button';
    next.textContent = '↓';
    next.setAttribute('aria-label', 'Next match');
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Close find');
    inp.addEventListener('input', () => {
      findQuery = inp.value;
      findPos = Math.max(0, findHits.length - 1);
      recomputeFind(true);
    });
    prev.addEventListener('click', () => {
      if (!findHits.length) return;
      findPos = (findPos - 1 + findHits.length) % findHits.length;
      recomputeFind(true);
    });
    next.addEventListener('click', () => {
      if (!findHits.length) return;
      findPos = (findPos + 1) % findHits.length;
      recomputeFind(true);
    });
    close.addEventListener('click', closeFind);
    bar.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    bar.append(inp, cnt, prev, next, close);
    document.body.append(bar);
    findBar = bar;
    recomputeFind(false);
    requestAnimationFrame(() => inp.focus());
  }

  return {
    recomputeFind,
    closeFind,
    openFind,
    get query() {
      return findQuery;
    },
  };
}
