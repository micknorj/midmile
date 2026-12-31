import {expect,it} from 'vitest';
import * as THREE from 'three';
import {GameView} from '../../src/frontend/rendering/view';
import {WorldUniforms} from '../../src/frontend/rendering/world-materials';
import {CHASE} from '../../src/frontend/vehicle/config';
import {roadSurface,tunnelPlan} from '../../src/frontend/world/road';
import {tunnelCeiling} from '../../src/frontend/world/tunnels';

// Exercise the real follow/rebase methods without creating a WebGL context.
function cameraRig(){
  return Object.assign(Object.create(GameView.prototype),{
    camera:new THREE.PerspectiveCamera(CHASE.baseFov,16/9,.1,6000),
    desired:new THREE.Vector3(),target:new THREE.Vector3(),look:new THREE.Vector3(),
    followed:new THREE.Vector2(),following:false,worldUniforms:new WorldUniforms(),
    moon:new THREE.DirectionalLight(),renderer:{domElement:{height:720}},
  }) as GameView;
}
it.each(['Chase','Far Chase'])('pulls a sideways %s camera inside both tunnel walls and recovers smoothly',mode=>{
  const seed=1942;
  let bore:ReturnType<typeof tunnelPlan>;
  for(let i=0;i<100&&!bore;i++)bore=tunnelPlan(i,seed);
  expect(bore).toBeDefined();
  const z=bore!.center,p=roadSurface(z,seed),origin={x:Math.round(p.x),z:Math.floor(z/1000)*1000};
  for(const side of [-1,1]){
    const view=cameraRig(),car={seed,x:p.x+side*1.7,y:p.y,z,heading:-side*Math.PI/2,speed:0};
    if(mode==='Far Chase')view.cycleCamera();
    const gap=()=>Math.hypot(view.camera.position.x+origin.x-car.x,view.camera.position.z+origin.z-z);
    view.follow(car,origin,0,true);
    const x=view.camera.position.x+origin.x,eyeZ=view.camera.position.z+origin.z;
    expect(Math.abs(x-roadSurface(eyeZ,seed).x)).toBeLessThan(5.3);
    expect(view.camera.position.y).toBeLessThan(tunnelCeiling(x,eyeZ,seed)-.1);
    expect(gap()).toBeGreaterThan(1);
    car.heading=0;
    view.follow(car,origin,1/60);
    expect(gap()).toBeLessThan(CHASE.distance*.9);
    for(let i=0;i<240;i++)view.follow(car,origin,1/60);
    expect(gap()).toBeGreaterThan(mode==='Far Chase'?12:CHASE.distance*.98);
  }
});
it('cycles four exterior cameras without an interpolated pass through the body',()=>{
  const view=cameraRig(),origin={x:450,z:30000};
  const car={x:469,y:120,z:30052,heading:0,speed:0,pitch:0,roll:0};
  const follow=()=>{view.follow(car,origin,1/60);return view.camera.position.z-52;};
  expect(view.cameraView).toBe('Chase');
  expect(follow()).toBeCloseTo(-CHASE.distance);
  expect(view.cycleCamera()).toBe('Far Chase');expect(follow()).toBeLessThan(-12);
  expect(view.cycleCamera()).toBe('Hood');expect(follow()).toBeCloseTo(.84);
  expect(view.camera.position.y-car.y).toBeGreaterThan(1.14);
  expect(view.cycleCamera()).toBe('Bumper');expect(follow()).toBeGreaterThan(2.58);
  expect(view.camera.position.y-car.y).toBeCloseTo(.46);
  car.roll=Math.PI;expect(follow()).toBeLessThan(-7);
  car.roll=0;expect(follow()).toBeGreaterThan(2.58);
  expect(view.cycleCamera()).toBe('Chase');expect(follow()).toBeCloseTo(-CHASE.distance);
});
it('keeps boost surge and off-road motion out of reduced-motion camera poses',()=>{
  for(const reducedMotion of [true,false]){
    const view=Object.assign(cameraRig(),{conditions:{reducedMotion}});
    const car={x:0,y:0,z:0,heading:0,speed:32,boost:0,acceleration:0,offRoad:false};
    view.follow(car,{x:0,z:0},0,true);
    const before=view.camera.position.clone(),fov=view.camera.fov;
    car.boost=1;car.acceleration=4;car.offRoad=true;
    for(let i=0;i<30;i++)view.follow(car,{x:0,z:0},1/60);
    if(reducedMotion){
      expect(view.camera.position).toEqual(before);expect(view.camera.fov).toBe(fov);
    }else{
      expect(view.camera.position.z).toBeLessThan(before.z-.4);
      expect(view.camera.fov).toBeGreaterThan(fov+1);
    }
  }
});
it('keeps chase distance at 350 km/h across frame rates, turns and reversing',()=>{
  for(const dt of [1/30,1/60,1/144]){
    const view=cameraRig(),car={x:0,y:0,z:0,heading:0,speed:350/3.6},origin={x:0,z:0};
    view.follow(car,origin,0,true);
    for(let i=0;i<500;i++){
      car.heading=.22*Math.sin(i*dt*.4);car.speed=i<350?350/3.6:-20;
      car.x+=Math.sin(car.heading)*car.speed*dt;car.z+=Math.cos(car.heading)*car.speed*dt;
      view.follow(car,origin,dt);
      const distance=Math.hypot(view.camera.position.x-car.x,view.camera.position.z-car.z);
      expect(distance).toBeGreaterThan(CHASE.distance*.98);expect(distance).toBeLessThanOrEqual(CHASE.distance+.001);
    }
  }
});
it('rebases the follow anchor without introducing a false travel delta',()=>{
  const view=cameraRig(),car={x:995,y:20,z:995,heading:.3,speed:90},origin={x:0,z:0};
  view.follow(car,origin,0,true);car.x+=10;car.z+=10;
  view.rebase(1000,1000);origin.x=origin.z=1000;view.follow(car,origin,1/60);
  expect(Math.hypot(view.camera.position.x-(car.x-1000),view.camera.position.z-(car.z-1000))).toBeCloseTo(CHASE.distance,6);
});

it('adds near-ground motion at highway speed without changing chase distance or exceeding the camera envelope',()=>{
  const view=cameraRig(),car={x:0,y:0,z:0,heading:0,speed:0},origin={x:0,z:0};
  const motion=(kmh:number)=>{
    car.speed=kmh/3.6;
    view.follow(car,origin,0,true);
    view.camera.updateMatrixWorld();
    const ray=new THREE.Raycaster();
    // Trace a fixed shoulder pixel to flat ground. Measure its apparent travel
    // over one millisecond in a 1280 by 720 projection at steady speed.
    ray.setFromCamera(new THREE.Vector2(.72,-.7),view.camera);
    const p=ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),0),new THREE.Vector3())!;
    const before=p.clone().project(view.camera);
    p.z-=car.speed/1000;
    const after=p.project(view.camera);
    expect(view.camera.position.z).toBeCloseTo(-CHASE.distance);
    expect(view.camera.fov).toBeLessThanOrEqual(CHASE.maxFov);
    return Math.hypot((after.x-before.x)*640,(after.y-before.y)*360);
  };
  expect(motion(0)).toBe(0);
  expect(view.camera.fov).toBe(CHASE.baseFov);
  expect(motion(100)).toBeGreaterThan(2.45);
  expect(motion(180)).toBeGreaterThan(5);
  expect(motion(400)).toBeGreaterThan(13.5);
});

it('descends and closes the chase gap after a return without moving the car',()=>{
  const view=cameraRig(),car={x:6,y:2,z:170,heading:.45,speed:0},origin={x:0,z:0};
  const gap=()=>Math.hypot(view.camera.position.x-car.x,view.camera.position.z-car.z);
  view.beginRoadReturn();
  view.follow(car,origin,0,true);
  expect(gap()).toBeGreaterThan(CHASE.distance+1);
  let height=view.camera.position.y;
  for(let i=0;i<180;i++){
    view.follow(car,origin,1/60);
    expect(view.camera.position.y).toBeLessThanOrEqual(height);
    height=view.camera.position.y;
  }
  expect(height).toBeCloseTo(car.y+CHASE.height,3);
  expect(gap()).toBeCloseTo(CHASE.distance,3);
  view.beginRoadReturn();view.endRoadReturn();view.follow(car,origin,0,true);
  expect(gap()).toBeCloseTo(CHASE.distance,5);
});
