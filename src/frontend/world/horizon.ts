import {writeTerrainColors} from './generate';
import {CHUNK_LENGTH} from './road';
import {CHUNK_RADIUS} from './window';
import {terrainRow,writeTerrainPositions} from './terrain-grid';

export interface HorizonData {
  center:number;
  positions:Float32Array;
  normals:Float32Array;
  colors:Float32Array;
  indices:Uint16Array[];
}

// Every chunk boundary is a common row at all detail levels. The overlap
// covers a reversal of the predictive window before the next packet arrives.
const STEP=CHUNK_LENGTH/4;
const reach=5600, overlap=1400;
const bands=[
  [-reach, -CHUNK_RADIUS*CHUNK_LENGTH+overlap],
  [(CHUNK_RADIUS+1)*CHUNK_LENGTH-overlap,reach],
];
/**
 * Each six-index quad starts with its near and far rows in increasing Z.
 * Skip only quads completely under a loaded chunk. The overlap has exact
 * chunk-edge rows on every tier. Keep a straddling quad during a large jump.
 */
export function visibleHorizonIndices(
  positions:ArrayLike<number>,indices:Uint16Array,target:Uint16Array,start:number,end:number,
) {
  const boundary=(row:0|1,limit:number)=>{
    let lo=0,hi=indices.length/6;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      const z=positions[indices[mid*6+row]*3+2];
      if(row===0?z<limit:z<=limit)lo=mid+1;
      else hi=mid;
    }
    return lo*6;
  };
  const left=boundary(0,start),right=boundary(1,end);
  if(right<=left){target.set(indices);return indices.length;}
  target.set(indices.subarray(0,left));
  target.set(indices.subarray(right),left);
  return left+indices.length-right;
}
type Row = {positions:Float32Array;normals:Float32Array;colors:Float32Array};
let previous=new Map<number,Row>(),previousSeed=NaN;
function sample(z:number,seed:number):Row {
  const row=terrainRow(z,seed),positions=new Float32Array(row.x.length*3);
  const colors=new Float32Array(positions.length);
  writeTerrainPositions(row,positions,0,0);
  writeTerrainColors(row,z,seed,colors);
  return {positions,normals:row.normals,colors};
}

/** Share a single vertex per sample. Only the last two mountain bands are
 * retained by the worker. A one-chunk move needs eight new rows. */
export function generateHorizon(center:number,seed:number):HorizonData {
  const origin=center*CHUNK_LENGTH, rows=new Map<number,Row>();
  for(const [start,end] of bands)for(let local=start;local<=end;local+=STEP){
    const z=origin+local;
    rows.set(z,(seed===previousSeed?previous.get(z):undefined)??sample(z,seed));
  }
  previous=rows;previousSeed=seed;
  const size=rows.get(origin-reach)!.positions.length,columns=size/3;
  const positions=new Float32Array(size*rows.size);
  const normals=new Float32Array(positions.length),colors=new Float32Array(positions.length);
  let offset=0;
  for(const [z,row] of rows){
    positions.set(row.positions,offset);normals.set(row.normals,offset);colors.set(row.colors,offset);
    for(let i=2;i<size;i+=3)positions[offset+i]=z-origin;
    offset+=size;
  }
  if(columns*rows.size>65535)throw Error('Horizon exceeds the 16-bit index range');
  const indices=[4,4,2,1].map((stride,tier)=>{
    const strips:number[]=[];
    let base=0;
    for(const [start,end] of bands){
      for(let z=start;z<end;){
        // Low can skip alternate rows only outside the streaming overlap.
        const coarse=tier===0&&(z< -4000||z>=4000);
        const next=Math.min(end,z+STEP*stride*(coarse?2:1));
        strips.push(base+(z-start)/STEP,base+(next-start)/STEP);
        z=next;
      }
      base+=(end-start)/STEP+1;
    }
    const mesh=new Uint16Array(strips.length*3*(columns-1));
    let at=0;
    for(let i=0;i<strips.length;i+=2){
      let a=strips[i]*columns,b=strips[i+1]*columns;
      for(let c=1;c<columns;c++,a++,b++){
        mesh[at++]=a;mesh[at++]=b;mesh[at++]=a+1;
        mesh[at++]=a+1;mesh[at++]=b;mesh[at++]=b+1;
      }
    }
    return mesh;
  });
  return {center,positions,normals,colors,indices};
}
