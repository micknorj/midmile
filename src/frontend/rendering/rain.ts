import * as THREE from 'three';
import {wheelX, wheelZ} from '../vehicle/dynamics';
import {roadAt, ROAD_STEP, tunnelAt} from '../world/road';
import {surfaceHeight} from '../world/surface';
import type {Detail} from './graphics';
import type {Conditions} from './climate';

const drops={Low:4096,Medium:12288,High:24576,Ultra:36864};
// Tile dimensions divide the world period. The fall distance at the
// clock wrap is also a multiple of every tile height.
const span=192;
type Motion={heading:number;speed:number;lateralSpeed:number;riseSpeed:number;horizontalTravel:number};
type Pose=Motion & {z:number};
export const RAIN_FALL = Object.freeze({x:0,y:-9,z:0});

/** Relative velocity only controls near-field contrast. It never translates
 * the rain or turns a streak away from the world vertical. */
export function rainRelativeMotion(pose:Motion,output=new THREE.Vector3()){
  const s=Math.sin(pose.heading),c=Math.cos(pose.heading);
  const forward=pose.speed*pose.horizontalTravel,side=pose.lateralSpeed*pose.horizontalTravel;
  return output.set(RAIN_FALL.x-(s*forward+c*side),RAIN_FALL.y-pose.riseSpeed,RAIN_FALL.z-(c*forward-s*side));
}

/** One depth-tested draw for rain and short impact jets.
 * The world grid follows neither the camera tilt nor the vehicle heading. */
export class Rain {
  private geometry = new THREE.BufferGeometry();
  private readonly body = new THREE.Vector3();
  private readonly patch = new THREE.Vector3();
  private stationStart = NaN;
  private material = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, depthTest:true,
    uniforms:{
      time:{value:0}, strength:{value:0}, offset:{value:new THREE.Vector2()},
      frame:{value:new THREE.Matrix4()}, fall:{value:new THREE.Vector3().copy(RAIN_FALL)},
      relativeMotion:{value:new THREE.Vector3()},
      light:{value:1}, lamps:{value:0}, tails:{value:0}, ultra:{value:false},
      reduced:{value:0}, spray:{value:0}, rearTravel:{value:new THREE.Vector2()},
      stationZ:{value:0}, stations:{value:Array.from({length:17},()=>new THREE.Vector4())}
    },
    vertexShader:`
      uniform float time,strength,light,lamps,tails,stationZ,reduced,spray;
      uniform bool ultra;
      uniform vec2 offset,rearTravel;
      uniform vec3 fall,relativeMotion;
      uniform mat4 frame;
      uniform vec4 stations[17];
      varying vec4 tint;
      varying float alongDrop;
      // Resolve the nearest periodic copy of a stationary world seed. The
      // eye selects an integer tile, never a translation within that tile.
      // Every horizontal period divides the wrapped floating origin.
      vec3 worldCopy(vec3 seed,vec3 period){
        vec3 origin=vec3(offset.x,0.,offset.y);
        vec3 base=mod(seed,period);
        vec3 cell=floor((cameraPosition+origin-base)/period+.5);
        return base+period*cell-origin;
      }
      float beamAt(vec3 local){
        // Projector centres and aim match the two optical axes. A soft
        // elliptical penumbra follows the housing through pitch and bank.
        vec3 q=vec3(abs(local.x)-.76,local.y-.63,local.z-2.46);
        if(q.z<=0.||q.z>=62.)return 0.;
        vec2 radial=(q.xy-vec2(.00585,-.01635)*q.z)/(vec2(.15,.11)+vec2(.38,.126)*q.z);
        float cone=1.-smoothstep(.18,1.,dot(radial,radial));
        return cone*smoothstep(0.,.44,q.z)*(1.-smoothstep(38.,62.,q.z))/(1.+.018*dot(q,q));
      }
      void main(){
        float endPoint=float(gl_VertexID%2);
        alongDrop=endPoint;
        int band=(gl_VertexID/2)%32;
        bool splash=band==0||band==16||(ultra&&(band==1||band==17));
        bool plume=band==31;
        vec3 car=frame[3].xyz;
        // Wheel spray is a separate ground effect. No falling particle
        // uses the moving frame for its coordinates.
        if(plume){
          float age=fract(3.*time+position.y);
          float side=position.x>96.?1.:-1.;
          float shift=${wheelX(2).toFixed(6)}+age*fract(position.z)*.44;
          float trail=${(-wheelZ(2)).toFixed(6)}+.19+age*(1.4+fract(position.x)*1.7)+endPoint*.12;
          float travel=side>0.?rearTravel.x:rearTravel.y;
          float contact=smoothstep(-.18,-.10,travel)*(1.-smoothstep(.15,.32,travel));
          vec4 jet=frame*vec4(side*shift,.04+age*(1.-age)*(.32+fract(position.z)*1.1),-trail,1.);
          jet.y+=clamp(travel,-.18,.15);
          tint=vec4(mix(vec3(.54,.59,.64),vec3(.81,.07,.09),tails),spray*contact*(1.-age)*(.01+.13*light+.07*tails));
          gl_Position=projectionMatrix*viewMatrix*jet;
          return;
        }
        // Keep more drops in the horizon band. The broad, shallow tiles
        // populate the middle distance without filling invisible sky.
        float radius=band<5?12.:band<13?24.:band<25?48.:96.;
        float top=min(24.,radius*.5);
        vec3 bounds=vec3(radius,top,radius);
        vec3 p=worldCopy(position+fall*time,2.*bounds);
        float fade=1.;
        bool hood=false;
        if(splash){
          // Fixed impact sites cycle quickly. Both vertices share a road sample.
          p.xz=worldCopy(position,vec3(24.)).xz;
          float age=fract(time*4.+position.y);
          fade=(1.-smoothstep(.24,1.,age))*(1.-smoothstep(8.,12.,length(p.xz-cameraPosition.xz)));
        }
        float grid=clamp((p.z-stationZ)/5.,0.,16.);
        int i=min(15,int(grid));
        vec4 road=mix(stations[i],stations[i+1],grid-float(i));
        float x=p.x-road.x;
        float deck=road.y+x*road.z-.018*abs(x);
        if(splash){
          float age=fract(time*4.+position.y);
          // The nose can intercept an impact site, but cannot carry it
          // forward. Only its vertical contact height changes.
          vec3 hit=vec3(p.x-car.x,.69,p.z-car.z)*mat3(frame);
          float z=hit.z-1.7;
          hood=ultra && frame[1].y>.8 && abs(hit.x)<.52 && z>=0. && z<.55;
          if(hood){
            float height=.767-z*(.28+.19*z)-.16*hit.x*hit.x;
            p.y=car.y+.69+(height-hit.y)/frame[1].y+.004+age*(1.-age)*(.082+.067*endPoint);
            fade*=1.-reduced;
          }else{
            p.y=deck+.014+age*(1.-age)*(.13+(ultra?.22:.16)*endPoint);
            fade*=1.-smoothstep(2.85,3.35,abs(x));
          }
        }else{
          float distanceToEye=length(p-cameraPosition);
          float shutter=.014+.011*fract(position.x);
          // Far lines represent groups of subpixel drops. Keep their
          // projected length legible without stretching the foreground.
          shutter*=1.+1.1*smoothstep(9.,58.,distanceToEye);
          fade*=1.-smoothstep(top*.71,top,abs(p.y-cameraPosition.y));
          float rush=smoothstep(24.,98.,length(relativeMotion.xz))*(1.-smoothstep(4.,20.,distanceToEye));
          fade*=1.-.43*rush;
          p+=fall*shutter*(1.-.55*reduced)*(endPoint-.5);
          fade*=mix(.74,1.,smoothstep(4.,17.,distanceToEye));
          fade*=1.-.56*smoothstep(24.,92.,distanceToEye);
        }
        float depth=length(p-cameraPosition);
        if(!hood)fade*=smoothstep(1.7+reduced*3.,4.+reduced*4.,depth)*(1.-smoothstep(radius*.68,radius,depth));
        fade*=1.-road.w*(1.-smoothstep(5.,6.,abs(x)))*(1.-smoothstep(5.,7.,p.y-deck));
        // Work in the same pitched and banked frame as the actual projectors.
        vec3 local=(p-car)*mat3(frame);
        float side=abs(abs(local.x)-.7);
        float beam=lamps*(hood?.17:beamAt(local));
        float rear=tails*(1.-smoothstep(.12,1.3,length(vec3(side,local.y-.48,local.z+2.48))));
        vec3 color=mix(vec3(.43,.55,.68),vec3(.79,.71,.57),smoothstep(.0,.55,beam));
        color=mix(color,vec3(.8,.064,.08),min(1.,rear*3.));
        float illumination=.22*light+.21*beam+.18*rear;
        float alpha=strength*fade*illumination*(.49+.51*fract(position.z));
        tint=vec4(color,min(.145,alpha)*(splash?.72:1.));
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec4 tint;
      varying float alongDrop;
      void main(){
        float taper=(.09+.91*smoothstep(.03,.8,alongDrop))*(1.-.62*smoothstep(.84,1.,alongDrop));
        gl_FragColor=vec4(tint.rgb,tint.a*taper);
      }`
  });
  private streaks = new THREE.LineSegments(this.geometry,this.material);
  constructor(scene:THREE.Scene) {
    const points=new Float32Array(drops.Ultra*6);
    let seed=231;
    for(let i=0;i<points.length;i+=6) for(let k=0;k<3;k++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      points[i+k]=points[i+k+3]=seed/4294967296*span;
    }
    this.geometry.setAttribute('position',new THREE.BufferAttribute(points,3));
    this.streaks.frustumCulled=false;
    this.streaks.visible=false;
    this.setDetail('Medium');
    scene.add(this.streaks);
  }
  setDetail(detail:Detail){
    this.geometry.setDrawRange(0,drops[detail]*2);
    this.material.uniforms.ultra.value=detail==='Ultra';
  }
  update(dt:number,x:number,z:number,outside:number,pose:Pose,conditions:Conditions,lights:boolean,seed:number,frame:THREE.Matrix4,tails:number){
    const {rain,storm,flash,reducedMotion,wetness,climate:{time}}=conditions;
    const amount=rain*outside;
    const spray=reducedMotion||frame.elements[5]<.72?0:outside*wetness*Math.min(1,Math.max(0,(pose.speed-5)/22));
    this.streaks.visible=amount>.01||spray>.01;
    if(!this.streaks.visible)return;
    const u=this.material.uniforms;
    u.time.value=(u.time.value+dt*(reducedMotion?.6:1))%(2*span);
    u.offset.value.set(x%span,z%span);
    u.strength.value=amount*(1+.4*storm)*(reducedMotion?.52:1);
    u.spray.value=spray*(time==='Night'?.32:1);
    if(spray>0){
      // Match the suspension's 18 cm droop limit, including bridge decks
      // and shoulders. Only the two rear contact patches need sampling.
      this.body.setFromMatrixPosition(frame);
      this.body.x+=x;this.body.z+=z;
      for(let wheel=2;wheel<4;wheel++){
        this.patch.set(wheelX(wheel),0,wheelZ(wheel)).applyMatrix4(frame);
        const floor=surfaceHeight(this.patch.x+x,this.patch.z+z,seed,this.body);
        u.rearTravel.value.setComponent(wheel-2,floor-this.patch.y);
      }
    }
    u.reduced.value=Number(reducedMotion);
    u.light.value=(time==='Night'?.014:time==='Day'?.52:.40)+flash*.6;
    u.lamps.value=Number(lights);
    u.tails.value=tails;
    u.frame.value.copy(frame);
    rainRelativeMotion(pose,u.relativeMotion.value);
    const start=(Math.floor(pose.z/ROAD_STEP)-8)*ROAD_STEP;
    if(this.stationStart!==start||this.originX!==x){
      for(let i=0;i<17;i++){
        const at=start+i*ROAD_STEP,p=roadAt(at,seed);
        u.stations.value[i].set(p.x-x,p.y,p.bank,Number(!!tunnelAt(at,seed)));
      }
      this.stationStart=start;
      this.originX=x;
    }
    u.stationZ.value=start-z;
  }
  private originX=NaN;
  dispose(){this.streaks.removeFromParent();this.geometry.dispose();this.material.dispose();}
}
