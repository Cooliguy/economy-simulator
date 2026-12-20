"""
Draws the RE:R starter shirts and pants (585 x 559 clothing templates) and t-shirts (square pictures for the front
of the torso) into ../ (run: python3 make_clothing.py). Every design is original.

Template panels (x, y, w, h), as the game maps them onto the body (the figure faces -Z, +X is its right):
  torso:      front 231,74,128,128  back 427,74,128,128  right 165,74,64,128  left 361,74,64,128
              top 231,8,128,64  bottom 231,204,128,64
  right limb: front 217,355,64,128  back 85,355,64,128  outer 151,355,64,128  inner 19,355,64,128
              top 217,289,64,64  bottom 217,485,64,64
  left limb:  front 308,355,64,128  back 440,355,64,128  outer 374,355,64,128  inner 506,355,64,128
              top 308,289,64,64  bottom 308,485,64,64
Shirts cover the torso and the arms; pants cover the torso (worn under a shirt) and the legs.
"""
import math
import os
import random
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W, H = 585, 559
TORSO = dict(front=(231, 74, 128, 128), back=(427, 74, 128, 128), right=(165, 74, 64, 128), left=(361, 74, 64, 128),
             top=(231, 8, 128, 64), bottom=(231, 204, 128, 64))
RLIMB = dict(front=(217, 355, 64, 128), back=(85, 355, 64, 128), outer=(151, 355, 64, 128), inner=(19, 355, 64, 128),
             top=(217, 289, 64, 64), bottom=(217, 485, 64, 64))
LLIMB = dict(front=(308, 355, 64, 128), back=(440, 355, 64, 128), outer=(374, 355, 64, 128), inner=(506, 355, 64, 128),
             top=(308, 289, 64, 64), bottom=(308, 485, 64, 64))
LIMB_SIDES = ('front', 'back', 'outer', 'inner')


def rgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) + (255,)


def shade(c, k):
    return tuple(max(0, min(255, int(v * k))) for v in c[:3]) + (255,)


class Sheet:
    def __init__(self, seed):
        self.img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        self.d = ImageDraw.Draw(self.img)
        self.rng = random.Random(seed)

    def fill(self, box, color):
        x, y, w, h = box
        self.d.rectangle([x, y, x + w - 1, y + h - 1], fill=color)

    def cloth(self, box, color, noise=10):
        """A panel of fabric: the colour with a little grain."""
        self.fill(box, color)
        x, y, w, h = box
        for _ in range(w * h // 6):
            px, py = x + self.rng.randrange(w), y + self.rng.randrange(h)
            k = 1 + self.rng.uniform(-noise, noise) / 100
            self.d.point((px, py), fill=shade(color, k))

    def rect(self, box, rel, color):
        """A rectangle inside a panel, rel = (x, y, w, h) as fractions of the panel."""
        x, y, w, h = box
        rx, ry, rw, rh = rel
        self.d.rectangle([x + rx * w, y + ry * h, x + (rx + rw) * w - 1, y + (ry + rh) * h - 1], fill=color)

    def line(self, box, pts, color, width=2):
        x, y, w, h = box
        self.d.line([(x + px * w, y + py * h) for px, py in pts], fill=color, width=width)

    def poly(self, box, pts, color):
        x, y, w, h = box
        self.d.polygon([(x + px * w, y + py * h) for px, py in pts], fill=color)

    def ell(self, box, rel, color):
        x, y, w, h = box
        cx, cy, rx, ry = rel
        self.d.ellipse([x + (cx - rx) * w, y + (cy - ry) * h, x + (cx + rx) * w, y + (cy + ry) * h], fill=color)

    def stripes(self, box, color, every, width, horizontal=True, offset=0):
        x, y, w, h = box
        if horizontal:
            for yy in range(y + offset, y + h, every):
                self.d.rectangle([x, yy, x + w - 1, min(y + h - 1, yy + width - 1)], fill=color)
        else:
            for xx in range(x + offset, x + w, every):
                self.d.rectangle([xx, y, min(x + w - 1, xx + width - 1), y + h - 1], fill=color)

    def save(self, name):
        self.img.save(os.path.join(OUT, name + '.png'))


def all_torso(s, fn):
    for k, b in TORSO.items():
        fn(k, b)


def all_limbs(s, fn):
    for side, limb in (('right', RLIMB), ('left', LLIMB)):
        for k, b in limb.items():
            fn(side, k, b)


# ----- shirts -----
SHIRTS = []
PANTS = []
TSHIRTS = []


def shirt(file, name, desc, price=None, tix=None, limited=None):
    def wrap(fn):
        SHIRTS.append(dict(type='Shirt', file=file, name=name, description=desc, price=price, priceTickets=tix, maxCopies=limited, draw=fn))
        return fn
    return wrap


def pants(file, name, desc, price=None, tix=None, limited=None):
    def wrap(fn):
        PANTS.append(dict(type='Pants', file=file, name=name, description=desc, price=price, priceTickets=tix, maxCopies=limited, draw=fn))
        return fn
    return wrap


def tshirt(file, name, desc, price=None, tix=None, limited=None):
    def wrap(fn):
        TSHIRTS.append(dict(type='TeeShirt', file=file, name=name, description=desc, price=price, priceTickets=tix, maxCopies=limited, draw=fn))
        return fn
    return wrap


def base_shirt(s, color, cuff=None, collar=None, short=False, skin=None):
    all_torso(s, lambda k, b: s.cloth(b, color))
    def limb(side, k, b):
        if k == 'top':
            s.cloth(b, color)
        elif k == 'bottom':
            s.cloth(b, cuff or shade(color, 0.85)) if not short else None
        else:
            s.cloth(b, color)
            if short:
                s.rect(b, (0, 0.4, 1, 0.6), (0, 0, 0, 0))
                s.rect(b, (0, 0.36, 1, 0.06), cuff or shade(color, 0.8))
            elif cuff:
                s.rect(b, (0, 0.9, 1, 0.1), cuff)
    all_limbs(s, limb)
    if collar:
        s.poly(TORSO['front'], [(0.32, 0), (0.5, 0.16), (0.68, 0), (0.6, 0), (0.5, 0.09), (0.4, 0)], collar)


@shirt('red-hoodie', 'Red Hoodie', 'A comfy red hoodie with a front pocket.', tix=30)
def _(s):
    c = rgb('#c4281c')
    base_shirt(s, c, cuff=shade(c, 0.75))
    f = TORSO['front']
    s.poly(f, [(0.18, 0.62), (0.82, 0.62), (0.9, 0.95), (0.1, 0.95)], shade(c, 0.85))
    s.line(f, [(0.18, 0.62), (0.82, 0.62)], shade(c, 0.6), 2)
    s.line(f, [(0.42, 0.04), (0.4, 0.32)], rgb('#eeeeee'), 2)
    s.line(f, [(0.58, 0.04), (0.6, 0.32)], rgb('#eeeeee'), 2)
    s.ell(f, (0.5, 0.02, 0.2, 0.08), shade(c, 0.7))
    s.rect(f, (0, 0.92, 1, 0.08), shade(c, 0.75))
    s.rect(TORSO['back'], (0.15, 0, 0.7, 0.18), shade(c, 0.85))
    for k in ('right', 'left', 'back'):
        s.rect(TORSO[k], (0, 0.92, 1, 0.08), shade(c, 0.75))


@shirt('blue-polo', 'Blue Polo', 'A neat polo shirt with a white collar.', tix=25)
def _(s):
    c = rgb('#2f5fb3')
    base_shirt(s, c, short=True, cuff=rgb('#ffffff'))
    f = TORSO['front']
    s.poly(f, [(0.28, 0), (0.5, 0.12), (0.72, 0), (0.75, 0.1), (0.5, 0.2), (0.25, 0.1)], rgb('#f2f2f2'))
    for y in (0.24, 0.34, 0.44):
        s.ell(f, (0.5, y, 0.025, 0.025), rgb('#f2f2f2'))
    s.rect(f, (0.65, 0.3, 0.14, 0.03), shade(c, 0.7))


@shirt('green-plaid', 'Green Plaid', 'A warm plaid shirt for chilly days.', tix=35)
def _(s):
    c = rgb('#2f7a3a')
    def plaid(b):
        s.cloth(b, c)
        x, y, w, h = b
        for i in range(0, w, 16):
            s.d.rectangle([x + i, y, x + i + 5, y + h - 1], fill=shade(c, 0.6))
        for j in range(0, h, 16):
            s.d.rectangle([x, y + j, x + w - 1, y + j + 5], fill=shade(c, 0.6))
        for i in range(8, w, 16):
            s.d.line([(x + i, y), (x + i, y + h - 1)], fill=rgb('#e0c341'), width=1)
        for j in range(8, h, 16):
            s.d.line([(x, y + j), (x + w - 1, y + j)], fill=rgb('#e0c341'), width=1)
    all_torso(s, lambda k, b: plaid(b))
    all_limbs(s, lambda side, k, b: plaid(b))
    f = TORSO['front']
    s.rect(f, (0.48, 0.1, 0.04, 0.9), shade(c, 0.45))
    for y in (0.25, 0.45, 0.65, 0.85):
        s.ell(f, (0.5, y, 0.025, 0.025), rgb('#ddd5c0'))


@shirt('leather-jacket', 'Leather Jacket', 'A black leather jacket over a white tee.', price=45)
def _(s):
    c = rgb('#1e1e1e')
    base_shirt(s, c, cuff=shade(c, 1.4))
    f = TORSO['front']
    s.poly(f, [(0.3, 0), (0.7, 0), (0.6, 1), (0.4, 1)], rgb('#f0f0f0'))
    s.poly(f, [(0.3, 0), (0.42, 0.35), (0.3, 0.3)], rgb('#3a3a3a'))
    s.poly(f, [(0.7, 0), (0.58, 0.35), (0.7, 0.3)], rgb('#3a3a3a'))
    s.line(f, [(0.39, 0.4), (0.39, 1)], rgb('#9a9a9a'), 2)
    s.rect(f, (0.08, 0.55, 0.18, 0.03), rgb('#9a9a9a'))
    s.rect(f, (0.74, 0.55, 0.18, 0.03), rgb('#9a9a9a'))


@shirt('sailor-stripes', 'Sailor Stripes', 'Navy and white stripes, ready to sail.', tix=30)
def _(s):
    def st(b):
        s.cloth(b, rgb('#f4f4f4'), 4)
        s.stripes(b, rgb('#1d2f6e'), 16, 7)
    all_torso(s, lambda k, b: st(b))
    all_limbs(s, lambda side, k, b: st(b))


@shirt('safety-vest', 'Safety Vest', 'Bright orange with shiny stripes. Safety first.', tix=40)
def _(s):
    grey = rgb('#5b5f66')
    base_shirt(s, grey, short=True)
    orange = rgb('#ff7a1a')
    for k in ('front', 'back', 'right', 'left'):
        b = TORSO[k]
        s.cloth(b, orange, 6)
        s.rect(b, (0, 0.55, 1, 0.08), rgb('#e8e8e8'))
        s.rect(b, (0, 0.75, 1, 0.08), rgb('#e8e8e8'))
    f = TORSO['front']
    s.poly(f, [(0.35, 0), (0.65, 0), (0.5, 0.25)], grey)


@shirt('space-suit', 'Space Suit Top', 'A white space suit with a control panel. Destination: the moon.', price=60)
def _(s):
    c = rgb('#e7e7ea')
    base_shirt(s, c, cuff=rgb('#d1495b'))
    f = TORSO['front']
    s.rect(f, (0.25, 0.3, 0.5, 0.35), rgb('#6d7480'))
    for i, col in enumerate(('#d1495b', '#f2c14e', '#4aa3df')):
        s.ell(f, (0.35 + i * 0.15, 0.42, 0.05, 0.05), rgb(col))
    s.rect(f, (0.32, 0.53, 0.36, 0.06), rgb('#4aa3df'))
    s.ell(f, (0.5, 0.0, 0.3, 0.12), rgb('#bfc2c8'))
    for k in ('back',):
        s.rect(TORSO[k], (0.2, 0.15, 0.6, 0.7), rgb('#bfc2c8'))
    def patch(side, k, b):
        if k == 'outer':
            s.rect(b, (0.2, 0.2, 0.6, 0.2), rgb('#4aa3df'))
    all_limbs(s, patch)


@shirt('tuxedo-top', 'Tuxedo', 'Black jacket, white shirt and a bow tie. Very fancy.', price=80)
def _(s):
    c = rgb('#151515')
    base_shirt(s, c, cuff=rgb('#f4f4f4'))
    f = TORSO['front']
    s.poly(f, [(0.28, 0), (0.72, 0), (0.56, 0.75), (0.44, 0.75)], rgb('#f7f7f7'))
    s.poly(f, [(0.36, 0.06), (0.5, 0.12), (0.36, 0.18)], rgb('#1a1a1a'))
    s.poly(f, [(0.64, 0.06), (0.5, 0.12), (0.64, 0.18)], rgb('#1a1a1a'))
    for y in (0.3, 0.45, 0.6):
        s.ell(f, (0.5, y, 0.02, 0.02), rgb('#1a1a1a'))
    s.ell(f, (0.32, 0.55, 0.025, 0.025), rgb('#444444'))


@shirt('camo-shirt', 'Camo Shirt', 'Hard to see in the woods.', tix=35)
def _(s):
    cols = [rgb('#4b5d33'), rgb('#6b7b45'), rgb('#3a3326'), rgb('#8a8455')]
    def camo(b):
        s.cloth(b, cols[0])
        x, y, w, h = b
        for _ in range(w * h // 180):
            cx, cy = x + s.rng.randrange(w), y + s.rng.randrange(h)
            r = s.rng.randint(5, 11)
            s.d.ellipse([max(x, cx - r), max(y, cy - r // 2), min(x + w - 1, cx + r), min(y + h - 1, cy + r // 2)], fill=s.rng.choice(cols[1:]))
    all_torso(s, lambda k, b: camo(b))
    all_limbs(s, lambda side, k, b: camo(b))


@shirt('jersey-7', 'Team Jersey', 'Lucky number 7.', price=30)
def _(s):
    c = rgb('#ffd200')
    base_shirt(s, c, short=True, cuff=rgb('#1b2a8f'))
    for k in ('front', 'back'):
        b = TORSO[k]
        x, y, w, h = b
        s.rect(b, (0, 0, 1, 0.06), rgb('#1b2a8f'))
        s.line(b, [(0.38, 0.3), (0.62, 0.3), (0.46, 0.78)], rgb('#1b2a8f'), 9)
    for k in ('right', 'left'):
        s.rect(TORSO[k], (0.4, 0, 0.2, 1), rgb('#1b2a8f'))


@shirt('cozy-sweater', 'Cozy Sweater', 'A knitted sweater with a snowflake pattern.', price=40)
def _(s):
    c = rgb('#7b2d26')
    def knit(b):
        s.cloth(b, c, 6)
        x, y, w, h = b
        for yy in range(y + 2, y + h, 4):
            s.d.line([(x, yy), (x + w - 1, yy)], fill=shade(c, 0.88))
    all_torso(s, lambda k, b: knit(b))
    all_limbs(s, lambda side, k, b: knit(b))
    for k in ('front', 'back'):
        b = TORSO[k]
        s.rect(b, (0, 0.3, 1, 0.14), rgb('#f1ece1'))
        x, y, w, h = b
        for i in range(8):
            cx, cy = x + 8 + i * 16, y + int(0.37 * h)
            s.d.line([(cx - 4, cy), (cx + 4, cy)], fill=c, width=2)
            s.d.line([(cx, cy - 4), (cx, cy + 4)], fill=c, width=2)
    def band(side, k, b):
        if k in LIMB_SIDES:
            s.rect(b, (0, 0.3, 1, 0.1), rgb('#f1ece1'))
    all_limbs(s, band)


# ----- pants -----
def base_pants(s, color, belt=rgb('#3b2a1a'), seams=None):
    for k in ('front', 'back', 'right', 'left', 'bottom'):
        s.cloth(TORSO[k], color)
    for k in ('front', 'back', 'right', 'left'):
        s.rect(TORSO[k], (0, 0.72, 1, 0.08), belt)
    all_limbs(s, lambda side, k, b: s.cloth(b, color))
    if seams:
        def seam(side, k, b):
            if k == 'outer':
                s.line(b, [(0.5, 0), (0.5, 1)], seams, 1)
        all_limbs(s, seam)


@pants('blue-jeans', 'Blue Jeans', 'Classic blue jeans.', tix=25)
def _(s):
    c = rgb('#3a5f9e')
    base_pants(s, c, seams=rgb('#d9a441'))
    f = TORSO['front']
    s.rect(f, (0.75, 0.72, 0.05, 0.08), rgb('#c9c9c9'))
    def knee(side, k, b):
        if k == 'front':
            s.ell(b, (0.5, 0.5, 0.35, 0.08), shade(c, 1.12))
    all_limbs(s, knee)


@pants('black-slacks', 'Black Slacks', 'Smart black trousers with a crease.', tix=20)
def _(s):
    c = rgb('#232323')
    base_pants(s, c, belt=rgb('#111111'))
    def crease(side, k, b):
        if k in ('front', 'back'):
            s.line(b, [(0.5, 0), (0.5, 1)], shade(c, 1.5), 1)
    all_limbs(s, crease)


@pants('cargo-shorts', 'Cargo Shorts', 'Lots of pockets, shorts for summer.', tix=30)
def _(s):
    c = rgb('#b59a6a')
    base_pants(s, c)
    def cut(side, k, b):
        if k in LIMB_SIDES:
            s.rect(b, (0, 0.5, 1, 0.5), (0, 0, 0, 0))
            s.rect(b, (0, 0.46, 1, 0.05), shade(c, 0.8))
        if k == 'outer':
            s.rect(b, (0.15, 0.12, 0.7, 0.26), shade(c, 0.85))
            s.rect(b, (0.15, 0.12, 0.7, 0.05), shade(c, 0.7))
        if k == 'bottom':
            s.rect(b, (0, 0, 1, 1), (0, 0, 0, 0))
    all_limbs(s, cut)


@pants('grey-sweatpants', 'Grey Sweatpants', 'Comfy sweatpants with white stripes.', tix=20)
def _(s):
    c = rgb('#8d9096')
    base_pants(s, c, belt=shade(c, 0.85))
    s.line(TORSO['front'], [(0.45, 0.8), (0.42, 0.95)], rgb('#f2f2f2'), 2)
    s.line(TORSO['front'], [(0.55, 0.8), (0.58, 0.95)], rgb('#f2f2f2'), 2)
    def stripe(side, k, b):
        if k == 'outer':
            s.rect(b, (0.38, 0, 0.1, 1), rgb('#f2f2f2'))
            s.rect(b, (0.56, 0, 0.1, 1), rgb('#f2f2f2'))
        if k in LIMB_SIDES:
            s.rect(b, (0, 0.9, 1, 0.1), shade(c, 0.8))
    all_limbs(s, stripe)


@pants('red-track-pants', 'Red Track Pants', 'Fast pants. Probably.', tix=25)
def _(s):
    c = rgb('#b3261e')
    base_pants(s, c, belt=shade(c, 0.8))
    def stripe(side, k, b):
        if k == 'outer':
            s.rect(b, (0.4, 0, 0.2, 1), rgb('#ffffff'))
    all_limbs(s, stripe)


@pants('camo-pants', 'Camo Pants', 'Goes with the camo shirt.', tix=30)
def _(s):
    cols = [rgb('#4b5d33'), rgb('#6b7b45'), rgb('#3a3326'), rgb('#8a8455')]
    base_pants(s, cols[0], belt=rgb('#2d2a22'))
    def camo(b):
        x, y, w, h = b
        for _ in range(w * h // 180):
            cx, cy = x + s.rng.randrange(w), y + s.rng.randrange(h)
            r = s.rng.randint(5, 11)
            s.d.ellipse([max(x, cx - r), max(y, cy - r // 2), min(x + w - 1, cx + r), min(y + h - 1, cy + r // 2)], fill=s.rng.choice(cols[1:]))
    for k in ('front', 'back', 'right', 'left'):
        x, y, w, h = TORSO[k]
        camo((x, y + int(h * 0.8), w, h - int(h * 0.8)))
    all_limbs(s, lambda side, k, b: camo(b))


@pants('tuxedo-pants', 'Tuxedo Pants', 'Black trousers with a satin stripe.', price=40)
def _(s):
    c = rgb('#151515')
    base_pants(s, c, belt=rgb('#0b0b0b'))
    def stripe(side, k, b):
        if k == 'outer':
            s.rect(b, (0.44, 0, 0.12, 1), rgb('#3a3a3a'))
    all_limbs(s, stripe)


@pants('ripped-jeans', 'Ripped Jeans', 'Jeans with holes in the knees. On purpose.', price=25)
def _(s):
    c = rgb('#4a6fae')
    base_pants(s, c, seams=rgb('#d9a441'))
    def rip(side, k, b):
        if k == 'front':
            s.ell(b, (0.5, 0.48, 0.28, 0.06), rgb('#f2f2f2'))
            for i in range(4):
                s.line(b, [(0.25 + i * 0.16, 0.43), (0.25 + i * 0.16, 0.53)], rgb('#cfd6e3'), 1)
        if k == 'back':
            s.ell(b, (0.5, 0.2, 0.18, 0.04), rgb('#f2f2f2'))
    all_limbs(s, rip)


# ----- t-shirts (square pictures) -----
def tee_canvas():
    img = Image.new('RGBA', (512, 512), (0, 0, 0, 0))
    return img, ImageDraw.Draw(img)


def star_pts(cx, cy, r1, r2, n=5, rot=0):
    return [(cx + (r1 if i % 2 == 0 else r2) * math.sin(rot + i * math.pi / n), cy - (r1 if i % 2 == 0 else r2) * math.cos(rot + i * math.pi / n)) for i in range(2 * n)]


@tshirt('tee-smiley', 'Smiley Tee', 'A big yellow smiley.', tix=10)
def _(img, d):
    d.ellipse([86, 86, 426, 426], fill=rgb('#f6d33c'), outline=rgb('#111111'), width=12)
    d.ellipse([190, 170, 225, 250], fill=rgb('#111111'))
    d.ellipse([287, 170, 322, 250], fill=rgb('#111111'))
    d.arc([170, 200, 342, 360], 20, 160, fill=rgb('#111111'), width=16)


@tshirt('tee-star', 'Gold Star Tee', 'You did great. Have a star.', tix=10)
def _(img, d):
    d.polygon(star_pts(256, 270, 200, 85), fill=rgb('#111111'))
    d.polygon(star_pts(256, 270, 175, 72), fill=rgb('#f2c14e'))


@tshirt('tee-heart', 'Heart Tee', 'Love it.', tix=10)
def _(img, d):
    d.ellipse([86, 110, 266, 290], fill=rgb('#d62839'))
    d.ellipse([246, 110, 426, 290], fill=rgb('#d62839'))
    d.polygon([(96, 230), (416, 230), (256, 430)], fill=rgb('#d62839'))
    d.ellipse([140, 150, 190, 200], fill=rgb('#f6a0aa'))


@tshirt('tee-bolt', 'Lightning Tee', 'Fast and electric.', tix=15)
def _(img, d):
    pts = [(290, 40), (140, 290), (245, 290), (200, 470), (380, 200), (270, 200), (330, 40)]
    d.polygon(pts, fill=rgb('#111111'))
    inner = [(x * 0.86 + 256 * 0.14, y * 0.86 + 256 * 0.14) for x, y in pts]
    d.polygon(inner, fill=rgb('#ffd200'))


@tshirt('tee-pizza', 'Pizza Tee', 'Everyone loves pizza.', tix=15)
def _(img, d):
    d.polygon([(256, 460), (80, 90), (432, 90)], fill=rgb('#f4c26b'))
    d.rounded_rectangle([66, 60, 446, 120], 25, fill=rgb('#c98a3d'))
    d.polygon([(256, 430), (100, 130), (412, 130)], fill=rgb('#f6dc6b'))
    for x, y in ((200, 180), (300, 200), (250, 280), (215, 250), (290, 300)):
        d.ellipse([x - 24, y - 24, x + 24, y + 24], fill=rgb('#c0392b'))


@tshirt('tee-rainbow', 'Rainbow Tee', 'Every colour at once.', price=20)
def _(img, d):
    cols = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa']
    for i, c in enumerate(cols):
        r = 220 - i * 26
        d.pieslice([256 - r, 330 - r, 256 + r, 330 + r], 180, 360, fill=rgb(c))
    d.pieslice([256 - 64, 330 - 64, 256 + 64, 330 + 64], 180, 360, fill=(0, 0, 0, 0))
    for cx in (110, 400):
        d.ellipse([cx - 60, 300, cx + 60, 370], fill=rgb('#ffffff'))


@tshirt('tee-planet', 'Planet Tee', 'A ringed planet, far, far away.', price=20)
def _(img, d):
    d.ellipse([20, 210, 492, 320], outline=rgb('#e0b06b'), width=18)
    d.ellipse([130, 130, 382, 382], fill=rgb('#7d5ba6'))
    d.ellipse([160, 170, 230, 220], fill=rgb('#9b7bc4'))
    d.ellipse([260, 280, 330, 320], fill=rgb('#5e4286'))
    d.arc([20, 210, 492, 320], 0, 180, fill=rgb('#e0b06b'), width=18)
    for x, y in ((60, 80), (430, 120), (420, 430), (90, 420)):
        d.polygon(star_pts(x, y, 20, 8), fill=rgb('#fff3a0'))


@tshirt('tee-skull', 'Skull Tee', 'Spooky, but friendly.', price=25)
def _(img, d):
    d.ellipse([116, 80, 396, 340], fill=rgb('#f2f2f2'), outline=rgb('#111111'), width=10)
    d.rounded_rectangle([176, 300, 336, 420], 30, fill=rgb('#f2f2f2'), outline=rgb('#111111'), width=10)
    d.ellipse([160, 170, 240, 260], fill=rgb('#111111'))
    d.ellipse([272, 170, 352, 260], fill=rgb('#111111'))
    d.polygon([(256, 270), (236, 310), (276, 310)], fill=rgb('#111111'))
    for x in (212, 256, 300):
        d.line([(x, 340), (x, 410)], fill=rgb('#111111'), width=8)


@tshirt('tee-flame', 'Flame Tee', 'Too hot to handle.', price=25)
def _(img, d):
    outer = [(256, 30), (330, 160), (310, 220), (380, 180), (410, 300), (380, 420), (256, 480), (132, 420), (102, 300), (150, 200), (190, 240), (190, 140)]
    d.polygon(outer, fill=rgb('#e64a19'))
    mid = [(256, 150), (300, 250), (330, 230), (345, 330), (310, 420), (256, 450), (202, 420), (170, 340), (200, 280), (225, 300)]
    d.polygon(mid, fill=rgb('#ffa726'))
    d.ellipse([206, 330, 306, 450], fill=rgb('#ffeb3b'))


@tshirt('tee-rer', 'RE:R Fan Tee', 'Show some love for Retro Economy: Redux.', tix=20)
def _(img, d):
    d.rounded_rectangle([40, 140, 472, 372], 40, fill=rgb('#161f29'))
    d.rounded_rectangle([56, 156, 456, 356], 30, outline=rgb('#4aa3df'), width=8)
    font = None
    try:
        from PIL import ImageFont
        for path in ('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf'):
            if os.path.exists(path):
                font = ImageFont.truetype(path, 120)
                break
    except Exception:
        font = None
    d.text((256, 262), 'RE:R', fill=rgb('#ffffff'), font=font, anchor='mm')


if __name__ == '__main__':
    import json
    meta = []
    for item in SHIRTS + PANTS:
        s = Sheet(item['file'])
        item['draw'](s)
        s.save(item['file'])
    for item in TSHIRTS:
        img, d = tee_canvas()
        item['draw'](img, d)
        img.save(os.path.join(OUT, item['file'] + '.png'))
    for item in SHIRTS + PANTS + TSHIRTS:
        meta.append({k: v for k, v in item.items() if k != 'draw' and v is not None})
    with open(os.path.join(OUT, 'clothing.json'), 'w') as fh:
        json.dump(meta, fh, indent=1)
        fh.write('\n')
    print(len(meta), 'clothing items')
