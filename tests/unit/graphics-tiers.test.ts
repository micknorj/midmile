import {expect,it} from 'vitest';
import * as THREE from 'three';
import {BLOOM_THRESHOLD,hdrSamples} from '../../src/frontend/rendering/film';
import {preset,DEFAULT_GRAPHICS} from '../../src/frontend/rendering/graphics';
import {Rain} from '../../src/frontend/rendering/rain';
import {GameView} from '../../src/frontend/rendering/view';
import {WorldUniforms} from '../../src/frontend/rendering/world-materials';
import {createHeadlights,guideEmission,PROJECTOR_GAIN,projectorEmission,projectorPower,setProjectors} from '../../src/frontend/vehicle/headlights';

it('keeps a visible running guide while the separate projector responds to ambient light and the switch',()=>{
  for(const daylight of [0,.5,.79,1]){
    expect(guideEmission(daylight)).toBeGreaterThan(.3);
    expect(projectorEmission(daylight,false)).toBe(0);
  }
  expect(guideEmission(1)).toBeLessThan(1);
  expect(projectorEmission(1,true)).toBeLessThan(.05);
  expect(projectorEmission(.79,true)).toBeLessThan(guideEmission(.79));
  expect(projectorEmission(0,true)).toBeGreaterThan(BLOOM_THRESHOLD);
});

it('keeps the shader layout stable while switching off all projector energy and shadow work',()=>{
  const lights=createHeadlights(new THREE.Group());
  for(const single of [true,false,true]){
    setProjectors(lights,single,0,-1);
    const slots=lights.filter(light=>light.visible&&light.castShadow);
    expect(slots).toHaveLength(single?1:2);
    for(const light of slots){
      if(!light.shadow.map){
        expect(light.shadow.needsUpdate).toBe(true);
        light.shadow.map=new THREE.WebGLRenderTarget(1,1);
      }
    }
    for(const daylight of [0,.79,1])for(const mode of [2,-1,2,-1] as const){
      setProjectors(lights,single,daylight,mode);
      expect(lights.filter(light=>light.visible&&light.castShadow)).toEqual(slots);
      for(const light of lights){
        const enabled=slots.includes(light)&&mode===2;
        expect(light.shadow.needsUpdate).toBe(false);
        expect(light.shadow.autoUpdate).toBe(enabled);
        expect(light.shadow.intensity).toBe(Number(enabled));
        if(enabled)expect(light.intensity).toBeGreaterThan(0);
        else expect(light.intensity).toBe(0);
      }
    }
  }
  lights[0].map?.dispose();
  lights.forEach(light=>light.dispose());
});

it('focuses light on the far road and preserves the cutoff and near-field exposure',()=>{
  const power=(x:number,y:number)=>PROJECTOR_GAIN*projectorPower(x,y);
  expect(power(0,0)).toBeGreaterThan(4.8);
  expect(power(.4,0)).toBeLessThan(1.1);
  expect(power(0,.15)).toBe(0);
  expect(power(0,-.16)).toBeLessThan(.36);
  for(let i=0;i<=16;i++)for(let j=0;j<=16;j++){
    const x=i/16,y=j/8-1,light=projectorPower(x,y);
    expect(light).toBe(projectorPower(-x,y));
    expect(light).toBeGreaterThanOrEqual(0);
    expect(light).toBeLessThanOrEqual(1);
  }
});

function device(color:number[],depth:number[],float=true) {
  return {
    capabilities:{maxSamples:4,maxTextures:16,maxVaryings:16,maxTextureSize:8192},
    extensions:{has:(id:string)=>float&&id==='EXT_color_buffer_float'},
    getContext:()=>({
      RGBA16F:1,DEPTH_COMPONENT24:2,
      getInternalformatParameter:(_:number,format:number)=>new Int32Array(format===1?color:depth),
    })
  } as unknown as THREE.WebGLRenderer;
}

it('requires support for both multisampled attachments and falls back to edge AA or direct rendering',()=>{
  expect(BLOOM_THRESHOLD).toBe(1.05);
  expect(hdrSamples(device([4],[4]),true)).toBe(4);
  expect(hdrSamples(device([4],[4]),false)).toBe(0);
  expect(hdrSamples(device([4],[2]),true)).toBe(0);
  expect(hdrSamples(device([],[4]),true)).toBe(0);
  expect(hdrSamples(device([4],[4],false),true)).toBeNull();
});

it('switches actual light maps, post-processing and rain without changing resolution',()=>{
  const scene=new THREE.Scene(), rain=new Rain(scene);
  const moon=new THREE.DirectionalLight(),nearCascade=new THREE.DirectionalLight();
  const rig=Object.assign(Object.create(GameView.prototype),{
    moon,nearCascade,graphics:{...DEFAULT_GRAPHICS},renderer:device([4],[4]),
    worldUniforms:new WorldUniforms(),atmosphere:{setDetail:()=>{}},rain,resize:()=>{}
  });
  for(const [level,size,samples,drops] of [
    ['Low',512,undefined,4096],['Medium',1024,undefined,12288],
    ['High',2048,0,24576],['Ultra',3072,4,36864],['Low',512,undefined,4096]
  ] as const) {
    rig.setGraphics({resolution:'Medium',...preset(level)});
    expect(rig.graphics.resolution).toBe('Medium');
    expect(moon.shadow.mapSize.toArray()).toEqual([size,size]);
    expect(nearCascade.visible).toBe(samples!==undefined);
    expect(rig.film?.samples).toBe(samples);
    expect(!!rig.film?.trace).toBe(level==='Ultra');
    expect(!!rig.film?.compose.uniforms.mmReflection).toBe(level==='Ultra');
    expect((scene.children[0] as THREE.LineSegments).geometry.drawRange.count).toBe(2*drops);
  }
  rain.dispose();
  moon.dispose();
  nearCascade.dispose();
});
