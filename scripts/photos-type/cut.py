#!/usr/bin/env python3
# Photos' own lettering (the owner, 2027-01-02: cut letters as engraved on a camera): every letter a few straight strokes,
# its corners taken off at 45 degrees, stroked with one square cutter. Four weights, each a few kB, committed: the letters
# are ours. 200 for one large number, 300 for titles, 500 for everything else, 700 for a mark on a photo.
#   python3 -I scripts/photos-type/cut.py frontend/photos/ui/fonts     needs fonttools, brotli and skia-pathops
import math, sys
import pathops
from pathops import Path, LineCap, LineJoin
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.cu2quPen import Cu2QuPen
CAP, XH, ASC, DSC = 700, 520, 740, -190

def build(name, style, s, K, out, wght):
    b, c, x, m, d, a = s/2, CAP-s/2, XH-s/2, CAP/2, DSC+s/2, ASC-s/2
    hm = (x+b)/2
    R = 92   # the corner's cut
    rd = style != 'cut'; small = 26 if style == 'round' else 0
    def corner(path, p, q, n, r):
        """points where the corner at q starts and ends"""
        u = (p[0]-q[0], p[1]-q[1]); v = (n[0]-q[0], n[1]-q[1])
        lu, lv = math.hypot(*u), math.hypot(*v); u = (u[0]/lu, u[1]/lu); v = (v[0]/lv, v[1]/lv)
        th = math.acos(max(-1, min(1, u[0]*v[0]+u[1]*v[1])))
        if r <= 0 or th > 3.1: return None
        t = r/math.tan(th/2); t = min(t, lu*.5, lv*.5); r = t*math.tan(th/2); phi = math.pi-th
        A = (q[0]+u[0]*t, q[1]+u[1]*t); B = (q[0]+v[0]*t, q[1]+v[1]*t); k = 4/3*math.tan(phi/4)*r
        return A, (A[0]-u[0]*k, A[1]-u[1]*k), (B[0]-v[0]*k, B[1]-v[1]*k), B
    def P(pen, pts, closed=False, r=None):
        r = R if r is None else r
        pts = [(p[0], p[1], p[2] if len(p) > 2 else r) for p in pts]; n = len(pts); seq = []
        for i, q in enumerate(pts):
            if not closed and i in (0, n-1): seq.append((q,)); continue
            k = corner(pen, pts[i-1], q, pts[(i+1) % n], q[2]); seq.append(k or (q,))
        first = True
        for k in seq:
            (pen.moveTo if first else pen.lineTo)(k[0][:2])
            if len(k) == 4:
                if rd: pen.curveTo(k[1], k[2], k[3])
                else: pen.lineTo(k[3])
            first = False
        (pen.closePath if closed else pen.endPath)()
    G = {}
    def g(ch, w, *strokes, dots=(), adv=None, lsb=None): G[ch] = (w*K, strokes, dots, adv, lsb)
    o = lambda *p: (p, False); q = lambda *p: (p, True)
    # capitals: x in parts of the width, y in units
    t = 150
    g('A', 330, o((0,b),(.43,c,small),(.57,c,small),(1,b)), o((.17,205),(.83,205)))
    g('B', 285, q((0,m+12,0),(0,c,0),(.93,c),(.93,m+12)), q((0,b,0),(0,m+12,0),(1,m+12),(1,b)))
    g('C', 285, o((1,c-t),(1,c),(0,c),(0,b),(1,b),(1,b+t)))
    g('D', 295, q((0,b,0),(0,c,0),(1,c,R*1.35),(1,b,R*1.35)))
    g('E', 250, o((1,c),(0,c,0),(0,b,0),(1,b)), o((0,m+8),(.84,m+8)))
    g('F', 245, o((1,c),(0,c,0),(0,b)), o((0,m-8),(.84,m-8)))
    g('G', 290, o((1,c-t+20),(1,c),(0,c),(0,b),(1,b),(1,m-15,0),(.52,m-15)))
    g('H', 290, o((0,b),(0,c)), o((1,b),(1,c)), o((0,m+5),(1,m+5)))
    g('I', 0, o((0,b),(0,c)))
    g('J', 240, o((1,c),(1,b),(0,b),(0,b+t)))
    g('K', 290, o((0,b),(0,c)), o((1,c),(.3,m+5,0),(1,b)), o((0,m+5),(.3,m+5)))
    g('L', 235, o((0,c),(0,b,0),(1,b)))
    g('M', 370, o((0,b),(0,c,0),(.5,c-350,0),(1,c,0),(1,b)))
    g('N', 300, o((0,b),(0,c,0),(1,b,0),(1,c)))
    g('O', 300, q((0,b),(0,c),(1,c),(1,b)))
    g('P', 285, o((0,b),(0,c,0),(1,c),(1,m-25),(0,m-25)))
    g('Q', 300, q((0,b),(0,c),(1,c),(1,b)), o((.56,b+150),(1.06,b-22)))
    g('R', 285, o((0,b),(0,c,0),(1,c),(1,m-10),(0,m-10)), o((.5,m-10),(1,b)))
    g('S', 280, o((1,c-t+15),(1,c),(0,c),(0,m+5),(1,m+5),(1,b),(0,b),(0,b+t-15)))
    g('T', 290, o((0,c),(1,c)), o((.5,b),(.5,c)))
    g('U', 290, o((0,c),(0,b),(1,b),(1,c)))
    g('V', 320, o((0,c),(.44,b,small),(.56,b,small),(1,c)))
    g('W', 480, o((0,c),(.25,b,small),(.5,c-170,small),(.75,b,small),(1,c)))
    g('X', 310, o((0,b),(1,c)), o((0,c),(1,b)))
    g('Y', 310, o((0,c),(.5,m-20,0),(1,c)), o((.5,b),(.5,m-20)))
    g('Z', 280, o((0,c),(1,c,0),(0,b,0),(1,b)))
    # figures, all one width
    W = 275; A = W*K+s+74
    fig = lambda ch, *st: g(ch, W, *st, adv=A)
    fig('0', q((0,b),(0,c),(1,c),(1,b)))
    fig('1', o((.1,c-118),(.56,c,0 if style=='round' else 44),(.56,b)))
    fig('2', o((0,c-t),(0,c),(1,c),(1,m+35),(0,b,0),(1,b)))
    fig('3', o((0,c),(1,c,0),(.42,m+52,0),(1,m+52),(1,b),(0,b),(0,b+t-25)))
    fig('4', o((.6,c),(0,b+165,0),(1,b+165)), o((.72,m+25),(.72,b)))
    fig('5', o((.97,c),(.04,c,0),(.04,m+45,0),(1,m+45),(1,b),(0,b),(0,b+t-25)))
    fig('6', o((.74,c),(0,m+10,60),(0,b),(1,b),(1,m+38),(.05,m+38)))
    fig('7', o((0,c),(1,c,0),(.32,b)))
    fig('8', q((.06,m+14),(.06,c),(.94,c),(.94,m+14)), q((0,b),(0,m+14),(1,m+14),(1,b)))
    fig('9', o((.26,b),(1,m-10,60),(1,c),(0,c),(0,m-38),(.95,m-38)))
    # small letters
    w = 238; u = 105
    g('a', w, o((.06,x),(1,x),(1,b)), o((1,hm+22),(0,hm+22,R*.8),(0,b,R*.8),(1,b)))
    g('b', w, o((0,a),(0,b)), o((0,x),(1,x),(1,b),(0,b)))
    g('c', w-14, o((1,x-u),(1,x),(0,x),(0,b),(1,b),(1,b+u)))
    g('d', w, o((1,a),(1,b)), o((1,x),(0,x),(0,b),(1,b)))
    g('e', w, o((0,hm-6),(1,hm-6,0),(1,x),(0,x),(0,b),(.94,b)))
    g('f', 150, o((1,a),(.2,a),(.2,b)), o((-.18,x),(.95,x)), lsb=34)
    g('g', w, o((1,b),(0,b),(0,x),(1,x,0),(1,d),(.06,d)))
    g('h', w, o((0,a),(0,b)), o((0,x),(1,x),(1,b)))
    g('i', 0, o((0,x),(0,b)), dots=((0,a-4),))
    g('j', 95, o((1,x),(1,d),(0,d)), dots=((1,a-4),), lsb=-60)
    g('k', w-10, o((0,a),(0,b)), o((1,x),(.28,hm-4,0),(1,b)), o((0,hm-4),(.28,hm-4)))
    g('l', 75, o((0,a),(0,b,R*.7),(1,b)))
    g('m', 400, o((0,x),(0,b)), o((0,x),(1,x),(1,b)), o((.5,x),(.5,b)))
    g('n', w, o((0,x),(0,b)), o((0,x),(1,x),(1,b)))
    g('o', w, q((0,b),(0,x),(1,x),(1,b)))
    g('p', w, o((0,x),(0,d)), o((0,x),(1,x),(1,b),(0,b)))
    g('q', w, o((1,x),(1,d)), o((1,x),(0,x),(0,b),(1,b)))
    g('r', 150, o((0,b),(0,x)), o((0,x),(1,x)) , )
    g('s', w-24, o((.97,x),(0,x,R*.8),(0,hm,R*.8),(1,hm,R*.8),(1,b,R*.8),(.03,b)))
    g('t', 150, o((.2,c),(.2,b),(1,b)), o((-.18,x),(.95,x)), lsb=34)
    g('u', w, o((0,x),(0,b),(1,b)), o((1,x),(1,b)))
    g('v', 260, o((0,x),(.43,b,small),(.57,b,small),(1,x)))
    g('w', 400, o((0,x),(.25,b,small),(.5,x-95,small),(.75,b,small),(1,x)))
    g('x', 250, o((0,b),(1,x)), o((0,x),(1,b)))
    g('y', w, o((0,x),(0,b),(1,b)), o((1,x),(1,d),(.06,d)))
    g('z', w-14, o((0,x),(1,x,0),(0,b,0),(1,b)))
    # the rest
    g('.', 0, dots=((0,b),)); g(',', 40, o((1,b+8),(0,b-110))); g(':', 0, dots=((0,b),(0,x-20))); g("'", 0, o((0,a),(0,a-120)))
    g('-', 170, o((0,hm+20),(1,hm+20))); g('–', 300, o((0,hm+20),(1,hm+20)))
    sign = lambda ch, *st: g(ch, 235, *st, adv=A)
    sign('+', o((0,m),(1,m)), o((.5,m-.5*235*K),(.5,m+.5*235*K))); sign('−', o((0,m),(1,m)))
    g('/', 220, o((0,b-50),(1,c+40))); g('(', 90, o((1,c+50),(0,c+50),(0,b-60),(1,b-60))); g(')', 90, o((0,c+50),(1,c+50),(1,b-60),(0,b-60)))
    g('[', 90, o((1,c+50),(0,c+50,0),(0,b-60,0),(1,b-60))); g(']', 90, o((0,c+50),(1,c+50,0),(1,b-60,0),(0,b-60)))
    g('%', 380, q((0,c-210,50),(0,c,50),(.36,c,50),(.36,c-210,50)), q((.64,b,50),(.64,b+210,50),(1,b+210,50),(1,b,50)), o((.84,c),(.16,b)))
    g('?', 250, o((0,c-t),(0,c),(1,c),(1,m+20),(.46,m-20,50),(.46,b+190)), dots=((.46,b),)); g('!', 0, o((0,c),(0,b+200)), dots=((0,b),))
    g('&', 330, o((1,b),(.16,c-150),(.16,c,R*.8),(.72,c,R*.8),(.72,c-170,R*.8),(0,m-80),(0,b),(.72,b),(1,m-60)))
    g('·', 0, dots=((0,m-10),)); g('×', 190, o((0,hm-75),(1,hm+115)), o((0,hm+115),(1,hm-75))); g('°', 130, q((0,c-130,60),(0,c,60),(1,c,60),(1,c-130,60)))
    g('’', 0, o((0,a),(0,a-120))); g('“', 105, o((0,a),(0,a-120)), o((1,a),(1,a-120))); g('”', 105, o((0,a),(0,a-120)), o((1,a),(1,a-120)))
    g('…', 250, dots=((0,b),(.5,b),(1,b))); g('•', 0, dots=((0,hm+20),)); g('|', 0, o((0,a+30),(0,d+20))); g('_', 260, o((0,b-90),(1,b-90))); g('=', 200, o((0,hm+70),(1,hm+70)), o((0,hm-50),(1,hm-50)))
    g('"', 105, o((0,a),(0,a-120)), o((1,a),(1,a-120))); g(';', 40, o((1,b+8),(0,b-110)), dots=((1,x-20),)); g('#', 260, o((.3,c),(.2,b)), o((.8,c),(.7,b)), o((0,m+95),(1,m+95)), o((0,m-95),(1,m-95)))
    g('*', 190, o((.5,c),(.5,c-210)), o((0,c-52),(1,c-158)), o((1,c-52),(0,c-158))); g('@', 400, o((.72,hm+110),(.34,hm+110),(.34,b+120),(.72,b+120),(.72,hm+110,0),(.72,b+120,40),(1,b+120),(1,x+60),(0,x+60),(0,b-40),(.9,b-40)))
    g('<', 190, o((1,hm+150),(0,hm+20,0),(1,hm-110))); g('>', 190, o((0,hm+150),(1,hm+20,0),(0,hm-110))); g('‹', 110, o((1,hm+110),(0,hm+10,0),(1,hm-90))); g('›', 110, o((0,hm+110),(1,hm+10,0),(0,hm-90)))
    g('→', 330, o((0,hm+20),(1,hm+20)), o((.66,hm+140),(1,hm+20,0),(.66,hm-100))); g('←', 330, o((0,hm+20),(1,hm+20)), o((.34,hm+140),(0,hm+20,0),(.34,hm-100)))
    g('↑', 240, o((.5,b),(.5,c)), o((0,c-150),(.5,c,0),(1,c-150))); g('↓', 240, o((.5,b),(.5,c)), o((0,b+150),(.5,b,0),(1,b+150)))
    g('—', 420, o((0,hm+20),(1,hm+20))); g('±', 235, o((0,m+40),(1,m+40)), o((.5,m-.5*235*K+60),(.5,m+.5*235*K+40)), o((0,b),(1,b)), adv=A)
    g('½', 400, o((0,c-60),(.12,c,10),(.12,m+20)), o((.84,c),(.16,b)), o((.62,m-70),(.62,m-20,50),(1,m-20,50),(1,m-150,50),(.62,b,0),(1,b)))
    g('⅓', 400, o((0,c-60),(.12,c,10),(.12,m+20)), o((.84,c),(.16,b)), o((.62,m-20),(1,m-20,50),(1,b,50),(.62,b)), o((.74,b+150),(1,b+150)))
    g('⅔', 430, o((0,c-60),(0,c,50),(.34,c,50),(.34,c-150,50),(0,m+30,0),(.34,m+30)), o((.84,c),(.16,b)), o((.66,m-20),(1,m-20,50),(1,b,50),(.66,b)), o((.78,b+150),(1,b+150)))
    g('²', 120, o((0,c-40),(0,c,40),(1,c,40),(1,c-110,40),(0,c-230,0),(1,c-230))); g('ƒ', 190, o((1.1,a),(.55,a),(.3,d),(-.25,d)), o((-.05,x-60),(1,x-60)))
    g('é', w, o((0,hm-6),(1,hm-6,0),(1,x),(0,x),(0,b),(.94,b)), o((.4,a-70),(.75,a+20))); g('è', w, o((0,hm-6),(1,hm-6,0),(1,x),(0,x),(0,b),(.94,b)), o((.6,a-70),(.25,a+20)))
    g('ö', w, q((0,b),(0,x),(1,x),(1,b)), dots=((.1,a-20),(.9,a-20))); g('ü', w, o((0,x),(0,b),(1,b)), o((1,x),(1,b)), dots=((.1,a-20),(.9,a-20))); g('ä', w, o((.06,x),(1,x),(1,b)), o((1,hm+22),(0,hm+22,R*.8),(0,b,R*.8),(1,b)), dots=((.1,a-20),(.9,a-20)))
    g('ñ', w, o((0,x),(0,b)), o((0,x),(1,x),(1,b)), o((.1,a-40),(.3,a,20),(.7,a-50,20),(.9,a-10))); g('Δ', 320, q((0,b,0),(.5,c,0),(1,b,0))); g('≈', 230, o((0,hm+60),(.25,hm+110,20),(.75,hm+50,20),(1,hm+100)), o((0,hm-60),(.25,hm-10,20),(.75,hm-70,20),(1,hm-20)))
    names = {' ': 'space'}; order = ['.notdef', 'space']; glyphs = {}; metrics = {'.notdef': (400, 0), 'space': (int(190*K+s*.3), 0)}; cmap = {32: 'space', 160: 'space'}
    e = TTGlyphPen(None); glyphs['.notdef'] = e.glyph(); glyphs['space'] = TTGlyphPen(None).glyph()
    for ch, (wd, strokes, dots, adv, lsb) in G.items():
        nm = 'u%04X' % ord(ch); L = (s/2+38) if lsb is None else lsb+s/2; aw = adv or wd+L+s/2+38
        if adv: L = (adv-wd)/2
        path = Path()
        for pts, closed in strokes:
            p = Path(); P(p.getPen(), [(L+k[0]*wd, *k[1:]) for k in pts], closed)
            if style == 'round': p.stroke(s, LineCap.ROUND_CAP, LineJoin.ROUND_JOIN, 4)
            else: p.stroke(s, LineCap.SQUARE_CAP, LineJoin.MITER_JOIN, 3)
            p.convertConicsToQuads(); path.addPath(p) if hasattr(path, 'addPath') else p.draw(path.getPen())
        for dx, dy in dots:
            cx, cy, r = L+dx*wd, dy, s*.56; pen = path.getPen(); k = .5523*r
            if style == 'round':
                pen.moveTo((cx+r,cy)); pen.curveTo((cx+r,cy+k),(cx+k,cy+r),(cx,cy+r)); pen.curveTo((cx-k,cy+r),(cx-r,cy+k),(cx-r,cy)); pen.curveTo((cx-r,cy-k),(cx-k,cy-r),(cx,cy-r)); pen.curveTo((cx+k,cy-r),(cx+r,cy-k),(cx+r,cy)); pen.closePath()
            else: pen.moveTo((cx-r,cy-r)); pen.lineTo((cx-r,cy+r)); pen.lineTo((cx+r,cy+r)); pen.lineTo((cx+r,cy-r)); pen.closePath()
        path.simplify(fix_winding=True, keep_starting_points=False)
        tp = TTGlyphPen(None); path.draw(Cu2QuPen(tp, 1.0, reverse_direction=True)); gl = tp.glyph(); glyphs[nm] = gl
        order.append(nm); cmap[ord(ch)] = nm; gl.recalcBounds(None) if gl.numberOfContours else None
        metrics[nm] = (round(aw), getattr(gl, 'xMin', 0) or 0)
    cmap[0x2D] = cmap[ord('-')]; 
    fb = FontBuilder(1000, isTTF=True); fb.setupGlyphOrder(order); fb.setupCharacterMap(cmap); fb.setupGlyf(glyphs); fb.setupHorizontalMetrics(metrics)
    fb.setupHorizontalHeader(ascent=920, descent=-250); fb.setupNameTable({'familyName': name, 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=920, sTypoDescender=-250, sTypoLineGap=0, usWinAscent=960, usWinDescent=280, sCapHeight=CAP, sxHeight=XH, usWeightClass=wght); fb.setupPost()
    fb.font.flavor = 'woff2'; fb.save(out)
if __name__ == '__main__':
    to = sys.argv[1] if len(sys.argv) > 1 else 'frontend/photos/ui/fonts'
    for w, line, k in ((200, 34, .97), (300, 52, .98), (500, 71, .99), (700, 94, 1.0)):
        build('Photos', 'cut', line, k, f'{to}/photos-{w}.woff2', w)
