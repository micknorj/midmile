"""Lamp geometry for the verified Midmile handoff. Run via vehicle-preview.py."""
import math
import struct

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree


class Surface:
    def __init__(self):
        self.points, self.normals, self.uv, self.indices = [], [], [], []

    def vertex(self, point, normal, uv=None):
        self.points.append(point)
        self.normals.append(normal.normalized())
        if uv is not None:
            self.uv.append(uv)
        return len(self.points) - 1

    def triangle(self, a, b, c):
        ab, ac = self.points[b] - self.points[a], self.points[c] - self.points[a]
        n = ab.cross(ac)
        if n.length_squared < 1e-22:
            raise ValueError("Empty lens triangle")
        if n.dot(self.normals[a] + self.normals[b] + self.normals[c]) < 0:
            b, c = c, b
        self.indices.extend((a, b, c))

    def quad(self, a, b, c, d):
        self.triangle(a, b, c)
        self.triangle(a, c, d)

    def append(self, other):
        base = len(self.points)
        self.points.extend(other.points)
        self.normals.extend(other.normals)
        self.indices.extend(base+i for i in other.indices)


def rear_guide(out, housing, side, centre):
    # Develop each fork on an oblique plane so the upper blade can wrap
    # around the rear quarter. Cast back onto the actual curved housing.
    across = Vector((side*math.sqrt(.75), 0, .5))
    facing = Vector((side*.5, 0, -math.sqrt(.75)))
    origin = Vector((centre+side*.705, 0, -2.128))

    def vertex(s, h, crown=0):
        start = origin+across*s+Vector((0,h,0))+facing*.25
        point, normal, _, _ = housing.ray_cast(start, -facing, .5)
        if point is None:
            raise ValueError("Guide leaves housing at %.4f, %.4f" % (s, h))
        if normal.dot(facing)<0:
            normal.negate()
        return out.vertex(point+facing*(.0038+.0014*crown), facing.lerp(normal, .52))

    # Three mitred branches share one crown and all three seam vertices.
    # The long stem is 16 mm wide. All tips taper to less than 3 mm.
    top = (.014, .748)
    bottom = (.014, .732)
    fork = (.047, .7386)
    hub = (.014, .74)
    corners = {p:vertex(*p) for p in (top, bottom, fork)}
    ridge = vertex(*hub, 1)
    for first, last, end, steps in (
            (top, bottom, (-.326, .743), 48),
            (bottom, fork, (.185, .691), 36),
            (fork, top, (.224, .781), 40)):
        previous = (corners[first], ridge, corners[last])
        for step in range(1, steps+1):
            t = step/steps
            s = hub[0]+(end[0]-hub[0])*t
            h = hub[1]+(end[1]-hub[1])*t
            radius = .008*(1-.21*t*t)*(1-.84*max(0, (t-.82)/.18))
            row = []
            for index, start in enumerate((first, hub, last)):
                # The inner edge starts further along the fork. Keep it
                # continuous across the split with a shared miter.
                ds = (start[0]-hub[0])*(1-t)
                slope = (end[1]-hub[1])/(end[0]-hub[0])
                dy = (start[1]-hub[1]-slope*(start[0]-hub[0]))*radius/.008
                row.append(vertex(s+ds, h+ds*slope+dy, int(index==1)))
            for j in range(2):
                out.quad(previous[j], previous[j+1], row[j+1], row[j])
            previous = row


def guides(out, reflect):
    # The guide is a single continuous surface: three rounded arms share
    # a triangular hub. Neither intersecting strips nor a printed decal.
    hub = Vector((.821, .434, 2.15))
    normal = Vector((.66, .27, .7)).normalized()
    arms = [
        ((.495, .406, 2.335), .034, (.49, .04, .87), .0055),
        ((.881, .269, 2.014), -.02, (.91, -.04, .41), .0058),
        ((.875, .601, 1.895), .088, (.4, .74, .54), .006),
    ]

    def path(arm, t):
        end, bend, facing, _ = arms[arm]
        p = hub.lerp(Vector(end), t)
        p.z += bend*t*(1-t)
        n = normal.lerp(Vector(facing), min(1, t*5)).normalized()
        # The outboard bevel curves back towards the intake. Keep the blade
        # in the gap between the bezel and cover along the entire lower limb.
        if arm == 1:
            p += n*(.03*t*(1-t)+.003*t)
        return p, n

    tangents = [(path(i, .02)[0]-hub).normalized() for i in range(3)]
    corners = []
    for i, tangent in enumerate(tangents):
        bisector = (tangent + tangents[(i+1) % 3]).normalized()
        corners.append(out.vertex(reflect(hub+bisector*.0074), reflect(normal, True)))
    centre = out.vertex(reflect(hub+normal*.0014), reflect(normal, True))
    for i, (_, _, _, radius) in enumerate(arms):
        previous = (corners[i-1], centre, corners[i])
        # Smooth curvature and a short tapered end. Edges share the same
        # cross-section on both sides of each joint.
        for step in range(1, 21):
            t = step/20
            p, facing = path(i, t)
            tangent = (path(i, t+.001)[0]-path(i, t-.001)[0]).normalized()
            axis = facing.cross(tangent).normalized()
            if reflect(axis, True).dot(out.points[corners[i]]-out.points[corners[i-1]]) < 0:
                axis.negate()
            width = radius*(1-.22*t*t)*(1-.81*max(0., (t-.89)/.11))
            row = []
            for s in (-1, 0, 1):
                v = p + axis*(width*s) + facing*(.0014*(1-s*s))
                row.append(out.vertex(reflect(v), reflect(facing+axis*(.36*s), True)))
            for j in range(2):
                out.quad(previous[j], previous[j+1], row[j+1], row[j])
            previous = row


def projector(glass, trim, reflect, centre, rx, ry):
    # Recess the convex face inside concentric brushed metal lips. The UV
    # radius is used only by the glass iris, independently of the running light.
    segments = 28
    depth = .011
    def ring(surface, radius, z, slope, lens=False):
        row = []
        for i in range(segments):
            a = i*math.tau/segments
            x, y = math.cos(a), math.sin(a)
            p = centre+Vector((x*radius*rx, y*radius*ry, z))
            n = Vector((x*slope, y*slope*rx/ry, 1))
            uv = (.5+.5*x*radius, .5+.5*y*radius) if lens else None
            row.append(surface.vertex(reflect(p), reflect(n, True), uv))
        return row

    def join(surface, a, b):
        for i in range(segments):
            surface.quad(a[i-1], a[i], b[i], b[i-1])

    middle = glass.vertex(reflect(centre+Vector((0, 0, depth))),
                          Vector((0, 0, 1)), (.5, .5))
    previous = None
    for radius in (.24, .49, .72, .9, 1):
        row = ring(glass, radius, depth*(1-radius**2), 2*depth*radius/rx, True)
        if previous:
            join(glass, previous, row)
        else:
            for i in range(segments):
                glass.triangle(middle, row[i-1], row[i])
        previous = row
    previous = None
    for radius, z, slope in ((1.025, -.002, -4), (1.03, .009, -2),
                             (1.1, .011, 0), (1.21, .007, 1), (1.26, -.009, 5)):
        row = ring(trim, radius, z, slope)
        if previous:
            join(trim, previous, row)
        previous = row


def build_optics(doc, nodes, binary, replacements, graph, axes, offset):
    def primitive(name):
        return doc["meshes"][nodes[name]["mesh"]]["primitives"][0]

    def read(index, fmt):
        a = doc["accessors"][index]
        view = doc["bufferViews"][a["bufferView"]]
        start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
        return list(struct.iter_unpack(fmt, binary[start:start+view["byteLength"]]))

    def rig_part(name, remove=()):
        prim = primitive(name)
        src = prim["attributes"]
        points, normals = [read(src[key], "<3f") for key in ("POSITION", "NORMAL")]
        triangles = read(prim["indices"], "<3H")
        out, mapped = Surface(), {}
        for i, tri in enumerate(triangles):
            if any(start <= i < start+count for start, count in remove):
                continue
            for index in tri:
                if index not in mapped:
                    mapped[index] = out.vertex(Vector(points[index]), Vector(normals[index]))
                out.indices.append(mapped[index])
        if len(triangles)-len(out.indices)//3 != sum(count for _, count in remove):
            raise ValueError("Unexpected cover topology")
        return out

    def write(name, surface):
        prim = primitive(name)
        def stream(binding, key, fmt, data, kind):
            indexed = key == "indices"
            if key not in binding:
                binding[key] = len(doc["accessors"])
                doc["accessors"].append(dict(bufferView=len(doc["bufferViews"]), type=kind,
                                             componentType=5123 if indexed else 5126))
                doc["bufferViews"].append(dict(buffer=0, byteLength=0, target=34963 if indexed else 34962))
            accessor = doc["accessors"][binding[key]]
            accessor["count"] = len(data)
            if key == "POSITION":
                for bound, op in (("min", min), ("max", max)):
                    accessor[bound] = [op(p[j] for p in data) for j in range(3)]
            pack = struct.Struct(fmt).pack
            replacements[accessor["bufferView"]] = b"".join(pack(*v) for v in data)
        if len(surface.points)>65535 or (surface.uv and len(surface.uv)!=len(surface.points)):
            raise ValueError("Invalid optical buffer")
        stream(prim, "indices", "<H", [(i,) for i in surface.indices], "SCALAR")
        stream(prim["attributes"], "POSITION", "<3f", surface.points, "VEC3")
        stream(prim["attributes"], "NORMAL", "<3f", surface.normals, "VEC3")
        if surface.uv:
            stream(prim["attributes"], "TEXCOORD_0", "<2f", surface.uv, "VEC2")

    def add(name, material):
        node = dict(name=name, mesh=len(doc["meshes"]), extras=dict(role="visual"))
        nodes["VehicleVisual"]["children"].append(len(doc["nodes"]))
        nodes[name] = node
        doc["nodes"].append(node)
        doc["meshes"].append(dict(name=name+"Mesh", primitives=[
            dict(attributes={}, material=len(doc["materials"]))]))
        doc["materials"].append(dict(name=name, **material))

    # These are primitive-local face ranges of the SHA-256 pinned reviewed rig:
    # the two guide covers, two front windows and two old projector caps. All
    # were merged with opaque bumper trim. Compact the unused vertices too.
    trim = rig_part("BodyTrim", [(1501,431), (3948,431), (8102,81), (9959,81),
                                  (8399,124), (12085,124)])
    metal = rig_part("BodyMetal")
    cover, guide, lenses = Surface(), Surface(), Surface()
    # Select by physical envelope and connectivity in the verified master.
    # Retain the continuous exterior skins with their original split normals.
    skins = set()
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH" or not obj.active_material or "glass" not in obj.active_material.name.lower():
            continue
        part = obj.evaluated_get(graph)
        mesh = part.data
        mesh.calc_loop_triangles()
        count = len(mesh.loop_triangles)
        if count not in (959,182):
            continue
        corners = [axes(part.matrix_world @ Vector(p)) for p in part.bound_box]
        side = 1 if min(p.x for p in corners) > .4 else -1
        if min(p.x*side for p in corners)<.4 or min(p.z for p in corners)<1.75:
            continue
        skins.add((count, side))
        normal_matrix = part.matrix_world.to_3x3().inverted().transposed()
        mapped = {}
        for tri in mesh.loop_triangles:
            indices = []
            for k in tri.loops:
                point = axes(part.matrix_world @ mesh.vertices[mesh.loops[k].vertex_index].co)+offset
                normal = axes(normal_matrix @ mesh.corner_normals[k].vector).normalized()
                key = tuple(point)+tuple(normal)
                if key not in mapped:
                    mapped[key] = cover.vertex(point, normal)
                indices.append(mapped[key])
            cover.triangle(*indices)
    if len(skins) != 4 or len(cover.indices) != 6*(959+182):
        raise ValueError("Unexpected lamp skins")
    for side in (-1, 1):
        def reflect(v, normal=False):
            return Vector((side*v.x + (0 if normal else (1-side)*offset.x), v.y, v.z))
        guides(guide, reflect)
        projector(lenses, metal, reflect, Vector((.7598, .556, 1.951)), .028, .021)
        projector(lenses, metal, reflect, Vector((.667, .535, 1.975)), .024, .016)

    # Reject hidden crossings even when no diagnostic camera sees the seam.
    # Test against the final reduced surfaces, including the new shrouds.
    def tree(surface):
        faces = list(zip(*[iter(surface.indices)]*3))
        return BVHTree.FromPolygons(surface.points, faces, all_triangles=True)

    # The original rig used one red material for bezels, reflectors, roof
    # detail, and inserts. Remove both old three-piece inserts. Keep the
    # shells and passive parts in the existing dark trim draw.
    housing = rig_part("BodyTail", [(0,791), (2097,162)])
    trim.append(rig_part("BodyTail", [(385,256)]))
    backing = tree(housing)
    tail = Surface()
    for side in (-1, 1):
        rear_guide(tail, backing, side, offset.x)

    paint = primitive("BodyPaint")
    def replaced(accessor, fmt):
        view = doc["accessors"][accessor]["bufferView"]
        return list(struct.iter_unpack(fmt, replacements[view]))

    body = BVHTree.FromPolygons(replaced(paint["attributes"]["POSITION"], "<3f"),
                                replaced(paint["indices"], "<3H"), all_triangles=True)
    obstacles = (tree(trim), tree(metal), tree(cover), body)
    for emitter in (guide, lenses, tail):
        shape = tree(emitter)
        if any(shape.overlap(other) for other in obstacles):
            raise ValueError("Lamp emitter intersects bodywork or cover")

    def physical(base, metal, rough, coat):
        return dict(pbrMetallicRoughness=dict(baseColorFactor=base, metallicFactor=metal,
                                              roughnessFactor=rough),
                    extensions=dict(KHR_materials_clearcoat=dict(clearcoatFactor=coat,
                                                                  clearcoatRoughnessFactor=.085)))
    add("LightGuide", dict(doubleSided=True, emissiveFactor=[.82,.9,1],
                           pbrMetallicRoughness=dict(baseColorFactor=[.38,.44,.53,1],
                                                     metallicFactor=.04, roughnessFactor=.32)))
    add("LampCover", dict(alphaMode="BLEND", **physical([.115,.155,.21,.14], 0, .095, .84)))
    doc["materials"][primitive("BodyHead")["material"]] = dict(
        name="Headlamp", emissiveFactor=[.79,.91,1], **physical([.01,.022,.043,1], .12, .09, .9))
    for name, surface in (("BodyHead", lenses), ("BodyTrim", trim), ("BodyMetal", metal),
                          ("LightGuide", guide), ("LampCover", cover), ("BodyTail", tail)):
        write(name, surface)
