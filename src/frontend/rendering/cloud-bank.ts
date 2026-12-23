// Project the same moving high cloud base into the sky and onto lit surfaces.
// 64 cells × 256 m fits the wrapped origin exactly. Drift is periodic over
// 65,536 s too, keeping both projections continuous through a rebase.
export const CLOUD_BANK = `
uniform vec2 rtCloudOrigin;
float rtCloudCell(vec2 cell){
  vec3 p=fract(mod(cell.xyx,64.)*vec3(.1031,.103,.0973));
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
float rtCloudDensity(vec3 point,vec3 ray,float time){
  vec2 uv=(rtCloudOrigin+point.xz+ray.xz*max(0.,1120.-point.y)/max(.095,ray.y)-time*vec2(4.,2.))/256.;
  vec2 cell=floor(uv),f=fract(uv);f=f*f*(3.-2.*f);
  return mix(mix(rtCloudCell(cell),rtCloudCell(cell+vec2(1.,0.)),f.x),
             mix(rtCloudCell(cell+vec2(0.,1.)),rtCloudCell(cell+1.),f.x),f.y);
}
`;
