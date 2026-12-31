import * as THREE from 'three';
import {ROCK_SLOPE} from '../world/habitat';
import {ROAD_STEP} from '../world/road';
import {TUNNEL_LAMP} from '../world/tunnels';
import type { SurfaceTextures } from './surface-textures';
import { FINITE_LIGHTS_FRAGMENT } from './finite-lights';
import { BeamScatter, HEADLIGHT_PROFILE_GLSL } from '../vehicle/headlights';

import {ShadowFootprint} from './shadow-footprint';
import {CLOUD_BANK} from './cloud-bank';

export class WorldUniforms {
  readonly shadow = new ShadowFootprint();
  readonly beams = new BeamScatter();
  readonly tailGlow = {value:0};
  readonly roadReflections = {value:false};
  terrainDetail={value:1};
  rain={value:0};
  storm={value:new THREE.Vector3()}; // storm cover, discharge envelope, bearing
  headlights=true;
  sun={value:new THREE.Vector3(-.42,.31,.91).normalize()};
  daylight={value:0}; golden={value:0}; haze={value:0}; wetness={value:0};
  treeDetail={value:1};grassDetail={value:1};distantDetail={value:1};
  tunnelPhase={value:0};
  tunnelStations={value:Array.from({length:17},()=>new THREE.Vector4())};
  tunnel={value:new THREE.Vector4(0,1,-1,0)};
  time = { value: 0 }; origin = { value: new THREE.Vector2() }; valley = { value: 0 }; wind = { value: 1 };lodScale={value:1};
  update(dt: number, x: number, z: number, y: number) { this.time.value = (this.time.value + dt) % 65536; this.origin.value.set(((x % 16384) + 16384) % 16384, ((z % 16384) + 16384) % 16384); this.valley.value = y; }
}
function cloudShade(shader:THREE.WebGLProgramParametersWithUniforms,state:WorldUniforms){
  Object.assign(shader.uniforms,{rtCloudOrigin:state.origin,rtSkyDetail:state.distantDetail,rtCloudSun:state.sun,rtCloudStorm:state.storm});
  const directional='getDirectionalLightInfo( directionalLight, directLight );';
  shader.fragmentShader=CLOUD_BANK+'uniform float rtSkyDetail; uniform vec3 rtCloudSun,rtCloudStorm;\n'+
    shader.fragmentShader.replace(directional,directional+`
      if(rtSkyDetail>3.5){
        vec3 site=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
        float shade=smoothstep(.42,.83,rtCloudDensity(site,rtCloudSun,rtTime));
        directLight.color*=1.-.39*shade*(1.-rtCloudStorm.x);
      }
    `);
}
const noise = `
float rtHash(vec2 p) { p = mod(p, 256.0); return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float rtNoise(vec2 p) { vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(rtHash(i),rtHash(i+vec2(1,0)),f.x),mix(rtHash(i+vec2(0,1)),rtHash(i+1.0),f.x),f.y); }
`;
// World-anchored mineral variation, mild runoff and aggregate. No extra texture,
// sampler, varying or dynamic light; identical weathering on decks and supports.
const concrete = `
vec3 rtConcrete(vec3 position,vec3 normal){
  vec2 p=position.xz+rtOrigin;
  float broad=rtNoise(p/16.0+vec2(position.y*.03125,19.0));
  float face=1.0-abs(normal.y);
  // Blend fixed wall projections. Multiplying an interpolated arch normal by
  // kilometre-scale coordinates produces moving horizontal stripes.
  float wallY=position.y*.0625+7.;
  float runoff=mix(rtNoise(vec2(p.x*.5+31.,wallY)),rtNoise(vec2(p.y*.5+31.,wallY)),
    smoothstep(.3,.82,abs(normal.x)));
  float stain=smoothstep(.48,.85,runoff)*face;
  float grain=mix(.5,rtNoise(p*2.0+position.y),1.0-smoothstep(25.0,90.0,length(vViewPosition)));
  // The local Z origin moves in whole kilometres, always a multiple of 5 m.
  float joints=abs(fract(position.z*.2+.5)-.5)*5.;
  float joint=(1.-smoothstep(.009,.025+fwidth(p.y),joints))*(1.-smoothstep(18.,65.,length(vViewPosition)));
  return vec3(1.,.975,.91)*(.76+.23*broad+.13*(grain-.5)-.19*stain-.24*joint);
}
`;
const uniforms = 'uniform float rtWetness; uniform float rtTime; uniform vec2 rtOrigin; uniform float rtValley; uniform float rtWind; uniform vec4 rtTunnel; uniform float rtTunnelPhase; uniform vec4 rtTunnelStations[17];';
export const NIGHT_FOG_GLSL=`
float rtNightFog(float depth,float height,float time){
  // Integrated optical depth along the ray in an exponential valley layer.
  // A second, shallow bank follows the local river datum below the tree line.
  float curtain=1.-smoothstep(480.,2700.,fogFar);
  float eye=max(0.,cameraPosition.y-rtValley+4.);
  float h=max(0.,height+4.);
  float slope=(h-eye)/68.;
  float avg=abs(slope)<.002?exp(-eye/68.):(exp(-eye/68.)-exp(-h/68.))/slope;
  float river=exp(-min(h,eye)*.063)*(.87+.13*sin(time*.015));
  float optical=(.000165+curtain*.00115)*depth
      +(.00057+.00138*curtain)*avg*max(0.,depth-26.)
      +(.00032+curtain*.0012)*river*max(0.,depth-90.);
  float base=smoothstep(fogNear,fogFar,depth);
  return 1.0-(1.0-base)*exp(-optical);
}
`;
const pbr = `
uniform highp sampler2DArray rtAlbedo; uniform highp sampler2DArray rtSurface;
// Offset-blended repeats retain derivative-based mip selection, unlike hash UV
// discontinuities. Both material channels use exactly the same sampling weights.
void rtSample(vec2 p,float layer,out vec3 color,out vec4 detail,vec2 gradientX,vec2 gradientY){
  float distance=length(vViewPosition);
  color=textureGrad(rtAlbedo,vec3(p,layer),gradientX,gradientY).rgb;
  float range=rtTerrainDetail<1.?105.:220.+160.*rtTerrainDetail;
  vec4 neutral=vec4(.5,.5,.9,1.);
  detail=distance<range?mix(textureGrad(rtSurface,vec3(p,layer),gradientX,gradientY),neutral,smoothstep(.76*range,range,distance)):neutral;
  float breakup=rtTerrainDetail<1.?0.:rtTerrainDetail<2.5?48.:65.+80.*rtTerrainDetail;
  if(distance<breakup){
    float blend=smoothstep(.25,.75,rtNoise(p*.125))*(1.0-smoothstep(.47*breakup,breakup,distance));
    color=mix(color,textureGrad(rtAlbedo,vec3(p+vec2(.37,.61),layer),gradientX,gradientY).rgb,blend);
    detail=mix(detail,textureGrad(rtSurface,vec3(p+vec2(.37,.61),layer),gradientX,gradientY),blend);
  }
}
vec3 rtMappedNormal(vec3 normal,vec2 xy,vec2 uv){
  vec3 dp1=dFdx(-vViewPosition),dp2=dFdy(-vViewPosition);
  vec2 uv1=dFdx(uv),uv2=dFdy(uv);
  vec3 p1=cross(normal,dp1),p2=cross(dp2,normal);
  vec3 t=p2*uv1.x+p1*uv2.x,b=p2*uv1.y+p1*uv2.y;
  float inv=inversesqrt(max(max(dot(t,t),dot(b,b)),.00001));
  return normalize(t*inv*xy.x+b*inv*xy.y+normal*sqrt(max(.05,1.0-dot(xy,xy))));
}
`;

// Triangular lattice with a different transform at each corner. Work in the
// corner's local frame: the hash and phase repeat exactly at a 16,384 m rebase.
// The same barycentric weights and UV gradients apply to all packed channels.
const terrainProjection=`
void rtPatch(vec2 p,vec2 dx,vec2 dy,float layer,out vec3 albedo,out vec4 detail){
  if(rtTerrainDetail<2.5){
    vec2 bend=vec2(0.);
    if(layer==2.)bend=vec2(rtNoise(p*.125),rtNoise(p*.0625+17.));
    rtSample(p*.25+.46*bend,layer,albedo,detail,dx*.25,dy*.25);
    return;
  }
  vec2 tile=p*.125,base=floor(tile),f=fract(tile);
  float upper=step(1.,f.x+f.y);
  vec2 d=mix(f,1.-f,upper);
  vec3 w=max(vec3(0.),vec3(1.-d.x-d.y,d));
  w*=w;
  w/=dot(w,vec3(1.));
  float range=220.+160.*rtTerrainDetail;
  float fade=smoothstep(.76*range,range,length(vViewPosition));
  albedo=vec3(0.);
  detail=vec4(0.);
  for(int i=0;i<3;i++){
    vec2 corner=i==0?vec2(upper):i==1?vec2(1.-upper,upper):vec2(upper,1.-upper);
    vec2 cell=base+corner;
    float phase=rtHash(cell);
    float angle=(phase-.5)*2.3;
    mat2 turn=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
    float scale=1.33+1.02*rtHash(cell+29.);
    vec2 uv=(turn*(f-corner))*scale+vec2(phase,rtHash(cell+57.));
    vec2 gx=(turn*dx)*(.125*scale),gy=(turn*dy)*(.125*scale);
    albedo+=w[i]*textureGrad(rtAlbedo,vec3(uv,layer),gx,gy).rgb;
    if(fade<1.){
      vec4 s=textureGrad(rtSurface,vec3(uv,layer),gx,gy);
      // Undo the tile rotation on the tangent-space normal before blending.
      s.rg=(s.rg-.5)*turn+.5;
      detail+=w[i]*s;
    }
  }
  detail=mix(detail,vec4(.5,.5,.9,1.),fade);
}
`;
// Match the local alignment and lamp phase on both sides of an origin rebase.
// Evaluate one nearby fixture with the same BRDF as the rest of the scene.
// Its pool fades to the wall bounce before the next fixture becomes closest.
function tunnelLighting(shader:THREE.WebGLProgramParametersWithUniforms,lining:boolean) {
  const {spacing,height,length}=TUNNEL_LAMP;
  const concreteFinish=lining?`
    // Cast panel joints, damp footing and a faded ceramic guide stripe.
    float wall=smoothstep(4.9,5.25,abs(rtAcross))*(1.-smoothstep(2.8,3.3,rtHeight));
    float panelZ=rtPosition.z-rtTunnel.y;
    float join=abs(fract(panelZ*.4+.5)-.5)*2.5;
    float relief=(1.-smoothstep(.008,.023,join))*(1.-smoothstep(12.,42.,length(vViewPosition)));
    float stripe=1.-smoothstep(.055,.072,abs(rtHeight-.97));
    float soil=1.-smoothstep(.02,.64,rtHeight);
    diffuseColor.rgb*=1.-wall*rtInside*(.26*relief+.38*soil);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.59,.47,.25),stripe*wall*rtInside*.75);
  `:'';
  shader.fragmentShader=shader.fragmentShader
    .replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
      float rtInside=0.;
      vec3 rtFixture=vec3(0.);
      if(rtTunnel.y<=rtTunnel.z&&rtPosition.z>rtTunnel.y&&rtPosition.z<rtTunnel.z){
        float station=(rtPosition.z-rtTunnel.y)*16./max(1.,rtTunnel.z-rtTunnel.y);
        int i=min(15,int(floor(station)));
        vec4 a=rtTunnelStations[i],b=rtTunnelStations[i+1];
        vec4 alignment=mix(a,b,station-float(i));
        float rtAcross=rtPosition.x-alignment.x;
        float rtHeight=rtPosition.y-alignment.y-rtAcross*alignment.w;
        float portal=min(rtPosition.z-rtTunnel.y,rtTunnel.z-rtPosition.z);
        rtInside=smoothstep(0.,14.,portal)*(1.-smoothstep(5.45,6.7,abs(rtAcross)))
          *smoothstep(-1.5,-.1,rtHeight)*(1.-smoothstep(6.5,7.5,rtHeight));
        const float interval=${spacing.toFixed(1)};
        float dz=mod(rtPosition.z-rtTunnel.y+rtTunnelPhase-${length/2}+.5*interval,interval)-.5*interval;
        vec3 tangent=(b.xyz-a.xyz)/max(1.,b.z-a.z);
        rtFixture=alignment.xyz+vec3(0.,${height},0.)-dz*tangent-rtPosition;
        ${concreteFinish}
      }
    `)
    .replace('getDirectionalLightInfo( directionalLight, directLight );',
      '$&\n      directLight.color*=1.-rtInside;')
    .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
      if(rtInside>0.){
        float roofZ=rtPosition.z+rtFixture.z;
        float pool=step(rtTunnel.y,roofZ)*step(roofZ,rtTunnel.z)
          *(1.-smoothstep(11.,${spacing/2},abs(rtFixture.z)));
        float d2=max(.001,dot(rtFixture,rtFixture));
        IncidentLight practical;
        practical.direction=mat3(viewMatrix)*rtFixture*inversesqrt(d2);
        practical.color=vec3(118.,88.,61.)*rtInside*pool/(22.+d2);
        practical.visible=true;
        RE_Direct(practical,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
        reflectedLight.indirectDiffuse*=1.-.83*rtInside;
        reflectedLight.indirectSpecular*=1.-.88*rtInside;
        #ifdef USE_CLEARCOAT
          clearcoatSpecularIndirect*=1.-.88*rtInside;
        #endif
        float wash=pool*exp(-.033*d2);
        reflectedLight.indirectDiffuse+=material.diffuseColor*rtInside*vec3(.096,.076,.058)*(.74+1.85*wash);
      }
    `);
}

export function surfaceMaterial(material: THREE.MeshStandardMaterial, kind: 'terrain' | 'asphalt' | 'water' | 'rock' | 'gravel' | 'plain' | 'paint' | 'reflector' | 'concrete' | 'rail', state: WorldUniforms, textures?: SurfaceTextures) {
  material.onBeforeCompile = (shader, renderer) => {
    Object.assign(shader.uniforms, { rtWetness: state.wetness, rtTime: state.time, rtOrigin: state.origin, rtValley: state.valley, rtWind: state.wind,rtTunnel:state.tunnel,rtTunnelPhase:state.tunnelPhase,rtTunnelStations:state.tunnelStations });
    shader.vertexShader = `${uniforms}\n${shader.vertexShader}`;
    const textured = textures && ['terrain','asphalt','rock','gravel'].includes(kind);
    // Three's DFG lookup + environment + three shadow maps + two projector
    // cookies + two PBR arrays require nine fragment samplers. RFP reports eight.
    // Evaluate the same cookie for each physical projector in that case; both
    // independent projections/shadows and all surface maps remain intact.
    if (textured && renderer.capabilities.maxTextures < 10) {
      shader.fragmentShader = HEADLIGHT_PROFILE_GLSL + shader.fragmentShader.replace(
        '#include <lights_fragment_begin>',
        FINITE_LIGHTS_FRAGMENT.replace(
          'texture2D( spotLightMap[ SPOT_LIGHT_MAP_INDEX ], spotLightCoord.xy )',
          'rtHeadlightProfile( spotLightCoord.xy )',
        ),
      );
    }
    // Retroreflection depends on the real, shadowed spotlights and the
    // observer being near their axes. Nothing glows with the lamps off.
    const lights=kind==='paint'||kind==='reflector'?FINITE_LIGHTS_FRAGMENT.replace(
      '} // midmile finite-light end',
      `reflectedLight.directDiffuse+=directLight.color*material.diffuseColor
        *smoothstep(.93,.997,dot(geometryViewDir,directLight.direction))
        *${kind==='paint'?'.062*(1.-rtWetness*.52)':'3.4*smoothstep(.05,.5,material.diffuseColor.r)*max(0.,dot(geometryNormal,directLight.direction))'};
      } // midmile finite-light end`,
    ):FINITE_LIGHTS_FRAGMENT;
    shader.fragmentShader=shader.fragmentShader.replace('#include <lights_fragment_begin>',lights);
    cloudShade(shader,state);
    if (textured) Object.assign(shader.uniforms, { rtAlbedo: { value: textures.albedo }, rtSurface: { value: textures.surface } });
    shader.fragmentShader = `${uniforms}\n${noise}\n${shader.fragmentShader}`;
    if(kind==='concrete'||kind==='gravel')shader.fragmentShader=shader.fragmentShader.replace('void main() {',`${concrete}\nvoid main() {`);
    shader.fragmentShader=shader.fragmentShader.replace('void main() {',`#ifdef USE_FOG\n${NIGHT_FOG_GLSL}\n#endif\nvoid main() {`);
    if(kind==='water'||kind==='asphalt'){
      shader.uniforms.rtRain=state.rain;
      shader.fragmentShader='uniform float rtRain;\n'+shader.fragmentShader;
    }
    if(kind==='asphalt'&&textured){
      shader.uniforms.rtRoadReflections=state.roadReflections;
      shader.fragmentShader='uniform bool rtRoadReflections;\n'+shader.fragmentShader;
    }
    if(kind==='water'){
      shader.uniforms.rtTerrainDetail=state.terrainDetail;
      shader.fragmentShader=shader.fragmentShader.replace('void main() {',`
      uniform float rtTerrainDetail;
      vec3 rtWaterHeights(vec2 drift){
        if(rtTerrainDetail<1.)return vec3(.05*rtNoise(drift*.5),0.,0.);
        vec2 warped=drift+vec2(rtNoise(drift*.125),rtNoise(drift*.125+vec2(37.0,91.0)))*1.8;
        return vec3(rtNoise(warped*.5)*.06,rtNoise(warped*2.0)*.018,rtNoise(warped*8.0)*.004);
      }
      // Compact annular impact field. Each wave dies inside its own cell.
      vec2 rtImpact(vec2 p){
        vec2 cell=floor(p);
        float birth=rtHash(cell), age=fract(rtTime*1.5+birth);
        vec2 delta=fract(p)-.5+.25*(vec2(rtHash(cell+1.),rtHash(cell+7.))-.5);
        float radius=length(delta);
        float wave=(radius-.32*age)*35.;
        return delta/max(radius,.01)*wave*exp(-wave*wave)*(1.-age);
      }
      void main() {
    `);
    }
    if (textured) {
      shader.uniforms.rtTerrainDetail=state.terrainDetail;
    shader.fragmentShader=shader.fragmentShader.replace('void main() {', `uniform float rtTerrainDetail;\n${pbr}\n${kind==='terrain'?terrainProjection:''}\nvoid main() {`);
    }
    // Reuse Three.js varyings instead of sending another two vec3s. Firefox's
    // fingerprinting-resistant varying limit otherwise fails shader linking
    // when both spotlights and the moon cast shadows, leaving terrain absent.
    shader.fragmentShader=shader.fragmentShader.replace('void main() {',`void main() {
      vec3 rtPosition=(vec4(-vViewPosition,0.0)*viewMatrix).xyz+cameraPosition;
      #ifdef FLAT_SHADED
        vec3 rtNormal=normalize(cross(dFdx(rtPosition),dFdy(rtPosition)));
      #else
        vec3 rtNormal=normalize((vec4(vNormal,0.0)*viewMatrix).xyz);
      #endif
    `);
    let color = kind==='concrete'?'diffuseColor.rgb*=rtConcrete(rtPosition,rtNormal);':'';
    if(kind==='rail') {
      color=`
        vec2 zinc=vec2(rtPosition.z+rtOrigin.y,rtPosition.y);
        float grain=mix(rtNoise(zinc*vec2(11.,49.)),.5,smoothstep(8.,32.,length(vViewPosition)));
        float tarnish=smoothstep(.53,.94,rtNoise(zinc*vec2(.34375,1.2)));
        diffuseColor.rgb*=mix(vec3(.97,1.,1.04),vec3(.74,.72,.66),tarnish)*(.84+.25*grain);
      `;
      shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor=clamp(.51+.15*tarnish-.16*rtWetness+.12*(grain-.5),.3,.76);');
    }
    if(kind==='paint')color=`
      vec2 paint=rtPosition.xz+rtOrigin;
      float footprint=max(length(dFdx(paint)),length(dFdy(paint)));
      float grain=mix(rtNoise(paint*16.),.5,smoothstep(.02,.13,footprint));
      float scuff=smoothstep(.69,.9,grain*.65+.35*rtNoise(paint*2.));
      diffuseColor.rgb*=(.79+.19*grain+.12*rtNoise(paint*.5)-.36*scuff)*(1.-.19*rtWetness);
    `;
    if(kind==='paint')shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=mix(.72+.15*scuff,.48,rtWetness);');
    if (kind === 'terrain' && !textured) color = `
      vec2 p=rtPosition.xz+rtOrigin;
      float macro=rtNoise(p*.03125), patches=rtNoise(p*.25), grain=rtNoise(p*4.0);
      float slope=1.0-abs(rtNormal.y);
      vec3 grass=mix(vec3(.12,.17,.075),vec3(.25,.28,.12),macro);
      vec3 soil=vec3(.22,.18,.125)*(0.75+patches*.5);
      vec3 stone=mix(vec3(.18,.115,.075),vec3(.4,.41,.385),macro);
      diffuseColor.rgb=mix(mix(grass,soil,smoothstep(.52,.78,patches)*.55),stone,mix(smoothstep(${ROCK_SLOPE.mixedStart},${ROCK_SLOPE.mixedEnd},slope)*(.16+.28*macro),.9+.1*macro,smoothstep(${ROCK_SLOPE.cliffStart},${ROCK_SLOPE.cliffEnd},slope)));
      diffuseColor.rgb*=.8+grain*.35;
    `;
    if (kind === 'asphalt' && !textured) color = `
      vec2 p=rtPosition.xz+rtOrigin;
      float grain=mix(.5,rtNoise(p*16.0),1.0-smoothstep(45.0,150.0,length(vViewPosition))), wear=rtNoise(p*.5), repair=step(.82,rtNoise(p*.03125));
      diffuseColor.rgb*=.65+grain*.65+wear*.13-repair*.15;
    `;
    if (kind === 'rock' && !textured) color = `vec2 p=rtPosition.xz+rtOrigin; diffuseColor.rgb*=.7+rtNoise(p*2.0)*.5;`;
    if(kind==='water') color=`
      float rtDepth=max(0.0,vColor.r);
      vec3 transmittance=exp(-rtDepth*vec3(2.1,1.15,1.35));
      diffuseColor.rgb=mix(vec3(.005,.026,.031),vec3(.108,.086,.052),transmittance);
      float ripple=rtNoise((rtPosition.xz+rtOrigin)*.5+vec2(rtTime*.19,rtTime*.12));
      float shallows=1.-smoothstep(.03,.46,rtDepth+.09*ripple);
      diffuseColor.rgb+=vec3(.043,.051,.038)*shallows*ripple;
      if(rtTerrainDetail>1.5 && rtDepth<.52){
        vec2 bank=(rtPosition.xz+rtOrigin)*4.;
        float bubbles=rtNoise(bank+vec2(rtTime*.34,rtTime*.54));
        float rim=1.-smoothstep(.035,.17,abs(rtDepth-.125+.12*(ripple-.5)));
        float foam=rim*smoothstep(.47,.78,bubbles+.16*rtRain)*(.32+.54*length(vColor.gb*2.-1.));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.5,.59,.57),foam);
      }
      diffuseColor.a*=smoothstep(.01,.23,rtDepth)*mix(.64,.98,smoothstep(.15,1.2,rtDepth));
    `;
    if (textured) {
      color = `vec2 p=rtPosition.xz+rtOrigin; vec3 rtColor; vec4 rtDetail;`;
      if (kind === 'terrain') color += `
        vec3 grass,dirt,stone; vec4 grassD,dirtD,stoneD,stoneX=vec4(.5,.5,.9,1.0),stoneZ=stoneX;
        vec3 rockWeight=pow(abs(rtNormal),vec3(4.0));rockWeight=max(rockWeight-vec3(.001),vec3(0));rockWeight/=max(.0001,rockWeight.x+rockWeight.y+rockWeight.z);
        // Planar detail is stable on moderate gradients; smoothly introduce
        // side projections only where steep faces would otherwise stretch.
        rockWeight=mix(vec3(0.0,1.0,0.0),rockWeight,smoothstep(.13,.38,1.0-abs(rtNormal.y)));
        rtPatch(p,rtGradientX.xz,rtGradientY.xz,4.,grass,grassD);
        rtPatch(p,rtGradientX.xz,rtGradientY.xz,1.,dirt,dirtD);
        // Locally drier clearings, sheltered litter and damp river banks use
        // the same habitat fields as the geometry. Keep the photographed
        // needles in the forest floor instead of tinting both layers green.
        float grove=smoothstep(.45,.94,vColor.r);
        float moisture=clamp(vColor.g+.74*rtWetness,0.,1.);
        float patches=rtNoise(p*.25);
        float cover=smoothstep(.19,.64,vColor.b+.24*(patches-.5));
        // Open meadow ribbons follow sheltered ground and drainage, leaving
        // needles under trees and the separate cliff mask intact.
        float meadow=smoothstep(.16,.65,vColor.b+.29*vColor.g+.21*(rtNoise(p/32.)-.5))*(1.-grove);
        float roots=smoothstep(.04,.32,vColor.b)*(.61+.39*cover);
        float floorMask=clamp(.59-.57*cover+.33*grove+.44*(patches-.5)-.24*meadow-.28*roots,0.,1.);
        // The scan already contains green pigment. Match the muted olive
        // blade palette without saturating the soil when a front arrives.
        grass=mix(grass,vec3(dot(grass,vec3(.213,.715,.072))),.15);
        grass*=mix(vec3(.75,.79,.52),vec3(.34,.59,.29),min(1.,roots+.55*vColor.g+.27*meadow));
        // Low moss and root shade survive blade LOD changes. Use the
        // surface scan's own cavities to avoid a painted green border.
        float moss=roots*smoothstep(.18,.72,cover+.24*moisture+.24*(1.-grassD.a));
        grass*=mix(vec3(1.),vec3(.68,.8,.63),moss);
        if(rtTerrainDetail>3.5){
          // Vary the density and colour of short growth at field scale,
          // between the fine blade textures and the mountain-scale tint.
          float sward=rtNoise(p*.0625+vec2(9.,2.));
          grass*=mix(vec3(.76,.81,.8),vec3(1.09,1.07,.96),sward);
          floorMask=mix(floorMask,smoothstep(.07,.94,floorMask),meadow);
        }
        dirt*=mix(vec3(.65,.61,.59),vec3(.36,.39,.36),moisture);
        vec3 loam=dot(dirt,vec3(.213,.715,.072))*vec3(1.23,.95,.64);
        dirt=mix(loam,dirt,.12+.4*grove)*(1.-.22*grove-.29*roots);
        if(rtTerrainDetail>1.5&&length(vViewPosition)<100.){
          // The packed occlusion maps break up exposed seams at plant scale.
          float relief=grassD.a-dirtD.a;
          floorMask=clamp(floorMask+relief*floorMask*(1.-floorMask)*2.8*(1.-smoothstep(42.,100.,length(vViewPosition))),0.,1.);
        }
        // Moderate slopes remain mixed; cliffs converge to rock irrespective
        // of noise. Distant canopy tint must not repaint exposed faces green.
        // Broad mineral beds follow the mountain's height as well as plan position.
        // Mix broad strata and smaller fracture bands without a hard colour threshold.
        float geology=rtNoise(p/64.+vec2(53.,29.))*.68+rtNoise(p/64.+vec2(rtPosition.y*.018+35.,11.))*.32;
        float slope=(1.-abs(rtNormal.y))*(.87+.26*patches);
        float slopeMask=mix(smoothstep(${ROCK_SLOPE.mixedStart},${ROCK_SLOPE.mixedEnd},slope)*(.16+.28*geology),.9+.1*geology,smoothstep(${ROCK_SLOPE.cliffStart},${ROCK_SLOPE.cliffEnd},slope));
        stone=grass;stoneD=grassD;
        if(slopeMask>.001){
          vec3 colorX,colorZ;
          colorX=stone;colorZ=stone;
          if(rockWeight.y>0.)rtPatch(p,rtGradientX.xz,rtGradientY.xz,2.,stone,stoneD);
          if(rockWeight.x>0.)rtPatch(vec2(p.y,rtPosition.y),rtGradientX.zy,rtGradientY.zy,2.,colorX,stoneX);
          if(rockWeight.z>0.)rtPatch(vec2(p.x,rtPosition.y),rtGradientX.xy,rtGradientY.xy,2.,colorZ,stoneZ);
          stone=stone*rockWeight.y+colorX*rockWeight.x+colorZ*rockWeight.z;
          // Pale weathered mineral faces and warm brown rock retain the same
          // photographic grain, normal/roughness maps and dry matte response.
          float mineral=clamp((geology-.15)/.7,0.0,1.0);
          vec3 pale=vec3(.98,1.01,.96)*dot(stone,vec3(.2126,.7152,.0722))*1.8;
          stone=mix(stone*vec3(1.04,.94,.86),pale,mineral*.65);
          // At grazing angles a four-metre tile reads as a grid. Break it
          // up with larger strata projected obliquely across the slope.
          vec3 strata=vec3(p.x,rtPosition.y,p.y)*.03125;
          vec2 fold=vec2(strata.x+strata.z*.5,strata.y*1.8+(strata.x-strata.z)*.5);
          float seam=rtNoise(fold+vec2(geology,.77*rtNoise(strata.xz*2.)));
          float fissure=abs(seam-.5);
          float vein=smoothstep(.008,.064,fissure);
          float farRock=smoothstep(24.,177.,length(vViewPosition));
          float lod=clamp(log2(max(1.,length(vViewPosition)*.061)),1.,8.);
          vec2 warp=vec2(.72*geology+.34*seam,.45*fissure+.72*rtNoise(fold+11.));
          vec3 bed=vec3(0.);
          if(rockWeight.x>0.)bed+=rockWeight.x*textureLod(rtAlbedo,vec3(strata.zy+warp,2.),lod).rgb;
          if(rockWeight.y>0.)bed+=rockWeight.y*textureLod(rtAlbedo,vec3(strata.xz+warp,2.),lod).rgb;
          if(rockWeight.z>0.)bed+=rockWeight.z*textureLod(rtAlbedo,vec3(strata.xy+warp,2.),lod).rgb;
          float mineralBand=rtNoise(fold*vec2(1.,3.)+vec2(seam,.56*geology));
          vec3 strataTint=mix(vec3(1.32,1.18,1.08),vec3(1.19,1.34,1.52),mineralBand);
          stone=mix(stone,bed*strataTint,.62*farRock);
          stone*=mix(.72,1.09,vein)*(.72+.54*geology)*(.77+.5*mineralBand);
        }
        rtColor=mix(mix(grass,dirt,floorMask),stone,slopeMask)*(1.-rtWetness*.16);
        vec4 groundDetail=mix(grassD,dirtD,floorMask);
        rtDetail=mix(groundDetail,stoneD*rockWeight.y+stoneX*rockWeight.x+stoneZ*rockWeight.z,slopeMask);
        rtColor*=mix(.9,.82,vColor.g)*(.9+.16*rtNoise(p*.015625));
        // Subpixel crowns converge to coherent forest landcover, rather than
        // scattered dark flecks on otherwise bare distant slopes. Individual
        // atlas silhouettes remain visible above this matte ground response.
        float canopy=smoothstep(.24,.76,vColor.r)*smoothstep(95.,580.,length(vViewPosition));
        rtColor=mix(rtColor,grass*vec3(.37,.46,.41)*(.72+.46*rtNoise(p/32.0)),canopy*.84*(1.0-slopeMask)*(1.0-slopeMask));
        // River proximity darkens porous soil but doesn't create a water film.
        float dryRoughness=clamp(mix(.88+.1*rtDetail.b,rtDetail.b,slopeMask),.86,.98);
        float basin=1.-smoothstep(.013,.08,1.-abs(rtNormal.y));
        float pool=basin*floorMask*smoothstep(.64,.98,rtWetness)
          *smoothstep(.47,.66,patches*.76+(1.-rtDetail.a)*.24+moisture*.14);
        rtColor*=1.-.34*pool;
        rtDetail.rg=mix(rtDetail.rg,vec2(.5),.86*pool);
        rtDetail.b=mix(mix(dryRoughness,mix(.85-.12*floorMask,.51+.18*geology,slopeMask),rtWetness),.26,pool);
        if(rtTerrainDetail>2.5&&length(vViewPosition)<78.){
          // Blend fine scree from the gravel layer at the foot of exposed rock.
          float talus=smoothstep(.035,.18,slope)*(1.-smoothstep(.22,.43,slope))
            *smoothstep(.23,.76,patches*.56+floorMask*.44)*(1.-smoothstep(38.,78.,length(vViewPosition)));
          vec3 chips;vec4 chipDetail;
          rtSample(p*.5,3.0,chips,chipDetail);
          rtColor=mix(rtColor,chips*vec3(.53,.68,.8)*(1.-.27*rtWetness),talus*.72);
          groundDetail.rg=mix(groundDetail.rg,chipDetail.rg,talus);
          rtDetail.a=mix(rtDetail.a,chipDetail.a,talus);
        }
      `;
      else color += `rtSample(p*${kind === 'rock' ? '.25' : '.5'},${kind === 'asphalt' ? '0' : kind === 'gravel' ? '3' : '2'}.0,rtColor,rtDetail);`;
      if(kind==='gravel')color+=`
        // Reveal the actual lit ground, including its normals and wetness.
        // Keep both endpoints exact, even on banked or narrow shoulders.
        float t=clamp(vColor.r,0.,1.);
        float chips=(rtNoise(p*2.)-.5)*.68+(rtDetail.a-.7)*.55;
        float fringe=smoothstep(.19,.98,t+chips*t*(1.-t));
        diffuseColor.a*=1.-fringe*(1.-smoothstep(.0,.5,vColor.b));
        rtColor*=vec3(.53,.74,1.08)*(1.-rtWetness*.16);
        // A shallow, broken drainage groove follows the road verge rather
        // than cutting across the bank as the road changes direction.
        float rut=1.-smoothstep(.02,.13,abs(t-.62+.048*chips));
        float mud=rut*mix(.32,.9,rtWetness)*(1.-vColor.b);
        rtColor*=1.-mud*.48;
        if(rtTerrainDetail>2.5&&length(vViewPosition)<44.&&vColor.b<1.){
          // Broken fans of rounded grit accumulate outside the wheel rut.
          // Anchor them to world position and fade before they turn subpixel.
          vec2 grain=p*16.;
          vec2 cell=floor(grain);
          vec2 jitter=vec2(rtHash(cell),rtHash(cell+13.));
          vec2 stone=fract(grain)-.5-.49*(jitter-.5);
          float footprint=16.*max(length(rtGradientX.xz),length(rtGradientY.xz));
          float visibility=(1.-smoothstep(.18,1.,footprint))*(1.-vColor.b)
            *smoothstep(.14,.66,t)*(1.-.72*rut)*(1.-smoothstep(28.,44.,length(vViewPosition)));
          float radius=.08+.15*rtHash(cell+37.);
          vec2 g=stone*vec2(1.,1.+.5*jitter.x)/radius;
          float shape=dot(g,g);
          float fleck=visibility*(1.-smoothstep(.46,1.,shape))*smoothstep(.1,.67,jitter.y+.26*chips);
          float contact=visibility*(1.-smoothstep(.65,1.32,shape));
          rtColor*=1.-.36*contact;
          rtColor=mix(rtColor,vec3(.12,.105,.08)*(.6+1.3*jitter.x)*(1.-rtWetness*.29),fleck);
          rtDetail.rg=mix(rtDetail.rg,.5+g*.29,fleck);
        }
        rtDetail.b=mix(clamp(rtDetail.b,.86,.98),.66-.39*mud,rtWetness);
        if(vColor.b>0.){
          float slab=smoothstep(.08,.9,vColor.b);
          vec3 aggregate=rtColor/max(.08,dot(rtColor,vec3(.21,.72,.07)));
          rtColor=mix(rtColor,vec3(.22,.215,.205)*rtConcrete(rtPosition,rtNormal)*mix(vec3(1.),aggregate,.27),slab);
          rtDetail=mix(rtDetail,vec4(.5,.5,.96,1.),.72*slab);
        }
      `;
      if (kind === 'rock') color += `
        vec3 cx,cz; vec4 dx,dz;
        rtSample(vec2(rtPosition.z+rtOrigin.y,rtPosition.y)*.25,2.0,cx,dx);
        rtSample(vec2(rtPosition.x+rtOrigin.x,rtPosition.y)*.25,2.0,cz,dz);
        vec3 w=pow(abs(rtNormal),vec3(4.0));w/=max(.0001,w.x+w.y+w.z);
        rtColor=rtColor*w.y+cx*w.x+cz*w.z;
        float mineral=rtNoise(p/64.+vec2(53.,29.));
        rtColor=mix(rtColor,vec3(.98,1.01,.96)*dot(rtColor,vec3(.2126,.7152,.0722))*1.8,.27+.45*mineral)*(1.-rtWetness*.25);
        rtColor=mix(rtColor,rtColor*vec3(.65,.8,.5),smoothstep(.6,.95,rtNormal.y)*.25);
      `;
      if (kind === 'asphalt') color += `
        // Most maintained road is intact; a few irregular hairlines occur per
        // kilometre. Period divides the wrapped origin, so rebasing is stable.
        vec2 crackCell=mod(floor(p/128.0),128.0);
        float selected=step(.92,rtHash(crackCell+vec2(11.0,17.0)));
        float seam=(fract(p.y/128.0)-(.25+.5*rtHash(crackCell+1.0)))*128.0+(fract(p.x/128.)-.5)*15.+sin(fract(p.x/128.)*216.+rtHash(crackCell)*6.28)*.16;
        float crack=selected*(1.0-smoothstep(.012,.03+fwidth(seam),abs(seam)));
        float repair=smoothstep(.9,.97,rtNoise(p*.125+vec2(15.0,31.0)));
        float wear=rtNoise(p*.03125);
        float across=vColor.r*3.4;
        float drift=(rtNoise(p*.125)-.5)*.21;
        float wheel=abs(abs(across-1.7+drift)-.765);
        float polish=(1.-smoothstep(.035,.44,wheel))*(.45+.55*wear);
        float grit=rtNoise(p*2.);
        float runoff=smoothstep(2.33,3.33,across);
        float depression=.42*wear+.36*rtNoise(p*.5)+.14*polish+.08*grit+.12*runoff;
        float pooling=smoothstep(.53,.71,depression)*smoothstep(.58,.98,rtWetness);
        float film=rtWetness*(.53+.39*pooling);
        if(rtTerrainDetail>3.5 && rtWetness>.0){
          float hollow=.24*wear+.40*rtNoise(p*.5)+.22*polish+.14*grit+.07*runoff+.09*rtNoise(p*.125+39.);
          pooling=smoothstep(.32,.59,hollow)*smoothstep(.46,.96,rtWetness);
          film=rtWetness*(.69+.30*pooling);
        }
        if(rtTunnel.y<=rtTunnel.z)film*=1.-smoothstep(0.,20.,min(rtPosition.z-rtTunnel.y,rtTunnel.z-rtPosition.z));
        rtColor*=mix(.59,.52,repair)*(.88+.16*wear-.26*polish+.06*grit)*(1.0-crack*.22)*(1.-film*.38);
        rtDetail.b=.71+.23*rtDetail.b-.055*polish;
        if(rtTerrainDetail>2.5&&length(vViewPosition)<52.){
          // A second, finer aggregate layer wears smoother in wheel tracks.
          // Explicit gradients keep the scale stable across the distance fade.
          vec4 grain=textureGrad(rtSurface,vec3(p*2.,0.),rtGradientX.xz*2.,rtGradientY.xz*2.);
          float textureWeight=(1.-smoothstep(18.,52.,length(vViewPosition)))*(1.-.85*polish)*(1.-film);
          rtDetail.rg+=(grain.rg-.5)*textureWeight*.48;
          rtColor*=1.-.29*(1.-grain.a)*textureWeight;
        }
        // Water fills fine aggregate first. Keep drier islands around
        // rough patches and a broken reflection in the wheel tracks.
        rtDetail.rg=mix(rtDetail.rg,vec2(.5),film*pooling*.76);
        // Water depth follows the same drainage, shelter and wear as the
        // aggregate. Break up the clear film without polishing dry gravel.
        float water=0.,ring=0.;
        if(rtTerrainDetail>3.5 && film>.06){
          water=smoothstep(.1,.77,film);
          rtDetail.rg=mix(rtDetail.rg,vec2(.5),water*(.74+.24*pooling));
          rtColor*=1.-.19*water;
          float footprint=max(length(rtGradientX.xz),length(rtGradientY.xz));
          if(pooling>.05 && rtRain>.01 && footprint<.09){
            // Each expanding wave stays inside a half-metre cell. Move
            // the next impact while its envelope is zero at the seam.
            vec2 cell=floor(2.*p);
            float tick=rtTime*2.+rtHash(cell);
            float age=fract(tick);
            vec2 id=cell+floor(tick)*vec2(31.,43.);
            vec2 centre=.28+.44*vec2(rtHash(id+2.),rtHash(id+7.));
            vec2 radial=.5*(fract(2.*p)-centre);
            float radius=length(radial);
            float width=.006+.43*footprint;
            float d=(radius-.13*age)/width;
            float envelope=water*pooling*rtRain*smoothstep(0.,.09,age)
              *(1.-smoothstep(.34,1.,age))*(1.-smoothstep(.012,.09,footprint));
            ring=envelope*exp2(-d*d);
            rtDetail.rg+=radial/max(.002,radius)*.53*d*ring;
          }
        }
        float erosion=.12*(grit-.5)+.072*(rtDetail.a-.7);
        float edge=smoothstep(3.19,3.395,across+erosion*(1.-smoothstep(3.21,3.39,across)));
        if(edge>.001){
          vec3 gravel;vec4 gritD;
          rtSample(p*.5,3.0,gravel,gritD);
          rtColor=mix(rtColor,gravel*vec3(.53,.74,1.08)*(1.-rtWetness*.16),edge);
          gritD.b=mix(clamp(gritD.b,.86,.98),.66,rtWetness);
          rtDetail=mix(rtDetail,gritD,edge);
        }
        // Weathered metal lips around a recessed rubber expansion seal.
        float gap=vColor.g*${ROAD_STEP.toFixed(1)};
        float pixel=max(.004,.55*fwidth(rtPosition.z));
        float visibility=1.-smoothstep(.065,.27,pixel);
        float seal=1.-smoothstep(.029-pixel,.029+pixel,gap);
        float lip=1.-smoothstep(.073-pixel,.073+pixel,gap);
        rtColor=mix(rtColor,mix(vec3(.137,.136,.131)*(.65+.43*grit),vec3(.011),seal),lip*visibility);
        rtDetail.b=mix(rtDetail.b,.5+.42*seal,lip*visibility);
      `;
      color=color.replace(/rtSample\((.*?),([0-4]\.0),(\w+),(\w+)\)/g,(_match,uv:string,layer:string,c:string,d:string)=>{
        const plane=uv.includes('p.y,rtPosition.y')||uv.includes('rtPosition.z+')?'zy':uv.includes('p.x,rtPosition.y')||uv.includes('rtPosition.x+')?'xy':'xz';
        const scale=uv.includes('.25')?'.25':'.5';
        return `rtSample(${uv},${layer},${c},${d},rtGradientX.${plane}*${scale},rtGradientY.${plane}*${scale})`;
      });
      color=`vec3 rtGradientX=dFdx(rtPosition),rtGradientY=dFdy(rtPosition);\n`+color;
      color += `diffuseColor.rgb=rtColor;`;
      shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=clamp(rtDetail.b,.45,.98);');
      let mappedNormal=`normal=rtMappedNormal(normal,(rtDetail.rg*2.0-1.0)*rtNormalStrength,rtPosition.xz);`;
      if(kind==='terrain') mappedNormal=`
        vec3 groundNormal=rtMappedNormal(normal,(groundDetail.rg*2.0-1.0)*rtNormalStrength,rtPosition.xz);
        if(slopeMask>.001){
          vec3 rockNormal=rtMappedNormal(normal,(stoneD.rg*2.0-1.0)*rtNormalStrength,rtPosition.xz)*rockWeight.y
            +rtMappedNormal(normal,(stoneX.rg*2.0-1.0)*rtNormalStrength,rtPosition.zy)*rockWeight.x
            +rtMappedNormal(normal,(stoneZ.rg*2.0-1.0)*rtNormalStrength,rtPosition.xy)*rockWeight.z;
          groundNormal=mix(groundNormal,normalize(rockNormal),slopeMask);
        }
        normal=normalize(groundNormal);
      `;
      if(kind==='rock') mappedNormal=`
        normal=normalize(rtMappedNormal(normal,(rtDetail.rg*2.0-1.0)*rtNormalStrength,rtPosition.xz)*w.y
          +rtMappedNormal(normal,(dx.rg*2.0-1.0)*rtNormalStrength,rtPosition.zy)*w.x
          +rtMappedNormal(normal,(dz.rg*2.0-1.0)*rtNormalStrength,rtPosition.xy)*w.z);
      `;
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        float rtNormalStrength=${kind === 'asphalt' ? 'mix(.24+.055*rtTerrainDetail,.53+.16*rtTerrainDetail,edge)' : '.53+.16*rtTerrainDetail'};
        ${mappedNormal}
      `);
      if(kind==='asphalt') shader.fragmentShader=shader.fragmentShader.replace('roughnessFactor=clamp(rtDetail.b,.45,.98);',`
        roughnessFactor=mix(clamp(rtDetail.b,.86,.98),.19+.1*rtRain,film*(1.-edge));
        float cover=water*(1.-edge)*(1.-lip*visibility);
        float poolRoughness=.038+.022*grit+.017*rtRain;
        roughnessFactor=mix(roughnessFactor,mix(.19,poolRoughness,pooling),cover);
      `);
      if(kind==='asphalt') shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
        #ifdef USE_FOG
          // Reflect the overcast sky at grazing angles only. The existing
          // film mask excludes sheltered pavement, including tunnel interiors.
          float grazing=1.-saturate(dot(normal,normalize(vViewPosition)));
          float skyFilm=film*film*(.14+.4*pooling)*grazing*grazing*(1.-edge);
          vec3 skyLight=sRGBTransferEOTF(vec4(fogColor,1.)).rgb;
          outgoingLight=mix(outgoingLight,skyLight*.62,skyFilm*rtRain*(1.-.68*cover));
          // The raised rim catches the same incident light as the road.
          outgoingLight+=ring*cover*(.18*reflectedLight.directDiffuse+.028*skyLight);
        #endif
        #include <opaque_fragment>
        // Signed half-float alpha is private to the Ultra HDR target. Other
        // surfaces retain positive alpha. MSAA and transparent streaks erode
        // this mask at silhouettes instead of reflecting over the car.
        if(rtRoadReflections && cover>.015){
          gl_FragColor.a=-cover*(1.-smoothstep(.045,.42,roughnessFactor))*(1.-.34*ring);
        }
      `);
      if(kind==='rock') shader.fragmentShader=shader.fragmentShader.replace('roughnessFactor=clamp(rtDetail.b,.45,.98);','roughnessFactor=mix(clamp(rtDetail.b*w.y+dx.b*w.x+dz.b*w.z,.86,.98),.53+.13*mineral,rtWetness);');
      if(kind==='terrain') shader.fragmentShader=shader.fragmentShader.replace('roughnessFactor=clamp(rtDetail.b,.45,.98);','roughnessFactor=clamp(rtDetail.b,mix(.86,.26,rtWetness),.98);');
      if(kind==='terrain'||kind==='asphalt'||kind==='gravel'){
        // Porous aggregates trap light between grains. Suppress grazing
        // highlights most on dry vegetation, least on exposed wet stone.
        const response=kind==='terrain'?'mix(mix(.21+.28*slopeMask,.42+.47*slopeMask,rtWetness),.96,pool)':kind==='gravel'?'mix(.41,.68,rtWetness)':'mix(mix(.53,.93,film),mix(.41,.68,rtWetness),edge)';
        shader.fragmentShader=shader.fragmentShader.replace('#include <lights_physical_fragment>',`#include <lights_physical_fragment>
          float aggregate=${response};
          material.specularColor*=aggregate;
          material.specularColorBlended*=aggregate;
          material.specularF90*=aggregate;
        `);
      }
      shader.fragmentShader = shader.fragmentShader.replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse*=mix(.55,1.0,rtDetail.a);');
    }
    if (color) shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n' + color);
    if(['asphalt','terrain','paint','gravel','concrete','rock'].includes(kind)){
      // Project the chassis and contact patches into the actual receiving
      // surface. No transparent plane to intersect the shoulder or float off
      // the deck. Fade as suspension extends or the car becomes airborne.
      shader.uniforms.mmVehicleInverse=state.beams.uniforms.mmVehicleInverse;
      shader.fragmentShader='uniform mat4 mmVehicleInverse;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
        if (length(vViewPosition)<50.) {
          vec3 mmUnder=(mmVehicleInverse*vec4(rtPosition,1.)).xyz;
          vec2 mmCorner=abs(mmUnder.xz);
          vec2 mmOut=max(mmCorner-vec2(.65,1.72),vec2(0.));
          float mmSkirt=1.-smoothstep(.15,.91,length(mmOut));
          float mmTire=1.-smoothstep(.025,.315,length((mmCorner-vec2(.86,1.39))*vec2(1.15,.76)));
          float mmTouch=1.-smoothstep(.05,.46,abs(mmUnder.y));
          outgoingLight*=1.-mmTouch*min(.84,.56*mmSkirt+.47*mmTire);
        }
        #include <opaque_fragment>
      `);
    }
    if (kind === 'water') {
      shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
        roughnessFactor=.235+.14*rtRain+.12*shallows+.04*length(vColor.gb*2.-1.);
      `);
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec2 p=rtPosition.xz+rtOrigin;
        vec2 flow=vColor.gb*2.0-1.0;
        vec3 dx=dFdx(rtPosition),dy=dFdy(rtPosition);
        vec3 worldN=normalize(cross(dx,dy)); if(worldN.y<0.0) worldN=-worldN;
        // Two bounded, alternating flow phases prevent indefinitely stretching
        // the field where adjacent flow directions differ. Each phase resets
        // only while its weight is zero. Opposing currents slow through zero.
        float phase=fract(rtTime*.125);
        vec3 heights=mix(rtWaterHeights(p-flow*phase*2.0),rtWaterHeights(p-flow*fract(phase+.5)*2.0),abs(phase*2.0-1.0));
        float footprint=max(length(dFdx(p)),length(dFdy(p)));
        vec3 fade=vec3(1.0,1.0-smoothstep(.125,.3,footprint),1.0-smoothstep(.03,.08,footprint));
        vec3 r1=cross(dy,worldN),r2=cross(worldN,dx);
        float determinant=dot(dx,r1);
        // Fade gradients after differentiation: differentiating a footprint
        // that already uses derivatives invokes undefined second derivatives.
        vec3 gradient=sign(determinant)*(dot(dFdx(heights),fade)*r1+dot(dFdy(heights),fade)*r2)/max(abs(determinant),.00001);
        vec2 capillary=vec2(0.);
        if(rtTerrainDetail>1.5){
          // Crosswind ripples and impacts die below their projected footprint.
          float windCycle=dot(mod(p,2.),vec2(2.,1.5))+mod(rtTime,2.)*.5;
          // Reuse the two advected height bands to bend individual wave
          // fronts. Vary their strength in patches instead of superimposing
          // two coherent sine trains across the entire channel.
          vec2 swell=heights.xy/vec2(.06,.018)-.5;
          float gust=.5;
          if(rtTerrainDetail>2.5){
            gust=rtNoise(p*.25+mod(rtTime,2048.)*vec2(.125,-.25));
            windCycle+=1.3*swell.x+.43*swell.y+.6*gust;
          }
          capillary=vec2(.8,.6)*sin(fract(windCycle)*6.2831853)*(.007+.029*gust)*rtWind*(1.-smoothstep(.045,.15,footprint));
          if(rtTerrainDetail>3.5){
            // Cross-current wave trains fragment the reflected sky. Shoals
            // break into shorter, steeper facets than the deep channel.
            vec2 packet=mat2(.625,.625,-1.,.375)*p+vec2(.5,-.125)*mod(rtTime,2048.);
            float crest=2.*rtNoise(packet+vec2(1.75*swell.x-.8*gust,swell.y*.34)) - 1.;
            vec2 crosswind=vec2(.514,-.857)+vec2(.857,.514)*swell.x;
            capillary+=crosswind*crest*(1.+.5*crest)*(.054+.043*shallows)*(1.-.8*gust)*rtWind*(1.-smoothstep(.09,.28,footprint));
          }
          if(rtRain>.001&&footprint<.09){
            vec2 impact=rtImpact(p*2.);
            if(rtTerrainDetail>2.5)impact+=rtImpact(p*4.+1.7)*(1.-smoothstep(.015,.045,footprint));
            capillary+=impact*.47*rtRain*(1.-smoothstep(.03,.09,footprint));
          }
        }
        vec3 flowNormal=normalize(worldN-gradient*(1.+rtRain*.55)+vec3(capillary.x,0.,capillary.y));
        normal=normalize(mat3(viewMatrix)*flowNormal);
      `);
      shader.fragmentShader=shader.fragmentShader.replace('#include <aomap_fragment>',`#include <aomap_fragment>
        // Less visible sky under the bank. Keep the actual filtered sky and
        // directional highlights, without a second geometry pass.
        reflectedLight.indirectSpecular*=mix(.46,1.,smoothstep(.12,1.15,rtDepth));
      `);
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float fresnel=pow(1.0-max(0.0,dot(normal,normalize(vViewPosition))),4.0);
        totalEmissiveRadiance+=vec3(.0015,.003,.005)*fresnel;
      `);
    }
    if(['asphalt','gravel','rock','plain','paint','concrete','rail','reflector'].includes(kind))tunnelLighting(shader,kind==='concrete');
    // Height-aware valley haze, computed in the same space as the floating origin.
    shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', `
      #ifdef USE_FOG
        gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor,rtNightFog(vFogDepth,rtPosition.y-rtValley,rtTime));
      #endif
    `);
  };
  material.customProgramCacheKey = () => `midmile-${kind}-${textures ? 'pbr' : 'procedural'}-12`;
  return material;
}
/** Crown normals describe foliage volume, not the orientation of a leaf card.
 * Keep bark normals geometric, retain shadow attenuation, and share air/mist
 * with terrain without exporting another varying or adding a light/sampler. */
export function vegetationMaterial<T extends THREE.MeshStandardMaterial|THREE.MeshLambertMaterial>(material:T,state:WorldUniforms,kind:'canopy'|'atlas'|'grass'='canopy'){
  const leafNormals=kind==='canopy',grass=kind==='grass';
  const previous=material.onBeforeCompile,key=material.customProgramCacheKey();
  material.onBeforeCompile=(shader,renderer)=>{
    previous.call(material,shader,renderer);
    shader.fragmentShader=shader.fragmentShader.replace('#include <lights_fragment_begin>',FINITE_LIGHTS_FRAGMENT);
    cloudShade(shader,state);
    shader.uniforms.rtFoliageDetail=state.treeDetail;
    shader.fragmentShader='uniform float rtFoliageDetail;\n'+shader.fragmentShader;
    Object.assign(shader.uniforms,{rtTime:state.time,rtValley:state.valley});
    shader.fragmentShader='uniform float rtTime; uniform float rtValley;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('void main() {',`#ifdef USE_FOG\n${NIGHT_FOG_GLSL}\n#endif\nvoid main() {`);
    if(leafNormals){
      shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
        if(vMapUv.y>.2){
          vec3 rtLeaf=normalize(vNormal),rtView=normalize(vViewPosition);
          // The visible hemisphere must stay valid for the PBR BRDF, including
          // leaf backs. Bend grazing proxies smoothly rather than flipping them.
          normal=normalize(rtLeaf+rtView*max(0.0,.15-dot(rtLeaf,rtView)));
        }
      `);
    } else if(grass) {
      shader.uniforms.rtGoldenGrass=state.golden;
      shader.fragmentShader='uniform float rtGoldenGrass;\n'+shader.fragmentShader;
      // At low sun the transmitted light and warm tip pigment otherwise
      // compound the amber key. Match the olive slope on both grass LODs.
      shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
        if(rtGoldenGrass>.5)diffuseColor.rgb*=vec3(.51,.78,.68);
      `);
      // The second instance axis follows the actual terrain triangle, even
      // on a steep bank. Blend before interpolation for both blade LODs.
      shader.vertexShader=shader.vertexShader.replace('#include <defaultnormal_vertex>',`#include <defaultnormal_vertex>
        #ifdef USE_INSTANCING
          vec3 rtSlopeNormal=normalize(normalMatrix*instanceMatrix[1].xyz);
          transformedNormal=normalize(mix(rtSlopeNormal,normalize(transformedNormal),.35));
        #endif
      `);
      shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
        // The two faces of a blade share skylight. Keep grazing normals in
        // the visible hemisphere without inverting the slope on leaf backs.
        vec3 blade=normalize(vNormal),eye=normalize(vViewPosition);
        normal=normalize(blade+eye*max(0.,.045-dot(blade,eye)));
      `);
    }
    for(const chunk of ['lights_lambert_pars_fragment','lights_physical_pars_fragment'] as const){
      shader.fragmentShader=shader.fragmentShader.replace('#include <'+chunk+'>',THREE.ShaderChunk[chunk].replace(
        'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',
        `float rtWrap=${leafNormals?'step(.2,vMapUv.y)*.22':'.18'};
         float rtIncidence=dot(geometryNormal,directLight.direction);
         float rtDiffuse=saturate((rtIncidence+rtWrap)/(1.0+rtWrap));
         // Thin leaves transmit a fraction of backlight, still attenuated by shadows.
         ${leafNormals?`
         float rtThrough=rtWrap*max(0.,-rtIncidence);
         rtDiffuse+=rtThrough*.78;
         if(rtFoliageDetail>1.1){
           float backlit=saturate(dot(-directLight.direction,geometryViewDir));
           rtDiffuse+=rtThrough*pow(backlit,4.)*1.55;
         }`:`
         float transmitted=saturate(dot(-directLight.direction,geometryViewDir));
         rtDiffuse+=max(0.,-rtIncidence)*(.13+.32*transmitted*transmitted)${grass?'*(1.-.72*rtGoldenGrass)':''};
         `}
         ${grass?`
         float tip=smoothstep(.035,.15,material.diffuseColor.g);
         float rim=transmitted*transmitted*tip;
         rtDiffuse+=rim*.22*(1.-.76*rtGoldenGrass);
         vec3 tipTint=mix(vec3(1.24,1.08,.79),vec3(.86,1.,.83),rtGoldenGrass);
         vec3 pigment=material.diffuseColor*mix(vec3(1.),tipTint,tip*(.36+.64*rim));
         reflectedLight.directDiffuse+=rtDiffuse*directLight.color*BRDF_Lambert(pigment);
         `:`
         reflectedLight.directDiffuse+=rtDiffuse*directLight.color*BRDF_Lambert(material.diffuseColor);`}`));
    }
    // A modest diffuse sky response reveals foliage volume without emission,
    // changing exposure, removing direct shadows or altering geometric bark.
    shader.fragmentShader=shader.fragmentShader.replace('#include <aomap_fragment>',`#include <aomap_fragment>
      ${grass?`if(rtGoldenGrass>.5){
        // A grazing sun can produce a broad amber specular lobe even
        // on matte blades. Keep the glint, with the leaf's olive tint.
        reflectedLight.directSpecular*=vec3(.146,.234,.108);
        reflectedLight.indirectSpecular*=.58;
      }`:''}
      reflectedLight.indirectDiffuse*=${leafNormals?'mix(.78,1.13,smoothstep(.03,.93,vMapUv.y))':grass?'.64+.33*smoothstep(.0,.11,reflectedLight.directDiffuse.g)':'1.14'};
    `);
    shader.fragmentShader=shader.fragmentShader.replace('#include <fog_fragment>',`#ifdef USE_FOG
      float rtHeight=dot(-vViewPosition,viewMatrix[1].xyz)+cameraPosition.y-rtValley;
      gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor,rtNightFog(vFogDepth,rtHeight,rtTime));
    #endif`);
  };
  material.customProgramCacheKey=()=>key+'-vegetation-5-'+kind;return material;
}
export function plantWind<T extends THREE.MeshStandardMaterial | THREE.MeshLambertMaterial | THREE.MeshDepthMaterial>(material: T, state: WorldUniforms, grass=false) {
  const original = material.onBeforeCompile;
  const originalKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    original.call(material, shader, renderer);
    Object.assign(shader.uniforms, { rtTime: state.time, rtWind: state.wind,rtTunnel:state.tunnel,rtTunnelPhase:state.tunnelPhase,rtTunnelStations:state.tunnelStations });
    shader.uniforms.mmWindOrigin=state.origin;
    shader.vertexShader = `uniform vec2 mmWindOrigin; uniform float rtTime; uniform float rtWind;\n${shader.vertexShader}`;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec2 mmWindSite=instanceMatrix[3].xz+modelMatrix[3].xz+mmWindOrigin;
        // Integer spatial harmonics wrap with the floating-origin period.
        float phase=dot(mmWindSite,vec2(.01687379,.02300971));
        float gust=sin(rtTime*1.16-dot(mmWindSite,vec2(.08590292,.03528156)));
        float flutter=sin(rtTime*3.95+phase*6.+position.x*2.6);
        float h=max(0.,position.y);
        ${grass?`
        // Project the shared travelling wave onto the tuft axes. The random
        // instance yaw changes the plant shape without rotating the wind.
        vec2 flow=vec2(.58*sin(rtTime*.65+phase)+.93*gust+.12*flutter,
          .43*cos(rtTime*.4+phase)+.39*gust);
        vec2 localFlow=vec2(dot(instanceMatrix[0].xz,flow),dot(instanceMatrix[2].xz,flow));
        transformed.xz+=localFlow*(min(1.,h*h)*.013*rtWind/length(instanceMatrix[0].xyz));
        `:`
        transformed.xz+=vec2(sin(rtTime*.65+phase)+.54*gust+.12*flutter,
          cos(rtTime*.4+phase)+.29*gust)*h*h*.013*rtWind;
        `}
      #endif
    `);
  };
  material.customProgramCacheKey = () => `${originalKey}-midmile-wind-3-${Number(grass)}`;
  return material;
}
