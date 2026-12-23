import {expect,it} from 'vitest';
import {DirectionalLight,Vector3} from 'three';
import {lighting} from '../../src/frontend/rendering/climate';
import {DETAIL_LEVELS} from '../../src/frontend/rendering/graphics';
import {ShadowFootprint} from '../../src/frontend/rendering/shadow-footprint';

it('keeps approaching road and off-camera casters covered at 400 km/h in every mode',()=>{
  for(const detail of DETAIL_LEVELS)for(const {direction} of Object.values(lighting)){
    const light=new DirectionalLight(), sun=new Vector3(...direction).normalize();
    const map=new ShadowFootprint();
    map.configure(light,detail,sun);
    const origin={x:900,z:1_000_000};
    for(let frame=0;frame<18;frame++){
      const heading=frame*.37, z=origin.z+frame*400/3.6/30;
      map.follow(light,900,15,z,heading,origin);
      light.updateMatrixWorld();light.target.updateMatrixWorld();light.shadow.updateMatrices(light);
      for(const distance of [-6,0,{Low:84,Medium:145,High:175,Ultra:235}[detail]]){
        const receiver=new Vector3(Math.sin(heading)*distance,15,z-origin.z+Math.cos(heading)*distance);
        const caster=receiver.clone().addScaledVector(sun,20);
        expect(map.intersects(caster.x+origin.x,caster.y,caster.z+origin.z,2)).toBe(true);
        const p=receiver.project(light.shadow.camera);
        expect(Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))).toBeLessThan(.85);
      }
      expect(map.intersects(900,15,z+800,20)).toBe(false);
    }
  }
});

it('anchors the shadow grid to world space when the local origin changes',()=>{
  const light=new DirectionalLight(),map=new ShadowFootprint();
  map.configure(light,'High',new Vector3(...lighting.Day.direction).normalize());
  const point=(offset:number)=>{
    map.follow(light,30,10,999999,.4,{x:0,z:offset});
    return light.target.position.z+offset;
  };
  expect(point(999800)).toBeCloseTo(point(1000000),8);
});
