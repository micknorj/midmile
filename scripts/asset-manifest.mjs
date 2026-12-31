import {readFile,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,relative,isAbsolute} from 'node:path';
export const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
// A snapshot pins the entire ordered manifest, including historical URL names.
// Only unchanged, hash-identical files share storage with the live release.
const snapshots = Object.freeze({
 '4d6364d5fff0b1559887':'assets/retained/4d6364d5fff0b1559887.json',
 '1740d659751e91626177':'assets/retained/1740d659751e91626177.json',
 '1fa98ab38a5619fdf9ec':'assets/retained/1fa98ab38a5619fdf9ec.json',
 'be07aa8235f7fa9dfaee':'assets/retained/be07aa8235f7fa9dfaee.json',
 '5626dc54408b6d1b39fa':'assets/previous-manifest.json',
});
const archived = new Set(['audio/night-crickets.mp3','audio/rain.mp3','audio/thunder.mp3','models/midmile-vehicle.bin']);

export async function reviewedAssets(manifestPath='assets/manifest.json'){
 const root=await realpath('assets'),manifest=JSON.parse(await readFile(manifestPath,'utf8'));
 if(manifest.version!==1||!Array.isArray(manifest.assets)||!manifest.assets.length)throw Error('Invalid public asset manifest');
 const revision=hash(Buffer.from(JSON.stringify(manifest))).slice(0,20);
 const pinned=Object.keys(snapshots).find(id=>snapshots[id]===manifestPath);
 if(pinned&&pinned!==revision)throw Error('Published manifest changed: '+pinned);
 const seen=new Set(),entries=[];
 for(const entry of manifest.assets){
  const name=pinned==='be07aa8235f7fa9dfaee'?entry.file.replace('rimmile-','midmile-'):entry.file;
  if(entry.id!==entry.file||! /^(textures\/[a-z0-9_/-]+\.webp|audio\/[a-z0-9_-]+\.mp3|models\/midmile-vehicle\.bin|audio\/midmile-engine\.bin)$/.test(name)||seen.has(entry.id))throw Error('Unapproved/duplicate public asset');
  // The December checkpoint already uses the remastered audio. Only its
  // vehicle changed this time. Older releases retain their own media.
  const archive=pinned==='4d6364d5fff0b1559887'
    ? (name==='models/midmile-vehicle.bin'?pinned:null)
    : (pinned&&archived.has(name)?'1740d659751e91626177':null);
  const path=archive?'retained/'+archive+'/'+name:name;
  seen.add(entry.id);const file=await realpath(resolve(root,path)),within=relative(root,file);
  if(isAbsolute(within)||within.startsWith('..'))throw Error('Asset escaped reviewed root');
  const bytes=await readFile(file);
  if(bytes.length!==entry.bytes||hash(bytes)!==entry.sha256||bytes.length>25*1024*1024)throw Error('Asset integrity/size failed: '+entry.id);
  if(!['CC0-1.0','All Rights Reserved','CGTrader-Royalty-Free-No-AI','Owner-Confirmed-Recording-Permission'].includes(entry.license)||entry.mime!==(entry.file.endsWith('.bin')?'application/octet-stream':entry.file.endsWith('.mp3')?'audio/mpeg':'image/webp'))throw Error('Unreviewed asset rights/type');
  if(name==='models/midmile-vehicle.bin'&&entry.license!=='CGTrader-Royalty-Free-No-AI')throw Error('Vehicle license must remain CGTrader Royalty Free No AI');
  if(name==='audio/midmile-engine.bin'&&entry.license!=='Owner-Confirmed-Recording-Permission')throw Error('Engine recording permission must be preserved');
  entries.push({...entry,source:file});
 }
 if(manifestPath==='assets/manifest.json'&&['models/midmile-vehicle.bin','audio/midmile-engine.bin'].some(id=>!seen.has(id)))throw Error('Required vehicle/engine resource missing from public manifest');
 return {manifest,entries,revision};
}
export async function retainedGenerations({revision}) {
 const generations=await Promise.all(Object.values(snapshots).map(path=>reviewedAssets(path)));
 return generations.filter(generation=>generation.revision!==revision);
}
export function checkedAssetBase(value){
 if(!value)return '';
 const url=new URL(value);
 if(url.username||url.password||url.search||url.hash||!(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost'].includes(url.hostname)))throw Error('Asset URL must be HTTPS, or loopback HTTP for local verification');
 return url.href.replace(/\/$/,'');
}

// Local builds default to the same lowercase project path as the Pages release.
export function checkedPagesBase(value='/midmile/'){
 const raw=value||'/midmile/',base=raw.endsWith('/')?raw:raw+'/';
 if(!/^\/(?:[A-Za-z0-9_.~-]+\/)*$/.test(base)||base.split('/').some(part=>part==='.'||part==='..'))throw Error('Pages base must be an absolute path without query, fragment or traversal');
 return base;
}
