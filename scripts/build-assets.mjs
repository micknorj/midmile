import {mkdir,copyFile,writeFile,readdir,readFile,lstat} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {reviewedAssets,retainedGenerations} from './asset-manifest.mjs';
const current=await reviewedAssets();
const {manifest,entries,revision}=current;
const retained=await retainedGenerations(current);
const output=resolve('dist/cloudflare');
for(const directory of [dirname(output),output]){
 const info=await lstat(directory).catch(error=>{if(error.code!=='ENOENT')throw error;});
 if(info&&(!info.isDirectory()||info.isSymbolicLink()))throw Error('Build output must be an ordinary directory');
}
// Reuse generated directories. On Windows a removed directory can remain
// pending deletion long after rm resolves, breaking the next mkdir.
const copies=new Map([
 ['LICENSE','LICENSE'],
 ['poly-haven-sources.json','assets/textures/surfaces/sources.json'],
 ['nature-sources.json','assets/audio/sources.json'],
 ['vehicle-sources.json','assets/models/sources.json'],
]);
for(const generation of [{entries,revision},...retained]){
 for(const entry of generation.entries)copies.set('v/'+generation.revision+'/'+entry.file,entry.source);
}
for(const name of await readdir('assets/licenses'))copies.set('licenses/'+name,'assets/licenses/'+name);
const expected=new Set([...copies.keys(),'_headers','manifest.json','THIRD_PARTY_LICENSES.md']);
await mkdir(output,{recursive:true});
async function inspect(prefix=''){
 for(const name of await readdir(resolve(output,prefix))){
  const key=prefix+name,info=await lstat(resolve(output,key));
  if(info.isDirectory()&&!info.isSymbolicLink()&&[...expected].some(file=>file.startsWith(key+'/'))){
   await inspect(key+'/');
  }else if(!info.isFile()||info.nlink>1||!expected.has(key)){
   throw Error('Unexpected or linked asset output. Inspect before rebuilding: '+key);
  }
 }
}
await inspect();
for(const [key,source] of copies){
 const destination=resolve(output,key);
 await mkdir(dirname(destination),{recursive:true});
 await copyFile(source,destination);
}
const credits=(await readFile('THIRD_PARTY_LICENSES.md','utf8')).replaceAll('assets/licenses/','licenses/').replaceAll('assets/textures/surfaces/sources.json','poly-haven-sources.json').replaceAll('assets/audio/sources.json','nature-sources.json').replaceAll('assets/models/sources.json','vehicle-sources.json');
await writeFile(resolve(output,'THIRD_PARTY_LICENSES.md'),credits);
await writeFile(resolve(output,'manifest.json'),JSON.stringify({version:1,revision,assets:manifest.assets.map(e=>({...e,url:`v/${revision}/${e.file}`}))},null,2)+'\n');
await writeFile(resolve(output,'_headers'),`/*
  Access-Control-Allow-Origin: *
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Robots-Tag: noindex
/v/*
  Cache-Control: public, max-age=31536000, immutable
/manifest.json
  Cache-Control: public, max-age=0, must-revalidate
`);
console.log(`Built ${entries.length} reviewed media assets, revision ${revision}; ${entries.reduce((n,e)=>n+e.bytes,0)} bytes current; ${retained.length} previous revisions retained; no private source files.`);
