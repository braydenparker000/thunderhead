// @ts-check
// Attachments on the page: photographs tipped in as plates (on the colour layer when there is one), files as docket
// slips, voice memos as a bar of ink strokes with a transcript under it. The reply's first part (above its text); the
// owner's line (kinds/ask.js) and the foot's pending tray (writing.js) use the same pieces.
import { fontOf, HANDS, NOTE } from '../../hands.js';
import { css, INKS, seeded } from '../../inks.js';
import { clipText, drawPara, inkReach, setPara } from '../../text.js';

/** @typedef {import('../../types.js').BookAttachment} BookAttachment */
/** @typedef {import('../../types.js').ChatEnv} ChatEnv */
/** @typedef {import('../../types.js').LocalHit} LocalHit */
/** @typedef {import('../../types.js').Painted} Painted */
/** @typedef {import('../../text.js').Para} Para */
/**
 * Where an attachment group's boxes stand (x in page pu, y from the group's top) and its height.
 * @typedef {{ boxes: { kind: 'photo' | 'file' | 'memo', att: BookAttachment, x: number, y: number, w: number,
 *   h: number, transcript?: Para }[], height: number }} AttachLayout
 */

/** Fields the media add to an attachment. @typedef {{}} AttachmentFields */
/** Fields the media add to a reply item. @typedef {{}} ReplyMediaFields */
/** Hit kinds the media add (a memo's seek...). @typedef {never} MediaHit */

/** @param {number} n bytes */
export function fmtSize(n) {
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}
/** @param {number} s seconds */
export function fmtDur(s) {
  const t = Math.max(0, Math.floor(s || 0));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

/** Measures the vertical height an attachment group needs (photos grid, file slips, voice memos).
 * @param {CanvasRenderingContext2D} ctx @param {BookAttachment[]} list @param {number} x0 @param {number} x1
 * @returns {AttachLayout} */
export function layoutAttachments(ctx, list, x0, x1) {
  const photos = list.filter((a) => a.type.startsWith('image/'));
  const rest = list.filter((a) => !a.type.startsWith('image/'));
  const colW = x1 - x0;
  /** @type {AttachLayout['boxes']} */
  const boxes = [];
  let y = 0;
  if (photos.length === 1) {
    const w = Math.min(540, colW - 12);
    const h = 320;
    boxes.push({ kind: 'photo', att: photos[0], x: x0, y, w, h });
    y += h + 20;
  } else if (photos.length > 1) {
    const gap = 16;
    const w = Math.min(410, (colW - gap) / 2);
    const h = 240;
    photos.forEach((p, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      boxes.push({ kind: 'photo', att: p, x: x0 + col * (w + gap), y: y + row * (h + gap), w, h });
    });
    const rows = Math.ceil(photos.length / 2);
    y += rows * h + (rows - 1) * gap + 20;
  }
  for (const a of rest) {
    if (a.type.startsWith('audio/')) {
      const w = Math.min(640, colW - 10);
      const h = 76;
      const transcript = a.text?.trim()
        ? setPara(ctx, [{ text: a.text.trim(), hand: HANDS.italic }], x0 + 18, x0 + w - 12, { lead: 38 })
        : undefined;
      boxes.push({ kind: 'memo', att: a, x: x0, y, w, h, transcript });
      y += h + (transcript ? transcript.height + 6 : 0) + 16;
    } else {
      const w = Math.min(620, colW - 10);
      const h = 84;
      boxes.push({ kind: 'file', att: a, x: x0, y, w, h });
      y += h + 16;
    }
  }
  return { boxes, height: y };
}

/** Draws a tipped-in photographic plate (cream mat, subtle shadow, hairline sepia frame, antique gold corners).
 * @param {CanvasRenderingContext2D} ctx @param {BookAttachment} att @param {number} x @param {number} y
 * @param {number} w @param {number} h @param {number} alpha @param {boolean} [mini] */
export function drawPhotoPlate(ctx, att, x, y, w, h, alpha, mini = false) {
  if (alpha <= 0.01) return;
  const mat = mini ? 5 : 10;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.shadowColor = 'rgba(34, 22, 10, 0.34)';
  ctx.shadowBlur = mini ? 8 : 16;
  ctx.shadowOffsetY = mini ? 3 : 5;
  ctx.fillStyle = '#f3ead6';
  ctx.fillRect(x, y, w, h);
  ctx.shadowColor = 'transparent';

  const ix = x + mat;
  const iy = y + mat;
  const iw = w - mat * 2;
  const ih = h - mat * 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(ix, iy, iw, ih);
  ctx.clip();
  if (att.img) {
    const any = /** @type {any} */ (att.img);
    const sw = any.naturalWidth || any.width || iw;
    const sh = any.naturalHeight || any.height || ih;
    const scale = Math.max(iw / sw, ih / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    ctx.drawImage(att.img, ix + (iw - dw) / 2, iy + (ih - dh) / 2, dw, dh);
    ctx.fillStyle = 'rgba(255, 226, 178, 0.06)';
    ctx.fillRect(ix, iy, iw, ih);
  } else {
    ctx.fillStyle = '#ddd0b6';
    ctx.fillRect(ix, iy, iw, ih);
    ctx.strokeStyle = 'rgba(110, 86, 56, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(ix + iw / 2, iy + ih / 2, Math.min(iw, ih) * 0.16, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (att.progress !== undefined && att.progress < 1) {
    ctx.fillStyle = 'rgba(24, 18, 12, 0.42)';
    ctx.fillRect(ix, iy, iw, ih);
    const cx = ix + iw / 2;
    const cy = iy + ih / 2;
    const r = Math.min(iw, ih) * 0.18;
    ctx.strokeStyle = 'rgba(244, 224, 184, 0.35)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#e8c47a';
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.05, att.progress));
    ctx.stroke();
  }
  ctx.restore();

  ctx.strokeStyle = 'rgba(84, 62, 38, 0.72)';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(ix + 0.5, iy + 0.5, iw - 1, ih - 1);
  ctx.strokeStyle = 'rgba(130, 100, 62, 0.48)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

  if (!mini) {
    const c = 16;
    ctx.fillStyle = 'rgba(196, 156, 78, 0.85)';
    for (const [px, py, sx, sy] of [
      [x, y, 1, 1],
      [x + w, y, -1, 1],
      [x, y + h, 1, -1],
      [x + w, y + h, -1, -1],
    ]) {
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + sx * c, py);
      ctx.lineTo(px, py + sy * c);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Draws a tucked parchment docket slip for a file attachment directly in ink.
 * @param {CanvasRenderingContext2D} ctx @param {BookAttachment} att @param {number} x @param {number} y
 * @param {number} w @param {number} h @param {number} alpha */
export function drawFileSlip(ctx, att, x, y, w, h, alpha) {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  const fold = 16;
  ctx.strokeStyle = css(INKS.sepia.dense, 0.78);
  ctx.fillStyle = css(INKS.sepia.thin, 0.06);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w - fold, y);
  ctx.lineTo(x + w, y + fold);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + w - fold, y);
  ctx.lineTo(x + w - fold, y + fold);
  ctx.lineTo(x + w, y + fold);
  ctx.stroke();

  ctx.strokeStyle = css(INKS.red.dense, 0.85);
  ctx.lineWidth = 1.8;
  ctx.strokeRect(x + 18, y + 22, 28, 38);
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(x + 24, y + 34 + i * 8);
    ctx.lineTo(x + 40, y + 34 + i * 8);
    ctx.stroke();
  }

  ctx.font = fontOf({ ...HANDS.body, size: 29 });
  ctx.fillStyle = css(INKS.iron.dense, 0.94);
  const name = clipText(ctx, att.name || 'document', w - 168);
  ctx.fillText(name, x + 62, y + 38);
  ctx.font = fontOf(HANDS.mono);
  ctx.fillStyle = css(INKS.sepia.dense, 0.78);
  ctx.fillText(fmtSize(att.bytes || 0), x + 62, y + 68);
  ctx.font = fontOf({ ...NOTE, size: 26 });
  ctx.fillStyle = css(INKS.red.dense, 0.86);
  ctx.textAlign = 'right';
  ctx.fillText('save', x + w - 22, y + 52);
  ctx.restore();
}

/** Draws an inline hand-inked voice memo bar (play/pause crimson seal + 26 ink waveform strokes + duration).
 * @param {CanvasRenderingContext2D} ctx @param {BookAttachment} att @param {number} x @param {number} y
 * @param {number} w @param {number} h @param {number} alpha */
export function drawVoiceMemo(ctx, att, x, y, w, h, alpha) {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = css(INKS.sepia.dense, 0.65);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.stroke();

  const cx = x + 40;
  const cy = y + h / 2;
  ctx.fillStyle = css(INKS.red.dense, 0.9);
  ctx.beginPath();
  ctx.arc(cx, cy, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f8f0df';
  ctx.beginPath();
  if (att.playing) {
    ctx.rect(cx - 7, cy - 8, 5, 16);
    ctx.rect(cx + 2, cy - 8, 5, 16);
  } else {
    ctx.moveTo(cx - 5, cy - 9);
    ctx.lineTo(cx + 10, cy);
    ctx.lineTo(cx - 5, cy + 9);
    ctx.closePath();
  }
  ctx.fill();

  const bars = 26;
  const wx0 = x + 80;
  const wx1 = x + w - 98;
  const step = (wx1 - wx0) / bars;
  const peaks = att.peaks?.length ? att.peaks : null;
  const frac = att.playFrac ?? 0;
  const rand = seeded(att.id || 'memo');
  for (let i = 0; i < bars; i++) {
    const amp = peaks ? peaks[Math.min(peaks.length - 1, Math.floor((i / bars) * peaks.length))] : 0.25 + 0.65 * rand();
    const bh = Math.max(8, Math.round(amp * 42));
    const played = i / bars < frac;
    ctx.strokeStyle = played ? css(INKS.red.dense, 0.92) : css(INKS.iron.dense, 0.72);
    ctx.lineWidth = 3.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(wx0 + i * step + step * 0.5, cy - bh / 2);
    ctx.lineTo(wx0 + i * step + step * 0.5, cy + bh / 2);
    ctx.stroke();
  }

  ctx.font = fontOf({ ...HANDS.body, size: 27 });
  ctx.fillStyle = css(INKS.sepia.dense, 0.88);
  ctx.textAlign = 'right';
  const showSec = att.playing && att.seconds ? att.seconds * frac : (att.seconds ?? 0);
  ctx.fillText(fmtDur(showSec), x + w - 18, cy + 9);
  ctx.restore();
}

/** The taps on an attachment group whose top is at item-local `attY`: each box, while it shows.
 * @param {AttachLayout} att @param {number} attY @returns {LocalHit[]} */
export function attachmentHits(att, attY) {
  /** @type {LocalHit[]} */
  const hits = [];
  for (const box of att.boxes) {
    const y0 = attY + box.y;
    const y1 = y0 + box.h;
    const x1 = box.x + box.w;
    /** @type {[number, number]} */
    const span = [y0, y1];
    const fadeAt = y0 + box.h / 2;
    if (box.kind === 'photo') {
      hits.push({ kind: 'photo', id: box.att.id, att: box.att, x0: box.x, y0, x1, y1, span, fadeAt, floor: 0.01 });
    } else if (box.kind === 'file') {
      hits.push({ kind: 'file', id: box.att.id, name: box.att.name, x0: box.x, y0, x1, y1, span, fadeAt, floor: 0.01 });
    } else {
      hits.push({ kind: 'memo', id: box.att.id, att: box.att, x0: box.x, y0, x1, y1, span, fadeAt, floor: 0.01 });
    }
  }
  return hits;
}

/** How high and how low an attachment group's ink reaches (item-local; photo shadows and transcripts included).
 * @param {AttachLayout} att @param {number} attY */
export function attachmentInk(att, attY) {
  let top = 0;
  let bottom = 0;
  for (const box of att.boxes) {
    const y = attY + box.y;
    const shade = box.kind === 'photo' ? 22 : 6;
    top = Math.min(top, y - shade);
    bottom = Math.max(bottom, y + box.h + shade);
    if (box.transcript) {
      const ink = inkReach(box.transcript);
      top = Math.min(top, y + box.h + 34 - ink.above);
      bottom = Math.max(bottom, y + box.h + 34 + ink.below);
    }
  }
  return { top, bottom };
}

/** Draws an attachment group whose top is at page y `y0 + attY`, each box faded by the page and left out when it is
 * outside the page's band. @param {CanvasRenderingContext2D} ctx @param {AttachLayout} att @param {number} attY
 * @param {ChatEnv} env @param {number} y0 @returns {Painted} */
export function paintAttachments(ctx, att, attY, env, y0) {
  const { clip, fade } = env;
  let busy = false;
  let photos = false;
  const baseAy = y0 + attY;
  for (const box of att.boxes) {
    const by = baseAy + box.y;
    const midY = by + box.h / 2;
    if (by > clip[1] || by + box.h < clip[0]) continue;
    const a = fade(midY);
    if (a <= 0.01) continue;
    if (box.kind === 'photo') {
      photos = true;
      drawPhotoPlate(env.photoCtx ?? ctx, box.att, box.x, by, box.w, box.h, a);
    } else if (box.kind === 'file') {
      drawFileSlip(ctx, box.att, box.x, by, box.w, box.h, a);
    } else if (box.kind === 'memo') {
      drawVoiceMemo(ctx, box.att, box.x, by, box.w, box.h, a);
      if (box.att.playing) busy = true;
      if (box.transcript) drawPara(ctx, box.transcript, by + box.h + 34, { fade, clip });
    }
  }
  return { busy, photos };
}

/**
 * The reply's attachments, above its text: the group's top 30 pu above where the reply starts.
 * @type {import('../../types.js').Part<import('../../types.js').PartLayout & { att: AttachLayout, attY: number }>}
 */
export const attachments = {
  layout(ctx, item, env, flow) {
    if (!item.attachments?.length) return null;
    const att = layoutAttachments(ctx, item.attachments, env.x0, env.x1);
    const attY = flow.y - 30;
    flow.y += att.height;
    const ink = attachmentInk(att, attY);
    return { att, attY, hits: attachmentHits(att, attY), top: ink.top, bottom: ink.bottom };
  },
  paint(ctx, _item, part, env, y0) {
    return paintAttachments(ctx, part.att, part.attY, env, y0);
  },
};
