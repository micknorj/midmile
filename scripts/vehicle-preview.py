"""In-memory Blender reduction. Never save changes to the source scene."""
import hashlib
import json
import math
import runpy
import struct
import sys
import zlib
from pathlib import Path

import bpy
import bmesh
from mathutils import Vector

root = Path(__file__).resolve().parents[1]
private = root / ".private"
master = private / "vehicle-master.blend"
if not bpy.app.background or private.is_symlink() or master.resolve().parent != private:
    raise ValueError("Expected a local master and background mode")
if hashlib.sha256(master.read_bytes()).hexdigest() != "ed98c51215e37cbbd02d2a2f0a3e8c18b9adb4b95f1a9e62bdfa30af5660932a":
    raise ValueError("Master differs from the verified handoff")
data = sys.stdin.buffer.read()
bpy.ops.wm.open_mainfile(filepath=str(master), load_ui=False, use_scripts=False)
size = struct.unpack_from("<I", data, 12)[0]
doc = json.loads(data[20:20+size])
binary = data[28+size:]
nodes = {n["name"]: n for n in doc["nodes"]}
primitive = doc["meshes"][nodes["BodyPaint"]["mesh"]]["primitives"][0]
positions = doc["accessors"][primitive["attributes"]["POSITION"]]
graph = bpy.context.evaluated_depsgraph_get()
panels = []
for obj in bpy.context.scene.objects:
    if obj.type != "MESH" or len(obj.material_slots) != 1 or not obj.active_material:
        continue
    if obj.active_material.name not in {"M_CarPaint", "car_paint_v3_03"}:
        continue
    part = obj.evaluated_get(graph)
    # The deployable wing has its own pivot and material in the runtime rig.
    if all((part.matrix_world @ Vector(p)).y > 1.85 for p in part.bound_box):
        continue
    panels.append(part)
if len(panels) != 11:
    raise ValueError("Unexpected body panel selection")


def axes(v):
    return Vector((v.x, v.z, -v.y))


# Align the original panel envelope, without scaling the car or its wheelbase.
points = [axes(o.matrix_world @ v.co) for o in panels for v in o.data.vertices]
offset = Vector(positions["max"]) - Vector([max(p[i] for p in points) for i in range(3)])
if offset.length > .01:
    raise ValueError("Unexpected panel transform")
def close_mount(part):
    # Rebuild the nose across the recessed emblem socket. The verified master
    # has matching edge counts on both sides of this small curved patch.
    bm = bmesh.new()
    bm.from_mesh(part.data)
    bm.verts.ensure_lookup_table()
    remove = []
    for v in bm.verts:
        x, y, z = part.matrix_world @ v.co
        if abs(x) < .048 and -2.531 < y < -2.452 and z > .35:
            remove.append(v)
    if len(remove) != 129:
        raise ValueError("Unexpected nose topology")
    front = [bm.verts[i] for i in (545, 1108, 1100, 1099, 1090, 1091, 1093)]
    back = [bm.verts[i] for i in (1301, 1024, 1022, 1023, 1021, 1019, 981)]
    sides = [(bm.verts[a], bm.verts[b]) for a, b in [(1128, 1062), (1144, 984), (1303, 983)]]
    bmesh.ops.delete(bm, geom=remove, context='VERTS')
    rows = [front]
    for left, right in sides:
        fraction = (left.co-front[0].co).length / (back[0].co-front[0].co).length
        lift = left.co-front[0].co.lerp(back[0].co, fraction)
        rows.append([left] + [bm.verts.new(a.co.lerp(b.co, fraction)+lift)
                              for a, b in zip(front[1:-1], back[1:-1])] + [right])
    rows.append(back)
    faces = []
    for low, high in zip(rows, rows[1:]):
        for i in range(6):
            face = bm.faces.new((low[i], low[i+1], high[i+1], high[i]))
            face.smooth = True
            faces.append(face)
    if not all(e.is_contiguous for f in faces for e in f.edges):
        raise ValueError("Open or inverted nose seam")
    mesh = bpy.data.meshes.new("Panel")
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    return mesh


vertices, indices = {}, bytearray()
coords, normals = bytearray(), bytearray()
# Collapse edges independently per panel. Keep fine vents, shut lines and
# the rebuilt nose intact, with split loop normals at creases.
prepared = []
for obj in panels:
    mesh = close_mount(obj) if min((obj.matrix_world @ Vector(p)).y for p in obj.bound_box) < -2.55 else obj.data
    matrix = obj.matrix_world.copy()
    if mesh is obj.data and len(mesh.loop_triangles) > 2400:
        reduced = bpy.data.objects.new("Panel", mesh.copy())
        bpy.context.collection.objects.link(reduced)
        modifier = reduced.modifiers.new("Curvature", 'DECIMATE')
        modifier.ratio = .595
        modifier.use_collapse_triangulate = True
        prepared.append((reduced, None, matrix))
    else:
        prepared.append((None, mesh.copy(), matrix))

graph = bpy.context.evaluated_depsgraph_get()
for reduced, mesh, matrix in prepared:
    if reduced:
        mesh = reduced.evaluated_get(graph).data
    mesh.calc_loop_triangles()
    normal_matrix = matrix.to_3x3().inverted().transposed()
    for tri in mesh.loop_triangles:
        loops = tri.loops if matrix.to_3x3().determinant() > 0 else reversed(tri.loops)
        for loop in loops:
            point = axes(matrix @ mesh.vertices[mesh.loops[loop].vertex_index].co) + offset
            normal = axes(normal_matrix @ mesh.corner_normals[loop].vector).normalized()
            # Keep split normals at panel gaps. Quantize only normal direction.
            position = struct.pack("<3f", *point)
            direction = struct.pack("<3hxx", *(round(x*32767) for x in normal))
            key = position + direction
            if key not in vertices:
                vertices[key] = len(vertices)
                coords.extend(position)
                normals.extend(direction)
            indices.extend(struct.pack("<H", vertices[key]))

replacements = {}
for index, stream, stride in [(primitive["attributes"]["POSITION"], coords, 12),
                              (primitive["attributes"]["NORMAL"], normals, 8),
                              (primitive["indices"], indices, 2)]:
    accessor = doc["accessors"][index]
    accessor["count"] = len(stream)//stride
    replacements[accessor["bufferView"]] = stream
    if stream is normals:
        accessor.update(componentType=5122, normalized=True)
        doc["bufferViews"][accessor["bufferView"]]["byteStride"] = stride
for key, measure in (("min", min), ("max", max)):
    boundary = [measure(p[i] for p in struct.iter_unpack("<3f", coords)) for i in range(3)]
    if (Vector(boundary) - Vector(positions[key])).length > .004:
        raise ValueError("Body bounds changed")
    positions[key] = boundary

# Periodic tangent-space relief. One pixel per sample, no decals,
# external maps, source image metadata, lettering or sidewall markings.
def normal_png(width, period, height):
    def chunk(tag, content):
        return struct.pack(">I", len(content)) + tag + content + struct.pack(">I", zlib.crc32(tag + content))
    rows = []
    for y in range(period):
        row = bytearray(b"\0")
        for x in range(period):
            dx = height(x-1, y) - height(x+1, y)
            dy = height(x, y+1) - height(x, y-1)
            length = math.sqrt(1 + dx*dx + dy*dy)
            row.extend(round(127.5 * (1 + v/length)) for v in (dx, dy, 1))
        rows.append(bytes(row) + bytes(row[1:]) * (width//period-1))
    header = struct.pack(">IIBBBBB", width, width, 8, 2, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(b"".join(rows)*(width//period), 9)) + chunk(b"IEND", b""))

def weave(x, y):
    u, v = math.pi*x/8, math.pi*y/8
    return .33*math.cos(u)*math.cos(v) + .045*math.cos(4*(u+v))

def tread(x, y):
    u = abs(x%128-64)
    channel = min(abs(u-20), abs(u-49))
    notch = abs((y+u*.52)%32-16)
    return -.9*max(0, 1-channel/4) - .43*max(0, 1-notch/2.5) + .035*math.cos(math.pi*(x+y)/2)

for image, png in zip(doc["images"], [normal_png(1024, 16, weave), normal_png(2048, 128, tread)]):
    replacements[image["bufferView"]] = png
doc["asset"]["generator"] = "Midmile vehicle exporter"
doc["asset"]["extras"]["licenseStatus"] = "incorporated-game-use-only"
materials = {m["name"]: m for m in doc["materials"]}
materials["SatinWhite"]["pbrMetallicRoughness"].update(
    baseColorFactor=[.835, .832, .82, 1], metallicFactor=.12, roughnessFactor=.37)
materials["SatinWhite"]["extensions"] = {"KHR_materials_clearcoat": {
    "clearcoatFactor": .38, "clearcoatRoughnessFactor": .26}}
for name, metal, rough in [("PrivacyGlass", .16, .16), ("CarbonComposite", .04, .43),
                           ("Gunmetal", .78, .36), ("TireRubber", 0, .84)]:
    materials[name]["pbrMetallicRoughness"].update(metallicFactor=metal, roughnessFactor=rough)
materials["TireRubber"]["normalTexture"]["scale"] = .5
materials["CarbonComposite"]["normalTexture"]["scale"] = .22
# The optics builder receives the same evaluated master and approved rig.
# No source image, node identifier or material name enters the handoff.
build_optics = runpy.run_path(str(root / "scripts/vehicle-optics.py"))["build_optics"]
build_optics(doc, nodes, binary, replacements, graph, axes, offset)
materials["TailLamp"].update(emissiveFactor=[.69, .0004, .009], doubleSided=False)
materials["TailLamp"]["pbrMetallicRoughness"].update(
    baseColorFactor=[.105, .001, .004, 1], metallicFactor=.08, roughnessFactor=.25)
# Keep the rear inset as a passive trim surface with no reverse function.
inset = materials["ReverseLamp"]
inset.update(name="RearInset", emissiveFactor=[0, 0, 0])
inset["pbrMetallicRoughness"].update(baseColorFactor=[.032, .033, .034, 1])
nodes["BodyReverse"]["name"] = "RearInset"
doc["meshes"][nodes["BodyReverse"]["mesh"]]["name"] = "Inset"
doc["extensionsUsed"] = ["KHR_materials_clearcoat", "KHR_mesh_quantization"]
doc["extensionsRequired"] = ["KHR_mesh_quantization"]
payload = bytearray()
for i, view in enumerate(doc["bufferViews"]):
    start = view.get("byteOffset", 0)
    block = replacements.get(i, binary[start:start+view["byteLength"]])
    payload.extend(bytes(-len(payload) % 4))
    view.update(byteOffset=len(payload), byteLength=len(block))
    payload.extend(block)
doc["buffers"][0]["byteLength"] = len(payload)
payload.extend(bytes(-len(payload) % 4))
meta = json.dumps(doc, separators=(",", ":")).encode()
meta += b" " * (-len(meta) % 4)
total = len(meta)+len(payload)+28
print("Preview", len(vertices), "vertices", len(indices)//6, "panel triangles", total, "bytes")
if total + 44 > 4*1024**2:
    raise ValueError("Exceeds the protected resource budget")
result = struct.pack("<4sIII4s", b"glTF", 2, total, len(meta), b"JSON") + meta
result += struct.pack("<I4s", len(payload), b"BIN\0") + payload
with (root / ".local/vehicle-review/vehicle-preview.glb").open("wb") as output:
    output.write(result)
