import {ResolutionController} from './resolution';
import {Rain} from './rain';
import {Conditions,lighting,type Climate} from './climate';
import * as THREE from 'three';
import { CHASE } from '../vehicle/config';
import type { VehiclePhysics } from '../vehicle/physics';
import { WorldUniforms } from './world-materials';
import { Atmosphere } from './atmosphere';
import { FrameQueue } from './frame-queue';
import {DEFAULT_GRAPHICS,detailIndex,type Graphics} from './graphics';

export class GameView {
  readonly scene = new THREE.Scene();
  readonly renderer: THREE.WebGLRenderer;
  readonly worldUniforms = new WorldUniforms();
  private atmosphere: Atmosphere;
  readonly camera = new THREE.PerspectiveCamera(CHASE.baseFov, 1, .1, 6000);
  private target = new THREE.Vector3();
  private desired = new THREE.Vector3();
  private look = new THREE.Vector3();
  private followed = new THREE.Vector2();
  private following = false;
  private scale = .9;
  private graphics:Graphics={...DEFAULT_GRAPHICS};
  private adaptive = new ResolutionController();
  readonly rain=new Rain(this.scene);
  readonly conditions=new Conditions();
  private stormHorizon=new THREE.Color();
  private fill=new THREE.HemisphereLight();
  private moon = new THREE.DirectionalLight(0xb9cbed, .55);
  private environment: THREE.WebGLRenderTarget;
  private frameSamples = new Float32Array(240);
  private renderSamples = new Float32Array(240);
  private sampleIndex = 0;
  private queue: FrameQueue;
  private sinceRender = 0;

  private width=0;private height=0;private pixelRatio=0;
  constructor(canvas: HTMLCanvasElement) {
    const context = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!context) throw new Error('WebGL2 unavailable.');
    this.renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true });
    this.renderer.debug.onShaderError=(gl,program,vertex,fragment)=>{
      if(import.meta.env.DEV)console.error('Shader compilation failed:',gl.getShaderSource(vertex)?.match(/#define SHADER_NAME .*/)?.[0],gl.getProgramInfoLog(program),gl.getShaderInfoLog(vertex),gl.getShaderInfoLog(fragment));
      throw new Error('Graphics unavailable.');
    };
    this.renderer.info.autoReset=false;
    this.queue = new FrameQueue(context);
    let atmosphere:Atmosphere|undefined,environment:THREE.WebGLRenderTarget|undefined;
    try{
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.scene.background = new THREE.Color(0x080d18);
    this.scene.fog = new THREE.Fog(0x111b29, 600, 5200);
    this.scene.add(this.fill);
    this.applyLight();

    this.atmosphere = atmosphere = new Atmosphere(this.scene, this.worldUniforms);
    const moon = this.moon;
    moon.position.set(-40, 90, 25); moon.castShadow = true;
    moon.shadow.mapSize.set(1024, 1024);
    moon.shadow.bias=-.000065; moon.shadow.normalBias = .085;
    this.scene.add(moon, moon.target);
    // Capture only the actual cloud/moon sky once, never the streamed world.
    // This avoids a second scene render every frame and mismatched/inverted skies.
    this.environment=environment=this.atmosphere.environment(this.renderer);this.scene.environment=this.environment.texture;
    this.resize();
    }catch(error){
      this.queue.dispose();atmosphere?.dispose();environment?.dispose();this.moon.dispose();
      this.renderer.dispose();this.renderer.forceContextLoss();throw error;
    }
  }
  setClimate(climate:Climate) {
    const changed=this.conditions.climate.time!==climate.time;
    this.conditions.set(climate);
    this.applyLight();
    if(changed){
      const previous=this.environment;
      this.environment=this.atmosphere.environment(this.renderer);
      this.scene.environment=this.environment.texture;
      previous.dispose();
    }
  }
  private applyLight(){
    const {climate,mist,wetness,rain,storm,flash,bearing}=this.conditions;
    const light=lighting[climate.time], u=this.worldUniforms;
    u.sun.value.fromArray(light.direction).normalize();
    u.shadow.configure(this.moon, this.graphics.shadows, u.sun.value);
    u.daylight.value=Number(climate.time!=='Night');
    u.golden.value=Number(climate.time==='Golden Hour');
    u.haze.value=mist;u.wetness.value=wetness;u.wind.value=1+rain*.6;
    this.moon.color.set(light.key);
    u.rain.value=rain;
    u.storm.value.set(storm,flash,bearing);
    this.moon.intensity=light.strength*(1-.76*mist)*(1-.72*rain)*(1-.7*storm);
    this.moon.shadow.intensity=1-.48*rain-.23*storm;
    this.fill.color.set(light.sky);this.fill.groundColor.set(light.ground);
    this.fill.intensity=light.fill*(1+.17*mist-.23*rain-.28*storm+.6*flash);
    const fog=this.scene.fog as THREE.Fog;
    // Scattered storm light follows the cloud deck. Keep some ridge relief
    // beyond the first valley, even with low-angle sunlight behind the rain.
    const overcast=climate.time==='Night'?0x192231:climate.time==='Day'?0x7d8a9b:0x595966;
    fog.color.set(light.fog).lerp(this.stormHorizon.set(overcast),rain).multiplyScalar(1-.43*storm+.42*flash);
    fog.near=600*(1-mist)*(1-.86*rain);
    fog.far=5200/(1+mist*8+rain*2.3+storm*3.8);
    // The low sun already supplies warm direct light. Cool skylight should
    // remain visible in shade without a second amber wash from the panorama.
    this.scene.environmentIntensity=(climate.time==='Golden Hour'?.55:.83)*(1-.57*mist)*(1-.35*storm);
    this.renderer.toneMappingExposure=light.exposure;
  }
  setGraphics(graphics:Graphics) {
    const resolutionChanged=graphics.resolution!==this.graphics.resolution;
    this.graphics={...graphics};
    // Other detail controls must not reset an already adapted Auto resolution.
    if(resolutionChanged){
      this.adaptive = new ResolutionController();
      this.scale=graphics.resolution==='Low'?.65:graphics.resolution==='Medium'?.85:graphics.resolution==='High'?1:.9;

    }
    this.worldUniforms.treeDetail.value=[.65,1,1.2,1.38][detailIndex(graphics.trees)];
    this.worldUniforms.grassDetail.value=[.65,1,1.2,1.32][detailIndex(graphics.grass)];
    this.worldUniforms.terrainDetail.value=[0,2,3,4][detailIndex(graphics.terrain)];
    this.worldUniforms.distantDetail.value=[0,2,3,4][detailIndex(graphics.distant)];
    this.atmosphere.setDetail(graphics.distant);
    this.rain.setDetail(graphics.distant);
    const size=Math.min(this.renderer.capabilities.maxTextureSize,[512,1536,2048,3072][detailIndex(graphics.shadows)]);
    if(this.moon.shadow.mapSize.x!==size){this.moon.shadow.map?.dispose();this.moon.shadow.map=null;this.moon.shadow.mapSize.set(size,size);}
    this.worldUniforms.shadow.configure(this.moon,graphics.shadows,this.worldUniforms.sun.value);
    this.sampleIndex=0;this.sinceRender=0;this.resize();
  }
  resize() {
    // Change dimensions/DPI atomically; setPixelRatio followed by setSize resets the
    // default framebuffer twice, even when neither logical dimension changed.
    const canvas=this.renderer.domElement,width=Math.max(1,Math.round(canvas.clientWidth||window.innerWidth)),height=Math.max(1,Math.round(canvas.clientHeight||window.innerHeight));
    const ratio=Math.min(window.devicePixelRatio,1.75)*this.scale;
    if(width===this.width&&height===this.height&&ratio===this.pixelRatio)return;
    this.width=width;this.height=height;this.pixelRatio=ratio;
    this.renderer.setDrawingBufferSize(width,height,ratio);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.worldUniforms.lodScale.value=Math.max(.75,Math.min(1.5,this.height/720*this.camera.projectionMatrix.elements[5]/1.428));
  }
  private returnTime=0;
  beginRoadReturn(){this.returnTime=.72;}
  endRoadReturn(){this.returnTime=0;}
  follow(car: Pick<VehiclePhysics, 'x' | 'y' | 'z' | 'heading' | 'speed'> & Partial<Pick<VehiclePhysics,'pitch'|'roll'>>, origin: { x: number; z: number }, elapsed: number, snap = false) {
    const x = car.x - origin.x, z = car.z - origin.z;
    // Inherit horizontal travel before damping the relative chase offset.
    // Damping absolute positions adds speed/damping metres of unintended lag.
    if(this.following&&!snap){
      const dx=x-this.followed.x,dz=z-this.followed.y;
      this.camera.position.x+=dx;this.camera.position.z+=dz;
      this.target.x+=dx;this.target.z+=dz;
    }
    this.followed.set(x,z);this.following=true;
    this.worldUniforms.update(elapsed, origin.x, origin.z, car.y);
    this.worldUniforms.shadow.follow(this.moon,car.x,car.y,car.z,car.heading,origin);
    // Bring near-road motion into view at ordinary driving speeds, then ease
    // toward the same bounded field of view at the top of the speed range.
    const speed=Math.abs(car.speed);
    const rush=.6*THREE.MathUtils.smoothstep(speed,8,112)+.4*THREE.MathUtils.smoothstep(speed,8,66);
    // The model origin is near the wheels. Keep the roof in frame through a roll
    // without rotating the horizon or moving the camera through the ground.
    const inverted=(1-Math.cos(car.roll??0)*Math.cos(car.pitch??0))*.5;
    this.desired.set(x - Math.sin(car.heading) * CHASE.distance, car.y + CHASE.height - rush*.8 - inverted*.65, z - Math.cos(car.heading) * CHASE.distance);
    this.look.set(x + Math.sin(car.heading) * CHASE.lookAhead, car.y + CHASE.targetHeight - rush*.28 - inverted*1.7, z + Math.cos(car.heading) * CHASE.lookAhead);
    // Move down and forward along the new road axis. Do not interpolate
    // through the off-road terrain, tunnel walls or overturned chassis.
    if(this.returnTime>0){
      const lift=THREE.MathUtils.smoothstep(this.returnTime,0,.72);
      this.desired.y+=1.45*lift;
      this.desired.x-=Math.sin(car.heading)*1.9*lift;
      this.desired.z-=Math.cos(car.heading)*1.9*lift;
      this.look.y-=.48*lift;
      this.returnTime=Math.max(0,this.returnTime-elapsed);
    }
    const alpha = snap ? 1 : 1 - Math.exp(-CHASE.damping * elapsed);
    this.camera.position.lerp(this.desired, alpha); this.target.lerp(this.look, alpha);
    this.camera.lookAt(this.target);
    const fov = CHASE.baseFov + (CHASE.maxFov - CHASE.baseFov) * rush;
    this.camera.fov += (fov - this.camera.fov) * alpha; this.camera.updateProjectionMatrix();
    this.worldUniforms.lodScale.value=Math.max(.75,Math.min(1.5,this.height/720*this.camera.projectionMatrix.elements[5]/1.428));
  }
  rebase(dx: number, dz: number) { this.camera.position.x -= dx; this.camera.position.z -= dz; this.target.x -= dx; this.target.z -= dz;this.followed.x-=dx;this.followed.y-=dz; }
  render(elapsed = 0, prepare?:()=>void) {
    this.conditions.update(Math.min(elapsed,.1));
    this.sinceRender += elapsed;
    const ready = this.queue.ready();
    if (this.graphics.resolution === 'Auto' && elapsed > 0) {
      const next=this.adaptive.sample(elapsed,ready,this.scale);
      if(next!==this.scale){this.scale=next;this.resize();}
    }
    if (!ready) return false;
    prepare?.();
    this.applyLight();
    const started = import.meta.env.DEV?performance.now():0;
    this.renderer.info.reset();
    this.renderer.render(this.scene, this.camera);
    this.queue.submitted();
    if (import.meta.env.DEV && elapsed > 0) {
      const i = this.sampleIndex++ % this.frameSamples.length;
      this.frameSamples[i] = this.sinceRender * 1000; this.renderSamples[i] = performance.now() - started;
    }
    this.sinceRender = 0;return true;
  }
  get diagnostics() {
    const count = Math.min(this.sampleIndex, this.frameSamples.length);
    const percentile = (values: Float32Array, p: number) => [...values.slice(0, count)].sort((a, b) => a - b)[Math.floor(Math.max(0, count - 1) * p)] ?? 0;
    return { samples: count, frameMedianMs: percentile(this.frameSamples, .5), frameP95Ms: percentile(this.frameSamples, .95), renderCpuMedianMs: percentile(this.renderSamples, .5),renderCpuP95Ms:percentile(this.renderSamples,.95), moonShadowSize:this.moon.shadow.mapSize.x,scale: this.scale,graphics:{...this.graphics}, gpuBacklog: this.queue.pending };
  }
  async settleInspection() {
    if (!import.meta.env.DEV) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const started = performance.now();
    while (true) {
      this.queue.ready();
      if (!this.queue.pending) return;
      if (gl.isContextLost()) throw new Error('The graphics inspection was interrupted.');
      if (performance.now() - started > 120000) throw new Error('The graphics inspection timed out.');
      await new Promise(resolve => setTimeout(resolve, 8));
    }
  }
  dispose() {
    const context = this.renderer.getContext();
    this.queue.dispose();
    this.rain.dispose();
    this.atmosphere.dispose(); this.environment.dispose(); this.moon.dispose();
    this.renderer.dispose();
    if (!context.isContextLost()) this.renderer.forceContextLoss();
  }
}
