// @ts-check
// The filmed moves into each object, played so the screen never goes black: a move is a whole file on the
// phone (a Blob, played from a blob: address), and it starts only once its first frame is decoded and in
// the texture. Until then the room stays on screen, turning toward the object. Each frame is copied to the
// texture as the video presents it (requestVideoFrameCallback), with the frame's number, so the live
// surfaces drawn over it follow the very camera that filmed it.

/** @typedef {{ name: string, video: HTMLVideoElement, url: string, frames: number }} Move */

/** Resolves once `video` has its first frame to show. @param {HTMLVideoElement} v */
const firstFrame = (v) =>
  new Promise((resolve, reject) => {
    if (v.readyState >= 2) return resolve(undefined);
    const ok = () => {
      off();
      resolve(undefined);
    };
    const bad = () => {
      off();
      reject(new Error(`chapel move: ${v.error?.message || 'cannot decode'}`));
    };
    const off = () => {
      v.removeEventListener('loadeddata', ok);
      v.removeEventListener('error', bad);
    };
    v.addEventListener('loadeddata', ok);
    v.addEventListener('error', bad);
  });

/**
 * @param {{ blob: (name: string) => Promise<Blob>, fps: number, host?: HTMLElement }} o `blob(name)` gives a
 *   move's whole file
 */
export function createMoves({ blob, fps, host }) {
  /** @type {Map<string, Promise<Move>>} */
  const ready = new Map();

  /** A move, loaded and holding its first frame. @param {string} name @param {number} frames */
  function prepare(name, frames) {
    const had = ready.get(name);
    if (had) return had;
    const p = (async () => {
      const b = await blob(name);
      const url = URL.createObjectURL(b);
      const video = document.createElement('video');
      video.muted = true;
      video.defaultMuted = true;
      video.playsInline = true;
      video.setAttribute('playsinline', '');
      video.setAttribute('aria-hidden', 'true');
      video.preload = 'auto';
      video.disablePictureInPicture = true;
      // in the document (out of sight) so every browser keeps decoding it; never shown itself
      video.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
      (host || document.body).append(video);
      video.src = url;
      video.load();
      await firstFrame(video);
      return { name, video, url, frames };
    })();
    ready.set(name, p);
    p.catch(() => ready.delete(name));
    return p;
  }

  /**
   * Plays a prepared move from its first frame. `onFrame(f)` runs for every frame presented, after `upload(video)`
   * put it in the texture; resolves when the last frame is up.
   * @param {Move} m @param {(v: HTMLVideoElement) => void} upload @param {(frame: number) => void} onFrame
   */
  async function play(m, upload, onFrame) {
    const v = m.video;
    v.pause();
    if (v.currentTime > 0) {
      v.currentTime = 0;
      await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
    }
    upload(v);
    onFrame(0);
    let last = 0;
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        upload(v);
        if (last < m.frames - 1) onFrame(m.frames - 1);
        resolve(undefined);
      };
      const each = (/** @type {number} */ _now, /** @type {VideoFrameCallbackMetadata} */ meta) => {
        if (done) return;
        upload(v);
        last = Math.min(m.frames - 1, Math.round(meta.mediaTime * fps));
        onFrame(last);
        if (last >= m.frames - 1) finish();
        else v.requestVideoFrameCallback(each);
      };
      if (typeof v.requestVideoFrameCallback === 'function') v.requestVideoFrameCallback(each);
      else {
        // without frame callbacks: follow the clock on each animation frame
        const poll = () => {
          if (done) return;
          upload(v);
          last = Math.min(m.frames - 1, Math.round(v.currentTime * fps));
          onFrame(last);
          if (!v.ended) requestAnimationFrame(poll);
        };
        requestAnimationFrame(poll);
      }
      v.addEventListener('ended', finish, { once: true });
      v.play().catch(finish);
    });
  }

  /** Lets go of a move's video (its file stays on the phone). @param {string} name */
  async function release(name) {
    const p = ready.get(name);
    if (!p) return;
    ready.delete(name);
    const m = await p.catch(() => null);
    if (!m) return;
    m.video.pause();
    m.video.removeAttribute('src');
    m.video.load();
    m.video.remove();
    URL.revokeObjectURL(m.url);
  }

  return { prepare, play, release };
}

/** @typedef {ReturnType<typeof createMoves>} Moves */
