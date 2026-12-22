// @ts-check
// Two small sounds, made here and not fetched: a leaf turning, and a seal pressed into wax. Silent while music or a
// podcast plays, and with reduced motion.

/** @param {{ quiet: () => boolean }} o `quiet()`: whether something plays, so that nothing is added to it */
export function createSound({ quiet }) {
  /** @type {AudioContext | null} */
  let ctx = null;
  /** @type {AudioBuffer | null} */
  let paper = null;
  let gone = false;
  const may = () => !gone && !quiet() && !matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** The phone's sound, begun at the first touch that needs it. */
  function ensure() {
    try {
      ctx ??= new AudioContext();
    } catch {
      return null;
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (!paper) {
      const n = Math.floor(ctx.sampleRate * 0.5);
      paper = ctx.createBuffer(1, n, ctx.sampleRate);
      const data = paper.getChannelData(0);
      let low = 0;
      for (let i = 0; i < n; i++) {
        const w = Math.random() * 2 - 1;
        low = 0.96 * low + 0.045 * w;
        // paper crackles: a few louder grains in the hush
        data[i] = low + w * 0.05 + (Math.random() < 0.0022 ? w * 0.6 : 0);
      }
    }
    return ctx;
  }

  return {
    /** A sheet of vellum turning. */
    turn() {
      const c = may() ? ensure() : null;
      if (!c || !paper) return;
      const t = c.currentTime;
      const src = c.createBufferSource();
      src.buffer = paper;
      const band = c.createBiquadFilter();
      band.type = 'bandpass';
      band.Q.value = 0.9;
      band.frequency.setValueAtTime(900, t);
      band.frequency.exponentialRampToValueAtTime(2600, t + 0.22);
      band.frequency.exponentialRampToValueAtTime(700, t + 0.48);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.12, t + 0.12);
      g.gain.linearRampToValueAtTime(0.05, t + 0.3);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      src.connect(band).connect(g).connect(c.destination);
      src.start(t);
    },
    /** A seal pressed into warm wax. */
    seal() {
      const c = may() ? ensure() : null;
      if (!c) return;
      const t = c.currentTime;
      const low = c.createOscillator();
      low.frequency.setValueAtTime(108, t);
      low.frequency.exponentialRampToValueAtTime(44, t + 0.095);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.07, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
      low.connect(g).connect(c.destination);
      low.start(t);
      low.stop(t + 0.12);
    },
    destroy() {
      gone = true;
      ctx?.close().catch(() => {});
      ctx = null;
    },
  };
}
