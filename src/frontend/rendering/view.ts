import {ResolutionController} from './resolution';
import {Rain} from './rain';
import {Conditions,lighting,type Climate} from './climate';
import * as THREE from 'three';
import { CHASE } from '../vehicle/config';
import type { VehiclePhysics } from '../vehicle/physics';
import { WorldUniforms } from './world-materials';
import { Atmosphere,environmentWeather,type EnvironmentWeather } from './atmosphere';
import { FilmPipeline,BLOOM_THRESHOLD,hdrSamples } from './film';
import { FrameQueue } from './frame-queue';
import {DEFAULT_GRAPHICS,detailIndex,type Graphics} from './graphics';
import {bendLookAhead,sweepChaseArm,exteriorMount,nextCameraView,type CameraView} from './chase';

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
  private mode:CameraView='Chase';
  private mounted=false;
  get cameraView(){return this.mode??'Chase';}
  cycleCamera(){
    this.mode=nextCameraView(this.cameraView);
    this.endRoadReturn();
    this.following=false;
    return this.mode;
  }
  private scale = .9;
  private graphics:Graphics={...DEFAULT_GRAPHICS};
  private adaptive = new ResolutionController();
  readonly rain=new Rain(this.scene);
  readonly conditions:Conditions;
  private stormHorizon=new THREE.Color();
  private fill=new THREE.HemisphereLight();
  private moon = new THREE.DirectionalLight(0xb9cbed, .55);
  // A zero-radiance light supplies a second shadow matrix/map without
  // illuminating stock materials twice. See finite-lights.ts.
  private nearCascade = new THREE.DirectionalLight(0xffffff,0);
  private film?:FilmPipeline;
  private adaptation=0;
  private environment?: THREE.WebGLRenderTarget;
  private skyTime:Climate['time'];
  private skyWeather:EnvironmentWeather;
  private frameSamples = new Float32Array(240);
  private renderSamples = new Float32Array(240);
  private sampleIndex = 0;
  private queue: FrameQueue;
  private sinceRender = 0;

  private width=0;private height=0;private pixelRatio=0;
  constructor(canvas: HTMLCanvasElement,seed=0) {
    this.conditions=new Conditions(seed);
    const context = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!context) throw new Error('WebGL2 unavailable.');
    this.renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true });
    this.renderer.debug.onShaderError=(gl,program,vertex,fragment)=>{
      if(import.meta.env.DEV)console.error('Shader compilation failed:',gl.getShaderSource(vertex)?.match(/#define SHADER_NAME .*/)?.[0],gl.getProgramInfoLog(program),gl.getShaderInfoLog(vertex),gl.getShaderInfoLog(fragment));
      throw new Error('Graphics unavailable.');
    };
    this.renderer.info.autoReset=false;
    this.queue = new FrameQueue(context);
    let atmosphere:Atmosphere|undefined;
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
    moon.name='celestial';
    moon.position.set(-40, 90, 25); moon.castShadow = true;
    moon.shadow.mapSize.set(1024, 1024);
    moon.shadow.bias=-.000065; moon.shadow.normalBias = .085;
    this.scene.add(moon, moon.target);
    const near=this.nearCascade;
    near.name='nearCascade';near.castShadow=true;near.visible=false;
    near.shadow.bias=-.000024;near.shadow.normalBias=.032;
    this.scene.add(near,near.target);
    this.skyTime=this.conditions.climate.time;
    this.skyWeather=environmentWeather(this.conditions);
    this.resize();
    }catch(error){
      this.queue.dispose();atmosphere?.dispose();this.moon.dispose();this.nearCascade.dispose();
      this.renderer.dispose();this.renderer.forceContextLoss();throw error;
    }
  }
  setClimate(climate:Climate) {
    this.conditions.set(climate);
    this.applyLight();
  }
  private updateEnvironment(){
    const time=this.conditions.climate.time;
    const weather=environmentWeather(this.conditions,this.skyWeather);
    if(this.environment&&this.skyTime===time&&this.skyWeather===weather)return;
    const previous=this.environment;
    this.environment=this.atmosphere.environment(this.renderer,weather);
    this.scene.environment=this.environment.texture;
    this.skyTime=time;this.skyWeather=weather;
    previous?.dispose();
  }
  /** The first populated chunk has the shared scenery materials. Link their
   * programs while the worker prepares the rest of the drive. Bake the sky
   * only after saved preferences have been applied. */
  prepareMaterials(){
    this.applyLight();
    this.updateEnvironment();
    if(!this.renderer.extensions.has('KHR_parallel_shader_compile'))return Promise.resolve();
    return this.film
      ?this.film.prepareMaterials(this.renderer,this.scene,this.camera)
      :this.renderer.compileAsync(this.scene,this.camera);
  }
  private adapt(elapsed:number){
    // A geometric meter won't pump when the car brakes or lightning fires.
    // Check both cross-section and portals, including a camera over the roof.
    if(!this.film||elapsed<=0)return;
    const {tunnel,tunnelStations}=this.worldUniforms;
    const {y:start,z:end}=tunnel.value;
    const {x,y,z}=this.camera.position;
    let target=0;
    if(end>start&&z>start&&z<end){
      const station=16*(z-start)/(end-start), i=Math.min(15,Math.floor(station));
      const a=tunnelStations.value[i],b=tunnelStations.value[i+1];
      const lateral=Math.abs(x-THREE.MathUtils.lerp(a.x,b.x,station-i));
      const height=y-THREE.MathUtils.lerp(a.y,b.y,station-i);
      if(lateral<6&&height>-.5&&height<6.5)target=THREE.MathUtils.smoothstep(Math.min(z-start,end-z),0,14);
    }
    this.adaptation+=(target-this.adaptation)*(1-Math.exp(-Math.min(elapsed,.1)*(target>this.adaptation?1.9:4.5)));
  }
  private applyLight(){
    const {climate,mist,wetness,rain,storm,flash,bearing}=this.conditions;
    const light=lighting[climate.time], u=this.worldUniforms;
    u.sun.value.fromArray(light.direction).normalize();
    u.shadow.configure(this.moon, this.graphics.shadows, u.sun.value);
    u.daylight.value=Number(climate.time!=='Night');
    u.golden.value=Number(climate.time==='Golden Hour');
    u.haze.value=mist;u.wetness.value=wetness;u.wind.value=1+rain*.6;
    u.roadReflections.value=!!this.film?.ultra && u.terrainDetail.value===4 && wetness>.12;
    this.moon.color.set(light.key);
    u.rain.value=rain;
    u.storm.value.set(storm,flash,bearing);
    this.moon.intensity=light.strength*(1-.76*mist)*(1-.72*rain)*(1-.7*storm);
    this.moon.shadow.intensity=1-.48*rain-.23*storm;
    this.nearCascade.shadow.intensity=this.moon.shadow.intensity;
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
    this.renderer.toneMappingExposure=this.film?
      THREE.MathUtils.clamp(light.exposure*1.18*(1+this.adaptation*(climate.time==='Night'?.17:.47)),.9,1.68)
      :light.exposure;
  }
  setGraphics(graphics:Graphics) {
    const resolutionChanged=graphics.resolution!==this.graphics.resolution;
    const shadowsChanged=graphics.shadows!==this.graphics.shadows;
    this.graphics={...graphics};
    // Other detail controls must not reset an already adapted Auto resolution.
    if(resolutionChanged){
      this.adaptive = new ResolutionController();
      this.scale=graphics.resolution==='Low'?.65:graphics.resolution==='Medium'?.80:graphics.resolution==='High'?1:.9;

    }
    this.worldUniforms.treeDetail.value=[.65,1,1.2,1.38][detailIndex(graphics.trees)];
    this.worldUniforms.grassDetail.value=[.65,1,1.2,1.32][detailIndex(graphics.grass)];
    this.worldUniforms.terrainDetail.value=[0,2,3,4][detailIndex(graphics.terrain)];
    this.worldUniforms.distantDetail.value=[0,2,3,4][detailIndex(graphics.distant)];
    this.atmosphere.setDetail(graphics.distant);
    this.rain.setDetail(graphics.distant);
    if(shadowsChanged){
      const caps=this.renderer.capabilities,tier=detailIndex(graphics.shadows);
      const size=Math.min(caps.maxTextureSize,[512,1024,2048,3072][tier]);
      const near=this.nearCascade;
      near.visible=tier>=2&&caps.maxTextures>=10&&caps.maxVaryings>=10;
      for(const light of [this.moon,near]){
        const shadow=light.shadow;
        if(light.visible&&shadow.mapSize.x===size)continue;
        shadow.map?.dispose();shadow.map=null;shadow.mapSize.set(size,size);
      }
      const footprint=this.worldUniforms.shadow;
      footprint.configure(this.moon,graphics.shadows,this.worldUniforms.sun.value);
      footprint.setCascade(this.moon,near.visible?near:undefined);
      const samples=tier>=2?hdrSamples(this.renderer,tier===3):null;
      if(samples!==this.film?.samples || (this.film && this.film.ultra!==(tier===3))){
        this.film?.dispose();
        this.film=samples===null?undefined:new FilmPipeline(samples,this.worldUniforms.beams,tier===3);
        this.adaptation=0;
      }
    }
    this.sampleIndex=0;this.sinceRender=0;this.resize();
  }
  resize() {
    // Change dimensions/DPI atomically; setPixelRatio followed by setSize resets the
    // default framebuffer twice, even when neither logical dimension changed.
    const canvas=this.renderer.domElement,width=Math.max(1,Math.round(canvas.clientWidth||window.innerWidth)),height=Math.max(1,Math.round(canvas.clientHeight||window.innerHeight));
    const requested=Math.min(window.devicePixelRatio,1.75)*this.scale;
    const low=this.graphics.resolution==='Low'||(this.graphics.resolution==='Auto'&&this.graphics.shadows==='Low');
    const ratio=low?THREE.MathUtils.clamp(requested,.5,.85):requested;
    if(width===this.width&&height===this.height&&ratio===this.pixelRatio)return;
    this.width=width;this.height=height;this.pixelRatio=ratio;
    this.renderer.setDrawingBufferSize(width,height,ratio);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.worldUniforms.lodScale.value=Math.max(.75,Math.min(1.5,this.height/720*this.camera.projectionMatrix.elements[5]/1.428));
  }
  private returnTime=0;
  private rumbleTime=0;
  beginRoadReturn(){this.returnTime=.72;}
  endRoadReturn(){this.returnTime=0;}
  follow(car: Pick<VehiclePhysics, 'x' | 'y' | 'z' | 'heading' | 'speed'> & Partial<Pick<VehiclePhysics,'pitch'|'roll'|'seed'|'acceleration'|'braking'|'offRoad'>> & {boost?:number}, origin: { x: number; z: number }, elapsed: number, snap = false) {
    const x = car.x - origin.x, z = car.z - origin.z;
    const mode=this.cameraView,far=mode==='Far Chase',mount=exteriorMount(mode,car);
    // Cut instantly across the body on mode changes. Only the rear arm
    // damps its position, so neither front mount can lag into the cabin.
    snap=snap||!this.following||!!mount!==!!this.mounted;
    this.mounted=!!mount;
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
    const motion=!this.conditions?.reducedMotion;
    const boost=motion?car.boost??0:0;
    const rush=motion?(.6*THREE.MathUtils.smoothstep(speed,8,112)+.4*THREE.MathUtils.smoothstep(speed,8,66)):0;
    const baseFov=mount?(mode==='Hood'?63:68):CHASE.baseFov;
    const fov=baseFov+(mount?5:CHASE.maxFov-CHASE.baseFov)*rush+boost*(mount?1.45:2.25);
    const alpha = snap ? 1 : 1 - Math.exp(-CHASE.damping * elapsed);
    const sin=Math.sin(car.heading),cos=Math.cos(car.heading);
    if(mount){
      const pitch=THREE.MathUtils.clamp(car.pitch??0,-.35,.35);
      this.camera.position.set(mount.x-origin.x,mount.y,mount.z-origin.z);
      this.target.copy(this.camera.position);
      this.target.x+=sin;this.target.z+=cos;
      this.target.y-=Math.tan(pitch*(motion?.84:.55)+(mode==='Hood'?.075:.018));
      this.returnTime=0;
      this.orient(fov,alpha);
      return;
    }
    // The model origin is near the wheels. Keep the roof in frame through a roll
    // without rotating the horizon or moving the camera through the ground.
    const inverted=(1-Math.cos(car.roll??0)*Math.cos(car.pitch??0))*.5;
    const acceleration=motion?THREE.MathUtils.clamp(car.acceleration??0,-12,11):0;
    const arm=CHASE.distance+(far?4.4:0)+(acceleration*.034+boost*.56)*(1-inverted);
    const bend=motion&&car.seed!==undefined?bendLookAhead(car.x,car.z,car.heading,car.speed,car.seed):0;
    this.rumbleTime=snap?0:(this.rumbleTime??0)+elapsed;
    const roughness=motion&&car.offRoad?THREE.MathUtils.smoothstep(speed,1,20)*.035:0;
    const rumble=roughness*(Math.sin(this.rumbleTime*36)+.5*Math.sin(this.rumbleTime*55));
    this.desired.set(x - sin*arm, car.y + CHASE.height + (far?1.28:0) - rush*.8 - inverted*.65 + rumble, z - cos*arm);
    this.look.set(x + sin*CHASE.lookAhead + cos*bend, car.y + CHASE.targetHeight - rush*.28 - inverted*1.7, z + cos*CHASE.lookAhead - sin*bend);
    // Move down and forward along the new road axis. Do not interpolate
    // through the off-road terrain, tunnel walls or overturned chassis.
    if(!motion)this.returnTime=0;
    if(this.returnTime>0){
      const lift=THREE.MathUtils.smoothstep(this.returnTime,0,.72);
      this.desired.y+=1.45*lift;
      this.desired.x-=Math.sin(car.heading)*1.9*lift;
      this.desired.z-=Math.cos(car.heading)*1.9*lift;
      this.look.y-=.48*lift;
      this.returnTime=Math.max(0,this.returnTime-elapsed);
    }
    this.camera.position.lerp(this.desired, alpha); this.target.lerp(this.look, alpha);
    if(car.seed!==undefined){
      // Sweep the damped arm, including the return animation and abrupt spins.
      // Rebase only the result so terrain sampling always uses world coordinates.
      const eye=this.camera.position;
      const pivot={x:car.x,y:car.y+1.05-inverted*.85,z:car.z};
      const fraction=sweepChaseArm(pivot,{x:eye.x+origin.x,y:eye.y,z:eye.z+origin.z},car.seed);
      if(fraction<1)eye.set(x+(eye.x-x)*fraction,pivot.y+(eye.y-pivot.y)*fraction,z+(eye.z-z)*fraction);
    }
    this.orient(fov,alpha);
  }
  private orient(fov:number,alpha:number){
    this.camera.lookAt(this.target);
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
    this.adapt(elapsed>0?this.sinceRender:0);
    this.applyLight();
    const started = import.meta.env.DEV?performance.now():0;
    this.renderer.info.reset();
    this.updateEnvironment();
    if(this.film)this.film.render(this.renderer,this.scene,this.camera,this.conditions.climate.time,this.worldUniforms.roadReflections.value);
    else this.renderer.render(this.scene, this.camera);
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
    return { samples: count, frameMedianMs: percentile(this.frameSamples, .5), frameP95Ms: percentile(this.frameSamples, .95), renderCpuMedianMs: percentile(this.renderSamples, .5),renderCpuP95Ms:percentile(this.renderSamples,.95),
      cameraView:this.cameraView,mounted:this.mounted,fov:this.camera.fov,
      hdr:!!this.film,msaaSamples:this.film?.samples??0,ambientOcclusion:!!this.film,
      roadReflections:this.worldUniforms.roadReflections.value,
      bloomThreshold:this.film?BLOOM_THRESHOLD:0,cascades:this.nearCascade.visible?2:1,
      exposure:this.renderer.toneMappingExposure,environmentWeather:this.skyWeather,pixelRatio:this.pixelRatio,
      moonShadowSize:this.moon.shadow.mapSize.x,scale: this.scale,graphics:{...this.graphics}, gpuBacklog: this.queue.pending };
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
    this.atmosphere.dispose(); this.environment?.dispose(); this.moon.dispose();this.nearCascade.dispose();this.film?.dispose();
    this.renderer.dispose();
    if (!context.isContextLost()) this.renderer.forceContextLoss();
  }
}
