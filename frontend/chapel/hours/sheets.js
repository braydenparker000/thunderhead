// @ts-check
// The DOM sheets over the open Book of Hours (hours.js), dark vellum (home.css): attach, a reply's actions, the block
// inspector and "How I got this", one at a time. `h` is the book's context (hours/types.js).

/** @typedef {import('./types.js').HoursContext} HoursContext */

/** The sheets; the one showing closes on destroy. @param {HoursContext} h */
export function createSheets(h) {
  const { q } = h;

  // --- chapel-styled dark-vellum overlays (attach drawer, reply actions, block/sources modal, find bar) -------
  /** @type {HTMLElement | null} */
  let sheetOverlay = null;
  function closeOverlay() {
    if (!sheetOverlay) return;
    sheetOverlay.remove();
    sheetOverlay = null;
  }
  h.teardown(closeOverlay);

  /** Helper: mounts a chapel-styled bottom sheet or modal backdrop. @param {HTMLElement} card */
  function showOverlay(card) {
    closeOverlay();
    q.blur();
    const wrap = document.createElement('div');
    wrap.className = 'chapel-attach-wrap';
    wrap.append(card);
    wrap.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    wrap.addEventListener('click', (ev) => {
      if (ev.target === wrap) closeOverlay();
    });
    document.body.append(wrap);
    sheetOverlay = wrap;
    requestAnimationFrame(() => wrap.classList.add('in'));
  }

  function openAttach() {
    if (sheetOverlay?.dataset.kind === 'attach') return void closeOverlay();
    void h.loadSheet();
    const sheet = document.createElement('div');
    sheet.className = 'chapel-attach';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', 'Attach to the Book of Hours');
    const head = document.createElement('div');
    head.className = 'ca-head';
    head.textContent = 'Tip into the page';
    const grid = document.createElement('div');
    grid.className = 'ca-grid';
    for (const [act, title, sub] of [
      ['camera', 'Camera', 'Take a photograph'],
      ['photos', 'Photos', 'From this phone'],
      ['files', 'Files', 'Documents & PDFs'],
      ['memo', 'Voice memo', 'Record in ink'],
      ['remind', 'Remind me', 'Set a reminder'],
      ['otr', 'Off the record', 'Never remembered'],
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ca-btn';
      b.dataset.act = act;
      const t = document.createElement('span');
      t.className = 'ca-t';
      t.textContent = title;
      const s = document.createElement('span');
      s.className = 'ca-s';
      s.textContent = sub;
      b.append(t, s);
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeOverlay();
        h.runAttachAct(act);
      });
      grid.append(b);
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ca-close';
    cancel.textContent = 'Close';
    cancel.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeOverlay();
    });
    sheet.append(head, grid, cancel);
    showOverlay(sheet);
    if (sheetOverlay) sheetOverlay.dataset.kind = 'attach';
  }

  /** Opens dark-vellum Reply Actions sheet (Copy, Shorter, Say more, Ask about this, Sources).
   * @param {{ id: string, rawBody: string, using?: any[] }} target */
  function openReplySheet(target) {
    const sheet = document.createElement('div');
    sheet.className = 'chapel-attach chapel-reply';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', 'Reply actions');
    const head = document.createElement('div');
    head.className = 'ca-head';
    const ex = target.rawBody.replace(/\s+/g, ' ').trim();
    head.textContent = ex.length > 52 ? `“${ex.slice(0, 51)}…”` : `“${ex}”`;
    const grid = document.createElement('div');
    grid.className = 'ca-grid';
    /** @param {string} title @param {string} sub @param {() => void} fn */
    const addBtn = (title, sub, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ca-btn';
      const t = document.createElement('span');
      t.className = 'ca-t';
      t.textContent = title;
      const s = document.createElement('span');
      s.className = 'ca-s';
      s.textContent = sub;
      b.append(t, s);
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeOverlay();
        fn();
      });
      grid.append(b);
    };
    addBtn('Copy', 'To clipboard', async () => {
      try {
        await navigator.clipboard.writeText(target.rawBody);
        h.notify('Copied');
      } catch {
        h.notify("Couldn't copy text.");
      }
    });
    addBtn('Ask about this', 'Quote on the line', () => {
      void import('/th/reply/actions.js')
        .then((a) => {
          a.about({ id: target.id, body: target.rawBody });
          h.syncChrome();
        })
        .catch(() => {});
    });
    addBtn('Shorter', 'Ask for less', () => h.current.ops?.send('Shorter, please.', target.id));
    addBtn('Say more', 'Go deeper', () => h.current.ops?.send('Say more about that.', target.id));
    if (target.using?.length) {
      addBtn('How I got this', `${target.using.length} sources`, () => void openUsingSheet(target.using ?? []));
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ca-close';
    cancel.textContent = 'Close';
    cancel.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeOverlay();
    });
    sheet.append(head, grid, cancel);
    showOverlay(sheet);
    if (sheetOverlay) sheetOverlay.dataset.kind = 'reply';
  }

  /** Opens a dark-vellum inspector modal for interactive blocks (charts, perspective tabs). @param {any} b */
  async function openBlockModal(b) {
    const mod = await import('/th/chat/blocks.js').catch(() => null);
    if (!mod) return;
    const sheet = document.createElement('div');
    sheet.className = 'chapel-attach chapel-modal';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', String(b?.title || b?.type || 'Details'));
    const body = document.createElement('div');
    body.className = 'cm-body';
    body.append(mod.block(b, []));
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ca-close';
    cancel.textContent = 'Close';
    cancel.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeOverlay();
    });
    sheet.append(body, cancel);
    showOverlay(sheet);
    if (sheetOverlay) sheetOverlay.dataset.kind = 'modal';
  }

  /** Opens a dark-vellum sources sheet ("How I got this") using the real clickable chips. @param {any[]} list */
  async function openUsingSheet(list) {
    const mod = await import('/th/chat/using.js').catch(() => null);
    if (!mod) return;
    const usable = mod.usable(list);
    if (!usable.length) return;
    const sheet = document.createElement('div');
    sheet.className = 'chapel-attach chapel-modal';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', 'How I got this');
    const head = document.createElement('div');
    head.className = 'ca-head';
    head.textContent = 'How I got this';
    const chips = document.createElement('div');
    chips.className = 'cm-chips';
    const openChip = (/** @type {{ app: string, path: string, label: string }} */ ch) => {
      closeOverlay();
      void h.current.ops?.chip(ch);
    };
    for (const u of usable) {
      const c = mod.chip(u, openChip);
      c.addEventListener('click', () => closeOverlay());
      chips.append(c);
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ca-close';
    cancel.textContent = 'Close';
    cancel.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeOverlay();
    });
    sheet.append(head, chips, cancel);
    showOverlay(sheet);
    if (sheetOverlay) sheetOverlay.dataset.kind = 'using';
  }

  return { closeOverlay, openAttach, openReplySheet, openBlockModal, openUsingSheet };
}
