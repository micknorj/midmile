import {reviewedAssets,retainedGenerations,checkedAssetBase,hash} from './asset-manifest.mjs';

// Only these two roots may receive smoke requests. CLI and CI input select a constant.
const workerOrigin='https://midmile.norj.workers.dev';
const localOrigin='http://127.0.0.1:8787';
const approvedOrigins=new Map([
  [workerOrigin,workerOrigin],
  [localOrigin,localOrigin],
]);
const requestedBase=checkedAssetBase(process.argv[2]||process.env.VITE_ASSET_BASE_URL);
if(!requestedBase)throw Error('Set VITE_ASSET_BASE_URL to the asset origin');
const origin=approvedOrigins.get(requestedBase);
if(!origin)throw Error(`Unapproved asset origin. Use ${workerOrigin} or ${localOrigin}.`);

const current=await reviewedAssets();
const {entries,revision}=current;
const retained=await retainedGenerations(current);
for(const generation of [current,...retained])for(const entry of generation.entries){
 const response=await fetch(new URL(`/v/${generation.revision}/${entry.file}`,origin),{redirect: 'error',signal:AbortSignal.timeout(30000)});
 if(!response.ok||response.headers.get('access-control-allow-origin')!=='*'||!response.headers.get('content-type')?.startsWith(entry.mime)||(!response.headers.get('cache-control')?.includes('immutable')||response.headers.get('x-content-type-options')!=='nosniff'))throw Error('Asset headers/request failed: '+entry.id);
 if(hash(Buffer.from(await response.arrayBuffer()))!==entry.sha256)throw Error('Remote asset integrity failed: '+entry.id);
}
const response=await fetch(new URL('/manifest.json',origin),{redirect: 'error',signal:AbortSignal.timeout(30000)});
if(!response.ok||!response.headers.get('content-type')?.startsWith('application/json')||response.headers.get('access-control-allow-origin')!=='*'||!response.headers.get('cache-control')?.includes('must-revalidate')||response.headers.get('x-content-type-options')!=='nosniff')throw Error('Remote manifest headers/request failed');
const remote=await response.json();
if(remote.version!==1||remote.revision!==revision||JSON.stringify(remote.assets)!==JSON.stringify(entries.map(({source,...entry})=>({...entry,url:`v/${revision}/${entry.file}`}))))throw Error('Remote manifest differs from reviewed assets');
console.log(`Verified ${entries.length} current cross-origin assets plus ${retained.reduce((sum,g)=>sum+g.entries.length,0)} assets across ${retained.length} retained generations, MIME, CORS, immutable cache and revision ${revision}.`);
