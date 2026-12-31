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
// Reject the two short-range tail pools before evaluating their BRDF.
// Keep the branch inside the unrolled loop so the light count never varies.
const pointBlock = /(pointLight = pointLights\[ i \];)([\s\S]*?RE_Direct\([^;]+;)/;
if (!pointBlock.test(ShaderChunk.lights_fragment_begin)) throw Error('Unsupported point light shader layout');
const finite = finiteSpotLightChunk().replace(pointBlock,`$1
    if (pointLight.distance == 0. || distance(pointLight.position, geometryPosition) < pointLight.distance) {
      $2
    }`).replace(
 /getShadow\( directionalShadowMap\[ i \][^;]+?vDirectionalShadowCoord\[ i \] \)/g,
 expression=>`mix(1.0, ${expression}, 1.0-smoothstep(.37,.5,max(max(${edge('x')},${edge('y')}),${edge('z')})))`,
);

// Three sorts shadow lights stably. Slot 0 is always the celestial source.
// Slot 1 has zero radiance, so even materials using Three's original chunk
// see exactly one sun. Shade once here and crossfade *visibility*, keeping
// PCF lookups confined to one map except within the overlap.
const directional = /(directionalLight = directionalLights\[ i \];[\s\S]*?)(#if defined\( USE_SHADOWMAP \)[\s\S]*?#endif)([\s\S]*?RE_Direct\([^;]+;)/;
// A linearly filtered hardware comparison covers four texels. Use one on
// Low and a diagonal pair on Medium, without a rotating Vogel disk. The
// shadow camera is orthographic (w=1). Reject the entire exterior first.
const directPCF = `
    if (directionalLightShadows[0].shadowMapSize.x <= 1024.) {
      vec3 mmCoord = vDirectionalShadowCoord[0].xyz;
      vec3 mmBorder = abs(mmCoord - .5);
      float mmEdge = max(max(mmBorder.x,mmBorder.y),mmBorder.z);
      if (receiveShadow && mmEdge < .5) {
        mmCoord.z += directionalLightShadows[0].shadowBias;
        float mmSize = directionalLightShadows[0].shadowMapSize.x;
        float mmVisibility;
        if (mmSize <= 512.) {
          mmVisibility = texture(directionalShadowMap[0],mmCoord);
        } else {
          vec3 mmTap = vec3(.37,.37,0.)/mmSize;
          mmVisibility = .5*(texture(directionalShadowMap[0],mmCoord-mmTap)
                            +texture(directionalShadowMap[0],mmCoord+mmTap));
        }
        float mmStrength = directionalLightShadows[0].shadowIntensity*(1.-smoothstep(.37,.5,mmEdge));
        directLight.color *= mix(1.,mmVisibility,mmStrength);
      }
    } else
`;
const near = `
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2
    if ( directLight.visible && receiveShadow ) {
      vec3 mmEdge = abs(vDirectionalShadowCoord[1].xyz - .5);
      float mmBlend = max(smoothstep(40.,48.,length(vViewPosition)),
        smoothstep(.42,.495,max(max(mmEdge.x,mmEdge.y),mmEdge.z)));
      float mmNear = 1., mmFar = 1.;
      if (mmBlend < 1.) {
        directionalLightShadow = directionalLightShadows[1];
        mmNear = getShadow(directionalShadowMap[1],directionalLightShadow.shadowMapSize,
          directionalLightShadow.shadowIntensity,directionalLightShadow.shadowBias,
          directionalLightShadow.shadowRadius,vDirectionalShadowCoord[1]);
      }
      if (mmBlend > 0.) {
        directionalLightShadow = directionalLightShadows[0];
        vec3 mmBorder = abs(vDirectionalShadowCoord[0].xyz - .5);
        float mmFade = max(smoothstep(209.,240.,length(vViewPosition)),
          smoothstep(.42,.5,max(max(mmBorder.x,mmBorder.y),mmBorder.z)));
        if (mmFade < 1.) mmFar = mix(getShadow(directionalShadowMap[0],directionalLightShadow.shadowMapSize,
          directionalLightShadow.shadowIntensity,directionalLightShadow.shadowBias,
          directionalLightShadow.shadowRadius,vDirectionalShadowCoord[0]),1.,mmFade);
      }
      directLight.color *= mix(mmNear,mmFar,mmBlend);
    }
  #else
    #if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS == 1
      ${directPCF}
    #endif
    {
`;

// Three filters geometric roughness already. Limit the additional GGX
// broadening to variance of the final normal (including mapped detail).
const specularAA = `
  #if defined(STANDARD) && NUM_DIR_LIGHT_SHADOWS == 2
    vec3 mmDx = dFdx(normal), mmDy = dFdy(normal);
    float mmVariance = min(.12,.15*(dot(mmDx,mmDx)+dot(mmDy,mmDy)));
    material.roughness = sqrt(min(1.,material.roughness*material.roughness+mmVariance));
  #endif
`;
if(!directional.test(finite))throw new Error('Unsupported directional shader layout');
export const FINITE_LIGHTS_FRAGMENT = specularAA + finite.replace(directional,
  '#if UNROLLED_LOOP_INDEX == 0 || NUM_DIR_LIGHT_SHADOWS != 2\n$1'+near+'$2\n}\n#endif\n$3\n#endif');
