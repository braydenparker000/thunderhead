# The pictures on Photos' mask tiles (docs/design/EDITOR.md "Photos' own drawings"): one black and white landscape, a
# hiker on a hill before a mountain in haze, and for the parts of a person a bust, an eye and a mouth, all made here from
# noise and arithmetic (no photograph is in them); for each kind of mask, its picture with what that kind selects
# printed in red.
#   python3 -I scripts/photos-scenes/render.py frontend/photos/ui/layers/scenes.webp     needs numpy and Pillow
# The sheet is four across, 252 x 168 each (84 x 56 at three to one), in the order of KINDS (ui/layers/scene.js reads
# it by the same order; tests/photos-glyphs.test.mjs holds the two together).
import sys
import numpy as np
from PIL import Image

KINDS = ['subject', 'sky', 'people', 'background', 'object', 'brush', 'linear', 'radial', 'luma', 'color', 'all', 'paste',
         'hair', 'skin', 'face', 'body', 'clothes', 'brows', 'eyes', 'iris', 'sclera', 'lips', 'teeth']
W, H, SS = 252, 168, 4
w, h = W * SS, H * SS
Y, X = np.mgrid[0:h, 0:w].astype(np.float32)
U, V = X / w * 84, Y / h * 56                        # the picture in the 84 x 56 it is drawn in
rng = np.random.default_rng(11)

def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)
def noise(sx, sy, amp=1.0):                          # smooth noise, -1..1, its grain sx by sy units
    gw, gh = int(84 / sx) + 4, int(56 / sy) + 4
    im = Image.fromarray(rng.uniform(-1, 1, (gh, gw)).astype(np.float32))
    im = im.resize((int(gw * sx / 84 * w), int(gh * sy / 56 * h)), Image.BICUBIC)
    return np.asarray(im)[:h, :w] * amp
def fbm(sx, sy, n=5, gain=0.5):
    return sum(noise(sx / 2 ** k, sy / 2 ** k, gain ** k) for k in range(n)) / sum(gain ** k for k in range(n))
def line(pts, rough, seed):                          # a ridge: points joined, roughened finer and finer
    r, x = np.random.default_rng(seed), np.linspace(0, 84, w)
    y = np.interp(x, *zip(*pts)).astype(np.float32)
    for k in range(7):
        n = 9 * 2 ** k
        y += np.interp(x, np.linspace(0, 84, n), r.uniform(-1, 1, n)) * rough / 1.75 ** k
    return y
def blur(a, r):                                      # r in units
    s = r * w / 84; n = int(3 * s) + 1
    k = np.exp(-np.arange(-n, n + 1) ** 2 / (2 * s * s)); k /= k.sum()
    for axis in (0, 1):
        p = np.pad(a, [(n, n) if i == axis else (0, 0) for i in (0, 1)], mode='edge')
        a = sum(c * (p[i:i + h] if axis == 0 else p[:, i:i + w]) for i, c in enumerate(k))
    return a.astype(np.float32)

# ---- the land ----
# the sky: deep above, light in the haze, a front of cloud lit from the left
deep = smooth(-4, 34, V)
cl = fbm(30, 9, 6, 0.55) + 0.34 * smooth(20, 2, np.abs(V - 13 + 0.10 * (U - 30)))
cloud = smooth(-0.02, 0.42, cl)
lit = np.clip((cl - cl[:, np.maximum(np.arange(w) - int(3.9 * SS), 0)]) * 1.9 + 0.55, 0, 1)
sky = 0.16 + 0.50 * deep
sky = sky * (1 - cloud) + cloud * (0.40 + 0.46 * lit + 0.10 * deep)
# the mountain: a face of ribs and gullies, snow where it is flat to the light, haze at its foot
far_y = line([(0, 31), (9, 27), (17, 21), (24, 12.5), (29, 9.5), (34, 14), (41, 20), (47, 18), (53, 22.5), (62, 27), (72, 24), (84, 29)], 1.5, 5)
ribs = 1 - np.abs(fbm(7, 15, 6, 0.58)) * 2.1
slant = ribs + 0.16 * np.abs(fbm(3, 5, 4))
gx = blur(np.gradient(slant, axis=1) * SS * 5.2, 0.12)
face = np.clip(0.40 + gx * 1.35 + 0.10 * ribs, 0.05, 0.98)
below = V - far_y[None, :]
face = face * (1 - 0.35 * smooth(0, 1, 0.5 - below)) + 0
haze = smooth(4, 21, below)
mountain = face * (1 - haze) + 0.72 * haze
# the forest: conifers on two slopes, the nearer darker
def conifer(acc, x0, base, tall, seed):
    r = np.random.default_rng(seed)
    t, a = (V - (base - tall)) / tall, np.zeros((h, w), np.float32)          # t: 0 at its tip, 1 at its foot
    n = 7 + int(tall / 2.4)
    for k in range(n):                                # tiers of boughs, each side its own reach, hanging at their ends
        at, deep = (k / n) ** 1.08, 1.9 / n
        for side in (-1, 1):
            reach = tall * (0.03 + 0.215 * at ** 0.85) * r.uniform(0.74, 1.12)
            q = np.clip((U - x0) * side / reach, 0, 1.01)
            top, foot = at - 0.015 + 0.55 * deep * q, at + deep * (0.62 + 0.38 * q) * r.uniform(0.9, 1.1)
            ragged = 0.16 * deep * np.sin(U * (26 / tall + 2.2) + seed + k * 2.4)
            a = np.maximum(a, smooth(-0.004, 0.006, t - top) * smooth(0.006, -0.004, t - foot + ragged) * ((U - x0) * side > -0.05) * (q < 1))
    a = np.maximum(a, smooth(0.16, 0.0, np.abs(U - x0) - 0.012 * tall * t) * (t > 0) * (t < 1))
    return np.maximum(acc, a)
def wood(pts, rough, seed, lo, hi, every):
    y, r, acc, x = line(pts, rough, seed), np.random.default_rng(seed), np.zeros((h, w), np.float32), -2.0
    acc = smooth(-0.1, 0.1, V - y[None, :] - 0.4)
    while x < 86:
        i = int(np.clip(x / 84 * w, 0, w - 1)); acc = conifer(acc, x, y[i] + 1.2, r.uniform(lo, hi), int(r.integers(1e6))); x += every * r.uniform(0.5, 1.5)
    return acc
wood1 = wood([(0, 33), (20, 35), (40, 37.5), (60, 36), (84, 32)], 0.5, 21, 2.4, 5.0, 1.35)
wood2 = wood([(0, 38), (14, 41), (30, 45), (50, 47), (66, 43), (84, 38)], 0.5, 8, 4.5, 9.5, 2.5)
# the hill in front: grass and stones
near_y = line([(0, 50.5), (20, 49), (44, 47.4), (60, 46.6), (72, 47.6), (84, 49)], 0.35, 3)
near = smooth(-0.08, 0.08, V - near_y[None, :])
grass = 0.13 + 0.11 * fbm(1.2, 2.2, 4) + 0.06 * fbm(7, 3, 3) + 0.10 * smooth(1.6, 0, V - near_y[None, :])

def over(a, b, m): return a * (1 - m) + b * m
far_m = smooth(-0.08, 0.08, below)
land = over(sky, mountain, far_m)
mist = 0.5 + 0.5 * fbm(20, 5, 4)
land = over(land, 0.44 + 0.06 * fbm(2, 2, 3) + 0.24 * smooth(34, 44, V) * mist, wood1)
land = over(land, 0.17 + 0.05 * fbm(1.5, 2, 3) + 0.26 * smooth(40, 52, V) * mist, wood2)
land = over(land, np.clip(grass, 0.03, 1), near)
SKY = (1 - far_m) * (1 - wood1) * (1 - wood2) * (1 - near)

# ---- the hiker, from behind: capsules run together ----
def cap(px, py, ax, ay, bx, by, ra, rb):
    dx, dy = bx - ax, by - ay
    t = np.clip(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy + 1e-9), 0, 1)
    return np.hypot(px - ax - t * dx, py - ay - t * dy) - (ra + (rb - ra) * t)
def join(a, b, k):
    t = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * t - k * t * (1 - t)
def hiker(x0, foot, tall, pack=True, flip=1):        # the cover and the light of one (feet at 0, one unit tall)
    px, py = (U - x0) / tall * flip, (foot - V) / tall
    limb = lambda pts: join(cap(px, py, *pts[0][:2], *pts[1][:2], pts[0][2], pts[1][2]), cap(px, py, *pts[1][:2], *pts[2][:2], pts[1][2], pts[2][2]), 0.012)
    head = np.hypot((px - 0.004) / 0.052, (py - 0.925) / 0.066) * 0.055 - 0.055
    d = join(head, cap(px, py, 0, 0.83, 0, 0.88, 0.036, 0.032), 0.02)
    coat = join(cap(px, py, -0.082, 0.795, 0.082, 0.795, 0.042, 0.042), cap(px, py, 0, 0.56, 0, 0.76, 0.088, 0.098), 0.05)
    coat = join(coat, cap(px, py, -0.03, 0.50, 0.03, 0.50, 0.072, 0.072), 0.04)
    d = join(d, coat, 0.025)
    d = join(d, limb([(-0.108, 0.785, 0.044), (-0.150, 0.645, 0.037), (-0.118, 0.535, 0.026)]), 0.008)     # one arm in, one out to the stick
    d = join(d, limb([(0.108, 0.785, 0.044), (0.168, 0.665, 0.037), (0.212, 0.575, 0.026)]), 0.008)
    d = join(d, limb([(-0.046, 0.47, 0.062), (-0.060, 0.27, 0.046), (-0.052, 0.085, 0.030)]), 0.01)         # a step: one foot up the hill
    d = join(d, limb([(0.046, 0.47, 0.062), (0.082, 0.25, 0.046), (0.088, 0.045, 0.030)]), 0.01)
    d = join(d, cap(px, py, -0.062, 0.062, -0.046, 0.066, 0.030, 0.032), 0.012)
    d = join(d, cap(px, py, 0.080, 0.022, 0.100, 0.018, 0.034, 0.030), 0.012)
    light = 0.26 + 0.42 * smooth(0.10, -0.17, px) - 0.14 * smooth(0.50, 0.42, py)
    if pack:
        box = np.hypot(np.maximum(np.abs(px) - 0.066, 0), np.maximum(np.abs(py - 0.685) - 0.105, 0)) - 0.034
        roll = cap(px, py, -0.095, 0.845, 0.095, 0.845, 0.032, 0.032)
        d = np.minimum(d, np.minimum(box, roll))
        light = np.where(box < 0, 0.20 + 0.26 * smooth(0.08, -0.10, px) + 0.16 * smooth(0.016, 0.004, np.abs(py - 0.735)), light)
        light = np.where(roll < 0, 0.36 + 0.34 * smooth(0.82, 0.87, py), light)
        d = np.minimum(d, cap(px, py, 0.212, 0.60, 0.262, 0.0, 0.0085, 0.007))
    light = light + 0.22 * smooth(0.022, 0.0, -d) * smooth(0.02, -0.08, px)
    e = 0.35 / tall / SS
    return smooth(e, -e, d), np.clip(light, 0, 1)
def put(img, whom):
    m = np.zeros((h, w), np.float32)
    for args in whom:
        c, l = hiker(*args); img = over(img, l, c); m = np.maximum(m, c)
    return img, m

# ---- printing: the black and white, and the red ----
def grade(a):                                        # a little contrast, a plain grey
    a = np.clip(a, 0, 1); a = a * 0.72 + 0.28 * smooth(0, 1, a)
    lo, mid, hi = np.array([12, 12, 12]), np.array([118, 118, 118]), np.array([238, 238, 238])
    a = a[..., None]
    return np.where(a < 0.5, lo + (mid - lo) * a * 2, mid + (hi - mid) * (a * 2 - 1))
def red(a):
    a = np.clip(a, 0, 1)[..., None]
    lo, mid, hi = np.array([74, 14, 4]), np.array([232, 56, 24]), np.array([255, 120, 78])   # (the app's own red, tokens.css --ed-red, as an ink)
    a = 0.16 + 0.84 * a
    return np.where(a < 0.5, lo + (mid - lo) * a * 2, mid + (hi - mid) * (a * 2 - 1))
def stroke(d, wide): return smooth(wide / 2 + 0.16, wide / 2 - 0.16, np.abs(d))
WHITE = np.array([255, 255, 255])

MAN = (58, 50, 33)
one, man = put(land, [MAN])
# ---- nearer: a bust in plaster, an eye, a mouth ----
def bust():                                          # marched: its light, and which part each pixel is
    sw, sh = W * 2, H * 2
    yy, xx = np.mgrid[0:sh, 0:sw].astype(np.float32)
    sx, sy = (xx / sw - 0.5) * 3.0, (0.5 - yy / sh) * 2.0
    ell = lambda p, c, r: (np.sqrt(sum(((p[i] - c[i]) / r[i]) ** 2 for i in range(3))) - 1) * min(r)
    turn, ct, st = 0.42, np.cos(0.42), np.sin(0.42)
    def parts(p):
        x, y, z = p; q = (x * ct - z * st, y, x * st + z * ct)                                  # the head turned a little
        k = lambda a, b, r: join(a, b, r)
        face = k(ell(q, (0, 0.30, 0), (0.35, 0.44, 0.40)), ell(q, (0, 0.06, 0.13), (0.235, 0.27, 0.27)), 0.10)
        face = k(face, ell(q, (0, 0.335, 0.335), (0.21, 0.045, 0.07)), 0.07)                     # the brow
        face = k(face, ell(q, (0, 0.20, 0.405), (0.036, 0.125, 0.065)), 0.045)                   # the nose
        face = k(face, ell(q, (0, 0.11, 0.445), (0.052, 0.036, 0.052)), 0.03)
        for side in (-1, 1):
            face = -k(-face, ell(q, (side * 0.125, 0.262, 0.43), (0.075, 0.046, 0.075)), 0.045)  # the eyes' hollows
            face = k(face, ell(q, (side * 0.120, 0.255, 0.318), (0.066, 0.040, 0.05)), 0.012)
            face = k(face, ell(q, (side * 0.345, 0.22, -0.02), (0.035, 0.085, 0.06)), 0.02)
        face = k(face, ell(q, (0, 0.025, 0.37), (0.088, 0.017, 0.045)), 0.012)                   # the lips
        face = k(face, ell(q, (0, -0.015, 0.365), (0.075, 0.021, 0.045)), 0.012)
        face = k(face, ell(q, (0, -0.145, 0.30), (0.08, 0.06, 0.07)), 0.06)                      # the chin
        lock = 0.011 * np.sin(q[0] * 34 + 6 * np.sin(q[1] * 7)) + 0.008 * np.sin(q[1] * 41 + q[0] * 19)
        hair = ell(q, (0, 0.395, -0.075), (0.425, 0.435, 0.445)) + lock
        hair = np.maximum(hair, -ell(q, (0.03, 0.155, 0.46), (0.37, 0.40, 0.50)))
        hair = k(hair, ell(q, (0.02, 0.60, 0.26), (0.30, 0.13, 0.20)) + lock, 0.10)
        t = np.clip((y + 0.62) / 0.55, 0, 1)
        neck = np.hypot(x, (z + 0.06 + 0.05 * (1 - t))) - 0.185 - 0.10 * (1 - t) ** 3
        neck = np.maximum(neck, np.maximum(y - 0.05, -y - 0.9))
        fold = 0.012 * np.sin(x * 13 + y * 21) + 0.01 * np.sin(x * 24 - y * 9)
        coat = k(ell(p, (0, -1.02, -0.08), (1.02, 0.50, 0.44)), ell(p, (0, -0.60, -0.10), (0.30, 0.13, 0.27)), 0.14) + fold
        coat = np.maximum(coat, -ell(p, (0, -0.42, 0.10), (0.245, 0.24, 0.30)))
        return hair, face, neck, coat
    p = [sx.copy(), sy - 0.02, np.full_like(sx, 1.6)]; hit = np.zeros_like(sx)
    for _ in range(52):
        d = np.minimum.reduce(parts(p)); p[2] = p[2] - d * 0.72
    al = parts(p); d = np.minimum.reduce(al); ids = np.argmin(np.stack(al), axis=0); on = smooth(0.02, 0.0, d) * (p[2] > -1.2)
    f = lambda p: np.minimum.reduce(parts(p)); e = 0.006
    n = np.stack([f([p[0] + e * (i == 0), p[1] + e * (i == 1), p[2] + e * (i == 2)]) - d for i in range(3)]); n /= np.linalg.norm(n, axis=0) + 1e-9
    L = np.array([-0.66, 0.50, 0.56]); L = L / np.linalg.norm(L)
    key = np.clip(sum(n[i] * L[i] for i in range(3)), 0, 1)
    dark = np.ones_like(sx)                          # its own shadow, and the hollows
    for t in (0.05, 0.1, 0.18, 0.3): dark = np.minimum(dark, np.clip(f([p[i] + L[i] * t for i in range(3)]) / t * 5 + 0.25, 0, 1))
    ao = np.clip(f([p[i] + n[i] * 0.07 for i in range(3)]) / 0.07, 0, 1)
    tone = np.choose(ids, [0.24, 0.94, 0.92, 0.42])
    img = tone * (0.10 + 0.20 * ao + 0.86 * key * dark) + 0.16 * np.clip(1 - n[2], 0, 1) ** 2 * (n[0] > 0)
    img = img + (ids == 0) * 0.34 * np.clip(key, 0, 1) ** 6
    back = 0.20 + 0.20 * smooth(-1.5, 1.2, sx)
    up = lambda a: np.asarray(Image.fromarray(a.astype(np.float32)).resize((w, h), Image.BICUBIC))
    return up(img * on + back * (1 - on)), {k: np.clip(up((ids == i) * on), 0, 1) for i, k in enumerate(['hair', 'face', 'body', 'clothes'])}

def hairs(pts, n, long, seed, wide=0.16):            # short hairs along a curve: [x, y, lean]
    r, acc = np.random.default_rng(seed), np.zeros((h, w), np.float32)
    at = np.array(pts, np.float32); ts = np.sort(r.uniform(0, len(at) - 1, n))
    for t in ts:
        i = min(int(t), len(at) - 2); x, y, a, th = at[i] + (at[i + 1] - at[i]) * (t - i)
        y += r.uniform(-0.5, 0.5) * th; a += r.uniform(-0.25, 0.25); l = long * r.uniform(0.6, 1.1)
        x1, y1 = x + np.cos(a) * l, y + np.sin(a) * l
        bx0, bx1 = int(max(0, (min(x, x1) - 1) / 84 * w)), int(min(w, (max(x, x1) + 1) / 84 * w)); by0, by1 = int(max(0, (min(y, y1) - 1) / 56 * h)), int(min(h, (max(y, y1) + 1) / 56 * h))
        if bx1 <= bx0 or by1 <= by0: continue
        c = (slice(by0, by1), slice(bx0, bx1)); d = cap(U[c], V[c], x, y, x1, y1, wide, wide * 0.25)
        acc[c] = np.maximum(acc[c], smooth(0.08, -0.08, d) * r.uniform(0.7, 1))
    return acc
def eye():
    pore = 0.035 * fbm(0.9, 0.9, 3) + 0.03 * fbm(9, 6, 3)
    skin = 0.66 - 0.20 * smooth(-12, 60, U - 20) + 0.10 * np.exp(-((V - 11) / 6) ** 2) - 0.20 * np.exp(-((V - 17 - 0.006 * (U - 42) ** 2) / 2.6) ** 2) - 0.10 * np.exp(-((V - 50 + 0.008 * (U - 40) ** 2) / 4) ** 2) + pore
    upper = 32 - 15.5 * np.clip(1 - ((U - 41) / 31) ** 2, 0, 1) ** 0.72 + 0.05 * (U - 41)
    lower = 32 + 11.0 * np.clip(1 - ((U - 43) / 29) ** 2, 0, 1) ** 0.85 + 0.05 * (U - 41)
    open_ = smooth(-0.25, 0.25, V - upper) * smooth(0.25, -0.25, V - lower) * (np.abs(U - 42) < 31)
    rr = np.hypot(U - 43, V - 30.5); ang = np.arctan2(V - 30.5, U - 43)
    ball = 0.90 - 0.42 * smooth(8, 33, np.abs(U - 41)) + 0.02 * fbm(3, 3, 3)
    fib = 0.5 + 0.5 * np.sin(ang * 47 + 3 * np.sin(ang * 9)) * np.sin(ang * 21 + 1.3)
    iris = 0.34 + 0.26 * fib * smooth(4.6, 9, rr) + 0.24 * smooth(-4, 9, V - 30.5) - 0.26 * smooth(10.2, 12.6, rr)
    iris = iris * smooth(4.5, 5.6, rr) + 0.02
    irism = smooth(12.9, 12.3, rr)
    inside = over(ball, iris, irism) * (1 - 0.62 * smooth(7.5, 0, V - upper))
    glint = smooth(2.4, 2.0, np.hypot((U - 37.6) * 0.9, V - 25.6)) + 0.35 * smooth(1.2, 0.8, np.hypot(U - 48.5, V - 36))
    inside = np.clip(inside + glint, 0, 1)
    img = over(skin, inside, open_)
    img = img + 0.12 * np.exp(-((V - lower - 1.2) / 0.8) ** 2) * (np.abs(U - 43) < 28)
    lid = np.exp(-((V - upper + 0.3) / 1.0) ** 2) * (np.abs(U - 41) < 31); img = img * (1 - 0.85 * lid)
    xs = np.linspace(13, 71, 30); uy = 32 - 15.5 * np.clip(1 - ((xs - 41) / 31) ** 2, 0, 1) ** 0.72 + 0.05 * (xs - 41); ly = 32 + 11 * np.clip(1 - ((xs - 43) / 29) ** 2, 0, 1) ** 0.85 + 0.05 * (xs - 41)
    lash = hairs([(x, y, -np.pi / 2 + (x - 38) / 34, 0.2) for x, y in zip(xs, uy)], 110, 5.2, 4, 0.20)
    lash = np.maximum(lash, 0.7 * hairs([(x, y, np.pi / 2 - (x - 40) / 40, 0.2) for x, y in zip(xs, ly)], 60, 2.6, 9, 0.13))
    img = img * (1 - 0.93 * lash)
    bx = np.linspace(7, 77, 26); by = 9.5 - 5.5 * np.sin((bx - 7) / 70 * np.pi * 0.86 + 0.15) + 0.05 * (bx - 7); thick = 4.6 * np.clip(1 - ((bx - 24) / 56) ** 2, 0.15, 1) * smooth(4, 16, bx)
    brow = hairs([(x, y + 1.5, -0.75 + 0.85 * smooth(10, 50, x), t) for x, y, t in zip(bx, by, thick)], 620, 5.0, 12, 0.22)
    img = img * (1 - 0.88 * brow)
    whole = np.clip(blur(brow, 0.5) * 1.7, 0, 1)
    return img, {'brows': whole, 'eyes': open_, 'iris': open_ * irism, 'sclera': open_ * (1 - irism)}
def mouth():
    u = (U - 42) / 32; skin = 0.62 - 0.16 * smooth(-10, 60, U - 20) + 0.035 * fbm(0.9, 0.9, 3) + 0.03 * fbm(9, 6, 3) - 0.16 * np.exp(-(((U - 42) / 4) ** 2)) * smooth(15, 2, V) - 0.16 * np.exp(-((V - 50) / 4) ** 2 - ((U - 42) / 20) ** 2)
    arch = np.clip(1 - u ** 2, 0, 1)
    top = 27 - 13.2 * arch ** 0.9 + 3.6 * np.exp(-((U - 42) / 5.2) ** 2); foot = 27.5 + 17.5 * arch ** 0.72
    up_in = 27 - 2.6 * arch ** 0.6 + 1.3 * np.exp(-((U - 42) / 5) ** 2); low_in = 27.4 + 6.4 * arch ** 0.8
    inside = (np.abs(u) < 1); e = 0.25
    upl = smooth(-e, e, V - top) * smooth(e, -e, V - up_in) * inside; lol = smooth(-e, e, V - low_in) * smooth(e, -e, V - foot) * inside
    gap = smooth(-e, e, V - up_in) * smooth(e, -e, V - low_in) * inside
    crease = 0.055 * np.sin(U * 3.1 + 2 * np.sin(U * 0.8) + (U - 42) * V * 0.02) * smooth(0, 3, V - top)
    a = np.clip((V - top) / np.maximum(up_in - top, 0.5), 0, 1); b = np.clip((V - low_in) / np.maximum(foot - low_in, 0.5), 0, 1)
    upt = 0.33 + 0.20 * np.sin(a * np.pi) * smooth(1, -0.4, u) - 0.12 * a + crease
    lot = 0.44 + 0.24 * np.sin(b * np.pi) * smooth(1.1, -0.5, u) - 0.14 * b + crease + 0.34 * np.exp(-((b - 0.34) / 0.13) ** 2) * np.exp(-((u + 0.18) / 0.34) ** 2) * (0.75 + 0.5 * fbm(1.0, 1.4, 3))
    tx = (U - 42) / (4.9 * (1 - 0.32 * np.abs(u))); cut = np.abs((tx % 1) - 0.5) * 2
    bite = up_in + 4.7 * arch ** 0.5 - 0.5 * cut ** 4
    teeth = smooth(e, -e, V - bite) * gap * (np.abs(u) < 0.86)
    white = (0.97 - 0.50 * smooth(0.15, 0.95, np.abs(u))) * (1 - 0.34 * smooth(0.80, 1.0, cut)) * (1 - 0.35 * smooth(2.0, 0, V - up_in))
    img = over(skin, upt, upl); img = over(img, lot, lol); img = over(img, 0.05, gap); img = over(img, white, teeth)
    return img, {'lips': np.maximum(upl, lol), 'teeth': teeth}
NEAR = {}
for make in (bust, eye, mouth):
    a, masks = make()
    for k, m in masks.items(): NEAR[k] = (a, m)
NEAR['skin'] = (NEAR['face'][0], np.maximum(NEAR['face'][1], NEAR['body'][1]))

def tile(kind):
    img, m, lines = one, np.zeros((h, w), np.float32), np.zeros((h, w), np.float32)
    if kind in NEAR: img, m = NEAR[kind]
    elif kind == 'subject': m = man
    elif kind == 'sky': m = SKY * (1 - man)
    elif kind == 'background': m = 1 - man
    elif kind == 'all': m = np.ones((h, w), np.float32)
    elif kind == 'people': img, m = put(land, [(28.5, 50.6, 27, False), (59, 49.8, 24, False, -1), (43.5, 50.4, 32)])
    elif kind == 'object':
        m = conifer(np.zeros((h, w), np.float32), 42, 51.5, 45, 5)
        img = over(land, np.clip(0.30 + 0.34 * smooth(3, -7, U - 42) + 0.30 * fbm(1.6, 1.0, 3), 0, 1), m)
        r = np.hypot(U - 42, V - 31); lines = np.maximum(smooth(2.5, 2.2, r), stroke(r - 6, 1.1))
    elif kind == 'brush':
        t = np.linspace(0, 1, 90); px = 9 + 62 * t; py = 30 - 9 * np.sin(t * 5.4) - 7 * t
        d = np.min(np.stack([np.hypot(U - a, V - b) for a, b in zip(px, py)]), axis=0)
        m = smooth(6.4, 3.6, d) * 0.95; lines = stroke(np.hypot(U - px[-1], V - py[-1]) - 6.4, 1.2)
    elif kind == 'linear':
        m = 1 - smooth(8, 42, V); dash = (U % 5) < 3
        lines = np.maximum(stroke(V - 12, 0.9), stroke(V - 40, 0.9)) * dash
    elif kind == 'radial':
        r = np.hypot((U - 35) / 26, (V - 27) / 19.5); m = 1 - smooth(0.28, 1.0, r); lines = stroke((r - 1) * 22, 1.1)
    elif kind == 'luma': m = smooth(0.50, 0.66, blur(one, 0.25))
    elif kind == 'color': m = np.maximum(wood1, wood2) * (1 - near) * (1 - man)
    elif kind == 'paste':
        a = np.radians(-9); cu, cv = U - 46, V - 29
        p, q = cu * np.cos(a) + cv * np.sin(a), -cu * np.sin(a) + cv * np.cos(a)
        box = np.maximum(np.abs(p) - 25, np.abs(q) - 17)
        m = smooth(0.1, -0.1, box); lines = stroke(box, 1.2)
    out = grade(img); m = m[..., None]; out = out * (1 - m) + red(img) * m
    l = lines[..., None]; out = out * (1 - l) + WHITE * l
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).resize((W, H), Image.LANCZOS)

sheet = Image.new('RGB', (W * 4, H * ((len(KINDS) + 3) // 4)))
for i, k in enumerate(KINDS): sheet.paste(tile(k), (i % 4 * W, i // 4 * H))
sheet.save(sys.argv[1], quality=44, method=6)
