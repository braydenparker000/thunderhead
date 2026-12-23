// Temporary: how long each of the room's programs takes to its first picture in CI's own browser. Taken out again before the merge.
import { execSync } from 'node:child_process';
import { chromium } from 'playwright';
import * as S from '../frontend/worlds/shaders.js';
import * as O from './old-room/shaders.js';
console.log(execSync('lscpu | grep "Model name"').toString().trim());
const cut = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); if (a < 0 || b < 0) throw new Error(from); return src.slice(0, a) + src.slice(b); };
const N = S.NIGHT_FRAG, P = S.pictureFrag(true);
const noLights = (s) => s.replace(/travelling\((moonlit\(.*?\)), D, [^)]*\)/, '$1');
const noMoon = (s) => s.replace(/moonlit\((\w+), D, [^)]*\), D/, '$1, D');
const none = (s) => s.replace(/travelling\(moonlit\((\w+), D, [^)]*\), D, [^)]*\)/, '$1');
const o = { color: true, normal: true, orm: true, floor: false, pipe: false, lamps: 12 };
const list = [
  ['old night', O.NIGHT_VERT, O.NIGHT_FRAG],
  ['night', S.NIGHT_VERT, N],
  ['night, no lights', S.NIGHT_VERT, noLights(N)],
  ['night, no moon', S.NIGHT_VERT, noMoon(N)],
  ['night, neither', S.NIGHT_VERT, none(N)],
  ['old picture', O.PICTURE_VERT, O.PICTURE_FRAG],
  ['picture inside', S.PICTURE_VERT, S.pictureFrag(false)],
  ['picture outside', S.PICTURE_VERT, P],
  ['outside, no lights', S.PICTURE_VERT, noLights(P)],
  ['outside, no moon', S.PICTURE_VERT, noMoon(P)],
  ['outside, neither', S.PICTURE_VERT, none(P)],
  ['old room full', O.ROOM_VERT, O.roomFrag(o)],
  ['room full', S.ROOM_VERT, S.roomFrag(o)],
  ['old room floor', O.ROOM_VERT, O.roomFrag({ ...o, floor: true })],
  ['room floor', S.ROOM_VERT, S.roomFrag({ ...o, floor: true })],
  ['star', S.STAR_VERT, S.STAR_FRAG], ['flame', S.FLAME_VERT, S.FLAME_FRAG], ['mote', S.MOTE_VERT, S.MOTE_FRAG],
  ['hands', S.HANDS_VERT, S.HANDS_FRAG], ['surface', S.SURFACE_VERT, S.SURFACE_FRAG], ['leaf', S.SURFACE_VERT, S.LEAF_FRAG],
  ['copy', S.COPY_VERT, S.COPY_FRAG], ['far', S.ROOM_VERT, S.FAR_FRAG],
];
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
console.log(browser.version());
const page = await browser.newPage();
await page.goto('about:blank');
for (const [name, vs, fs] of list) {
  const got = await page.evaluate(([vs, fs]) => {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const gl = c.getContext('webgl2');
    const px = new Uint8Array(4);
    gl.clear(gl.COLOR_BUFFER_BIT); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const t0 = performance.now();
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(p, h); }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return `did not link: ${gl.getProgramInfoLog(p)}`;
    const t1 = performance.now();
    gl.useProgram(p);
    let unit = 0;
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const u = gl.getActiveUniform(p, i), at = gl.getUniformLocation(p, u.name);
      if ([gl.SAMPLER_2D, gl.SAMPLER_2D_ARRAY].includes(u.type)) {
        const kind = u.type === gl.SAMPLER_2D ? gl.TEXTURE_2D : gl.TEXTURE_2D_ARRAY;
        gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(kind, gl.createTexture());
        kind === gl.TEXTURE_2D ? gl.texStorage2D(kind, 1, gl.RGBA8, 4, 4) : gl.texStorage3D(kind, 1, gl.RGBA8, 4, 4, 6);
        gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.uniform1i(at, unit++);
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 1, 3, -1, 0, 1, -1, 3, 0, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const t2 = performance.now(), e = gl.getError();
    gl.getExtension('WEBGL_lose_context').loseContext();
    return `link ${(t1 - t0).toFixed(0).padStart(5)} ms   first draw ${(t2 - t1).toFixed(0).padStart(6)} ms ${e ? `error ${e}` : ''}`;
  }, [vs, fs]);
  console.log(name.padEnd(20), got);
}
process.exit(0);
