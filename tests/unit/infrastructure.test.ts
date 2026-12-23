import {expect,it} from 'vitest';
import {generateChunk} from '../../src/frontend/world/generate';
import {bridgeAt,riverAt,roadAt,viaductsIn,CHUNK_LENGTH,BRIDGE_HALF_WIDTH} from '../../src/frontend/world/road';
import {terrainMeshHeight} from '../../src/frontend/world/terrain-grid';
import {VehiclePhysics} from '../../src/frontend/vehicle/physics';

const seed=1942;
const river=bridgeAt(riverAt(0,seed).crossing,seed);
const viaducts=Array.from({length:16},(_,i)=>viaductsIn(i,seed)).flat();
const approach=bridgeAt(river.start-2.5,seed);
const combined={start:approach.start,end:bridgeAt(river.end+2.5,seed).end};
const viaduct=viaducts.find(v=>!bridgeAt(v.start-2.5,seed).active&&!bridgeAt(v.end+2.5,seed).active)!;

it('continues the deck where the viaduct runs into a river bridge',()=>{
  expect(approach.kind).toBe('viaduct');
  expect(approach.end).toBeGreaterThan(river.start);
  for(let z=combined.start;z<=combined.end;z+=2.5)expect(bridgeAt(z,seed).active).toBe(true);
});

it('seats bridge posts behind the beam and embeds both ends of each abutment',()=>{
  for(const span of [combined,viaduct])for(const end of [span.start,span.end]){
    const z=end+(end===span.start?-2.5:2.5),id=Math.floor(z/CHUNK_LENGTH);
    const chunk=generateChunk(id,seed),{rail,post}=chunk.scenery.instances;
    const pier=chunk.scenery.obstacles.find(o=>o.halfX===BRIDGE_HALF_WIDTH&&o.z===z);
    expect(pier).toBeDefined();
    for(const at of [z-2.5,z,z+2.5])for(const side of [-1,1]){
      const p=roadAt(at,seed);
      expect(pier!.y).toBeLessThan(terrainMeshHeight(p.x+side*BRIDGE_HALF_WIDTH,at,seed));
    }
    let checked=0;
    for(let i=0;i<rail.length;i+=7){
      if(rail[i+2]+id*CHUNK_LENGTH!==z)continue;
      const yaw=rail[i+6];
      const targetX=rail[i]-.105*Math.cos(yaw), targetZ=rail[i+2]+.105*Math.sin(yaw);
      for(let j=0;j<post.length;j+=7){
        if(Math.hypot(post[j]-targetX,post[j+2]-targetZ)>.002)continue;
        expect(post[j+1]+post[j+4]-rail[i+1]).toBeCloseTo(.19,3);
        checked++;
      }
    }
    expect(checked).toBe(2);
  }
},30000);

it('crosses river and viaduct approaches without striking a foundation or triggering recovery',()=>{
  for(const span of [combined,viaduct,river])for(const end of [span.start,span.end]){
    const car=new VehiclePhysics(seed);
    car.placeOnRoad(end-28);
    const ids=new Set([Math.floor((end-32)/CHUNK_LENGTH),Math.floor((end+32)/CHUNK_LENGTH)]);
    car.obstacles=[...ids].map(id=>generateChunk(id,seed).scenery.obstacles);
    car.setSpeed(32);
    for(let i=0;i<320&&car.z<end+24;i++){
      const road=roadAt(car.z+8,seed);
      const steer=Math.max(-1,Math.min(1,3*(Math.atan2(road.x-car.x,8)-car.heading)));
      car.step(1/120,{throttle:false,brake:false,steer});
      expect(car.submerged||car.overturned||car.stranded).toBe(false);
      expect(Math.abs(car.y-roadAt(car.z,seed).y)).toBeLessThan(.65);
    }
    expect(car.z).toBeGreaterThan(end+23);
    expect(car.impacts).toBe(0);
  }
},30000);
