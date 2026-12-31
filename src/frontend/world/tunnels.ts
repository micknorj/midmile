import {CHUNK_LENGTH,ROAD_STEP,roadAt,roadSurface,tunnelAt} from './road';
import {terrainMeshHeight} from './terrain-grid';
import {crossSectionHeight} from './surface';
import type {Obstacle} from '../vehicle/collider';
export const TUNNEL_LAMP={spacing:35,height:6.15,length:.9} as const;
const ARCH=[[-5.4,0],...Array.from({length:17},(_,i)=>{const a=-Math.PI/2+i*Math.PI/16;return [5.4*Math.sin(a),3+3.3*Math.cos(a)];}),[5.4,0]];
const quad=(out:number[],a:number[],b:number[],c:number[],d:number[])=>out.push(...a,...c,...b,...b,...c,...d);
/** Hollow volume with original mountain roof and open, excavated portals.
 * No caps across the carriageway; the same segment endpoints anchor colliders. */
export function generateTunnel(id:number,seed:number){
 const start=id*CHUNK_LENGTH,lining:number[]=[],normals:number[]=[],excavation:number[]=[],lamps:number[]=[],obstacles:Obstacle[]=[];
 for(let z=start;z<start+CHUNK_LENGTH;z+=10){
  const tunnel=tunnelAt(z+5,seed);if(!tunnel)continue;
  const a=roadAt(z,seed),b=roadAt(z+10,seed);
  const point=(p:typeof a,x:number,h:number)=>[p.x+x,p.y+x*p.bank+h,p.z-start];
  // Hide the footing below the sampled shoulder, including along the banked
  // midpoint of each 10 m roof segment. Keep the portal rim sharp.
  const wall=(p:typeof a,x:number,h:number)=>h===0
    ?[p.x+x,crossSectionHeight(p,x,seed)-.04,p.z-start]:point(p,x,h);
  // Inward normal of the elliptical lining in the banked road frame.
  const normal=(p:typeof a,x:number,h:number)=>{
    const ny=-Math.max(0,h-3)/(3.3*3.3),nx=-x/(5.4*5.4)-p.bank*ny;
    const nz=-nx*p.dx-ny*p.grade,length=Math.hypot(nx,ny,nz);
    return [nx/length,ny/length,nz/length];
  };
  const middle=roadAt(z+ROAD_STEP,seed);
  for(const [p,q] of [[a,middle],[middle,b]])for(let i=0;i<ARCH.length-1;i++){
    const [x,h]=ARCH[i],[nx,nh]=ARCH[i+1];
    quad(lining,wall(p,nx,nh),wall(p,x,h),wall(q,nx,nh),wall(q,x,h));
    quad(normals,normal(p,nx,nh),normal(p,x,h),normal(q,nx,nh),normal(q,x,h));
  }
  // Natural exterior terrain connects at the fixed +/-7m terrain columns.
  const top=(p:typeof a,x:number)=>{
    // Match the exact exterior roof plane at the portal too. Sampling a new
    // height at each arch vertex left triangular gaps against that plane.
    const left=terrainMeshHeight(p.x-7,p.z,seed),right=terrainMeshHeight(p.x+7,p.z,seed);
    return [p.x+x,left+(right-left)*(x+7)/14,p.z-start];
  };
  quad(excavation,top(a,-7),top(a,7),top(b,-7),top(b,7));
  for(const side of [-1,1])quad(excavation,point(a,side*5.4,3),top(a,side*7),point(b,side*5.4,3),top(b,side*7));
  for(const side of [-1,1]){const x=(a.x+b.x)/2+side*5.45,y=Math.min(a.y,b.y);obstacles.push({x,y,z:z+5,halfX:.2,halfZ:Math.hypot(b.x-a.x,10)/2+.01,height:6.5,heading:Math.atan2(b.x-a.x,10),material:'stone'});}
  if(z===tunnel.start||z+10===tunnel.end){const p=z===tunnel.start?a:b;
   // Ring/fan around the arch rather than a solid rectangle over its entrance.
   for(let i=0;i<ARCH.length-1;i++){const [x,h]=ARCH[i],[nx,nh]=ARCH[i+1];
    const outer=(x:number,h:number)=>Math.abs(x)>=5.399&&h===0?point(p,Math.sign(x)*7,0):top(p,x===-5.4?-7:x===5.4?7:x);
    quad(excavation,point(p,x,h),point(p,nx,nh),outer(x,h),outer(nx,nh));
   }
   for(let i=0;i<ARCH.length-1;i++){const [x,h]=ARCH[i],[nx,nh]=ARCH[i+1];
    const inner=(x:number,h:number)=>{const v=wall(p,x,h);v[2]+=z===tunnel.start?-.12:.12;return v;};
    const outer=(x:number,h:number)=>{const v=point(p,x*1.06,h===0?0:h+.32);v[2]+=z===tunnel.start?-.14:.14;return v;};
    quad(lining,inner(x,h),inner(nx,nh),outer(x,h),outer(nx,nh));
    const cap=[0,0,-1];
    quad(normals,cap,cap,cap,cap);
   }
  }
  // A shallow diffuser stays visible from both portals, even at grazing angles.
  const {spacing,height,length}=TUNNEL_LAMP;
  for(let at=Math.ceil(z/spacing)*spacing;at<z+10;at+=spacing){
    const p=roadAt(at,seed),q=roadAt(at+length,seed);
    quad(lamps,point(p,-.4,height),point(p,.4,height),point(q,-.4,height),point(q,.4,height));
    for(const end of [p,q])quad(lamps,point(end,-.4,height),point(end,.4,height),
      point(end,-.4,height+.07),point(end,.4,height+.07));
  }
 }
 return {lining:new Float32Array(lining),normals:new Float32Array(normals),excavation:new Float32Array(excavation),lamps:new Float32Array(lamps),obstacles};
}

export function tunnelCeiling(x:number,z:number,seed:number){
 if(!tunnelAt(z,seed))return Infinity;const p=roadSurface(z,seed),offset=x-p.x;
 if(Math.abs(offset)>5.4)return Infinity;
 for(let i=1;i<ARCH.length-2;i++){const a=ARCH[i],b=ARCH[i+1];if(offset>=a[0]&&offset<=b[0]&&b[0]>a[0])return p.y+offset*p.bank+a[1]+(b[1]-a[1])*(offset-a[0])/(b[0]-a[0]);}
 return Infinity;
}
