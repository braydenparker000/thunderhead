// WHAT THE PAGE HOLDS BACK, all in one place: to turn it back, change a number here. Before the evening of 30 December 2026: dots [540, 594, 648, 720] with first 720, flames 24, later 12, power 'low-power'
export const HELD = {
  dots: [540, 630, 720, 810, 900, 990, 1080], // while walking: dots across the picture's narrow side, from the least to the most; never more than the screen has. It steps down by itself when pictures come late, and up again
  first: 900,       // where a phone begins that has not been here before
  late: 1.4,        // a picture is late when it stands this many times as long as it should
  much: .5,         // so large a part of the last 20 pictures late: one step down, at once
  some: .15,        // of the last 90 so many late: one step down as well
  wait: 1200,       // or nothing but late ones for so many thousandths of a second
  good: .04,        // a walk with fewer late than this may be one step sharper the next time
  full: 900,        // the full drawing is held only where it runs at so many dots at least (or at all the screen has); below that the lighter one shows more with more dots
  far: 40,          // or so many pictures in a row standing 3.5 times as long as they should, whatever is being fetched: the lighter one at once
  flames: 60,       // at rest, pictures of the flames a second
  later: 24,        // and after 20 s without a touch
  shapes: 2340,     // the forms of the shapes are chosen as for a picture so high at most: 1560 would hold them to 351 thousand triangles by the doors in place of 387, and no eye sees the difference
  most: 140e6,      // with more than so much on the card (pictures and shapes) never all the phone's dots, but one step fewer
  again: 132e6,     // and all of them again below this, while one stands
  power: 'high-performance', // what the browser is asked for
};
// The stepping by itself, without the page, so that it can be tried (make/pace.cjs). It goes down in the middle of a walk, for smoothness goes first; it goes up only while one stands, where the finished picture covers the change
export function pacer(most, first, H = HELD) {
  const steps = H.dots.filter((d) => d < most).concat(most), last = steps.length - 1, find = (d) => Math.max(0, steps.findLastIndex((s) => s <= d + 1)); let at = find(first), top = last, gaps = [], seen = 0, late = 0, held = 0, wait = 1, climbed = false, lost = 0;
  return {
    get dots() { return steps[at]; }, get steps() { return steps; }, get full() { return Math.min(H.full, steps[last]); },
    picture(gap, beat) { // a picture of a walk: how long the one before stood, how long it should; true when the size has changed
      const l = gap > beat * H.late ? 1 : 0; gaps.push(l); if (gaps.length > 90) gaps.shift(); seen++; late += l; lost = l ? lost + gap : 0; const n = gaps.length, part = (k) => gaps.slice(-k).reduce((a, b) => a + b, 0) / k;
      if (at > 0 && ((n >= 20 && part(20) >= H.much) || (n >= 90 && part(90) >= H.some) || (n >= 4 && lost > H.wait))) { at = Math.max(0, at - (!climbed && (lost > H.wait || (n >= 20 && part(20) >= .9)) ? 2 : 1)); top = at; climbed = false; lost = 0; gaps = []; seen = late = 0; held = 0; return true; } return false; },
    start(d) { at = find(d); top = last; gaps = []; seen = late = 0; held = 0; wait = 1; climbed = false; lost = 0; }, // another way of drawing: everything may be tried again
    rest() { // one stands: true when the next walk is to be sharper
      const good = seen >= 60 && late / seen <= H.good; const enough = seen >= 60; seen = late = 0; gaps = []; if (!good) { if (enough) held = 0; return false; } if (climbed) { climbed = false; wait = 1; } if (at < top) { at++; return true; } if (top < last && ++held >= wait) { held = 0; wait = Math.min(32, wait * 2); /* what failed once is tried again, but ever more rarely */ top++; at++; climbed = true; return true; } return false; },
  };
}
// A phone found too weak for the full drawing, kept as "how often:when": it has the lighter one for a day, then for four, nine … thirty at most, and after each the full one is tried once more. (Before 1 January 2027 only a 1 was kept, for ever, and found while the files were still coming: that counts for nothing.)
const found = (kept) => { const [n, t] = (kept || '').split(':').map(Number); return n > 0 && t > 0 ? [n, t] : [0, 0]; };
export const weakNow = (kept, now) => { const [n, t] = found(kept); return n > 0 && now - t < Math.min(30, n * n) * 864e5; };
export const weakAgain = (kept, now) => `${found(kept)[0] + 1}:${now}`;
