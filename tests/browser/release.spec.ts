import {test,expect} from '@playwright/test';
test('production frontend uses the separate static origin and preserves saved preferences',async({page,request})=>{
 await page.addInitScript(()=>{
  if (localStorage.getItem('other.application') !== null) return;
  localStorage.setItem('other.application','untouched');
  localStorage.setItem('rimmile.preferences.v1',JSON.stringify({version:3,transmission:'Manual'}));
  localStorage.setItem('rimmile.distance.metres','1234');
 });
 const errors:string[]=[],media:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 page.on('response',response=>{if(/\.(webp|mp3|bin)$/.test(response.url())){media.push(response.url());expect(response.url()).toMatch(/^http:\/\/127\.0\.0\.1:8787\/v\/[a-f0-9]+\//);expect(response.headers()['access-control-allow-origin']).toBe('*');expect(response.headers()['cache-control']).toContain('immutable');}});
 await page.goto('./');await expect(page.locator('#play')).toHaveText('- Drive -',{timeout:60000});
 expect(await page.evaluate(()=>[
  localStorage.getItem('rimmile.preferences.v1'),localStorage.getItem('rimmile.distance.metres'),
  localStorage.getItem('other.application'),localStorage.getItem('midmile.distance.metres')
 ])).toEqual([null,null,'untouched',null]);
 await expect(page.locator('[data-transmission="Automatic"]')).toHaveAttribute('aria-pressed','true');
 await page.evaluate(()=>localStorage.setItem('midmile.distance.metres','321'));
 await page.locator('#landing-about').click();
 await expect(page.locator('.about-content')).toHaveCSS('text-align','left');
 await expect(page.locator('.site-credit')).toHaveCSS('text-align','left');
 await page.locator('#about-back').click();
 const audio=await page.evaluate(()=>typeof AudioContext!=='undefined');
 await page.locator('#landing-settings').click();await page.locator('[data-transmission="Manual"]').click();
 const setting=page.locator(audio?'#engine':'#handling-grip');
 if(!audio)await expect(page.locator('#engine')).toBeDisabled();
 await expect(page.locator('[data-time="Night"]')).toHaveAttribute('aria-pressed','true');
 await page.locator('[data-time="Golden Hour"]').click();
 await page.locator('[data-weather="Rain"]').click();
 await setting.fill('38');await setting.dispatchEvent('input');await page.reload();await page.locator('#landing-settings').click();await expect(setting).toHaveValue('38');await expect(page.locator('[data-transmission="Manual"]')).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('[data-time="Golden Hour"]')).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('[data-weather="Rain"]')).toHaveAttribute('aria-pressed','true');
 expect(await page.evaluate(()=>localStorage.getItem('midmile.distance.metres'))).toBe('321');
 await page.locator('#settings-back').click();await page.locator('#play').click();await expect(page.locator('#hud')).toBeVisible({timeout:60000});
 if(await page.locator('#play').isVisible())await page.locator('#play').click();
 const transmission=page.locator('#transmission-status');
 await page.keyboard.press('q');
 await expect(transmission).toHaveText('Manual \u00b7 Gear 2');
 // The clutch cooldown is measured in simulation time. Wait for the
 // corresponding notice to clear, even if the first GPU frames are slow.
 await expect(transmission).toBeEmpty({timeout:60000});
 await page.keyboard.press('e');
 await expect(transmission).toHaveText('Manual \u00b7 Gear 1');
 const speed=page.locator('#speed');
 await page.keyboard.down('w');
 try{
  // Software WebGL and terrain generation can delay the first physics steps.
  await expect.poll(async()=>Number(await speed.textContent()),{timeout:15000}).toBeGreaterThan(0);
 }finally{
  await page.keyboard.up('w');
 }
 await page.keyboard.press('Escape');await expect(page.locator('#play')).toHaveText('- Resume -');
 await page.setViewportSize({width:1000,height:700});await page.screenshot({path:test.info().outputPath('cross-origin.png')});
 expect(media.some(url=>url.endsWith('/models/midmile-vehicle.bin'))).toBe(true);
 expect([...new Set(media.filter(url=>url.endsWith('.webp')))]).toHaveLength(11);if(await page.evaluate(()=>typeof AudioContext!=='undefined')){for(const name of ['night-crickets','rain','thunder'])expect(media.some(url=>url.endsWith('/audio/'+name+'.mp3'))).toBe(true);expect(media.some(url=>url.endsWith('/audio/midmile-engine.bin'))).toBe(true);}
 const missing=await request.get('http://127.0.0.1:8787/missing.webp');expect(missing.status()).toBe(404);
 expect(await page.evaluate(()=>'__midmile' in window)).toBe(false);expect(errors).toEqual([]);
});
test('failed external landscape request retains retry and menu access',async({page})=>{
 let fail=true;await page.route('**/asphalt_02-albedo.webp',route=>fail?route.abort():route.continue());
 await page.goto('./');await expect(page.locator('#play')).toHaveText('- Retry -',{timeout:60000});
 await page.locator('#landing-about').click();await expect(page.locator('#about-page')).toBeVisible();await page.locator('#about-back').click();
 fail=false;await page.locator('#play').click();await expect(page.locator('#hud')).toBeVisible({timeout:60000});
});

test('external vehicle failure cannot silently select a placeholder',async({page})=>{
 let fail=true;await page.route('**/models/midmile-vehicle.bin',route=>fail?route.abort():route.continue());
 await page.goto('./');await expect(page.locator('#play')).toHaveText('- Retry -',{timeout:60000});await expect(page.locator('#hud')).toBeHidden();
 fail=false;await page.locator('#play').click();await expect(page.locator('#hud')).toBeVisible({timeout:60000});
});
