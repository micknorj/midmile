/** Independent render budgets. None changes world placement or collision data. */
export const DETAIL_LEVELS=['Low','Medium','High','Ultra'] as const;
export const RESOLUTIONS=['Auto','Low','Medium','High'] as const;
export type Detail=typeof DETAIL_LEVELS[number];
export type Resolution=typeof RESOLUTIONS[number];
export interface Graphics {resolution:Resolution;shadows:Detail;trees:Detail;grass:Detail;terrain:Detail;distant:Detail;}
export const DEFAULT_GRAPHICS:Readonly<Graphics>={resolution:'Auto',shadows:'Medium',trees:'Medium',grass:'Medium',terrain:'Medium',distant:'Medium'};
export const detailIndex=(level:Detail)=>DETAIL_LEVELS.indexOf(level);
export function preset(level:Detail) {
 return {shadows:level,trees:level,grass:level,terrain:level,distant:level};
}
export function currentPreset({shadows,trees,grass,terrain,distant}:Graphics) {
 return [trees,grass,terrain,distant].every(level=>level===shadows)?shadows:'Custom';
}
/** Migrate the former combined preset once; Auto now adapts resolution only. */
export function legacyGraphics(value:unknown):Graphics {
 const resolution=RESOLUTIONS.find(v=>v===value)??'Medium';
 return {resolution,...preset(resolution==='Auto'?'Medium':resolution)};
}
export function validateGraphics(value:unknown,fallback:Graphics={...DEFAULT_GRAPHICS}):Graphics {
 const result={...fallback};if(!value||typeof value!=='object'||Array.isArray(value))return result;
 for(const key of Object.keys(result) as (keyof Graphics)[]){const v=(value as Record<string,unknown>)[key];
  if(key==='resolution'){
   if(RESOLUTIONS.includes(v as Resolution))result.resolution=v as Resolution;
  }else if(DETAIL_LEVELS.includes(v as Detail))result[key]=v as Detail;
 }return result;
}
