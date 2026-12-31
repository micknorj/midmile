// Loopback only. No preview data enters the asset manifest or build output.
import {createHash} from 'node:crypto';
import {readFile,realpath} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createServer} from 'vite';
import {VEHICLE_ASSET,VEHICLE_SHA256} from '../src/frontend/vehicle/package.ts';
import {encodeVehicle} from './vehicle-resource.mjs';

const path=resolve('.local/vehicle-review/vehicle-preview.glb');
if(await realpath(path)!==path)throw Error('Preview must be a regular local file');
const source=await readFile(path);
const digest=createHash('sha256').update(source).digest('hex');
const resource=encodeVehicle(source);
const host='127.0.0.1',port=5191;
// Keep the virtual asset map local even when a release origin is configured.
process.env.VITE_ASSET_BASE_URL='';
const server=await createServer({
  mode:process.argv.includes('--test')?'test':'development',
  server:{host,port,strictPort:true,cors:false},
  plugins:[{
    name:'local-vehicle',apply:'serve',enforce:'pre',
    transform(code,id){
      if(!id.endsWith('/src/frontend/vehicle/package.ts'))return;
      if(!code.includes(VEHICLE_SHA256))throw Error('Unexpected vehicle integrity module');
      return code.replace(VEHICLE_SHA256,digest);
    },
    configureServer(vite){
      vite.middlewares.use((req,res,next)=>{
        if(req.url!=='/__public_assets/'+VEHICLE_ASSET)return next();
        if(req.method!=='GET'||req.headers.host!==host+':'+port||
           req.socket.remoteAddress!==host||req.headers['sec-fetch-site']!=='same-origin'){
          res.writeHead(403).end();return;
        }
        res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store',
          'Cross-Origin-Resource-Policy':'same-origin'});
        res.end(resource);
      });
    }
  }]
});
await server.listen();
server.printUrls();
