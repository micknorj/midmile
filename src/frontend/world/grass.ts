import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import type {Detail} from '../rendering/graphics';
import {randomAt} from './road';

const crowns = 8;
const layers = { Low: 2, Medium: 8, High: 15 };

// The same rooted blades have two index ranges. Low and Medium skip one
// bend segment without moving a tip or changing any instance transforms.
export function setGrassDetail(geometry: THREE.BufferGeometry, detail: Detail) {
  if (detail === 'Ultra' || detail === 'High') {
    geometry.setDrawRange(0, detail === 'Ultra' ? geometry.userData.fineCount : geometry.userData.highCount);
  } else {
    geometry.setDrawRange(geometry.userData.fineCount, layers[detail] * crowns * 9);
  }
}

export function grassTuft() {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [], coarse: number[] = [];
  const profile: number[] = [];
  for (let blade = 0; blade < crowns * layers.High; blade++) {
    const crown = blade % crowns;
    const layer = Math.floor(blade / crowns);
    // The denser levels interleave a second row of roots in the open
    // spaces between the first crowns instead of thickening every clump.
    const angle = crown * 2.39996 + Math.floor(layer/3)*1.16 + (randomAt(blade,697)-.5)*.34;
    const r = (.34+.067*randomAt(blade,699)) * Math.sqrt((crown + .5) / crowns);
    const ox = Math.cos(angle) * r, oz = Math.sin(angle) * r;
    const yaw = angle + layer * 2.39996 + randomAt(blade, 701) * .7;
    const dx = Math.cos(yaw), dz = Math.sin(yaw);
    const herb = layer === 3;
    const seedHead = layer === layers.High - 1 && crown % 2 === 0;
    const short = layer>=11 && layer<14;
    const height = seedHead ? .93 + randomAt(blade,703)*.24
      : short ? .31+.4*randomAt(blade,703)
      : ((herb ? .29 : .525) + .64 * randomAt(blade,703)) * (1 - r * .3);
    const bend = seedHead ? .037 + .036 * randomAt(blade,705) : .053 + .13 * randomAt(blade,705);
    const width = (seedHead ? .002 : herb ? .012 : .006) + (seedHead ? .001 : .004) * randomAt(blade,709);
    const straw = seedHead ? .73 : randomAt(blade,711) ** 6;
    const curl = seedHead ? 0 : .08+.48*randomAt(blade,713);
    const twist = (randomAt(blade,719)-.5)*1.1;
    const index = positions.length / 3;
    const vertex = (t: number, side: number) => {
      const reach = .014 + bend * (.28*t + .72*t*t);
      const edge = width * side * (1 - t*t * (seedHead ? .3 : .82));
      const w = yaw + twist*t;
      const y = height * (t + curl*t*t*(1.5-2*t)) - .055;
      const wx=Math.sin(w)*edge,wz=-Math.cos(w)*edge;
      // Keep the root and the centreline fixed as the two edges widen at
      // distance. Short roadside blades bend less than deep meadow growth.
      const i=positions.length/3;
      positions.push(ox + dx*reach + wx, y, oz + dz*reach + wz);
      profile[4*i]=seedHead?0:dx*(reach-.014);
      profile[4*i+1]=seedHead?0:dz*(reach-.014);
      profile[4*i+2]=wx;profile[4*i+3]=wz;
      const lit = t*(1.32-.32*t);
      // The first ring sits about a quarter of the visible height above
      // the buried base. Bake the root shade into that interval.
      const ao=.29+.71*THREE.MathUtils.smoothstep(t,0,.34);
      colors.push(ao*(.016+(.086+straw*.17)*lit),ao*(.032+(.154+straw*.03)*lit),ao*(.009+(.037+straw*.04)*lit));
    };
    const knee = seedHead ? .76 : .64;
    vertex(0,-1); vertex(0,1); vertex(.34,-1); vertex(.34,1);
    vertex(knee,-1); vertex(knee,1);
    if(curl>.28){vertex(.85,-1);vertex(.85,1);}
    const tip=positions.length/3;
    vertex(1,0);
    for(let i=index;i<tip-2;i+=2)indices.push(i,i+1,i+2, i+1,i+3,i+2);
    indices.push(tip-2,tip-1,tip);
    if(layer<layers.Medium)coarse.push(index,index+1,index+2, index+1,index+3,index+2, index+2,index+3,tip);
    if(seedHead){
      // Each panicle starts on the actual linear top segment of its stalk.
      for(let n=0;n<4;n++){
        const at=positions.length/3,t=.78+n*.05;
        const reach=.014+bend*(.28*t+.72*(knee*knee+(1+knee)*(t-knee)));
        const x=ox+dx*reach,z=oz+dz*reach,y=t*height-.055,side=n%2?.007:-.007;
        positions.push(x,y,z,x+dx*.003,y+.024,z+dz*.003,
          x+dx*.008+dz*side,y+.045,z+dz*.008-dx*side);
        colors.push(.18,.15,.055,.29,.24,.095,.38,.32,.14);
        indices.push(at,at+1,at+2);
      }
    }
  }
  // High adds a small fan of pinnate fronds or a flowering spike.
  // Plant selection happens per instance, keeping a single draw.
  const frondStart=positions.length/3;
  for(let j=0;j<4;j++){
    const yaw=j*2.4, dx=Math.cos(yaw),dz=Math.sin(yaw);
    const leaf=(t:number,side:number,reach:number)=>{
      const r=t*.28;
      positions.push(dx*r+dz*side*reach, (t<.5?1.33*t:.665+.51*(t-.5))-.04, dz*r-dx*side*reach);
      colors.push(.031+.11*t,.042+.15*t,.018+.055*t);
    };
    let at=positions.length/3;
    leaf(0,-1,.004);leaf(0,1,.004);
    leaf(.5,-1,.003);leaf(.5,1,.003);leaf(1,0,0);
    indices.push(at,at+1,at+2,at+1,at+3,at+2,at+2,at+3,at+4);
    for(let n=0;n<4;n++)for(const side of [-1,1]){
      const t=.18+n*.17;
      at=positions.length/3;
      leaf(t,0,0);leaf(t+.125,0,0);leaf(t+.21,side,.115*(1.-t*.67));
      indices.push(at,at+1,at+2);
    }
  }
  const bloomStart=positions.length/3;
  for(let j=0;j<3;j++){
    const at=positions.length/3,x=.135*Math.cos(j*2.4),z=.135*Math.sin(j*2.4),h=1.04+j*.145;
    positions.push(0,-.05,0,x-.003,h,z,x+.003,h,z);
    colors.push(.05,.08,.02,.13,.24,.035,.13,.24,.035);
    indices.push(at,at+1,at+2);
    for(let petal=0;petal<5;petal++){
      const a=petal*Math.PI*.4,k=positions.length/3;
      positions.push(x,h,z,x+.025*Math.cos(a),h+.052,z+.025*Math.sin(a),
        x+.025*Math.cos(a+1.05),h+.052,z+.025*Math.sin(a+1.05));
      colors.push(.5,.31,.065,.72,.68,.49,.63,.65,.49);
      indices.push(k,k+1,k+2);
    }
  }
  const highCount=indices.length,rosetteStart=positions.length/3;
  // Broad folded leaves fill the lower storey of the verge. Use the
  // tuft's own instance transform, wind and fade for a continuous handoff.
  for(let j=0;j<9;j++){
    const angle=j*2.39996,dx=Math.cos(angle),dz=Math.sin(angle);
    const reach=.16+.19*randomAt(j,727),height=.15+.2*randomAt(j,733);
    const at=positions.length/3;
    for(const [r,y,side] of [[0,-.04,0],[.62,.8,-.022],[.65,1,0],[.62,.8,.022],[1,.62,0]]){
      positions.push(dx*r*reach+dz*side,height*y,dz*r*reach-dx*side);
      colors.push(.027+.095*y,.035+.127*y,.013+.042*y);
    }
    indices.push(at,at+1,at+2,at,at+2,at+3,at+1,at+4,at+2,at+2,at+4,at+3);
  }
  const form=new Float32Array(positions.length/3);
  form.fill(1,frondStart,bloomStart);form.fill(2,bloomStart,rosetteStart);form.fill(3,rosetteStart);
  const geometry = new THREE.BufferGeometry();
  const bladeProfile=new Float32Array(form.length*4);
  profile.forEach((value,index)=>{bladeProfile[index]=value;});
  geometry.setAttribute('bladeProfile',new THREE.BufferAttribute(bladeProfile,4));
  geometry.userData.highCount=highCount;
  geometry.userData.fineCount=indices.length;
  geometry.setAttribute('form',new THREE.BufferAttribute(form,1));
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices.concat(coarse));
  geometry.computeVertexNormals();
  setGrassDetail(geometry, 'Medium');
  return geometry;
}

// Crossed, bent cards take over once individual blades are subpixel.
export function grassCards() {
  const parts = [0, Math.PI / 2, Math.PI*.24, -Math.PI*.36].map((angle,i) => {
    const short=i>=2;
    const card = short ? new THREE.PlaneGeometry(.72,.57,1,1).translate(0,.23,i===2?.21:-.23)
      : new THREE.PlaneGeometry(.94,.94,2,1).translate(0,.4,0);
    const p = card.getAttribute('position');
    for (let j=0;j<p.count;j++) p.setZ(j,p.getZ(j)+Math.abs(p.getX(j))*.18);
    card.rotateY(angle);
    card.computeVertexNormals();
    return card;
  });
  const geometry = mergeGeometries(parts)!;
  parts.forEach(part => part.dispose());
  return geometry;
}

export function grassArtwork() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const pigment = ctx.createLinearGradient(0,256,0,0);
  pigment.addColorStop(0,'#182214');
  pigment.addColorStop(.28,'#43522b');
  pigment.addColorStop(.60,'#586b39');
  pigment.addColorStop(1,'#9f9b61');
  ctx.fillStyle = pigment;
  for (let i = 0; i < 105; i++) {
    const crown=Math.floor(i/5);
    const x=16+(crown*.6180339%1)*226+14*(randomAt(i,739)-.5);
    const tip=13+randomAt(crown,742)*95+randomAt(i,743)*53;
    const bend=(randomAt(i,751)-.5)*78, width=1.55+randomAt(i,757)*1.9;
    ctx.fillStyle=i%16===0?'#887d4a':pigment;
    ctx.globalAlpha=.66+.34*randomAt(i,761);
    ctx.beginPath();
    ctx.moveTo(x - width,256);
    ctx.bezierCurveTo(x-width,154,x+bend*.35-width,tip-11,x+bend,tip);
    ctx.bezierCurveTo(x+bend*.35+width,tip-3,x+width,154,x+width,256);
    ctx.closePath();
    ctx.fill();
  }
  const art = new THREE.CanvasTexture(canvas);
  art.colorSpace = THREE.SRGBColorSpace;
  art.anisotropy = 4;
  return art;
}
