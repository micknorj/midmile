import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import type {Detail} from '../rendering/graphics';
import {randomAt} from './road';

const crowns = 8;
const layers = { Low: 3, Medium: 8, High: 10 };

// One indexed tuft serves every preset. Each successive layer adds another
// blade to every crown, keeping the footprint and growth centres unchanged.
export function setGrassDetail(geometry: THREE.BufferGeometry, detail: Detail) {
  const count=detail==='Ultra'?geometry.index!.count:detail==='High'?geometry.userData.highCount:layers[detail]*crowns*9;
  geometry.setDrawRange(0,count);
}

export function grassTuft() {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  for (let blade = 0; blade < crowns * layers.High; blade++) {
    const crown = blade % crowns, angle = crown * 2.39996;
    const r = .34 * Math.sqrt((crown + .5) / crowns);
    const ox = Math.cos(angle) * r, oz = Math.sin(angle) * r;
    const yaw = angle + Math.floor(blade / crowns) * 2.39996 + randomAt(blade, 701) * .7;
    const dx = Math.cos(yaw), dz = Math.sin(yaw);
    const herb = blade>=crowns*3 && blade<crowns*4;
    const seedHead = blade >= crowns * layers.Medium;
    const height = seedHead ? .89 + randomAt(blade,703)*.32
      : ((herb?.36:.53) + .47 * randomAt(blade, 703)) * (1 - r * .36);
    const bend = .055 + (seedHead?.05:.133) * randomAt(blade, 705);
    const width = (herb?.016:.006) + .006 * randomAt(blade, 709);
    const straw = seedHead ? .65 : randomAt(blade, 711) ** 5;
    const index = positions.length / 3;
    const vertex = (t: number, side: number) => {
      const reach = .033 + bend * t * t;
      const edge = width * side * (1 - t * .66);
      positions.push(ox + dx * reach + dz * edge, t * height - .07, oz + dz * reach - dx * edge);
      // Self-occlusion at the base, with occasional sun-dried tips.
      colors.push(.029 + (.137 + straw * .15) * t, .036 + (.163 + straw * .055) * t, .016 + (.056 + straw * .035) * t);
    };
    const knee=seedHead?.76:.58;
    vertex(0,-1); vertex(0,1); vertex(knee,-1); vertex(knee,1); vertex(1,0);
    indices.push(index,index+1,index+2, index+1,index+3,index+2, index+2,index+3,index+4);
  }
  // High adds a small fan of pinnate fronds or a flowering spike.
  // Plant selection happens per instance, keeping a single draw.
  const frondStart=positions.length/3;
  for(let j=0;j<4;j++){
    const yaw=j*2.4, dx=Math.cos(yaw),dz=Math.sin(yaw);
    const leaf=(t:number,side:number,reach:number)=>{
      const r=t*.28;
      positions.push(dx*r+dz*side*reach, 1.74*t-.82*t*t-.04, dz*r-dx*side*reach);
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
      colors.push(.72,.38,.05,.84,.81,.68,.84,.81,.68);
      indices.push(k,k+1,k+2);
    }
  }
  const highCount=indices.length,rosetteStart=positions.length/3;
  // Broad folded leaves fill the lower storey of the verge. Use the
  // tuft's own instance transform, wind and fade for a continuous handoff.
  for(let j=0;j<9;j++){
    const angle=j*2.39996,dx=Math.cos(angle),dz=Math.sin(angle);
    const reach=.16+.19*randomAt(j,727),height=.22+.32*randomAt(j,733);
    const at=positions.length/3;
    for(const [r,y,side] of [[0,-.04,0],[.62,.8,-.041],[.65,1,0],[.62,.8,.041],[1,.62,0]]){
      positions.push(dx*r*reach+dz*side,height*y,dz*r*reach-dx*side);
      colors.push(.027+.095*y,.035+.127*y,.013+.042*y);
    }
    indices.push(at,at+1,at+2,at,at+2,at+3,at+1,at+4,at+2,at+2,at+4,at+3);
  }
  const form=new Float32Array(positions.length/3);
  form.fill(1,frondStart,bloomStart);form.fill(2,bloomStart,rosetteStart);form.fill(3,rosetteStart);
  const geometry = new THREE.BufferGeometry();
  geometry.userData.highCount=highCount;
  geometry.setAttribute('form',new THREE.BufferAttribute(form,1));
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  setGrassDetail(geometry, 'Medium');
  return geometry;
}

// Crossed, bent cards take over once individual blades are subpixel.
export function grassCards() {
  const parts = [0, Math.PI / 2].map(angle => {
    const card = new THREE.PlaneGeometry(.94,.94,2,1).translate(0,.4,0), p = card.getAttribute('position');
    for (let i = 0; i < p.count; i++) p.setZ(i,Math.abs(p.getX(i)) * .18);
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
  pigment.addColorStop(0,'#383c1d');
  pigment.addColorStop(.6,'#66744a');
  pigment.addColorStop(1,'#919568');
  ctx.fillStyle = pigment;
  for (let i = 0; i < 62; i++) {
    const x = 25 + ((i % 11) * .6180339 % 1) * 215, tip = 12 + (i*.754877 % 1) * 110;
    const bend = Math.sin(i * 2.399) * 37, width = 2.25 + i % 4 * .66;
    ctx.beginPath();
    ctx.moveTo(x - width,256);
    ctx.quadraticCurveTo(x - width,120,x + bend,tip);
    ctx.quadraticCurveTo(x + width,135,x + width,256);
    ctx.closePath();
    ctx.fill();
  }
  const art = new THREE.CanvasTexture(canvas);
  art.colorSpace = THREE.SRGBColorSpace;
  art.anisotropy = 4;
  return art;
}
