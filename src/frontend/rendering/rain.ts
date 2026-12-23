import * as THREE from 'three';
import {roadAt, ROAD_STEP, tunnelAt} from '../world/road';
import type {Detail} from './graphics';
import type {Conditions} from './climate';

const drops={Low:8192,Medium:14336,High:24576,Ultra:36864};
// Each tile divides the world period. Half-metre wind increments need
// twice that period in seconds for a seamless clock wrap.
const span=192;
type Pose={x:number;y:number;z:number;heading:number;speed:number};

/** One depth-tested draw for rain and short impact jets.
 * The world grid follows neither the camera tilt nor the vehicle heading. */
export class Rain {
  private geometry = new THREE.BufferGeometry();
  private stationStart = NaN;
  private material = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, depthTest:true,
    uniforms:{
      time:{value:0}, strength:{value:0}, offset:{value:new THREE.Vector2()},
      car:{value:new THREE.Vector3()}, velocity:{value:new THREE.Vector2()},
      light:{value:1}, lamps:{value:0}, forward:{value:new THREE.Vector2()},
      gust:{value:0}, reduced:{value:0}, spray:{value:0},
      stationZ:{value:0}, stations:{value:Array.from({length:17},()=>new THREE.Vector4())}
    },
    vertexShader:`
      uniform float time,strength,light,lamps,stationZ,gust,reduced,spray;
      uniform vec2 offset,forward,velocity;
      uniform vec3 car;
      uniform vec4 stations[17];
      varying vec4 tint;
      void main(){
        float endPoint=float(gl_VertexID%2);
        int band=(gl_VertexID/2)%32;
        bool splash=band==0||band==16;
        bool plume=band==31;
        // Small differences in fall speed and drift break up parallel sheets.
        vec3 fall=vec3(1.5+floor(fract(position.x)*4.)*.5,-6.-floor(fract(position.y)*5.),1.);
        vec3 p=position+fall*time;
        float phase=time*.52359878+position.x*.033;
        p.x+=gust*3.8*sin(phase);
        p.xz-=offset;
        // Keep more drops in the horizon band. The broad, shallow tiles
        // populate the middle distance without filling invisible sky.
        float radius=band<5?12.:band<13?24.:band<25?48.:96.;
        float top=min(24.,radius*.5);
        vec3 bounds=vec3(radius,top,radius);
        p=cameraPosition+mod(p-cameraPosition+bounds,2.*bounds)-bounds;
        if(plume){
          // Short, low fans behind the rear contact patches. Wet tires
          // continue to spray briefly as the road dries.
          float age=fract(3.*time+position.y);
          float side=position.x>96.?1.:-1.;
          float shift=.82+age*fract(position.z)*.44;
          float trail=1.58+age*(1.4+fract(position.x)*1.7)+endPoint*.12;
          p.xz=car.xz-forward*trail+vec2(forward.y,-forward.x)*side*shift;
          p.y=car.y+.04+age*(1.-age)*(.32+fract(position.z)*1.1);
          tint=vec4(.69,.73,.76,spray*(1.-age)*(.035+.14*light));
          gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
          return;
        }
        float fade=1.;
        if(splash){
          // Fixed impact sites cycle quickly. Both vertices share a road sample.
          p.xz=cameraPosition.xz+mod(position.xz-offset-cameraPosition.xz+12.,24.)-12.;
          float age=fract(time*4.+position.y);
          float t=age*.65;
          p.xz+=vec2(.08,sin(position.x)*.12)*t;
          fade=(1.-smoothstep(.4,1.,age))*(1.-smoothstep(7.,12.,length(p.xz-cameraPosition.xz)));
        }
        float grid=clamp((p.z-stationZ)/5.,0.,16.);
        int i=min(15,int(grid));
        vec4 road=mix(stations[i],stations[i+1],grid-float(i));
        float x=p.x-road.x;
        float deck=road.y+x*road.z-.018*abs(x);
        if(splash){
          float age=fract(time*4.+position.y);
          p.y=deck+.014+age*(1.-age)*(.15+.19*endPoint);
          fade*=1.-smoothstep(2.85,3.35,abs(x));
        }else{
          // Short shutter in fast motion. The car's velocity contributes
          // perspective streaks without changing where the drops land.
          vec3 relativeMotion=fall-vec3(velocity.x,0.,velocity.y);
          relativeMotion.x+=gust*1.99*cos(phase);
          float distanceToEye=length(p-cameraPosition);
          float speed=length(velocity);
          float shutter=(.014+.012*fract(position.x))/(1.+speed*.026);
          // Far lines represent groups of subpixel drops. Keep their
          // projected length legible without stretching the foreground.
          shutter*=1.+1.1*smoothstep(9.,58.,distanceToEye);
          fade*=1.-smoothstep(top*.71,top,abs(p.y-cameraPosition.y));
          // Close drops cross more of the image as speed rises. Limit only
          // those trails, so distant rainfall remains visible at speed.
          float rush=smoothstep(24.,110.,speed)*(1.-smoothstep(4.,20.,distanceToEye));
          shutter*=(1.-.36*rush)*(1.-.55*reduced);
          fade*=1.-.31*rush;
          p+=relativeMotion*shutter*(endPoint-.5);
          fade*=mix(.19,1.,endPoint)*mix(.74,1.13,smoothstep(4.,17.,distanceToEye));
          fade*=1.-.56*smoothstep(24.,92.,distanceToEye);
        }
        float depth=length(p-cameraPosition);
        fade*=smoothstep(1.7+reduced*3.,4.+reduced*4.,depth)*(1.-smoothstep(radius*.68,radius,depth));
        fade*=1.-road.w*(1.-smoothstep(5.,6.,abs(x)))*(1.-smoothstep(5.,7.,p.y-deck));
        vec3 delta=p-car;
        float along=dot(delta.xz,forward);
        float lateral=abs(dot(delta.xz,vec2(-forward.y,forward.x)));
        float beam=lamps*smoothstep(2.,4.,along)*(1.-smoothstep(.1,2.,delta.y))
           *(1.-smoothstep(1.,2.+max(0.,along)*.48,lateral));
        tint=vec4(mix(vec3(.65,.75,.83),vec3(.94,.93,.86),beam),
          strength*.74*fade*(light+.16*beam)*(.48+.52*fract(position.z)));
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec4 tint;
      void main(){gl_FragColor=tint;}`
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
  setDetail(detail:Detail){this.geometry.setDrawRange(0,drops[detail]*2);}
  update(dt:number,x:number,z:number,outside:number,pose:Pose,conditions:Conditions,lights:boolean,seed:number){
    const {rain,storm,flash,reducedMotion,wetness,climate:{time}}=conditions;
    const amount=rain*outside;
    const spray=reducedMotion?0:outside*wetness*Math.min(1,Math.max(0,(pose.speed-5)/22));
    this.streaks.visible=amount>.01||spray>.01;
    if(!this.streaks.visible)return;
    const u=this.material.uniforms;
    u.time.value=(u.time.value+dt)%(2*span);
    u.offset.value.set(x%span,z%span);
    u.strength.value=amount*(1+.4*storm)*(reducedMotion?.52:1);
    u.gust.value=storm;
    u.spray.value=spray*(time==='Night'?.32:1);
    u.reduced.value=Number(reducedMotion);
    u.light.value=(time==='Night'?.17:time==='Day'?.52:.40)+flash*.15;
    u.lamps.value=Number(lights);
    u.car.value.set(pose.x-x,pose.y,pose.z-z);
    u.forward.value.set(Math.sin(pose.heading),Math.cos(pose.heading));
    u.velocity.value.copy(u.forward.value).multiplyScalar(pose.speed);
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
