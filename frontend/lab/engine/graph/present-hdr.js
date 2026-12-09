// @ts-check
// Putting a complete layer on a viewport's WebGPU canvas (present.js `draw`), in SDR as always or, while the HDR preview is
// on (Settings › Rendering › HDR preview: the editor hands the viewport `opts.hdr`, photos/app/hdr-view.js), in extended
// range: the canvas configured `rgba16float` with `toneMapping: { mode: 'extended' }` and given the layer's extended-sRGB
// values as half floats. Whether the browser takes extended range is read back from the canvas (`getConfiguration`); where
// it does not (or `configure` throws), the viewport falls back to SDR for good, silently. The SDR path is the one present.js
// always had, call for call: configured once a device as `rgba8unorm`, the layer's back buffer copied in. Nothing here
// changes an SDR picture (tests/lab-graph-present-hdr.test.mjs holds the calls equal with the preview off and unsupported).

/** f32 → IEEE half bits (round to nearest even), for values an extended-range picture holds (no NaN in, ±65504 at most). */
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
export function half(/** @type {number} */ v) {
  f32[0] = v; const x = u32[0], s = (x >>> 16) & 0x8000, e = (x >>> 23) & 0xff, m = x & 0x7fffff;
  if (e === 0xff) return s | 0x7c00 | (m ? 0x200 : 0);
  const E = e - 127 + 15;
  if (E >= 0x1f) return s | 0x7c00;
  if (E <= 0) {   // a subnormal half (or zero)
    if (E < -10) return s;
    const mm = m | 0x800000, shift = 14 - E, r = mm >>> shift, rem = mm & ((1 << shift) - 1), mid = 1 << (shift - 1);
    return s | (r + (rem > mid || (rem === mid && (r & 1)) ? 1 : 0));
  }
  let h = s | (E << 10) | (m >>> 13);
  const rem = m & 0x1fff;
  if (rem > 0x1000 || (rem === 0x1000 && (h & 1))) h++;
  return h;
}
/** RGBA floats as half floats. @param {Float32Array} f */
export const halves = (f) => { const o = new Uint16Array(f.length); for (let i = 0; i < f.length; i++) o[i] = half(f[i]); return o; };

/** The canvas's state for a viewport: the device, format and space it is configured for, and fallback flags.
 * @typedef {{ device: any, format: string, broken: boolean, space?: string, noP3?: boolean }} CanvasState */
/** @returns {CanvasState} */ export const canvasState = () => ({ device: null, format: '', broken: false, space: 'srgb', noP3: false });

/** Puts a layer on the canvas in one go. `l.extended`: its extended-range values (RGBA floats) when the HDR preview made
 * them, else the SDR back buffer is copied as always. `space`: 'display-p3' when requested (falls back to 'srgb' if unsupported).
 * @param {any} canvas @param {{ rect: { w: number, h: number }, back: any, extended?: Float32Array | null }} l
 * @param {any} ticket @param {any} eng @param {CanvasState} st @param {'srgb' | 'display-p3'} [space] */
export async function toCanvas(canvas, l, ticket, eng, st, space = 'srgb') {
  const ctx = canvas.getContext('webgpu'), device = eng.backend.device;
  if (canvas.width !== l.rect.w || canvas.height !== l.rect.h) { canvas.width = l.rect.w; canvas.height = l.rect.h; }
  const wantSpace = space === 'display-p3' && !st.noP3 ? 'display-p3' : 'srgb';
  if (l.extended && !st.broken) {
    if (st.device !== device || st.format !== 'rgba16float' || st.space !== 'srgb') {
      try {
        ctx.configure({ device, format: 'rgba16float', colorSpace: 'srgb', toneMapping: { mode: 'extended' }, alphaMode: 'opaque', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
        if (ctx.getConfiguration?.()?.toneMapping?.mode !== 'extended') throw new Error('the canvas does not take extended range');
        st.device = device; st.format = 'rgba16float'; st.space = 'srgb';
      } catch { st.broken = true; st.device = null; st.format = ''; st.space = 'srgb'; }
    }
    if (!st.broken) {
      const data = halves(l.extended), w = l.rect.w, h = l.rect.h;
      await eng.sched.submit(ticket, () => { device.queue.writeTexture({ texture: ctx.getCurrentTexture() }, data, { bytesPerRow: w * 8, rowsPerImage: h }, [w, h]); });
      return;
    }
  }
  const curSpace = st.space || 'srgb';
  if (st.device !== device || st.format !== 'rgba8unorm' || curSpace !== wantSpace) {
    const base = { device, format: 'rgba8unorm', alphaMode: 'opaque', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT };
    if (wantSpace === 'display-p3') {
      try {
        ctx.configure({ ...base, colorSpace: 'display-p3' });
        const got = ctx.getConfiguration?.()?.colorSpace;
        if (got && got !== 'display-p3') throw new Error('the canvas does not take display-p3');
        st.device = device; st.format = 'rgba8unorm'; st.space = 'display-p3';
      } catch {
        st.noP3 = true;
        ctx.configure(base);
        st.device = device; st.format = 'rgba8unorm'; st.space = 'srgb';
      }
    } else {
      ctx.configure(base);
      st.device = device; st.format = 'rgba8unorm'; st.space = 'srgb';
    }
  }
  await eng.sched.submit(ticket, (/** @type {GPUCommandEncoder} */ enc) => {
    enc.copyBufferToTexture({ buffer: /** @type {GPUBuffer} */ (l.back.store.buffer), offset: l.back.offset, bytesPerRow: l.back.stride * 4, rowsPerImage: l.rect.h }, { texture: ctx.getCurrentTexture() }, [l.rect.w, l.rect.h]);
  });
}
