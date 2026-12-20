// @ts-check
// The reply's blocks (the chat's meta.blocks: prose, quotes, callouts, stats, charts, perspectives, lists), up to
// four, each a card under the text once the pen is done; charts and perspectives open on a tap.
import { fontOf, HANDS } from '../../hands.js';
import { css, INKS } from '../../inks.js';
import { drawPill } from '../../ornament.js';
import { clipText, drawPara, setPara } from '../../text.js';

/** @typedef {import('../../text.js').Para} Para */
/** @typedef {import('../../types.js').LocalHit} LocalHit */
/**
 * A block as laid out: its kind, the raw block, its title, paragraphs (tops from the block's top), stats, and height.
 * @typedef {{ kind: string, raw: any, title?: string, paras: { para: Para, dy: number }[],
 *   stats?: { v: string, l: string, d?: string }[], interactive?: boolean, h: number }} BlockBox
 */
/** @typedef {import('../../types.js').PartLayout & { blocks: { box: BlockBox, dy: number }[] }} BlocksLayout */

/** Fields the blocks add to a reply item. @typedef {{}} ReplyBlockFields */
/** Hit kinds the blocks add (a chart's point...). @typedef {never} BlockHit */

/** Measures one structured `meta.blocks` item cleanly in manuscript proportions.
 * @param {CanvasRenderingContext2D} ctx @param {any} b @param {number} x0 @param {number} x1 @returns {BlockBox} */
export function layoutBlock(ctx, b, x0, x1) {
  const type = typeof b?.type === 'string' ? b.type : '';
  const bodyHand = { ...HANDS.body, size: 30 };
  const smallLead = 38;
  const title = typeof b?.title === 'string' ? b.title.trim() : '';
  /** @type {BlockBox} */
  const out = { kind: type, raw: b, paras: [], h: 0 };
  if (type === 'prose') {
    const p = setPara(ctx, [{ text: String(b.text || ''), hand: bodyHand }], x0, x1, { lead: smallLead });
    out.paras.push({ para: p, dy: 30 });
    out.h = p.height + 12;
  } else if (type === 'quote') {
    const p = setPara(ctx, [{ text: `“${String(b.text || '')}”`, hand: HANDS.italic }], x0 + 24, x1 - 8, {
      lead: smallLead,
    });
    out.paras.push({ para: p, dy: 30 });
    const who = [b.speaker, b.role].filter((x) => typeof x === 'string' && x.trim()).join(', ');
    let h = p.height + 10;
    if (who) {
      const wp = setPara(ctx, [{ text: `— ${who}`, hand: { ...HANDS.italic, size: 27 } }], x0 + 24, x1 - 8, {
        align: 'right',
        lead: 32,
      });
      out.paras.push({ para: wp, dy: h + 22 });
      h += wp.height + 8;
    }
    out.h = h + 10;
  } else if (type === 'callout') {
    const kindLabels = /** @type {Record<string, string>} */ ({
      unknown: 'Not known yet',
      context: 'Context',
      correction: 'Correction',
      watch: 'Worth watching',
    });
    out.title = title || kindLabels[String(b.kind || '')] || 'Note';
    const p = setPara(ctx, [{ text: String(b.text || ''), hand: bodyHand }], x0 + 24, x1 - 12, { lead: smallLead });
    out.paras.push({ para: p, dy: 64 });
    out.h = 54 + p.height + 14;
  } else if (type === 'stats' && Array.isArray(b.items)) {
    out.title = title || (typeof b.text === 'string' ? b.text : '');
    const items = b.items.slice(0, 6).map((/** @type {any} */ x) => {
      const arrow = x.direction === 'up' ? '▲ ' : x.direction === 'down' ? '▼ ' : '';
      return { v: String(x.value ?? ''), l: String(x.label ?? ''), d: x.change ? `${arrow}${x.change}` : '' };
    });
    out.stats = items;
    const rows = Math.ceil(items.length / 2);
    out.h = (out.title ? 44 : 10) + rows * 76 + 12;
  } else if (type === 'chart' || type === 'perspectives') {
    out.title = title || (typeof b.text === 'string' && b.text.trim()) || (type === 'chart' ? 'Chart' : 'Perspectives');
    out.interactive = true;
    const sub =
      type === 'chart'
        ? Array.isArray(b.labels)
          ? `${b.labels[0] ?? ''} → ${b.labels[b.labels.length - 1] ?? ''}${b.unit ? ` (${b.unit})` : ''}`
          : 'Tap to inspect chart'
        : Array.isArray(b.tabs)
          ? b.tabs
              .slice(0, 4)
              .map((/** @type {any} */ t) => String(t.label ?? ''))
              .filter(Boolean)
              .join(' · ')
          : 'Tap to view perspectives';
    const p = setPara(ctx, [{ text: sub, hand: { ...HANDS.italic, size: 28 } }], x0 + 20, x1 - 150, { lead: 34 });
    out.paras.push({ para: p, dy: 66 });
    out.h = Math.max(92, 56 + p.height + 14);
  } else {
    out.title = title || (typeof b.text === 'string' ? b.text : '');
    let dy = out.title ? 58 : 30;
    const entries =
      type === 'explanation' && Array.isArray(b.steps)
        ? b.steps.slice(0, 6).map((/** @type {any} */ s, /** @type {number} */ i) => `${i + 1}. ${String(s)}`)
        : Array.isArray(b.items)
          ? b.items.slice(0, 6).map((/** @type {any} */ x) => {
              const head = [x.date || x.at, x.label].filter(Boolean).join(' · ');
              const body = [x.place, x.text].filter(Boolean).join(' — ');
              return [head, body].filter(Boolean).join(': ');
            })
          : [];
    for (const row of entries) {
      if (!row) continue;
      const p = setPara(ctx, [{ text: row, hand: bodyHand }], x0 + 18, x1 - 8, { lead: smallLead });
      out.paras.push({ para: p, dy });
      dy += p.height + 6;
    }
    out.h = Math.max(54, dy + 8);
  }
  return out;
}

/** Draws a laid-out `meta.blocks` card on the page.
 * @param {CanvasRenderingContext2D} ctx @param {BlockBox} lb @param {number} x0 @param {number} x1 @param {number} y
 * @param {(yy: number) => number} fade @param {[number, number]} clip */
export function drawBlock(ctx, lb, x0, x1, y, fade, clip) {
  const a = fade(y + lb.h / 2);
  if (a <= 0.01) return;
  const w = x1 - x0;
  ctx.save();
  ctx.globalAlpha = a;
  if (lb.kind === 'callout' || lb.kind === 'quote') {
    ctx.fillStyle = css(lb.kind === 'callout' ? INKS.red.dense : INKS.sepia.dense, 0.72);
    ctx.fillRect(x0 + 4, y + 4, 4, lb.h - 10);
    if (lb.kind === 'callout') {
      ctx.fillStyle = css(INKS.sepia.thin, 0.07);
      ctx.fillRect(x0 + 8, y + 2, w - 8, lb.h - 6);
    }
  } else if (lb.kind !== 'prose') {
    ctx.fillStyle = css(INKS.sepia.thin, 0.07);
    ctx.strokeStyle = css(INKS.sepia.dense, 0.45);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.roundRect(x0, y, w, lb.h, 8);
    ctx.fill();
    ctx.stroke();
  }
  if (lb.title) {
    ctx.font = fontOf({ ...HANDS.rubric, size: 26 });
    ctx.fillStyle = css(INKS.red.dense, 0.92);
    ctx.fillText(clipText(ctx, lb.title, w - (lb.interactive ? 160 : 36)), x0 + 20, y + 32);
  }
  if (lb.stats?.length) {
    const colW = (w - 36) / 2;
    const sy0 = y + (lb.title ? 48 : 14);
    lb.stats.forEach((st, i) => {
      const sx = x0 + 18 + (i % 2) * colW;
      const sy = sy0 + Math.floor(i / 2) * 76;
      ctx.font = fontOf({ ...HANDS.body, size: 32 });
      ctx.fillStyle = css(INKS.iron.dense, 0.95);
      ctx.fillText(clipText(ctx, st.v, colW - 14), sx, sy + 28);
      ctx.font = fontOf({ ...HANDS.italic, size: 23 });
      ctx.fillStyle = css(INKS.sepia.dense, 0.84);
      ctx.fillText(clipText(ctx, st.d ? `${st.l} · ${st.d}` : st.l, colW - 14), sx, sy + 56);
    });
  }
  ctx.restore();
  for (const p of lb.paras) drawPara(ctx, p.para, y + p.dy, { fade, clip });
  if (lb.interactive) {
    const bx = x1 - 134;
    const by = y + Math.max(12, lb.h / 2 - 20);
    drawPill(ctx, bx, by, 120, 40, 'inspect ›', { ink: 'red', fill: 0.12, alpha: a });
  }
}

/** @type {import('../../types.js').Part<BlocksLayout>} */
export const blocks = {
  below: true,
  layout(ctx, item, env, flow) {
    if (!item.blocks?.length) return null;
    /** @type {BlocksLayout['blocks']} */
    const list = [];
    /** @type {LocalHit[]} */
    const hits = [];
    const top = flow.y;
    for (const b of item.blocks.slice(0, 4)) {
      const box = layoutBlock(ctx, b, env.x0, env.x1);
      const dy = flow.y;
      list.push({ box, dy });
      if (box.interactive) {
        hits.push({
          kind: 'block-open',
          block: box.raw,
          x0: env.x0,
          y0: dy,
          x1: env.x1,
          y1: dy + box.h,
          meets: [dy, dy + box.h],
          fadeAt: dy + box.h / 2,
          floor: 0.01,
        });
      }
      flow.y += box.h + 14;
    }
    return { blocks: list, hits, top: top - 4, bottom: flow.y };
  },
  paint(ctx, _item, part, env, y0) {
    const { clip, fade } = env;
    for (const b of part.blocks) {
      const by = y0 + b.dy;
      if (by <= clip[1] && by + b.box.h >= clip[0]) {
        drawBlock(ctx, b.box, env.x0, env.x1, by, fade, clip);
      }
    }
    return undefined;
  },
};
