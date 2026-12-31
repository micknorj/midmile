import {assetUrl} from '../assets';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TREE_KINDS, TREE_BANDS, GRASS_BANDS, bandIndex, type TreeKind } from './tree-config';
import { plantWind, vegetationMaterial, type WorldUniforms } from '../rendering/world-materials';
import { TREE_CARD_PROFILE } from './tree-card-profile';
import { FINITE_LIGHTS_FRAGMENT } from '../rendering/finite-lights';

export function loadTreeAtlas(maxTextureSize=2048) {
  const texture=new THREE.Texture(),request=new AbortController();
  let bitmap:ImageBitmap|undefined,cancelled=false,timedOut=false;
  let rejectPending!:(error:Error)=>void;
  const interrupted=new Promise<void>((_,reject)=>{rejectPending=reject;});
  const timeout=setTimeout(()=>{timedOut=true;request.abort();rejectPending(new Error('The forest artwork took too long to load. Please retry.'));},20000);
  // The atlas contains sRGB crown color and linear normal data in one sampler.
  // Decode only color in the shader. Direct bitmap upload preserves transparent
  // RGB padding and avoids a privacy-sensitive Canvas resize on small limits.
  texture.flipY=false;texture.colorSpace=THREE.NoColorSpace;texture.anisotropy=4;
  const ready=Promise.race([(async()=>{
    try{
      const response=await fetch(assetUrl('textures/tree-impostors.webp'),{signal:request.signal});
      if(!response.ok)throw new Error('Forest request failed');
      const scale=Math.min(1,maxTextureSize/2048),size=Math.floor(2048*scale);
      const decoded=await createImageBitmap(await response.blob(),{imageOrientation:'flipY',premultiplyAlpha:'none',colorSpaceConversion:'none',resizeWidth:size,resizeHeight:size,resizeQuality:'high'});
      if(cancelled||timedOut){decoded.close();throw new Error('Forest loading was interrupted.');}
      bitmap=decoded;texture.image=bitmap;texture.needsUpdate=true;
    }catch{
      throw new Error(cancelled?'Forest loading was interrupted.':timedOut?'The forest artwork took too long to load. Please retry.':'The forest artwork could not be loaded. Please retry.');
    }finally{clearTimeout(timeout);}
  })(),interrupted]);
  // Attach the rejection handler immediately; initialize awaits the original promise.
  void ready.catch(()=>{});
  return {texture,ready,cancel:()=>{cancelled=true;clearTimeout(timeout);request.abort();rejectPending(new Error('Forest loading was interrupted.'));bitmap?.close();bitmap=undefined;}};
}

// Original leaf/needle art, deterministic and shared by all nearby trees. The corner
// swatch keeps trunk/branch UVs opaque so one material can batch the entire tree.
export function foliageTexture() {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(1008, 0, 16, 16);
  let seed = 1729;
  const random = () => { seed = Math.imul(seed, 1664525) + 1013904223 | 0; return (seed >>> 0) / 4294967296; };
  ctx.scale(2,1.55);
  // Needle sprays grow from a common rib. The larger gaps between the
  // staggered twigs survive minification and break up the outer crown.
  const spray=(x:number,y:number,angle:number,length:number,spread:number)=>{
    ctx.save();ctx.translate(x,y);ctx.rotate(angle);
    ctx.strokeStyle='#8a9b80';ctx.lineWidth=2.6;
    ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(0,-length);ctx.stroke();
    for(let n=0;n<length/2.6;n++)for(const side of [-1,1]){
      const t=n*2.6/length,at=-length*t;
      const reach=spread*(.45+.55*random())*Math.sin(.18+t*2.87);
      const bright=130+Math.floor(83*random()+31*t);
      ctx.strokeStyle=`rgb(${bright},${bright+6},${bright-9})`;ctx.lineWidth=2.5;
      ctx.beginPath();ctx.moveTo(0,at);ctx.lineTo(side*reach,at-7-reach*.52);ctx.stroke();
    }
    ctx.restore();
  };
  spray(126,486,0,406,27);
  for(let b=0;b<26;b++){
    const side=b%2===0?1:-1,t=b/26;
    const y=477-t*344+random()*9,angle=side*(.74+random()*.43-.36*t);
    const length=(70+random()*20)*(1-.31*t);
    spray(126,y,angle,length,24);
    spray(126+Math.sin(angle)*length*.38,y-Math.cos(angle)*length*.38,
      angle-side*.54,length*.67,15);
  }
  for (let l = 0; l < 315; l++) {
    const x = 265 + random() * 235, y = 36 + random() * 463;
    const radius = Math.hypot((x-383)/115,(y-265)/222);
    const fade = Math.max(0,Math.min(1,(1-radius)*5));
    if (random() > fade) continue;
    ctx.save(); ctx.translate(x, y); ctx.rotate(random() * 6.28);
    const bright = 140 + (random() * 110 | 0);
    const gradient=ctx.createLinearGradient(-7,-12,7,12);
    gradient.addColorStop(0,`rgb(${bright},${bright},${bright-8})`);gradient.addColorStop(1,'#687063');
    ctx.fillStyle = gradient; ctx.beginPath(); ctx.ellipse(0, 0, 5 + random() * 5, 9 + random() * 7, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#bcc3a7'; ctx.lineWidth = .6; ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(0, 11);
    for(let v=-6;v<8;v+=4){ctx.moveTo(0,v);ctx.lineTo(-5,v-3);ctx.moveTo(0,v);ctx.lineTo(5,v-3);}
    ctx.stroke(); ctx.restore();
  }
  ctx.resetTransform();
  // An opaque bark strip gives trunks longitudinal fissures, lenticels and
  // broken highlights; it shares the canopy sampler and material batch.
  ctx.fillStyle='#c8b9a0';ctx.fillRect(0,850,1024,174);
  ctx.fillStyle='#e4e3d8';ctx.fillRect(512,850,512,174);
  for(let i=0;i<2300;i++){
    const x=random()*512,y=850+random()*174;
    ctx.fillStyle=`rgba(35,30,23,${.1+random()*.45})`;
    ctx.fillRect(x,y,1+random()*3,8+random()*55);
    if(i%3===0)ctx.fillRect(512+random()*512,y,4+random()*22,1+random()*2);
  }
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4; return texture;
}

function colorize(geometry: THREE.BufferGeometry, color: THREE.Color, bark = false) {
  const positions = geometry.getAttribute('position'), colors = new Float32Array(positions.count * 3);
  for (let i = 0; i < positions.count; i++) color.toArray(colors, i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (bark) {
    const birch=color.r>.4;
    const uv = geometry.getAttribute('uv'); for (let i = 0; i < uv.count; i++) uv.setXY(i, (birch?.51:.01)+uv.getX(i)*.48, .005+uv.getY(i)*.16);
  }
  return geometry;
}
export function treeGeometry(kind: TreeKind, middle = false) {
  const birch = kind === 'birch', broad = birch || kind === 'broadleaf', pine = kind === 'pine';
  const bark = new THREE.Color(birch ? 0xb8b6a1 : 0x897767);
  const green = new THREE.Color(broad ? (birch ? 0x9aa967 : 0x74884e) : pine ? 0x71834e : 0x56704e);
  const parts: THREE.BufferGeometry[] = [], fine: THREE.BufferGeometry[] = [];
  const cylinder = (a: THREE.Vector3, b: THREE.Vector3, bottom: number, top: number) => {
    const direction = b.clone().sub(a), centre = a.clone().add(b).multiplyScalar(.5);
    const trunk=bottom>.02;
    // Branch ends are buried in wood or needle sprays. An open, triangular
    // taper at middle distance keeps both forks and the full leaf silhouette
    // in the three shadow passes without drawing subpixel end caps.
    const sides=trunk?(middle?5:10):(middle?3:6);
    const geometry = new THREE.CylinderGeometry(top,bottom,direction.length(),sides,trunk?(middle?3:7):1,!trunk);
    const vertices=geometry.getAttribute('position');
    for(let i=0;i<vertices.count;i++) {
      const y=vertices.getY(i), x=vertices.getX(i),z=vertices.getZ(i);
      const rib=1+.075*Math.sin(Math.atan2(z,x)*7+y*21);
      // A flared foot extends into sloping ground. Narrow the upper bole,
      // especially on hardwoods with wider crown transforms.
      const taper=trunk?(y<-.49?1.1:broad&&!birch?.59:.78):1;
      vertices.setXYZ(i,x*rib*taper,trunk&&y<-.49?y-.038:y,z*rib*taper);
    }
    geometry.computeVertexNormals();
    geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),direction.normalize())).translate(centre.x,centre.y,centre.z);
    parts.push(colorize(geometry,bark,true));
  };
  cylinder(new THREE.Vector3(),new THREE.Vector3(.018,1,0),birch ? .023 : .035,.002);
  if(!middle)for(let root=0;root<5;root++){
    const angle=root*2.399;
    cylinder(new THREE.Vector3(0,.038,0),new THREE.Vector3(.12*Math.cos(angle),-.026,.12*Math.sin(angle)),.017,.003);
  }
  const rings = broad ? 4 : pine ? 6 : 11, branches = broad ? 5 : 6;
  for(let level = 0; level < rings; level++) for(let branch = 0; branch < branches; branch++) {
    const angle = branch * Math.PI * 2 / branches + level * 2.399;
    const y = broad ? (birch ? .38 + level * .13 : .46 + level * .1) : pine ? .46 + level * .095 : .16 + level * .079;
    const reach = (broad ? (birch ? .25 : .42) * Math.sin((level+1)/(rings+1)*Math.PI) : pine ? .34 * (1 - level*.12) : (1-y)*.53) * (.83 + .17*Math.sin(angle*3+level));
    const rise=(broad?.13:pine?.06:-.025)+.045*Math.sin(3.7*angle+level);
    const root = new THREE.Vector3(.01,y,0), end = new THREE.Vector3(Math.cos(angle)*reach,y+rise,Math.sin(angle)*reach);
    // Tiny mid-distance twigs project below a pixel. Retain the trunk/main forks;
    // leaf-card positions still follow the complete original branch layout.
    if (!middle || level < (broad ? 1 : 2)) cylinder(root,end,.012*(1-y),.002);
    // Include the outer spray on the middle proxy used by the shadow pass.
    const cards = middle ? 3 : (broad ? 12 : 9);
    for(let c = 0; c < cards; c++) {
      const t = middle&&c===2?.96:.28 + .7 * ((c * .6180339) % 1), twist = angle + c*2.399;
      const centre = root.clone().lerp(end,t); centre.x += Math.sin(c*4.1)*reach*.22; centre.z += Math.cos(c*2.7)*reach*.22;
      centre.y += (broad ? .075 : .03) * Math.sin(c*3.3);
      const width = (broad ? .23 : reach*.72)*(middle?1.15:1), height = (broad ? (birch ? .2 : .22) : .13)*(middle?1.1:1);
      const card = new THREE.PlaneGeometry(width,height,middle?1:2,1);
      const cp=card.getAttribute('position');
      if(!middle)for(let i=0;i<cp.count;i++) cp.setZ(i,-Math.abs(cp.getX(i)/width)*height*.3);
      card.rotateX(broad ? Math.sin(c*2.7)*.65 : -.3 + (c%3)*.3).rotateY(twist).translate(centre.x,centre.y,centre.z);
      // Flatten the lower sprays into tiers and cant their tips away from
      // the stem. Keep the radial envelope of the baked distant views.
      if(!broad){
        const taper=level/(rings-1);
        const thickness=(middle?.78:.56)+.22*taper+.12*Math.sin(2.7*angle+3*c);
        const slope=(pine?.28:-.24)+.32*taper+.12*Math.sin(angle+4.1*c);
        for(let i=0;i<cp.count;i++){
          const along=(cp.getX(i)-centre.x)*Math.cos(angle)+(cp.getZ(i)-centre.z)*Math.sin(angle);
          cp.setY(i,centre.y+(cp.getY(i)-centre.y)*thickness+along*slope);
        }
      }
      // Light the bough as a volume. Flat planes and uniformly sky-facing
      // normals both collapse the separation between lit and shaded branches.
      const normals=card.getAttribute('normal');
      for(let i=0;i<normals.count;i++){
        const lift=.35+.65*level/rings+(cp.getY(i)-centre.y)/height;
        const normal=new THREE.Vector3(cp.getX(i),lift*.23,cp.getZ(i)).normalize();
        normals.setXYZ(i,normal.x,normal.y,normal.z);
      }
      const uv = card.getAttribute('uv');
      for(let i = 0; i < uv.count; i++) uv.setXY(i, (broad ? .52 : .045) + uv.getX(i)*(broad ? .455 : .4), .22+uv.getY(i)*.75);
      const tint = green.clone().multiplyScalar(.43+.43*t+.44*level/rings);
      // Group the overlapping interior cards and individual leaves at the
      // end of the buffer. The first range keeps the skeleton, intervening
      // sprays and outer tips on every bough, even in the shadow pass.
      const overlap=middle?c===1:c===1||c===5||c===7||c===10;
      (overlap?fine:parts).push(colorize(card,tint));
      if(!middle) {
        // Individual folded leaves/needle fans occupy real volume close to the
        // road. Textured branch sprays fill the crown between these small forms.
        for(let leaf=0;leaf<(broad?4:3);leaf++) {
          const size=broad?.004:.006, length=broad?.012:.018;
          const shape=new THREE.BufferGeometry();
          const vertices=[-size,0,0, 0,length,.006, 0,0,-.004, 0,0,-.004, 0,length,.006, size,0,0];
          // Needles retain a folded V section; broad leaves retain their lower
          // diamond. Avoid allocating discarded subpixel faces for every fan.
          if(broad)vertices.push(-size,0,0,0,0,-.004,0,-length*.3,0,0,-length*.3,0,0,0,-.004,size,0,0);
          shape.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
          shape.setAttribute('uv',new THREE.Float32BufferAttribute(new Array(broad?12:6).fill([.992,.992]).flat(),2));
          shape.computeVertexNormals();shape.rotateX(leaf*1.7+c).rotateY(twist+leaf*2.399);
          shape.translate(centre.x+Math.sin(leaf*4+c)*width*.24,centre.y+Math.cos(leaf*3+c)*height*.22,centre.z+Math.cos(leaf*2+c)*width*.24);
          // Match indexed branch geometry before merging.
          shape.setIndex(Array.from({length:broad?12:6},(_,i)=>i));fine.push(colorize(shape,tint.clone().multiplyScalar(.95+leaf*.06)));
        }
      }
    }
  }
  const economyCount=parts.reduce((n,part)=>n+part.index!.count,0);
  parts.push(...fine);
  const geometry = mergeGeometries(parts)!; parts.forEach(part=>part.dispose());
  geometry.userData.economyCount=economyCount;
  geometry.computeBoundingBox(); geometry.scale(1,1/geometry.boundingBox!.max.y,1); geometry.computeBoundingSphere(); return geometry;
}

// Instance transforms remain fixed across origin shifts, unlike camera-relative
// coordinates. Apply the same growing habit to all tiers and their depth pass.
export function treeWind<T extends THREE.MeshStandardMaterial | THREE.MeshLambertMaterial | THREE.MeshDepthMaterial>(material:T,state:WorldUniforms){
  const tree=plantWind(material,state),compile=tree.onBeforeCompile,key=tree.customProgramCacheKey();
  tree.onBeforeCompile=(shader,renderer)=>{
    compile.call(tree,shader,renderer);
    shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`
      #ifdef USE_INSTANCING
        vec2 habit=fract(instanceMatrix[3].xz*vec2(.343,.573))-.5;
        float level=clamp(position.y,0.,1.);
        transformed.xz*=1.+habit.x*.26*level;
        transformed.xz+=habit*.095*level*level;
        #ifdef USE_COLOR
          float rtCanopyAO=mix(.66,1.13,smoothstep(.14,.97,level));
          vColor.rgb*=rtCanopyAO*(1.+habit.y*vec3(.43,.29,-.12));
        #endif
      #endif
      #include <project_vertex>
    `);
    // Preserve fine sprays in minified mips. Test the same filtered alpha
    // in the depth pass, leaving the opaque bark portion of the map intact.
    if(material.map instanceof THREE.CanvasTexture){
      shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
        #include <map_fragment>
        #ifdef USE_MAP
          vec2 rtTexel=fwidth(vMapUv)*vec2(textureSize(map,0));
          float rtMip=smoothstep(2.,30.,max(rtTexel.x,rtTexel.y));
          // Transparent canvas texels are black. Compensate for the lost
          // colour in filtered mips without changing the coverage test.
          diffuseColor.rgb/=mix(1.,max(diffuseColor.a,.34),.72*rtMip);
          diffuseColor.a=min(1.,diffuseColor.a*(1.+.36*rtMip));
        #endif
      `);
    }
  };
  tree.customProgramCacheKey=()=>key+'-tree-habit-3';
  return tree;
}

// Offline atlas: four original crown azimuths per species. Far instances
// use one silhouette envelope and choose their view in the vertex shader, preserving yaw.
export function impostorGeometry(kind: TreeKind) {
  // Conservative silhouette envelopes remove only empty atlas corners. All views
  // share the union bound, so azimuth blending cannot cut branches off.
  const {width,halfWidths:profile}=TREE_CARD_PROFILE[kind],positions:number[]=[],uv:number[]=[],indices:number[]=[],row=TREE_KINDS.indexOf(kind);
  for(let band=0;band<profile.length;band++)for(const side of [-1,1]){
    const y=band/(profile.length-1),x=profile[band]*side;positions.push(x*width,y,0);uv.push(.001+(x+.5)*.123,(3-row)*.25+.001+y*.248);
    if(band<profile.length-1&&side===-1){const i=band*2;indices.push(i,i+1,i+2,i+1,i+3,i+2);}
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geometry.setIndex(indices);geometry.computeVertexNormals();
  geometry.computeBoundingSphere(); return geometry;
}
export function impostorMaterial(texture: THREE.Texture, state: WorldUniforms) {
  const material = new THREE.MeshLambertMaterial({ color:0xd3d3a7, map:texture, alphaTest:.35, alphaToCoverage:true, side:THREE.DoubleSide });
  material.onBeforeCompile = shader => {
    shader.fragmentShader='uniform float rtDistantDetail;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      vec2 rtAtlasSize=vec2(textureSize(map,0)),rtAtlasDx=dFdx(vMapUv),rtAtlasDy=dFdy(vMapUv);
      float rtFootprint=max(length(rtAtlasDx*rtAtlasSize),length(rtAtlasDy*rtAtlasSize));
      float rtCrownCutoff=mix(.35,.18,smoothstep(2.0,24.0,rtFootprint));
      float rtLimit=min(1.0,32.0/max(1.0,rtFootprint));rtAtlasDx*=rtLimit;rtAtlasDy*=rtLimit;
      vec2 rtTile=vec2(.125,.25),rtTileStart=floor(vMapUv/rtTile)*rtTile;
      vec2 rtPadding=max(vec2(2.0),vec2(min(32.0,rtFootprint)*.6))/rtAtlasSize;
      vec2 rtCrownUv=clamp(vMapUv,rtTileStart+rtPadding,rtTileStart+rtTile-rtPadding);
      #ifdef USE_MAP
      vec4 rtCrownA=textureGrad(map,rtCrownUv,rtAtlasDx,rtAtlasDy),rtCrownB=rtCrownA;
      if(rtAtlasBlend>.001)rtCrownB=textureGrad(map,rtCrownUv+vec2(rtAtlasOffset,0.0),rtAtlasDx,rtAtlasDy);
      diffuseColor.a*=mix(rtCrownA.a,rtCrownB.a,rtAtlasBlend);
    #endif`);
    shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
      // Empty cutout pixels have already been discarded. Explicit gradients
      // retain correct mip selection after nonuniform alpha rejection.
      diffuseColor.rgb*=mix(sRGBTransferEOTF(rtCrownA).rgb,sRGBTransferEOTF(rtCrownB).rgb,rtAtlasBlend);
      vec3 rtCrownNormal=vec3(0.0,.45,.89);if(rtDistantDetail>.5)rtCrownNormal=textureGrad(map,rtCrownUv+vec2(.5,0.0),rtAtlasDx,rtAtlasDy).rgb*2.0-1.0;
      if(rtDistantDetail>1.5&&rtAtlasBlend>.001)rtCrownNormal=mix(rtCrownNormal,textureGrad(map,rtCrownUv+vec2(.5+rtAtlasOffset,0.0),rtAtlasDx,rtAtlasDy).rgb*2.0-1.0,rtAtlasBlend);
      vec3 rtFront=(vec4(vNormal,0.0)*viewMatrix).xyz;rtFront=normalize(vec3(rtFront.x,0.0,rtFront.z));
      vec3 rtRight=vec3(rtFront.z,0.0,-rtFront.x);
      normal=normalize(mat3(viewMatrix)*(rtRight*rtCrownNormal.x+vec3(0.0,rtCrownNormal.y,0.0)+rtFront*rtCrownNormal.z));
    `);
    // Footprint/cutoff declarations are inserted directly with the map code,
    // never by matching the whitespace of our own generated shader snippet.
    shader.vertexShader=shader.vertexShader.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
      #ifdef USE_INSTANCING
        vec3 rtCentre=(modelMatrix*instanceMatrix*vec4(0.0,0.0,0.0,1.0)).xyz;
        vec2 eye=normalize(cameraPosition.xz-rtCentre.xz+vec2(.0001));
        vec2 axis=normalize(instanceMatrix[2].xz);
        // Camera direction in tree-local coordinates. Share the basis with
        // the atlas and billboard instead of evaluating yaw three times.
        vec2 localEye=vec2(dot(eye,vec2(axis.y,-axis.x)),dot(eye,axis));
        objectNormal=vec3(localEye.x,0.0,localEye.y);
      #endif
    `);
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        float angle=mod(atan(localEye.x,localEye.y)+6.2831853,6.2831853);
        float rtView=angle/1.5707963;
        // Low samples one baked orientation at distance. The closer, fully
        // modelled crowns are unaffected by the atlas budget.
        if(rtTreeLimit<1500.)rtView=mod(floor(rtView+.5),4.);
        float rtFrame=floor(rtView);
        vMapUv.x+=rtFrame*.125;
        rtAtlasOffset=rtFrame<3.0?.125:-.375;
        rtAtlasBlend=smoothstep(.15,.85,fract(rtView));
        // Undo instance yaw; instanceMatrix restores the camera-facing plane.
        transformed.xz=position.x*vec2(localEye.y,-localEye.x);
      #endif
    `);
  };
  material.name='Distant forest';
  material.customProgramCacheKey = () => 'midmile-tree-impostor-normal-8';
  const faded=plantFade(treeWind(material,state),state,2),compile=faded.onBeforeCompile;
  faded.onBeforeCompile=(shader,renderer)=>{
    compile.call(faded,shader,renderer);
    // Far coverage starts beyond 185m from the camera on every preset. Both
    // finite headlights stop at125m, so their cookie/BRDF work has zero effect
    // here. Keep moon/sky illumination and all near/mid headlight interactions.
    shader.fragmentShader=shader.fragmentShader.replace('#include <lights_fragment_begin>',FINITE_LIGHTS_FRAGMENT.replace('#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )','#if 0 // midmile distant headlight exclusion'));
    shader.fragmentShader=shader.fragmentShader.replace('#include <alphatest_fragment>',THREE.ShaderChunk.alphatest_fragment.replaceAll('alphaTest','rtCrownCutoff'));
  };
  return vegetationMaterial(faded,state,'atlas');
}

/** Overlap adjacent LODs and preserve coverage on both MSAA and FXAA targets. */
export function plantFade<T extends THREE.MeshStandardMaterial|THREE.MeshLambertMaterial>(material:T, state: WorldUniforms, tier: 0|1|2, grass=false) {
  material.alphaToCoverage=true;
  const budget=grass?state.grassDetail:state.treeDetail;
  const bands=grass
    ? GRASS_BANDS.map(b=>new THREE.Vector4(b.hero,b.limit-b.farFade,b.nearFade,b.farFade))
    : TREE_BANDS.map(b=>new THREE.Vector4(b.hero,b.middle,b.nearFade,b.farFade));
  const band={get value(){return bands[bandIndex(budget.value)];}};
  const limit={get value(){return TREE_BANDS[bandIndex(budget.value)].limit;}};
  const previous=material.onBeforeCompile, key=material.customProgramCacheKey();
  material.onBeforeCompile=(shader,renderer)=>{
    previous.call(material,shader,renderer);
    shader.uniforms.rtPlantBand=band;shader.uniforms.rtTreeLimit=limit;shader.uniforms.rtDistantDetail=state.distantDetail;
    shader.uniforms.rtLodScale=state.lodScale;
    // Separate scalars fit unused components of Three's varyings on LibreWolf.
    // A new vec4 exceeds its eight-vector packing budget. The middle tier encodes
    // its two non-overlapping transitions in one signed scalar.
    const atlas=tier===2?'varying float rtAtlasOffset; varying float rtAtlasBlend;':'';
    const samples=renderer.getContext().getContextAttributes()?.antialias;
    shader.uniforms.rtSampleCoverage={get value(){
      const target=renderer.getRenderTarget();
      return target?target.samples>0:!!samples;
    }};
    if(grass&&tier===0)shader.vertexShader='attribute float form; attribute vec4 bladeProfile;\n'+shader.vertexShader;
    shader.vertexShader=`varying float rtPlantFade; ${atlas} uniform float rtLodScale; uniform vec4 rtPlantBand; uniform float rtTreeLimit;\n${shader.vertexShader}`;
    shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`
      #ifdef USE_INSTANCING
        vec3 rtBase=(modelMatrix*instanceMatrix*vec4(0.0,0.0,0.0,1.0)).xyz;
        float rtTreeDistance=length(cameraPosition.xz-rtBase.xz),rtTreeHeight=length(instanceMatrix[1].xyz);
        float rtHero=${grass?'rtPlantBand.x':'rtPlantBand.x*clamp(rtTreeHeight*3.4*rtLodScale,35.0,70.0)'};
        float rtReach=${grass?'rtPlantBand.y':'max(156.,rtPlantBand.y*clamp(rtTreeHeight*18.0*rtLodScale,240.0,420.0))'};
        float rtNearFade=smoothstep(rtHero,rtHero+rtPlantBand.z,rtTreeDistance),rtFarFade=smoothstep(rtReach,rtReach+rtPlantBand.w,rtTreeDistance);
        rtPlantFade=${tier===0?'1.-rtNearFade':tier===1?'min(rtNearFade,1.-rtFarFade)':'rtFarFade'};
        rtPlantFade=min(1.,rtPlantFade*1.8);
        ${tier===2?'rtPlantFade*=1.-smoothstep(rtTreeLimit*.76,rtTreeLimit,rtTreeDistance);':''}
        ${grass&&tier===1?`
        // Keep short, dense growth between the individual roadside blades.
        // The same rooted cards rise into the middle distance without a cut.
        float pasture=fract(dot(instanceMatrix[3].xz,vec2(.187,.591)));
        // Leave the closest metres to the real bent blades. Grow the
        // supporting cards in from the ground, hiding the transverse edge.
        float onset=smoothstep(2.8,min(13.,rtHero*.35),rtTreeDistance);
        float understory=mix(.27,.64,pasture)*onset;
        float rise=mix(understory,1.,rtNearFade);
        transformed.y=(transformed.y+.07)*rise-.07;
        transformed.xz*=mix(.95,1.,rtNearFade);
        rtPlantFade=max(rtPlantFade,(1.-rtNearFade)*smoothstep(0.,.65,onset));
        `:''}
        ${grass&&tier===0?`
        // Instance dimensions and the chunk-local position remain stable
        // through origin shifts. Wide moist-bank clumps favour ferns.
        float site=fract(dot(instanceMatrix[3].xz,vec2(.387,.591)));
        float width=length(instanceMatrix[0].xyz);
        // Compensate only the blade edges for subpixel coverage. The
        // centreline, rooting disk and bent wind path remain stationary.
        float shortGrowth=1.-smoothstep(.1,.25,rtTreeHeight/width);
        float coverage=mix(clamp(1.57/width,.53,1.05),1.48,smoothstep(8.,max(20.,rtHero),rtTreeDistance));
        transformed.xz+=bladeProfile.zw*(coverage-1.)-bladeProfile.xy*(.37*shortGrowth);
        bool understorey=length(instanceMatrix[2].xyz)<width*.9;
        float species=understorey?1.:site<.071&&width<2.?2.:site>mix(.97,.75,smoothstep(1.8,3.,width))?1.:0.;
        // Break up repeated broad leaves while keeping the existing blades.
        if(form>2.5)transformed*=smoothstep(.24,.74,site)*(1.-.45*smoothstep(1.6,3.,width));
        else if(form>.5&&form!=species)transformed=vec3(0.);
        float straw=smoothstep(.57,.96,site)*smoothstep(.23,.8,position.y);
        vColor.rgb*=mix(vec3(.86,.95,.87),vec3(1.72,1.03,.91),straw);
        if(understorey)vColor.rgb*=vec3(.77,.97,.90);
        `:''}
      #endif
      #include <project_vertex>
      // Preparation/culling margins retain both representations around a band.
      // Fully faded instances need no rasterization or repeated fragment work.
      if(rtPlantFade<=0.)gl_Position=vec4(2.0,2.0,2.0,1.0);
    `);
    shader.fragmentShader=`uniform bool rtSampleCoverage; varying float rtPlantFade; ${atlas}\n${shader.fragmentShader}`;
    shader.fragmentShader=shader.fragmentShader.replace('#include <alphatest_fragment>',`
      #include <alphatest_fragment>
      // A fixed screen-space threshold stays still on pause. Only the fade
      // bands need this fallback on unsampled HDR targets.
      if(!rtSampleCoverage && (rtPlantFade<1. || diffuseColor.a<1.)){
        float threshold=fract(52.982*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
        if(diffuseColor.a*rtPlantFade<=threshold)discard;
      }
    `).replace('#include <opaque_fragment>',
      '#include <opaque_fragment>\ngl_FragColor.a*=rtPlantFade;');
  };
  material.customProgramCacheKey=()=>`${key}-fade-${grass?'grass':'tree'}-${tier}-vertex-3`;return material;
}
