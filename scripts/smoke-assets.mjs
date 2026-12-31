import {reviewedAssets,retainedGenerations,checkedAssetBase,hash} from './asset-manifest.mjs';
const assetBaseUrl=checkedAssetBase(process.argv[2]||process.env.VITE_ASSET_BASE_URL);
if(!assetBaseUrl)throw Error('Set VITE_ASSET_BASE_URL to the asset origin');
const current=await reviewedAssets();
const {entries,revision}=current;
const retained=await retainedGenerations(current);
for(const generation of [current,...retained])for(const entry of generation.entries){
 const response=await fetch(`${assetBaseUrl}/v/${generation.revision}/${entry.file}`,{signal:AbortSignal.timeout(30000)});
 if(!response.ok||response.headers.get('access-control-allow-origin')!=='*'||!response.headers.get('content-type')?.startsWith(entry.mime)||(!response.headers.get('cache-control')?.includes('immutable')||response.headers.get('x-content-type-options')!=='nosniff'))throw Error('Asset headers/request failed: '+entry.id);
 if(hash(Buffer.from(await response.arrayBuffer()))!==entry.sha256)throw Error('Remote asset integrity failed: '+entry.id);
}
const response=await fetch(assetBaseUrl+'/manifest.json',{signal:AbortSignal.timeout(30000)});
if(!response.ok||!response.headers.get('content-type')?.startsWith('application/json')||response.headers.get('access-control-allow-origin')!=='*'||!response.headers.get('cache-control')?.includes('must-revalidate')||response.headers.get('x-content-type-options')!=='nosniff')throw Error('Remote manifest headers/request failed');
const remote=await response.json();
if(remote.version!==1||remote.revision!==revision||JSON.stringify(remote.assets)!==JSON.stringify(entries.map(({source,...entry})=>({...entry,url:`v/${revision}/${entry.file}`}))))throw Error('Remote manifest differs from reviewed assets');
console.log(`Verified ${entries.length} current cross-origin assets plus ${retained.reduce((sum,g)=>sum+g.entries.length,0)} assets across ${retained.length} retained generations, MIME, CORS, immutable cache and revision ${revision}.`);
