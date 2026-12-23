import {createHash,createCipheriv} from 'node:crypto';
import {VEHICLE_HEADER,VEHICLE_KEY} from '../src/frontend/vehicle/package.ts';

export function encodeVehicle(source){
  // Content-derived unique IV makes the reviewed output reproducible. A changed
  // source requires a newly reviewed hash and will have a different IV.
  const iv=createHash('sha256').update('rimmile-game-resource-v1').update(source).digest().subarray(0,12);
  const cipher=createCipheriv('aes-256-gcm',VEHICLE_KEY,iv);cipher.setAAD(VEHICLE_HEADER);
  return Buffer.concat([VEHICLE_HEADER,iv,cipher.update(source),cipher.final(),cipher.getAuthTag()]);
}
