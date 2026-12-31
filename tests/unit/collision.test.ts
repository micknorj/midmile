import { expect, it } from 'vitest';
import { DEFAULT_BODY, obstacleGrid, penetration } from '../../src/frontend/vehicle/collider';
import { VehiclePhysics } from '../../src/frontend/vehicle/physics';

it('retains exactly the swept full-scan candidates in solver order without duplicating long barriers', () => {
  const batch = Array.from({ length: 360 }, (_, i) => ({
    x: 80*Math.sin(i*4), y:0, z:-1e7+i*.5, heading:i*.17,
    halfX:.25+(i%3), halfZ:i%17===0 ? 28 : .6, height:4
  }));
  const grid = obstacleGrid(batch), scratch:number[]=[];
  expect(obstacleGrid(batch)).toBe(grid);
  for(let i=0;i<100;i++){
    const x=75*Math.cos(i), z=-1e7+i*1.83;
    const candidates=grid.query(x-3,z-3,x+3,z+3.4,scratch);
    const expected=batch.flatMap((o,index)=>{
      const c=Math.abs(Math.cos(o.heading)),s=Math.abs(Math.sin(o.heading));
      const w=c*o.halfX+s*o.halfZ,d=s*o.halfX+c*o.halfZ;
      return o.x-w<=x+3&&o.x+w>=x-3&&o.z-d<=z+3.4&&o.z+d>=z-3?[index]:[];
    });
    expect(candidates).toEqual(expected);
    const hit=(index:number)=>!!penetration(x,0,z+.4,i,DEFAULT_BODY,batch[index],.35,.7);
    expect(candidates.filter(hit)).toEqual(batch.map((_,index)=>index).filter(hit));
  }
  expect(grid.query(0,0,1,1,scratch)).toEqual([]);
});

it('resolves oriented contacts while allowing separated and vertically disjoint objects', () => {
  const obstacle = { x: 1, y: 0, z: 0, halfX: .2, halfZ: 2, height: 2, heading: .4 };
  expect(penetration(0, 0, 0, .3, DEFAULT_BODY, obstacle)).toBeDefined();
  expect(penetration(-5, 0, 0, .3, DEFAULT_BODY, obstacle)).toBeUndefined();
  expect(penetration(0, 8, 0, .3, DEFAULT_BODY, obstacle)).toBeUndefined();
});
it('stops at a thin obstacle at high speed without render-mesh collision', () => {
  const car = new VehiclePhysics(12); car.speed = 95;
  car.obstacles = [[{ x: car.x + Math.sin(car.heading) * 10, y: car.y - 1, z: car.z + Math.cos(car.heading) * 10, halfX: .25, halfZ: .25, height: 8, heading: 0 }]];
  for (let i = 0; i < 30; i++) car.step(1 / 60, { throttle: false, brake: false, steer: 0 });
  expect(car.impacts).toBeGreaterThan(0); expect(Math.abs(car.speed)).toBeLessThan(.1);
});
