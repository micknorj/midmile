import {expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {VEHICLE_ASSET,VEHICLE_SHA256,unpackVehicle} from '../../src/frontend/vehicle/package';

function connectedSurfaces(indices:Uint16Array, vertexCount:number) {
  const links = Array.from({length:vertexCount}, (_,i)=>i);
  function root(i:number) {
    while (links[i]!==i) i=links[i];
    return i;
  }
  for (let i=0;i<indices.length;i+=3) {
    const a=root(indices[i]);
    links[root(indices[i+1])]=a;
    links[root(indices[i+2])]=a;
  }
  return new Set(links.map(root)).size;
}

it('keeps two continuous running guides and four independently shaded projectors behind clear covers',async()=>{
  const bytes=await unpackVehicle(new Uint8Array(readFileSync('assets/'+VEHICLE_ASSET)));
  const size=new DataView(bytes).getUint32(12,true);
  const gltf=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,size)));
  const cover=gltf.materials.find((m:{name:string})=>m.name==='LampCover');
  expect(cover.alphaMode).toBe('BLEND');
  expect(cover.pbrMetallicRoughness.baseColorFactor[3]).toBeLessThan(.25);
  for(const [name,parts] of [['LightGuide',2],['Headlamp',4],['TailLamp',2]] as const){
    const material=gltf.materials.findIndex((m:{name:string})=>m.name===name);
    const surfaces=gltf.meshes.flatMap((m:{primitives:{material:number}[]})=>m.primitives)
      .filter((p:{material:number})=>p.material===material);
    expect(surfaces).toHaveLength(1);
    const {indices,attributes}=surfaces[0],accessor=gltf.accessors[indices];
    const positions=gltf.accessors[attributes.POSITION],buffer=gltf.bufferViews[accessor.bufferView];
    expect(accessor.componentType).toBe(5123);
    const start=28+size+(buffer.byteOffset??0)+(accessor.byteOffset??0);
    const triangles=new Uint16Array(bytes,start,accessor.count);
    expect(triangles.every(i=>i<positions.count)).toBe(true);
    expect(connectedSurfaces(triangles,positions.count)).toBe(parts);
    if(name==='TailLamp'){
      const offset=28+size+(gltf.bufferViews[positions.bufferView].byteOffset??0)+(positions.byteOffset??0);
      const xyz=new Float32Array(bytes,offset,positions.count*3);
      for(const side of [-1,1]){
        const heights=(min:number,max:number)=>Array.from({length:positions.count},(_,i)=>i*3)
          .filter(i=>xyz[i]*side>min&&xyz[i]*side<max).map(i=>xyz[i+1]);
        const stem=heights(.45,.62),tips=heights(.81,.89);
        expect(stem.length).toBeGreaterThan(15);
        expect(Math.max(...stem)-Math.min(...stem)).toBeLessThan(.019);
        expect(Math.max(...tips)-Math.min(...tips)).toBeGreaterThan(.07);
        expect(tips.every(y=>y<.72||y>.75)).toBe(true);
      }
    }
    if(name==='Headlamp') expect(gltf.accessors[attributes.TEXCOORD_0].count).toBe(positions.count);
  }
});

it('authenticates the unbranded vehicle and retains both full-size embedded detail maps',async()=>{
 const packed=new Uint8Array(readFileSync('assets/'+VEHICLE_ASSET));
 const bytes=await unpackVehicle(packed);
 expect(createHash('sha256').update(new Uint8Array(bytes)).digest('hex')).toBe(VEHICLE_SHA256);
 const header=new DataView(bytes);expect(header.getUint32(0,true)).toBe(0x46546c67);
 expect(header.getUint32(8,true)).toBe(bytes.byteLength);
 expect(bytes.byteLength+44).toBe(packed.byteLength);
 const gltf=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,header.getUint32(12,true))));
 expect(JSON.stringify(gltf)).not.toMatch(/lamborghi+ni|revuelto|sant[’']?agata|aventador|hurac[aá]n|cgtrader|badge|logo|crest|emblem|wordmark/i);
 const binary=28+header.getUint32(12,true);
 const maps=gltf.images.map(({bufferView}:{bufferView:number})=>{
   const {byteOffset=0,byteLength}=gltf.bufferViews[bufferView];
   const image=new DataView(bytes,binary+byteOffset,byteLength);
   expect(image.getUint32(0)).toBe(0x89504e47);
   return [image.getUint32(16),image.getUint32(20)];
 });
 expect(maps).toEqual(expect.arrayContaining([[1024,1024],[2048,2048]]));
 for(const wheel of ['FL','FR','RL','RR'])for(const suffix of ['Steer','Surface'])expect(gltf.nodes.some((n:{name:string})=>n.name===`Wheel_${wheel}${suffix}`)).toBe(true);
 expect(gltf.nodes.filter((n:{extras?:{shape?:string}})=>n.extras?.shape==='box')).toHaveLength(4);
 expect(gltf.images.every((image:{uri?:string;bufferView?:number})=>!image.uri&&image.bufferView!==undefined)).toBe(true);
});
it('rejects missing, corrupt, truncated and HTML vehicle responses instead of substituting another car',async()=>{
 for(const bytes of [new Uint8Array(),new TextEncoder().encode('<html>not found</html>'),new Uint8Array(readFileSync('assets/'+VEHICLE_ASSET)).slice(0,100)])await expect(unpackVehicle(bytes)).rejects.toThrow();
 const damaged=new Uint8Array(readFileSync('assets/'+VEHICLE_ASSET));damaged[100]^=1;await expect(unpackVehicle(damaged)).rejects.toThrow();
});
