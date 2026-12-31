import { expect, it } from 'vitest';
import * as THREE from 'three';
import { Rain, RAIN_FALL, rainRelativeMotion } from '../../src/frontend/rendering/rain';
import { Conditions } from '../../src/frontend/rendering/climate';

const parked={z:0,heading:0,speed:0,lateralSpeed:0,riseSpeed:0,horizontalTravel:1};

it('keeps the drop velocity vertical and only bends the shutter by the vehicle velocity',()=>{
  expect(RAIN_FALL).toEqual({x:0,y:-9,z:0});
  for(const heading of [0,1.3,-2.1,Math.PI]){
    expect(rainRelativeMotion({...parked,heading}).toArray()).toEqual([0,-9,0]);
    const speed=150/3.6;
    const motion=rainRelativeMotion({...parked,speed,heading});
    expect(motion.y).toBe(-9);
    expect(motion.x*Math.cos(heading)-motion.z*Math.sin(heading)).toBeCloseTo(0,10);
    expect(motion.x*Math.sin(heading)+motion.z*Math.cos(heading)).toBeCloseTo(-speed,10);
  }
  expect(rainRelativeMotion({...parked,speed:10,lateralSpeed:2,riseSpeed:-3,horizontalTravel:.9}).toArray())
    .toEqual([-1.8,-6,-9]);
  expect(rainRelativeMotion({...parked,speed:-4}).z).toBe(4);
});

it('uses one fall vector during storms and keeps unlit night rain faint across origin changes',()=>{
  const conditions=new Conditions(1942),scene=new THREE.Scene(),rain=new Rain(scene);
  const lines=scene.children[0] as THREE.LineSegments<THREE.BufferGeometry,THREE.ShaderMaterial>;
  const u=lines.material.uniforms;
  const frame=new THREE.Matrix4();
  conditions.set({time:'Night',weather:'Thunderstorm'});
  rain.setDetail('Ultra');
  const update=(x:number,on:boolean)=>rain.update(.1,x,0,1,parked,conditions,on,1942,frame,on?.29:0);
  update(0,false);
  expect(lines.visible).toBe(true);
  expect(u.ultra.value).toBe(true);
  expect(u.light.value).toBeLessThan(.02);
  expect(u.lamps.value).toBe(0);expect(u.tails.value).toBe(0);
  const fall=u.fall.value.clone();
  for(const origin of [-512,1024,4096]){
    update(origin,true);
    expect(u.lamps.value).toBe(1);expect(u.tails.value).toBe(.29);
    expect(u.fall.value).toEqual(fall);
    expect(u.relativeMotion.value).toEqual(fall);
  }
  rain.setDetail('Medium');
  conditions.flash=1;update(0,false);
  expect(u.light.value).toBeGreaterThan(.5);
  expect(u.ultra.value).toBe(false);
  rain.dispose();expect(scene.children).toHaveLength(0);
});
