import {test,expect} from './fixtures';
test('independent graphics change actual budgets, persist, and keep a fixed paused viewport',async({page})=>{
 test.setTimeout(180000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.goto('/');await page.locator('#play').click();await expect(page.locator('#hud')).toBeVisible({timeout:60000});await page.keyboard.press('Escape');
 const snap=()=>page.evaluate(()=>window.__midmile.snapshot() as unknown as {x:number;y:number;z:number;detailRadius:number;forest:{trees:number;near:number;grass:number};performance:{scale:number;moonShadowSize:number;graphics:Record<string,string>};renderBudgets:{terrainIndices:number;horizonIndices:number};viewport:{aspect:number;width:number;height:number}});
 const measured:Record<string,number[]>={};
 const initial=await snap();await page.locator('#landing-settings').click();await expect(page.getByText('Quality',{exact:true})).toHaveCount(0);
 for(const key of ['resolution','shadows','trees','grass','terrain','distant']){
  measured[key]=[];for(const value of ['Low','High']){
   const option=page.locator(`[data-graphics="${key}"][data-value="${value}"]`);
   await option.click();
   await expect(option).toHaveAttribute('aria-pressed','true');
   await expect.poll(async()=>(await snap()).performance.graphics[key],{message:key,timeout:20000}).toBe(value);
   const p=await snap();expect([p.x,p.y,p.z]).toEqual([initial.x,initial.y,initial.z]);expect(p.detailRadius).toBe(500);expect(p.forest.trees).toBe(initial.forest.trees);
   if(key==='resolution')expect(p.performance.scale).toBe(value==='Low'?.65:1);
   if(key==='shadows')expect(p.performance.moonShadowSize).toBe(value==='Low'?512:2048);
   measured[key].push(key==='resolution'?p.viewport.width:key==='shadows'?p.performance.moonShadowSize:key==='trees'?p.forest.near:key==='grass'?p.forest.grass:key==='terrain'?p.renderBudgets.terrainIndices:p.renderBudgets.horizonIndices);
  }
 }
 for(const key of Object.keys(measured))expect(measured[key][1],key+' actual render budget').toBeGreaterThan(measured[key][0]);
 await page.evaluate(()=>{document.getElementById('settings-page')!.scrollTop=0;});
 await page.screenshot({path:`test-results/graphics-settings-${test.info().project.name}.png`});
 const layout=await page.evaluate(()=>{const root=document.documentElement,screen=document.getElementById('settings-page')!,canvas=document.getElementById('game')!;screen.scrollTop=screen.scrollHeight;return {window:innerWidth,doc:root.clientWidth,scroll:root.scrollTop,overflow:root.scrollWidth,canvas:canvas.getBoundingClientRect().toJSON(),menuScroll:screen.scrollTop};});
 expect(layout.doc).toBe(layout.window);expect(layout.scroll).toBe(0);expect(layout.overflow).toBeLessThanOrEqual(layout.window);expect(layout.menuScroll).toBeGreaterThan(0);expect(layout.canvas.width).toBe(layout.window);
 await page.setViewportSize({width:1100,height:700});await expect.poll(async()=>(await snap()).viewport.aspect).toBe(1100/700);
 await page.evaluate(()=>{window.dispatchEvent(new Event('pageshow'));document.dispatchEvent(new Event('visibilitychange'));});expect((await snap()).performance.graphics.resolution).toBe('High');
 await page.reload();await page.locator('#landing-settings').click();for(const key of ['resolution','shadows','trees','grass','terrain','distant'])await expect(page.locator(`[data-graphics="${key}"][data-value="High"]`)).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('#scene')).toBeVisible({timeout:60000});expect(errors).toEqual([]);
});
test('legacy Quality migrates and partially corrupt graphics preserve unrelated saved settings',async({page})=>{
 test.setTimeout(120000);await page.goto('/');await page.evaluate(()=>localStorage.setItem('midmile.preferences.v1',JSON.stringify({version:1,quality:'Low',handling:{balance:.42,grip:-.25},volumes:{master:.33},lights:false})));await page.reload();await page.locator('#landing-settings').click();
 for(const key of ['resolution','shadows','trees','grass','terrain','distant'])await expect(page.locator(`[data-graphics="${key}"][data-value="Low"]`)).toHaveAttribute('aria-pressed','true');await expect(page.locator('#handling-balance')).toHaveValue('42');
 await page.locator('[data-graphics="trees"][data-value="High"]').click();expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('midmile.preferences.v1')!).version)).toBe(4);
 await page.evaluate(()=>{const key='midmile.preferences.v1',v=JSON.parse(localStorage.getItem(key)!);v.graphics.shadows='Invalid';v.graphics.resolution=Infinity;localStorage.setItem(key,JSON.stringify(v));});await page.reload();await page.locator('#landing-settings').click();
 await expect(page.locator('[data-graphics="trees"][data-value="High"]')).toHaveAttribute('aria-pressed','true');await expect(page.locator('[data-graphics="shadows"][data-value="Medium"]')).toHaveAttribute('aria-pressed','true');await expect(page.locator('[data-graphics="resolution"][data-value="Auto"]')).toHaveAttribute('aria-pressed','true');await expect(page.locator('#handling-balance')).toHaveValue('42');await expect(page.locator('#master')).toHaveValue('33');
});

test('closed-throttle recordings retain comparable actual engine energy with unloaded timbre',async({page,browserName})=>{
 test.setTimeout(120000);await page.goto('/');
 const result=await page.evaluate(async()=>{
  if(typeof OfflineAudioContext==='undefined')return null;
  const {SampleEngine}=await import('../../src/frontend/audio/sample-engine');
  const energy=async(load:number)=>{const context=new OfflineAudioContext(2,48000*2,48000),voice=await SampleEngine.load(context,context.destination,new AbortController().signal);if(!voice)throw Error('Missing engine');voice.update(5000,load,0);const pcm=await context.startRendering(),samples=pcm.getChannelData(0);let sum=0;for(let i=48000;i<samples.length;i++)sum+=samples[i]*samples[i];voice.dispose();return sum/(samples.length-48000);};
  return {on:await energy(1),off:await energy(0)};
 });
 if(!result){test.skip(browserName==='webkit','Windows WebKit has no OfflineAudioContext; native Chromium exercises PCM.');return;}
 expect(result.on).toBeGreaterThan(.0001);expect(result.off).toBeGreaterThan(.000001);expect(result.off/result.on).toBeGreaterThan(.65);expect(result.off/result.on).toBeLessThan(1.4);
});

test('thunder arrives after the flash and distant returns are softer',async({page})=>{
  await page.route('**/sound-test',r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}));
  await page.goto('/sound-test');
  const result=await page.evaluate(async()=>{
    if(typeof OfflineAudioContext==='undefined')return null;
    const {EnvironmentAudio}=await import('../../src/frontend/audio/environment');
    const {Conditions}=await import('../../src/frontend/rendering/climate');
    const rate=24000;
    async function mix(seconds:number){
      const ctx=new OfflineAudioContext(2,rate*8,rate);
      const environment=new EnvironmentAudio(ctx,ctx.destination);
      await environment.ready;
      if(!environment.recording.rain||!environment.recording.thunder)throw Error('Missing weather recordings');
      const sky=new Conditions();
      sky.set({time:'Day',weather:'Thunderstorm',lightning:'Off'});
      sky.update(seconds);
      const car={x:305,y:0,z:0,seed:1942,heading:0,speed:0};
      environment.update(car,0,sky);
      const samples=(await ctx.startRendering()).getChannelData(0);
      environment.dispose();
      return {samples,delay:(sky.strike?.arrival??0)-seconds};
    }
    // Identical atmospheric layers cancel, leaving just the strike.
    const baseline=await mix(0);
    async function measure(seconds:number){
      const {samples,delay}=await mix(seconds);
      let first=-1,energy=0;
      for(let i=0;i<samples.length;i++){
        const delta=samples[i]-baseline.samples[i];
        if(first<0&&Math.abs(delta)>.0001)first=i/rate;
        energy+=delta*delta;
      }
      return {first,delay,energy};
    }
    return [await measure(6),await measure(21.056)];
  });
  if(!result){test.skip(true,'Offline audio rendering is unavailable.');return;}
  const [near,far]=result;
  for(const strike of result)expect(Math.abs(strike.first-strike.delay)).toBeLessThan(.005);
  expect(far.delay).toBeGreaterThan(near.delay);
  expect(far.energy).toBeGreaterThan(0);
  expect(far.energy).toBeLessThan(near.energy);
});

test('recorded rain crosses both loop boundaries and survives missing thunder',async({page})=>{
  await page.route('**/sound-test',r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}));
  await page.route('**/thunder.mp3*',r=>r.fulfill({status:404,body:''}));
  await page.goto('/sound-test');
  const result=await page.evaluate(async()=>{
    if(typeof OfflineAudioContext==='undefined')return null;
    const {EnvironmentAudio}=await import('../../src/frontend/audio/environment');
    const {Conditions}=await import('../../src/frontend/rendering/climate');
    const rate=24000,ctx=new OfflineAudioContext(2,rate*48,rate);
    const environment=new EnvironmentAudio(ctx,ctx.destination);
    await environment.ready;
    const sky=new Conditions();
    sky.set({time:'Day',weather:'Rain'});
    environment.update({x:305,y:0,z:0,seed:1942,heading:0,speed:0},0,sky);
    const rendered=await ctx.startRendering(),left=rendered.getChannelData(0),right=rendered.getChannelData(1);
    // The stereo difference isolates the two rain takes from centred ambience.
    let minimum=Infinity,maximum=0;
    for(let i=rate*2;i<left.length;i+=rate/10){
      let energy=0;
      for(let j=i;j<i+rate/10;j++)energy+=(left[j]-right[j])**2;
      const rms=Math.sqrt(energy/(rate/10));
      minimum=Math.min(minimum,rms);maximum=Math.max(maximum,rms);
    }
    const {rain,thunder}=environment.recording;
    environment.dispose();
    return {minimum,maximum,rain,thunder,nodes:environment.nodeCount};
  });
  if(!result){test.skip(true,'Offline audio rendering is unavailable.');return;}
  expect(result.rain).toBe(true);expect(result.thunder).toBe(false);
  expect(result.minimum).toBeGreaterThan(.001);
  expect(result.maximum).toBeLessThan(.06);
  expect(result.nodes).toBe(0);
});
