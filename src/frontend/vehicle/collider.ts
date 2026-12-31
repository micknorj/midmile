export interface BodyBox { centre: [number, number, number]; halfExtents: [number, number, number]; }
export interface Obstacle { x: number; y: number; z: number; halfX: number; halfZ: number; height: number; heading: number; material?: 'stone' | 'wood' | 'metal'; }
export const DEFAULT_BODY: BodyBox[] = [{ centre: [0, .55, 0], halfExtents: [.98, .5, 2.4] }];

// The worker supplies one immutable obstacle array per chunk. Recycled slots
// receive a new array, so old grids can be collected with their chunks.
const grids = new WeakMap<readonly Obstacle[], ObstacleGrid>();
export function obstacleGrid(batch:readonly Obstacle[]) {
  let grid=grids.get(batch);
  if(!grid){grid=new ObstacleGrid(batch);grids.set(batch,grid);}
  return grid;
}

class ObstacleGrid {
  private cells=new Map<number,number[]>();
  private bounds:Float64Array;
  private seen:Uint32Array;
  private stamp=0;
  private minX=Infinity; private minZ=Infinity;
  private maxX=-Infinity; private maxZ=-Infinity;
  private cellSize:number;
  private stride:number;

  constructor(batch:readonly Obstacle[]) {
    const bounds=this.bounds=new Float64Array(batch.length*4);
    this.seen=new Uint32Array(batch.length);
    for(let i=0;i<batch.length;i++){
      const o=batch[i],c=Math.abs(Math.cos(o.heading)),s=Math.abs(Math.sin(o.heading));
      const dx=c*o.halfX+s*o.halfZ,dz=s*o.halfX+c*o.halfZ;
      const at=i*4;
      this.minX=Math.min(this.minX,bounds[at]=o.x-dx);
      this.minZ=Math.min(this.minZ,bounds[at+1]=o.z-dz);
      this.maxX=Math.max(this.maxX,bounds[at+2]=o.x+dx);
      this.maxZ=Math.max(this.maxZ,bounds[at+3]=o.z+dz);
    }
    // Local keys preserve precision far along the route, even for negative Z.
    this.cellSize=Math.max(8,(this.maxX-this.minX)/1024,(this.maxZ-this.minZ)/1024);
    this.stride=this.column(this.maxX)+1;
    for(let i=0;i<batch.length;i++){
      const at=i*4,right=this.column(bounds[at+2]),end=this.row(bounds[at+3]);
      for(let z=this.row(bounds[at+1]);z<=end;z++)for(let x=this.column(bounds[at]);x<=right;x++){
        const key=z*this.stride+x,cell=this.cells.get(key);
        if(cell)cell.push(i);else this.cells.set(key,[i]);
      }
    }
  }
  private column(x:number){return Math.floor((x-this.minX)/this.cellSize);}
  private row(z:number){return Math.floor((z-this.minZ)/this.cellSize);}

  /** Indices stay in original solver order, including proxies spanning many cells. */
  query(minX:number,minZ:number,maxX:number,maxZ:number,out:number[]=[]){
    out.length=0;
    if(maxX<this.minX||minX>this.maxX||maxZ<this.minZ||minZ>this.maxZ)return out;
    if(++this.stamp>0xffffffff){this.seen.fill(0);this.stamp=1;}
    const left=this.column(Math.max(minX,this.minX)),right=this.column(Math.min(maxX,this.maxX));
    const start=this.row(Math.max(minZ,this.minZ)),end=this.row(Math.min(maxZ,this.maxZ));
    const b=this.bounds;
    for(let z=start;z<=end;z++)for(let x=left;x<=right;x++){
      const cell=this.cells.get(z*this.stride+x);
      if(!cell)continue;
      for(const index of cell){
        if(this.seen[index]===this.stamp)continue;
        this.seen[index]=this.stamp;
        const at=index*4;
        if(b[at]<=maxX&&b[at+2]>=minX&&b[at+1]<=maxZ&&b[at+3]>=minZ)out.push(index);
      }
    }
    if(out.length>1)out.sort((a,b)=>a-b);
    return out;
  }
}

/** 2D SAT between the vehicle's oriented compound boxes and solid world proxies. */
export function penetration(x: number, y: number, z: number, heading: number, boxes: BodyBox[], obstacle: Obstacle, pitch=0, roll=0) {
  const c = Math.cos(heading), s = Math.sin(heading), oc = Math.cos(obstacle.heading), os = Math.sin(obstacle.heading);
  for (const source of boxes) {
    const box = pitch || roll ? projected(source,pitch,roll) : source;
    if (y + box.centre[1] + box.halfExtents[1] < obstacle.y || y + box.centre[1] - box.halfExtents[1] > obstacle.y + obstacle.height) continue;
    const dx = x + c * box.centre[0] + s * box.centre[2] - obstacle.x;
    const dz = z - s * box.centre[0] + c * box.centre[2] - obstacle.z;
    let depth = Infinity, nx = 0, nz = 0, separated = false;
    for (const [ax, az] of [[c, -s], [s, c], [oc, -os], [os, oc]]) {
      const radius = box.halfExtents[0] * Math.abs(ax * c - az * s) + box.halfExtents[2] * Math.abs(ax * s + az * c)
        + obstacle.halfX * Math.abs(ax * oc - az * os) + obstacle.halfZ * Math.abs(ax * os + az * oc);
      const distance = dx * ax + dz * az, overlap = radius - Math.abs(distance);
      if (overlap <= 0) { separated = true; break; }
      if (overlap < depth) { depth = overlap; nx = ax * (distance < 0 ? -1 : 1); nz = az * (distance < 0 ? -1 : 1); }
    }
    if (!separated) {
      // Clip the real overlapping footprints. A nearest point to the root
      // misses front-corner wall contacts and creates the wrong yaw impulse.
      let polygon:[number,number][]=[];
      for(const [sx,sz] of [[-1,-1],[1,-1],[1,1],[-1,1]]){
        const vx=dx+c*sx*box.halfExtents[0]+s*sz*box.halfExtents[2];
        const vz=dz-s*sx*box.halfExtents[0]+c*sz*box.halfExtents[2];
        polygon.push([vx*oc-vz*os,vx*os+vz*oc]);
      }
      for(const [axis,sign,extent] of [[0,1,obstacle.halfX],[0,-1,obstacle.halfX],[1,1,obstacle.halfZ],[1,-1,obstacle.halfZ]]){
        const clipped:[number,number][]=[];
        for(let i=0;i<polygon.length;i++){
          const a=polygon[i],b=polygon[(i+1)%polygon.length],da=sign*a[axis]-extent,db=sign*b[axis]-extent;
          if(da<=0)clipped.push(a);
          if((da<=0)!==(db<=0)){const t=da/(da-db);clipped.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);}
        }
        polygon=clipped;
      }
      const lx=polygon.reduce((sum,p)=>sum+p[0],0)/Math.max(1,polygon.length);
      const lz=polygon.reduce((sum,p)=>sum+p[1],0)/Math.max(1,polygon.length);
      return { depth, nx, nz, x:obstacle.x+oc*lx+os*lz, z:obstacle.z-os*lx+oc*lz };
    }
  }
  return undefined;
}

/** Heading-aligned bounds of each rolled and pitched box, including roof contact. */
function projected(box:BodyBox,pitch:number,roll:number):BodyBox {
  const [x,y,z]=box.centre,[w,h,l]=box.halfExtents;
  const cr=Math.cos(roll),sr=Math.sin(roll),cp=Math.cos(pitch),sp=Math.sin(pitch);
  const up=sr*x+cr*y,extent=Math.abs(sr)*w+Math.abs(cr)*h;
  return {
    centre:[cr*x-sr*y,cp*up-sp*z,sp*up+cp*z],
    halfExtents:[Math.abs(cr)*w+Math.abs(sr)*h,Math.abs(cp)*extent+Math.abs(sp)*l,Math.abs(sp)*extent+Math.abs(cp)*l],
  };
}
