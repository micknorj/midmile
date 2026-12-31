import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';

import { VEHICLE_ASSET, unpackVehicle } from '../src/frontend/vehicle/package.ts';
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const master = '.private/vehicle-master.blend';
if (fs.existsSync(master)) assert.equal(hash(fs.readFileSync(master)), 'ed98c51215e37cbbd02d2a2f0a3e8c18b9adb4b95f1a9e62bdfa30af5660932a');
const packaged = fs.readFileSync('assets/' + VEHICLE_ASSET);
const entry = JSON.parse(fs.readFileSync('assets/manifest.json')).assets.find(item => item.id === VEHICLE_ASSET);
assert.equal(packaged.length, entry.bytes);
assert.equal(hash(packaged), entry.sha256);
assert(packaged.length <= 4 * 1024 ** 2);
const preview = process.argv.includes('--preview');
const bytes = preview ? fs.readFileSync('.local/vehicle-review/vehicle-preview.glb') : Buffer.from(await unpackVehicle(packaged));
assert.equal(bytes.readUInt32LE(0), 0x46546c67); assert.equal(bytes.readUInt32LE(4), 2); assert.equal(bytes.readUInt32LE(8), bytes.length);
const jsonLength = bytes.readUInt32LE(12), gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString());
assert(gltf.buffers.every(buffer => !buffer.uri)); assert(gltf.images.every(image => !image.uri && image.bufferView !== undefined));
assert(!/lamborghi+ni|revuelto|sant[’']?agata|aventador|hurac[aá]n|cgtrader|badge|logo|crest|wordmark/i.test(JSON.stringify(gltf)), 'Unapproved branding in metadata');
assert(!/trademark|emblem|pirelli|bridgestone|michelin|brembo|continental|bull|scorpion|p.zero|reverse/i.test(JSON.stringify(gltf)));
assert(gltf.materials.find(m => m.name === 'SatinWhite').extensions.KHR_materials_clearcoat.clearcoatFactor > 0);
assert.deepEqual(gltf.materials.filter(m => m.emissiveFactor?.some(x => x > 0)).map(m => m.name).sort(), ['Headlamp','LightGuide','TailLamp']);
const cover=gltf.materials.find(m=>m.name==='LampCover');
assert.equal(cover.alphaMode,'BLEND');
assert(cover.pbrMetallicRoughness.baseColorFactor[3]<.25);
assert(cover.extensions.KHR_materials_clearcoat.clearcoatRoughnessFactor<.15);
const projector=gltf.meshes[gltf.nodes.find(n=>n.name==='BodyHead').mesh].primitives[0];
assert.equal(gltf.materials[projector.material].name,'Headlamp');
assert.equal(gltf.accessors[projector.attributes.TEXCOORD_0].count,gltf.accessors[projector.attributes.POSITION].count);
const triangleCount = mesh => mesh.primitives.reduce((sum, p) => sum + gltf.accessors[p.indices].count / 3, 0);
const visualBounds = new Box3(), counts = { visual: 0, shadow: 0, collision: 0, visualCalls: 0 };
function visit(index, parent = new Matrix4(), role = 'visual') {
  const node = gltf.nodes[index], local = new Matrix4().compose(new Vector3(...(node.translation ?? [0, 0, 0])), new Quaternion(...(node.rotation ?? [0, 0, 0, 1])), new Vector3(...(node.scale ?? [1, 1, 1])));
  const world = parent.clone().multiply(node.matrix ? new Matrix4().fromArray(node.matrix) : local);
  if (node.extras?.role === 'shadowOnly') role = 'shadow';
  if (node.extras?.role === 'collisionOnly') role = 'collision';
  if (node.mesh !== undefined) {
    const mesh = gltf.meshes[node.mesh]; counts[role] += triangleCount(mesh);
    if (role === 'visual') {
      counts.visualCalls += mesh.primitives.length;
      for (const p of mesh.primitives) { const accessor = gltf.accessors[p.attributes.POSITION]; visualBounds.union(new Box3(new Vector3(...accessor.min), new Vector3(...accessor.max)).applyMatrix4(world)); }
    }
  }
  for (const child of node.children ?? []) visit(child, world, role);
}
for (const scene of gltf.scenes) for (const node of scene.nodes) visit(node);
assert(counts.visual >= 65000 && counts.visual <= 95000); assert(counts.shadow > 0 && counts.shadow <= 7000); assert.equal(counts.collision, 48); assert.equal(counts.visualCalls, 23);
const vertices = gltf.meshes.flatMap(m => m.primitives).reduce((n, p) => n + gltf.accessors[p.attributes.POSITION].count, 0);
console.log({ vertices, meshes: gltf.meshes.length, materials: gltf.materials.length, packagedBytes: preview ? bytes.length + 44 : packaged.length });
const colliders = gltf.nodes.filter(node => node.extras?.shape === 'box'); assert.equal(colliders.length, 4);
for (const wheel of ['FL', 'FR', 'RL', 'RR']) {
  assert(gltf.nodes.some(node => node.name === `Wheel_${wheel}Steer`)); assert(gltf.nodes.some(node => node.name === `Wheel_${wheel}Surface`));
  assert(gltf.nodes.some(node => node.name === `BrakeCaliper${wheel}`));
}
const binary = bytes.subarray(28 + jsonLength);
// Measure the emitting surface on the oblique plane of each rear quarter.
// A joined outer lens or extra red trim would inflate this silhouette.
const tail = gltf.meshes[gltf.nodes.find(n=>n.name==='BodyTail').mesh].primitives[0];
const ruby = gltf.materials[tail.material];
assert.equal(ruby.name,'TailLamp');
assert(ruby.emissiveFactor[0]>.5 && ruby.emissiveFactor[1]<.002 && ruby.emissiveFactor[2]<.02);
function dataOffset(id) {
  const a=gltf.accessors[id];
  return (gltf.bufferViews[a.bufferView].byteOffset??0)+(a.byteOffset??0);
}
const pos=tail.attributes.POSITION;
assert.equal(gltf.accessors[pos].componentType,5126);
assert.equal(gltf.accessors[tail.indices].componentType,5123);
const rear=Array.from({length:gltf.accessors[pos].count},(_,i)=>{
  const start=dataOffset(pos)+i*12;
  const x=binary.readFloatLE(start),y=binary.readFloatLE(start+4),z=binary.readFloatLE(start+8);
  assert(Math.abs(x)>.35&&Math.abs(x)<.89&&y>.65&&y<.815&&z<-1.84,'Unrelated surface in tail guide');
  return {s:Math.abs(x)*Math.sqrt(.75)+z*.5,y,side:Math.sign(x)};
});
const projectedArea=[0,0],indexStart=dataOffset(tail.indices);
for(let i=0;i<gltf.accessors[tail.indices].count;i+=3){
  const [a,b,c]=[0,1,2].map(j=>rear[binary.readUInt16LE(indexStart+2*(i+j))]);
  assert(a.side===b.side&&a.side===c.side,'Tail guides joined across car');
  const area=((c.s-a.s)*(b.y-a.y)-(b.s-a.s)*(c.y-a.y))*a.side*.5;
  assert(area>0,'Folded or degenerate tail guide');
  projectedArea[Number(a.side>0)]+=area;
}
assert(projectedArea.every(area=>area>.008&&area<.011),'Unexpected tail guide width');
assert(Math.abs(projectedArea[0]-projectedArea[1])<.00001,'Unequal tail guide silhouettes');
console.log({tailGuideAreaCm2:projectedArea.map(area=>Number((area*1e4).toFixed(2)))});
let textureBytes = 0;
const textures = gltf.images.map(image => { const view = gltf.bufferViews[image.bufferView], png = binary.subarray(view.byteOffset, view.byteOffset + view.byteLength); const width = png.readUInt32BE(16), height = png.readUInt32BE(20); textureBytes += width * height * 4 * 4 / 3; return { width, height }; });
assert.deepEqual(textures,[{width:1024,height:1024},{width:2048,height:2048}]);
for(const [index,name] of ['CarbonComposite','TireRubber'].entries()){
  const normal=gltf.materials.find(m=>m.name===name).normalTexture;
  assert.equal(gltf.textures[normal.index].source,index);
  assert(normal.scale > 0);
}
assert(gltf.nodes.some(n=>n.name==='ActiveWingPivot'));
console.log(JSON.stringify({ bytes: bytes.length, ...counts, dimensions: visualBounds.getSize(new Vector3()).toArray(), textures, textureMiB: textureBytes / 1048576, license: gltf.asset.extras.licenseStatus, masterVerified: fs.existsSync(master) }, null, 2));
