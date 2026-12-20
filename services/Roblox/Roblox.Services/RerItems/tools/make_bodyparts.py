"""
Builds the RE:R starter body parts, gear and packages (.glb) into ../ and lists them in ../bodyparts.json
(run: python3 make_bodyparts.py).

Body parts are made around the character like accessories (glTF space: the character faces +Z, so its right side
is at -X). Pure white parts (SKIN) take the player's body colour, clothing and face. Gear is drawn here as it looks
held out (the right arm raised straight forward) and then turned back to the arm hanging down, which is how gear
files are made.
"""
import json
import math
import os
from glb import Model, rgb, rot_x, rot_z

OUT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ITEMS = []
SKIN = (1.0, 1.0, 1.0)
METAL = rgb('#9aa3ad')
DARK_METAL = rgb('#4a5058')
SILVER = rgb('#c9ced6')
GOLD = rgb('#e0b13a')


def item(type_, file, name, desc, price=None, tix=None, limited=None, items=None):
    def wrap(fn):
        ITEMS.append(dict(type=type_, file=file, name=name, description=desc, price=price, priceTickets=tix,
                          maxCopies=limited, items=items, draw=fn))
        return fn
    return wrap


def package(file, name, desc, items, price=None, tix=None):
    ITEMS.append(dict(type='Package', file=file, name=name, description=desc, price=price, priceTickets=tix,
                      maxCopies=None, items=items, draw=None))


def pair(kind, base, name, desc, draw, **price):
    """A right and a left version of an arm or leg. draw(m, s, cx): s is -1 on the right side, +1 on the left."""
    offset = 1.5 if kind == 'Arm' else 0.5
    for side, s in (('Right', -1), ('Left', 1)):
        item(side + kind, side.lower() + '-' + base, side + ' ' + name, desc, **price)(
            lambda m, s=s: draw(m, s, s * offset))


# ----- heads (the plain head spans y 3.9 to 5.1, 1.2 wide) -----

@item('Head', 'blockhead', 'Blockhead', 'A perfectly square head. Sharp corners included.', tix=25)
def _(m):
    m.box(SKIN, (0, 4.55, 0), (1.3, 1.3, 1.3))


@item('Head', 'barrel-head', 'Barrel Head', 'Round on the sides, flat on top.', tix=30)
def _(m):
    m.cylinder(SKIN, (0, 4.5, 0), 0.62, 0.62, 1.2, segs=28)


@item('Head', 'round-head', 'Round Head', 'As round as a bouncy ball.', price=40)
def _(m):
    m.sphere(SKIN, (0, 4.58, 0), 0.7, segs=28, rings=16)


@item('Head', 'tall-head', 'Tall Head', 'More room for thinking.', tix=35)
def _(m):
    m.box(SKIN, (0, 4.75, 0), (1.0, 1.7, 1.0))


@item('Head', 'robot-head', 'Robot Head', 'Beep boop. Comes with its own glowing eyes.', price=75)
def _(m):
    m.box(METAL, (0, 4.5, 0), (1.2, 1.2, 1.2))
    m.box(DARK_METAL, (0, 4.62, 0.61), (0.9, 0.34, 0.04))
    for x in (-0.22, 0.22):
        m.box(rgb('#38e8ff'), (x, 4.62, 0.635), (0.2, 0.12, 0.03))
    for i in range(3):
        m.box(DARK_METAL, (0, 4.12 + i * 0.09, 0.605), (0.5, 0.04, 0.03))
    m.cylinder(DARK_METAL, (0, 5.3, 0), 0.04, 0.04, 0.4)
    m.sphere(rgb('#e53935'), (0, 5.53, 0), 0.09)
    for x in (-0.63, 0.63):
        m.cylinder(DARK_METAL, (x, 4.5, 0), 0.16, 0.16, 0.08, transform=lambda p: rot_z(p, math.pi / 2))


@item('Head', 'pumpkin-head', 'Pumpkin Head', 'A carved pumpkin with a spooky grin. Limited stock!', price=200, limited=100)
def _(m):
    orange = rgb('#f28c28')
    m.sphere(orange, (0, 4.55, 0), 0.72, segs=28, rings=16, scale=(1.0, 0.85, 1.0))
    for a in range(0, 360, 45):
        r = math.radians(a)
        m.sphere(rgb('#e07b1a'), (math.sin(r) * 0.5, 4.55, math.cos(r) * 0.5), 0.3, scale=(0.8, 1.95, 0.8))
    black = rgb('#1a1008')
    for x in (-0.24, 0.24):
        m.box(black, (x, 4.7, 0.69), (0.2, 0.2, 0.12), transform=lambda p: rot_z(p, math.pi / 4))
    m.box(black, (0, 4.35, 0.68), (0.62, 0.14, 0.12))
    for x in (-0.12, 0.12):
        m.box(orange, (x, 4.39, 0.72), (0.08, 0.07, 0.06))
    m.cylinder(rgb('#4c7a2a'), (0, 5.17, 0), 0.08, 0.06, 0.28)


# ----- torsos (x -1..1, y 2..4, z -0.5..0.5) -----

@item('Torso', 'muscle-torso', 'Muscle Torso', 'Do you even lift?', tix=50)
def _(m):
    m.box(SKIN, (0, 3, 0), (2.2, 2.0, 1.1))
    for x in (-0.5, 0.5):
        m.box(SKIN, (x, 3.4, 0.6), (0.9, 0.55, 0.14))
    for y in (2.4, 2.75):
        for x in (-0.22, 0.22):
            m.box(SKIN, (x, y, 0.58), (0.36, 0.26, 0.1))


@item('Torso', 'robot-torso', 'Robot Torso', 'Shiny metal with blinking lights.', price=60)
def _(m):
    m.box(METAL, (0, 3, 0), (2, 2, 1))
    m.box(DARK_METAL, (0, 3.2, 0.51), (1.2, 0.9, 0.04))
    for x, c in ((-0.35, '#e53935'), (0, '#43d651'), (0.35, '#ffd200')):
        m.box(rgb(c), (x, 3.25, 0.54), (0.18, 0.18, 0.04))
    m.box(DARK_METAL, (0, 2.15, 0), (2.04, 0.3, 1.04))
    for i in range(3):
        m.box(DARK_METAL, (0, 3.0 + i * 0.25, -0.51), (1.0, 0.08, 0.04))


@item('Torso', 'round-belly', 'Round Belly', 'Too much pizza. No regrets.', tix=40)
def _(m):
    m.box(SKIN, (0, 3, 0), (2, 2, 1))
    m.sphere(SKIN, (0, 2.75, 0.3), 0.75, scale=(1.25, 1.0, 0.8))


@item('Torso', 'knight-torso', 'Knight Armor', 'A shiny breastplate with gold trim.', price=80)
def _(m):
    m.box(SILVER, (0, 3, 0), (2.1, 2.05, 1.1))
    m.box(GOLD, (0, 2.15, 0), (2.14, 0.22, 1.14))
    m.box(rgb('#aab0b9'), (0, 3.1, 0.57), (0.18, 1.6, 0.06))
    m.box(GOLD, (0, 3.95, 0), (2.14, 0.1, 1.14))


# ----- arms (x 1..2 on the left, -2..-1 on the right; the shoulder at y 4) -----

def muscle_arm(m, s, cx):
    m.box(SKIN, (cx, 3.0, 0), (1.1, 2.0, 1.1))
    m.sphere(SKIN, (cx, 3.3, 0.14), 0.56, scale=(1.0, 0.8, 1.0))


def robot_arm(m, s, cx):
    m.box(METAL, (cx, 3.82, 0), (1.05, 0.36, 1.05))
    m.cylinder(METAL, (cx, 3.3, 0), 0.4, 0.38, 0.8)
    m.sphere(DARK_METAL, (cx, 2.85, 0), 0.36)
    m.cylinder(METAL, (cx, 2.45, 0), 0.36, 0.34, 0.7)
    for dz in (-0.17, 0.17):
        m.box(DARK_METAL, (cx, 1.98, dz), (0.3, 0.36, 0.12))


def knight_arm(m, s, cx):
    m.box(SILVER, (cx, 3.0, 0), (1.04, 2.0, 1.04))
    m.sphere(rgb('#aab0b9'), (cx + s * 0.05, 3.85, 0), 0.62, scale=(1.0, 0.55, 1.0))
    m.box(GOLD, (cx, 2.4, 0), (1.1, 0.1, 1.1))
    m.box(rgb('#3d3d45'), (cx, 2.15, 0), (1.08, 0.32, 1.08))


pair('Arm', 'muscle-arm', 'Muscle Arm', 'Big arms for big hugs.', muscle_arm, tix=30)
pair('Arm', 'robot-arm', 'Robot Arm', 'Metal arm with a two-finger claw.', robot_arm, price=40)
pair('Arm', 'knight-arm', 'Knight Arm', 'Armored arm with a round shoulder plate.', knight_arm, price=45)


# ----- legs (x 0..1 on the left, -1..0 on the right; the hip at y 2) -----

def robot_leg(m, s, cx):
    m.box(METAL, (cx, 1.45, 0), (0.9, 1.1, 0.9))
    m.box(DARK_METAL, (cx, 0.85, 0), (0.8, 0.2, 0.8))
    m.box(METAL, (cx, 0.45, 0), (0.85, 0.7, 0.85))
    m.box(DARK_METAL, (cx, 0.1, 0.1), (1.0, 0.2, 1.2))


def knight_leg(m, s, cx):
    m.box(SILVER, (cx, 1.0, 0), (1.02, 2.0, 1.02))
    m.box(GOLD, (cx, 1.0, 0.53), (0.4, 0.25, 0.06))
    m.box(rgb('#3d3d45'), (cx, 0.18, 0.05), (1.06, 0.36, 1.12))


pair('Leg', 'robot-leg', 'Robot Leg', 'Stomps. Loudly.', robot_leg, price=40)
pair('Leg', 'knight-leg', 'Knight Leg', 'Armored leg with an iron boot.', knight_leg, price=45)


@item('RightLeg', 'peg-leg', 'Peg Leg', 'Arr! A wooden right leg for a true pirate.', tix=35)
def _(m):
    cx = -0.5
    m.box(SKIN, (cx, 1.5, 0), (1, 1, 1))
    m.cylinder(rgb('#5e3a1a'), (cx, 0.97, 0), 0.32, 0.32, 0.08)
    m.cylinder(rgb('#8b5a2b'), (cx, 0.5, 0), 0.16, 0.2, 1.0)


# ----- gear: drawn held out (the right arm raised forward, the hand at about (-1.5, 4, 1.75)) -----

SHOULDER = (-1.5, 4.0, 0.0)
HAND = (-1.5, 4.0, 1.75)


def gear(file, name, desc, **price):
    """Gear items: the drawing is turned from the held-out pose back to the arm hanging down."""
    def wrap(fn):
        def draw(m):
            fn(m)
            sx, sy, sz = SHOULDER
            for pos, nor, _ in m.parts.values():
                for i, (x, y, z) in enumerate(pos):
                    pos[i] = (x, sy - (z - sz), sz + (y - sy))
                for i, (x, y, z) in enumerate(nor):
                    nor[i] = (x, -z, y)
        ITEMS.append(dict(type='Gear', file=file, name=name, description=desc, price=price.get('price'),
                          priceTickets=price.get('tix'), maxCopies=None, items=None, draw=draw))
        return fn
    return wrap


def sword(m, blade, handle, guard):
    x, y, z = HAND
    m.cylinder(handle, (x, y, z), 0.1, 0.1, 0.7)
    m.sphere(guard, (x, y - 0.42, z), 0.13)
    m.box(guard, (x, y + 0.42, z), (0.9, 0.12, 0.22))
    m.box(blade, (x, y + 1.5, z), (0.26, 2.05, 0.07))
    m.cylinder(blade, (x, y + 2.66, z), 0.185, 0.0, 0.28, segs=4, transform=lambda p: rot_x(p, 0))


@gear('iron-sword', 'Iron Sword', 'A trusty iron sword. Press 1 in a game to take it out.', price=75)
def _(m):
    sword(m, rgb('#d5dbe3'), rgb('#6b3e1e'), rgb('#e0b13a'))


@gear('wooden-sword', 'Wooden Sword', 'For practice. Mostly harmless.', tix=15)
def _(m):
    sword(m, rgb('#c9965a'), rgb('#7a4a22'), rgb('#7a4a22'))


@gear('magic-wand', 'Magic Wand', 'Sparkly! Does not grant wishes.', price=60)
def _(m):
    x, y, z = HAND
    m.cylinder(rgb('#2b1d3a'), (x, y + 0.35, z), 0.06, 0.05, 1.5)
    m.cylinder(rgb('#f2f2f2'), (x, y + 1.0, z), 0.065, 0.065, 0.2)
    star = rgb('#ffd200')
    m.sphere(star, (x, y + 1.3, z), 0.16)
    for a in range(5):
        r = math.radians(a * 72)
        m.cylinder(star, (x + math.sin(r) * 0.2, y + 1.3 + math.cos(r) * 0.2, z), 0.08, 0.0, 0.22, segs=6,
                   transform=lambda p, r=r: rot_z(p, -r))
    for dx, dy in ((0.35, 1.6), (-0.3, 1.75), (0.25, 1.95)):
        m.box(rgb('#fff6a8'), (x + dx, y + dy, z), (0.08, 0.08, 0.08), transform=lambda p: rot_z(p, math.pi / 4))


@gear('flashlight', 'Flashlight', 'For dark places and spooky games.', tix=20)
def _(m):
    x, y, z = HAND
    def along(p):
        return rot_x(p, math.pi / 2)
    m.cylinder(rgb('#222222'), (x, y, z + 0.15), 0.13, 0.13, 0.95, transform=along)
    m.cylinder(rgb('#333333'), (x, y, z + 0.72), 0.2, 0.2, 0.3, transform=along)
    m.cylinder(rgb('#fff6a8'), (x, y, z + 0.88), 0.17, 0.17, 0.04, transform=along)
    m.box(rgb('#c62828'), (x, y + 0.15, z + 0.2), (0.08, 0.06, 0.14))


@gear('red-balloon', 'Red Balloon', 'Hold on tight!', tix=25)
def _(m):
    x, y, z = HAND
    m.cylinder(rgb('#f2f2f2'), (x, y + 1.0, z), 0.015, 0.015, 1.9, segs=6)
    m.cylinder(rgb('#b71c1c'), (x, y + 1.97, z), 0.03, 0.07, 0.12, segs=10)
    m.sphere(rgb('#e53935'), (x, y + 2.55, z), 0.5, segs=24, rings=14, scale=(1.0, 1.15, 1.0))


@gear('pizza-slice', 'Pizza Slice', 'Hot and cheesy. Do not drop it.', tix=10)
def _(m):
    x, y, z = HAND
    cheese = rgb('#ffcf4a')
    m.wedge(cheese, [(x - 0.36, y + 0.06, z + 0.1), (x + 0.36, y + 0.06, z + 0.1), (x, y + 0.06, z + 1.25)], 0.07)
    m.box(rgb('#c98a3a'), (x, y + 0.1, z + 0.07), (0.8, 0.14, 0.16))
    for dx, dz in ((0, 0.45), (-0.12, 0.72), (0.12, 0.66), (0.02, 0.95)):
        m.cylinder(rgb('#b3261e'), (x + dx, y + 0.145, z + dz), 0.07, 0.07, 0.03, segs=12)


# ----- packages: sets of the parts above (and starter accessories) -----

package('robot-package', 'Robot', 'Turn into a robot: head, torso, arms and legs.',
        ['robot-head', 'robot-torso', 'right-robot-arm', 'left-robot-arm', 'right-robot-leg', 'left-robot-leg'], price=250)
package('strongman-package', 'Strongman', 'The muscle torso and both muscle arms.',
        ['muscle-torso', 'right-muscle-arm', 'left-muscle-arm'], tix=90)
package('knight-package', 'Knight', 'A full suit of armor and an iron sword.',
        ['knight-torso', 'right-knight-arm', 'left-knight-arm', 'right-knight-leg', 'left-knight-leg', 'iron-sword'], price=220)
package('pirate-package', 'Pirate', 'A peg leg and an eye patch. Arr!', ['peg-leg', 'eye-patch'], tix=50)


if __name__ == '__main__':
    meta = []
    for it in ITEMS:
        if it['draw']:
            m = Model()
            it['draw'](m)
            m.save(os.path.join(OUT, it['file'] + '.glb'))
        meta.append({k: v for k, v in it.items() if k != 'draw' and v is not None})
    with open(os.path.join(OUT, 'bodyparts.json'), 'w') as fh:
        json.dump(meta, fh, indent=1)
        fh.write('\n')
    print(len(meta), 'body parts, gear and packages')
