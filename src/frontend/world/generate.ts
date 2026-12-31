import {TERRAIN_BAND_CELLS} from './terrain-lod';
import {generateTunnel} from './tunnels';
import { deckAt, deckSection, CHUNK_LENGTH, ROAD_STEP, BRIDGE_HALF_WIDTH, bridgeAt, riverChannelAt, roadAt, smooth,roadShoulderWidth,tunnelAt } from './road';
import { grassCover } from './habitat';
import { forestCover,generateScenery, type SceneryData } from './scenery';
import { terrainRow, TERRAIN_STEP, TERRAIN_ROWS, terrainMeshHeight, writeTerrainPositions } from './terrain-grid';
import { crossSectionHeight, shoulderWidthAt } from './surface';

export interface ChunkData { id: number;terrainFine:Uint8Array; terrainBounds:Float32Array; tunnel:Float32Array; tunnelNormals:Float32Array; tunnelLamps:Float32Array; structure:Float32Array;excavation:Float32Array; terrain: Float32Array; terrainNormals: Float32Array; colors: Float32Array; road: Float32Array; roadColors:Uint8Array; shoulder: Float32Array; shoulderColors:Float32Array;markings: Float32Array; water: Float32Array; waterColors:Float32Array; scenery: SceneryData; }

function quad(out: number[], a: number[], b: number[], c: number[], d: number[]) {
  out.push(...a, ...c, ...b, ...b, ...c, ...d);
}

// Coarse and full terrain carry the same habitat across every chunk seam.
// Suppress turf beside the pavement, leaving the ground below spans intact.
export function writeTerrainColors(row:ReturnType<typeof terrainRow>, z:number, seed:number, colors:Float32Array, at=0) {
  const river=riverChannelAt(z,seed), road=roadAt(z,seed);
  for(let i=0;i<row.x.length;i++) {
    const x=row.x[i], y=row.y[i], bank=Math.max(0,Math.abs(x-river.x)-river.halfWidth);
    const moisture=Math.exp(-bank/38-Math.max(0,y-river.y)/26);
    const offset=Math.abs(x-road.x);
    const verge=Math.abs(y-road.y)<1.5?smooth((offset-3.4)/1.9):1;
    const canopy=Math.abs(y-road.y)<4?smooth((offset-6)/9):1;
    colors[at++]=forestCover(x,z,seed,y)*canopy;
    colors[at++]=moisture;
    // A mossy base remains in the narrow strip of short growth. Dry
    // clearings can still reach the shoulder and the woodland floor.
    const tuft=grassCover(x,z,seed);
    const fringe=Math.abs(y-road.y)<2 ? smooth((offset-4.55)/1.68)*(1-smooth((offset-9)/5)) : 0;
    colors[at++]=(tuft+.23*fringe*(1-tuft))*verge;
  }
}

export function generateChunk(id: number, seed: number): ChunkData {
  const road: number[] = [], shoulder: number[] = [],shoulderColors:number[]=[];const markings: number[] = [], water: number[] = [],structure:number[]=[];
  const start = id * CHUNK_LENGTH;
  let first=terrainRow(start,seed);
  const components=first.x.length*3;
  const terrain=new Float32Array((TERRAIN_ROWS+1)*components);
  const terrainNormals=new Float32Array(terrain.length),colors=new Float32Array(terrain.length);
  const writeRow=(row:typeof first,index:number)=>{
    const offset=index*components,localZ=index*TERRAIN_STEP;
    writeTerrainPositions(row,terrain,offset,localZ);
    terrainNormals.set(row.normals,offset);
    writeTerrainColors(row,start+localZ,seed,colors,offset);
  };
  writeRow(first,0);
  const terrainFine=new Uint8Array(first.x.length-1);
  const terrainBounds=new Float32Array(Math.ceil((first.x.length-1)/TERRAIN_BAND_CELLS)*6);
  for(let i=0;i<terrainBounds.length;i+=6)terrainBounds.set([Infinity,Infinity,0,-Infinity,-Infinity,CHUNK_LENGTH],i);
  for (let row = 0; row < TERRAIN_ROWS; row++) {
    const z = start + row * TERRAIN_STEP, next = terrainRow(z + TERRAIN_STEP, seed);
    writeRow(next,row+1);
    const waterA=riverChannelAt(z,seed),waterB=riverChannelAt(z+TERRAIN_STEP,seed);
    for (let cell = 0; cell < first.x.length - 1; cell++) {
      // Keep channel/shore columns fine in every LOD: decimating migrating
      // valley banks previously interpolated terrain through the water ribbon.
      if((first.x[cell]<=waterA.x+waterA.halfWidth*1.4&&first.x[cell+1]>=waterA.x-waterA.halfWidth*1.4)
        ||(next.x[cell]<=waterB.x+waterB.halfWidth*1.4&&next.x[cell+1]>=waterB.x-waterB.halfWidth*1.4)){
        for(let c=Math.max(0,cell-1);c<=Math.min(terrainFine.length-1,cell+1);c++)terrainFine[c]=1;
      }
      const at=Math.floor(cell/TERRAIN_BAND_CELLS)*6;
      terrainBounds[at]=Math.min(terrainBounds[at],first.x[cell],next.x[cell]);
      terrainBounds[at+1]=Math.min(terrainBounds[at+1],first.y[cell],next.y[cell],first.y[cell+1],next.y[cell+1]);
      terrainBounds[at+3]=Math.max(terrainBounds[at+3],first.x[cell+1],next.x[cell+1]);
      terrainBounds[at+4]=Math.max(terrainBounds[at+4],first.y[cell],next.y[cell],first.y[cell+1],next.y[cell+1]);
    }
    first=next;
  }
  const strip = (out: number[], z: number, from: number, to: number, lift: number, length = ROAD_STEP) => {
    const a = roadAt(z, seed), b = roadAt(z + length, seed);
    const width=(at:number,side:number)=>shoulderWidthAt(at,seed,side);
    const edge=(p:typeof a,offset:number)=>Math.max(0,Math.min(1,(Math.abs(offset)-3.4)/Math.max(.01,width(p.z,Math.sign(offset))-3.4)));
    // Only markings and the hidden foundation are offset from wheel contact.
    const height = (p: typeof a, offset: number) => crossSectionHeight(p,offset,seed)+lift;
    const af=out===shoulder&&from<-3.4?-width(z,-1):from,at=out===shoulder&&to>3.4?width(z,1):to;
    const bf=out===shoulder&&from<-3.4?-width(z+length,-1):from,bt=out===shoulder&&to>3.4?width(z+length,1):to;
    quad(out, [a.x + af, height(a, af), z - start], [a.x + at, height(a, at), z - start], [b.x + bf, height(b, bf), z + length - start], [b.x + bt, height(b, bt), z + length - start]);
    if(out===shoulder){
      const tint=(p:typeof a,offset:number)=>(deckAt(p.z,seed)||tunnelAt(p.z,seed))?[0,0,1]:[edge(p,offset),0,0];
      quad(shoulderColors,tint(a,af),tint(a,at),tint(b,bf),tint(b,bt));
    }

  };
  const abutments:ChunkData['scenery']['obstacles']=[];
  const beam=(z:number,left:number,right:number,top:number,bottom:number,approach=false)=>{
    const a=roadAt(z,seed),b=roadAt(z+ROAD_STEP,seed);
    const p=(r:typeof a,x:number,h:number)=>[r.x+x,r.y+x*r.bank-.018*Math.abs(x)+h,r.z-start];
    const edge=(r:typeof a,x:number,h:number)=>{
      if(!approach||deckAt(r.z,seed))return p(r,x,h);
      const side=Math.sign(x),offset=side*roadShoulderWidth(r.z,seed,side);
      const vertex=p(r,offset,h);
      if(h===top)vertex[1]=terrainMeshHeight(vertex[0],r.z,seed)-.001;
      return vertex;
    };
    const al=edge(a,left,top),ar=edge(a,right,top),bl=edge(b,left,top),br=edge(b,right,top),ad=edge(a,left,bottom),ae=edge(a,right,bottom),bd=edge(b,left,bottom),be=edge(b,right,bottom);
    quad(structure,al,ar,bl,br);quad(structure,ae,ad,be,bd);
    quad(structure,ad,al,bd,bl);quad(structure,ar,ae,br,be);
    quad(structure,ad,ae,al,ar);quad(structure,bl,br,bd,be);
  };
  for (let z = start; z < start + CHUNK_LENGTH; z += ROAD_STEP) {
    const span=bridgeAt(z+ROAD_STEP/2,seed);
    if(span.eligible&&z>=span.start-10&&z<span.end+10){
      if(span.active){
        beam(z,-BRIDGE_HALF_WIDTH,BRIDGE_HALF_WIDTH,-.026,-.85);
        for(const side of [-1,1])beam(z,side*2.6-.45,side*2.6+.45,-.85,-1.25);
      }else{
        // A shallow slab alone can terminate in air above the carved bank.
        // Carry both outer edges down past the lowest sampled foundation.
        let depth=1.25;
        for(const at of [z,z+ROAD_STEP/2,z+ROAD_STEP]){
          const row=roadAt(at,seed);
          for(const offset of [-BRIDGE_HALF_WIDTH,0,BRIDGE_HALF_WIDTH])
            depth=Math.max(depth,row.y-terrainMeshHeight(row.x+offset,at,seed)+.55);
        }
        beam(z,-BRIDGE_HALF_WIDTH,BRIDGE_HALF_WIDTH,-.026,-depth);
        const mid=roadAt(z+ROAD_STEP/2,seed);
        abutments.push({x:mid.x,y:mid.y-depth,z:mid.z,halfX:BRIDGE_HALF_WIDTH,
          halfZ:ROAD_STEP/2,height:depth-.85,heading:mid.heading,material:'stone'});
      }
    }else if(deckAt(z,seed)||deckAt(z+ROAD_STEP,seed)){
      // Close the five-metre wedge where the shoulder changes width.
      beam(z,-BRIDGE_HALF_WIDTH,BRIDGE_HALF_WIDTH,-.026,-.85,true);
    }

    strip(shoulder,z,-5.3,-3.4,0);strip(shoulder,z,-3.4,3.4,-.025);strip(shoulder,z,3.4,5.3,0);
    strip(road, z, -3.4, 0, 0); strip(road, z, 0, 3.4, 0);
    strip(markings, z, -3.19, -3.07, .015);
    strip(markings, z, 3.07, 3.19, .015);
    if (Math.round(z / ROAD_STEP) % 3 === 0) strip(markings, z, -.065, .065, .017, 3);
    const a = riverChannelAt(z, seed), b = riverChannelAt(z + ROAD_STEP, seed);
    const offsets=[-1,-7/13,0,7/13,1];
    for(let bank=0;bank<offsets.length-1;bank++) quad(water, [a.x+offsets[bank]*a.halfWidth,a.y,z-start], [a.x+offsets[bank+1]*a.halfWidth,a.y,z-start], [b.x+offsets[bank]*b.halfWidth,b.y,z+ROAD_STEP-start], [b.x+offsets[bank+1]*b.halfWidth,b.y,z+ROAD_STEP-start]);
  }
  // Two mirrored six-vertex strips per station. R encodes the distance
  // from the crown. G interpolates to zero at each expansion joint.
  const roadColors=new Uint8Array(road.length);
  const edge=[1,1,0,0,1,0,0,0,1,1,0,1];
  const distanceAt=(z:number)=>{
    const span=bridgeAt(z,seed);
    return span.active&&(z===span.end||z===deckSection(z,span))?0:255;
  };
  let before=distanceAt(start);
  for(let segment=0;segment<CHUNK_LENGTH/ROAD_STEP;segment++){
    const after=distanceAt(start+(segment+1)*ROAD_STEP);
    for(let vertex=0;vertex<12;vertex++){
      const offset=3*(segment*12+vertex);
      roadColors[offset]=edge[vertex]*255;
      roadColors[offset+1]=road[offset+2]===segment*ROAD_STEP?before:after;
    }
    before=after;
  }
  const waterColors:number[]=[];
  for(let i=0;i<water.length;i+=3){
    const z=water[i+2]+start,a=riverChannelAt(z-.5,seed),b=riverChannelAt(z+.5,seed);
    const dx=b.x-a.x, direction=b.y>a.y?-1:1, length=Math.hypot(dx,1),speed=.15+.85*Math.min(1,Math.abs(b.y-a.y)*90);
    waterColors.push(Math.max(0,water[i+1]-terrainMeshHeight(water[i],z,seed)),.5+dx/length*direction*speed*.5,.5+direction/length*speed*.5);
  }
  const tunnel=generateTunnel(id,seed),scenery=generateScenery(id,seed);scenery.obstacles.push(...tunnel.obstacles,...abutments);
  return { id,terrainFine,terrainBounds,tunnel:tunnel.lining,tunnelNormals:tunnel.normals,tunnelLamps:tunnel.lamps,structure:new Float32Array(structure),excavation:tunnel.excavation, terrain,terrainNormals,colors, road: new Float32Array(road), roadColors, shoulder: new Float32Array(shoulder),shoulderColors:new Float32Array(shoulderColors), markings: new Float32Array(markings), water: new Float32Array(water), waterColors:new Float32Array(waterColors), scenery };
}
