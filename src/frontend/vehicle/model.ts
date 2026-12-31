import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { assetUrl } from '../assets';
import { VEHICLE_ASSET, unpackVehicle } from './package';
import { DEFAULT_BODY, type BodyBox } from './collider';
import {surfaceMaterial,WorldUniforms} from '../rendering/world-materials';
import { createHeadlights, guideEmission, projectorEmission, projectorState, setProjectors } from './headlights';

export type Paint = 'Satin White' | 'Matte Black';
export function applyPaint(material: THREE.MeshPhysicalMaterial, paint: Paint) {
  // Keep the clearcoat lobe active in both finishes, so the same shader
  // and the same authored body, UVs and normal maps stay resident.
  const black = paint === 'Matte Black';
  if (black) material.color.setRGB(.029,.031,.034);
  else material.color.setRGB(.835,.832,.820);
  material.roughness = black ? .48 : .37;
  material.metalness = black ? .075 : .12;
  material.clearcoat = black ? .26 : .38;
  material.clearcoatRoughness = black ? .39 : .26;
  material.envMapIntensity = black ? 1.32 : 1.18;
}

// The only point sources are the two short-range rear pools. Exclude
// them from the body while retaining the sun and both projector shadows.
function finishVehicle(material: THREE.MeshStandardMaterial, state: WorldUniforms) {
  surfaceMaterial(material, 'plain', state);
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
  const name = material.name;
  const custom = ['WheelMetal', 'Headlamp', 'LampCover', 'SatinWhite'].includes(name);
  material.customProgramCacheKey = () => key + '-vehicle-' + (custom ? name : 'standard');
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )', '#if 0'
    );
    if (!custom) return;
    shader.vertexShader = 'varying vec3 mmLocal;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nmmLocal = position;'
    );
    shader.fragmentShader = 'varying vec3 mmLocal;\n' + shader.fragmentShader;
    const color = '#include <color_fragment>';
    if (name === 'Headlamp') {
      // The curved projector face has its own radial UVs. Let the glass
      // keep reflecting its environment even with the source switched off.
      shader.uniforms.mmLit = state.beams.uniforms.mmLit;
      shader.vertexShader = shader.vertexShader.replace('mmLocal = position;', 'mmLocal = vec3(position.x, uv);');
      shader.fragmentShader = 'uniform vec2 mmLit;\n' + shader.fragmentShader.replace(color, color + `
        vec2 aperture=2.*mmLocal.yz-1.;
        float r=length(aperture);
        float barrel=smoothstep(.68,.96,r);
        float iris=1.-smoothstep(.45,.54,r);
        float rim=1.-smoothstep(.015,.055,abs(r-.63));
        float enabled=mmLocal.x>0.?mmLit.x:mmLit.y;
        diffuseColor.rgb*=mix(1.-.54*iris,.25,barrel);
        diffuseColor.rgb+=vec3(.036,.047,.054)*rim;
        totalEmissiveRadiance*=enabled*(exp(-r*r*8.5)+.065*rim)*(1.-barrel);
      `);
    } else if (name === 'LampCover') {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
        float grazing=1.-saturate(dot(normal,normalize(vViewPosition)));
        diffuseColor.a=mix(diffuseColor.a,.62,grazing*grazing*grazing);
        #include <opaque_fragment>
      `);
    } else if (name === 'WheelMetal') {
      shader.fragmentShader = shader.fragmentShader.replace(color, color + `
        float r = length(mmLocal.yz);
        float disc = step(abs(mmLocal.x),.055)*smoothstep(.07,.09,r)*(1.-smoothstep(.193,.205,r));
        float brush = cos(1450.*r)*(1.-smoothstep(.001,.004,fwidth(r)));
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.31,.302,.29)+.029*brush,disc);
      `).replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,.45+.05*brush,disc);');
    } else {
      shader.fragmentShader = shader.fragmentShader.replace('#include <aomap_fragment>', `
        #include <aomap_fragment>
        float skirt = smoothstep(.06,.32,mmLocal.y);
        float arch = length(vec2(mmLocal.y-.34,abs(mmLocal.z)-1.39));
        float well = smoothstep(.335,.465,arch);
        reflectedLight.indirectDiffuse *= (.63+.37*skirt)*(.56+.44*well);
      `);
    }
  };
}

export class VehicleVisual {
  readonly group = new THREE.Group();
  colliders: BodyBox[] = DEFAULT_BODY;
  private wheelPairs: { steer: THREE.Object3D; spin: THREE.Object3D; front: boolean; restY: number }[] = [];
  private followers: { target: THREE.Object3D; source: THREE.Object3D }[] = [];
  private wing?: THREE.Object3D;
  private tail?: THREE.MeshStandardMaterial;
  private front?:THREE.MeshStandardMaterial;
  private guide?:THREE.MeshStandardMaterial;
  private readonly rear = [-1,1].map(side=>{
    const light=new THREE.PointLight(0xff031d,.145,1.48,2);
    light.name=side<0?'Right tail pool':'Left tail pool';
    light.position.set(side*.70,.345,-2.58);
    light.castShadow=false;
    this.group.add(light);
    return light;
  });
  private lightsOn=true;
  private braking=false;
  private calipers: THREE.Object3D[] = [];
  private paint?: THREE.MeshPhysicalMaterial;
  private finish: Paint = 'Satin White';
  private disposed = false;
  private headlights: THREE.SpotLight[] = [];
  private shadowSize: 512 | 768 | 1024 = 768;
  private singleProjector=false;
  private daylight = 0;
  private state?: WorldUniforms;
  private roll = 0;
  private stats = { kind: 'loading', visualTriangles: 0, visualCalls: 0, shadowTriangles: 0, colliderCount: 1, width: 2.03, length: 4.9, height: 1.16 };

  async initialize(progress: (value: number) => void, signal?: AbortSignal, maximumVaryings=16,state=new WorldUniforms()) {
    if (this.disposed || signal?.aborted) throw new Error('Loading was interrupted. Please retry.');
    // Development and release deliberately resolve the same reviewed resource.
    // A missing/corrupt asset must produce Retry, never a different vehicle.
    const timeout = AbortSignal.timeout(30000);
    const loadingSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const response = await fetch(assetUrl(VEHICLE_ASSET), {signal: loadingSignal, credentials: 'omit'});
    if (!response.ok || !response.body) throw new Error('Vehicle unavailable. Retry to load again.');
    const length = Number(response.headers.get('content-length'));
    const reader = response.body.getReader(), chunks: Uint8Array[] = [];
    let received = 0;
    try {
      while (true) {
        const {done, value} = await reader.read(); if (done) break;
        received += value.length;
        if (received > 4 * 1024 * 1024) { await reader.cancel(); throw new Error('Invalid vehicle resource. Retry to load again.'); }
        chunks.push(value); progress(length ? Math.min(.85, received / length * .85) : .4);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(received); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const decoded = await unpackVehicle(bytes); progress(.9);
    const {GLTFLoader} = await import('three/addons/loaders/GLTFLoader.js');
    const gltf = await new GLTFLoader().parseAsync(decoded, '');
    if (this.disposed || loadingSignal.aborted) {
      this.group.add(...gltf.scenes); this.dispose(); throw new Error('Loading was interrupted. Please retry.');
    }
    try { this.attach(gltf, maximumVaryings,state); this.setLights(this.lightsOn); progress(1); }
    catch (error) { this.group.add(...gltf.scenes); this.dispose(); throw error; }
  }

  private attach(gltf: GLTF,maximumVaryings:number,state:WorldUniforms) {
    this.state=state;
    const visual = gltf.scene;
    const proxies = gltf.scenes.find(scene => scene !== visual && !!scene.getObjectByName('CollisionProxy'));
    if (!visual || !proxies) throw new Error('The vehicle is missing its visual/proxy handoff scenes.');
    this.group.add(visual, proxies);
    const collision = proxies.getObjectByName('CollisionProxy');
    this.colliders = [];
    collision?.traverse(node => { if (node.userData.shape === 'box') this.colliders.push({ centre: node.userData.centre, halfExtents: node.userData.halfExtents }); });
    if (this.colliders.length !== 4) throw new Error('The vehicle requires four collision boxes.');
    if (collision) collision.visible = false;
    const shadowMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
    let triangles = 0, calls = 0, shadowTriangles = 0;
    const wheelMetal = new Map<THREE.Material, THREE.Material>();
    visual.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = false; node.receiveShadow = true;
      triangles += (node.geometry.index?.count ?? node.geometry.getAttribute('position').count) / 3;
      calls += Math.max(1, node.geometry.groups.length);
      if (node.parent?.userData.role === 'wheelSpin' && node.material.name === 'Gunmetal') {
        const base = node.material;
        if (!wheelMetal.has(base)) {
          const disc = base.clone();
          disc.name = 'WheelMetal';
          disc.userData.midmileShadows = false;
          wheelMetal.set(base, disc);
        }
        node.material = wheelMetal.get(base)!;
      }
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      // Under a restricted varying budget, Three.js's derivative TBN preserves
      // normal maps without the two exported tangent-frame varyings. Source
      // assets stay untouched and unrestricted GPUs retain exported tangents.
      if(maximumVaryings<=8&&materials.some(material=>material.normalMap))node.geometry.deleteAttribute('tangent');
      for (const material of materials) {
        if(!material.userData.midmileShadows){finishVehicle(material,state);material.userData.midmileShadows=true;}
        if (material.name === 'TailLamp'){
          this.tail=material;
          material.envMapIntensity=.42;
        }
        if (material.name === 'Headlamp')this.front=material;
        if (material.name === 'LightGuide')this.guide=material;
        if (material.name === 'LampCover') {
          material.depthWrite=false;
          material.envMapIntensity=1.25;
        }
        if (material.name === 'PrivacyGlass') {
          // Dielectric Fresnel over dark smoked glass.
          material.metalness = 0;
          material.roughness = .13;
          material.envMapIntensity = 1.35;
        }
        if (material.name === 'TireRubber') {
          const position = node.geometry.getAttribute('position');
          const colors = new Float32Array(position.count * 3);
          for (let i = 0; i < position.count; ++i) {
            const radius = Math.hypot(position.getY(i), position.getZ(i));
            const shade = .52 + .48 * THREE.MathUtils.smoothstep(radius, .245, .314);
            colors.fill(shade, i * 3, i * 3 + 3);
          }
          node.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
          material.vertexColors = true;
        }
        if (material.name === 'SatinWhite') {
          if (!(material instanceof THREE.MeshPhysicalMaterial)) throw Error('Missing clearcoat');
          this.paint = material;
          applyPaint(material,this.finish);
        }
      }
    });
    proxies.getObjectByName('ShadowProxy')?.traverse(node => {
      if (node.userData.follows) {
        const source = visual.getObjectByName(node.userData.follows);
        if (source) this.followers.push({ target: node, source });
      }
      if (node instanceof THREE.Mesh) {
        node.material = shadowMaterial; node.castShadow = true; node.receiveShadow = false;
        shadowTriangles += (node.geometry.index?.count ?? node.geometry.getAttribute('position').count) / 3;
      }
    });
    for (const name of ['FL', 'FR', 'RL', 'RR']) {
      const steer = visual.getObjectByName(`Wheel_${name}Steer`), spin = visual.getObjectByName(`Wheel_${name}Surface`);
      if (!steer || !spin) throw new Error('The vehicle is missing independent wheel pivots.');
      this.wheelPairs.push({ steer, spin, front: name.startsWith('F'), restY: steer.position.y });
      const caliper = visual.getObjectByName(`BrakeCaliper${name}`); if (caliper) this.calipers.push(caliper);
    }
    this.wing = visual.getObjectByName('ActiveWingPivot');
    visual.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(visual).getSize(new THREE.Vector3());
    if (size.z < 4.7 || size.z > 5.2 || size.x < 1.9 || size.x > 2.4 || size.y < 1 || size.y > 1.3) throw new Error('The vehicle does not match the metre-scale handoff.');
    this.stats = { kind: 'optimized', visualTriangles: triangles, visualCalls: calls, shadowTriangles, colliderCount: this.colliders.length, width: size.x, length: size.z, height: size.y };
    this.headlights = createHeadlights(this.group);
    this.setShadowDetail(this.shadowSize,this.singleProjector);
    this.update(0, 0, false, 0);
  }
  setPaint(paint:Paint) {
    this.finish=paint;
    if(this.paint)applyPaint(this.paint,paint);
  }
  setShadowDetail(size:512|768|1024,single=false) {
    this.shadowSize = size;
    this.singleProjector=single;
    const primary = this.headlights[0];
    if (primary) {
      primary.position.x = this.singleProjector ? 0 : .76;
      primary.target.position.x = this.singleProjector ? 0 : 1.05;
    }
    for (const light of this.headlights) if (light.shadow.mapSize.x !== size) { light.shadow.map?.dispose(); light.shadow.map = null; light.shadow.mapSize.set(size, size); }
    this.setAmbientLight(this.daylight);
    this.setLights(this.lightsOn);
  }
  setAmbientLight(daylight:number){
    // Relative exposure falls in direct sunlight and recovers inside a tunnel.
    this.daylight = daylight;
    // Diffused running lights and the main projector have separate supplies.
    if(this.guide)this.guide.emissiveIntensity=guideEmission(daylight);
    if(this.front)this.front.emissiveIntensity=projectorEmission(daylight,this.lightsOn);
    setProjectors(this.headlights,this.singleProjector,daylight,this.lightsOn?2:-1);
    if(this.state){
      const u=this.state;
      this.group.updateMatrix();
      u.beams.uniforms.mmVehicleInverse.value.copy(this.group.matrix).invert();
      u.beams.uniforms.mmDensity.value=(.009+.052*u.haze.value+.025*u.rain.value)*(1-.97*daylight);
    }
  }
  setLights(on:boolean){
    this.lightsOn=on;
    setProjectors(this.headlights,this.singleProjector,this.daylight,on?2:-1);
    this.state?.beams.uniforms.mmLit.value.setScalar(Number(on));
    if(this.front)this.front.emissiveIntensity=projectorEmission(this.daylight,on);
    this.updateLamps();
  }
  private updateLamps(){
    if(this.tail)this.tail.emissiveIntensity=this.braking?3:(this.lightsOn ? .8 : 0);
    const intensity=this.braking ? .5 : (this.lightsOn ? .145 : 0);
    for(const light of this.rear)light.intensity=intensity;
    if(this.state)this.state.tailGlow.value=intensity*2;
  }
  inspectHeadlights(lamp: -1|0|1|2){
    if(!import.meta.env.DEV)return;
    setProjectors(this.headlights,this.singleProjector,this.daylight,lamp);
    this.state?.beams.uniforms.mmLit.value.set(Number(lamp===2||lamp===0),Number(lamp===2||lamp===1));
  }
  update(speed: number, steer: number, braking: boolean, dt: number, travel: readonly number[] = [], angular:readonly number[]=[],angles:readonly number[]=[]) {
    this.braking=braking;
    this.wheelPairs.forEach((wheel, i) => { wheel.steer.rotation.y = angles[i]??(wheel.front?steer:0); wheel.steer.position.y = wheel.restY + (travel[i] ?? 0); wheel.spin.rotation.x=(wheel.spin.rotation.x+(angular[i]??speed/.3425)*dt)%(Math.PI*2); });
    this.roll=this.wheelPairs[0]?.spin.rotation.x??0;
    if (this.wing) this.wing.rotation.x += ((braking && speed > 12 ? .2 : Math.abs(speed) > 35 ? .09 : 0) - this.wing.rotation.x) * (1 - Math.exp(-4 * dt));
    for (const { target, source } of this.followers) { target.position.copy(source.position); target.quaternion.copy(source.quaternion); }
    this.updateLamps();
  }
  get diagnostics() { return { ...this.stats, lightsOn:this.lightsOn,tailEmission:this.tail?.emissiveIntensity, paint:this.finish, rearIntensity:this.rear[0].intensity, rearLights:this.rear.map(light=>({x:light.position.x,intensity:light.intensity,visible:light.visible,shadow:light.castShadow})), headlights: this.headlights.map(projectorState), wheelSpin: this.roll, frontSteer: this.wheelPairs[0]?.steer.rotation.y ?? 0, rearSteer: this.wheelPairs[2]?.steer.rotation.y ?? 0, calipersStationary: this.calipers.every(node => node.rotation.x === 0), shadowError: Math.max(0, ...this.followers.map(({ source, target }) => source.position.distanceTo(target.position) + source.quaternion.angleTo(target.quaternion))), paintRoughness: this.paint?.roughness, wing: this.wing?.rotation.x ?? 0 }; }
  dispose() {
    this.disposed = true;
    const materials = new Set<THREE.Material>(), textures = new Set<THREE.Texture>();
    this.group.traverse(node => {
      if (node instanceof THREE.Mesh) {
        node.geometry.dispose();
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
      }
      if (node instanceof THREE.PointLight) node.dispose();
      if (node instanceof THREE.SpotLight) { if (node.map) textures.add(node.map); node.dispose(); }
    });
    for (const material of materials) { for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value); material.dispose(); }
    textures.forEach(texture => { texture.dispose(); if (typeof ImageBitmap !== 'undefined' && texture.source.data instanceof ImageBitmap) texture.source.data.close(); });
    this.group.clear(); this.wheelPairs = []; this.followers = [];
  }
}
