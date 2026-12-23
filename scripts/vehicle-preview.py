"""Blender background build. Only the local preview changes; retain both verified inputs."""
import hashlib
import json
import struct
from pathlib import Path

import bpy
import bmesh
from mathutils import Vector

root = Path(__file__).resolve().parents[1]
private = root / ".private"
master = private / "vehicle-master.blend"
base = private / "vehicle-optimized.glb"
if private.is_symlink() or private.resolve().parent != root or Path(bpy.data.filepath).resolve() != master:
    raise ValueError("Open the verified local master in background mode")
if not bpy.app.background:
    raise ValueError("Use Blender background mode")
for path in (master, base):
    signature = hashlib.sha256(path.read_bytes()).hexdigest()
    if f"'{path.name}': '{signature}'" not in (root / "scripts/validate-vehicle.mjs").read_text():
        raise ValueError("Input differs from the verified handoff")

# Preserve the unbranded moving parts, closed shell, underside, texture maps
# and both proxy rigs. Only the static paint primitive needs higher curvature.
data = base.read_bytes()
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
for obj in panels:
    mesh = close_mount(obj) if min((obj.matrix_world @ Vector(p)).y for p in obj.bound_box) < -2.55 else obj.data
    mesh.calc_loop_triangles()
    matrix = obj.matrix_world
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

materials = {m["name"]: m for m in doc["materials"]}
materials["SatinWhite"]["extensions"] = {"KHR_materials_clearcoat": {
    "clearcoatFactor": .38, "clearcoatRoughnessFactor": .26}}
for name, metal, rough in [("PrivacyGlass", .16, .16), ("CarbonComposite", .04, .43),
                           ("Gunmetal", .78, .36), ("TireRubber", 0, .84)]:
    materials[name]["pbrMetallicRoughness"].update(metallicFactor=metal, roughnessFactor=rough)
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
with (private / "vehicle-preview.glb").open("xb") as output:
    output.write(result)
