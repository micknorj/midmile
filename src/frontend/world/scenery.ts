import { smooth, bridgeAt, CHUNK_LENGTH, landscapeNoise, naturalHeight, randomAt, regionAt, roadAt, roadShoulderWidth, riverChannelAt, vegetationClearOfRoad, clamp, tunnelAt, biomeAt } from './road';
import {railCoverage,railPoint,Understorey,vergeHeight} from './roadside';
import {surfaceHeight} from './surface';
import {vegetationSlopeCover,grassCover} from './habitat';
import type { Obstacle } from '../vehicle/collider';
import { terrainMeshHeight } from './terrain-grid';
import { TREE_KINDS, TREE_PROPORTIONS, type TreeKind } from './tree-config';

export const SCENERY_KINDS = [...TREE_KINDS, 'rock', 'grass', 'post', 'reflector', 'rail', 'concrete'] as const;
export type SceneryKind = typeof SCENERY_KINDS[number];
// x,y,localZ, width,height,depth, yaw; shared by every preset and collider generation.
export interface SceneryData { instances: Record<SceneryKind, Float32Array>; obstacles: Obstacle[]; grassSlope: Float32Array; railPitch: Float32Array; }
export const INSTANCE_CAPACITY = { conifer: 1120, pine: 820, broadleaf: 760, birch: 640, rock: 180, grass: 3840, post: 120, reflector: 40, rail: 100, concrete: 60 } satisfies Record<SceneryKind, number>;

// One coherent habitat signal is shared with ground/horizon materials. Protected
// valley slopes carry forest; high exposed crests retain irregular clearings.
export function forestCover(x:number,z:number,seed:number,height=naturalHeight(x,z,seed)){
  const region=regionAt(z,seed),river=riverChannelAt(z,seed);
  const stand=landscapeNoise(x/135,z/210,seed+71),clearing=landscapeNoise(x/420,z/610,seed+72);
  const elevation=Math.max(0,height-river.y);
  // Sheltered temperate uplands remain wooded; height alone is not a
  // treeline at these modest elevations. Steep geology still rejects trees.
  const sheltered=1-.35*clamp((elevation-region.ridge*1.6)/Math.max(300,region.ridge*2.5));
  const riparian=Math.exp(-Math.abs(x-river.x)/95)*.24;
  const habitat=biomeAt(z,seed);
  return clamp((region.forest*.66+stand*.76-.07+habitat.woods)*sheltered+riparian-.28*(1-smooth((clearing-.14)/.22)));
}

export function generateScenery(id: number, seed: number): SceneryData {
  const start = id * CHUNK_LENGTH;
  const data = Object.fromEntries(SCENERY_KINDS.map(kind => [kind, [] as number[]])) as Record<SceneryKind, number[]>;
  const obstacles: Obstacle[] = [];
  const railPitch: number[] = [];
  const grassSlope: number[] = [];
  const add = (kind: SceneryKind, x: number, y: number, z: number, width: number, height: number, depth: number, yaw = 0) => {
    if (data[kind].length / 7 >= INSTANCE_CAPACITY[kind]) return false;
    data[kind].push(x, y, z - start, width, height, depth, yaw); return true;
  };
  const solid = (x: number, y: number, z: number, halfX: number, halfZ: number, height: number, heading = 0, material: Obstacle['material'] = 'stone') => obstacles.push({ x, y, z, halfX, halfZ, height, heading, material });
  // Identify gaps in the far forest only. Keep every existing tree, the
  // driveable corridor and the open meadows selected by forestCover.
  const cell=50, first=11, columns=37, slots=2*columns*(CHUNK_LENGTH/cell);
  const occupied=new Uint8Array(slots);
  const sheltered=new Understorey(start);
  const addTree=(kind:TreeKind,x:number,y:number,z:number,height:number,key:number,canopy=1)=>{
    const width=height*canopy*TREE_PROPORTIONS[kind]*(.92+randomAt(key+6,seed)*.36);
    // Crown footprints must clear the carriageway, barriers and bridge deck,
    // including their curved approaches. Far stands need no corridor probes.
    const clearance=width*.65;
    if(Math.abs(x-roadAt(z,seed).x)<clearance+20&&!vegetationClearOfRoad(x,z,clearance,seed))return;
    if(!add(kind,x,y,z,width,height,width*(.85+randomAt(key+8,seed)*.3),randomAt(key+7,seed)*Math.PI*2))return;
    solid(x,y,z,Math.max(.16,width*.033),Math.max(.16,width*.033),height*.7,0,'wood');
    const offset=x-roadAt(z,seed).x, column=Math.floor(Math.abs(offset)/cell)-first;
    if(Math.abs(offset)<110)sheltered.add(x,z,Math.max(.24,width*.05));
    if(column>=0&&column<columns)occupied[(Math.floor((z-start)/cell)*2+Number(offset>0))*columns+column]=1;
  };
  // Young, compact roadside groups break up the even strip of exposed verge.
  // Place them before the distant fill to keep them inside species capacities.
  for(let stand=-38;stand<560+slots;stand++){
    const distant=stand>=200,key=id*7919+stand*31;
    // Traverse both banks out of order. A full species batch must not
    // produce a straight edge where the last stands could not fit.
    const fill=stand>=560,slot=((stand-560)*101)%slots;
    if(fill&&occupied[slot])continue;
    const cz=start+(fill?(Math.floor(slot/(2*columns))+.16+.68*randomAt(key,seed+91))*cell
      :randomAt(key,seed+91)*CHUNK_LENGTH),p=roadAt(cz,seed);
    const riparian=stand>=168&&stand<200,channel=riverChannelAt(cz,seed);
    const verge=stand<0, side=randomAt(key+1,seed)<.5?-1:1, offset=randomAt(key+2,seed);
    const dx=fill?(slot%columns+first+.16+.68*offset)*cell:0;
    const cx=fill?p.x+(Math.floor(slot/columns)%2?dx:-dx):riparian?channel.x+side*(channel.halfWidth+20+offset*40)
      :p.x+side*(verge?13+offset*(stand< -14?49:16):distant?520+offset**1.45*1680:22+offset**1.1*470);
    const cover=forestCover(cx,cz,seed),habitat=biomeAt(cz,seed);
    const probability=fill?smooth((cover-.37)/.5)*(1-smooth((dx-2110)/290)):cover;
    if(randomAt(key+3,seed)>probability)continue;
    const members=fill?5:verge?6:distant?9+(cover>.82?1:0):11+(cover>.72?2:0),patch=landscapeNoise(cx/180,cz/270,seed+127);
    const axis=landscapeNoise(cx/260,cz/380,seed+715)*Math.PI*2;
    const slender=.52+.45*randomAt(key+9,seed+715);
    const c=Math.cos(axis),s=Math.sin(axis);
    for(let member=0;member<members;member++){
      const mk=key+member*101,angle=randomAt(mk+7,seed)*Math.PI*2;
      const radius=member===0?0:5+Math.sqrt(randomAt(mk+8,seed))*(fill?10:verge?6:riparian?12:distant?18:16);
      // Asymmetric groves follow the surrounding habitat rather than a
      // repeated circular footprint, with a dense core and scattered saplings.
      const across=Math.cos(angle)*radius*slender,along=Math.sin(angle)*radius*(1.55-.62*slender);
      const x=cx+c*across-s*along,z=cz+s*across+c*along;
      if(z<start||z>=start+CHUNK_LENGTH||Math.abs(x-roadAt(z,seed).x)<11)continue;
      const river=riverChannelAt(z,seed),bank=Math.abs(x-river.x);
      if(bank<Math.max(18,river.halfWidth+4))continue;
      const y=terrainMeshHeight(x,z,seed),slope=Math.hypot(terrainMeshHeight(x+2,z,seed)-y,terrainMeshHeight(x,z+2,seed)-y)/2;
      if(randomAt(mk+19,seed)>vegetationSlopeCover(slope))continue;
      const species=randomAt(mk+5,seed),wet=bank<95;
      const exposure=clamp((y-river.y-75)/235+slope*.34);
      let kind:TreeKind=species>(wet?.61:.83)+exposure*.16-habitat.hardwood?(wet||patch<.24?'birch':'broadleaf')
        :patch+species*.26-exposure*.15>.71?'pine':'conifer';
      const age=randomAt(mk+4,seed);
      const height=verge?3+age*(stand< -14?16:11):(kind==='birch'?8:kind==='broadleaf'?9:10)+age*(distant?15:13);
      if(distant&&data[kind].length/7>=INSTANCE_CAPACITY[kind]){
        const available=TREE_KINDS.filter(candidate=>data[candidate].length/7<INSTANCE_CAPACITY[candidate]);
        if(!available.length)continue;kind=available[Math.floor(randomAt(mk+20,seed)*available.length)];
      }
      addTree(kind,x,y,z,height*(member%4===3?.7:1)*(1-exposure*.24),mk,fill?1.28:distant?1.54:verge?1:1.14);
    }
  }
  // Rock outcrops remain tied to steep/exposed ground, outside road and channel.
  for(let i=0;i<150;i++){
    const key=id*1009+i*7,z=start+randomAt(key,seed)*200,p=roadAt(z,seed);
    const x=p.x+(randomAt(key+1,seed)<.5?-1:1)*(12+randomAt(key+2,seed)*650),river=riverChannelAt(z,seed);
    if(Math.abs(x-river.x)<river.halfWidth+3)continue;
    const y=terrainMeshHeight(x,z,seed),slope=Math.abs(terrainMeshHeight(x+2,z,seed)-y)/2;
    if(slope<.45&&randomAt(key+3,seed)<.85)continue;
    const size=.8+randomAt(key+4,seed)*3,foot=y-Math.min(.65,size*(.12+slope*.12)),yaw=randomAt(key+5,seed)*6;
    if(add('rock',x,foot,z,size*1.2,size*.7,size,yaw)){
      solid(x,foot,z,size*.5,size*.4,size*.65,yaw);
      if(Math.abs(x-p.x)<110)sheltered.add(x,z,size*.52);
    }
  }
  // Low scree fans use spare outcrop instances. Keep the fragments below
  // wheel clearance, away from water and outside the protected road corridor.
  for(let i=0;i<10;i++){
    const key=id*701+i*19, z=start+3+194*randomAt(key,seed+508);
    const side=randomAt(key+1,seed+508)<.5?-1:1, distance=9.5+randomAt(key+2,seed+508)*6;
    const x=roadAt(z,seed).x+side*distance,river=riverChannelAt(z,seed);
    if(Math.abs(x-river.x)<river.halfWidth+5||tunnelAt(z,seed)||bridgeAt(z,seed).active)continue;
    const slope=Math.abs(terrainMeshHeight(x+1,z,seed)-terrainMeshHeight(x-1,z,seed))*.5;
    if(slope<.1&&randomAt(key+3,seed+508)<.7)continue;
    for(let n=0;n<3;n++){
      const k=key+4+n*4, pz=z+randomAt(k,seed+508)*4-2;
      const px=roadAt(pz,seed).x+side*(distance+randomAt(k+1,seed+508)*2-1);
      const size=.1+randomAt(k+2,seed+508)*.38;
      add('rock',px,terrainMeshHeight(px,pz,seed)-size*.11,pz,size,size*.28,size*.71,randomAt(k+3,seed+508)*6.28);
    }
  }
  // Broken bands of low, half-buried stone along the changing waterline.
  // Stay clear of the road and keep these smaller than the collision rocks.
  for(let i=0;i<22;i++){
    const key=id*317+i*13,z=start+randomAt(key,seed+623)*CHUNK_LENGTH;
    const side=randomAt(key+1,seed+623)<.5?-1:1;
    for(let n=0;n<3;n++){
      const k=key+2+n*3,pz=z+randomAt(k,seed+623)*3;
      if(pz>=start+CHUNK_LENGTH)continue;
      const river=riverChannelAt(pz,seed);
      const x=river.x+side*(river.halfWidth*.96+randomAt(k+1,seed+623)*2.1);
      if(Math.abs(x-roadAt(pz,seed).x)<12)continue;
      const size=.32+randomAt(k+2,seed+623)*.68;
      const y=terrainMeshHeight(x,pz,seed);
      if(y>river.y-.25&&y<river.y+.75)
        add('rock',x,y-size*.13,pz,size,size*.32,size*.78,side*n*1.7);
    }
  }
  // Road fringes carry most of the blade budget. The same patch signal
  // drives ground colour, so thinning the geometry exposes matching soil.
  const slope={x:0,z:0};
  for (let slot = 0; slot < 6620; slot++) {
    if (data.grass.length === INSTANCE_CAPACITY.grass * 7) break;
    // Sample the waterline after the primary road verge and before extra
    // verge and clearing passes. Preserve each candidate's random key.
    const i = slot < 4600 ? slot : slot < 4920 ? slot + 1700 : slot - 320;
    const key = i<4600 ? id * 65537 + i * 13 : id * 32771 + (i-4600)*13 + 734927;
    const z = start + Math.min(CHUNK_LENGTH - .001, randomAt(key,seed+311) * CHUNK_LENGTH);
    const p = roadAt(z,seed), river = riverChannelAt(z,seed);
    const side = randomAt(key+1,seed) < .5 ? -1 : 1;
    const verge = i < 3000 || (i>=4600 && i<5700), bank = (i >= 4400 && i < 4600) || i>=6300;
    const short=verge&&i%5===0;
    const width = short ? .84+randomAt(key+2,seed)*.55
      : verge ? 1.46 + randomAt(key+2,seed) * .96 : 2.5 + randomAt(key+2,seed) * 1.95;
    const radius = width * .7 + .08;
    const shoulder=verge ? roadShoulderWidth(z,seed,side) : 0;
    const offset = verge
      ? shoulder + .34 + radius * (1 + Math.abs(p.dx)) + randomAt(key+3,seed) ** 1.6 * (short?.69:5.5)
      : 9 + randomAt(key+3,seed) ** 2 * (i>=5700?25:78);
    const bankOffset=i>=6300?radius+.6+randomAt(key+3,seed)**2*6:5+randomAt(key+3,seed)*32;
    const x = bank ? river.x + side * (river.halfWidth + bankOffset) : p.x + side * offset;
    const shore = Math.abs(x - river.x) - river.halfWidth;
    if (shore < radius + .5) continue;
    const patch = smooth((grassCover(x,z,seed) - .19) / .45);
    const moisture = 1 - smooth(shore / 40);
    const shelter=sheltered.cover(x,z);
    // A finer layer breaks the broad habitat into overlapping mats. Short
    // volunteers reach into the gravel only where the full disk fits.
    const colony=landscapeNoise(x*.56,z*.39,seed+823);
    const chance = clamp((verge?.35:.29)+.84*patch+.25*moisture+.22*shelter+.91*(colony-.5));
    if (randomAt(key+4,seed) > chance) continue;
    const y = terrainMeshHeight(x,z,seed,slope);
    const gx=slope.x,gz=slope.z;
    const canopy = smooth((forestCover(x,z,seed,y) - .6) / .4);
    const growth = vegetationSlopeCover(Math.hypot(gx,gz)) * (1 - canopy * (verge ? .22 : .55));
    if (randomAt(key+5,seed) > growth || !vegetationClearOfRoad(x,z,radius,seed)) continue;
    const fern=randomAt(key+8,seed)<Math.max(.79*shelter,.68*smooth((moisture-.5)/.4));
    // Short growth near loose gravel grades into taller, variable meadow
    // patches. Preserve the wet bank and the fronds in shady sites.
    const height=vergeHeight(offset-shoulder,patch,moisture,.55*colony+.45*randomAt(key+6,seed),fern);
    // Shaded sites grow a narrower frond fan. Its aspect ratio also tells
    // the close shader which form to keep, without another instance buffer.
    if (add('grass', x, y, z, width, Math.min(height,width*.32), width*(fern?.82:1), randomAt(key+7,seed) * Math.PI * 2)) {
      grassSlope.push(gx,gz);
    }
  }
  for (let z = start + 10; z < start + 200; z += 25) {
    const p = roadAt(z, seed);
    for (const side of [-1, 1]) {
      const x = p.x + side * 5.7, y = terrainMeshHeight(x, z, seed);
      if (!bridgeAt(z, seed).active&&!tunnelAt(z,seed)&&railCoverage(z,seed,side)===0) {
        add('post', x, y, z, .1, .95, .12, p.heading);
        add('reflector', x, y + .655, z, .116, .23, .135, p.heading);
      }
    }
  }
  for (let z = start + 2.5; z < start + 200; z += 5) {
    const p = roadAt(z, seed), bridge = bridgeAt(z, seed).active;
    for (const side of [-1, 1]) {
      const coverage=railCoverage(z,seed,side);if(coverage===0)continue;
      const a=railPoint(z-2.5,seed,side),b=railPoint(z+2.5,seed,side);
      const ha=.89*railCoverage(z-2.5,seed,side)-.24,hb=.89*railCoverage(z+2.5,seed,side)-.24;
      const length=Math.hypot(b.x-a.x,5),yaw=Math.atan2(b.x-a.x,5);
      const x=(a.x+b.x)/2,y=(a.y+b.y+ha+hb)/2;
      // Face the corrugations toward traffic. Seat each post against the
      // back flange (45 mm) and terminate it below the top of the rail.
      const angle=side>0?yaw+Math.PI:yaw;
      if(add('rail',x,y,z,.15,.24,Math.hypot(length,b.y+hb-a.y-ha)+.02,angle))
        railPitch.push(side*Math.atan2(b.y+hb-a.y-ha,length));
      const dx=side*Math.cos(yaw),dz=-side*Math.sin(yaw);
      const px=x+.105*dx,pz=z+.105*dz;
      const base=surfaceHeight(px,pz,seed)-.08;
      if(y+.19>base)add('post',px,base,pz,.12,y+.19-base,.12,yaw);
      solid(x+.0525*dx,Math.min(a.y,b.y),z+.0525*dz,.1125,length/2+.01,.85*coverage,yaw,'metal');
    }
    if(bridge&&Math.round(z/5)%6===0){
      const c=Math.cos(p.heading),s=Math.sin(p.heading);let bottom=Infinity;
      for(const dx of [-2.4,0,2.4])for(const dz of [-1.4,0,1.4])bottom=Math.min(bottom,terrainMeshHeight(p.x+c*dx+s*dz,z-s*dx+c*dz,seed));
      bottom-=1.2;const top=p.y-1.05,height=top-bottom;
      if(height>.4){
        if(add('concrete',p.x,bottom,z,4.8,height,2.2,p.heading))solid(p.x,bottom,z,2.4,1.1,height,p.heading,'stone');
        if(add('concrete',p.x,bottom-.35,z,6,.7,3.4,p.heading))solid(p.x,bottom-.35,z,3,1.7,.7,p.heading,'stone');
        if(add('concrete',p.x,top-.35,z,8.8,.35,2.2,p.heading))solid(p.x,top-.35,z,4.4,1.1,.35,p.heading,'stone');
      }
    }
  }
  return { instances: Object.fromEntries(SCENERY_KINDS.map(kind => [kind, new Float32Array(data[kind])])) as Record<SceneryKind, Float32Array>, obstacles, grassSlope: new Float32Array(grassSlope), railPitch: new Float32Array(railPitch) };
}
