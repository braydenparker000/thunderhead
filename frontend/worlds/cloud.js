// @ts-check
// The plus's menu on the open book: a small gold cloud, cut from a photographed sky, pours out of the button over the page, and
// seven illuminated cards come up out of it (space.extra). What one touches are real buttons, unseen over the cards; while there
// is nothing to draw with, they stand there plainly on a gold glow (home.css). Measured from the middle of the plus, in CSS px.
// Its pictures: menu/CREDITS.txt.
import { createAssets } from './assets.js';
import { bindTextures, decode, picture, programs, texture } from './gl.js';
import { clamp } from './math.js';
import { goes, REST } from './pace.js';

/** The four cuttings on their sheet (dots from its top left: corner, size). */
const CUTS = [
  [8, 8, 640, 287],
  [664, 8, 300, 213],
  [8, 311, 560, 193],
  [585, 311, 430, 283],
];
/** The pieces, back to front, the last four before the cards: cutting, middle, width (below nought: mirrored), turn. */
const PIECES = [
  [0, 140, -303, -217, 0],
  [3, 101, -299, 207, -0.03],
  [1, 235, -279, 123, 0.05],
  [0, 51, -237, 217, -0.05],
  [0, 112, -187, -251, 0.03],
  [3, 222, -208, -175, 0],
  [1, 10, -163, -123, -0.05],
  [0, 198, -147, -217, 0.04],
  [3, 54, -110, 175, 0],
  [1, 245, -92, 106, 0],
  [0, 123, -77, 279, 0],
  [2, 71, -37, -180, 0.02],
  [0, 208, -39, -130, 0],
  [1, 262, -185, 62, 0],
  [1, -7, -253, -56, 0],
];
/** The cards: act, name, middle, size, and where on their sheet, with 13 px round it for its shadow.
 * @type {[string, string, number, number, number, number, number, number][]} */
export const CARDS = [
  ['camera', 'Camera', 48, -276, 71, 83, 0, 0],
  ['photos', 'Photos', 124, -284, 67, 83, 97, 0],
  ['files', 'Files', 196.5, -276, 64, 83, 190, 0],
  ['memo', 'Voice memo', 65.5, -188, 110, 82, 0, 109],
  ['remind', 'Remind me', 179.5, -193, 104, 82, 136, 109],
  ['otr', 'Off the record', 71, -100, 121, 82, 0, 217],
  ['plain', 'Plain page', 186.5, -105, 96, 82, 147, 217],
];
/** Seconds till it lies there; it goes back the same way twice as fast. */
const OPENS = 0.6;

const VERT = `#version 300 es
layout(location=0) in vec4 a;layout(location=1) in vec4 b;layout(location=2) in vec4 c;uniform vec4 uAt;out vec2 q,at;flat out vec4 k,on;
void main(){q=vec2(gl_VertexID&1,gl_VertexID>>1);vec2 p=(q*2.-1.)*a.zw;float s=sin(c.x),d=cos(c.x);at=vec2(d*p.x+s*p.y,d*p.y-s*p.x)+a.xy;
k=vec4(2.5/a.w,c.yzw);on=b;vec2 n=(at+uAt.zw)/uAt.xy*2.-1.;gl_Position=vec4(n.x,-n.y,0,1);}`;
// uGo: how far it has grown, how much it is there at all, how bright its light is, the time
const FRAG = `#version 300 es
precision highp float;in vec2 q,at;flat in vec4 k,on;uniform sampler2D uCloud,uCards,uPage;uniform vec4 uGo;out vec4 o;
const vec3 R[8]=vec3[](vec3(.34,.18,.05),vec3(.54,.32,.09),vec3(.73,.47,.16),vec3(.87,.62,.25),vec3(.96,.76,.38),vec3(1.,.86,.54),vec3(1.,.94,.75),vec3(1.,.98,.91));
vec4 sheet(vec2 p,float l){return textureLod(uCloud,vec2(p.x,640.-p.y)/vec2(1024,640),l);}
vec2 field(float n,vec2 p){p=clamp((p+vec2(39.5,457))/vec2(390,585),0.,1.);return sheet(vec2(8.+88.*n+p.x*76.,522.+p.y*112.),0.).ra;}
vec3 gold(float l,vec2 p,float f){float r=length((p+vec2(-123.5,195))/vec2(135,160)),v=.2+.6*clamp(l,0.,1.2)+.44*exp(-1.2*r*r)*uGo.z*(.5+.8*clamp(l,0.,1.))+f;
v=clamp(v*.92,0.,1.)*7.;int i=int(min(v,6.));return mix(R[i],R[i+1],v-float(i));}
// (it goes up first and then to its side, as the pieces do)
vec2 grown(float g){return at/g/vec2(.42+.58*g,1.15-.15*g);}
void main(){vec2 p=grown(uGo.x);float w=1.-k.z;int is=int(k.y);
if(is==0){vec3 g=texelFetch(uPage,ivec2(gl_FragCoord.xy),0).rgb;vec2 f=field(1.,p);float n=field(0.,p).y,s=.84*(.35+.65*f.y);
vec3 e=(1.-s)*(1.-.35*f.y*vec3(0,.35,.7))+pow(f.x,1.4)*vec3(.84,.5,.144)+pow(n,1.5)*vec3(.54,.33,.108)
+clamp((g.r-g.b-.3)*5.,0.,1.)*clamp((g.r-.45)*5.,0.,1.)*(f.x*.9+n*.6)*vec3(.9,.5,.12);
o=vec4(mix(vec3(1),pow(e,vec3(.4545)),min(uGo.x*1.15,1.)*uGo.y)*.5+(fract(sin(dot(gl_FragCoord.xy,vec2(12.9,78.2)))*43758.5)-.5)*.004,1);return;}
if(is==1){vec2 d=abs(at);float r=length(at),e=smoothstep(.4,-.4,min(max(d.x-1.5-.12*d.y,d.y-7.6),max(d.y-1.5-.12*d.x,d.x-7.6)));
o=vec4(e*vec3(1,.94,.62)+(1.-e)*(.75*exp(-r*r*.009)+.34*exp(-r*r*.0011))*vec3(1.,.6,.15),e)*k.z;}
if(is==2){float n=(sheet(vec2(200,190)+at*vec2(.9,.5)+uGo.w*3.,2.).r-.45)*1.6,h=field(0.,grown(k.w)+(1.-k.w)*30.*vec2(sin(at.y*.09+uGo.w*9.),cos(at.x*.08))).x*.985*k.z,t=clamp((at.y+67.)/62.,0.,1.),b=pow(1.-t,1.3);
float l=clamp((1.2-abs(at.x-pow(1.-t,1.6)*62.*k.w+n*7.*(1.-t))/(5.+20.*b)/(2.-k.w))*(1.+.5*n),0.,1.)*clamp(-(at.y+1.)/12.,0.,1.)*.95*smoothstep(-70.,-50.,at.y)*smoothstep(.2,.7,k.w);
o=vec4(gold(.5+.45*n,p,0.),1)*(1.-(1.-h)*(1.-l));}
if(is>2&&is<6){vec2 v=q+w*w*.2*vec2(sin(q.y*8.+k.w+uGo.w*9.)+.4*sin(q.y*21.-uGo.w*14.),cos(q.x*7.+k.w*2.-uGo.w*8.)+.4*cos(q.x*19.+uGo.w*12.));
vec2 z=on.zw;float f=is>3?1.:0.,e=is==5?clamp((p.y+67.)/20.,0.,1.):1.;vec4 t=v==clamp(v,0.,1.)?texture(uCloud,vec2(on.x+v.x*z.x,640.-on.y-v.y*z.y)/vec2(1024,640),w*w*5.-.6):vec4(0);
float c=t.a*(1.-.04*f)*e,s=sheet(on.xy+clamp(q+vec2(0,(1.-.4*f)*k.x),0.,1.)*z,4.).a*mix(.6*field(0.,p).x,.35,f)*k.z*e;
o=vec4(gold(t.r*1.35-.1,p,.06*f)*c+(1.-c)*s*vec3(.31,.15,0),1.-(1.-c)*(1.-s*.62));}
if(is==6){vec4 t=texture(uCards,vec2(on.x+q.x*on.z,1.-on.y-q.y*on.w),w*w*4.-.4);o=vec4(t.rgb*(1.+.16*k.w),1)*t.a*smoothstep(0.,.5,k.z*1.6-q.y+(q.x-q.x*q.x)*.4);}
o*=uGo.y;}`;

/** Fast at first, and coming softly to rest. */
const ease = (/** @type {number} */ t) => 1 - (1 - clamp(t, 0, 1)) ** 3;

/** Its two pictures, kept on the phone beside the look's (assets.js). The version is their bytes' own (a test holds it so). */
export const MENU = { version: '7934d847', files: ['cloud.webp', 'cards.webp'] };
const kept = createAssets({
  version: MENU.version,
  world: 'menu',
  get: async (name) => {
    const r = await fetch(new URL(`./menu/${name}`, import.meta.url));
    if (!r.ok) throw new Error(`${name}: ${r.status}`);
    return r.blob();
  },
});

/** A sheet put up within a tap comes to lie under that very tap's click, which is not for it. Returns what to call as it is
 * put up. @param {HTMLElement} wrap */
export function deafen(wrap) {
  let own = false;
  wrap.addEventListener('pointerdown', (e) => {
    own = true;
    e.stopPropagation();
  });
  // (keys and a screen reader press with neither a pointer nor a count; older Chrome counts no touch)
  const click = (/** @type {MouseEvent} */ e) =>
    !own && (/** @type {PointerEvent} */ (e).pointerType || e.detail) && e.stopImmediatePropagation();
  wrap.addEventListener('click', click, true);
  return () => {
    own = false;
    setTimeout(() => (own = true), 600);
  };
}

/** What it is drawn with. @param {WebGL2RenderingContext} gl */
async function tools(gl) {
  const pics = await Promise.all(MENU.files.map(async (f) => decode(await kept.blob(f))));
  kept.prune().catch(() => {});
  const [prog] = await programs(gl, [[VERT, FRAG]]);
  const [cloud, cards] = pics.map((pic) => picture(gl, pic, { mips: true }));
  for (const pic of pics) pic.close();
  const vao = gl.createVertexArray();
  const buffer = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (const i of [0, 1, 2]) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribDivisor(i, 1);
  }
  gl.bindVertexArray(null);
  return { prog, cloud, cards, vao, buffer };
}

/**
 * The menu, shut.
 * @param {{ space: import('./space.js').Space, still?: () => boolean, act: (name: string) => void }} o `still`: motion troubles
 *   one, so it only fades; `act`: a card was chosen (within the tap itself, or the phone would not open the camera)
 */
export function createCloud({ space, still = () => false, act }) {
  const { gl } = space;
  const lay = (/** @type {number} */ n) => {
    for (const i of [0, 1, 2]) gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, n * 48 + i * 16);
  };
  /** @type {Awaited<ReturnType<typeof tools>> | null} */
  let has = null;
  /** @type {Promise<void> | null} */
  let coming = null;
  /** what was let go before is gone */
  let before = Promise.resolve();
  /** Makes it ready, ahead of the touch. */
  const load = () => {
    if (coming) return coming;
    const mine = (coming = before
      .then(() => tools(gl))
      .then(
        (t) => void (has = t),
        () => void (coming === mine && (coming = null)), // (asked for again at the next touch)
      ));
    return mine;
  };

  const wrap = document.createElement('div');
  for (const [k, v] of Object.entries({ role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Tip into the page' })) wrap.setAttribute(k, v);
  /** how far each card is pressed @type {number[]} */
  const press = CARDS.map(() => 0);
  let held = -1;
  const deaf = deafen(wrap);
  const buttons = CARDS.map(([, title, x, y, w, h], i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = title;
    b.style.cssText = `left:${x - w / 2}px;top:${y - h / 2}px;width:${w}px;height:${h}px`;
    b.addEventListener('pointerdown', () => {
      held = i;
    });
    return b;
  });
  const field = document.createElement('div');
  field.append(...buttons);
  wrap.append(field);
  const touch = () => {
    touched = performance.now();
    space.changed();
  };
  wrap.addEventListener('pointerdown', touch);
  for (const t of ['pointerup', 'pointercancel'])
    wrap.addEventListener(t, () => {
      held = -1;
      touch();
    });
  wrap.addEventListener('click', (e) => {
    const card = CARDS.find((_, i) => buttons[i] === e.target);
    if (card) act(card[0]);
    close();
  });
  wrap.addEventListener('keydown', (e) => {
    wrap.classList.add('keys'); // (only now is it seen where the focus is)
    if (e.key === 'Escape') close();
  });

  let open = false;
  /** seconds on its way out; whether it only fades; its own time; when drawn and touched last (ms) */
  let s = 0;
  let fades = false;
  let time = 0;
  let then = 0;
  let touched = 0;
  /** where the plus is */
  let at = [0, 0];
  /** the page under it as it was, for its gilding @type {WebGLTexture | null} */
  let page = null;
  /** @type {(() => void) | null} */
  let off = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let nap;
  // (where the place's own picture does not come, it is never drawn: it waits three seconds for it, not for ever)
  const busy = () =>
    (page !== null || performance.now() - touched < 3000) &&
    (open ? s < OPENS || press.some((v, i) => v !== (i === held ? 1 : 0)) : s > 0);

  /** All there is to draw, back to front: middle, half size; where on its sheet; turn, kind, how far it has come, its own number. */
  function list() {
    const { w, h } = space.size;
    const all = (/** @type {number} */ late, /** @type {number} */ secs) => (fades ? 1 : ease((s - late) / secs));
    const g = Math.max(0.03, all(0, 0.5));
    const m = Math.max(0.03, all(0.015, 0.52));
    const l = [w / 2 - at[0], h / 2 - at[1], w / 2, h / 2, 0, 0, 0, 0, 0, 0, 1, 0];
    l.push(0, 0, 60, 60, 0, 0, 0, 0, 0, 1, all(0, 0.12), 0);
    l.push(115, -174, 181, 183, 0, 0, 0, 0, 0, 2, clamp(m * 9 - 0.2, 0, 1), m);
    for (const [i, [cut, x, y, wide, turn]] of PIECES.entries()) {
      if (i === 11) cardsOn();
      const front = i > 10;
      const [cx, cy, cw, ch] = CUTS[cut];
      // the farthest first, the rest hardly behind: one stream
      const p = all((y + 310) / 12000, 0.52);
      const size = 0.04 + 0.96 * p;
      // up out of the button, then to its side
      const by = 2 * p * (1 - p);
      const sway = 1 + (i % 3) * 0.6;
      const half = (wide / 2) * size;
      l.push(x * (by * 0.1 + p * p) + p * sway * Math.sin(time * 0.31 + i * 2.1));
      l.push(y * (by * 0.6 + p * p) + p * sway * 0.7 * Math.sin(time * 0.23 + i * 1.3), half, Math.abs((half * ch) / cw), cx, cy, cw, ch);
      l.push(turn - (1 - p) * (i % 3 && !front ? 0.7 : 0.2), front ? (y > -60 ? 5 : 4) : 3, p, i * 1.7);
    }
    function cardsOn() {
      for (const [i, [, , x, y, cw, ch, sx, sy]] of CARDS.entries()) {
        const p = all(0.25 + 0.025 * i, 0.2);
        const k = (0.86 + 0.14 * p) * (1 - 0.05 * press[i]);
        l.push(x, y + 18 * (1 - p), (cw / 2 + 13) * k, (ch / 2 + 13) * k);
        l.push(sx / 280, sy / 325, (cw + 26) / 280, (ch + 26) / 325, 0, 6, p, press[i]);
      }
    }
    return { l, g };
  }

  function draw() {
    const now = performance.now();
    const dt = Math.min(0.05, (now - then) / 1000);
    then = now;
    s = open ? Math.min(OPENS, s + dt) : s - 2 * dt;
    if (s <= 0 || !has) return gone();
    for (const i of press.keys()) press[i] = i === held ? Math.min(1, press[i] + dt * 12) : Math.max(0, press[i] - dt * 6);
    const calm = still() || 'still' in document.documentElement.dataset ? 0 : goes(now - touched, false);
    time += dt * (fades ? 0 : s < OPENS ? 1 : calm);
    const { width, height } = gl.canvas;
    if (!page) {
      fades ||= wrap.classList.contains('plain');
      wrap.classList.remove('plain');
      page = texture(gl, gl.NEAREST);
      gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGB, 0, 0, width, height, 0);
    }
    const { l, g } = list();
    const { p, u } = has.prog;
    gl.useProgram(p);
    bindTextures(gl, has.prog, [
      ['uCloud', has.cloud],
      ['uCards', has.cards],
      ['uPage', page],
    ]);
    const { w, h } = space.size;
    gl.uniform4f(u('uAt'), w, h, at[0], at[1]);
    gl.uniform4f(u('uGo'), g, fades ? s / OPENS : 1, 1 + 0.07 * Math.sin(time * 2.1) * Math.sin(time * 0.9), time);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(has.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, has.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(l), gl.DYNAMIC_DRAW);
    gl.blendFunc(gl.DST_COLOR, gl.SRC_COLOR); // the page darker, or up to twice as light
    lay(0);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    lay(1);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, l.length / 12 - 1);
    gl.bindVertexArray(null);
    clearTimeout(nap);
    if (!busy() && calm) nap = setTimeout(() => space.changed(), REST.lively);
  }

  function close() {
    if (!open) return;
    open = false;
    wrap.remove();
    then = performance.now();
    space.changed();
  }
  /** Nothing of it is drawn any more. */
  function gone() {
    s = 0;
    off?.();
    off = null;
    gl.deleteTexture(page);
    page = null;
    clearTimeout(nap);
  }

  return {
    get open() {
      return open;
    },
    /** Whether the picture that is up has it. */
    get drawn() {
      return page !== null;
    },
    load,
    close,
    /** Opens it out of the plus. @param {number} x @param {number} y the button's middle on the screen */
    show(x, y) {
      open = true;
      fades = still();
      held = -1;
      deaf();
      // (the cards keep 14 px from the screen's edges)
      at = [Math.max(2, Math.min(x, space.size.w - 253)), Math.max(340, y)];
      field.style.transform = `translate(${at[0]}px,${at[1]}px)`;
      wrap.className = 'worlds-cloud';
      document.body.append(wrap);
      buttons[0].focus({ preventScroll: true });
      const bare = () => open && !page && wrap.classList.add('plain');
      if (!has || gl.isContextLost()) bare();
      else setTimeout(bare, 200); // (should the place itself not be drawn yet)
      load().then(() => {
        if (!open || !has) return;
        then = performance.now();
        off ??= space.extra.add({ draw, busy });
        touch();
      });
    },
    /** Lets go of all it holds. */
    free() {
      open = false;
      wrap.remove();
      gone();
      if (coming)
        before = coming.then(() => {
          if (!has) return;
          for (const pic of [has.cloud, has.cards]) gl.deleteTexture(pic);
          gl.deleteBuffer(has.buffer);
          gl.deleteVertexArray(has.vao);
          gl.deleteProgram(has.prog.p);
          has = null;
        });
      coming = null;
    },
  };
}
