import {it,expect} from 'vitest';
import {Drivetrain} from '../../src/frontend/vehicle/drivetrain';
import {VehiclePhysics} from '../../src/frontend/vehicle/physics';

it('adds immediate electric pull, caps combined power, and preserves 60/240 Hz integration',()=>{
  function drive(hz:number,boost:boolean){
    const car=new VehiclePhysics(1942,()=>0,()=>1.24);
    let peak=0;
    for(let i=0;i<6*hz;i++){
      car.step(1/hz,{throttle:true,brake:false,steer:0,boost});
      peak=Math.max(peak,car.drivetrain.power);
      if(i===0&&boost)expect(car.drivetrain.electricForce).toBeGreaterThan(4000);
    }
    return {peak,speed:car.speed,reserve:car.drivetrain.reserve};
  }
  const normal=drive(60,false),boost=drive(60,true),substeps=drive(240,true);
  expect(normal.peak).toBeCloseTo(607000,2);
  expect(boost.peak).toBeCloseTo(747000,2);
  expect(boost.speed).toBeGreaterThan(normal.speed+3);
  expect(normal.reserve).toBe(1);
  expect(boost.speed).toBeCloseTo(substeps.speed,3);
  expect(boost.reserve).toBeCloseTo(substeps.reserve,6);
});

it('depletes smoothly, stays empty while held, and recharges on lift, cruise and regenerative braking',()=>{
  const d=new Drivetrain();
  let reserve=d.reserve,largestDrop=0,partial=false;
  for(let i=0;i<1500;i++){
    d.step(1/60,45,1,true);
    largestDrop=Math.max(largestDrop,reserve-d.reserve);reserve=d.reserve;
    if(d.boost>0&&d.boost<.95)partial=true;
  }
  expect(largestDrop).toBeLessThan(.002);expect(partial).toBe(true);
  expect(d.reserve).toBeCloseTo(0,8);expect(d.electricForce).toBe(0);
  for(let i=0;i<90;i++)d.step(1/60,45,0);
  const coast=d.reserve;
  expect(coast).toBeGreaterThan(0);
  for(let i=0;i<90;i++)d.step(1/60,45,1,false,false,true,true);
  const cruise=d.reserve;expect(cruise).toBeGreaterThan(coast);
  for(let i=0;i<90;i++)d.step(1/60,45,0,true,true);
  expect(d.boost).toBe(0);
  expect(d.reserve-cruise).toBeGreaterThan(coast);
  const saved=d.reserve;d.reset();expect(d.reserve).toBe(saved);
  d.step(1/60,28,1,true,false,false);
  expect(d.electricForce).toBe(0);expect(d.reserve).toBe(saved);
  d.toggleDirection(0);
  expect(d.step(1/60,-3,1,true)).toBeLessThan(0);
  expect(d.electricPower).toBe(0);expect(d.reserve).toBe(saved);
});
