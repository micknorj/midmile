import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { BodyBox } from '../../src/frontend/vehicle/collider';
import { VehiclePhysics } from '../../src/frontend/vehicle/physics';
import { RoadRecovery } from '../../src/frontend/vehicle/recovery';
import { VEHICLE_ASSET, unpackVehicle } from '../../src/frontend/vehicle/package';

const idle = { throttle:false, brake:false, steer:0 };
const flat = () => new VehiclePhysics(1942, () => 0, () => 1.24);
const dt = 1/60;

it('trips over a low edge, settles on its roof, then recovers once on a clear road', async () => {
  const bytes = await unpackVehicle(new Uint8Array(readFileSync('assets/' + VEHICLE_ASSET)));
  const json = new TextDecoder().decode(new Uint8Array(bytes, 20, new DataView(bytes).getUint32(12,true)));
  const nodes: {extras?: BodyBox & {shape:string}}[] = JSON.parse(json).nodes;
  const car = flat(), timer = new RoadRecovery();
  car.colliders = nodes.flatMap(node => node.extras?.shape === 'box' ? [node.extras] : []);
  expect(car.colliders).toHaveLength(4);
  car.heading = 0;
  car.lateralSpeed = 35;
  car.obstacles = [[{x:car.x+2, y:0, z:car.z, halfX:.2, halfZ:15, height:.18, heading:0}]];
  let firstNotice = 0, recovered = 0;
  for(let frame=1;frame<=720;frame++){
    car.step(dt,idle);
    if(timer.update(dt,0,false,car.stranded)){
      expect(car.overturned).toBe(true);
      expect(car.wheelContact.some(Boolean)).toBe(false);
      expect(car.y).toBeGreaterThan(1);
      expect(frame-firstNotice).toBeCloseTo(300,0);
      recovered++;
      car.recover();
      timer.reset();
    }
    if(timer.seconds && !firstNotice)firstNotice=frame;
    if(!car.stranded)expect(timer.seconds).toBe(0);
  }
  expect(firstNotice).toBeGreaterThan(90);
  expect(recovered).toBe(1);
  expect(car.wheelContact.every(Boolean)).toBe(true);
  expect(car.speed).toBe(0);
});

it('cancels an interrupted countdown and lets a recoverable tilt fall back onto tires',()=>{
  const car=flat(), timer=new RoadRecovery();
  timer.update(2,0,false,true);
  expect(timer.seconds).toBe(5);
  car.roll=1;
  car.y=1.25;
  for(let i=0;i<420;i++){
    car.step(dt,idle);
    expect(timer.update(dt,0,false,car.stranded)).toBe(false);
    expect(timer.seconds).toBe(0);
  }
  expect(car.roll).toBeCloseTo(0,3);
  expect(car.stranded).toBe(false);
});

it('chooses clear ground if the original return lane is occupied',()=>{
  const car=flat(), z=car.z;
  car.obstacles=[[{x:car.x,y:-500,z,halfX:2,halfZ:1,height:1000,heading:0}]];
  car.recover();
  expect(Math.abs(car.z-z)).toBeGreaterThan(4);
  for(let i=0;i<60;i++)car.step(dt,idle);
  expect(car.impacts).toBe(0);
});

it('leaves a drop ballistically without counting the cliff face as driven distance',()=>{
  const car=new VehiclePhysics(1942,(_x,z)=>z<0?0:-8,()=>1.24);
  car.heading=car.pitch=car.roll=car.y=0;
  car.z=-6;
  car.setSpeed(30);
  for(let i=0;i<26;i++)car.step(dt,idle);
  expect(car.z).toBeGreaterThan(5);
  expect(car.y).toBeLessThan(0);
  expect(car.wheelContact.some(Boolean)).toBe(false);
  expect(car.distanceTravelled).toBeCloseTo(13,0);
});

it('keeps 400 km/h steering finite and progressively extends stopping distance on wet pavement',()=>{
  const fast=flat();
  fast.setSpeed(400/3.6);
  for(let i=0;i<60;i++)fast.step(dt,{...idle,steer:1});
  expect(fast.yawRate*fast.speed).toBeGreaterThan(7);
  expect(fast.yawRate*fast.speed).toBeLessThan(17);
  expect(Math.abs(fast.roll)).toBeLessThan(.1);
  const stop=[0,.5,1].map(wetness=>{
    const car=flat();
    car.wetness=wetness;
    car.setSpeed(100/3.6);
    for(let i=0;i<240;i++)car.step(dt,{...idle,brake:true});
    expect(car.speed).toBe(0);
    return car.distanceTravelled;
  });
  expect(stop[1]).toBeGreaterThan(stop[0]);
  expect(stop[2]).toBeGreaterThan(stop[1]);
  expect(stop[2]).toBeLessThan(45);
});
