//! The proxy's cells: where they start, and each one averaged per colour.
//!
//! An X-Trans 6 x 6 pattern is four 3 x 3 cells of 5 green, 2 red and 2 blue sites, but only one alignment of the
//! 3 x 3 grid puts each cell's greens at its four corners and centre, its reds on one line through the centre and
//! its blues on the other, so that all three colours' centroids sit on the cell's centre. At any other alignment
//! the counts are the same but red's and blue's centroids sit up to about 0.7 sensel from green's, on a different
//! side in neighbouring cells: false colour along every edge of the binned picture. `origin` searches the
//! pattern for that alignment; a pattern that has none (Bayer) keeps cells on even sensels.
use rayon::prelude::*;

/// The colour (0 R, 1 G, 2 B) of the site at `x`, `y`, the pattern `cw` x `ch` laid from the data's first sensel.
fn at(colour: &[usize], cw: usize, ch: usize, x: usize, y: usize) -> usize { colour[(y % ch) * cw + x % cw] }

/// Whether every `n` x `n` cell whose first sensel is `x`, `y` plus whole cells has its three colours centred on
/// the cell's centre (and, for 3 x 3, green at the corners and the centre).
pub fn centred(colour: &[usize], cw: usize, ch: usize, x: usize, y: usize, n: usize) -> bool {
  if cw == 0 || ch == 0 || colour.len() < cw * ch { return false; }
  let mid = (n - 1) as isize;
  // the cells starting at x + i n for i in 0..cw cover every place in the pattern a cell can start
  (0..ch).all(|j| (0..cw).all(|i| {
    let (cx, cy) = (x + i * n, y + j * n);
    let (mut sx, mut sy, mut count) = ([0isize; 3], [0isize; 3], [0usize; 3]);
    for dy in 0..n {
      for dx in 0..n {
        let k = at(colour, cw, ch, cx + dx, cy + dy).min(2);
        sx[k] += 2 * dx as isize - mid;
        sy[k] += 2 * dy as isize - mid;
        count[k] += 1;
      }
    }
    let corners = n != 3 || [(0, 0), (2, 0), (1, 1), (0, 2), (2, 2)].iter().all(|&(dx, dy)| at(colour, cw, ch, cx + dx, cy + dy) == 1);
    corners && (0..3).all(|k| count[k] > 0 && sx[k] == 0 && sy[k] == 0)
  }))
}

/// How far in from the crop's corner `ax`, `ay` the first cell starts, each way less than `n`: where every cell is
/// centred (`centred`), searched in the pattern; else on a multiple of `n` of the data, as for Bayer.
pub fn origin(colour: &[usize], cw: usize, ch: usize, ax: usize, ay: usize, n: usize) -> (usize, usize) {
  for oy in 0..n {
    for ox in 0..n {
      if centred(colour, cw, ch, ax + ox, ay + oy, n) { return (ox, oy); }
    }
  }
  ((n - ax % n) % n, (n - ay % n) % n)
}

/// The sensor data to bin: `stride` values a row; `pw` x `ph` cells from `x0`, `y0`, all inside `data`.
pub struct Grid<'a> { pub data: &'a [u16], pub stride: usize, pub x0: usize, pub y0: usize, pub pw: usize, pub ph: usize }

/// Each `N` x `N` cell averaged per colour, black-subtracted and scaled (RGBA u16, row by row); alpha's bits 0 to
/// 2 say which colours had a sensel at or above `clip`. The grid must lie inside its data (the caller checks).
/// Sums are whole numbers and each place in the pattern's colours are looked up once, not per sensel; the
/// averages are the same f32 arithmetic as summing in f32 (every sum is exact there).
pub fn bin<const N: usize>(g: &Grid, colour: &[usize], cw: usize, ch: usize, black: f32, scale: f32, clip: f32) -> Vec<u16> {
  // a sensel is clipped when it reads at least `clip`: for a whole number, at least clip rounded up
  let clip = if clip.is_nan() || clip > 65535.0 { u32::MAX } else if clip <= 0.0 { 0 } else { clip.ceil() as u32 };
  // for each place in the pattern a cell can start: each of its sites' colours, and how many of each colour
  let places: Vec<([[u8; N]; N], [f32; 3])> = (0..cw * ch).map(|p| {
    let sites: [[u8; N]; N] = std::array::from_fn(|dy| std::array::from_fn(|dx| at(colour, cw, ch, p % cw + dx, p / cw + dy).min(2) as u8));
    let mut count = [0f32; 3];
    for row in &sites { for &k in row { count[k as usize] += 1.0; } }
    (sites, count)
  }).collect();
  let mut out = vec![0u16; g.pw * g.ph * 4];
  out.par_chunks_mut(g.pw * 4).enumerate().for_each(|(py, line)| {
    let y = g.y0 + py * N;
    let rows: [&[u16]; N] = std::array::from_fn(|dy| { let s = (y + dy) * g.stride + g.x0; &g.data[s..s + g.pw * N] });
    let line_at = (y % ch) * cw;
    let mut xp = g.x0 % cw;
    for (px, o) in line.chunks_exact_mut(4).enumerate() {
      let (sites, count) = &places[line_at + xp];
      let (mut s, mut clipped) = ([0u32; 3], 0u16);
      for dy in 0..N {
        let r = &rows[dy][px * N..px * N + N];
        for dx in 0..N {
          let (k, v) = (sites[dy][dx] as usize, r[dx] as u32);
          s[k] += v;
          if v >= clip { clipped |= 1 << k; }
        }
      }
      for k in 0..3 {
        let v = if count[k] > 0.0 { (s[k] as f32 / count[k] - black) * scale } else { 0.0 };
        o[k] = v.clamp(0.0, 65535.0) as u16;
      }
      o[3] = clipped;
      xp = (xp + N) % cw;
    }
  });
  out
}

#[cfg(test)]
mod tests {
  use super::*;
  /// The X-E5's pattern in rawler (data/cameras/fuji/x-e5.toml), from the data's first sensel.
  const XE5: &str = "GRBGBRBGGRGGRGGBGGGBRGRBRGGBGGBGGRGG";
  /// The pattern rawler decodes from the X-H2 and X-E5 samples' RAFs (raw.pixls.us), from their old proxy origin
  /// (meta's `cfa` before 2026-11-30). (rawler's x-h2.toml string, GGRGGBGGBGGRBRGRGBGGBGGRGGRGGBRBGBRG, is not an
  /// X-Trans layout, one column holding five greens; the decoder takes the file's own.)
  const XH2: &str = "112110110112021201110112112110201021";
  /// vkdt's layout, as frontend/lab/engine/demosaic.js has it (0 R, 1 G, 2 B): its 3 x 3 cells are the centred ones.
  const LAYOUT: &str = "101121212010101121121101010212121101";
  fn colours(p: &str) -> Vec<usize> { p.bytes().map(|b| match b { b'R' | b'0' => 0, b'G' | b'1' => 1, _ => 2 }).collect() }

  /// Each colour's centroid in each cell from `x`, `y`, as offsets from the cell's centre in sensels.
  fn centroids(c: &[usize], x: usize, y: usize) -> Vec<[(f64, f64); 3]> {
    let mut all = Vec::new();
    for j in 0..2 { for i in 0..2 {
      let (mut s, mut n) = ([(0f64, 0f64); 3], [0f64; 3]);
      for dy in 0..3 { for dx in 0..3 { let k = at(c, 6, 6, x + i * 3 + dx, y + j * 3 + dy); s[k].0 += dx as f64 - 1.0; s[k].1 += dy as f64 - 1.0; n[k] += 1.0; } }
      assert_eq!(n, [2.0, 5.0, 2.0], "a cell of X-Trans holds 2 R, 5 G, 2 B");
      all.push(std::array::from_fn(|k| (s[k].0 / n[k], s[k].1 / n[k])));
    } }
    all
  }

  #[test]
  fn the_x_trans_cells_found_have_every_colour_on_their_centre() {
    for p in [XE5, XH2] {
      let c = colours(p);
      for ay in 0..12 { for ax in 0..12 {
        let (ox, oy) = origin(&c, 6, 6, ax, ay, 3);
        assert!(ox < 3 && oy < 3);
        for cell in centroids(&c, ax + ox, ay + oy) { for (k, &(x, y)) in cell.iter().enumerate() { assert!(x.abs() < 1e-9 && y.abs() < 1e-9, "{p} at {ax},{ay}: colour {k} off centre by {x},{y}"); } }
        // the pattern from there is vkdt's, shifted by whole cells, so demosaic.js's phase is 0 or 3 each way
        let sites: String = (0..36).map(|i| char::from(b'0' + at(&c, 6, 6, ax + ox + i % 6, ay + oy + i / 6) as u8)).collect();
        let l = colours(LAYOUT);
        assert!([(0, 0), (3, 0), (0, 3), (3, 3)].iter().any(|&(sx, sy)| (0..36).all(|i| colours(&sites)[i] == at(&l, 6, 6, i % 6 + sx, i / 6 + sy))), "{p}: {sites}");
      } }
    }
  }

  #[test]
  fn the_old_alignment_was_off_centre() {
    // the X-E5's active area starts at row 5: cells were put on multiples of 3 (0, 6), giving GRB / BGG / RGG
    let c = colours(XE5);
    assert!(!centred(&c, 6, 6, 0, 6, 3));
    // red's and blue's centroids sit 0.73 sensel from green's
    let worst = centroids(&c, 0, 6).iter().flat_map(|c| [0, 2].map(|k| (c[k].0 - c[1].0).hypot(c[k].1 - c[1].1))).fold(0.0, f64::max);
    assert!(worst > 0.7, "{worst}");
    assert_eq!(origin(&c, 6, 6, 0, 5, 3), (2, 0));
  }

  #[test]
  fn bayer_keeps_cells_on_even_sensels() {
    let c = colours("RGGB");
    assert_eq!(origin(&c, 2, 2, 3, 5, 2), (1, 1));
    assert_eq!(origin(&c, 2, 2, 0, 0, 2), (0, 0));
  }

  /// The binning as it was (two modulos and a lookup a sensel, summed in f32), to hold the fast one to it.
  fn slow(g: &Grid, c: &[usize], cw: usize, ch: usize, n: usize, black: f32, scale: f32, clip: f32) -> Vec<u16> {
    let mut out = vec![0u16; g.pw * g.ph * 4];
    for py in 0..g.ph { for px in 0..g.pw {
      let (mut s, mut k3, mut clipped) = ([0f32; 3], [0u32; 3], 0u16);
      for dy in 0..n { for dx in 0..n {
        let (x, y) = (g.x0 + px * n + dx, g.y0 + py * n + dy);
        let (k, v) = (c[(y % ch) * cw + x % cw], g.data[y * g.stride + x]);
        s[k] += v as f32; k3[k] += 1;
        if v as f32 >= clip { clipped |= 1 << k; }
      } }
      for k in 0..3 { out[(py * g.pw + px) * 4 + k] = (if k3[k] > 0 { (s[k] / k3[k] as f32 - black) * scale } else { 0.0 }).clamp(0.0, 65535.0) as u16; }
      out[(py * g.pw + px) * 4 + 3] = clipped;
    } }
    out
  }

  #[test]
  fn the_fast_binning_matches_the_old_one() {
    let (w, h) = (61, 47);
    let data: Vec<u16> = (0..w * h).map(|i| ((i * 7919 + i * i * 31) % 16384) as u16).collect();
    let (black, white) = (1022.5f32, 16383f32);
    let (scale, clip) = (65535.0 / (white - black), black + 0.97 * (white - black));
    for (p, cw, n) in [(XE5, 6, 3), ("RGGB", 2, 2)] {
      let c = colours(p);
      for (x0, y0) in [(0, 0), (2, 5), (1, 3)] {
        let (pw, ph) = ((w - x0) / n, (h - y0) / n);
        let g = Grid { data: &data, stride: w, x0, y0, pw, ph };
        let fast = if n == 3 { bin::<3>(&g, &c, cw, cw, black, scale, clip) } else { bin::<2>(&g, &c, cw, cw, black, scale, clip) };
        assert_eq!(fast, slow(&g, &c, cw, cw, n, black, scale, clip), "{p} from {x0},{y0}");
      }
    }
  }
}
