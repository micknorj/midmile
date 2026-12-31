import {bridgeAt,roadAt,riverChannelAt,smooth,tunnelAt,RAIL_OFFSET} from './road';
import {surfaceHeight} from './surface';
import {terrainMeshHeight} from './terrain-grid';
const cache=new Map<string,boolean>();

/** Scale a grass tuft from its rooted height distribution. Most ordinary
 * blade tips reach about half this scale. Stalks and fronds grow taller. */
export function vergeHeight(margin:number, cover:number, moisture:number, variation:number, fern:boolean){
  const shelter=smooth((margin-1.65)/2.25);
  const short=.14+.06*cover+.055*variation;
  const tall=.39+.18*cover+.16*variation+.085*moisture;
  return short+(tall*(fern?1.22:1)-short)*shelter;
}

// A soft falloff around individual trunks and boulders avoids square fern
// patches. Each query only considers footprints that intersect its cell.
export class Understorey {
  private cells=new Map<number,{x:number;z:number;inner:number;falloff:number}[]>();
  constructor(private readonly start:number){}
  add(x:number,z:number,radius:number){
    const reach=radius+3.2, inner=radius*radius;
    const bed={x,z,inner,falloff:1/(reach*reach-inner)};
    for(let i=Math.floor((x-reach)/5);i<=Math.floor((x+reach)/5);i++){
      for(let j=Math.floor((z-this.start-reach)/5);j<=Math.floor((z-this.start+reach)/5);j++){
        const key=i*64+j, cells=this.cells.get(key);
        if(cells)cells.push(bed);else this.cells.set(key,[bed]);
      }
    }
  }
  cover(x:number,z:number){
    const beds=this.cells.get(Math.floor(x/5)*64+Math.floor((z-this.start)/5));
    if(!beds)return 0;
    let cover=0;
    for(const b of beds){
      const d2=(x-b.x)**2+(z-b.z)**2;
      cover=Math.max(cover,1-smooth((d2-b.inner)*b.falloff));
    }
    return cover;
  }
}

function hazard(z:number,seed:number,side:number){
 const key=`${seed}:${z}:${side}`;if(cache.has(key))return cache.get(key)!;
 const p=roadAt(z,seed),bridge=bridgeAt(z,seed),river=riverChannelAt(z,seed),edge=p.x+side*14;
 const drop=p.y-terrainMeshHeight(edge,z,seed);
 const riverFacing=Math.sign(river.x-p.x)===side&&Math.abs(river.x-p.x)<river.halfWidth+25&&p.y-river.y>2;
 const value=!tunnelAt(z,seed)&&(bridge.active||drop>3.5||riverFacing);
 cache.set(key,value);if(cache.size>4096)cache.delete(cache.keys().next().value!);return value;
}
/** Extend real hazards into smooth terminals; used by beams, colliders and posts. */
export function railCoverage(z:number,seed:number,side:number){
 if(bridgeAt(z,seed).active)return 1;
 if(tunnelAt(z,seed))return 0;
 const station=Math.floor(z/5)*5;let proximity=Infinity;
 for(let d=-25;d<=25;d+=5)if(hazard(station+d,seed,side))proximity=Math.min(proximity,Math.abs(station+d-z));
 return proximity===Infinity?0:1-smooth((proximity-10)/15);
}
export function railPoint(z:number,seed:number,side:number){
 const p=roadAt(z,seed),offset=side*RAIL_OFFSET;
 // Match the rendered five-metre shoulder/deck interpolation exactly; blending
 // analytical pavement with terrain could leave small airborne post bases.
 const y=surfaceHeight(p.x+offset,z,seed)-.03;
 return {x:p.x+offset,z,y};
}
