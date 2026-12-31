import * as THREE from 'three';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import type { TimeOfDay } from './climate';

type Uniforms = Record<string, THREE.IUniform>;
type BeamShader = {uniforms:Uniforms;glsl:string};
export const BLOOM_THRESHOLD=1.05;

// Renderability of RGBA16F does not imply support for multisampling it.
// The resolve also requires a depth attachment with the same sample count.
export function hdrSamples(renderer:THREE.WebGLRenderer, ultra:boolean) {
  if(!renderer.extensions.has('EXT_color_buffer_float') && !renderer.extensions.has('EXT_color_buffer_half_float'))return null;
  if(!ultra || renderer.capabilities.maxSamples<4)return 0;
  const gl=renderer.getContext() as WebGL2RenderingContext;
  return [gl.RGBA16F,gl.DEPTH_COMPONENT24].every(format=>
    gl.getInternalformatParameter(gl.RENDERBUFFER,format,gl.SAMPLES)?.includes(4))?4:0;
}

const vertexShader=`
  varying vec2 vUv;
  void main(){
    vUv=position.xy*.5+.5;
    gl_Position=vec4(position.xy,0.,1.);
  }`;
const depthGLSL=`
  uniform sampler2D mmDepth;
  uniform vec4 mmProjection;
  uniform vec2 mmPixel;
  // mmProjection = (1/P00, 1/P11, 1/near, 1/far)
  vec3 mmPosition(vec2 uv){
    // The depth buffer has one level. Avoid implicit derivatives inside
    // the AO loop where adjacent fragments can exit at different depths.
    float d=textureLod(mmDepth,uv,0.).r;
    float z=1./mix(mmProjection.z,mmProjection.w,d);
    return vec3((2.*uv-1.)*mmProjection.xy,-1.)*z;
  }`;

// Half-resolution SSAO. Choose the shorter of the left/right and top/bottom
// tangents to avoid inventing normals across a silhouette. The disk radius
// is in metres, capped in screen space for near-field cache locality.
const obscurance=`
  varying vec2 vUv;
  ${depthGLSL}
  void main(){
    vec3 p=mmPosition(vUv);
    float depth=-p.z;
    if(depth>90.){
      gl_FragColor=vec4(1.,depth,0.,1.);
      return;
    }
    vec2 dx=vec2(mmPixel.x,0.),dy=vec2(0.,mmPixel.y);
    vec3 l=p-mmPosition(vUv-dx),r=mmPosition(vUv+dx)-p;
    vec3 b=p-mmPosition(vUv-dy),t=mmPosition(vUv+dy)-p;
    vec3 n=cross(abs(l.z)<abs(r.z)?l:r,abs(b.z)<abs(t.z)?b:t);
    n*=inversesqrt(max(1.e-16,dot(n,n)));
    float phase=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))*6.283185;
    vec2 axis=vec2(cos(phase),sin(phase));
    float radius=clamp(.8/(depth*mmProjection.y*mmPixel.y),3.,35.);
    float sum=0.;
    for(int i=0;i<12;i++){
      float f=(float(i)+.5)/12.;
      vec3 delta=mmPosition(vUv+axis*mmPixel*(1.+radius*f*f))-p;
      float d2=dot(delta,delta);
      float occlusion=max(0.,dot(n,delta)*inversesqrt(max(1.e-6,d2))-.095);
      sum+=occlusion*max(0.,1.-d2*.39);
      axis=mat2(-.737369,.67549,-.67549,-.737369)*axis;
    }
    float ao=1.-min(.45,sum*.134)*(1.-smoothstep(48.,90.,depth));
    gl_FragColor=vec4(ao,depth,0.,1.);
  }`;

// Bilateral denoising and upsampling in one gather. Ignore taps from
// unrelated surfaces instead of outlining the body or treetops in black.
// The resolved HDR target holds negative alpha only on the wet, reflective
// part of the pavement. Reproject in view space so bridge decks and cambers
// need neither a second camera nor a common horizontal reflection plane.
const roadReflections=`
  varying vec2 vUv;
  uniform sampler2D mmScene;
  ${depthGLSL}
  vec2 mmProject(vec3 p){
    return .5-.5*p.xy/(p.z*mmProjection.xy);
  }
  float mmWater(vec2 uv){
    return clamp(-textureLod(mmScene,uv,0.).a,0.,1.);
  }
  float mmEdge(vec2 uv){
    vec2 border=min(uv,1.-uv);
    return smoothstep(.008,.092,min(border.x,border.y));
  }
  void main(){
    gl_FragColor=vec4(0.);
    vec2 uv=(floor(vUv/mmPixel)+.5)*mmPixel;
    float water=mmWater(uv);
    if(water<.045)return;
    vec3 p=mmPosition(uv);
    if(-p.z>86.)return;
    vec2 dx=vec2(2.*mmPixel.x,0.),dy=vec2(0.,2.*mmPixel.y);
    vec3 l=p-mmPosition(uv-dx),r=mmPosition(uv+dx)-p;
    vec3 b=p-mmPosition(uv-dy),t=mmPosition(uv+dy)-p;
    vec3 n=cross(abs(l.z)<abs(r.z)?l:r,abs(b.z)<abs(t.z)?b:t);
    n*=inversesqrt(max(1.e-16,dot(n,n)));
    // A wetness gradient includes the local ring fronts. Limit their
    // deflection so hard mask boundaries cannot make a vertical mirror.
    vec2 gradient=vec2(mmWater(uv+dx)-mmWater(uv-dx),mmWater(uv+dy)-mmWater(uv-dy));
    n=normalize(n+vec3(clamp(gradient,-.15,.15)*.052,0.));
    vec3 incident=normalize(p);
    float facing=-dot(n,incident);
    if(facing<.012 || facing>.99)return;
    vec3 ray=reflect(incident,n);
    vec3 origin=p+n*(.018-.0009*p.z);
    float travel=min(88.,(-origin.z-.15)/max(ray.z,.0001));
    vec3 endPoint=origin+ray*travel;
    // Linear steps in screen pixels require reciprocal camera depth.
    vec2 start=mmProject(origin),delta=mmProject(endPoint)-start;
    int steps=int(clamp(ceil(length(delta/mmPixel)*.41),8.,56.));
    float stride=1./float(steps);
    float invNear=-1./origin.z,invFar=-1./endPoint.z;
    float last=0.,hit=0.,confidence=0.;
    for(int i=1;i<=56;i++){
      float stepT=i==steps?1.:float(i)*stride;
      vec2 q=start+delta*stepT;
      if(any(lessThanEqual(q,vec2(.005)))||any(greaterThanEqual(q,vec2(.995))))break;
      float surface=-mmPosition(q).z;
      float gap=1./mix(invNear,invFar,stepT)-surface;
      if(gap>=0.){
        // Refine the first crossing and reject rays that pass behind a
        // foreground silhouette instead of meeting its visible surface.
        float lo=last,hi=stepT;
        for(int j=0;j<5;j++){
          float mid=.5*(lo+hi);
          float dz=1./mix(invNear,invFar,mid)+mmPosition(start+delta*mid).z;
          if(dz<0.)lo=mid;else hi=mid;
        }
        vec2 crossing=start+delta*hi;
        float z=1./mix(invNear,invFar,hi);
        float error=z+mmPosition(crossing).z;
        float tolerance=.085+.024*z;
        confidence=(1.-smoothstep(tolerance*.25,tolerance,error))
          *(1.-smoothstep(.0,.16,mmWater(crossing)));
        confidence*=1.-.36*smoothstep(34.,85.,(z+origin.z)/max(.001,-ray.z));
        hit=hi;
        break;
      }
      if(i==steps){
        // Distant ridges blend continuously into sky. A hard far-depth
        // classification here would cut a horizontal band into the film.
        confidence=.64*smoothstep(16.,54.,surface);hit=1.;
        break;
      }
      last=stepT;
    }
    if(confidence<=0.)return;
    vec2 sampleUv=start+delta*hit;
    float fresnel=.12+.84*pow(1.-facing,3.4);
    confidence*=mmEdge(sampleUv)*fresnel*(1.-smoothstep(48.,86.,-p.z));
    confidence*=smoothstep(.045,.81,water);
    vec3 color=textureLod(mmScene,sampleUv,0.).rgb;
    vec2 blur=mmPixel*(.55+2.1*(1.-water));
    color=.6*color+.1*(textureLod(mmScene,sampleUv+blur,0.).rgb
       +textureLod(mmScene,sampleUv-blur,0.).rgb
       +textureLod(mmScene,sampleUv+vec2(blur.x,-blur.y),0.).rgb
       +textureLod(mmScene,sampleUv-vec2(blur.x,-blur.y),0.).rgb);
    gl_FragColor=vec4(max(vec3(0.),color)*confidence,confidence);
  }`;

function combine(beams?:BeamShader,ultra=false) {
  return `
    varying vec2 vUv;
    uniform sampler2D mmScene,mmOcclusion;
    ${ultra?'uniform sampler2D mmReflection;':''}
    ${depthGLSL}
    ${beams?.glsl??''}
    void main(){
      vec3 p=mmPosition(vUv);
      float ao=1.;
      if(-p.z<90.){
        ivec2 size=textureSize(mmOcclusion,0);
        vec2 at=vUv*vec2(size);
        ivec2 centre=ivec2(at);
        vec2 sum=vec2(.025);
        for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
          ivec2 tap=clamp(centre+ivec2(x,y),ivec2(0),size-1);
          vec2 sampleAO=texelFetch(mmOcclusion,tap,0).rg;
          vec2 offset=vec2(tap)+.5-at;
          float dz=(sampleAO.y+p.z)/(.07-.019*p.z);
          float weight=exp2(-dot(offset,offset)*.8-dz*dz);
          sum+=vec2(sampleAO.x,1.)*weight;
        }
        ao=sum.x/sum.y;
      }
      vec4 source=texture2D(mmScene,vUv);
      vec3 c=max(vec3(0.),source.rgb);
      ${ultra?`
        // Bilinear premultiplied hits fade back to the weather PMREM on
        // misses. The full-resolution mask keeps the car and paint crisp.
        if(source.a<0.){
          vec4 hit=textureLod(mmReflection,vUv,0.);
          c+=(-source.a)*(hit.rgb-c*hit.a*.76);
        }`:''}
      c*=mix(ao,1.,smoothstep(.52,2.,max(max(c.r,c.g),c.b)));
      ${beams?'c+=mmBeams(vUv,p);':''}
      gl_FragColor=vec4(c,1.);
    }`;
}

// Select highlights at source resolution. A hot brake strip shares its
// footprint with asphalt at a distance, so threshold *before* filtering.
const bright=`
  varying vec2 vUv;
  uniform sampler2D mmSource;
  vec3 excess(ivec2 uv){
    vec3 c=texelFetch(mmSource,min(uv,textureSize(mmSource,0)-1),0).rgb;
    float level=max(max(c.r,c.g),c.b);
    return c*(max(0.,level-${BLOOM_THRESHOLD})/max(level,.001));
  }
  void main(){
    ivec2 p=ivec2(gl_FragCoord.xy)*2;
    gl_FragColor=vec4(.25*(excess(p)+excess(p+ivec2(1,0))+excess(p+ivec2(0,1))+excess(p+ivec2(1))),1.);
  }`;

const downsample=`
  varying vec2 vUv;
  uniform sampler2D mmSource;
  void main(){
    vec2 d=1./vec2(textureSize(mmSource,0));
    vec3 sum=texture2D(mmSource,vUv).rgb*4.;
    sum+=texture2D(mmSource,vUv+d).rgb+texture2D(mmSource,vUv-d).rgb;
    sum+=texture2D(mmSource,vUv+vec2(d.x,-d.y)).rgb+texture2D(mmSource,vUv+vec2(-d.x,d.y)).rgb;
    gl_FragColor=vec4(sum*.125,1.);
  }`;

const upsample=`
  varying vec2 vUv;
  uniform sampler2D mmSource,mmBase;
  void main(){
    vec2 d=.5/vec2(textureSize(mmSource,0));
    vec2 x=vec2(d.x,0.),y=vec2(0.,d.y);
    vec3 sum=texture2D(mmSource,vUv-x*2.).rgb+texture2D(mmSource,vUv+x*2.).rgb;
    sum+=texture2D(mmSource,vUv-y*2.).rgb+texture2D(mmSource,vUv+y*2.).rgb;
    sum+=2.*(texture2D(mmSource,vUv+d).rgb+texture2D(mmSource,vUv-d).rgb);
    sum+=2.*(texture2D(mmSource,vUv+x-y).rgb+texture2D(mmSource,vUv-x+y).rgb);
    gl_FragColor=vec4(mix(texture2D(mmBase,vUv).rgb,sum/12.,.72),1.);
  }`;

const grade=`
  #include <tonemapping_pars_fragment>
  varying vec2 vUv;
  uniform sampler2D mmSource,mmGlow;
  uniform vec3 mmShadowTint,mmSunTint;
  uniform float mmBloomGain;
  void main(){
    vec3 c=texture2D(mmSource,vUv).rgb+mmBloomGain*texture2D(mmGlow,vUv).rgb;
    const vec3 luma=vec3(.2126,.7152,.0722);
    float y=dot(c,luma);
    c*=mix(mmShadowTint,mmSunTint,smoothstep(.025,.48,y));
    c=AgXToneMapping(c);
    // Mild contrast around middle grey, with a little chroma returned
    // to the highlight shoulder. Encode exactly once, before edge AA.
    c=mix(vec3(dot(c,luma)),c,1.12);
    c=.18*pow(max(vec3(0.),c/.18),vec3(1.045));
    vec3 encoded=sRGBTransferOETF(vec4(c,1.)).rgb;
    float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
    gl_FragColor=vec4(encoded+grain/255.,1.);
  }`;

// All GPU objects belong to a single tier. The same fullscreen triangle
// serves every pass, so renderer.info can accumulate actual work directly.
export class FilmPipeline {
  private targets:THREE.WebGLRenderTarget[]=[];
  private stages:THREE.ShaderMaterial[]=[];
  private geometry=new THREE.BufferGeometry();
  private triangle:THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial>;
  private scene:THREE.WebGLRenderTarget;
  private ao=this.target();
  private combined=this.target();
  private down=[this.target(),this.target(),this.target(),this.target()];
  private up=[this.target(),this.target(),this.target()];
  private encoded?:THREE.WebGLRenderTarget;
  private projection={value:new THREE.Vector4()};
  private pixel={value:new THREE.Vector2()};
  private visibility:THREE.ShaderMaterial;
  private trace?:THREE.ShaderMaterial;
  private compose:THREE.ShaderMaterial;
  private select:THREE.ShaderMaterial;
  private shrink=this.pass(downsample,{mmSource:{value:null}});
  private expand=this.pass(upsample,{mmSource:{value:null},mmBase:{value:null}});
  private lift=new THREE.Vector3();
  private gain=new THREE.Vector3();
  private color=this.pass(grade,{
    mmSource:{value:this.combined.texture},mmGlow:{value:this.up[0].texture},
    mmShadowTint:{value:this.lift},mmSunTint:{value:this.gain},mmBloomGain:{value:0}
  });
  private antialias?:THREE.ShaderMaterial;

  constructor(readonly samples:number, beams?:BeamShader, readonly ultra=false){
    this.scene=this.target({samples,depthBuffer:true,depthTexture:new THREE.DepthTexture(1,1,THREE.UnsignedIntType)});
    const view={mmDepth:{value:this.scene.depthTexture},mmProjection:this.projection,mmPixel:this.pixel};
    this.ao.texture.magFilter=this.ao.texture.minFilter=THREE.NearestFilter;
    this.visibility=this.pass(obscurance,view);
    // The first upsample target is idle until after composition. Borrow it
    // here so the half-resolution trace needs no additional attachment.
    if(ultra)this.trace=this.pass(roadReflections,{...view,mmScene:{value:this.scene.texture}});
    this.compose=this.pass(combine(beams,ultra),{...view,...beams?.uniforms,
      ...(ultra?{mmReflection:{value:this.up[0].texture}}:{}),
      mmScene:{value:this.scene.texture},mmOcclusion:{value:this.ao.texture}});
    this.select=this.pass(bright,{mmSource:{value:this.combined.texture}});
    if(!samples){
      this.encoded=this.target({type:THREE.UnsignedByteType});
      // FXAA searches different distances on opposite sides of an edge.
      // Sampling the sole colour level keeps that search well defined.
      const fxaa=FXAAShader.fragmentShader
        .replace('texture( tex2D, uv )','textureLod( tex2D, uv, 0.0 )')
        // Keep the skip test, but share a single final sample. ANGLE's
        // D3D11 compiler otherwise diagnoses a missing return on this path.
        .replace(/if\s*\(\s*ShouldSkipPixel\( luminance \)\s*\)\s*\{\s*return Sample\( tex2D, uv \);\s*\}([\s\S]*?)return Sample\( tex2D, uv \);/,
          'if ( !ShouldSkipPixel( luminance ) ) {$1} return Sample( tex2D, uv );');
      this.antialias=this.pass(fxaa,{tDiffuse:{value:this.encoded.texture},resolution:this.pixel});
    }
    this.geometry.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
    this.triangle=new THREE.Mesh(this.geometry,this.color);
    this.triangle.frustumCulled=false;
  }

  private target(options:THREE.RenderTargetOptions={}){
    const target=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,depthBuffer:false,...options});
    this.targets.push(target);
    return target;
  }

  private pass(fragmentShader:string,uniforms:Uniforms){
    const material=new THREE.ShaderMaterial({vertexShader,fragmentShader,uniforms,
      depthTest:false,depthWrite:false,blending:THREE.NoBlending,toneMapped:false});
    this.stages.push(material);
    return material;
  }

  prepareMaterials(renderer:THREE.WebGLRenderer,world:THREE.Scene,camera:THREE.PerspectiveCamera){
    // Program keys include the active target's colour space and tone mapping.
    // Queue the linear HDR variants; restore the canvas while the driver links.
    const previous=renderer.getRenderTarget();
    try{
      renderer.setRenderTarget(this.scene);
      return renderer.compileAsync(world,camera);
    }finally{renderer.setRenderTarget(previous);}
  }
  private size(width:number,height:number){
    if(width===this.scene.width&&height===this.scene.height&&this.pixel.value.x!==0)return;
    this.pixel.value.set(1/width,1/height);
    this.scene.setSize(width,height);
    this.encoded?.setSize(width,height);
    this.combined.setSize(width,height);
    for(let i=0;i<this.down.length;i++){
      width=Math.ceil(width/2);height=Math.ceil(height/2);
      if(i===0)this.ao.setSize(width,height);
      this.down[i].setSize(width,height);
      this.up[i]?.setSize(width,height);
    }
  }

  render(renderer:THREE.WebGLRenderer,world:THREE.Scene,camera:THREE.PerspectiveCamera,time:TimeOfDay,reflectRoad=false){
    this.size(renderer.domElement.width,renderer.domElement.height);
    const e=camera.projectionMatrix.elements;
    this.projection.value.set(1/e[0],1/e[5],1/camera.near,1/camera.far);
    if(time==='Night'){
      this.lift.set(.87,.96,1.105);this.gain.set(1.035,1.,.99);
    }else if(time==='Golden Hour'){
      this.lift.set(.95,.94,1.12);this.gain.set(1.105,1.,.86);
    }else{
      this.lift.set(.96,1.,1.055);this.gain.set(1.045,1.01,.955);
    }
    this.color.uniforms.mmBloomGain.value=time==='Night'?.14:.065;
    const draw=(pass:THREE.ShaderMaterial,target:THREE.WebGLRenderTarget|null)=>{
      renderer.setRenderTarget(target);
      this.triangle.material=pass;
      renderer.render(this.triangle,camera);
    };
    try{
      renderer.setRenderTarget(this.scene);
      renderer.render(world,camera);
      draw(this.visibility,this.ao);
      if(this.trace && reflectRoad)draw(this.trace,this.up[0]);
      draw(this.compose,this.combined);
      draw(this.select,this.down[0]);
      for(let i=1;i<this.down.length;i++){
        this.shrink.uniforms.mmSource.value=this.down[i-1].texture;
        draw(this.shrink,this.down[i]);
      }
      let glow=this.down.at(-1)!;
      for(let i=this.up.length-1;i>=0;i--){
        this.expand.uniforms.mmSource.value=glow.texture;
        this.expand.uniforms.mmBase.value=this.down[i].texture;
        glow=this.up[i];
        draw(this.expand,glow);
      }
      draw(this.color,this.encoded??null);
      if(this.antialias)draw(this.antialias,null);
    }finally{
      renderer.setRenderTarget(null);
    }
  }

  dispose(){
    this.geometry.dispose();
    for(const target of this.targets)target.dispose();
    for(const pass of this.stages)pass.dispose();
  }
}
