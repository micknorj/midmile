import {createHash} from 'node:crypto';
import {afterEach,expect,it,vi} from 'vitest';

const worker='https://midmile.norj.workers.dev';
const local='http://127.0.0.1:8787';
const file='audio/rain.mp3';
const entry={id:file,file,mime:'audio/mpeg',sha256:createHash('sha256').update('sample').digest('hex')};

// Keep the real URL validator and digest check, with a tiny offline asset set.
vi.mock('../../scripts/asset-manifest.mjs',async importOriginal=>({
  ...await importOriginal<typeof import('../../scripts/asset-manifest.mjs')>(),
  reviewedAssets:async()=>({revision:'current',entries:[entry]}),
  retainedGenerations:async()=>[{revision:'previous',entries:[entry]}],
}));

const argv=process.argv;
afterEach(()=>{
  process.argv=argv;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function runSmoke(env:string,cli?:string){
  vi.resetModules();
  vi.stubEnv('VITE_ASSET_BASE_URL',env);
  process.argv=argv.slice(0,2);
  if(cli)process.argv.push(cli);
  return vi.importActual('../../scripts/smoke-assets.mjs');
}

it.each([
  ['https://unlisted.example',undefined],
  [worker,worker+'.example'],
  [worker,worker+':8443'],
  [worker,worker+'/prefix'],
  [worker,'http://localhost:8787'],
  [worker,'http://127.0.0.1:8788'],
])('rejects an unapproved base before fetching (env %s, CLI %s)',async (env,cli)=>{
  const request=vi.fn();
  vi.stubGlobal('fetch',request);
  await expect(runSmoke(env,cli)).rejects.toThrow('Unapproved asset origin');
  expect(request).not.toHaveBeenCalled();
});

it.each([worker,local])('uses the approved origin %s and forbids redirects on every request',async origin=>{
  const headers={'access-control-allow-origin':'*','x-content-type-options':'nosniff'};
  const request=vi.fn(async (url:URL,options:RequestInit)=>{
    expect(options.redirect).toBe('error');
    expect(options.signal).toBeInstanceOf(AbortSignal);
    if(url.pathname==='/manifest.json')return Response.json({
      version:1,revision:'current',assets:[{...entry,url:'v/current/'+file}],
    },{headers:{...headers,'cache-control':'must-revalidate'}});
    return new Response('sample',{headers:{...headers,'cache-control':'immutable','content-type':entry.mime}});
  });
  vi.stubGlobal('fetch',request);
  vi.spyOn(console,'log').mockImplementation(()=>{});
  await runSmoke(worker,origin===local?local+'/':undefined);
  expect(request.mock.calls.map(([url])=>url.href)).toEqual([
    origin+'/v/current/'+file,origin+'/v/previous/'+file,origin+'/manifest.json',
  ]);
});
