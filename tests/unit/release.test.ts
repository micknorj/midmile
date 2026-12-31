import {it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
it('reviewed asset manifest matches each public file and excludes private media',()=>{
 const manifest=JSON.parse(readFileSync('assets/manifest.json','utf8'));
 expect(manifest.assets).toHaveLength(16);
 for(const entry of manifest.assets){
  expect(entry.file).toMatch(/^(textures\/.*\.webp|audio\/.*\.mp3|models\/midmile-vehicle\.bin|audio\/midmile-engine\.bin)$/);
  expect(entry.file).not.toMatch(/private|reference|wav|glb/i);
  expect(createHash('sha256').update(readFileSync('assets/'+entry.file)).digest('hex')).toBe(entry.sha256);
 }
});

it('distant trees begin beyond both headlight influence and nearby moon shadow coverage',async()=>{
 const {treeMiddleDistance}=await import('../../src/frontend/world/tree-config');
 const {CHASE}=await import('../../src/frontend/vehicle/config');
 for(const budget of [.65,.82,1])for(const height of [1,8,15,25,40])for(const scale of [.75,1,1.5])expect(treeMiddleDistance(height,scale,budget)-15-CHASE.distance).toBeGreaterThan(125);
});


it('finite-light guard preserves independent projector, shadow and lighting evaluation',async()=>{
 const {FINITE_LIGHTS_FRAGMENT,finiteSpotLightChunk}=await import('../../src/frontend/rendering/finite-lights');
 const {ShaderChunk}=await import('three');
 const before=ShaderChunk.lights_fragment_begin;
 const after=finiteSpotLightChunk();
 expect(FINITE_LIGHTS_FRAGMENT).toContain('mix(1.0, getShadow( directionalShadowMap');
 const start=after.indexOf('if ( directLight.visible ) { // midmile finite-light begin');
 const end=after.indexOf('} // midmile finite-light end');
 expect(start).toBeGreaterThan(after.indexOf('getSpotLightInfo( spotLight'));
 const guarded=after.slice(start,end);
 for(const operation of ['texture2D( spotLightMap','getShadow( spotShadowMap','RE_Direct( directLight'])expect(guarded).toContain(operation);
 // Removing only the guard reconstructs the vendor block byte-for-byte: no
 // attenuation/shadow/BRDF math, light loop or other light type is changed.
 expect(after.replace('\n\t\tif ( directLight.visible ) { // midmile finite-light begin','').replace('\n\t\t} // midmile finite-light end','')).toBe(before);
 expect(()=>finiteSpotLightChunk('changed vendor layout')).toThrow('Unsupported spotlight shader layout');
});


it('release targets the midmile static Worker without changing asset paths or Pages base',()=>{
 const config=JSON.parse(readFileSync('wrangler.jsonc','utf8'));
 expect(config.name).toBe('midmile');
 expect(config.assets).toEqual({directory:'./dist/cloudflare',html_handling:'none',not_found_handling:'none',run_worker_first:false});
 expect(config.workers_dev).toBe(true);
 expect(config).not.toHaveProperty('main');
 const vite=readFileSync('vite.config.ts','utf8');
 expect(vite).toContain("'/midmile/'");
});


it('preserves all five published revisions independently of the live manifest',async()=>{
 const {reviewedAssets,retainedGenerations}=await import('../../scripts/asset-manifest.mjs');
 const current=await reviewedAssets();
 const snapshots=await retainedGenerations({...current,revision:'next',entries:[],manifest:{version:1,assets:[]}});
 expect(snapshots).toHaveLength(5);
 const [checkpoint,published,initial,legacy,previous]=snapshots;
 expect(checkpoint.revision).toBe('4d6364d5fff0b1559887');
 expect(checkpoint.entries).toHaveLength(16);
 const vehicle='models/midmile-vehicle.bin';
 expect(checkpoint.entries.find(e=>e.file===vehicle)?.source.replaceAll('\\','/').endsWith('/retained/'+checkpoint.revision+'/'+vehicle)).toBe(true);
 expect(checkpoint.entries.filter(e=>e.file!==vehicle)).toEqual(current.entries.filter(e=>e.file!==vehicle));
 expect(published.revision).toBe('1740d659751e91626177');
 expect(published.entries).toHaveLength(16);
 for(const snapshot of snapshots)for(const entry of snapshot.entries){
  expect(createHash('sha256').update(readFileSync(entry.source)).digest('hex')).toBe(entry.sha256);
 }
 expect(await retainedGenerations(current)).toEqual(snapshots.filter(s=>s.revision!==current.revision));
 expect(initial.revision).toBe('1fa98ab38a5619fdf9ec');
 expect(initial.entries).toHaveLength(14);
 expect(initial.entries).toEqual(published.entries.filter(e=>!['audio/rain.mp3','audio/thunder.mp3'].includes(e.file)));
 expect(legacy.revision).toBe('be07aa8235f7fa9dfaee');
 expect(legacy.entries.map(entry=>entry.sha256)).toEqual(initial.entries.map(entry=>entry.sha256));
 expect(legacy.entries.map(entry=>entry.file)).toContain('models/rimmile-vehicle.bin');
 expect(previous.revision).toBe('5626dc54408b6d1b39fa');expect(previous.entries).toHaveLength(12);
});

it('Pages assets retain the verified lowercase base and independent Worker configuration',()=>{
 const read=(name:string)=>readFileSync(name,'utf8');
 expect(read('scripts/asset-plugin.mjs')).toContain("pagesBase='/midmile/'");expect(read('scripts/validate-build.mjs')).toContain('checkedPagesBase');
 for(const file of ['vite.config.ts','tests/playwright.production.config.ts','tests/playwright.release.config.ts']){expect(read(file)).toContain('/midmile/');expect(read(file)).not.toContain('/Midmile/');}
 expect(read('README.md')).toMatch(/^# Midmile(?:\r?\n|$)/);
 expect(JSON.parse(read('wrangler.jsonc')).name).toBe('midmile');
});

it('Pages releases use the published lowercase path independently of metadata',async()=>{
 const {checkedPagesBase}=await import('../../scripts/asset-manifest.mjs');
 expect(checkedPagesBase()).toBe('/midmile/');expect(checkedPagesBase('')).toBe('/midmile/');
 expect(checkedPagesBase('/Midmile')).toBe('/Midmile/');expect(checkedPagesBase('/')).toBe('/');
 for(const invalid of ['https://example.test/','//elsewhere/','/../','/a/./','/midmile/?x=1','/midmile/#x','/a\\b/'])expect(()=>checkedPagesBase(invalid)).toThrow('Pages base');
 const workflow=readFileSync('.github/workflows/pages.yml','utf8');
 expect(workflow).toMatch(/^\s+VITE_PAGES_BASE_PATH: \/midmile\/$/m);
 expect(workflow).not.toContain('outputs.base_path');
});
