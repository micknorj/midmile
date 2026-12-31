import {chromium,webkit} from '@playwright/test';
import {createServer} from 'vite';
import {mkdir,writeFile} from 'node:fs/promises';

const engine=process.argv.includes('--chromium')?'chromium':'webkit';
const native=engine==='chromium'&&process.argv.includes('--native');
const tiers=['Low','Medium','High','Ultra'];
const requested=process.argv.find(a=>a.startsWith('--quality='))?.slice(10);
if(requested&&!tiers.includes(requested))throw Error('Choose Low, Medium, High or Ultra.');
const qualities=process.argv.includes('--all')?tiers:[requested??'High'];
const threeModule={
  name:'inspection-only',
  resolveId(id){if(id==='/inspection-three.js')return '\0inspection-three';},
  load(id){if(id==='\0inspection-three')return 'export * from "three";';},
};
const server=await createServer({configFile:'vite.config.ts',mode:'test',plugins:[threeModule],server:{host:'127.0.0.1',port:5176,strictPort:true,hmr:false}});
let browser;
async function openSettings(page){if(await page.locator('#settings-page').isHidden())await page.locator('#landing-settings').click();}
async function resume(page){if(await page.locator('#settings-page').isVisible())await page.locator('#settings-back').click();if(await page.locator('#play').isVisible())await page.locator('#play').click();}
async function chooseQuality(page,quality){
  await openSettings(page);
  await page.locator(`[data-graphics="resolution"][data-value="${quality==='Ultra'?'High':quality}"]`).click();
  await page.locator(`[data-preset][data-value="${quality}"]`).click();
  await page.locator('[data-time="Night"]').click();
  await page.locator('[data-weather="Clear"]').click();
}

// Drive the real menu, key bindings and paused-frame path. Capturing a
// WebGL frame pauses simulation, while the page remains on the driving HUD.
async function inspectPolish(page,capture,captureKey){
  const report={};
  // The same animation phase on both captures isolates screen-space
  // hits from the PMREM fallback, even on sloping bridge approaches.
  await page.evaluate(()=>{window.__waterInspectionTime=18.125;});
  const wet=async name=>{
    const state=await page.evaluate(()=>window.__midmile.snapshot().performance);
    const enabled=state.hdr&&state.graphics.shadows==='Ultra'&&state.graphics.terrain==='Ultra';
    if(state.roadReflections!==enabled)throw Error('Wrong wet-road tier for '+name);
    await capture(name);
    if(!enabled)return;
    const size=await page.evaluate(()=>{
      const v=window.__inspectionView,target=v.film.up[0];
      const normal=v.applyLight;
      v.applyLight=function(){normal.call(this);this.worldUniforms.roadReflections.value=false;};
      return [target.width,target.height,v.renderer.domElement.width,v.renderer.domElement.height];
    });
    report[name]={reflectionSize:size.slice(0,2),frameSize:size.slice(2)};
    if(size[0]!==Math.ceil(size[2]/2)||size[1]!==Math.ceil(size[3]/2))throw Error('Wrong trace size');
    try{await capture(name+'-pmrem');}
    finally{await page.evaluate(()=>{delete window.__inspectionView.applyLight;});}
  };
  const screenshot=async name=>page.screenshot({path:`test-results/overhaul-${captureKey}-${name}.png`});
  const options=async(time,weather,paint)=>{
    await page.keyboard.press('Escape');await openSettings(page);
    for(const [key,value] of Object.entries({time,weather,paint})){
      await page.locator(`[data-${key}="${value}"]`).click();
    }
    await resume(page);
    await page.evaluate(()=>window.__midmile.inspectDistance(0));
  };
  const press=async key=>{
    await page.keyboard.press('Escape');await resume(page);await page.keyboard.press(key);
    await page.evaluate(()=>window.__midmile.inspectDistance(0));
  };
  const tail=async name=>{
    await page.evaluate(()=>window.__midmile.inspectCamera([0,1.2,-4.6],[0,.63,-2.5]));
    await capture(name);
    await page.evaluate(()=>window.__midmile.inspectCamera([.83,.84,-2.95],[.63,.735,-2.1]));
    await capture(name+'-detail');
  };
  await tail('ruby');
  await options('Night','Clear','Matte Black');await capture('black-night');
  await page.evaluate(()=>window.__midmile.inspectCamera([-2.7,1.4,-5.2],[0,.6,-1]));
  await capture('black-night-rear');
  await options('Day','Clear','Matte Black');await capture('black-day');
  await page.evaluate(()=>window.__midmile.inspectCamera([2.7,1.2,4.5],[0,.55,.8]));
  await capture('black-day-front');
  for(const time of ['Day','Golden Hour','Night']){
    await options(time,'Clear','Satin White');
    await page.evaluate(()=>window.__midmile.inspectCamera([-5,.6,4],[-12,1,23]));
    await capture('verge-'+time.split(' ')[0].toLowerCase());
  }
  await options('Day','Clear','Satin White');
  for(const name of ['Chase','Far Chase','Hood','Bumper']){
    const {performance}=await page.evaluate(()=>window.__midmile.snapshot());
    if(performance.cameraView!==name)throw Error('Failed to switch to '+name);
    const slug=name.toLowerCase().replace(' ','-');
    await capture('view-'+slug);
    await page.evaluate(()=>window.__midmile.inspectSpeed(150/3.6));
    await capture('view-'+slug+'-150');
    await press('v');
  }
  await page.keyboard.press('Escape');await openSettings(page);
  await page.locator('#settings-page').evaluate(e=>e.scrollTop=0);
  await screenshot('menu');
  await page.locator('#audio-settings').evaluate(e=>e.scrollIntoView({block:'start'}));
  await screenshot('sliders');
  await page.locator('[data-binding="camera"]').click();await page.keyboard.press('F1');
  if(await page.locator('[data-binding="camera"]').textContent()!=='Key unavailable')throw Error('Missing inline key error');
  await screenshot('bad-key');
  await page.waitForFunction(()=>document.querySelector('[data-binding="camera"]').textContent==='V');
  await screenshot('bindings');
  await resume(page);
  await options('Night','Rain','Satin White');
  for(const on of [true,false]){
    if(!on)await press('c');
    for(const speed of [0,150]){
      const state=await page.evaluate(kmh=>window.__midmile.inspectSpeed(kmh/3.6),speed);
      const name='rain-'+speed+(on?'-on':'-off');
      report[name]=state.performance;
      if(state.vehicle.lightsOn!==on)throw Error('Failed to set the light switch');
      await capture(name);
    }
  }
  await press('c');
  await tail('wet-tail');
  await page.evaluate(()=>window.__midmile.inspectCamera([0,1.15,-6.9],[0,.2,-2.35]));
  await wet('wet-pools');
  await page.evaluate(()=>window.__midmile.inspectCamera([-1.14,.67,-2.56],[-.77,.01,-3.96]));
  await wet('wet-road-detail');
  const crossing=await page.evaluate(()=>window.__midmile.snapshot().crossing);
  for(const time of ['Night','Day']){
    await options(time,'Rain','Satin White');
    for(const [location,z] of [['bridge',crossing],['slope',1500],['bend',9000]]){
      await page.evaluate(z=>window.__midmile.inspectDistance(z),z);
      await wet('wet-'+time.toLowerCase()+'-'+location);
    }
  }
  await press('v');await press('v');
  await wet('wet-hood');
  await press('v');await wet('wet-bumper');
  return report;
}

// Exercise the production caster and custom depth shader in a real PCF pass.
// Only the geometry is isolated: one card per atlas region, facing the light.
// Compare its depth occupancy with the same card rendered completely opaque.
async function inspectShadowCards(){
  const T=await import('/inspection-three.js');
  const {renderer,scene}=window.__inspectionView;
  let proxy;
  scene.traverse(object=>{
    if(object.isInstancedMesh&&object.castShadow&&object.count&&object.customDepthMaterial?.map?.isCanvasTexture)proxy=object;
  });
  if(!proxy)throw Error('Missing active instanced tree shadow caster.');
  const size=512,stage=new T.Scene(),light=new T.DirectionalLight();
  light.position.set(0,0,4);light.castShadow=true;
  light.shadow.mapSize.set(size,size);
  const camera=new T.OrthographicCamera(-1.25,1.25,1.25,-1.25,.1,8);
  camera.position.z=4;light.shadow.camera=camera.clone();
  const solid=new T.MeshBasicMaterial({side:T.DoubleSide,colorWrite:false,depthWrite:false});
  const geometry=new T.PlaneGeometry(2,2),card=new T.InstancedMesh(geometry,solid,1);
  card.castShadow=true;stage.add(light,light.target,card);
  const output=new T.WebGLRenderTarget(size,size);
  const preview=new T.ShaderMaterial({
    uniforms:{depthMap:{value:null}},
    vertexShader:'varying vec2 st; void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:`uniform highp sampler2DShadow depthMap; varying vec2 st;
      void main(){float lit=texture(depthMap,vec3(st,.9)); gl_FragColor=vec4(vec3(lit),1.);}`,
  });
  const quad=new T.Mesh(new T.PlaneGeometry(2,2),preview);
  quad.frustumCulled=false;
  const previous=renderer.getRenderTarget();
  const captures=[];
  try{
    for(const [kind,u,width] of [['solid',0,1],['needles',.045,.4],['leaves',.52,.455]]){
      if(kind!=='solid'){
        card.material=proxy.material;
        card.customDepthMaterial=proxy.customDepthMaterial;
        const uv=geometry.getAttribute('uv');
        for(let i=0;i<4;i++)uv.setXY(i,u+(i%2)*width,i<2?.97:.22);
        uv.needsUpdate=true;
      }
      renderer.setRenderTarget(output);
      renderer.shadowMap.needsUpdate=true;
      renderer.render(stage,camera);
      preview.uniforms.depthMap.value=light.shadow.map.depthTexture;
      renderer.render(quad,camera);
      const pixels=new Uint8Array(size*size*4);
      renderer.readRenderTargetPixels(output,0,0,size,size,pixels);
      const c=document.createElement('canvas');c.width=c.height=size;
      const ctx=c.getContext('2d'),image=ctx.createImageData(size,size);
      let occupied=0;
      for(let y=0;y<size;y++){
        const row=pixels.subarray(y*size*4,(y+1)*size*4);
        image.data.set(row,(size-1-y)*size*4);
        for(let x=0;x<size;x++)if(row[4*x]<128)occupied++;
      }
      ctx.putImageData(image,0,0);
      captures.push({kind,occupied,coverage:occupied/(captures[0]?.occupied??size**2),png:c.toDataURL()});
    }
    return captures;
  }finally{
    renderer.setRenderTarget(previous);
    output.dispose();quad.geometry.dispose();preview.dispose();
    card.dispose();geometry.dispose();solid.dispose();light.dispose();
  }
}
try{
  await server.listen();browser=await(engine==='chromium'?chromium:webkit).launch(engine==='chromium'?{args:native?(process.platform==='win32'?['--use-angle=d3d11']:[]):['--use-angle=swiftshader','--enable-unsafe-swiftshader']}:{});
  for(const quality of qualities){
  const captureKey=`${engine}${native?'-native':''}-${quality.toLowerCase()}`;
  const page=await browser.newPage({viewport:{width:1280,height:720}});page.setDefaultTimeout(90000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.addInitScript(()=>{const original=crypto.getRandomValues.bind(crypto);crypto.getRandomValues=v=>{original(v);if(v instanceof Uint32Array&&v.length===1)v[0]=1942;return v;};});
  await page.goto('http://127.0.0.1:5176');
  await page.evaluate(async()=>{
    const {GameView}=await import('/src/frontend/rendering/view.ts');const render=GameView.prototype.render;
    GameView.prototype.render=function(...args){window.__inspectionView=this;if(window.__waterInspectionTime!==undefined)this.worldUniforms.time.value=window.__waterInspectionTime;return render.apply(this,args);};
  });
  await chooseQuality(page,quality);await resume(page);
  await page.waitForFunction(()=>!document.getElementById('hud').hidden||document.getElementById('load-status').textContent.length>0);
  if(await page.locator('#hud').isHidden())throw Error(errors.join('\n')||await page.locator('#load-status').innerText());
  if(await page.locator('#play').isVisible())await resume(page);
  await mkdir('test-results',{recursive:true});
  const capture=async(name)=>{const frame=await page.evaluate(()=>window.__midmile.inspectFrame());await writeFile(`test-results/overhaul-${captureKey}-${name}.png`,Buffer.from(frame.split(',')[1],'base64'));return frame;};
  const inspectOptics=async phase=>{
    if(!process.argv.includes('--optics'))return;
    await page.evaluate(()=>window.__midmile.inspectDistance(0));
    for(const [name,eye,target] of [
      ['lamp',[1.05,.7,2.99],[.7,.47,2.13]],['rim',[.73,.51,2.68],[.74,.515,2.08]],
      ['opposite',[-1.05,.7,2.99],[-.7,.47,2.13]],['lamp-front',[0,.82,3.92],[0,.5,2.1]],
      ['lamp-corner',[1.5,.66,2.55],[.74,.49,2.13]],['verge',[-5,.68,4],[-9,.5,10]],
      ['shoulder',[-5,.6,4],[-12,1,23]],['undergrowth',[5.55,.75,2],[12,3,27]],
      ['grit',[-1.42,.55,1.75],[-2.12,.02,3.3]],
    ]){
      await page.evaluate(args=>window.__midmile.inspectCamera(...args),[eye,target]);
      if(name==='lamp'||name==='rim'){
        await page.evaluate(()=>window.__midmile.inspectHeadlights(-1));
        await capture(`${phase}-${name}-off`);
      }
      await page.evaluate(()=>window.__midmile.inspectHeadlights(2));
      await capture(`${phase}-${name}`);
    }
    await page.evaluate(()=>window.__midmile.inspectDistance(0));
  };
  await page.evaluate(()=>window.__midmile.inspectDistance(0));await capture('chase');
  const {renderer,performance:settings,vehicle}=await page.evaluate(()=>{
    const gl=window.__inspectionView.renderer.getContext(),debug=gl.getExtension('WEBGL_debug_renderer_info');
    const {performance,vehicle}=window.__midmile.snapshot();
    return {renderer:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):'unavailable',performance,vehicle};
  });
  if(native&&(/swiftshader|llvmpipe|software/i.test(renderer)||process.platform==='win32'&&!/D3D11/i.test(renderer)))throw Error('Expected hardware rendering: '+renderer);
  if(['trees','grass','shadows','terrain','distant'].some(k=>settings.graphics[k]!==quality))throw Error('Preset mismatch');
  const single=quality==='Low';
  if(vehicle.headlights.filter(l=>l.visible&&l.shadow&&l.intensity>0).length!==(single?1:2))throw Error('Wrong active projector count');
  if(process.argv.includes('--polish')){
    const observations=await inspectPolish(page,capture,captureKey);
    await writeFile(`test-results/overhaul-${captureKey}-polish.json`,JSON.stringify({quality,renderer,observations,errors},null,2));
    if(errors.length)throw Error(errors.join('\n'));
    console.log({quality,renderer,errors});
    await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
    await page.close();
    continue;
  }
  const shadows=await page.evaluate(inspectShadowCards);
  for(const shot of shadows){
    await writeFile(`test-results/overhaul-${captureKey}-shadow-${shot.kind}.png`,Buffer.from(shot.png.split(',')[1],'base64'));
    delete shot.png;
  }
  console.log({quality,renderer,shadows});
  if(shadows[0].coverage<.5||shadows[0].coverage>.75||shadows.slice(1).some(s=>s.coverage<.01||s.coverage>.95))throw Error('Tree shadow missing or opaque card detected');
  {
    const bore=await page.evaluate(async()=>{const {tunnelPlan}=await import('/src/frontend/world/road.ts');for(let i=0;i<100;i++){const t=tunnelPlan(i,1942);if(t)return t;}throw Error('No seeded tunnel.');});
    const scenes=[['tunnel-portal',bore.start-8],['tunnel-interior',bore.center]];
    if(process.argv.includes('--mountains'))scenes.push(['tunnel-approach',bore.start-55],['tunnel-exit',bore.end-20],['mountain-pass',393000],['river-bench',207000]);
    for(const [name,z] of scenes){await page.evaluate(z=>window.__midmile.inspectDistance(z),z);await capture(name);}
    await page.evaluate(()=>window.__midmile.inspectDistance(0));
  }
  if(process.argv.includes('--prepolish')){
    const spans=await page.evaluate(async()=>{const {viaductsIn}=await import('/src/frontend/world/road.ts');for(let i=0;i<30;i++){const spans=viaductsIn(i,1942);if(spans.length)return spans;}return [];});
    if(!spans.length)throw Error('Expected geography-selected viaduct.');
    const v=spans[0];await page.evaluate(z=>window.__midmile.inspectDistance(z),(v.start+v.end)/2);await capture('viaduct-chase');
    await page.evaluate(()=>window.__midmile.inspectCamera([-14,6,-17],[0,-7,17]));await capture('viaduct-supports');
    await page.evaluate(async()=>{
      const {roadAt}=await import('/src/frontend/world/road.ts'),{terrainMeshHeight}=await import('/src/frontend/world/terrain-grid.ts');const p=window.__midmile.snapshot(),r=roadAt(p.z,1942),c=Math.cos(r.heading),s=Math.sin(r.heading);let eye;
      for(const side of [-24,24]){const dx=c*side-s*20,dz=-s*side-c*20,y=terrainMeshHeight(p.x+dx,p.z+dz,1942)+2.2-p.y;if(!eye||y<eye[1])eye=[side,y,-20];}
      await window.__midmile.inspectCamera(eye,[0,-1,16]);
    });await capture('viaduct-soffit');

    for(const [name,z] of [['bridge-start',v.start-5],['bridge-end',v.end+5],['river-bank-span',26780],['land-embankment',9000]]){
      await page.evaluate(z=>window.__midmile.inspectDistance(z),z);
      if(name==='land-embankment'||name==='river-bank-span')await page.evaluate(async()=>{
        const {roadAt,riverChannelAt}=await import('/src/frontend/world/road.ts'),{terrainMeshHeight}=await import('/src/frontend/world/terrain-grid.ts');
        const p=window.__midmile.snapshot(),r=roadAt(p.z,1942),c=Math.cos(r.heading),s=Math.sin(r.heading),dx=24,dz=-25;
        const x=p.x+c*dx+s*dz,z=p.z-s*dx+c*dz,water=riverChannelAt(z,1942);
        const y=Math.max(terrainMeshHeight(x,z,1942),Math.abs(x-water.x)<water.halfWidth?water.y:-Infinity)+3;
        await window.__midmile.inspectCamera([dx,y-p.y,dz],[0,1,35]);
      });
      await capture(name);
    }
    await page.evaluate(z=>window.__midmile.inspectDistance(z),(v.start+v.end)/2);
    const rock=await page.evaluate(async()=>{const {roadAt}=await import('/src/frontend/world/road.ts'),{terrainMeshHeight}=await import('/src/frontend/world/terrain-grid.ts');const p=window.__midmile.snapshot();let best={slope:0,x:0,y:0,z:0};
      for(let dz=20;dz<=200;dz+=20)for(let side=-180;side<=180;side+=12){if(Math.abs(side)<10)continue;const z=p.z+dz,x=roadAt(z,1942).x+side,y=terrainMeshHeight(x,z,1942),slope=Math.hypot(terrainMeshHeight(x+2,z,1942)-y,terrainMeshHeight(x,z+2,1942)-y)/2;if(slope>best.slope)best={slope,x,y,z};}
      const heading=roadAt(p.z,1942).heading,local=(x,y,z)=>[(x-p.x)*Math.cos(heading)-(z-p.z)*Math.sin(heading),y-p.y,(x-p.x)*Math.sin(heading)+(z-p.z)*Math.cos(heading)];
      return {slope:best.slope,eye:local(best.x-18,best.y+11,best.z-25),target:local(best.x,best.y+2,best.z)};
    });
    await page.evaluate(r=>window.__midmile.inspectCamera(r.eye,r.target),rock);await capture('rock-face');
    const geology=await page.evaluate(async()=>{
      const {roadAt,terrainHeight}=await import('/src/frontend/world/road.ts'),{terrainRow}=await import('/src/frontend/world/terrain-grid.ts');const p=window.__midmile.snapshot();let best={score:0,x:0,y:0,z:0};
      for(let dz=0;dz<=400;dz+=20){const z=Math.round((p.z+dz)/10)*10,row=terrainRow(z,1942);for(let i=0;i<row.x.length;i++){
        const x=row.x[i],y=row.y[i],d=Math.abs(x-roadAt(z,1942).x);if(d<160||d>1500)continue;
        const delta=Math.abs(y-terrainHeight(x,z,1942)),score=delta*(1-row.normals[i*3+1]);if(score>best.score)best={score,x,y,z};
      }}
      if(best.score<1)throw Error('No shaped exposed mountain in inspection region.');
      const heading=roadAt(p.z,1942).heading,local=(x,y,z)=>[(x-p.x)*Math.cos(heading)-(z-p.z)*Math.sin(heading),y-p.y,(x-p.x)*Math.sin(heading)+(z-p.z)*Math.cos(heading)];
      return {score:best.score,eye:local(best.x-100,best.y+35,best.z-150),target:local(best.x,best.y-10,best.z)};
    });
    await page.evaluate(r=>window.__midmile.inspectCamera(r.eye,r.target),geology);await capture('geological-ridge');
    await page.evaluate(()=>window.__midmile.inspectDistance(0));
  }
  const beams=[];
  const projectors=single?[['unlit',-1],['central',0]]:[['unlit',-1],['left',0],['right',1]];
  for(const [name,lamp] of projectors){await page.evaluate(lamp=>window.__midmile.inspectHeadlights(lamp),lamp);beams.push(await capture(name));}
  const illumination=await page.evaluate(async images=>{
    const pixels=await Promise.all(images.map(async url=>{const img=new Image();img.src=url;await img.decode();const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const ctx=c.getContext('2d');ctx.drawImage(img,0,0);return ctx.getImageData(0,0,img.width,img.height);}));
    return pixels.slice(1).map(data=>{let energy=0,centre=0;for(let y=Math.floor(data.height*.43);y<data.height*.74;y++)for(let x=Math.floor(data.width*.2);x<data.width*.8;x++){const i=(y*data.width+x)*4;const light=Math.max(0,(data.data[i]+data.data[i+1]+data.data[i+2]-pixels[0].data[i]-pixels[0].data[i+1]-pixels[0].data[i+2])/3);energy+=light;centre+=x*light;}return {energy,centroidX:centre/energy};});
  },beams);
  if(!illumination.every(beam=>beam.energy>1000)||(!single&&illumination[1].centroidX-illumination[0].centroidX<2))throw new Error(`Headlight isolation failed: ${JSON.stringify(illumination)}`);
  await page.evaluate(lamp=>window.__midmile.inspectHeadlights(lamp),single?0:2);
  await inspectOptics('night');
  await page.evaluate(()=>window.__midmile.inspectCamera([.2,1.2,-4.6],[0,.63,-2.5]));await capture('tail');
  await page.evaluate(()=>window.__midmile.inspectCamera([-6,2.3,12],[-13,4,25]));await capture('roadside');
  const crossing=await page.evaluate(()=>window.__midmile.snapshot().crossing);
  await page.evaluate(z=>window.__midmile.inspectDistance(z-18),crossing);
  await page.evaluate(()=>window.__midmile.inspectCamera([5,3,-6],[1,-1,24]));await capture('bridge');
  await page.evaluate(z=>window.__midmile.inspectDistance(z+100),crossing);
  await page.evaluate(async()=>{
    const {riverChannelAt,roadAt}=await import('/src/frontend/world/road.ts');
    const p=window.__midmile.snapshot(),road=roadAt(p.z,1942);
    const c=Math.cos(road.heading),s=Math.sin(road.heading);
    const local=(dz,offset,h)=>{
      const river=riverChannelAt(p.z+dz,1942),dx=river.x-p.x+offset;
      return [dx*c-dz*s,river.y-p.y+h,dx*s+dz*c];
    };
    await window.__midmile.inspectCamera(local(0,-4,2.45),local(30,0,0));
  });await capture('water');
  for(const time of [7,31,300,65535]){await page.evaluate(time=>window.__waterInspectionTime=time,time);await capture(`water-${time}`);}
  await page.evaluate(()=>delete window.__waterInspectionTime);
  if(process.argv.includes('--forest'))for(const z of [1500,4000,9000,27000]){
    await page.evaluate(z=>window.__midmile.inspectDistance(z),z);
    await page.evaluate(()=>window.__midmile.inspectSpeed(350/3.6));await capture(`forest-${z}`);
  }
  await page.evaluate(()=>window.__midmile.inspectCamera([0,3,0],[-40,93,25]));await capture('moon-stars');
  // Exercise the real HUD state as well as the lamp-isolation diagnostic.
  await page.keyboard.press('Escape');await resume(page);await page.keyboard.press('c');await page.waitForTimeout(400);await capture('lights-off');
  const lightsOff=await page.evaluate(()=>window.__midmile.snapshot().vehicle);
  if(lightsOff.lightsOn||lightsOff.tailEmission||lightsOff.rearIntensity||lightsOff.headlights.some(l=>l.visible||l.shadow||l.intensity||l.shadowUpdates||l.shadowStrength))throw Error('Lights Off retained illumination.');
  await page.keyboard.press('Escape');await resume(page);await page.keyboard.press('c');await page.waitForTimeout(400);await capture('lights-on');
  await page.evaluate(()=>window.__midmile.inspectDistance(0));const before=await page.evaluate(()=>window.__midmile.snapshot());
  await page.evaluate(()=>window.__midmile.inspectSpeed(350/3.6));await capture('speed');const speed=await page.evaluate(()=>window.__midmile.snapshot());
  const climate=async(time,weather,name)=>{
    await page.keyboard.press('Escape');await openSettings(page);
    await page.locator(`[data-time="${time}"]`).click();
    await page.locator(`[data-weather="${weather}"]`).click();
    await resume(page);
    await page.waitForTimeout(1300);
    await capture(name);
  };
  await page.evaluate(()=>window.__midmile.inspectDistance(0));
  await climate('Golden Hour','Clear','golden');
  await inspectOptics('golden');
  await climate('Day','Rain','rain');
  await climate('Day','Clear','day');
  await inspectOptics('day');
  for(const [name,eye,target] of [
    ['front',[3.1,1.45,5],[0,.5,0]],['rear',[-2.4,1.3,-5.2],[0,.57,-1.15]],
    ['nose',[0,1.25,3.7],[0,.52,1.95]],['wheel',[2.7,.47,1.5],[.88,.4,1.42]],
    ['side',[5.4,1,0],[0,.57,0]],['grass',[-5,.68,4],[-9,.5,10]],
  ]){
    await page.evaluate(args=>window.__midmile.inspectCamera(...args),[eye,target]);await capture(name);
  }
  await page.evaluate(()=>window.__midmile.inspectDistance(0));
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.screenshot({path:`test-results/overhaul-${captureKey}-paused.png`});
  await page.locator('#landing-settings').click();await page.screenshot({path:`test-results/overhaul-${captureKey}-settings.png`});
  await page.locator('#settings-back').click();await page.locator('#landing-about').click();await page.screenshot({path:`test-results/overhaul-${captureKey}-about.png`});
  await page.locator('#about-back').click();
  await writeFile(`test-results/overhaul-${captureKey}.json`,JSON.stringify({quality,renderer,settings,shadows,before,speed,illumination,lightsOff,errors},null,2));
  if(errors.length)throw new Error(errors.join('\n'));console.log({engine,headlights:before.vehicle.headlights,illumination,speedRendering:speed.performance,errors});
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  await page.close();
  }
}finally{await browser?.close();await server.close();}
