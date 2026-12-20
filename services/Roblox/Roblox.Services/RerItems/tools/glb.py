"""
A tiny builder for RE:R 3D items (.glb, glTF 2.0 binary): boxes, cylinders, cones, spheres and tori in plain
colours, grouped into one mesh part per colour. Units are body units: the feet at the origin, up +Y, the character
faces +Z (glTF's front). The body: legs y 0-2, torso y 2-4 (x -1..1, z -0.5..0.5), head y 3.9-5.1 (1.2 wide, centred
on x 0, z 0), arms beside the torso at x +-1.5.
"""
import json
import math
import struct


def rgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def rot_y(p, a):
    x, y, z = p
    return (x * math.cos(a) + z * math.sin(a), y, -x * math.sin(a) + z * math.cos(a))


def rot_x(p, a):
    x, y, z = p
    return (x, y * math.cos(a) - z * math.sin(a), y * math.sin(a) + z * math.cos(a))


def rot_z(p, a):
    x, y, z = p
    return (x * math.cos(a) - y * math.sin(a), x * math.sin(a) + y * math.cos(a), z)


class Model:
    def __init__(self):
        self.parts = {}  # colour -> (positions, normals, indices)

    def _part(self, color):
        if color not in self.parts:
            self.parts[color] = ([], [], [])
        return self.parts[color]

    def tris(self, color, verts, norms, idx, transform=None):
        pos, nor, ind = self._part(color)
        base = len(pos)
        for v, n in zip(verts, norms):
            if transform:
                v = transform(v)
                o = transform((0, 0, 0))
                tip = transform(n)
                n = (tip[0] - o[0], tip[1] - o[1], tip[2] - o[2])
            ln = math.sqrt(sum(c * c for c in n)) or 1
            pos.append(v)
            nor.append(tuple(c / ln for c in n))
        ind.extend(base + i for i in idx)

    def box(self, color, center, size, transform=None):
        cx, cy, cz = center
        sx, sy, sz = (s / 2 for s in size)
        faces = [((1, 0, 0), [(1, -1, -1), (1, 1, -1), (1, 1, 1), (1, -1, 1)]),
                 ((-1, 0, 0), [(-1, -1, 1), (-1, 1, 1), (-1, 1, -1), (-1, -1, -1)]),
                 ((0, 1, 0), [(-1, 1, -1), (-1, 1, 1), (1, 1, 1), (1, 1, -1)]),
                 ((0, -1, 0), [(-1, -1, 1), (-1, -1, -1), (1, -1, -1), (1, -1, 1)]),
                 ((0, 0, 1), [(-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)]),
                 ((0, 0, -1), [(1, -1, -1), (-1, -1, -1), (-1, 1, -1), (1, 1, -1)])]
        verts, norms, idx = [], [], []
        for n, quad in faces:
            b = len(verts)
            for q in quad:
                verts.append((cx + q[0] * sx, cy + q[1] * sy, cz + q[2] * sz))
                norms.append(n)
            idx += [b, b + 1, b + 2, b, b + 2, b + 3]
        self.tris(color, verts, norms, idx, self._around(center, transform))

    def _around(self, center, transform):
        """A transform given around the shape's own centre (rotate in place, then it moves back)."""
        if not transform:
            return None
        cx, cy, cz = center

        def t(p):
            q = transform((p[0] - cx, p[1] - cy, p[2] - cz))
            return (q[0] + cx, q[1] + cy, q[2] + cz)
        return t

    def cylinder(self, color, center, r_bottom, r_top, height, segs=24, caps=True, transform=None):
        """Along Y; r_top 0 makes a cone."""
        cx, cy, cz = center
        y0, y1 = cy - height / 2, cy + height / 2
        verts, norms, idx = [], [], []
        slope = (r_bottom - r_top) / height if height else 0
        for i in range(segs + 1):
            a = i / segs * 2 * math.pi
            c, s = math.cos(a), math.sin(a)
            verts += [(cx + c * r_bottom, y0, cz + s * r_bottom), (cx + c * r_top, y1, cz + s * r_top)]
            norms += [(c, slope, s), (c, slope, s)]
        for i in range(segs):
            a, b = 2 * i, 2 * i + 2
            idx += [a, a + 1, b + 1, a, b + 1, b]
        if caps:
            for y, r, ny in ((y0, r_bottom, -1), (y1, r_top, 1)):
                if r <= 0:
                    continue
                b = len(verts)
                verts.append((cx, y, cz))
                norms.append((0, ny, 0))
                for i in range(segs + 1):
                    a = i / segs * 2 * math.pi
                    verts.append((cx + math.cos(a) * r, y, cz + math.sin(a) * r))
                    norms.append((0, ny, 0))
                for i in range(segs):
                    if ny > 0:
                        idx += [b, b + 2 + i, b + 1 + i]
                    else:
                        idx += [b, b + 1 + i, b + 2 + i]
        self.tris(color, verts, norms, idx, self._around(center, transform))

    def sphere(self, color, center, radius, segs=20, rings=12, scale=(1, 1, 1), transform=None):
        cx, cy, cz = center
        verts, norms, idx = [], [], []
        for j in range(rings + 1):
            v = j / rings * math.pi
            for i in range(segs + 1):
                u = i / segs * 2 * math.pi
                n = (math.sin(v) * math.cos(u), math.cos(v), math.sin(v) * math.sin(u))
                verts.append((cx + n[0] * radius * scale[0], cy + n[1] * radius * scale[1], cz + n[2] * radius * scale[2]))
                norms.append((n[0] / scale[0], n[1] / scale[1], n[2] / scale[2]))
        for j in range(rings):
            for i in range(segs):
                a = j * (segs + 1) + i
                b = a + segs + 1
                idx += [a, a + 1, b + 1, a, b + 1, b]
        self.tris(color, verts, norms, idx, self._around(center, transform))

    def torus(self, color, center, R, r, segs=32, sides=10, transform=None):
        """Lying flat (around the Y axis)."""
        cx, cy, cz = center
        verts, norms, idx = [], [], []
        for i in range(segs + 1):
            u = i / segs * 2 * math.pi
            for j in range(sides + 1):
                v = j / sides * 2 * math.pi
                n = (math.cos(v) * math.cos(u), math.sin(v), math.cos(v) * math.sin(u))
                verts.append((cx + (R + r * math.cos(v)) * math.cos(u), cy + r * math.sin(v), cz + (R + r * math.cos(v)) * math.sin(u)))
                norms.append(n)
        for i in range(segs):
            for j in range(sides):
                a = i * (sides + 1) + j
                b = a + sides + 1
                idx += [a, b, b + 1, a, b + 1, a + 1]
        self.tris(color, verts, norms, idx, self._around(center, transform))

    def wedge(self, color, pts_bottom, height, transform=None):
        """A flat polygon (x, z points, any order around) pushed up by `height` from y of the first point."""
        n = len(pts_bottom)
        y0 = pts_bottom[0][1]
        bottom = [(p[0], y0, p[2]) for p in pts_bottom]
        top = [(p[0], y0 + height, p[2]) for p in pts_bottom]
        verts, norms, idx = [], [], []
        cxz = (sum(p[0] for p in bottom) / n, sum(p[2] for p in bottom) / n)
        for ring, ny in ((bottom, -1), (top, 1)):
            b = len(verts)
            verts.append((cxz[0], ring[0][1], cxz[1]))
            norms.append((0, ny, 0))
            for p in ring:
                verts.append(p)
                norms.append((0, ny, 0))
            for i in range(n):
                j = (i + 1) % n
                idx += [b, b + 1 + i, b + 1 + j] if ny < 0 else [b, b + 1 + j, b + 1 + i]
        for i in range(n):
            j = (i + 1) % n
            a, b2 = bottom[i], bottom[j]
            dx, dz = b2[0] - a[0], b2[2] - a[2]
            nn = (dz, 0, -dx)
            base = len(verts)
            verts += [bottom[i], bottom[j], top[j], top[i]]
            norms += [nn] * 4
            idx += [base, base + 2, base + 1, base, base + 3, base + 2]
        self.tris(color, verts, norms, idx, transform)

    def save(self, path):
        bin_parts = []
        accessors, views, meshes_prims, materials = [], [], [], []
        offset = 0

        def add_view(data, target):
            nonlocal offset
            while len(data) % 4:
                data += b'\0'
            views.append({'buffer': 0, 'byteOffset': offset, 'byteLength': len(data), 'target': target})
            bin_parts.append(data)
            offset += len(data)
            return len(views) - 1

        for k, (color, (pos, nor, ind)) in enumerate(self.parts.items()):
            # fix winding so every triangle faces the way its normals point
            fixed = []
            for t in range(0, len(ind), 3):
                a, b, c = ind[t:t + 3]
                pa, pb, pc = pos[a], pos[b], pos[c]
                e1 = [pb[i] - pa[i] for i in range(3)]
                e2 = [pc[i] - pa[i] for i in range(3)]
                cr = (e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0])
                nn = [nor[a][i] + nor[b][i] + nor[c][i] for i in range(3)]
                if sum(cr[i] * nn[i] for i in range(3)) < 0:
                    fixed += [a, c, b]
                else:
                    fixed += [a, b, c]
            pdata = b''.join(struct.pack('<3f', *p) for p in pos)
            ndata = b''.join(struct.pack('<3f', *n) for n in nor)
            idata = b''.join(struct.pack('<I', i) for i in fixed)
            pv, nv, iv = add_view(pdata, 34962), add_view(ndata, 34962), add_view(idata, 34963)
            mins = [min(p[i] for p in pos) for i in range(3)]
            maxs = [max(p[i] for p in pos) for i in range(3)]
            accessors += [
                {'bufferView': pv, 'componentType': 5126, 'count': len(pos), 'type': 'VEC3', 'min': mins, 'max': maxs},
                {'bufferView': nv, 'componentType': 5126, 'count': len(nor), 'type': 'VEC3'},
                {'bufferView': iv, 'componentType': 5125, 'count': len(fixed), 'type': 'SCALAR'},
            ]
            materials.append({'pbrMetallicRoughness': {'baseColorFactor': list(color) + [1], 'metallicFactor': 0, 'roughnessFactor': 0.8}})
            meshes_prims.append({'attributes': {'POSITION': 3 * k, 'NORMAL': 3 * k + 1}, 'indices': 3 * k + 2, 'material': k})
        binary = b''.join(bin_parts)
        doc = {'asset': {'version': '2.0', 'generator': 'RE:R starter items'}, 'scene': 0, 'scenes': [{'nodes': [0]}],
               'nodes': [{'mesh': 0}], 'meshes': [{'primitives': meshes_prims}], 'materials': materials,
               'accessors': accessors, 'bufferViews': views, 'buffers': [{'byteLength': len(binary)}]}
        js = json.dumps(doc, separators=(',', ':')).encode()
        while len(js) % 4:
            js += b' '
        total = 12 + 8 + len(js) + 8 + len(binary)
        with open(path, 'wb') as f:
            f.write(struct.pack('<III', 0x46546C67, 2, total))
            f.write(struct.pack('<II', len(js), 0x4E4F534A) + js)
            f.write(struct.pack('<II', len(binary), 0x004E4942) + binary)
