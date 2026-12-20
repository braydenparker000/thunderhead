// @ts-check
// Tactile Evening Chapel acoustics (zero audio assets): whisper-soft parchment leaf-turns, wax-seal stamp thump,
// and an optional ultra-subtle chapel stillness tone (off by default, stored in localStorage['th.chapel.ambience']).
// Automatically ducks to complete silence whenever Music or Podcasts are playing or the page is hidden. With nothing
// to be heard, the AudioContext is suspended a few seconds after the last sound (a running one keeps the phone's
// audio awake), and resumed with the next, or as a finger comes down (a sound may follow it: the phone's audio takes
// a moment to wake, and the seal's thud must land with the die).

const KEY = 'th.chapel.ambience';
/** With nothing to be heard, the context is suspended this long (ms) after the last sound (each is under 0.25 s; the
 * stillness tone fades out with a time constant of 0.25 s). */
export const SETTLE_MS = 3000;

/** Creates a procedural soft acoustics engine for the chapel. */
export function createSound() {
  /** @type {AudioContext | null} */
  let ctx = null;
  /** @type {AudioBuffer | null} */
  let noiseBuf = null;
  /** @type {GainNode | null} */
  let ambGain = null;
  /** @type {AudioBufferSourceNode | null} */
  let ambSrc = null;
  /** @type {BiquadFilterNode | null} */
  let ambFilter = null;
  let ambienceOn = false;
  let ducked = false;
  let hidden = document.hidden;
  let weather = 'clear';
  let destroyed = false;
  let rest = 0; // the timer that suspends the context once nothing is to be heard

  try {
    ambienceOn = localStorage.getItem(KEY) === '1';
  } catch {}

  const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** Whether the stillness tone is to be heard. */
  const wanted = () => ambienceOn && !ducked && !document.hidden;

  /** Once nothing is to be heard (the stillness tone off, ducked or hidden): the context suspended a little after the
   * last sound. */
  function settle() {
    clearTimeout(rest);
    rest = 0;
    if (!ctx || wanted()) return;
    rest = window.setTimeout(() => {
      rest = 0;
      if (!destroyed && ctx && !wanted() && ctx.state === 'running') ctx.suspend().catch(() => {});
    }, SETTLE_MS);
  }

  /** Lazily unlocks AudioContext on a real user gesture (and resumes it, suspended while nothing was heard). */
  function ensure() {
    if (destroyed || typeof AudioContext === 'undefined') return null;
    clearTimeout(rest);
    rest = 0;
    if (!ctx) {
      try {
        ctx = new AudioContext();
      } catch {
        return null;
      }
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (!noiseBuf && ctx) {
      const len = Math.floor(ctx.sampleRate * 2.5);
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      // Warm pink-ish noise via simple Paul Kellet filter
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.95 * b2 + w * 0.048;
        data[i] = (b0 + b1 + b2 + w * 0.018) * 1.4;
      }
    }
    return ctx;
  }

  /** A finger down: a suspended context is woken ahead of the sound a tap may make. */
  const stir = () => {
    if (destroyed || ctx?.state !== 'suspended') return;
    ctx.resume().catch(() => {});
    settle();
  };
  document.addEventListener('pointerdown', stir, { capture: true, passive: true });

  function updateAmbience() {
    if (destroyed) return;
    if (!wanted()) {
      if (ambGain && ctx) {
        const now = ctx.currentTime;
        ambGain.gain.cancelScheduledValues(now);
        ambGain.gain.setTargetAtTime(0, now, 0.25);
      }
      settle();
      return;
    }
    const c = ensure();
    if (!c || !noiseBuf) return;
    if (!ambSrc) {
      const src = c.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;
      const filt = c.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.value = weather === 'rain' ? 620 : 280;
      filt.Q.value = 0.6;
      const gain = c.createGain();
      gain.gain.value = 0;
      src.connect(filt).connect(gain).connect(c.destination);
      src.start();
      ambSrc = src;
      ambFilter = filt;
      ambGain = gain;
    }
    if (ambFilter && ambGain) {
      const now = c.currentTime;
      const isRain = weather === 'rain';
      ambFilter.frequency.setTargetAtTime(isRain ? 680 : 260, now, 0.6);
      ambGain.gain.cancelScheduledValues(now);
      ambGain.gain.setTargetAtTime(isRain ? 0.024 : 0.011, now, 0.5);
    }
  }

  return {
    /** Whether the optional room stillness ambience is enabled. */
    get ambience() {
      return ambienceOn;
    },
    /** Toggles the optional whisper-quiet room tone and persists preference. @param {boolean} [on] */
    setAmbience(on = !ambienceOn) {
      ambienceOn = Boolean(on);
      try {
        localStorage.setItem(KEY, ambienceOn ? '1' : '0');
      } catch {}
      if (ambienceOn) ensure();
      updateAmbience();
      return ambienceOn;
    },
    /** Syncs playback ducking (silences completely when Music/Podcasts play or the page is hidden) and rain
     * modulation. @param {boolean} mediaPlaying @param {string} [weatherKind] */
    sync(mediaPlaying, weatherKind = weather) {
      const changed = ducked !== mediaPlaying || weather !== weatherKind || hidden !== document.hidden;
      ducked = mediaPlaying;
      weather = weatherKind;
      hidden = document.hidden;
      if (changed || (ambienceOn && !ambSrc && ctx?.state === 'running')) updateAmbience();
    },
    /** Soft dry parchment page-turn rustle. */
    turn() {
      if (destroyed || ducked || reduced()) return;
      const c = ensure();
      if (!c || !noiseBuf) return;
      const now = c.currentTime;
      const src = c.createBufferSource();
      src.buffer = noiseBuf;
      const filt = c.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(1600, now);
      filt.frequency.exponentialRampToValueAtTime(640, now + 0.17);
      filt.Q.value = 1.4;
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.036, now + 0.035);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
      src.connect(filt).connect(g).connect(c.destination);
      src.start(now, Math.random() * 1.2, 0.22);
      settle();
    },
    /** Warm muted wax-seal stamp impression thud. */
    seal() {
      if (destroyed || ducked || reduced()) return;
      const c = ensure();
      if (!c) return;
      const now = c.currentTime;
      const osc = c.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(108, now);
      osc.frequency.exponentialRampToValueAtTime(44, now + 0.095);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.07, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      osc.connect(g).connect(c.destination);
      osc.start(now);
      osc.stop(now + 0.12);
      settle();
    },
    destroy() {
      destroyed = true;
      clearTimeout(rest);
      document.removeEventListener('pointerdown', stir, { capture: true });
      try {
        ambSrc?.stop();
      } catch {}
      ambSrc = null;
      ambGain = null;
      ambFilter = null;
      ctx?.close().catch(() => {});
      ctx = null;
    },
  };
}
