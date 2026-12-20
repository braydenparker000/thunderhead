// @ts-check
// The foot of this day's page in the Book of Hours (hours.js): the writing line (home's textarea), the wax-seal stamp
// and the seal that sends, and the voice tool held to dictate. `h` is the book's context (hours/types.js).

/** @typedef {import('./types.js').HoursContext} HoursContext */

const HOLD_MS = 280;

/** The foot; stops dictation on destroy. @param {HoursContext} h */
export function createFoot(h) {
  const { view, q, ask } = h;

  // --- hold-to-dictate directly onto the writing line ---------------------------------------------------------
  /** @type {Promise<[typeof import('/th/dictate/dictate.js'), typeof import('/th/dictate/mic.js')]> | null} */
  let dictateMods = null;
  /** @type {{ stop: () => Promise<void> } | null} */
  let dictation = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let voiceHold;
  let voiceHeld = false;
  /** Ends a hold; true if it had begun dictating (the lift is then no tap). */
  const stopVoiceHold = () => {
    clearTimeout(voiceHold);
    voiceHold = undefined;
    if (!voiceHeld) return false;
    voiceHeld = false;
    void dictation?.stop();
    return true;
  };
  h.teardown(() => {
    clearTimeout(voiceHold);
    void dictation?.stop();
  });

  /** The voice tool is pressed: held HOLD_MS, it dictates onto the line. */
  function holdVoice() {
    if (!dictateMods) {
      dictateMods = Promise.all([import('/th/dictate/dictate.js'), import('/th/dictate/mic.js')]);
    }
    const loading = dictateMods;
    voiceHeld = false;
    voiceHold = setTimeout(async () => {
      voiceHeld = true;
      try {
        const [d, mic] = await loading;
        const before = q.value;
        dictation = d.listen({
          hear: (audio) => h.signedIn((tok) => mic.hear(tok, audio)),
          onWords: (pieces) => {
            q.value = d.barText(before, pieces);
            q.dispatchEvent(new Event('input'));
          },
          onState: (s) => {
            view.setMeta({ voice: s === 'listening' ? 'listening' : s === 'finishing' ? 'finishing' : 'idle' });
          },
          onEnd: (why) => {
            dictation = null;
            view.setMeta({ voice: 'idle' });
            if (why === 'short') h.notify('Too short. Nothing was kept.');
            else if (why === 'denied') h.notify('Allow the microphone to dictate.');
            else if (why === 'deaf') h.notify("Couldn't hear that. Try again, or tap voice for a memo.");
            else q.focus();
          },
        });
        if (!voiceHeld) void dictation.stop();
      } catch {
        voiceHeld = false;
        view.setMeta({ voice: 'idle' });
      }
    }, HOLD_MS);
  }

  /** The finger moved before the hold was up: no hold. */
  function voiceMoved() {
    if (!voiceHeld) clearTimeout(voiceHold);
  }

  // --- the wax-seal stamp at the page's foot (stamp.js) -------------------------------------------------------
  /** @type {import('../stamp.js').Stamp | null} */
  let stamp = null;
  let sent = '';
  /** Loads the stamp (when the release has a press). */
  function loadStamp() {
    const { chapel, scene, blob } = h;
    if (scene.press && blob)
      import('../stamp.js')
        .then(({ createStamp }) => createStamp({ chapel, scene, blob, here: () => h.open() && h.page === 'R' }))
        .then((s) => {
          if (h.gone) return s.destroy();
          stamp = s;
          view.setStamp(s.seal);
        })
        .catch(() => {});
  }

  const hasContent = () => Boolean(q.value.trim() || h.attachState?.picked.length);
  /** The seal is pressed: the stamp presses and sends (no stamp: sends; nothing written: the line takes the keys). */
  function seal() {
    if (!stamp) return void ask.requestSubmit();
    if (!hasContent()) return void q.focus();
    if (stamp.pressing) return;
    void stamp.press(() => {
      sent = q.value;
      view.sealed(true);
      h.haptic('commit');
      h.onSeal?.();
      ask.requestSubmit();
    });
  }

  // --- the writing line --------------------------------------------------------------------------------------
  const writing = () => h.open() && h.page === 'R' && document.activeElement === q;
  /** Writes the line on the page (the pen at the caret), lifts the seal for new words, the hint, the lean. */
  function draft() {
    if ((q.value.trim() && q.value !== sent) || h.attachState?.picked.length) view.sealed(false);
    const w = writing();
    view.setDraft(h.open() && h.page === 'R' ? q.value : '', w ? (q.selectionEnd ?? q.value.length) : -1);
    const hintText = document.querySelector('#cmdhint')?.textContent?.trim() ?? '';
    view.setMeta({ hint: hintText });
    h.chapel.lean(w ? 1 : 0);
  }

  return {
    holdVoice,
    voiceMoved,
    stopVoiceHold,
    get voiceHeld() {
      return voiceHeld;
    },
    get dictating() {
      return Boolean(dictation);
    },
    get stamp() {
      return stamp;
    },
    loadStamp,
    hasContent,
    seal,
    writing,
    draft,
  };
}
