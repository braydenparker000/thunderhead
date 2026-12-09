#!/usr/bin/env python3
"""Metrics for scripts/truth/measure.mjs: scores each case's render against every available reference, one definition per
metric, and writes <dir>/<case>.metrics.json and <dir>/<case>.sheet.png. Numbers and pictures stay outside the repository.

  measure.py score --cases cases.json --dir <out>/<commit> --truth <dir> --ref <dir> --out-root <dir> [--no-neural] <case>...

Needs numpy, opencv, scikit-image, scipy, pillow, rawpy; the neural column also torch (CPU), timm and einops, the SCUNet
network file and weights under <out-root>/neural-src/ (see <out-root>/REFERENCES.txt). Without them that column is simply absent.

THE DEFINITIONS (each taken from the workers' scripts; where two differed, the choice is noted)
  picture        8-bit sRGB crop `size` px square at 1:1, upright. References are registered into the same frame (SIFT +
                 RANSAC similarity, template matching if too few matches: shootout/tools/region.py) and, for the noise and
                 detail rows only, scaled by a linear gain to our median luma (region.py "match"); ΔE, darkest 1 % and the
                 patch use them as they are.
  dE_mean/p90    ΔE2000 between the picture and the registered camera JPEG, on 24 px block means of Lab, blocks with the
                 JPEG's L* in (5, 97) and fully inside the registration (tone2/colour2.py, tone2/model/regions.py dE).
                 DIFFERS from the colour sheets in scale: they ran on a whole frame at 1104 px wide; this is a 1:1 crop.
  p1             1st percentile of Y = 0.2126 R + 0.7152 G + 0.0722 B of the sRGB-ENCODED values (tone2/model/regions.py p1).
  patch*         mean Lab over the patch rectangle; L*, C* = hypot(a,b), hue = atan2(b,a) deg; ΔE2000 of that mean against
                 the camera's (tone2/colour2.py, regions.py lch).
  detail         sd of the L* high-pass L - GaussianBlur(L, sigma 1.0), 8 px border dropped (shootout/tools/metrics.py,
                 noise2/e1.py, score_fin.py). noise2/score.py's "detail" is something else (a sigma 2.0 band projected on
                 the truth); that one is called `kept` here and only the studio pair has it.
  flatL/flatC    on the flat rectangle: high-pass Lab - GaussianBlur(Lab, sigma 6); L noise = sd of its L, chroma noise =
                 mean hypot(a,b) of it. The blur is taken over the whole crop and then the rectangle cut (score_fin.py gave
                 a 16 px margin; metrics.py and e1.py blurred the patch alone, which lowers the figure at its edges).
                 The rectangle is fixed per case in cases.json (metrics.py, e1.py), never chosen from our own picture
                 (score_fin.py picked the four flattest blocks per image, so its numbers moved with the picture).
  kept/corr      studio pair (noise2/score.py): the ISO 400 frame's linear camera RGB x truthScale, both in one simple sRGB
                 view (white balance, camera to sRGB, one gain from the truth's 99.5 % luma); sigma 2.0 L band; `kept` is the
                 share of the true band in the textured 40 % kept (projection coefficient), `corr` its correlation;
                 rmseL / rmseC are RMS of L* and of the a,b distance; borders of 24 px dropped.
                 The pair is scored on node detail.l0 (after noise reduction, sharpening off, before the finish), as the
                 workers did, so it measures the noise reduction alone, not the finish.
"""
import json, os, sys, glob
import numpy as np, cv2
from skimage.color import rgb2lab, deltaE_ciede2000

DEF = dict(size=512, win=1152)


def lin(x): return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)
def enc(x): x = np.clip(x, 0, None); return np.where(x <= 0.0031308, 12.92 * x, 1.055 * x ** (1 / 2.4) - 0.055)
def bt709lin(x): return np.where(x < 0.081, x / 4.5, ((x + 0.099) / 1.099) ** (1 / 0.45))
def f32(a):
    if a.dtype == np.uint16: return a.astype(np.float32) / 65535
    if a.dtype == np.uint8: return a.astype(np.float32) / 255
    return np.asarray(a, dtype=np.float32)
def labof(x): return rgb2lab(np.clip(x, 0, 1)).astype(np.float32)
def gray8(a): return cv2.cvtColor((np.clip(a, 0, 1) * 255).astype(np.uint8), cv2.COLOR_RGB2GRAY)


# ---------------------------------------------------------------- reading references (shootout/tools/load.py)
def lazy(path):
    npy = path.rsplit('.', 1)[0] + '.npy'
    if os.path.exists(npy): return np.load(npy, mmap_mode='r')
    a = cv2.imread(path, cv2.IMREAD_UNCHANGED)
    if a.ndim == 3 and a.shape[2] == 4: a = a[:, :, :3]
    return np.ascontiguousarray(a[:, :, ::-1])

def camera_jpeg(raf):
    import rawpy, io
    from PIL import Image, ImageOps
    with rawpy.imread(raf) as r:
        im = Image.open(io.BytesIO(r.extract_thumb().data))
    return np.asarray(ImageOps.exif_transpose(im).convert('RGB')).astype(np.float32) / 255

def find_ref(kind, refdir, key, truth, raf):
    """-> (image array, display name) or None"""
    if kind == 'cam':
        p = os.path.join(truth, raf)
        return camera_jpeg(p) if os.path.exists(p) else None
    exts = ['.tiff'] if kind == 'lr' else ['.tif']
    for e in exts + ['.npy']:
        p = os.path.join(refdir, f'{kind}_{key}{e}')
        if os.path.exists(p): return lazy(p) if e != '.npy' else np.load(p, mmap_mode='r')
    return None


# ---------------------------------------------------------------- registration (shootout/tools/region.py)
_sift = None
def sift():
    global _sift
    if _sift is None: _sift = cv2.SIFT_create(4000)
    return _sift

def register(crop, img, pcx, pcy, scale, win=420):
    """Find `crop` (N x N, our frame) in `img` near the predicted centre; img's scale relative to ours = `scale`.
    -> (registered N x N float image, validity mask, inliers or -ncc)"""
    N = crop.shape[0]; h, w = img.shape[:2]; r = int(win * scale + N * scale)
    x0, y0 = max(0, int(pcx - r)), max(0, int(pcy - r)); x1, y1 = min(w, int(pcx + r)), min(h, int(pcy + r))
    W = f32(img[y0:y1, x0:x1])
    ones = np.ones(W.shape[:2], np.float32)
    def pre(a): return cv2.equalizeHist(cv2.GaussianBlur(gray8(np.clip(a / max(np.percentile(a, 99), 1e-3), 0, 1) ** 0.6), (0, 0), 1.2))
    def tmatch():
        Ws = cv2.resize(W, (int(W.shape[1] / scale), int(W.shape[0] / scale)), interpolation=cv2.INTER_AREA) if abs(scale - 1) > 0.02 else W
        f = lambda a: cv2.GaussianBlur(np.log(np.clip(a.mean(axis=2), 1e-4, None) + 1e-3).astype(np.float32), (0, 0), 2)
        if Ws.shape[0] < N or Ws.shape[1] < N: return None, None, 0
        R = cv2.matchTemplate(f(Ws), f(crop), cv2.TM_CCOEFF_NORMED); _, mv, _, (x, y) = cv2.minMaxLoc(R)
        return Ws[y:y + N, x:x + N].copy(), np.ones((N, N), bool), -float(mv)
    k1, d1 = sift().detectAndCompute(pre(crop), None); k2, d2 = sift().detectAndCompute(pre(W), None)
    if d1 is None or d2 is None or len(k1) < 8 or len(k2) < 8: return tmatch()
    m = cv2.BFMatcher().knnMatch(d1, d2, k=2); good = [a for a, b in (p for p in m if len(p) == 2) if a.distance < 0.75 * b.distance]
    if len(good) < 12: return tmatch()
    p1 = np.float32([k1[g.queryIdx].pt for g in good]); p2 = np.float32([k2[g.trainIdx].pt for g in good])
    M, inl = cv2.estimateAffinePartial2D(p2, p1, method=cv2.RANSAC, ransacReprojThreshold=2.0)
    if M is None or inl.sum() < 10: return tmatch()
    fl = cv2.INTER_CUBIC if scale < 0.9 else cv2.INTER_LINEAR
    out = cv2.warpAffine(W, M, (N, N), flags=fl, borderMode=cv2.BORDER_CONSTANT)
    v = cv2.warpAffine(ones, M, (N, N), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT) > 0.99
    return out, v, int(inl.sum())


# ---------------------------------------------------------------- metrics
LUM = np.array([0.2126, 0.7152, 0.0722])
def p1_of(img, V): return round(float(np.percentile((img @ LUM)[V], 1)), 4)

def blocks_dE(A, B, V, b=24):
    h, w = A.shape[:2]
    a = cv2.resize(labof(A), (w // b, h // b), interpolation=cv2.INTER_AREA); c = cv2.resize(labof(B), (w // b, h // b), interpolation=cv2.INTER_AREA)
    vv = cv2.resize(V.astype(np.float32), (w // b, h // b), interpolation=cv2.INTER_AREA) > 0.99
    ok = vv & (c[..., 0] > 5) & (c[..., 0] < 97)
    if ok.sum() < 4: return None, None
    d = deltaE_ciede2000(a, c)[ok]; return round(float(d.mean()), 2), round(float(np.percentile(d, 90)), 2)

def patch_lch(lab, rect):
    x0, y0, x1, y1 = rect; v = lab[y0:y1, x0:x1].reshape(-1, 3).mean(0)
    return v, round(float(v[0]), 1), round(float(np.hypot(v[1], v[2])), 1), round(float(np.degrees(np.arctan2(v[2], v[1])) % 360))

def detail_of(lab):
    L = lab[..., 0]; hf = L - cv2.GaussianBlur(L, (0, 0), 1.0); return round(float(hf[8:-8, 8:-8].std()), 2)

def flat_of(lab, rect):
    hp = lab - cv2.GaussianBlur(lab, (0, 0), 6); x0, y0, x1, y1 = rect; p = hp[y0:y1, x0:x1]
    return round(float(p[..., 0].std()), 2), round(float(np.hypot(p[..., 1], p[..., 2]).mean()), 2)

def clip_rect(r, n):
    x0, y0, x1, y1 = [int(round(v)) for v in r]; return max(0, x0), max(0, y0), min(n, x1), min(n, y1)


# ---------------------------------------------------------------- the picture of a case, upright
def rot_up(img, ori):
    return {'Rotate270': lambda a: np.rot90(a, 1), 'Rotate90': lambda a: np.rot90(a, -1), 'Rotate180': lambda a: np.rot90(a, 2)}.get(ori, lambda a: a)(img)

def sheet(tiles, labels, out, cols=4, pad=6, title=None):
    from PIL import Image, ImageDraw, ImageFont
    rows = (len(tiles) + cols - 1) // cols; h = max(t.shape[0] for t in tiles); w = max(t.shape[1] for t in tiles); top = 30 if title else 0
    W = Image.new('RGB', (cols * (w + pad) + pad, top + rows * (h + pad + 22) + pad), (40, 40, 40)); d = ImageDraw.Draw(W)
    try: f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 16)
    except Exception: f = None
    if title: d.text((pad, 6), title, fill=(255, 255, 255), font=f)
    for i, (t, l) in enumerate(zip(tiles, labels)):
        x = pad + (i % cols) * (w + pad); y = top + pad + (i // cols) * (h + pad + 22)
        d.text((x, y), l, fill=(255, 255, 0), font=f); W.paste(Image.fromarray((np.clip(t, 0, 1) * 255 + 0.5).astype(np.uint8)), (x, y + 22))
    W.save(out)

def pick_rects(cfg, head, lab_ref, N):
    """Rectangles for a case: cases.json's, else a patchFrac clipped to the crop. Nothing is invented from our picture."""
    patch = cfg.get('patch'); flat = cfg.get('flat')
    if patch is None and cfg.get('patchFrac'):
        fw, fh = (head['frame'][1], head['frame'][0]) if head['orientation'] in ('Rotate270', 'Rotate90') else head['frame']
        cx, cy = head['upright_centre']
        x0, y0, x1, y1 = cfg['patchFrac']; r = (x0 * fw - (cx - N / 2), y0 * fh - (cy - N / 2), x1 * fw - (cx - N / 2), y1 * fh - (cy - N / 2))
        r = clip_rect(r, N)
        if r[2] - r[0] >= 16 and r[3] - r[1] >= 16: patch = list(r)
    return patch, flat


def score_crop(name, cfg, head, a, refdir, truth, outroot, dirn, neural_on):
    N = cfg['size']; ours = f32(np.asarray(cv2.imread(os.path.join(dirn, f'{name}.png'))[..., ::-1]))
    ours = np.ascontiguousarray(rot_up(ours, head['orientation']))
    fw, fh = head['frame']; sx, sy = head['sensorXY']; sx += N / 2; sy += N / 2
    o = head['orientation']
    cx, cy = {'Rotate270': (sy, fw - 1 - sx), 'Rotate90': (fh - 1 - sy, sx), 'Rotate180': (fw - 1 - sx, fh - 1 - sy)}.get(o, (sx, sy))
    head['upright_centre'] = [cx, cy]
    dw, dh = (fh, fw) if o in ('Rotate270', 'Rotate90') else (fw, fh)
    patch, flat = pick_rects(cfg, head, None, N)
    cfgm = set(cfg['metrics']); cols = {}; regs = {}; tiles = {}; notes = []
    oursL = lin(ours).mean(axis=2)
    for kind in cfg['refs']:
        if kind == 'neural': continue
        img = find_ref(kind, refdir, cfg['ref'], truth, cfg['raf'])
        if img is None: continue
        sc = max(img.shape[:2]) / max(dw, dh)
        out, V, q = register(ours, img, cx * sc, cy * sc, sc)
        if out is None: notes.append(f'{kind}: not found'); continue
        if kind == 'lr': out = enc(bt709lin(out))   # dcraw's BT.709 curve -> sRGB
        out = np.clip(out, 0, 1)   # (cubic resampling rings below 0)
        # accepted when SIFT+RANSAC found >= 10 inliers, or template matching scored >= 0.3 (q is -score then)
        if not (q >= 10 or -q >= 0.3): notes.append(f'{kind}: registration weak (q {q:.2f}), dropped'); continue
        regs[kind] = (out, V)
    cam = regs.get('cam'); camlab = labof(cam[0]) if cam else None
    def column(img, V, matched, is_cam=False):
        c = {}
        lab = labof(img); mlab = labof(matched)
        if 'dE' in cfgm and cam and not is_cam:
            c['dE_mean'], c['dE_p90'] = blocks_dE(img, cam[0], V & cam[1])
        if 'p1' in cfgm: c['p1'] = p1_of(img, V)
        if 'patch' in cfgm and patch:
            v, c['patchL'], c['patchC'], c['patchH'] = patch_lch(lab, patch)
            if cam and not is_cam: c['patchdE'] = round(float(deltaE_ciede2000(v[None], patch_lch(camlab, patch)[0][None])[0]), 1)
        if 'detail' in cfgm: c['detail'] = detail_of(mlab)
        if 'flatL' in cfgm and flat: c['flatL'], c['flatC'] = flat_of(mlab, flat)
        return c
    def matched_to_ours(img, V):
        L = lin(img).mean(axis=2); m = V & (oursL > 0) & (L > 0)
        k = np.median(oursL[m]) / max(np.median(L[m]), 1e-6); return enc(lin(img) * k)
    cols['ours'] = column(ours, np.ones((N, N), bool), ours)
    tiles['ours'] = ours
    for kind, (img, V) in regs.items():
        mt = matched_to_ours(img, V); cols[kind] = column(img, V, mt, kind == 'cam'); tiles[kind] = mt
    if neural_on and cfg.get('noise') and 'lr' in regs:
        nimg = neural_crop(name, regs['lr'][0], ours, N, outroot)
        if nimg is not None:
            cols['neural'] = column(nimg, np.ones((N, N), bool), nimg); tiles['neural'] = nimg
            if cam: cols['neural']['dE_mean'], cols['neural']['dE_p90'] = blocks_dE(nimg, cam[0], cam[1]) if 'dE' in cfgm else (None, None)
    if patch or flat:   # draw the rectangles on our tile of the sheet
        t = ours.copy()
        for r, col in ((patch, (1, 1, 0)), (flat, (0, 1, 1))):
            if r: cv2.rectangle(t, (r[0], r[1]), (r[2], r[3]), col, 1)
        tiles['ours'] = t
    order = ['ours', 'cam', 'dt', 'dts', 'rt', 'rth', 'lr', 'neural']
    names = {'ours': 'ours (this tree)', 'cam': 'camera JPEG', 'dt': 'darktable filmic', 'dts': 'darktable sigmoid', 'rt': 'RawTherapee', 'rth': 'RawTherapee ISO High', 'lr': 'LibRaw', 'neural': 'neural SCUNet'}
    ks = [k for k in order if k in tiles]
    sheet([tiles[k] for k in ks], [names[k] for k in ks], os.path.join(dirn, f'{name}.sheet.png'), cols=4, title=f'{name}  1:1, references exposure-matched to ours')
    return {'case': name, 'columns': cols, 'note': '; '.join(notes), 'patch': patch, 'flat': flat}


# ---------------------------------------------------------------- the studio ground-truth pair (noise2/n2.py, score.py)
def load_dump(base):
    j = json.load(open(base + '.json')); r = j['rect']
    w = np.fromfile(base + '.bin', dtype=np.uint32).reshape(r['h'], r['w'], 2)
    return np.stack([w[..., 0] & 65535, w[..., 0] >> 16, w[..., 1] & 65535], -1).astype(np.float32) / 65535, j

def view(rgb, meta, gain=1.0):
    """camera RGB (not white balanced) -> sRGB 0..1: white balance, camera to XYZ (D65), XYZ to sRGB, gain, gamma (noise2/n2.py)"""
    wb = np.array(meta['wb'][:3], np.float32); wb = wb / wb[1]
    M = np.array(meta['xyzToCamD65'], np.float32).reshape(3, 3)
    X2R = np.array([[3.2406, -1.5372, -0.4986], [-0.9689, 1.8758, 0.0415], [0.0557, -0.2040, 1.0570]], np.float32)
    r2c = M @ np.linalg.inv(X2R); r2c /= r2c.sum(1, keepdims=True)
    x = np.clip((rgb * wb) @ np.linalg.inv(r2c).T * gain, 0, 1)
    return np.where(x <= 0.0031308, 12.92 * x, 1.055 * x ** (1 / 2.4) - 0.055)

class Truth:
    def __init__(s, base, scale):
        t, j = load_dump(base); s.meta = j['meta']; s.rgb = t * scale
        Y = s.rgb[..., 1]; s.gain = 0.75 / max(np.percentile(Y, 99.5), 1e-4)
        s.view = lambda rgb: view(rgb, s.meta, s.gain)
        s.lab = labof(s.view(s.rgb)); L = s.lab[..., 0]
        s.bp = L - cv2.GaussianBlur(L, (0, 0), 2.0)
        act = cv2.GaussianBlur(np.abs(s.bp), (0, 0), 6)
        s.tex = act > np.quantile(act, 0.6); s.flat = act < np.quantile(act, 0.2)
        s.flat = cv2.erode(s.flat.astype(np.uint8), np.ones((9, 9))) > 0
    def score_srgb(s, v, c=24):
        o = labof(v); sl = (slice(c, -c), slice(c, -c))
        L, Lt = o[..., 0][sl], s.lab[..., 0][sl]; bp = (o[..., 0] - cv2.GaussianBlur(o[..., 0], (0, 0), 2.0))[sl]; tb = s.bp[sl]
        tex, flat = s.tex[sl], s.flat[sl]
        beta = float((bp[tex] * tb[tex]).mean() / (tb[tex] ** 2).mean()); corr = float(np.corrcoef(bp[tex], tb[tex])[0, 1])
        hp = (o - cv2.GaussianBlur(o, (0, 0), 6))[sl]
        dC = np.hypot(o[..., 1][sl] - s.lab[..., 1][sl], o[..., 2][sl] - s.lab[..., 2][sl])
        return dict(kept=round(beta, 3), corr=round(corr, 3), flatL=round(float(hp[..., 0][flat].std()), 2), flatC=round(float(np.hypot(hp[..., 1][flat], hp[..., 2][flat]).mean()), 2),
                    rmseL=round(float(np.sqrt(((L - Lt) ** 2).mean())), 2), rmseC=round(float(np.sqrt((dC ** 2).mean())), 2))

def score_pair(name, cfg, head, dirn, outroot, neural_on):
    base = os.path.join(outroot, 'ref-truth', name)
    if not (os.path.exists(base + '.truth.json') and os.path.exists(os.path.join(dirn, f'{name}.detail.json'))):
        return {'case': name, 'columns': {}, 'note': 'no truth dump or no render'}
    T = Truth(base + '.truth', cfg['truthScale']); cols = {}; tiles = {}
    ours, _ = load_dump(os.path.join(dirn, f'{name}.detail')); v_ours = T.view(ours)
    cols['ours'] = T.score_srgb(v_ours); tiles['ours'] = v_ours
    if os.path.exists(base + '.noNR.json'):
        n, _ = load_dump(base + '.noNR'); v_n = T.view(n); cols['noNR'] = T.score_srgb(v_n); tiles['noNR'] = v_n
        if neural_on:
            nv = neural_array(name, v_n, outroot)
            if nv is not None: cols['neural'] = T.score_srgb(nv); tiles['neural'] = nv
    cols['truth'] = {'flatL': None}
    tt = T.view(T.rgb); tiles['truth'] = tt
    cols['truth'] = T.score_srgb(tt)
    # sheet: central 360 px of each, side by side
    ks = [k for k in ('truth', 'noNR', 'ours', 'neural') if k in tiles]; h, w = tiles['ours'].shape[:2]; c = 180
    cc = lambda t: t[h // 2 - c:h // 2 + c, w // 2 - c:w // 2 + c]
    sheet([cc(tiles[k]) for k in ks], [{'truth': 'ISO 400 truth', 'noNR': 'ours, no NR', 'ours': 'ours (this tree)', 'neural': 'neural SCUNet'}[k] for k in ks], os.path.join(dirn, f'{name}.sheet.png'), cols=4, title=f'{name} centre 360 px, one view and gain')
    return {'case': name, 'columns': cols, 'note': 'scored on detail.l0 (noise reduction alone), simple sRGB view'}


# ---------------------------------------------------------------- neural reference (SCUNet, CPU)
_net = None
def net(outroot):
    global _net
    if _net is not None: return _net
    try:
        import torch, importlib.util
        src = os.path.join(outroot, 'neural-src')
        txt = open(os.path.join(src, 'network_scunet.py')).read().replace('from thop import profile', '')
        spec = importlib.util.spec_from_loader('scunet', loader=None); mod = importlib.util.module_from_spec(spec); exec(compile(txt, 'network_scunet.py', 'exec'), mod.__dict__)
        m = mod.SCUNet(in_nc=3, config=[4, 4, 4, 4, 4, 4, 4], dim=64); m.load_state_dict(torch.load(os.path.join(src, 'scunet_color_real_psnr.pth'), map_location='cpu'), strict=True); m.eval()
        torch.set_num_threads(int(os.environ.get('TH_THREADS', '2'))); _net = (torch, m)
    except Exception as e:
        print(f'neural reference unavailable: {type(e).__name__}: {e}', file=sys.stderr); _net = False
    return _net

def neural_array(name, srgb, outroot):
    """SCUNet colour-real-noise denoiser on an sRGB 0..1 image; cached (a plain demosaiced render: one run per case, kept)."""
    cache = os.path.join(outroot, 'ref-neural', f'{name}.npy')
    if os.path.exists(cache): return np.load(cache).astype(np.float32)
    n = net(outroot)
    if not n: return None
    torch, m = n; h, w = srgb.shape[:2]; ph, pw = (-h) % 64, (-w) % 64
    x = torch.from_numpy(np.pad(np.clip(srgb, 0, 1), ((0, ph), (0, pw), (0, 0)), mode='reflect').transpose(2, 0, 1)[None].copy()).float()
    with torch.no_grad(): y = m(x)[0].numpy().transpose(1, 2, 0)[:h, :w]
    y = np.clip(y, 0, 1).astype(np.float32); os.makedirs(os.path.dirname(cache), exist_ok=True); np.save(cache, y.astype(np.float16)); return y

def neural_crop(name, lr_crop, ours, N, outroot):
    """Input = the LibRaw render (registered to our crop, exposure gain fixed at the first run and kept with the cache)."""
    cache = os.path.join(outroot, 'ref-neural', f'{name}.npy'); gj = os.path.join(outroot, 'ref-neural', f'{name}.json')
    if os.path.exists(cache): return np.load(cache).astype(np.float32)
    L = lin(lr_crop).mean(axis=2); oL = lin(ours).mean(axis=2); m = (L > 0) & (oL > 0); k = float(np.median(oL[m]) / max(np.median(L[m]), 1e-6))
    os.makedirs(os.path.dirname(cache), exist_ok=True); json.dump({'gain': k, 'input': 'LibRaw -q3 -w -o1, BT.709 curve undone, linear gain, sRGB encoded'}, open(gj, 'w'))
    return neural_array(name, enc(lin(lr_crop) * k), outroot)


def pick(name, cfg, head, refdir, truth, dirn, B=64):
    """Suggest the flat/patch rectangle of a case from a REFERENCE render (LibRaw, else camera JPEG), never from ours: the
    B x B block of the crop with the least fine-band activity whose L* is in cases.json pickL (default 8..90). Paste the result into cases.json."""
    N = cfg['size']; ours = f32(np.asarray(cv2.imread(os.path.join(dirn, f'{name}.png'))[..., ::-1])); ours = np.ascontiguousarray(rot_up(ours, head['orientation']))
    fw, fh = head['frame']; sx, sy = head['sensorXY']; sx += N / 2; sy += N / 2; o = head['orientation']
    cx, cy = {'Rotate270': (sy, fw - 1 - sx), 'Rotate90': (fh - 1 - sy, sx), 'Rotate180': (fw - 1 - sx, fh - 1 - sy)}.get(o, (sx, sy))
    dw, dh = (fh, fw) if o in ('Rotate270', 'Rotate90') else (fw, fh)
    for kind in ('lr', 'cam'):
        img = find_ref(kind, refdir, cfg['ref'], truth, cfg['raf'])
        if img is None: continue
        sc = max(img.shape[:2]) / max(dw, dh); out, V, q = register(ours, img, cx * sc, cy * sc, sc)
        if out is None: continue
        if kind == 'lr': out = enc(bt709lin(out))
        lo, hi = cfg.get('pickL', [8, 90]); lab = labof(out); L = lab[..., 0]; act = cv2.GaussianBlur(np.abs(L - cv2.GaussianBlur(L, (0, 0), 2)), (0, 0), 6); best = None
        for y in range(16, N - B - 16, 8):
            for x in range(16, N - B - 16, 8):
                m = L[y:y + B, x:x + B].mean()
                if lo < m < hi and V[y:y + B, x:x + B].all() and (best is None or act[y:y + B, x:x + B].mean() < best[0]): best = (act[y:y + B, x:x + B].mean(), x, y, m)
        if best: return {'from': kind, 'rect': [best[1], best[2], best[1] + B, best[2] + B], 'L': round(float(best[3]), 1)}

def main():
    a = sys.argv[1:]
    val_flags = ('--cases', '--extra-cases', '--dir', '--truth', '--ref', '--out-root')
    g = lambda k, d=None: a[a.index('--' + k) + 1] if '--' + k in a else d
    def load_cfg():
        cfg = json.load(open(g('cases')))
        ex = g('extra-cases')
        if ex and os.path.exists(ex): cfg['cases'].update(json.load(open(ex)).get('cases', {}))
        return cfg
    if a and a[0] == 'pick':
        CFG = load_cfg()
        for n in [x for i, x in enumerate(a) if i > 0 and not x.startswith('--') and a[i - 1] not in val_flags]:
            c = {**CFG['defaults'], **CFG['cases'][n]}; print(n, json.dumps(pick(n, c, json.load(open(os.path.join(g('dir'), n + '.json'))), g('ref'), g('truth'), g('dir'))))
        return
    if not a or a[0] != 'score': print(__doc__); sys.exit(2)
    dirn, truth, refdir, outroot = g('dir'), g('truth'), g('ref'), g('out-root')
    CFG = load_cfg(); names = [x for i, x in enumerate(a) if i > 0 and not x.startswith('--') and a[i - 1] not in val_flags]
    for n in names:
        c = {**CFG['defaults'], **CFG['cases'][n]}; hf = os.path.join(dirn, f'{n}.json')
        if not os.path.exists(hf): print(f'{n}: no render, not scored', file=sys.stderr); continue
        head = json.load(open(hf))
        res = score_pair(n, c, head, dirn, outroot, '--no-neural' not in a) if c.get('type') == 'pair' else score_crop(n, c, head, a, refdir, truth, outroot, dirn, '--no-neural' not in a)
        json.dump(res, open(os.path.join(dirn, f'{n}.metrics.json'), 'w'), indent=1)
        print(f'{n}: ' + ', '.join(f"{k} {len(v)}" for k, v in res['columns'].items()), file=sys.stderr)

if __name__ == '__main__': main()
