import { ShaderChunk } from 'three';

/** Skip projector/shading work only when Three's own cone/range attenuation is
 * exactly zero. Both lights still evaluate independently wherever they contribute.
 * Cookie/depth textures have no mip chain, so branching does not change LOD.
 */
export function finiteSpotLightChunk(source = ShaderChunk.lights_fragment_begin) {
  const block = /(getSpotLightInfo\( spotLight, geometryPosition, directLight \);)([\s\S]*?)(\n\t}\n\t#pragma unroll_loop_end)/;
  if (!block.test(source)) throw new Error('Unsupported spotlight shader layout');
  return source.replace(block, '$1\n\t\tif ( directLight.visible ) { // midmile finite-light begin$2\n\t\t} // midmile finite-light end$3');
}
// Taper only the celestial map. Long grazing rays can leave its depth
// interval before hitting a lateral edge, particularly at Golden Hour.
const edge=(axis:string)=>`abs(vDirectionalShadowCoord[ i ].${axis}/vDirectionalShadowCoord[ i ].w-.5)`;
export const FINITE_LIGHTS_FRAGMENT = finiteSpotLightChunk().replace(
 /getShadow\( directionalShadowMap\[ i \][^;]+?vDirectionalShadowCoord\[ i \] \)/g,
 expression=>`mix(1.0, ${expression}, 1.0-smoothstep(.37,.5,max(max(${edge('x')},${edge('y')}),${edge('z')})))`,
);
