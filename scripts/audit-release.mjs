import {readdir,readFile,lstat} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {reviewedAssets,retainedGenerations,hash} from './asset-manifest.mjs';
const walk=async dir=>(await Promise.all((await readdir(dir,{withFileTypes:true})).map(e=>e.isDirectory()?walk(path.join(dir,e.name)):path.join(dir,e.name)))).flat();
const current=await reviewedAssets();
const {entries,revision}=current;
const history=await retainedGenerations({...current,revision:''});
const generations=[current,...history.filter(g=>g.revision!==revision)];
// Multiple public URLs can refer to one reviewed on-disk resource. Only the
// exact source path and hash are approved, including the pinned rollback files.
const mediaByPath=new Map();
for(const {entries} of [current,...history])for(const entry of entries){
 const name=path.relative(process.cwd(),entry.source).replaceAll('\\','/');
 if(mediaByPath.has(name)&&mediaByPath.get(name).sha256!==entry.sha256)throw Error('Conflicting media hashes: '+name);
 mediaByPath.set(name,entry);
}
const permitted=name=>/^(src\/frontend\/|assets\/|tests\/|scripts\/|\.github\/workflows\/)/.test(name)||['.gitignore','.gitattributes','index.html','package.json','package-lock.json','tsconfig.json','vite.config.ts','vitest.config.ts','LICENSE','THIRD_PARTY_LICENSES.md','README.md','SECURITY.md','wrangler.jsonc'].includes(name);
const textFile=name=>/\.(?:ts|mts|js|mjs|py|json|jsonc|html|css|md|ya?ml|txt)$/i.test(name)||['LICENSE','.gitignore','.gitattributes'].includes(name);
const sensitive=/(?:[A-Z]:[\\/]Users[\\/]|\/Users\/|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:gh[pousr]_|github_pat_)[a-zA-Z0-9_]{20,}|AIza[\w-]{30,})/;
const sri=/^sha(?:256|384|512)-[A-Za-z0-9+/]+={0,2}$/;
function unsafeText(name,text){
 if(name!=='package-lock.json')return sensitive.test(text);
 // A valid SRI digest can contain a path-like base64 substring. Scan its
 // surrounding dependency metadata, including all resolved URLs, as text.
 try{
  const lock=JSON.parse(text);
  const metadata=JSON.stringify(lock,(key,value)=>key==='integrity'&&typeof value==='string'&&sri.test(value)?undefined:value);
  if(sensitive.test(metadata))return true;
  return Object.values(lock.packages).some(({resolved})=>resolved!==undefined&&!resolved.startsWith('https://registry.npmjs.org/'));
 }catch{return true;}
}
const git=args=>execFileSync('git',args,{encoding:'utf8'}).trim();
// Check an unstaged media update against its working manifest and the index
// independently against its own manifest. Reject partial staging in either.
const indexedManifest=JSON.parse(git(['show',':assets/manifest.json']));
const indexedMedia=new Map(indexedManifest.assets.map(e=>['assets/'+e.file,e.sha256]));
const indexed=git(['ls-files','-z']).split('\0').filter(Boolean),candidates=git(['ls-files','--cached','--others','--exclude-standard','-z']).split('\0').filter(Boolean);
const failures=[];
const deleted=new Set(git(['ls-files','--deleted','-z']).split('\0').filter(Boolean));
for(const name of new Set(candidates)){
 let info;try{info=await lstat(name);}catch{if(!deleted.has(name))failures.push('Stale indexed path: '+name);continue;}
 if(!permitted(name)||/(?:^|\/)(?:references|audio-reference|model-optimization)(?:\/|$)|\.env|\.pem|\.blend|\.glb|\.wav|\.private|\.local|node_modules|test-results|dist\//i.test(name)){failures.push('Non-public Git candidate: '+name);continue;}
 if(!info.isFile()||info.isSymbolicLink()){failures.push('Non-regular public file: '+name);continue;}
 if(!textFile(name)&&!mediaByPath.has(name)){failures.push('Unreviewed public file type: '+name);continue;}
 if(/\.(webp|mp3|bin|wav|glb|blend|png|jpe?g|gif|mp4|zip|exe|dll)$/i.test(name)){const entry=mediaByPath.get(name);if(!entry||hash(await readFile(name))!==entry.sha256)failures.push('Unreviewed public media: '+name);}
 if(textFile(name)){
  let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(await readFile(name));}catch{failures.push('Non-UTF-8 public text: '+name);continue;}
 if(unsafeText(name,text))failures.push('Machine path, credential or unapproved dependency source in '+name);
 }
}
for(const entry of git(['ls-files','--stage']).split('\n').filter(Boolean))if(!entry.startsWith('100644 ')&&!entry.startsWith('100755 '))failures.push('Non-regular staged entry: '+entry.split('\t').at(-1));
for(const name of indexed){
 if(!permitted(name))continue;
 if(/\.(?:glb|blend|wav|png|jpg|gif|mp4|zip|exe|dll)$/i.test(name))continue;
 let bytes;try{bytes=execFileSync('git',['show',':'+name],{maxBuffer:26*1024*1024});}catch{failures.push('Unable to inspect staged file: '+name);continue;}
 if(!textFile(name)){
  const expected=name.startsWith('assets/retained/')?mediaByPath.get(name)?.sha256:indexedMedia.get(name);
  const digest=hash(bytes);
  const reviewed=mediaByPath.get(name)?.sha256===digest||history.some(g=>g.entries.some(e=>'assets/'+e.file===name&&e.sha256===digest));
  if(digest!==expected||!reviewed)failures.push('Unreviewed staged asset: '+name);
 }
 if(textFile(name)){
  let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{failures.push('Non-UTF-8 staged text: '+name);continue;}
  if(unsafeText(name,text))failures.push('Unsafe staged content: '+name);
 }
}
if(process.argv.includes('--source-only')){if(failures.length)throw Error(failures.join('\n'));console.log(`Source/index audit passed: ${new Set(candidates).size} public candidates, ${indexed.length} staged files.`);process.exit(0);}
// Explicit allowlist applies to both outputs, including every non-media notice.
const cf=await walk('dist/cloudflare'),allowed=new Set(generations.flatMap(generation=>generation.entries.map(e=>`v/${generation.revision}/${e.file}`)).concat(['manifest.json','_headers','LICENSE','THIRD_PARTY_LICENSES.md','poly-haven-sources.json','nature-sources.json','vehicle-sources.json']));
for(const name of await readdir('assets/licenses'))allowed.add('licenses/'+name);
for(const f of cf){const key=path.relative('dist/cloudflare',f).replaceAll('\\','/');if(!allowed.delete(key))failures.push('Unexpected Cloudflare output '+key);const entry=generations.flatMap(generation=>generation.entries.map(e=>({...e,key:`v/${generation.revision}/${e.file}`}))).find(e=>e.key===key);if(entry&&hash(await readFile(f))!==entry.sha256)failures.push('Asset output integrity mismatch');}
if(allowed.size)failures.push('Incomplete Cloudflare output');
const front=await walk('dist/frontend');
const frontFixed=new Set(['index.html','LICENSE','THIRD_PARTY_LICENSES.md','licenses/poly-haven-sources.json','licenses/nature-sources.json','licenses/vehicle-sources.json',...(await readdir('assets/licenses')).map(n=>'licenses/'+n)]);
for(const f of front){const key=path.relative('dist/frontend',f).replaceAll('\\','/');
 if(!frontFixed.has(key)&&!/^assets\/(?:index-[\w-]+\.(?:js|css)|(?:game|GLTFLoader|sample-engine)-[\w-]+\.js|world\.worker-[\w-]+\.js|engine-processor-[\w-]+\.js|playfair-display-latin-600-normal-[\w-]+\.woff2?)$/.test(key)&&!entries.some(e=>key===`game-assets/v/${revision}/${e.file}`))failures.push('Unexpected frontend output '+key);
}

for(const f of front)if(/\.private|reference|\.(wav|glb|blend|png|map)$/i.test(f))failures.push('Private frontend output '+f);
if(failures.length)throw Error(failures.join('\n'));
console.log(`Public-safe audit passed: ${new Set(candidates).size} Git candidates, ${indexed.length} indexed files, ${front.length} frontend files, ${cf.length} Cloudflare files (${entries.length} media).`);
