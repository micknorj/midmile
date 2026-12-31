import {readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {VEHICLE_ASSET,VEHICLE_HEADER,VEHICLE_KEY,VEHICLE_SHA256} from '../src/frontend/vehicle/package.ts';
import {encodeVehicle} from './vehicle-resource.mjs';
import {reviewedAssets,retainedGenerations} from './asset-manifest.mjs';

// Run from the repository root with BLENDER_BIN pointing at Blender 5.1.2.
// The reviewed rig comes from the previous incorporated release. Pipe it
// straight to Blender, keeping all raw sources out of the workspace output.
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const rig=await readFile('assets/retained/1740d659751e91626177/'+VEHICLE_ASSET);
const key=await crypto.subtle.importKey('raw',VEHICLE_KEY,'AES-GCM',false,['decrypt']);
const input=Buffer.from(await crypto.subtle.decrypt({name:'AES-GCM',iv:rig.subarray(16,28),additionalData:VEHICLE_HEADER},key,rig.subarray(28)));
if(hash(input)!=='7980bcc8059c823377352bef1091088ede0385e6a8551712bdb90ce8cd024288')throw Error('Unexpected rig');
const scratch=resolve('.local/vehicle-review'), preview=resolve(scratch,'vehicle-preview.glb');
await mkdir(scratch,{recursive:true});
const result=spawnSync(process.env.BLENDER_BIN||'blender',[
  '-b','--factory-startup','--disable-autoexec','--offline-mode','--python-exit-code','1','-P','scripts/vehicle-preview.py'
],{input,env:{...process.env,TMP:scratch,TEMP:scratch,BLENDER_USER_CONFIG:resolve(scratch,'config')}});
if(result.status!==0)throw Error('Check Blender executable, master integrity and panel geometry.');
const source=await readFile(preview);
if(process.argv.includes('--preview')){
  console.log({previewReady:true,decoded:hash(source)});
}else{
  // A different Blender export would fail the runtime integrity check.
  // Keep the approved package intact until the preview has been reviewed.
  if(hash(source)!==VEHICLE_SHA256)throw Error('Vehicle export differs from the approved preview. Review before updating VEHICLE_SHA256.');
  const output=encodeVehicle(source);
  const live=await reviewedAssets();
  const history=await retainedGenerations({revision:''});
  // Repacking an identical resource is safe. Changing it requires an
  // independently readable snapshot of the currently published bytes.
  const published=live.entries.find(e=>e.id===VEHICLE_ASSET);
  const retained=history.find(g=>g.revision===live.revision)?.entries.find(e=>e.id===VEHICLE_ASSET);
  if(hash(output)!==published.sha256&&(!retained||retained.source===published.source))
    throw Error('Pin the live vehicle and manifest before replacing the package.');
  await writeFile('assets/'+VEHICLE_ASSET,output);
  await rm(preview);
  const manifest=JSON.parse(await readFile('assets/manifest.json','utf8'));
  const entry=manifest.assets.find(item=>item.id===VEHICLE_ASSET);
  Object.assign(entry,{bytes:output.length,sha256:hash(output)});
  await writeFile('assets/manifest.json',JSON.stringify(manifest,null,2)+'\n');
  console.log({decoded:hash(source),sha256:hash(output),bytes:output.length});
}
