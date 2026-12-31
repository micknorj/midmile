import { expect, it } from 'vitest';
import { grassCards, grassTuft, setGrassDetail } from '../../src/frontend/world/grass';
import { generateScenery, INSTANCE_CAPACITY } from '../../src/frontend/world/scenery';
import { CHUNK_LENGTH, riverChannelAt, roadAt, roadShoulderWidth } from '../../src/frontend/world/road';
import { Understorey } from '../../src/frontend/world/roadside';
import { terrainMeshHeight } from '../../src/frontend/world/terrain-grid';

function median(values:number[]) {
  return values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
}

it('grounds the curved blades in a dark base and grades from a short verge into taller meadow grass',()=>{
  const tuft=grassTuft(),p=tuft.getAttribute('position'),profile=tuft.getAttribute('bladeProfile');
  const color=tuft.getAttribute('color'),tips:number[]=[],roots:number[]=[],lit:number[]=[];
  for(let i=0;i<p.count;i++){
    const bend=Math.hypot(profile.getX(i),profile.getY(i));
    const width=Math.hypot(profile.getZ(i),profile.getW(i));
    if(bend>0&&width===0){tips.push(p.getY(i));lit.push(color.getY(i));}
    if(width>0&&p.getY(i)<0)roots.push(color.getY(i));
  }
  expect(tips.length).toBeGreaterThan(80);
  expect(roots.length).toBeGreaterThanOrEqual(2*tips.length);
  expect(median(roots)).toBeLessThan(.14*median(lit));
  const tip=median(tips),near:number[]=[],meadow:number[]=[];
  for(const id of [0,1,5,6]){
    const grass=generateScenery(id,1942).instances.grass;
    for(let i=0;i<grass.length;i+=7){
      const z=id*CHUNK_LENGTH+grass[i+2],dx=grass[i]-roadAt(z,1942).x;
      const margin=Math.abs(dx)-roadShoulderWidth(z,1942,Math.sign(dx));
      // Exclude fern beds and shoreline plants from the ordinary sward.
      if(grass[i+5]<grass[i+3]*.9)continue;
      if(margin<1.75)near.push(tip*grass[i+4]);
      if(margin>4&&margin<8)meadow.push(tip*grass[i+4]);
    }
  }
  expect(near.length).toBeGreaterThan(500);
  expect(meadow.length).toBeGreaterThan(500);
  expect(median(near)).toBeGreaterThanOrEqual(.08);
  expect(median(near)).toBeLessThanOrEqual(.15);
  expect(median(meadow)).toBeGreaterThanOrEqual(.25);
  expect(median(meadow)).toBeLessThanOrEqual(.40);
  tuft.dispose();
});

it('tracks fern shelter continuously through cell boundaries, including negative coordinates',()=>{
  const beds=new Understorey(-200);
  beds.add(-5,-110,.51);
  expect(beds.cover(-5,-110)).toBe(1);
  expect(beds.cover(-3,-110)).toBeGreaterThan(0);
  expect(beds.cover(-3,-110)).toBeLessThan(1);
  expect(beds.cover(-3,-110)).toBeCloseTo(beds.cover(-5,-112),8);
  expect(beds.cover(-3,-110)).toBeCloseTo(beds.cover(-7,-110),8);
  expect(beds.cover(-1,-110)).toBe(0);
  beds.add(-1,-110,.9);
  expect(beds.cover(-1,-110)).toBe(1);
  expect(beds.cover(-5,-110)).toBe(1);
});

it('uses the exact supporting terrain triangle for root height and both slopes',()=>{
  const gradient={x:NaN,z:NaN},h=.00001;
  for(const seed of [1942,911])for(const z of [-36.81,7.09,187.63,2565.74,26781.36]){
    const road=roadAt(z,seed),river=riverChannelAt(z,seed);
    for(const x of [road.x-8.75,road.x+5.93,road.x+46.31,river.x+river.halfWidth+1.67]){
      const y=terrainMeshHeight(x,z,seed,gradient);
      expect(y).toBe(terrainMeshHeight(x,z,seed));
      expect(gradient.x).toBeCloseTo((terrainMeshHeight(x+h,z,seed)-y)/h,5);
      expect(gradient.z).toBeCloseTo((terrainMeshHeight(x,z+h,seed)-y)/h,5);
    }
  }
});

it('keeps waterline vegetation when inland clearings fill the instance budget', () => {
  for (const id of [5, 6]) {
    const { grass } = generateScenery(id, 1942).instances;
    expect(grass.length / 7).toBeLessThanOrEqual(INSTANCE_CAPACITY.grass);
    let near = 0;
    for (let i = 0; i < grass.length; i += 7) {
      const river = riverChannelAt(id * CHUNK_LENGTH + grass[i+2], 1942);
      const distance = Math.abs(grass[i] - river.x) - river.halfWidth;
      if (distance > 0 && distance < 4) near++;
    }
    expect(near).toBeGreaterThan(10);
  }
});

it('adds blades within the swept roadside clearance envelope at every grass level', () => {
  const tuft = grassTuft(), cards = grassCards();
  let previous = 0;
  for (const detail of ['Low','Medium','High','Ultra'] as const) {
    setGrassDetail(tuft, detail);
    expect(tuft.drawRange.count).toBeGreaterThan(previous);
    expect(tuft.drawRange.start+tuft.drawRange.count).toBeLessThanOrEqual(tuft.index!.count);
    const activeForms=new Set(Array.from(tuft.index!.array.slice(tuft.drawRange.start,tuft.drawRange.start+tuft.drawRange.count),i=>tuft.getAttribute('form').getX(i)));
    expect(activeForms).toEqual(new Set(detail==='Ultra'?[0,1,2,3]:detail==='High'?[0,1,2]:[0]));
    if(detail==='Medium')expect(tuft.drawRange.count).toBeGreaterThanOrEqual(64*9);
    previous = tuft.drawRange.count;
  }
  for (const geometry of [tuft,cards]) {
    const p = geometry.getAttribute('position');
    for (let i=0; i<p.count; i++) {
      // Maximum height/width ratio and the rain gust amplitude, before
      // arbitrary hillside rotation. The LOD pair shares one clearance disk.
      const extent = Math.hypot(p.getX(i),p.getY(i)*.32,p.getZ(i)) + Math.SQRT2*.017*1.6;
      expect(extent).toBeLessThan(.7);
    }
    geometry.dispose();
  }
});

it('retains dense verges, slope data and open patches on the reference route', () => {
  const {instances:{grass}, grassSlope} = generateScenery(0,1942);
  expect(grassSlope.length).toBe(grass.length/7*2);
  expect(grassSlope.every(Number.isFinite)).toBe(true);
  const density = new Uint16Array(10);
  for (let i = 0; i < grass.length; i += 7) {
    const z = grass[i+2];
    if (Math.abs(grass[i]-roadAt(z,1942).x) < 8) density[Math.floor(z/20)]++;
    expect(grass[i+4]).toBeLessThanOrEqual(grass[i+3] * .32001);
  }
  expect(density.reduce((a,b) => a+b)).toBeGreaterThan(1100);
  expect(Math.max(...density)).toBeGreaterThan(Math.min(...density) * 1.5);
});
