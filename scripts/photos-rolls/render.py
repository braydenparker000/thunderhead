# The film canister Photos' profiles stand in (frontend/photos/ui/looks/roll.js): modelled and lit here, drawn with a blank
# label at nine turns. Two pictures come of each turn, in one sheet: the canister with a white label in its own shade, and
# the shine on that label alone. The app prints each profile's label onto the first and lays the second over it, so one
# canister serves every profile, those not made yet too.
#   python3 scripts/photos-rolls/render.py frontend/photos/ui/looks/roll.webp     needs Blender's module (pip install bpy), numpy and Pillow
# The measures roll.js needs to print a label on it stand in SHAPE, and are the same numbers there.
import math, os, sys, tempfile
import bpy
import numpy as np
from PIL import Image

OUT = sys.argv[1]
TURNS = [-36, -27, -18, -9, 0, 9, 18, 27, 36]                       # degrees, the label's middle going right
SHAPE = dict(r=12.5, top=20.4, foot=-20.4, lift=13.0, px=5.0, w=42.0, h=56.0, x0=-14.6, y1=30.6)   # mm; lift: how far above it the eye is (degrees); px a mm; the frame's size, its left and its top
S = SHAPE
FAST = '--fast' in sys.argv

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = 24 if FAST else 160; sc.cycles.use_denoising = True
sc.cycles.max_bounces = 6; sc.render.film_transparent = True; sc.view_settings.view_transform = 'Standard'; sc.view_settings.look = 'None'
sc.render.resolution_x, sc.render.resolution_y = int(S['w'] * S['px']), int(S['h'] * S['px']); sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'
world = bpy.data.worlds.new('w'); sc.world = world; world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (0.035, 0.036, 0.038, 1)

def stuff(name, color, rough, metal=0.0, spec=0.5, coat=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    b.inputs['Specular IOR Level'].default_value = spec; b.inputs['Coat Weight'].default_value = coat; b.inputs['Coat Roughness'].default_value = 0.18
    return m
STEEL = stuff('steel', (0.62, 0.62, 0.61), 0.3, 1.0); BLACK = stuff('hub', (0.018, 0.018, 0.018), 0.42); FELT = stuff('felt', (0.01, 0.01, 0.01), 0.95, spec=0.1)
FILM = stuff('film', (0.085, 0.068, 0.075), 0.22, spec=0.7); PAPER = stuff('label', (0.86, 0.86, 0.86), 1.0, spec=0.0); SHEEN = stuff('sheen', (0, 0, 0), 0.24, spec=0.9)

turn = bpy.data.objects.new('turn', None); sc.collection.objects.link(turn)
def keep(o, mat, smooth=True):
    o.data.materials.clear(); o.data.materials.append(mat); o.parent = turn
    if smooth:
        for p in o.data.polygons: p.use_smooth = True
    return o
def lathe(name, prof, mat, n=160):
    """A shape turned round the upright axis from its outline (radius, height)."""
    v, f = [], []
    for i in range(n):
        a = 2 * math.pi * i / n
        v += [(r * math.cos(a), r * math.sin(a), z) for r, z in prof]
    k = len(prof)
    for i in range(n):
        for j in range(k - 1):
            a, b = i * k + j, ((i + 1) % n) * k + j
            f.append((a, b, b + 1, a + 1))
    me = bpy.data.meshes.new(name); me.from_pydata(v, [], f); me.update()
    o = bpy.data.objects.new(name, me); sc.collection.objects.link(o)
    e = o.modifiers.new('e', 'EDGE_SPLIT'); e.split_angle = math.radians(42)
    return keep(o, mat)
R = S['r']
label = lathe('label', [(R, S['foot']), (R, S['top'])], PAPER)
def cap(sign):                                                        # a pressed steel cap with a rolled rim and a step round the hub
    z = S['top'] * sign
    rim = [(R + 0.06, z - 0.5 * sign), (R + 0.55, z - 0.25 * sign), (R + 0.78, z + 0.35 * sign), (R + 0.7, z + 1.2 * sign), (R + 0.3, z + 1.75 * sign), (R - 0.35, z + 1.9 * sign), (R - 0.9, z + 1.6 * sign), (R - 1.2, z + 1.05 * sign),
           (8.2, z + 1.0 * sign), (7.7, z + 1.25 * sign), (7.3, z + 1.25 * sign), (6.9, z + 0.9 * sign), (5.9, z + 0.9 * sign)]
    lathe('cap', rim if sign > 0 else rim[::-1], STEEL)
cap(1); cap(-1)
z = S['top']
lathe('hub', [(5.7, z - 1), (5.7, z + 5.0), (5.45, z + 5.35), (4.3, z + 5.35), (4.1, z + 5.1), (4.1, z - 1), (0, z - 1)], BLACK)
for k in range(6):                                                     # the hub's teeth, which a camera turns it by
    a = k * math.pi / 3
    bpy.ops.mesh.primitive_cube_add(size=1, location=(3.5 * math.cos(a), 3.5 * math.sin(a), z + 2.4), rotation=(0, 0, a), scale=(1.5, 0.9, 5.0)); keep(bpy.context.object, BLACK, False)
lathe('foot', [(0, -z - 1.9), (4.4, -z - 1.9), (4.6, -z - 1.6), (4.6, -z)], BLACK)
def slab(name, x0, x1, y, t, z0, z1, mat):
    bpy.ops.mesh.primitive_cube_add(size=1, location=((x0 + x1) / 2, y, (z0 + z1) / 2), scale=(x1 - x0, t, z1 - z0)); o = bpy.context.object; o.name = name; return keep(o, mat, False)
# the lip the film comes out of: two leaves of the shell with felt between them, leaving the body at its back, to the right
slab('lip', 0, R + 3.4, R - 0.15, 0.35, S['foot'], S['top'], STEEL); slab('lip2', 1.5, R + 3.0, R - 2.0, 0.3, S['foot'], S['top'], STEEL)
slab('felt', 2, R + 2.7, R - 1.05, 1.5, S['foot'] + 0.4, S['top'] - 0.4, FELT)
# the film: 35 mm wide with its two rows of holes, the corner of its end rounded
c = bpy.data.curves.new('film', 'CURVE'); c.dimensions = '2D'; c.fill_mode = 'BOTH'; c.extrude = 0.07
def loop(pts):
    s = c.splines.new('POLY'); s.points.add(len(pts) - 1); s.use_cyclic_u = True
    for p, q in zip(s.points, pts): p.co = (*q, 0, 1)
def soft(x0, y0, x1, y1, r, n=7):
    out = []
    for cx, cy, a0 in ((x1 - r, y1 - r, 0), (x0 + r, y1 - r, 90), (x0 + r, y0 + r, 180), (x1 - r, y0 + r, 270)):
        out += [(cx + r * math.cos(math.radians(a0 + 90 * i / n)), cy + r * math.sin(math.radians(a0 + 90 * i / n))) for i in range(n + 1)]
    return out
END = R + 11.6
loop(soft(6, -17.5, END, 17.5, 1.6))
for i in range(5):
    x = END - 2.6 - i * 4.75
    for y in (-14.1, 14.1): loop(soft(x - 0.99, y - 1.4, x + 0.99, y + 1.4, 0.5, 4))
film = bpy.data.objects.new('film', c); sc.collection.objects.link(film); film.rotation_euler = (math.radians(90), 0, 0); film.location = (0, R - 1.05, 0); film.parent = turn; c.materials.append(FILM)

def light(name, at, size, power, color=(1, 1, 1), size_y=None):
    d = bpy.data.lights.new(name, 'AREA'); d.energy = power; d.size = size; d.color = color
    if size_y: d.shape = 'RECTANGLE'; d.size_y = size_y
    o = bpy.data.objects.new(name, d); sc.collection.objects.link(o); o.location = at
    v = -o.location; o.rotation_euler = v.to_track_quat('-Z', 'Y').to_euler(); return o
light('key', (-62, -72, 46), 30, 74000, size_y=96); light('fill', (70, -96, 8), 44, 9000); light('edge', (92, 26, 30), 20, 120000, size_y=90); light('over', (0, -14, 110), 60, 40000)

cam = bpy.data.cameras.new('c'); cam.type = 'ORTHO'; cam.ortho_scale = max(S['w'], S['h']); cam.clip_end = 1000
co = bpy.data.objects.new('c', cam); sc.collection.objects.link(co); sc.camera = co
e = math.radians(S['lift']); mx, my = S['x0'] + S['w'] / 2, S['y1'] - S['h'] / 2     # the frame's middle, across and up as seen
co.rotation_euler = (math.radians(90) - e, 0, 0)
co.location = (mx, -200 * math.cos(e) + my * math.sin(e), 200 * math.sin(e) + my * math.cos(e))

tmp = tempfile.mkdtemp()
def shot(name):
    sc.render.filepath = os.path.join(tmp, name + '.png'); bpy.ops.render.render(write_still=True)
    return np.asarray(Image.open(sc.render.filepath).convert('RGBA')).astype(np.float32) / 255
W, H = sc.render.resolution_x, sc.render.resolution_y
sheet = np.zeros((H * 2, W * len(TURNS), 4), np.float32)
others = [o for o in sc.objects if o.type in ('MESH', 'CURVE') and o.name != 'label']
for k, t in enumerate(TURNS):
    turn.rotation_euler = (0, 0, math.radians(t))
    label.data.materials[0] = PAPER
    for o in others: o.is_holdout = False
    sheet[:H, k * W:(k + 1) * W] = shot(f'a{k}')
    label.data.materials[0] = SHEEN                                   # the label black and shiny, all else held out: only its shine is left
    for o in others: o.is_holdout = True
    g = shot(f'b{k}'); v = np.clip((g[..., :3].max(-1) - 0.03) / 0.97, 0, 1) * (g[..., 3] > 0.02)
    sheet[H:, k * W:(k + 1) * W, :3] = 1; sheet[H:, k * W:(k + 1) * W, 3] = v
im = Image.fromarray((np.clip(sheet, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA')
im.save(OUT, quality=84, alpha_quality=88, method=6, exact=False)
print('roll sheet', im.size, os.path.getsize(OUT), 'bytes')
