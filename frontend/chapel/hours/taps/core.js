// @ts-check
// Taps on the foot and the live chrome (hours/taps/index.js): attach, voice, find, the pending strip's ×, the quoted
// reply's ×, end off the record, the status ribbon, "newest", the writing line. The stamp, seal, room, plain page,
// catchwords and Table entries are answered by dispatch() itself.

/** @typedef {import('../types.js').Taps} Taps */

/** @type {Taps} */
export const core = {
  attach: (_, h) => h.sheets.openAttach(),
  voice: (_, h) => h.runAttachAct('memo'),
  find: (_, h) => h.find.openFind(),
  'pending-remove': (hit, h) => void h.attachState?.remove(hit.id),
  'about-clear': (_, h) => {
    document.querySelector('#about')?.remove();
    h.syncChrome();
  },
  'otr-end': () => {
    void import('/th/record/record.js').then((rec) => rec.end()).catch(() => {});
  },
  status: (hit, h) => {
    if (hit.kindName === 'offline') h.notify("Messages send when you're back online.");
    else if (hit.kindName === 'wake') h.notify("I'll answer when I'm back.");
    else if (hit.kindName === 'quiet') {
      h.notify("I'll hold everything until then.", { label: 'End now', run: () => h.current.ops?.endQuiet() });
    }
  },
  newest: (_, h) => h.view.toEnd(),
  draft: (_, h, tap) => {
    const { q } = h;
    const at = /** @type {{ x: number, y: number }} */ (tap.hit);
    q.focus();
    if (q.value) {
      const i = h.view.charAt(at.x, at.y);
      try {
        q.setSelectionRange(i, i);
      } catch {}
    }
  },
};
