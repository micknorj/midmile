import * as THREE from 'three';
import {detailIndex,type Detail} from './graphics';
import {CLOUD_BANK} from './cloud-bank';
import type { WorldUniforms } from './world-materials';
import type { Conditions } from './climate';

// Refresh only on changes of air mass. Hysteresis keeps a slow Auto front
// near a boundary from repeatedly baking the same two panoramas.
export type EnvironmentWeather='Clear'|'Mist'|'Rain'|'Thunderstorm';
export function environmentWeather({rain,mist,storm}:Conditions,previous?:EnvironmentWeather):EnvironmentWeather{
  if(storm>(previous==='Thunderstorm'?.33:.54))return 'Thunderstorm';
  if(rain>(previous==='Rain'?.23:.39))return 'Rain';
  return mist>(previous==='Mist'?.30:.46)?'Mist':'Clear';
}

/** One background draw: short cloud column, moon and sparse stars. */
export class Atmosphere {
  private geometry = new THREE.SphereGeometry(1, 32, 16);
  private material: THREE.ShaderMaterial;
  private mesh: THREE.Mesh;
  constructor(scene: THREE.Scene, state: WorldUniforms) {
    this.material = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { rtTime: state.time, detail: { value: 1 }, sun:state.sun, daylight:state.daylight, golden:state.golden, haze:state.haze, wind:state.wind }, vertexShader: `
      varying vec3 direction;
      void main(){ direction=position; vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.0); gl_Position=p.xyww; }
    `, fragmentShader: `
      varying vec3 direction; uniform float rtTime; uniform float detail, daylight, golden, haze, wind; uniform vec3 sun, discharge;
      ${CLOUD_BANK}
      float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.0),f.x),f.y); }
      float fbm(vec2 p){ float v=noise(p)*.53+noise(p*2.03)*.27+noise(p*4.1)*.13;return v+(detail>.5?noise(p*8.3):.5)*.07; }
      void main(){
        vec3 d=normalize(direction); float altitude=max(0.0,d.y);
        vec3 sky=mix(vec3(.012,.018,.031),vec3(.0015,.003,.008),pow(altitude,.45));
        vec3 moonDirection=sun; float alignment=clamp(dot(d,moonDirection),-1.,1.);
        float halo=0.;
        if(daylight<.5){
        halo=pow(max(0.0,alignment),86.0)*.076+pow(max(0.,alignment),780.)*.15;
        // Integrate the limb over the projected pixel, even at low resolution.
        vec3 moonRight=normalize(cross(moonDirection,vec3(0,1,0))), moonUp=cross(moonRight,moonDirection);
        vec2 disk=vec2(dot(d,moonRight),dot(d,moonUp))/.016;
        float radiusMoon=length(disk),pixel=max(.002,fwidth(radiusMoon)*.62);
        // Veil the disc with the same rain front that attenuates moonlight.
        // The cloud layer below composites over the halo as well as the limb.
        float moonlight=(1.-daylight)*(1.-smoothstep(.23,.71,haze));
        halo*=moonlight;
        sky+=vec3(.5,.6,.78)*halo;
        if(moonlight>0. && alignment>0. && radiusMoon<1.+pixel){
          vec3 moonNormal=vec3(disk,sqrt(max(0.,1.-dot(disk,disk))));
          float cosine=dot(moonNormal,normalize(vec3(.51,.13,.85)));
          float phase=sqrt(max(0.,cosine));
          // Broad dark lava plains and brighter highlands. Filter out
          // fine relief when the moon spans only a handful of pixels.
          float basins=fbm(disk*2.3+17.)+.11*disk.y;
          float albedo=mix(1.,.47,smoothstep(.44,.65,basins));
          albedo+=.19*(noise(disk*13.)-.5)*(1.-smoothstep(.03,.105,pixel));
          vec3 surface=vec3(1.78,1.85,1.95)*phase*albedo;
          sky+=surface*moonlight*smoothstep(0.,pixel,cosine)*(1.-smoothstep(1.-pixel,1.+pixel,radiusMoon));
        }
        vec2 stars=d.xz/(altitude+.15)*105.0,cell=floor(stars);
        float pick=hash(cell),magnitude=hash(cell+vec2(91.0,37.0));
        vec2 centre=.2+.6*vec2(hash(cell+3.0),hash(cell+17.0));
        float footprint=max(length(dFdx(stars)),length(dFdy(stars)));
        float radius=.035+.025*magnitude,dist=length(fract(stars)-centre);
        float star=step(.993,pick)*(1.0-smoothstep(radius,radius+max(.02,footprint*.65),dist));
        float starEnergy=min(1.0,radius*radius/max(.001,footprint*footprint));
        sky+=mix(vec3(2.4,2.8,3.4),vec3(4.0,3.8,3.3),magnitude)*star*starEnergy
          *(.18+.82*magnitude*magnitude)*smoothstep(.08,.45,altitude)*(1.0-pow(max(0.0,alignment),45.0)*.9);
        }
        float storm=clamp((wind-1.)/.6,0.,1.);
        vec2 drift=vec2(rtTime*.002,rtTime*.001);
        vec2 viewPlane=d.xz/(altitude+.19)*2.1;
        vec2 plane=viewPlane-drift;
        vec2 warp=vec2(0.);
        vec2 base=plane;
        float fine,mass,shelter;
        if(detail<.5){
          // Two broad scales, one fine octave and a sun-facing sample.
          // No domain warp or multi-layer integration on Low.
          float body=noise(plane);
          fine=noise(plane*4.1);
          mass=.54*body+.29*noise(plane*2.03)+.17*fine;
          shelter=.65*noise(plane+sun.xz*.23)+.35*body;
        }else{
          warp=vec2(fbm(plane*.8+17.),fbm(plane*.8-9.))-.5;
          base=plane+warp*1.08;
          fine=fbm(plane*3.5+warp*2.);
          mass=fbm(base)*.71+fine*.24+noise(plane*31.+warp*4.)*.05;
          shelter=fbm(base+sun.xz*.23);
        }
        float threshold=.555-.085*haze-.14*storm;
        float billow=0.,veil=0.;
        if(detail>1.5){
          // Erode the edge of the lower deck with progressively smaller
          // lobes. The high, sheared veil moves on a separate wind layer.
          vec2 field=plane*12.+warp*2.6;
          billow=fbm(field+fine*2.)-.5;
          mass+=billow*.24;
          vec2 cirrus=mat2(1.7,-.53,.35,6.8)*(viewPlane-drift*1.65);
          veil=smoothstep(.48,.81,fbm(cirrus+warp*2.3))*.18
               *smoothstep(.05,.36,altitude)*(1.-storm);
        }
        if(detail>2.5){
          float bank=rtCloudDensity(cameraPosition,d,rtTime);
          threshold+=(.5-bank)*.26*(1.-storm)*smoothstep(.055,.14,altitude);
        }
        float cloudDepth=smoothstep(threshold-.035,threshold+.09,mass);
        // Three optical samples on High. Perspective separates the upper
        // surfaces from the base, with solar extinction towards the core.
        if(detail>1.5){
          float top=fbm(base+viewPlane*.026+warp*.18)+.09*billow;
          float middle=fbm(base+viewPlane*.012-warp*.1)+.16*billow;
          float column=cloudDepth+.75*smoothstep(threshold,threshold+.12,middle)
                                  +.48*smoothstep(threshold+.02,threshold+.12,top);
          cloudDepth=1.-exp(-1.8*column);
          shelter=mix(shelter,fbm(base+sun.xz*.48+warp*.25),.31);
          if(detail>2.5){
            // Sample the sun-facing side of the column for self-shading.
            float upstream=fbm(base+sun.xz*.11+viewPlane*.019);
            float optical=smoothstep(threshold-.03,threshold+.13,upstream);
            shelter=mix(shelter,.32+.43*optical,.45);
            cloudDepth=1.-exp(-column*(1.45+optical));
          }
          mass=mix(mass,top,.23);
        }
        float clouds=cloudDepth*smoothstep(.006,.12,altitude);
        float rim=smoothstep(.0,.28,mass-shelter)*(1.-storm);
        vec3 cloudColor=mix(vec3(.003,.005,.009),vec3(.024,.033,.045),fine*.5+rim*2.0+halo);
        // Forward scattering is strongest near the low sun. Preserve detail at the horizon.
        float mu=max(alignment,0.0);
        float air=exp(-altitude*mix(7.,9.,golden));
        vec3 horizon=mix(vec3(.026,.046,.089),mix(vec3(.75,.91,1.15),vec3(1.22,.65,.39),golden),daylight);
        float depth=smoothstep(.42,.71,.52*mass+.48*shelter-.12*billow);
        if(daylight>.5){
        vec3 zenith=mix(vec3(.042,.20,.57),vec3(.046,.095,.23),golden);
        vec3 solar=mix(vec3(1.,.95,.81),vec3(1.,.52,.16),golden);
        // Single-scatter phase functions. Rayleigh scatters both ways,
        // aerosols favour the sunward lobe (Henyey-Greenstein, g=.79).
        const float g=.79;
        float rayleigh=.75*(1.+alignment*alignment);
        float mie=(1.-g*g)*pow(1.+g*g-2.*g*alignment,-1.5);
        sky=mix(zenith*(.43+.57*rayleigh),horizon,air*.88);
        sky=mix(sky,mix(horizon,solar,.54),veil);
        sky+=solar*(.023*mie+3.8*pow(mu,1300.)+12.*smoothstep(.99989,.99995,mu));
        vec3 shade=mix(vec3(.26,.34,.49),vec3(.11,.11,.17),golden);
        vec3 lit=mix(vec3(1.52,1.57,1.63),vec3(.64,.32,.21),golden);
        float lining=cloudDepth*(1.-cloudDepth)*4.*(1.-storm);
        cloudColor=mix(lit,shade,depth)*(1.-.17*depth*cloudDepth+.28*billow);
        cloudColor+=solar*(rim*(.87+.68*golden)+1.25*pow(mu,16.)*(1.-depth)+lining*(.13+.033*mie));
        }else{
          sky+=horizon*(air*.52+veil*.32);
          cloudColor+=vec3(.085,.105,.14)*rim*pow(mu,5.);
        }
        vec3 rainSky=mix(vec3(.008,.012,.019),vec3(.22,.27,.34)*(1.-.53*golden),daylight);
        cloudColor=mix(cloudColor,rainSky*(1.27-.68*depth),storm*.91);
        horizon=mix(horizon,rainSky*1.3,storm);
        clouds=mix(clouds,1.,max(haze*.63,storm*.96));
        sky=mix(sky,cloudColor*(1.-.55*haze),clouds);
        sky=mix(sky,horizon*.66,clamp(haze*(.35+air*.6),0.,1.));
        sky=mix(sky,horizon*.68,1.0-smoothstep(-.05,.08,d.y));
        // The reflection bake uses still air. Only the live sky carries
        // the advancing cloud bank and its single, short discharge.
        if(storm>0. && discharge.x>0.){
          sky*=1.-discharge.x*(.29+.33*depth);
          if(discharge.y>.001 && d.z>0.){
            vec2 q=d.xy/max(.08,d.z);
            q.x-=discharge.z;
            float halo=exp(-dot(q-vec2(0.,.31),q-vec2(0.,.31))*6.);
            float bolt=q.x+.065*(noise(vec2(q.y*18.,discharge.z*43.))-.5)
                         +.023*(noise(vec2(q.y*73.,37.))-.5)+.008*(noise(q*180.)-.5);
            float channel=exp(-abs(bolt)*480.)*smoothstep(.02,.1,q.y)*(1.-smoothstep(.33,.58,q.y));
            sky+=vec3(.68,.78,1.)*discharge.y*(halo*(.45-.32*depth)+channel*2.4);
          }
        }
        gl_FragColor=vec4(sky,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    ` });
    this.material.uniforms.discharge=state.storm;
    this.material.uniforms.rtCloudOrigin=state.origin;
    this.mesh = new THREE.Mesh(this.geometry, this.material); this.mesh.frustumCulled = false; this.mesh.renderOrder = 1000; scene.add(this.mesh);
  }
  setDetail(detail: Detail) { this.material.uniforms.detail.value = detailIndex(detail); }
  environment(renderer:THREE.WebGLRenderer,weather:EnvironmentWeather) {
    const parent=this.mesh.parent,scene=new THREE.Scene(),generator=new THREE.PMREMGenerator(renderer);
    // Use a canonical still frame for each sky. Never capture a transient
    // lightning flash or the moving world in the specular environment.
    const {haze,wind,rtTime,detail,discharge}=this.material.uniforms;
    const live=[haze.value,wind.value,rtTime.value,detail.value,discharge.value];
    scene.add(this.mesh);
    try{
      haze.value=weather==='Clear'?0:weather==='Mist'?.74:.78;
      wind.value=weather==='Thunderstorm'?1.6:weather==='Rain'?1.47:1;
      discharge.value=new THREE.Vector3(Number(weather==='Thunderstorm'),0,0);
      rtTime.value=0;detail.value=1;
      return generator.fromScene(scene,.015,.1,10,{size:128});
    }finally{
      [haze.value,wind.value,rtTime.value,detail.value,discharge.value]=live;
      if(parent)parent.add(this.mesh);
      generator.dispose();
    }
  }
  dispose() { this.mesh.removeFromParent(); this.geometry.dispose(); this.material.dispose(); }
}
