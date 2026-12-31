// Shared with workers: proportions and placement species do not depend on Three.js.
export const TREE_KINDS = ['conifer', 'pine', 'broadleaf', 'birch'] as const;
export type TreeKind = typeof TREE_KINDS[number];
// These bands also supply the vertex shader, so CPU packing always includes
// both representations for the complete fade plus a movement allowance.
export const TREE_BANDS=[
  {hero:.54,middle:.56,nearFade:13,farFade:25,limit:1340},
  {hero:.72,middle:.73,nearFade:15,farFade:30,limit:2020},
  {hero:1.2,middle:1.2,nearFade:25,farFade:45,limit:6000},
  {hero:1.38,middle:1.38,nearFade:25,farFade:45,limit:6000},
] as const;
export const GRASS_BANDS=[
  {hero:22,nearFade:14,limit:116,farFade:27},
  {hero:38,nearFade:19,limit:178,farFade:34},
  {hero:60,nearFade:25,limit:261,farFade:45},
  {hero:66,nearFade:25,limit:283,farFade:45},
] as const;
export const bandIndex=(budget:number)=>budget<.8?0:budget<1.1?1:budget<1.28?2:3;
export function treeHeroDistance(height:number,scale=1,budget=1){
  return TREE_BANDS[bandIndex(budget)].hero*Math.max(35,Math.min(70,height*3.4*scale));
}
export function treeMiddleDistance(height:number,scale=1,budget=1){
  return Math.max(156,TREE_BANDS[bandIndex(budget)].middle*Math.max(240,Math.min(420,height*18*scale)));
}
export const TREE_PROPORTIONS = { conifer: .43, pine: .6, broadleaf: 1, birch: .52 } satisfies Record<TreeKind, number>;
