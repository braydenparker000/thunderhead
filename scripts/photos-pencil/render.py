# The red grease pencil of the Library and the cull view (docs/design/EDITOR.md "The darkroom and the lens"):
# a tick for a pick, a cross for a reject, a ring round the frame on screen, each drawn twice or three times over so that no two
# frames side by side carry the same mark. Wax on glossy paper: the line is fullest in its middle, breaks up over the
# grain at its edges and where the hand goes fast, and has the faint streaks of the lead along it.
#   python3 -I scripts/photos-pencil/render.py frontend/photos/ui/library/pencil.webp     needs numpy and Pillow
# The sheet is 1600 x 640 (ui/library/pencil.css holds where each mark is): four strokes of 400 x 400 (two crosses, a
# stroke at a time, so they can be drawn in one after the other), two rings of 360 x 240, three ticks of 240 x 240,
# and a stouter cross of 160 x 160 for a key.
import sys
import numpy as np
from PIL import Image, ImageFilter

W, H, SS = 1600, 640, 2
rng = np.random.default_rng(23)

def noise(w, h, sx, sy):                        # smooth noise, even over 0..1, its grain sx by sy px
    small = rng.random((int(h / sy) + 3, int(w / sx) + 3)).astype(np.float32)
    im = Image.fromarray(small).resize((int(small.shape[1] * sx), int(small.shape[0] * sy)), Image.BICUBIC)
    a = np.asarray(im)[:h, :w]
    return np.argsort(np.argsort(a, axis=None)).reshape(a.shape).astype(np.float32) / a.size

def curve(pts, n=150):                          # cubic Beziers joined: [p0, c, c, p, c, c, p ...]
    out = []
    for i in range(0, len(pts) - 1, 3):
        a, b, c, d = (np.array(p, float) for p in pts[i:i + 4])
        t = np.linspace(0, 1, n)[:, None]
        out.append((1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * d)
    return np.concatenate(out)

def stroke(w, h, pts, width, fast):             # one line of the pencil: its cover, 0..1, on a w x h cell
    w, h, width = w * SS, h * SS, width * SS
    p = curve([(x * w, y * h) for x, y in pts])
    seg = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    u = seg / seg[-1]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    best, at, side = np.full((h, w), 1e9, np.float32), np.zeros((h, w), np.float32), np.zeros((h, w), np.float32)
    tan = np.gradient(p, axis=0); tan /= np.hypot(*tan.T)[:, None] + 1e-9
    for i in range(0, len(p), 2):
        dx, dy = xx - p[i, 0], yy - p[i, 1]
        d = np.hypot(dx, dy)
        near = d < best
        best[near] = d[near]; at[near] = u[i]; side[near] = (dx * -tan[i, 1] + dy * tan[i, 0])[near]
    press = np.clip(0.72 + 0.28 * np.sin(np.pi * np.clip(at * 1.1, 0, 1)) - fast * at ** 2.2, 0.2, 1)
    half = width / 2 * (0.72 + 0.34 * press)
    edge = np.maximum(best / half + (noise(w, h, 2.6 * SS, 2.6 * SS) - 0.5) * 0.2, 0)
    grain = 0.5 * noise(w, h, 2.4 * SS, 2.4 * SS) + 0.3 * noise(w, h, 1.2 * SS, 1.2 * SS) + 0.2 * noise(w, h, 7 * SS, 7 * SS)
    along = np.interp(side / half, np.linspace(-1.2, 1.2, 15), rng.random(15))      # the streaks of the lead
    wax = 0.5 + 0.5 * press - 0.34 * np.clip(edge, 0, 1) ** 2.4 - 0.13 * along       # how far into the grain it is pressed
    a = np.clip((wax - 0.8 * grain - 0.07) / 0.16, 0, 1) * np.clip((1.04 - edge) / 0.16, 0, 1)
    return a

sheet = np.zeros((H * SS, W * SS), np.float32)
def put(x, y, w, h, *strokes):
    a = np.zeros((h * SS, w * SS), np.float32)
    for pts, width, fast in strokes:
        a = np.maximum(a, stroke(w, h, pts, width, fast))
    sheet[y * SS:(y + h) * SS, x * SS:(x + w) * SS] = a

put(0, 0, 400, 400, ([(.13, .11), (.36, .36), (.60, .60), (.88, .90)], 27, .25))
put(400, 0, 400, 400, ([(.88, .13), (.66, .33), (.36, .63), (.11, .87)], 27, .35))
put(800, 0, 400, 400, ([(.10, .16), (.33, .34), (.66, .66), (.90, .84)], 26, .3))
put(1200, 0, 400, 400, ([(.84, .10), (.68, .36), (.34, .62), (.15, .91)], 27, .3))
put(0, 400, 360, 240, ([(.60, .075), (.20, .02), (.03, .14), (.045, .55), (.06, .97), (.40, .955), (.70, .935), (.99, .91), (.975, .50), (.95, .27), (.92, .05), (.68, .035), (.42, .105)], 15, .25))
put(360, 400, 360, 240, ([(.38, .10), (.74, .00), (.95, .08), (.955, .48), (.96, .93), (.66, .95), (.36, .945), (.02, .94), (.03, .56), (.045, .32), (.06, .07), (.34, .05), (.63, .075)], 15, .25))
put(720, 400, 240, 240, ([(.13, .55), (.22, .62), (.31, .73), (.39, .84), (.50, .60), (.68, .33), (.90, .13)], 30, .35))
put(960, 400, 240, 240, ([(.11, .50), (.20, .60), (.29, .72), (.36, .86), (.50, .56), (.66, .36), (.91, .18)], 30, .35))
put(1200, 400, 240, 240, ([(.16, .57), (.25, .61), (.32, .70), (.41, .82), (.49, .62), (.70, .30), (.86, .10)], 30, .3))

put(1440, 400, 160, 160, ([(.14, .13), (.38, .38), (.60, .60), (.88, .89)], 25, .2), ([(.87, .12), (.66, .33), (.36, .62), (.12, .88)], 25, .25))

alpha = np.asarray(Image.fromarray((sheet * 255).astype(np.uint8)).resize((W, H), Image.LANCZOS)).astype(np.float32) / 255
lift = np.asarray(Image.fromarray((alpha * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(5))).astype(np.float32) / 255
deep, light = np.array([222, 30, 40.0]), np.array([250, 66, 70.0])     # thick wax is deeper, thin wax lighter
rgb = light + (deep - light) * np.clip(lift * 1.15, 0, 1)[..., None]
Image.fromarray(np.dstack([rgb, alpha * 255]).round().astype(np.uint8), 'RGBA').save(sys.argv[1], quality=60, alpha_quality=55, method=6)
