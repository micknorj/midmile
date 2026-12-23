import { expect, it } from 'vitest';
import { grassCards, grassTuft, setGrassDetail } from '../../src/frontend/world/grass';
import { generateScenery, INSTANCE_CAPACITY } from '../../src/frontend/world/scenery';
import { CHUNK_LENGTH, riverChannelAt, roadAt } from '../../src/frontend/world/road';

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
    expect(tuft.drawRange.count).toBeLessThanOrEqual(tuft.index!.count);
    const activeForms=new Set(Array.from(tuft.index!.array.slice(0,tuft.drawRange.count),i=>tuft.getAttribute('form').getX(i)));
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
