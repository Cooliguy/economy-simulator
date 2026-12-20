"""Builds the RE:R starter accessories (.glb) into ../ and lists them in ../accessories.json (run: python3 make_accessories.py)."""
import json
import math
import os
from glb import Model, rgb, rot_x, rot_y, rot_z


def shade(c, k):
    return tuple(min(1, v * k) for v in c)

OUT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ITEMS = []
HEAD_Y, HEAD_TOP, HEAD_R = 4.5, 5.1, 0.6
EYE_Y = 4.66


def item(type_, file, name, desc, price=None, tix=None, limited=None):
    def wrap(fn):
        ITEMS.append(dict(type=type_, file=file, name=name, description=desc, price=price, priceTickets=tix, maxCopies=limited, draw=fn))
        return fn
    return wrap


# ----- hats -----
@item('Hat', 'top-hat', 'Top Hat', 'A tall black hat with a red band. Very proper.', price=40)
def _(m):
    m.cylinder(rgb('#1a1a1a'), (0, HEAD_TOP + 0.03, 0), 0.95, 0.95, 0.06)
    m.cylinder(rgb('#1a1a1a'), (0, HEAD_TOP + 0.5, 0), 0.55, 0.58, 0.9)
    m.cylinder(rgb('#b3261e'), (0, HEAD_TOP + 0.17, 0), 0.585, 0.582, 0.18, caps=False)


@item('Hat', 'baseball-cap', 'Baseball Cap', 'A blue cap. Wear it forwards.', tix=30)
def _(m):
    blue = rgb('#2f5fb3')
    m.box(blue, (0, HEAD_TOP - 0.12, 0), (1.3, 0.3, 1.3))
    m.box(blue, (0, HEAD_TOP + 0.07, -0.05), (1.1, 0.12, 1.1))
    m.box(shade(blue, 0.8), (0, HEAD_TOP - 0.24, 0.85), (1.0, 0.06, 0.45))
    m.box(rgb('#f2f2f2'), (0, HEAD_TOP + 0.15, -0.05), (0.14, 0.06, 0.14))


@item('Hat', 'party-hat', 'Party Hat', 'It is always a party somewhere.', tix=20)
def _(m):
    m.cylinder(rgb('#e64a8a'), (0, HEAD_TOP + 0.45, 0), 0.45, 0.0, 0.9, caps=True)
    for i, y in enumerate((0.15, 0.4, 0.65)):
        r = 0.45 * (1 - y / 0.9) + 0.01
        m.cylinder(rgb('#ffd200'), (0, HEAD_TOP + y, 0), r + 0.005, r - 0.02, 0.08, caps=False)
    m.sphere(rgb('#ffd200'), (0, HEAD_TOP + 0.92, 0), 0.12)


@item('Hat', 'gold-crown', 'Gold Crown', 'For the ruler of the server. Limited stock!', price=500, limited=50)
def _(m):
    gold = rgb('#f2c14e')
    m.cylinder(gold, (0, HEAD_TOP + 0.12, 0), 0.62, 0.64, 0.3, caps=False, segs=32)
    m.cylinder(gold, (0, HEAD_TOP + 0.12, 0), 0.58, 0.6, 0.3, caps=False, segs=32)
    for i in range(8):
        a = i / 8 * 2 * math.pi
        x, z = math.sin(a) * 0.62, math.cos(a) * 0.62
        m.cylinder(gold, (x, HEAD_TOP + 0.42, z), 0.1, 0.0, 0.3, segs=6)
        m.sphere(rgb('#d62839') if i % 2 == 0 else rgb('#2f7fd6'), (math.sin(a) * 0.645, HEAD_TOP + 0.12, math.cos(a) * 0.645), 0.06)


@item('Hat', 'traffic-cone', 'Traffic Cone', 'Found it on the road. Fits perfectly.', tix=25)
def _(m):
    m.box(rgb('#ff7a1a'), (0, HEAD_TOP + 0.04, 0), (1.15, 0.08, 1.15))
    m.cylinder(rgb('#ff7a1a'), (0, HEAD_TOP + 0.6, 0), 0.5, 0.08, 1.1)
    m.cylinder(rgb('#f2f2f2'), (0, HEAD_TOP + 0.55, 0), 0.31, 0.26, 0.2, caps=False)


@item('Hat', 'cowboy-hat', 'Cowboy Hat', 'Yeehaw.', price=35)
def _(m):
    brown = rgb('#7a4a24')
    m.cylinder(brown, (0, HEAD_TOP - 0.02, 0), 1.0, 1.0, 0.05, segs=32)
    m.cylinder(brown, (0, HEAD_TOP + 0.28, 0), 0.55, 0.45, 0.6, segs=24)
    m.cylinder(rgb('#3b2a1a'), (0, HEAD_TOP + 0.07, 0), 0.553, 0.54, 0.1, caps=False)


@item('Hat', 'viking-helmet', 'Viking Helmet', 'Horns included.', price=60)
def _(m):
    m.cylinder(rgb('#8a8f99'), (0, HEAD_TOP - 0.2, 0), 0.8, 0.8, 0.3, segs=24)
    m.sphere(rgb('#8a8f99'), (0, HEAD_TOP - 0.05, 0), 0.8, scale=(1, 0.5, 1))
    m.cylinder(rgb('#6d5530'), (0, HEAD_TOP - 0.33, 0), 0.82, 0.82, 0.1, caps=False, segs=24)
    for side in (-1, 1):
        for k in range(7):
            t = k / 6
            r = 0.16 * (1 - t) + 0.015
            x = side * (0.75 + 0.4 * t)
            y = HEAD_TOP - 0.1 + 0.7 * t * t
            m.sphere(rgb('#f1ece1'), (x, y, 0), r, segs=12, rings=8)


# ----- hair -----
def hair_cap(m, color, back=0.7, sides=0.0, bangs=0.0):
    """Blocky hair that covers the top of the head (and its rounded corners), with a back and sides of the given lengths."""
    m.box(color, (0, HEAD_TOP - 0.1, -0.02), (1.32, 0.34, 1.34))
    if back:
        m.box(color, (0, HEAD_TOP - 0.1 - back / 2, -0.62), (1.32, back, 0.14))
    if sides:
        for sd in (-1, 1):
            m.box(color, (sd * 0.62, HEAD_TOP - 0.1 - sides / 2, -0.12), (0.14, sides, 1.1))
    if bangs:
        m.box(color, (0, HEAD_TOP - 0.15 - bangs / 2, 0.62), (1.32, bangs, 0.12))


@item('HairAccessory', 'spiky-hair', 'Spiky Hair', 'Brown spikes, styled with way too much gel.', tix=30)
def _(m):
    brown = rgb('#5b3a1e')
    hair_cap(m, brown, back=0.6, sides=0.3, bangs=0.08)
    for i in range(9):
        a = i / 9 * 2 * math.pi
        x, z = math.sin(a) * 0.38, math.cos(a) * 0.38 - 0.05
        tilt = (lambda p, a=a: rot_x(rot_z(p, -math.sin(a) * 0.6), math.cos(a) * 0.6))
        m.cylinder(brown, (x, HEAD_TOP + 0.2, z), 0.17, 0.0, 0.45, segs=4, transform=tilt)
    m.cylinder(brown, (0, HEAD_TOP + 0.3, -0.05), 0.18, 0.0, 0.5, segs=4)


@item('HairAccessory', 'black-bob', 'Black Bob', 'A neat bob cut.', tix=30)
def _(m):
    black = rgb('#262626')
    hair_cap(m, black, back=0.95, sides=0.95, bangs=0.22)


@item('HairAccessory', 'orange-ponytail', 'Orange Ponytail', 'Swishy orange hair with a ponytail.', price=30)
def _(m):
    orange = rgb('#d9772b')
    hair_cap(m, orange, back=0.6, sides=0.45, bangs=0.12)
    m.sphere(rgb('#3fa34d'), (0, HEAD_Y + 0.35, -0.72), 0.1)
    m.cylinder(orange, (0, HEAD_Y - 0.05, -0.85), 0.18, 0.06, 0.8, segs=10, transform=lambda p: rot_x(p, 0.35))


@item('HairAccessory', 'blond-swoop', 'Blond Swoop', 'One big swoop of blond hair.', price=35)
def _(m):
    blond = rgb('#e8c66a')
    hair_cap(m, blond, back=0.5, sides=0.25)
    m.sphere(blond, (0.2, HEAD_TOP + 0.12, 0.35), 0.36, scale=(1.5, 0.5, 0.9))


# ----- face -----
@item('FaceAccessory', 'round-glasses', 'Round Glasses', 'For reading. Or looking smart.', tix=20)
def _(m):
    for s in (-1, 1):
        m.torus(rgb('#222222'), (s * 0.22, EYE_Y, 0.64), 0.15, 0.025, transform=lambda p: rot_x(p, math.pi / 2))
    m.box(rgb('#222222'), (0, EYE_Y + 0.02, 0.64), (0.16, 0.03, 0.03))
    for s in (-1, 1):
        m.box(rgb('#222222'), (s * 0.5, EYE_Y + 0.02, 0.32), (0.03, 0.03, 0.62))


@item('FaceAccessory', 'pixel-shades', 'Pixel Shades', 'Deal with it.', price=45)
def _(m):
    black = rgb('#111111')
    m.box(black, (0, EYE_Y + 0.06, 0.63), (0.9, 0.06, 0.05))
    for s in (-1, 1):
        m.box(black, (s * 0.22, EYE_Y - 0.02, 0.63), (0.34, 0.14, 0.05))
        m.box(black, (s * 0.22 - s * 0.06, EYE_Y - 0.1, 0.63), (0.2, 0.06, 0.05))
        m.box(rgb('#f2f2f2'), (s * 0.22 + 0.08, EYE_Y + 0.0, 0.66), (0.06, 0.05, 0.02))
    for s in (-1, 1):
        m.box(black, (s * 0.46, EYE_Y + 0.06, 0.32), (0.04, 0.05, 0.62))


@item('FaceAccessory', 'eye-patch', 'Pirate Eye Patch', 'Arr.', tix=20)
def _(m):
    m.cylinder(rgb('#111111'), (0.22, EYE_Y, 0.62), 0.14, 0.14, 0.04, transform=lambda p: rot_x(p, math.pi / 2))
    m.torus(rgb('#111111'), (0, EYE_Y + 0.12, 0), 0.62, 0.02, transform=lambda p: rot_z(p, 0.25))


@item('FaceAccessory', 'clown-nose', 'Clown Nose', 'Honk.', tix=15)
def _(m):
    m.sphere(rgb('#e02020'), (0, EYE_Y - 0.17, 0.66), 0.11)


# ----- neck -----
@item('NeckAccessory', 'striped-scarf', 'Striped Scarf', 'Red and white, warm and cozy.', tix=30)
def _(m):
    for i in range(6):
        col = rgb('#c4281c') if i % 2 == 0 else rgb('#f2f2f2')
        m.cylinder(col, (0, 3.97 + i * 0.045 - 0.11, 0), 0.62, 0.62, 0.05, caps=False, segs=24)
    m.cylinder(rgb('#c4281c'), (0, 3.95, 0), 0.6, 0.62, 0.3, segs=24)
    m.box(rgb('#c4281c'), (0.35, 3.45, 0.56), (0.3, 0.8, 0.08))
    m.box(rgb('#f2f2f2'), (0.35, 3.1, 0.565), (0.3, 0.1, 0.09))


@item('NeckAccessory', 'bow-tie', 'Bow Tie', 'Dapper.', tix=20)
def _(m):
    red = rgb('#b3261e')
    m.box(red, (0, 3.88, 0.53), (0.12, 0.12, 0.08))
    for s in (-1, 1):
        m.box(red, (s * 0.17, 3.88, 0.53), (0.22, 0.2, 0.06), transform=lambda p, s=s: rot_z(p, s * 0.2))


@item('NeckAccessory', 'gold-chain', 'Gold Chain', 'Bling.', price=75)
def _(m):
    gold = rgb('#f2c14e')
    for i in range(16):
        t = i / 15
        a = (t - 0.5) * 2.2
        x = math.sin(a) * 0.55
        y = 3.97 - 0.45 * (1 - abs(t - 0.5) * 2)
        m.torus(gold, (x, y, 0.53), 0.045, 0.015, segs=12, sides=6, transform=lambda p, i=i: rot_x(p, math.pi / 2) if i % 2 else rot_y(rot_x(p, math.pi / 2), math.pi / 2))
    m.cylinder(gold, (0, 3.42, 0.55), 0.13, 0.13, 0.04, transform=lambda p: rot_x(p, math.pi / 2))


# ----- shoulder -----
@item('ShoulderAccessory', 'blocky-parrot', 'Blocky Parrot', 'A loyal parrot that sits on your shoulder.', price=80)
def _(m):
    x = -1.5
    m.box(rgb('#2fa84f'), (x, 4.35, 0), (0.35, 0.5, 0.3))
    m.box(rgb('#2fa84f'), (x, 4.72, 0.04), (0.3, 0.28, 0.28))
    m.box(rgb('#ffd200'), (x, 4.68, 0.26), (0.1, 0.12, 0.18))
    m.box(rgb('#c4281c'), (x, 4.2, -0.25), (0.26, 0.4, 0.12), transform=lambda p: rot_x(p, 0.5))
    for s in (-1, 1):
        m.box(rgb('#1c7a39'), (x + s * 0.19, 4.35, 0), (0.06, 0.4, 0.26))
        m.box(rgb('#111111'), (x + s * 0.155, 4.76, 0.1), (0.02, 0.06, 0.06))
    m.box(rgb('#ffd200'), (x, 4.06, 0), (0.25, 0.08, 0.2))


@item('ShoulderAccessory', 'shoulder-pads', 'Knight Shoulder Pads', 'Shiny metal pads for brave knights.', price=50)
def _(m):
    for s in (-1, 1):
        m.sphere(rgb('#a7adb7'), (s * 1.5, 4.0, 0), 0.62, scale=(1, 0.45, 0.95))
        m.box(rgb('#d6b44a'), (s * 1.5, 4.24, 0), (0.08, 0.06, 1.0))


# ----- front -----
@item('FrontAccessory', 'gold-medal', 'Gold Medal', 'First place!', price=45)
def _(m):
    for s in (-1, 1):
        m.box(rgb('#2f5fb3'), (s * 0.18, 3.65, 0.53), (0.14, 0.7, 0.03), transform=lambda p, s=s: rot_z(p, s * 0.35))
    m.cylinder(rgb('#f2c14e'), (0, 3.2, 0.56), 0.2, 0.2, 0.06, transform=lambda p: rot_x(p, math.pi / 2))
    m.cylinder(rgb('#d9a441'), (0, 3.2, 0.6), 0.12, 0.12, 0.02, transform=lambda p: rot_x(p, math.pi / 2))


@item('FrontAccessory', 'sheriff-badge', 'Sheriff Badge', 'The law in this server.', tix=35)
def _(m):
    pts = []
    for i in range(10):
        r = 0.22 if i % 2 == 0 else 0.1
        a = i * math.pi / 5
        pts.append((0.5 + math.sin(a) * r, 3.4 + math.cos(a) * r))
    gold = rgb('#f2c14e')
    m.wedge(gold, [(x, 0, y) for x, y in pts], 0.05, transform=lambda p: (p[0], p[2], 0.5 + p[1]))
    for i in range(0, 10, 2):
        a = i * math.pi / 5
        m.sphere(gold, (0.5 + math.sin(a) * 0.22, 3.4 + math.cos(a) * 0.22, 0.53), 0.035)


# ----- back -----
@item('BackAccessory', 'adventure-backpack', 'Adventure Backpack', 'Room for snacks and treasure.', tix=40)
def _(m):
    green = rgb('#4a6b3a')
    m.box(green, (0, 3.0, -0.78), (1.3, 1.5, 0.55))
    m.box(rgb('#3a5530'), (0, 2.6, -1.08), (1.0, 0.6, 0.1))
    m.box(rgb('#3b2a1a'), (0, 3.6, -1.06), (0.9, 0.08, 0.06))
    for s in (-1, 1):
        m.box(rgb('#3b2a1a'), (s * 0.45, 3.1, 0.0), (0.12, 1.6, 1.06))


@item('BackAccessory', 'red-cape', 'Red Cape', 'Every hero needs one.', price=50)
def _(m):
    m.box(rgb('#c4281c'), (0, 2.6, -0.62), (1.9, 2.8, 0.06), transform=lambda p: rot_x(p, -0.12))
    m.box(rgb('#f2c14e'), (0, 3.95, -0.5), (1.6, 0.1, 0.1))


@item('BackAccessory', 'angel-wings', 'Angel Wings', 'Soft white wings. Sadly they do not fly. Limited stock!', price=400, limited=75)
def _(m):
    for s in (-1, 1):
        for k in range(5):
            t = k / 4
            m.box(rgb('#fafafa') if k % 2 == 0 else rgb('#e9eef5'), (s * (0.5 + 0.45 * t), 3.3 + 0.55 * t - 0.25 * k * 0.2, -0.7 - 0.1 * t),
                  (1.1 - 0.15 * k, 0.32, 0.08), transform=lambda p, s=s, t=t: rot_z(p, s * (0.5 - 0.2 * t)))


@item('BackAccessory', 'rocket-pack', 'Rocket Pack', 'Two rockets on your back. Looks fast.', price=90)
def _(m):
    for s in (-1, 1):
        m.cylinder(rgb('#c9ccd2'), (s * 0.35, 3.1, -0.85), 0.28, 0.28, 1.2, segs=16)
        m.cylinder(rgb('#c4281c'), (s * 0.35, 3.85, -0.85), 0.28, 0.0, 0.35, segs=16)
        m.cylinder(rgb('#444444'), (s * 0.35, 2.4, -0.85), 0.2, 0.26, 0.2, segs=16)
        m.cylinder(rgb('#ff9b1a'), (s * 0.35, 2.15, -0.85), 0.0, 0.18, 0.3, segs=12)
    m.box(rgb('#666a72'), (0, 3.1, -0.6), (1.0, 0.8, 0.12))


# ----- waist -----
@item('WaistAccessory', 'tool-belt', 'Tool Belt', 'A hammer and a wrench, always ready.', tix=35)
def _(m):
    m.box(rgb('#6b4423'), (0, 2.12, 0), (2.08, 0.2, 1.08))
    m.box(rgb('#8a5a2e'), (0.7, 1.95, 0.56), (0.4, 0.4, 0.12))
    m.box(rgb('#9a9a9a'), (-0.6, 1.8, 0.58), (0.08, 0.6, 0.08))
    m.box(rgb('#555555'), (-0.6, 2.05, 0.58), (0.3, 0.12, 0.12))
    m.box(rgb('#d9a441'), (0, 2.12, 0.55), (0.22, 0.16, 0.04))


@item('WaistAccessory', 'fanny-pack', 'Fanny Pack', 'Very practical. Very retro.', tix=25)
def _(m):
    m.box(rgb('#111111'), (0, 2.1, 0), (2.06, 0.1, 1.06))
    m.box(rgb('#8e24aa'), (0, 2.05, 0.65), (0.8, 0.38, 0.28))
    m.box(rgb('#ffd200'), (0, 2.15, 0.8), (0.6, 0.04, 0.02))


if __name__ == '__main__':
    meta = []
    for it in ITEMS:
        m = Model()
        it['draw'](m)
        m.save(os.path.join(OUT, it['file'] + '.glb'))
        meta.append({k: v for k, v in it.items() if k != 'draw' and v is not None})
    with open(os.path.join(OUT, 'accessories.json'), 'w') as fh:
        json.dump(meta, fh, indent=1)
        fh.write('\n')
    print(len(meta), 'accessories')
