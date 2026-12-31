/** Fixed road/portal columns include all possible clamped river knots. Stitched
 * boundary fans share EVERY fine edge vertex, avoiding far-LOD T-junction gaps. */
export const TERRAIN_BAND_CELLS=16;
const fine=(col:number,cells:number,mask?:Uint8Array)=>{const first=(cells+1-7)/2;return !!mask?.[col]||(col>=first-13&&col<=first+18);};
const steps=[1,2,4];
export function terrainLodRanges(cells:number,rows=20,mask?:Uint8Array){
 return steps.map(step=>{
  const offsets=new Uint32Array(cells+1);
  for(let col=0;col<cells;col++){
   const coarse=Math.ceil(rows/step);
   // Each edge contributes one triangle per interval. A single coarse column
   // caught between a road and a river must stitch BOTH sides, too.
   const left=fine(col,cells,mask)||fine(col-1,cells,mask)?rows:coarse;
   const right=fine(col,cells,mask)||fine(col+1,cells,mask)?rows:coarse;
   offsets[col+1]=offsets[col]+(left+right)*3;
  }return offsets;
 });
}
export function terrainLodIndices(cells:number,rows=20,mask?:Uint8Array,ranges:Uint32Array[]=terrainLodRanges(cells,rows,mask)){
 const width=cells+1;
 if(width*(rows+1)>65535)throw Error('Terrain exceeds the 16-bit index range');
 const point=(row:number,col:number)=>row*width+col;
 return steps.map((step,level)=>{
  const indices=new Uint16Array(ranges[level][cells]);
  let at=0;
  for(let col=0;col<cells;col++){
   const left=fine(col-1,cells,mask),right=fine(col+1,cells,mask);
   const stride=fine(col,cells,mask)||left&&right?1:step;
   for(let row=0;row<rows;row+=stride){
    const end=Math.min(rows,row+stride),b=point(row,col+1),c=point(end,col);
    for(let r=row;r<end;r+=left?1:stride){
     indices[at++]=point(r,col);indices[at++]=left?point(r+1,col):c;indices[at++]=b;
    }
    for(let r=row;r<end;r+=right?1:stride){
     indices[at++]=point(r,col+1);indices[at++]=c;indices[at++]=right?point(r+1,col+1):c+1;
    }
   }
  }
  return indices;
 });
}
