import {expect,it} from 'vitest';
import {Conditions,validateClimate} from '../../src/frontend/rendering/climate';
import {ResolutionController} from '../../src/frontend/rendering/resolution';

it('keeps time manual while an automatic front moves in and dries out',()=>{
  const sky=new Conditions();
  expect(validateClimate({time:'Late',weather:'Bad'})).toEqual({time:'Night',weather:'Auto'});
  sky.set({time:'Golden Hour',weather:'Auto'});
  let peak=0,wet=0;
  for(let i=0;i<12000;i++){
    const last=sky.wetness;
    sky.update(.1);
    expect(Math.abs(sky.wetness-last)).toBeLessThan(.01);
    if(sky.rain>peak){peak=sky.rain;wet=sky.wetness;}
  }
  expect(peak).toBeGreaterThan(.7);
  expect(sky.wetness).toBeLessThan(.05);
  expect(wet).toBeGreaterThan(.5);
  expect(sky.climate.time).toBe('Golden Hour');
  sky.set({time:'Day',weather:'Clear'});
  expect(sky.wetness).toBe(0);
  sky.set({time:'Day',weather:'Rain'});
  expect(sky.wetness).toBe(1);
  sky.set({time:'Night',weather:'Mist'});
  expect(sky.mist).toBe(1);
  expect(sky.rain).toBe(0);
});

it('preserves the live automatic storm and drying road when changing only time or lightning',()=>{
  const c=new Conditions();
  for(let i=0;i<9000&&!(c.storm>.25&&c.storm<.95&&c.rain>c.wetness+.01);i++)c.update(.1);
  expect(c.storm).toBeGreaterThan(.25);
  expect(c.rain-c.wetness).toBeGreaterThan(.01);
  const weather=()=>[c.rain,c.storm,c.wetness,c.mist,c.seconds];
  const before=weather();
  c.set({...c.climate,lightning:'Off'});
  expect(weather()).toEqual(before);
  c.set({...c.climate,time:'Day'});
  expect(weather()).toEqual(before);
  for(let i=0;i<9000&&c.wetness-c.rain<.1;i++)c.update(.1);
  expect(c.wetness-c.rain).toBeGreaterThanOrEqual(.1);
  const drying=weather();
  c.set({...c.climate,time:'Golden Hour'});
  expect(weather()).toEqual(drying);
});

it('allows automatic storms while keeping the manual time and light preference',()=>{
  const c=new Conditions();
  c.set({time:'Golden Hour',weather:'Auto',lightning:'Off'});
  let storms=0, heard=false;
  for(let i=0;i<6000;i++){
    c.update(.1);
    storms+=Number(c.storm>.7);
    if(c.strike&&c.seconds>=c.strike.arrival)heard=true;
    if(c.flash)throw Error('Lightning disabled');
  }
  expect(c.climate.time).toBe('Golden Hour');
  expect(storms).toBeGreaterThan(0);
  expect(heard).toBe(true);
  expect(c.storm).toBeLessThan(.01);
});

it('lights the clouds before the rumble, clears both on a weather change and honors the opt-out',()=>{
  const c=new Conditions();
  c.set(validateClimate({time:'Night',weather:'Thunderstorm'}));
  c.update(6.18);
  expect(c.flash).toBeGreaterThan(.95);
  const near=c.strike!;
  expect(near.time).toBeCloseTo(6);
  expect(near.arrival-c.seconds).toBeGreaterThan(1.7);
  expect(c.wetness).toBe(1);
  c.set(validateClimate({time:'Night',weather:'Thunderstorm',lightning:'Off'}));
  expect(c.flash).toBe(0);
  c.update(1.94);
  expect(c.strike).toBe(near);
  expect(c.seconds).toBeGreaterThan(near.arrival);
  c.update(13);
  const far=c.strike!;
  expect(far.distance).toBeGreaterThan(near.distance);
  for(const strike of [near,far]){
    expect(strike.arrival-strike.time).toBeCloseTo(strike.distance/343);
  }
  c.set({time:'Night',weather:'Rain'});
  expect([c.storm,c.flash,c.strike]).toEqual([0,0,undefined]);
});

it.each([60,120,144])('adapts slowly to sustained headroom at %i Hz and resists oscillation',hz=>{
  const control=new ResolutionController();
  let scale=.9;
  function run(seconds:number,missEvery=Infinity){
    for(let i=1;i<=seconds*hz;i++){
      const previous=scale;
      scale=control.sample(1/hz,i%missEvery!==0,scale);
      expect(Math.abs(scale-previous)).toBeLessThan(.051);
    }
  }
  run(7);
  expect(scale).toBe(.9);
  run(4);
  expect(scale).toBeGreaterThan(.9);
  run(44,2);
  expect(scale).toBe(.6);
  run(9);
  expect(scale).toBe(.6);
  run(20);
  expect(scale).toBeGreaterThan(.6);
});
