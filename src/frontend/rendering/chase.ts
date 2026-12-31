import { BRIDGE_HALF_WIDTH, deckAt, roadSurface, tunnelAt } from '../world/road';
import { surfaceHeight, tunnelRoofHeight } from '../world/surface';
import { tunnelCeiling } from '../world/tunnels';

interface Point { x:number; y:number; z:number }

export const CAMERA_VIEWS=['Chase','Far Chase','Hood','Bumper'] as const;
export type CameraView=typeof CAMERA_VIEWS[number];
export function nextCameraView(view:CameraView){
  return CAMERA_VIEWS[(CAMERA_VIEWS.indexOf(view)+1)%CAMERA_VIEWS.length];
}

// The vehicle faces +Z and rotates in YXZ order. Both mounts sit outside
// the body envelope, with a level horizon even on a banked road.
export function exteriorMount(view:CameraView,car:Point & {heading:number;pitch?:number;roll?:number;seed?:number}){
  if(view!=='Hood'&&view!=='Bumper')return;
  const pitch=car.pitch??0,roll=car.roll??0;
  if(Math.cos(pitch)*Math.cos(roll)<.78)return;
  const hood=view==='Hood',height=hood?1.19:.46,forward=hood?.84:2.69;
  const up=Math.cos(roll)*height,lateral=-Math.sin(roll)*height;
  const along=forward*Math.cos(pitch)+up*Math.sin(pitch);
  const sin=Math.sin(car.heading),cos=Math.cos(car.heading);
  const eye={
    x:car.x+sin*along+cos*lateral,
    y:car.y+up*Math.cos(pitch)-forward*Math.sin(pitch),
    z:car.z+cos*along-sin*lateral
  };
  // Never retract a front mount into the car. Use the swept chase view
  // during a rollover or when a tunnel wall occupies the mounting point.
  if(car.seed!==undefined&&sweepChaseArm({x:car.x,y:car.y+1.05,z:car.z},eye,car.seed)<1)return;
  return eye;
}

// Protect the near plane, even at wide aspect ratios and maximum driving FOV.
const clearance=.28;

/** Return the unobstructed fraction of a camera arm in absolute world space. */
export function sweepChaseArm(pivot:Point,eye:Point,seed:number) {
  const dx=eye.x-pivot.x,dy=eye.y-pivot.y,dz=eye.z-pivot.z;
  const length=Math.hypot(dx,dy,dz);
  if(length<1e-6)return 1;
  const blocked=(t:number)=>{
    const x=pivot.x+dx*t,y=pivot.y+dy*t,z=pivot.z+dz*t;
    const road=roadSurface(z,seed),offset=x-road.x,side=Math.abs(offset);
    const top=road.y+road.bank*offset-.018*side;
    // The central lane volume is clear on every cross-section, including
    // the lowest arch at a portal. Keep an extra margin for the triangulated
    // bank. Normal chase poses need no terrain, deck or tunnel lookups here.
    if(side<3.2 && y>top+clearance+.08 && y<top+4.5)return false;
    if(side<=BRIDGE_HALF_WIDTH+clearance&&y<top+clearance&&deckAt(z,seed)){
      // Follow the slab underside and the two deeper longitudinal beams.
      const soffit=top-(side>=2.15-clearance&&side<=3.05+clearance?1.25:.85);
      if(y>=soffit-clearance)return true;
    }
    // Include the portal lip outside each open end. Probe the outer edge of
    // the camera against the faceted arch, especially where it turns vertical.
    const bore=tunnelAt(z,seed)??tunnelAt(z+clearance,seed)??tunnelAt(z-clearance,seed);
    if(bore&&side<7+clearance){
      const station=Math.max(bore.start,Math.min(z,bore.end));
      const archOffset=x-roadSurface(station,seed).x;
      const edge=x+(archOffset<0?-clearance:clearance);
      const outside=Math.abs(archOffset)+clearance>=5.4;
      if(outside||y+clearance>=tunnelCeiling(edge,station,seed)){
        if(y<=road.y+6.5||y<=tunnelRoofHeight(x,station,seed)+clearance)return true;
      }
    }
    return y<surfaceHeight(x,z,seed,pivot)+clearance;
  };
  // Short steps catch a thin bridge edge even when both endpoints are clear.
  // Cut back immediately. Existing position damping handles extension on exit.
  const count=Math.ceil(length/.22);
  for(let i=1;i<=count;i++){
    if(!blocked(i/count))continue;
    let lo=(i-1)/count,hi=i/count;
    for(let j=0;j<6;j++){
      const mid=(lo+hi)/2;
      if(blocked(mid))hi=mid;else lo=mid;
    }
    return lo;
  }
  return 1;
}

/** Signed lateral displacement of the bend from the road's current tangent. */
export function bendLookAhead(x:number,z:number,heading:number,speed:number,seed:number) {
  if(speed<6)return 0;
  const range=Math.min(52,10+speed*.55);
  const now=roadSurface(z,seed),ahead=roadSurface(z+range,seed);
  if(Math.abs(x-now.x)>5)return 0;
  const slope=(roadSurface(z+5,seed).x-roadSurface(z-5,seed).x)*.1;
  // A spin or skid should still point the view down the vehicle's axis.
  const alignment=Math.max(0,(Math.cos(heading-Math.atan(slope))-.85)/.15);
  return Math.max(-.85,Math.min(.85,(ahead.x-now.x-range*slope)*.48))*alignment*Math.min(1,(speed-6)/12);
}
