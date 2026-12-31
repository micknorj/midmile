import {expect,it,vi} from 'vitest';
import {MeshPhysicalMaterial,PointLight} from 'three';
import {ControlBindings,bindingErrorText,keyLabel} from '../../src/frontend/input/bindings';
import {Keyboard} from '../../src/frontend/input/keyboard';
import {PREFERENCES_KEY,PreferenceStore,defaultPreferences} from '../../src/frontend/app/preferences';
import {DEFAULT_VOLUMES,MIX_TRIM,outputCurve} from '../../src/frontend/audio/drive-audio';
import {VehicleVisual,applyPaint} from '../../src/frontend/vehicle/model';

it('upgrades v3 defaults while protecting custom F, C and V assignments and user levels',()=>{
  const {camera,boost,...legacy}=defaultPreferences().bindings;
  expect(camera).toEqual(['KeyV']);expect(boost).toEqual(['Shift']);
  legacy.recover=['KeyT'];legacy.lights=['KeyL'];
  let raw=JSON.stringify({version:3,bindings:legacy,volumes:{master:.7,engine:.7,environment:.65}});
  const store=new PreferenceStore({getItem:()=>raw,setItem:(key,value)=>{expect(key).toBe(PREFERENCES_KEY);raw=value;}});
  expect(store.load()).toEqual(defaultPreferences());
  legacy.accelerate=['KeyF','ArrowUp'];legacy.left=['KeyC','ArrowLeft'];legacy.right=['KeyV','ArrowRight'];
  raw=JSON.stringify({version:3,bindings:legacy,volumes:{master:0,engine:.15,environment:.65}});
  const migrated=store.load();
  expect(migrated.volumes).toEqual({master:0,engine:.15,environment:.65});
  expect(migrated.bindings).toMatchObject({accelerate:legacy.accelerate,left:legacy.left,right:legacy.right,boost:['Shift']});
  expect(new ControlBindings().restore(migrated.bindings)).toBe(true);
  expect(migrated.paint).toBe('Satin White');
  migrated.paint='Matte Black';migrated.bindings.lights=['KeyL'];
  store.save(migrated);expect(JSON.parse(raw).version).toBe(4);expect(store.load()).toEqual(migrated);
});

it('accepts Shift as either hand, supports physical remaps and reports inline errors',()=>{
  const b=new ControlBindings();
  expect(b.snapshot()).toMatchObject({recover:['KeyF'],lights:['KeyC'],camera:['KeyV'],boost:['Shift']});
  for(const code of ['Shift','ShiftLeft','ShiftRight'])expect(b.matches('boost',new Set([code]))).toBe(true);
  expect(b.assign('camera','ShiftLeft')).toBe('duplicate');
  expect(b.assign('boost','ShiftRight')).toBe('assigned');
  expect(b.assign('camera','ShiftLeft')).toBe('assigned');
  expect(b.assign('lights','Shift')).toBe('duplicate');
  expect(b.restore({...b.snapshot(),camera:['Shift']})).toBe(false);
  expect(b.actionFor('ShiftLeft')).toBe('camera');
  expect(b.actionFor('ShiftRight')).toBe('boost');
  expect(keyLabel('ShiftLeft')).toBe('Left Shift');
  expect(bindingErrorText('unsupported')).toBe('Key unavailable');
  expect(bindingErrorText('duplicate')).toBe('Key in use');
});

it('handles simultaneous Shift keys, repeat, blur and remapped camera presses',()=>{
  const events=new EventTarget(),camera=vi.fn(),bindings=new ControlBindings();
  vi.stubGlobal('window',events);
  const input=new Keyboard(()=>true,()=>{},bindings,undefined,undefined,undefined,camera);
  const emit=(code:string,type='keydown',repeat=false)=>events.dispatchEvent(Object.assign(new Event(type),{code,repeat}));
  try{
    emit('ShiftLeft');emit('ShiftRight');emit('ShiftLeft','keyup');expect(input.read().boost).toBe(true);
    emit('KeyV');emit('KeyV','keydown',true);expect(camera).toHaveBeenCalledTimes(1);
    events.dispatchEvent(new Event('blur'));expect(input.read().boost).toBe(false);
    bindings.assign('camera','Space');emit('KeyV');emit('Space');expect(camera).toHaveBeenCalledTimes(2);
  } finally {input.dispose();vi.unstubAllGlobals();}
});

it('changes clearcoat finish without changing the material version or disabling clearcoat',()=>{
  const material=new MeshPhysicalMaterial({clearcoat:.38});
  applyPaint(material,'Satin White');
  const version=material.version;
  applyPaint(material,'Matte Black');
  expect(material.color.toArray()).toEqual([.029,.031,.034]);
  expect(material.roughness).toBe(.48);expect(material.clearcoat).toBe(.26);expect(material.clearcoatRoughness).toBe(.39);
  applyPaint(material,'Satin White');
  expect(material.color.toArray()).toEqual([.835,.832,.82]);
  expect(material.clearcoat).toBe(.38);
  expect(material.version).toBe(version);material.dispose();
});

it('keeps two non-shadow rear pools in place while running lamps and brakes change independently',()=>{
  const car=new VehicleVisual();
  const pools=()=>car.group.children.filter((n):n is PointLight=>n instanceof PointLight);
  const lights=pools();
  expect(lights.map(light=>light.position.x)).toEqual([-.7,.7]);
  for(const [running,brake,power] of [[true,false,.145],[false,false,0],[false,true,.5],[true,true,.5],[false,false,0]] as const){
    car.setLights(running);car.update(0,0,brake,0);
    expect(pools()).toEqual(lights);
    expect(lights.every(light=>light.visible&&!light.castShadow&&light.intensity===power)).toBe(true);
  }
  car.dispose();
});

it('stages all three full-scale controls at the measured trims and bounds post-compressor peaks',()=>{
  expect(DEFAULT_VOLUMES).toEqual({master:1,engine:1,environment:1});
  expect(MIX_TRIM).toEqual({master:.7,engine:.7,environment:.65});
  const curve=outputCurve();expect(curve[2048]).toBe(0);expect(curve[3072]).toBe(.5);
  expect(curve.every((v,i)=>Math.abs(v)*MIX_TRIM.master<.7&&(i===0||v>=curve[i-1]))).toBe(true);
});
