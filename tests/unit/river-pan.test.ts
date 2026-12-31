import {expect,it} from 'vitest';
import {riverPan} from '../../src/frontend/audio/environment';

it('pans water toward the correct ear in every heading, including reverse travel',()=>{
  for(const heading of [0,.56,Math.PI/2,2.7,Math.PI,-1.9]){
    const x=Math.sin(heading),z=Math.cos(heading);
    expect(riverPan(x*90,z*90,heading,90)).toBeCloseTo(0,8);
    expect(riverPan(-z*60,x*60,heading,60)).toBeCloseTo(1,8);
    expect(riverPan(z*60,-x*60,heading,60)).toBeCloseTo(-1,8);
  }
  expect(riverPan(0,0,0,0)).toBe(0);
  expect(riverPan(2,0,0,2)).toBeCloseTo(-.1);
  expect(riverPan(-2,0,0,2)).toBeCloseTo(.1);
});
