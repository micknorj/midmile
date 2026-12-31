import * as THREE from 'three';

// The guide is a separate diffused running light. The glass dome reflects
// the sky at all times, with a bright source only in darkness or a tunnel.
export const guideEmission=(daylight:number)=>1.32-.94*daylight;
export const projectorEmission=(daylight:number,enabled:boolean)=>enabled ? .025+4.4*(1-daylight)**2 : 0;

// Concentrate light just below the horizon. Store a normalized profile and
// restore its peak in candela so the near shoulder retains its old exposure.
export const PROJECTOR_GAIN=5;
export function projectorPower(u:number,v:number){
  const cutoff=1-THREE.MathUtils.clamp((v-.04)/.1,0,1);
  const foreground=.18+.82*THREE.MathUtils.smoothstep(v,-.25,.01);
  const focus=Math.exp(-20*u*u-270*v*v)*THREE.MathUtils.smoothstep(v,-.1,-.006)
    *(1-THREE.MathUtils.smoothstep(v,.008,.04));
  return Math.exp(-1.15*u*u-13*v*v)*foreground*cutoff*(1+(PROJECTOR_GAIN-1)*focus)/PROJECTOR_GAIN;
}

/** Analytic form of the projector cookie for sampler-constrained materials. */
export const HEADLIGHT_PROFILE_GLSL = `
vec4 rtHeadlightProfile(vec2 uv) {
  vec2 p=uv*2.0-1.0;
  float cutoff=1.0-clamp((p.y-.04)/.1,0.0,1.0);
  float spread=exp(-1.15*p.x*p.x-13.0*p.y*p.y);
  float foreground=.18+.82*smoothstep(-.25,.01,p.y);
  float focus=exp(-20.*p.x*p.x-270.*p.y*p.y)*smoothstep(-.1,-.006,p.y)*(1.-smoothstep(.008,.04,p.y));
  const float gain=${PROJECTOR_GAIN.toFixed(1)};
  return vec4(vec3(spread*foreground*cutoff*(1.+(gain-1.)*focus)/gain),1.0);
}
`;

/** Two projectors share a cookie. Low centres one of them to shade both lanes. */
export function createHeadlights(parent: THREE.Group) {
  // An elliptical projector profile and soft upper cutoff, shared by both lamps.
  // This shapes the light itself rather than painting a beam onto the road.
  const size=256,data=new Uint8Array(size*size*4);
  for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
    const power=projectorPower((x+.5)*2/size-1,(y+.5)*2/size-1);
    const i=(y*size+x)*4; data[i]=data[i+1]=data[i+2]=Math.round(power*255); data[i+3]=255;
  }
  const profile = new THREE.DataTexture(data,size,size); profile.needsUpdate=true;
  profile.minFilter=profile.magFilter=THREE.LinearFilter;
  return [1, -1].map(side => {
    const light = new THREE.SpotLight(0xfffaf1,1120*PROJECTOR_GAIN,125,.55,.65,2);
    light.map=profile;
    light.position.set(side * .76, .63, 2.46);
    light.target.position.set(side * 1.05, -.18, 52);
    light.castShadow = true;
    light.shadow.mapSize.set(768, 768);
    light.shadow.camera.near = .3; light.shadow.camera.far = 125;
    light.shadow.bias = -.00008; light.shadow.normalBias = .025; light.shadow.radius = 2;
    parent.add(light, light.target); return light;
  });
}

// Three includes the number of projectors and shadow maps in its program
// keys. Keep these slots fixed per tier. Switching off sets real radiance to
// zero and stops PCF updates without relinking every lit material mid-drive.
export function setProjectors(lights: readonly THREE.SpotLight[], single:boolean, daylight:number, mode:-1|0|1|2) {
  for (let i=0;i<lights.length;i++) {
    const light=lights[i], slot=!single||i===0;
    const enabled=slot&&(mode===2||mode===i);
    light.visible=light.castShadow=slot;
    light.intensity=enabled ? PROJECTOR_GAIN*(single ? 2240 : 1120)*(1-.96*daylight) : 0;
    light.shadow.intensity=Number(enabled);
    light.shadow.autoUpdate=enabled;
    // Even a cold start with saved lights off requires a valid depth
    // sampler. Initialise it once on allocation or a resolution change.
    light.shadow.needsUpdate=slot&&!light.shadow.map;
  }
}

export function projectorState(light:THREE.SpotLight) {
  return {
    x:light.position.x,y:light.position.y,z:light.position.z,
    visible:light.visible && light.intensity>0, intensity:light.intensity,
    shadow:light.castShadow && light.shadow.intensity>0, shadowSize:light.shadow.mapSize.x,
    slot:light.visible && light.castShadow, shadowUpdates:light.shadow.autoUpdate,
    shadowStrength:light.shadow.intensity, profile:!!light.map,
  };
}

/** Integrate light scattered by a thin aerosol in the first 55 m of the beams.
 * Both ends of the view ray are in vehicle space, so crests, banking, camera
 * movement and floating-origin shifts never move the cones off their lamps. */
export class BeamScatter {
  readonly uniforms = {
    mmVehicleInverse: {value: new THREE.Matrix4()},
    mmLit: {value: new THREE.Vector2()},
    mmDensity: {value: 0},
  };
  readonly glsl = `
    uniform mat4 mmVehicleInverse;
    uniform vec2 mmLit;
    uniform float mmDensity;
    vec3 mmBeams(vec2 screenUv, vec3 viewPos) {
      if (mmDensity < .0001 || dot(mmLit,vec2(1.)) < .5) return vec3(0.);
      vec3 origin = (mmVehicleInverse * vec4(cameraPosition,1.)).xyz;
      origin.yz -= vec2(.63,2.46);
      vec3 ray = mat3(mmVehicleInverse) * (vec4(viewPos,0.) * viewMatrix).xyz;
      float depth = max(.001,length(ray));
      ray /= depth;
      // Clip to the occupied axial interval, then to the first opaque surface.
      float dz = abs(ray.z)<.0001 ? .0001 : ray.z;
      vec2 bounds = (vec2(.06,55.) - origin.z) / dz;
      float nearT = max(0.,min(bounds.x,bounds.y));
      float farT = min(depth,max(bounds.x,bounds.y));
      if (farT<=nearT) return vec3(0.);
      float stride=(farT-nearT)*.1;
      float sum=0.;
      for (int i=0; i<10; i++) {
        float t=nearT+(float(i)+.5)*stride;
        vec3 p=origin+t*ray;
        float d=max(.01,p.z);
        vec2 dx=(p.x-vec2(1.,-1.)*(.76+.006*d))/(.18+.25*d);
        float dy=(p.y+.016*d)/(.063+.050*d);
        vec2 r2=dx*dx+dy*dy;
        float soft=(1.-smoothstep(0.,1.1,dy))*smoothstep(0.,.65,depth-t);
        float envelope=(1.-smoothstep(28.,55.,d))/(1.+.054*d*d);
        sum+=dot(exp(-1.35*r2),mmLit)*soft*envelope;
      }
      // Forward scatter is strongest looking towards the lights. From
      // behind the car only a little backscatter should veil the asphalt.
      float alignment=clamp(.5-.5*ray.z,0.,1.);
      float phase=.039+.51*alignment*sqrt(alignment);
      float haze=1.-exp(-mmDensity*sum*stride);
      return vec3(.95,.98,1.)*(phase*haze);
    }`;
}
