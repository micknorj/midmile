import { describe, expect, it } from 'vitest';
import { bridgeAt, deckSection, naturalHeight, planRoad, regionAt, riverAt, roadAt, terrainHeight,riverChannelAt,landscapeHeight,tunnelPlan,CHUNK_LENGTH } from '../../src/frontend/world/road';
import { surfaceHeight, waterDepth } from '../../src/frontend/world/surface';
import { generateScenery, INSTANCE_CAPACITY, SCENERY_KINDS } from '../../src/frontend/world/scenery';
import { RoadTopology } from '../../src/frontend/world/topology';
import { generateChunk } from '../../src/frontend/world/generate';
import { TREE_KINDS } from '../../src/frontend/world/tree-config';
import { terrainMeshHeight } from '../../src/frontend/world/terrain-grid';

describe('terrain-informed road and water', () => {
  it('bounds proposals and provides a deterministic safe fallback', () => {
    for (let i = -20; i < 20; i++) {
      const plan = planRoad(i, 123); expect(plan.attempts).toBeLessThanOrEqual(4);
      expect(planRoad(i, 123)).toEqual(plan);
      expect(planRoad(i, 123, true)).toMatchObject({ bend: 0, fallback: true, attempts: 4 });
    }
  });
  it('keeps joins, grades, curve radii and earthworks within bounds', () => {
    for (const seed of [0, 1942, 98213, 0xffffffff]) for (let z = -20000; z < 20000; z += 25) {
      const p = roadAt(z, seed), next = roadAt(z + .01, seed);
      expect(Math.abs(p.grade)).toBeLessThan(.07); expect(Math.abs(p.curvature)).toBeLessThan(1 / 150);
      expect(Math.abs(naturalHeight(p.x, z, seed) - p.y)).toBeLessThan(40);
      expect(Math.abs(p.heading - next.heading)).toBeLessThan(.001);
    }
  });
  it('keeps 5 km of explicit road topology while bounding stored samples', () => {
    const topology = new RoadTopology(31);
    for (const z of [0, 199, 201, 6000, -3000, 1e6]) { topology.update(z); expect(topology.samples).toHaveLength(249); expect(topology.ahead - z).toBeGreaterThanOrEqual(5000); }
  });
  it('preserves a dry bridge deck over a carved river and enterable deep water', () => {
    for (const seed of [0, 1, 15, 98213]) {
      let z=0;
      for(let station=0;station<240000;station+=6000){const r=riverAt(station,seed);if(Number.isFinite(r.distance)){z=r.crossing;break;}}
      const p=roadAt(z,seed),bridge=bridgeAt(z,seed);
      expect(bridge).toMatchObject({ active: true, eligible: true });
      expect(bridge.span).toBeGreaterThanOrEqual(60);
      expect(surfaceHeight(p.x - 1.7, z, seed)).toBeGreaterThan(riverAt(z, seed).y + 2.8);
      if(Math.abs(p.x-riverAt(z,seed).x)<riverAt(z,seed).halfWidth*.4)expect(terrainHeight(p.x,z,seed)).toBeLessThan(riverAt(z,seed).y-1);
      expect(waterDepth(p.x - 1.7, z, seed)).toBe(0);
      let away=bridge.end+90;for(let step=0;bridgeAt(away,seed).active&&step<200;step++)away+=50;
      const water=riverAt(away, seed);
      expect(waterDepth(water.x, away, seed)).toBeGreaterThan(1);
      expect(bridgeAt(away, seed).active).toBe(false);
    }
  });
  it('uses long continuous macro transitions', () => {
    for (const z of [-6000, 0, 6000, 12000]) {
      expect(regionAt(z - .01, 5).forest).toBeCloseTo(regionAt(z + .01, 5).forest, 5);
      expect(regionAt(z - .01, 5).ridge).toBeCloseTo(regionAt(z + .01, 5).ridge, 4);
    }
  });
  it('keeps the bridge slab below the crowned and banked driving surface', () => {
    for (const seed of [0, 1942, 98213]) {
      const crossing = riverAt(0, seed).crossing, id = Math.floor(crossing / 200);
      const data = generateChunk(id, seed);
      for (let i = 0; i < data.shoulder.length; i += 3) {
        const x = data.shoulder[i], y = data.shoulder[i + 1], z = data.shoulder[i + 2] + id * 200;
        const p = roadAt(z, seed), offset = x - p.x;
        const surface=p.y+offset*p.bank-.018*Math.abs(offset);
        // The middle strip is the hidden foundation. Both visible strips
        // meet the asphalt flush, including over decks and in tunnels.
        const edge=Math.floor(i/18)%3!==1&&Math.abs(Math.abs(offset)-3.4)<.0001;
        if(edge)expect(Math.abs(y-surface)).toBeLessThan(.0001);
        else expect(y).toBeLessThan(surface);
      }
      expect(data.shoulder.length).toBeLessThanOrEqual(3600);
      expect(data.shoulderColors.length).toBe(data.shoulder.length);
    }
  });
  it('matches visible expansion seams to the section crossings heard in both directions',()=>{
    const seed=1942, bridge=bridgeAt(riverAt(0,seed).crossing,seed);
    expect(bridge.active).toBe(true);
    const joints=new Set<number>();
    for(let id=Math.floor(bridge.start/CHUNK_LENGTH);id<=Math.floor(bridge.end/CHUNK_LENGTH);id++){
      const {road,roadColors}=generateChunk(id,seed);
      expect(roadColors.length).toBe(road.length);
      for(let vertex=0;vertex<road.length;vertex+=3){
        const z=id*CHUNK_LENGTH+road[vertex+2];
        const section=(at:number)=>deckSection(at,bridgeAt(at,seed));
        const crossing=section(z-.01)!==section(z+.01);
        expect(roadColors[vertex+1]).toBe(crossing?0:255);
        if(crossing)joints.add(z);
      }
    }
    expect(joints.has(bridge.start)&&joints.has(bridge.end)).toBe(true);
    expect(joints.size).toBeGreaterThan(2);
  });
});

it('matches the visible road and both shoulders within one millimetre on land, decks and in tunnels',()=>{
  const seed=1942;
  let bore:ReturnType<typeof tunnelPlan>;
  for(let i=0;i<100&&!bore;i++)bore=tunnelPlan(i,seed);
  expect(bore).toBeDefined();
  for(const at of [-100,0,riverAt(0,seed).crossing,bore!.start,bore!.center]){
    const id=Math.floor(at/CHUNK_LENGTH),data=generateChunk(id,seed);
    for(const strip of [data.road,data.shoulder]){
      for(let i=0;i<strip.length;i+=9){
        if(strip===data.shoulder&&Math.floor(i/18)%3===1)continue;
        // Probe both triangles independently, including near each seam.
        for(const w of [.05,.33,.9]){
          const coord=(axis:number)=>w*strip[i+axis]+(1-w)*.5*(strip[i+3+axis]+strip[i+6+axis]);
          const x=coord(0),z=coord(2)+id*CHUNK_LENGTH;
          expect(Math.abs(surfaceHeight(x,z,seed)-coord(1)),`chunk ${id}, triangle ${i/9}`).toBeLessThan(.001);
        }
      }
    }
  }
});

describe('deterministic populated chunks', () => {
  it('keeps canopy, bank moisture and grass weights continuous across the road and terrain seams', () => {
    const before=generateChunk(-1,1942), after=generateChunk(0,1942);
    const edge=(data:typeof before,z:number) => {
      const colors=new Map<number,number[]>();
      for(let i=0;i<data.terrain.length;i+=3){
        if(data.terrain[i+2]!==z)continue;
        const weights=Array.from(data.colors.subarray(i,i+3));
        expect(weights.every(w=>w>=0&&w<=1)).toBe(true);
        colors.set(data.terrain[i],weights);
      }
      return colors;
    };
    const seam=edge(after,0);
    expect(edge(before,200)).toEqual(seam);
    const road=roadAt(0,1942);
    expect(seam.get(Math.fround(road.x+3.4))?.[2]).toBe(0);
    expect(Math.max(...Array.from(seam.values(),weights=>weights[2]))).toBeGreaterThan(.64);
    expect(Math.max(...Array.from(seam.values(),weights=>weights[1]))).toBeCloseTo(1);
  });
  it('does not leave invisible trunk collisions when a species buffer reaches capacity', () => {
    const capacities=TREE_KINDS.map(kind=>[kind,INSTANCE_CAPACITY[kind]] as const);
    try {
      for(const kind of TREE_KINDS) INSTANCE_CAPACITY[kind]=1;
      const data=generateScenery(14,1942);
      const trees=TREE_KINDS.reduce((sum,kind)=>sum+data.instances[kind].length/7,0);
      expect(trees).toBeGreaterThan(0);expect(trees).toBeLessThanOrEqual(4);
      expect(data.obstacles.filter(obstacle=>obstacle.material==='wood').length).toBe(trees);
    } finally { for(const [kind,capacity] of capacities) INSTANCE_CAPACITY[kind]=capacity; }
  });
  it('bounds instance buffers, excludes road obstructions, and keeps collisions for large objects', () => {
    for (let id = -35; id < 35; id++) {
      const data = generateScenery(id, 123);
      for (const kind of SCENERY_KINDS) expect(data.instances[kind].length / 7).toBeLessThanOrEqual(INSTANCE_CAPACITY[kind]);
      for (const kind of [...TREE_KINDS, 'rock'] as const) {
        const values = data.instances[kind];
        for (let i = 0; i < values.length; i += 7) {
          const z = id * 200 + values[i + 2]; expect(Math.abs(values[i] - roadAt(z, 123).x)).toBeGreaterThan(8);
        }
      }
      expect(data.obstacles.length).toBeGreaterThan(0);
      for(const removed of ['house','roof','window','pole','wire','fence','sign','chevron'])expect(data.instances).not.toHaveProperty(removed);
    }
    expect(generateScenery(14, 82)).toEqual(generateScenery(14, 82));
  },15000); // 70 cold chunks exceed five seconds on slower/loaded hosts.
  it('populates all four species while anchoring trees outside rivers', () => {
    const totals = Object.fromEntries(TREE_KINDS.map(kind=>[kind,0])) as Record<typeof TREE_KINDS[number],number>;
    for(let id=0;id<30;id++) {
      const data=generateScenery(id,1942);
      for(const kind of TREE_KINDS) {
        const values=data.instances[kind]; totals[kind]+=values.length/7;
        for(let i=0;i<values.length;i+=7) {
          const z=id*200+values[i+2];
          expect(values[i+1]).toBeCloseTo(terrainMeshHeight(values[i],z,1942),3);
          expect(Math.abs(values[i]-riverAt(z,1942).x)).toBeGreaterThan(17.99);
        }
      }
    }
    for(const count of Object.values(totals)) expect(count).toBeGreaterThan(100);
    expect(Object.values(totals).reduce((sum,count)=>sum+count,0)/30).toBeGreaterThan(150);
  },15000); // Generate 30 cold chunks and resample the terrain under each tree.
});


describe('organic geography and drainage',()=>{
  it('selects varied seeded route families and substantial high-speed sections',()=>{
    const styles=new Set<string>();let raised=0,fast=0,samples=0;
    for(let id=0;id<80;id++){
      styles.add(planRoad(id,1942).style);
      for(let z=id*6000;z<(id+1)*6000;z+=100){
        const p=roadAt(z,1942),water=riverChannelAt(z,1942);samples++;
        if(p.y-water.y>12)raised++;
        if(Math.abs(p.curvature)<1/900)fast++;
        expect(Math.abs(p.grade)).toBeLessThan(.07);
      }
    }
    expect(styles.size).toBe(6);expect(raised).toBeGreaterThan(100);expect(fast/samples).toBeGreaterThan(.8);
  });
  it('varies channel widths/crossing intervals and preserves dry oblique bridges',()=>{
    const crossings=new Set<number>(),widths:number[]=[];
    for(let z=-12000;z<36000;z+=200){
      const r=riverAt(z,1942);crossings.add(r.crossing);widths.push(r.halfWidth);
      const before=riverAt(z-.001,1942),after=riverAt(z+.001,1942);
      expect(Math.abs(before.x-after.x)).toBeLessThan(.02);expect(Math.abs(before.y-after.y)).toBeLessThan(.002);
      expect(r.y).toBeLessThan(naturalHeight(r.x,z,1942));
    }
    expect(Math.max(...widths)-Math.min(...widths)).toBeGreaterThan(5);
    const ordered=[...crossings].sort((a,b)=>a-b),intervals=ordered.slice(1).map((z,i)=>z-ordered[i]);
    expect(ordered.length).toBeGreaterThan(5);expect(Math.max(...intervals)-Math.min(...intervals)).toBeGreaterThan(1000);
    for(const z of ordered){
      const r=riverAt(z,1942),bridge=bridgeAt(z,1942),road=roadAt(z,1942);
      if(Math.abs(road.x-r.x)>r.halfWidth+6){const edge=road.x+Math.sign(r.x-road.x)*5.7;expect(road.y-landscapeHeight(edge,z,1942)).toBeGreaterThan(2);}
      expect(bridge.active).toBe(true);
      expect(road.y-r.y).toBeGreaterThan(3.5);
      for(const edge of [-1,1]){
        const at=edge<0?bridge.start:bridge.end,r=riverAt(at,1942),p=roadAt(at,1942);
        expect(Math.abs(p.x-r.x)).toBeGreaterThan(r.halfWidth+2);
      }
    }
  });
});

it('shares exact verge vertices with both edges of the asphalt',()=>{
  const data=generateChunk(0,1942);
  let pairs=0;
  for(let i=0;i<data.road.length;i+=36){
    for(const [road,shoulder] of [[i,i/36*54+6],[i+24,i/36*54+36]]){
      const r=data.road.subarray(road,road+3),s=data.shoulder.subarray(shoulder,shoulder+3);
      expect(Array.from(r)).toEqual(Array.from(s));pairs++;
    }
  }
  expect(pairs).toBeGreaterThan(50);
});
