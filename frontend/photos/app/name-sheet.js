// @ts-check
// The editor's own sheet for a name (a look kept as Mine): the plate every sheet here is, near the top of the
// screen, with a field, Cancel and Save. It stands where the browser's own prompt box was, the one place the browser's own grey box showed
// through, with the site's address on it (AUDIT.md 8.10). Enter saves, Escape or a tap outside cancels. It stays up while
// the photo changes under it (2026-11-16: a board drawn again took it away, the full detail arriving as it was asked).

/** Asks for a name: resolves with it (trimmed, at most `max` characters), or '' when cancelled.
 * @param {string} title @param {string} start the name offered @param {number} [max] */
export function askName(title, start, max = 40) {
  // in the shell's layer over every screen, not in a screen: a screen drawn again (on any change of the photo's) lays out its own children only
  const host = /** @type {HTMLElement} */ (document.getElementById('ed-layers') || document.body);
  return new Promise((done) => {
    const veil = document.createElement('div'), sheet = document.createElement('form'), head = document.createElement('div'), field = document.createElement('input');
    const keys = document.createElement('div'), no = document.createElement('button'), yes = document.createElement('button');
    veil.style.cssText = 'position: absolute; inset: 0; pointer-events: auto; z-index: 30; background: var(--ed-scrim); display: flex; align-items: flex-start; justify-content: center; padding: 0 16px';
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-label', title);
    // (near the top: the keyboard takes the lower half)
    sheet.style.cssText = 'margin-top: calc(72px + env(safe-area-inset-top)); width: 100%; max-width: 380px; padding: 20px; box-sizing: border-box; border-radius: var(--ed-r-sheet); background: var(--ed-plate); box-shadow: var(--ed-plate-shadow); animation: enter 220ms cubic-bezier(0.2,0.85,0.2,1) both; font: 16px var(--ed-font); color: var(--ed-ink)';
    head.textContent = title; head.style.cssText = 'margin-bottom: 14px; font-size: 18px; font-weight: 700; letter-spacing: -0.01em';
    field.value = start; field.maxLength = max; field.setAttribute('aria-label', title); field.autocomplete = 'off'; field.spellcheck = false; field.enterKeyHint = 'done';
    field.style.cssText = 'width: 100%; box-sizing: border-box; height: 48px; padding: 0 14px; border-radius: var(--ed-r-m); border: 0; background: var(--ed-surface-3); color: var(--ed-ink); font: 16px var(--ed-font); outline: none';
    keys.style.cssText = 'display: flex; gap: 8px; justify-content: flex-end; margin-top: 16px';
    for (const [b, text, kind] of /** @type {const} */ ([[no, 'Cancel', 'button'], [yes, 'Save', 'submit']])) {
      b.type = kind; b.textContent = text;
      b.style.cssText = `height: 44px; padding: 0 20px; border: 0; border-radius: 999px; font: 500 16px var(--ed-font); background: ${b === yes ? 'var(--ed-paper)' : 'none'}; color: ${b === yes ? 'var(--ed-paper-ink)' : 'var(--ed-ink-2)'}`;
    }
    keys.append(no, yes); sheet.append(head, field, keys); veil.append(sheet); host.append(veil);
    const end = (/** @type {string} */ v) => { veil.remove(); done(v.trim().slice(0, max)); };
    sheet.addEventListener('submit', (e) => { e.preventDefault(); end(field.value); });
    no.addEventListener('click', () => end(''));
    veil.addEventListener('pointerdown', (e) => { if (e.target === veil) end(''); });
    field.addEventListener('keydown', (e) => { if (e.key === 'Escape') end(''); });
    field.focus(); field.select();
  });
}
