import * as THREE from 'three';
import {mergeGeometries,mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js';
import { grassArtwork, grassCards, grassTuft, setGrassDetail } from './grass';
import type { Detail } from '../rendering/graphics';
import { INSTANCE_CAPACITY, SCENERY_KINDS, type SceneryData, type SceneryKind } from './scenery';
import { plantWind, surfaceMaterial, vegetationMaterial, WorldUniforms } from '../rendering/world-materials';
import { TREE_KINDS, TREE_BANDS, GRASS_BANDS, bandIndex, treeHeroDistance, treeMiddleDistance, type TreeKind } from './tree-config';
import { plantClusters,type PlantCluster } from './spatial';
import { foliageTexture, treeGeometry, treeWind, impostorGeometry, impostorMaterial, loadTreeAtlas, plantFade } from './tree-assets';
import type { SurfaceTextures } from '../rendering/surface-textures';
const PLANT_KINDS=[...TREE_KINDS,'rock','grass'] as const;
type PlantKind=typeof PLANT_KINDS[number];

function rock() {
  const geometry = new THREE.IcosahedronGeometry(.6, 2), position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const ridge = 1 + .17 * Math.sin(x * 11 + z * 7) + .1 * Math.cos(y * 13 - x * 5);
    position.setXYZ(i, x * ridge, Math.max(.015, y * ridge + .36), z * ridge);
  }
  geometry.deleteAttribute('normal');geometry.deleteAttribute('uv');
  const smooth=mergeVertices(geometry,.0001);geometry.dispose();smooth.computeVertexNormals();return smooth;
}
// A dark collar and paired lenses follow the post around bends, batched
// together so a delineator still costs a single reflector instance.
function delineator() {
  const collar=new THREE.BoxGeometry(1,1,1).translate(0,.5,0);
  const back=new THREE.BoxGeometry(.7,.63,.06).translate(0,.5,-.53);
  const front=new THREE.BoxGeometry(.7,.63,.06).translate(0,.5,.53);
  const parts=[collar,back,front];
  parts.forEach((part,i)=>{
    const tint=new THREE.Color([0x212225,0xe03b22,0xf7edd6][i]);
    const data=new Float32Array(part.getAttribute('position').count*3);
    for(let j=0;j<data.length;j+=3)tint.toArray(data,j);
    part.setAttribute('color',new THREE.BufferAttribute(data,3));
  });
  const geometry=mergeGeometries(parts)!;
  parts.forEach(part=>part.dispose());
  return geometry;
}
function guardrail() {
  const shape=new THREE.Shape();
  const points=[[-.2,0],[.4,.22],[-.15,.5],[.4,.78],[-.2,1],[-.3,.95],[.25,.78],[-.3,.5],[.25,.22],[-.3,.05]];
  points.forEach(([x,y],i)=>i?shape.lineTo(x,y):shape.moveTo(x,y));shape.closePath();
  return new THREE.ExtrudeGeometry(shape,{depth:1,bevelEnabled:false}).translate(0,0,-.5);
}
export class SceneryAssets {
  readonly box = new THREE.BoxGeometry(1, 1, 1).translate(0, .5, 0);
  readonly geometries: Record<SceneryKind, THREE.BufferGeometry>;
  readonly farTrees = Object.fromEntries(TREE_KINDS.map(kind => [kind, impostorGeometry(kind) as THREE.BufferGeometry])) as Record<TreeKind, THREE.BufferGeometry>;
  readonly middleTrees = Object.fromEntries(TREE_KINDS.map(kind => [kind, treeGeometry(kind, true)])) as Record<TreeKind, THREE.BufferGeometry>;
  readonly foliage = foliageTexture();
  private atlasResource:ReturnType<typeof loadTreeAtlas>;
  readonly atlas:THREE.Texture;
  readonly ready:Promise<void>;
  readonly impostors: THREE.MeshLambertMaterial;
  readonly materials: Record<SceneryKind, THREE.MeshStandardMaterial>;
  readonly middleMaterials: Record<TreeKind, THREE.MeshStandardMaterial|THREE.MeshLambertMaterial>;
  readonly middleGrass=grassCards();
  setDetail(trees: Detail, grass: Detail) {
    setGrassDetail(this.geometries.grass, grass);
    for(const kind of TREE_KINDS) for(const geometry of [this.geometries[kind],this.middleTrees[kind]]){
      const count=trees==='Low'||trees==='Medium'?geometry.userData.economyCount:geometry.index!.count;
      geometry.setDrawRange(0,count);
    }
  }
  readonly grassArt=grassArtwork();
  readonly middleGrassMaterial:THREE.MeshStandardMaterial;
  readonly plantDepth: THREE.MeshDepthMaterial;
  // WebGLShadowMap copies map, alphaTest and side from the proxy's visible
  // material onto its custom depth material on every light pass.
  readonly shadowMaterial = new THREE.MeshBasicMaterial({
    colorWrite:false,depthWrite:false,map:this.foliage,alphaTest:.35,side:THREE.DoubleSide
  });
  readonly rockShadowMaterial = new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:false});
  constructor(readonly state = new WorldUniforms(), textures?: SurfaceTextures, diffuseMiddle=true,maxTextureSize=2048) {

    this.atlasResource=loadTreeAtlas(maxTextureSize);this.atlas=this.atlasResource.texture;this.ready=this.atlasResource.ready;
    this.impostors = impostorMaterial(this.atlas, state);
    this.geometries = {
      ...Object.fromEntries(TREE_KINDS.map(kind => [kind, treeGeometry(kind)])) as Record<TreeKind, THREE.BufferGeometry>, rock: rock(), grass: grassTuft(),
      post: this.box, reflector: delineator(), rail: guardrail(), concrete: this.box,
    };
    const colors: Record<SceneryKind, number> = { conifer: 0xffffff, pine: 0xffffff, broadleaf: 0xffffff, birch: 0xffffff, rock: 0x555a5b, grass: 0x3e5240, post: 0x9c9e92, reflector: 0xdbddbc, rail: 0x81898e, concrete: 0x777c80 };
    this.materials = Object.fromEntries(SCENERY_KINDS.map(kind => {
      const tree = TREE_KINDS.includes(kind as TreeKind);
      return [kind, new THREE.MeshStandardMaterial({ color: colors[kind], roughness: kind === 'reflector' ? .3 : .95, vertexColors: tree, map: tree ? this.foliage : null, alphaTest: tree ? .35 : 0, alphaToCoverage: tree, side: tree || kind === 'grass' ? THREE.DoubleSide : THREE.FrontSide })];
    })) as Record<SceneryKind, THREE.MeshStandardMaterial>;
    this.materials.rail.color.setHex(0xa0a2a1);
    this.materials.rail.metalness=.52;this.materials.rail.roughness=.52;
    surfaceMaterial(this.materials.rail,'rail',state);
    this.materials.reflector.vertexColors=true;
    this.materials.reflector.color.set(0xffffff);
    surfaceMaterial(this.materials.reflector,'reflector',state);
    this.materials.grass.vertexColors=true;this.materials.grass.color.set(0xffffff);
    // At this projected size the rough foliage's specular/environment response
    // is subpixel. Keep the same volumetric geometry, normals, art and shadows;
    // a diffuse material avoids the full PBR BRDF on hundreds of middle crowns.
    // Three's Lambert environment path adds varyings. Restricted implementations
    // retain the proven PBR shader, rather than lose maps, shadows or 3D crowns.
    this.middleMaterials=Object.fromEntries(TREE_KINDS.map(kind=>[kind,plantFade(treeWind(diffuseMiddle?new THREE.MeshLambertMaterial({
      name:'Mid-field foliage',map:this.foliage,color:this.materials[kind].color,vertexColors:true,alphaTest:.35,alphaToCoverage:true,side:THREE.DoubleSide,
    }):this.materials[kind].clone(),state),state,1)])) as typeof this.middleMaterials;
    for(const kind of TREE_KINDS)vegetationMaterial(this.middleMaterials[kind],state);
    for (const kind of TREE_KINDS) vegetationMaterial(plantFade(treeWind(this.materials[kind],state),state,0),state);
    this.middleGrassMaterial=vegetationMaterial(plantFade(plantWind(new THREE.MeshStandardMaterial({roughness:.95,map:this.grassArt,alphaTest:.12,alphaToCoverage:true,side:THREE.DoubleSide}),state,true),state,1,true),state,'grass');
    vegetationMaterial(plantFade(plantWind(this.materials.grass,state,true),state,0,true),state,'grass');
    surfaceMaterial(this.materials.rock, 'rock', state, textures);
    surfaceMaterial(this.materials.concrete, 'concrete', state);
    // The PCF sampler reads the depth attachment directly. Skip packing and
    // writing unused RGBA depth on the high-coverage forest passes.
    this.plantDepth = treeWind(new THREE.MeshDepthMaterial({
      colorWrite:false,map:this.foliage,alphaTest:this.shadowMaterial.alphaTest,side:THREE.DoubleSide
    }), state);
  }
  dispose() { this.atlasResource.cancel(); this.grassArt.dispose(); this.middleGrass.dispose(); this.middleGrassMaterial.dispose(); this.shadowMaterial.dispose(); this.rockShadowMaterial.dispose(); this.plantDepth.dispose(); this.impostors.dispose(); this.foliage.dispose(); this.atlas.dispose(); new Set([...Object.values(this.geometries), ...Object.values(this.farTrees), ...Object.values(this.middleTrees)]).forEach(geometry => geometry.dispose()); [...Object.values(this.materials),...Object.values(this.middleMaterials)].forEach(material => material.dispose()); }
}
export class ScenerySlot {
  readonly group = new THREE.Group();
  private batches: Record<SceneryKind, THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>>;
  private farTrees: Record<TreeKind, THREE.InstancedMesh>;
  private middleTrees: Record<TreeKind, THREE.InstancedMesh>;
  private middleGrass:THREE.InstancedMesh;
  private matrices=Object.fromEntries(PLANT_KINDS.map(kind=>[kind,new Float32Array(INSTANCE_CAPACITY[kind]*16)])) as Record<PlantKind,Float32Array>;
  private clusters={} as Record<PlantKind,PlantCluster[]>;
  private transform = new THREE.Object3D();
  private up = new THREE.Vector3(0,1,0);
  private growth = new THREE.Vector3();
  private tilt = new THREE.Quaternion();
  private shadows: Record<TreeKind | 'rock', THREE.InstancedMesh>;
  private beamCounts = new WeakMap<THREE.InstancedMesh,number>();
  private outsideBeam = new Uint16Array(Math.max(...TREE_KINDS.map(kind=>INSTANCE_CAPACITY[kind]),INSTANCE_CAPACITY.rock));
  private data?: SceneryData;
  private shadowX = Infinity; private shadowZ = Infinity;
  invalidate(){this.previousCullRevision=undefined;this.previousLodScale=0;}
  private previousCullRevision?:number;
  private visibilityX=Infinity;private visibilityZ=Infinity;private previousLodScale=0;
  private shadowHeading=Infinity;
  private shadowLights?:boolean;
  private shadowRevision=-1;
  private shadowCull?:number;
  private culled=0;
  private plantBounds=new THREE.Sphere();
  private copyMatrix(mesh:THREE.InstancedMesh,kind:PlantKind,index:number){
    let ids=this.packedIds.get(mesh);if(!ids){ids=new Int32Array(mesh.instanceMatrix.count).fill(-1);this.packedIds.set(mesh,ids);}
    const at=mesh.count++,revision=this.appliedRevision.get(mesh);
    if(ids[at]===index&&revision===this.uploadRevision)return;
    ids[at]=index;this.packedChanged.set(mesh,true);
    const source=this.matrices[kind],target=mesh.instanceMatrix.array,from=index*16,to=at*16;
    for(let component=0;component<16;component++)target[to+component]=source[from+component];
  }
  constructor(private assets: SceneryAssets) {
    const make = (kind: SceneryKind, geometry: THREE.BufferGeometry, material:THREE.Material = assets.materials[kind]) => {
      const mesh = new THREE.InstancedMesh(geometry, material, INSTANCE_CAPACITY[kind]);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.count = 0; mesh.receiveShadow = true;
      // Material creation order would draw distant cutouts before nearby
      // opaque leaves. Let near depth reject covered atlas fragments first.
      if(material===assets.impostors)mesh.renderOrder=2;
      else if(material===assets.middleGrassMaterial||material===assets.middleMaterials[kind as TreeKind])mesh.renderOrder=1;
      if (TREE_KINDS.includes(kind as TreeKind)) mesh.customDepthMaterial = assets.plantDepth;
      this.group.add(mesh); return mesh;
    };
    this.batches = Object.fromEntries(SCENERY_KINDS.map(kind => [kind, make(kind, assets.geometries[kind])])) as typeof this.batches;
    this.middleGrass=make('grass',assets.middleGrass,assets.middleGrassMaterial);
    this.farTrees = Object.fromEntries(TREE_KINDS.map(kind => [kind, make(kind, assets.farTrees[kind], assets.impostors) as THREE.InstancedMesh])) as typeof this.farTrees;
    for(const mesh of Object.values(this.farTrees))mesh.receiveShadow=false;
    this.middleTrees = Object.fromEntries(TREE_KINDS.map(kind => [kind, make(kind, assets.middleTrees[kind],assets.middleMaterials[kind]) as THREE.InstancedMesh])) as typeof this.middleTrees;
    const shadow = (kind: TreeKind | 'rock') => {
      const geometry = kind === 'rock' ? assets.geometries.rock : assets.middleTrees[kind];
      const object = new THREE.InstancedMesh(geometry, kind==='rock'?assets.rockShadowMaterial:assets.shadowMaterial, INSTANCE_CAPACITY[kind]);
      object.castShadow = true; object.count = 0; object.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      // The orthographic pass draws all candidates. The two projectors
      // only need the prefix inside their beams. Skip the colour pass.
      let fullCount=0;
      object.onBeforeShadow=(_renderer,_object,_camera,shadowCamera)=>{
        fullCount=object.count;
        if(shadowCamera instanceof THREE.PerspectiveCamera)object.count=this.beamCounts.get(object)??0;
      };
      object.onBeforeRender=()=>{fullCount=object.count;object.count=0;};
      object.onAfterShadow=object.onAfterRender=()=>{object.count=fullCount;};
      if (kind !== 'rock') object.customDepthMaterial = assets.plantDepth;
      this.group.add(object); return object;
    };
    this.shadows = Object.fromEntries([...TREE_KINDS, 'rock' as const].map(kind => [kind, shadow(kind) as THREE.InstancedMesh])) as typeof this.shadows;
  }
  upload(data: SceneryData) {
    this.uploadRevision++;
    this.data = data; this.shadowX = Infinity; this.shadowZ = Infinity;this.visibilityX=Infinity;this.previousCullRevision=undefined;
    for (const kind of SCENERY_KINDS) {
      const values = data.instances[kind], mesh = this.batches[kind]; mesh.count = values.length / 7;
      for (let i = 0; i < values.length; i += 7) {
        this.transform.position.set(values[i], values[i + 1], values[i + 2]);
        this.transform.scale.set(values[i + 3], values[i + 4], values[i + 5]); this.transform.rotation.set(kind==='rail'?data.railPitch[i/7]:0, values[i + 6], 0, 'YXZ');
        if (kind === 'grass') {
          // Keep the blade roots and both crossed cards on the same hillside.
          const n = (i / 7) * 2;
          this.growth.set(-data.grassSlope[n], 1, -data.grassSlope[n+1]).normalize();
          this.transform.quaternion.premultiply(this.tilt.setFromUnitVectors(this.up, this.growth));
        }
        this.transform.updateMatrix();
        mesh.setMatrixAt(i / 7, this.transform.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere();
      if(PLANT_KINDS.includes(kind as PlantKind)){
        this.matrices[kind as PlantKind].set(mesh.instanceMatrix.array);this.clusters[kind as PlantKind]=plantClusters(values);
        const alternatives=TREE_KINDS.includes(kind as TreeKind)?[this.middleTrees[kind as TreeKind],this.farTrees[kind as TreeKind]]:kind==='grass'?[this.middleGrass]:[];
        for(const alternative of alternatives){alternative.boundingSphere??=new THREE.Sphere();alternative.boundingSphere.copy(mesh.boundingSphere!);}
      }
    }
  }
  private packedIds=new WeakMap<THREE.InstancedMesh,Int32Array>();
  private packedChanged=new WeakMap<THREE.InstancedMesh,boolean>();
  private appliedRevision=new WeakMap<THREE.InstancedMesh,number>();
  private uploadedCounts=new WeakMap<THREE.InstancedMesh,number>();
  private uploadRevision=0;
  private markPacked(mesh:THREE.InstancedMesh){
    if(this.packedChanged.get(mesh)||this.uploadedCounts.get(mesh)!==mesh.count){
      mesh.instanceMatrix.clearUpdateRanges();if(mesh.count)mesh.instanceMatrix.addUpdateRange(0,mesh.count*16);
      mesh.instanceMatrix.needsUpdate=mesh.count>0;
    }
    this.uploadedCounts.set(mesh,mesh.count);this.appliedRevision.set(mesh,this.uploadRevision);
  }
  update(distance:number,carX:number,localCarZ:number,frustum?:THREE.Frustum,cullRevision?:number,heading=0,chunkStart=0,eye?:THREE.Vector3){
    if(!this.data)return;
    const nearShadow=distance<100+Math.max(135,this.assets.state.shadow.reach);
    for(const kind of SCENERY_KINDS){const mesh=this.batches[kind];mesh.visible=mesh.count>0;mesh.castShadow=nearShadow&&(kind==='rail'||kind==='concrete'||kind==='post');}
    const budget=this.assets.state.treeDetail.value,scale=this.assets.state.lodScale.value*budget;
    const trees=TREE_BANDS[bandIndex(budget)],grass=GRASS_BANDS[bandIndex(this.assets.state.grassDetail.value)];
    const base=this.group.parent!.position;
    const eyeX=eye?eye.x-base.x:carX,eyeZ=eye?eye.z-base.z:localCarZ;
    const moved=Math.hypot(eyeX-this.visibilityX,eyeZ-this.visibilityZ)>4;
    if(this.previousCullRevision!==cullRevision||moved||Math.abs(scale-this.previousLodScale)>.03){
      this.visibilityX=eyeX;this.visibilityZ=eyeZ;this.previousCullRevision=cullRevision;this.previousLodScale=scale;this.culled=0;
      // Match shader LOD distances to the chase camera, including recovery.
      const clusterVisibility=(cluster:PlantCluster)=>{
        if(!frustum)return 2;
        const guard=8+Math.hypot(cluster.x-carX,cluster.z-localCarZ)*.04;
        this.plantBounds.center.set(base.x+cluster.x,cluster.y,base.z+cluster.z);this.plantBounds.radius=cluster.radius+guard;
        let inside=true;for(const plane of frustum.planes){const d=plane.distanceToPoint(this.plantBounds.center);if(d< -this.plantBounds.radius)return 0;if(d<this.plantBounds.radius)inside=false;}return inside?2:1;
      };
      const plantVisible=(values:Float32Array,i:number)=>{
        if(!frustum)return true;
        const height=values[i+4],d=Math.hypot(values[i]-carX,values[i+2]-localCarZ);
        this.plantBounds.center.set(base.x+values[i],values[i+1]+height*.5,base.z+values[i+2]);
        this.plantBounds.radius=Math.hypot(values[i+3]*.75,height*.5,values[i+5]*.75)+8+d*.04;
        return frustum.intersectsSphere(this.plantBounds);
      };
      for(const kind of PLANT_KINDS){
        const values=this.data.instances[kind],near=this.batches[kind];
        const tree=TREE_KINDS.includes(kind as TreeKind),middle=tree?this.middleTrees[kind as TreeKind]:kind==='grass'?this.middleGrass:undefined,far=tree?this.farTrees[kind as TreeKind]:undefined;
        for(const mesh of [near,middle,far])if(mesh){mesh.count=0;this.packedChanged.set(mesh,false);}
        // Front clusters write depth first, reducing hidden leaf/atlas overdraw.
        this.clusters[kind].sort((a,b)=>((a.x-carX)**2+(a.z-localCarZ)**2)-((b.x-carX)**2+(b.z-localCarZ)**2));
        for(const cluster of this.clusters[kind]){
          const visibility=clusterVisibility(cluster);
          if(!visibility){if(tree)this.culled+=cluster.indices.length;continue;}
          const nearest=Math.hypot(cluster.x-eyeX,cluster.z-eyeZ)-cluster.radius;
          if(kind==='grass'&&nearest>grass.limit+4)continue;
          if(tree&&nearest>trees.limit+4){this.culled+=cluster.indices.length;continue;}
          const farOnly=tree&&nearest>420*trees.middle+trees.farFade+6;
          for(const index of cluster.indices){
            const i=index*7;
            if(visibility===1&&!plantVisible(values,i)){if(tree)this.culled++;continue;}
            if(farOnly){this.copyMatrix(far!,kind,index);continue;}
            const d=Math.hypot(values[i]-eyeX,values[i+2]-eyeZ);
            if(kind==='grass'&&d>grass.limit+4)continue;
            // Low gravel and shore stones disappear into the ground below
            // one projected pixel. Leave solid boulders and shadow bounds alone.
            if(kind==='rock'&&values[i+4]<.4&&d>60+600*values[i+4]*this.assets.state.lodScale.value)continue;
            if(tree){
              const hero=treeHeroDistance(values[i+4],this.assets.state.lodScale.value,this.assets.state.treeDetail.value),reach=treeMiddleDistance(values[i+4],this.assets.state.lodScale.value,this.assets.state.treeDetail.value);
              if(d<hero+trees.nearFade+6)this.copyMatrix(near,kind,index);
              if(d>hero-6&&d<reach+trees.farFade+6)this.copyMatrix(middle!,kind,index);
              if(d>reach-6)this.copyMatrix(far!,kind,index);
            }else if(kind==='grass'){
              if(d<grass.hero+grass.nearFade+5)this.copyMatrix(near,kind,index);
              this.copyMatrix(middle!,kind,index);
            }else this.copyMatrix(near,kind,index);
          }
        }
        near.visible=near.count>0;this.markPacked(near);
        if(middle){middle.visible=middle.count>0;this.markPacked(middle);}
        if(far){far.visible=far.count>0;this.markPacked(far);}
      }
    }
    // A plant outside the camera may still shade the visible road. Do not reuse
    // camera culling for these batches, which would discard trees casting across the road.
    const footprint=this.assets.state.shadow;
    if(this.shadowCull!==cullRevision||this.shadowRevision!==footprint.revision||this.shadowLights!==this.assets.state.headlights||Math.hypot(carX-this.shadowX,localCarZ-this.shadowZ)>5||Math.abs(heading-this.shadowHeading)>.04){
      this.shadowRevision=footprint.revision;this.shadowCull=cullRevision;
      this.shadowLights=this.assets.state.headlights;this.shadowX=carX;this.shadowZ=localCarZ;this.shadowHeading=heading;
      const s=Math.sin(heading),c=Math.cos(heading);
      // If a caster is outside a plane and sunlight travels farther out
      // through it, no visible receiver can be in its shadow. Keep the
      // complete beam set and all potentially visible off-camera shadows.
      const sun=this.assets.state.sun.value;
      const planes=frustum?.planes.filter(plane=>plane.normal.dot(sun)>=0);
      const canShade=(x:number,y:number,z:number,radius:number)=>{
        if(!planes)return true;
        this.plantBounds.center.set(base.x+x,y,base.z+z);
        const guard=radius+10+.06*Math.hypot(x-eyeX,z-eyeZ);
        for(const plane of planes)if(plane.distanceToPoint(this.plantBounds.center)<-guard)return false;
        return true;
      };
      for(const kind of [...TREE_KINDS,'rock'] as const){
        const object=this.shadows[kind],values=this.data.instances[kind];object.count=0;this.packedChanged.set(object,false);
        let deferred=0;
        for(const cluster of this.clusters[kind]){
          const lampCluster=this.shadowLights&&Math.hypot(cluster.x-carX,cluster.z-localCarZ)-cluster.radius<=145;
          if(!lampCluster&&(!footprint.intersects(cluster.x,cluster.y,cluster.z+chunkStart,cluster.radius)||!canShade(cluster.x,cluster.y,cluster.z,cluster.radius)))continue;
          for(const index of cluster.indices){
            const i=index*7,dx=values[i]-carX,dz=values[i+2]-localCarZ;
            const h=values[i+4]*.5, width=Math.max(values[i+3],values[i+5])*.8;
            const radius=width+10,along=dx*s+dz*c,across=dx*c-dz*s;
            const inBeam=lampCluster&&along>=-radius&&along<=125+radius&&Math.abs(across)<=Math.max(0,along)*.62+radius;
            if(inBeam)this.copyMatrix(object,kind,index);
            else if(footprint.intersects(values[i],values[i+1]+h,values[i+2]+chunkStart,Math.hypot(h,width))&&canShade(values[i],values[i+1]+h,values[i+2],Math.hypot(h,width)))this.outsideBeam[deferred++]=index;
          }
        }
        this.beamCounts.set(object,object.count);
        for(let i=0;i<deferred;i++)this.copyMatrix(object,kind,this.outsideBeam[i]);
        object.visible=object.count>0;this.markPacked(object);object.computeBoundingSphere();
      }
    }
  }
  get statistics() {
    const count=(meshes: Record<TreeKind,THREE.InstancedMesh>)=>TREE_KINDS.reduce((sum,kind)=>sum+meshes[kind].count,0);
    const species=Object.fromEntries(TREE_KINDS.map(kind=>[kind,(this.data?.instances[kind].length ?? 0)/7])) as Record<TreeKind,number>;
    const trees=Object.values(species).reduce((sum,value)=>sum+value,0),near=TREE_KINDS.reduce((sum,kind)=>sum+this.batches[kind].count,0),middle=count(this.middleTrees),images=count(this.farTrees);
    const shadowTrees=TREE_KINDS.reduce((sum,kind)=>sum+this.shadows[kind].count,0),grass=this.batches.grass.count+this.middleGrass.count;
    return {species,trees,near,middle,images,grass,shadowTrees,culled:this.culled,overlap:near+middle+images+this.culled-trees};
  }
  dispose() { this.middleGrass.dispose(); Object.values(this.batches).forEach(mesh => mesh.dispose()); Object.values(this.middleTrees).forEach(mesh => mesh.dispose()); Object.values(this.farTrees).forEach(mesh => mesh.dispose()); Object.values(this.shadows).forEach(mesh => mesh.dispose()); }
}
