// Explicit authoring command only. Public game delivery was approved by the
// owner after source/license review. Never changes or publishes the raw masters.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {VEHICLE_ASSET,VEHICLE_SHA256} from '../src/frontend/vehicle/package.ts';
import {encodeVehicle} from './vehicle-resource.mjs';
const source=await readFile('.private/vehicle-optimized.glb');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
if(hash(source)!==VEHICLE_SHA256)throw Error('Protected optimized vehicle differs from the verified handoff');
const output=encodeVehicle(source);
await mkdir('assets/models',{recursive:true});await writeFile('assets/'+VEHICLE_ASSET,output);
const manifest=JSON.parse(await readFile('assets/manifest.json','utf8'));
const entry={id:VEHICLE_ASSET,file:VEHICLE_ASSET,sha256:hash(output),bytes:output.length,mime:'application/octet-stream',license:'CGTrader-Royalty-Free-No-AI'};
const index=manifest.assets.findIndex(asset=>asset.id===VEHICLE_ASSET);
if(index<0)manifest.assets.push(entry);else manifest.assets[index]=entry;
await writeFile('assets/manifest.json',JSON.stringify(manifest,null,2)+'\n');
console.log(`Packaged the verified optimized vehicle: ${output.length} bytes. Protected source unchanged.`);
