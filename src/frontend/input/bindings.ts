const driving = ['accelerate','brake','left','right'] as const;
const previous = [...driving,'shiftUp','shiftDown','direction','recover','lights'] as const;
export const ACTIONS = [...previous,'camera','boost'] as const;
export type DriveAction = typeof ACTIONS[number];
export type BindingMap = Record<DriveAction,string[]>;
export type BindingError = 'duplicate' | 'unsupported';

const DEFAULTS:Record<DriveAction,readonly string[]> = {
  accelerate:['KeyW','ArrowUp'], brake:['KeyS','ArrowDown'],
  left:['KeyA','ArrowLeft'], right:['KeyD','ArrowRight'],
  shiftUp:['KeyQ'], shiftDown:['KeyE'], direction:['KeyR'],
  recover:['KeyF'], lights:['KeyC'], camera:['KeyV'], boost:['Shift']
};

export const isAssignableKey=(code:string)=>/^(Key[A-Z]|Digit[0-9]|Numpad[0-9]|Arrow(Up|Down|Left|Right)|Space|Shift(Left|Right)?)$/.test(code);
export function keyLabel(code:string){
  if(code==='ShiftLeft')return 'Left Shift';
  if(code==='ShiftRight')return 'Right Shift';
  return code.replace(/^Key/,'').replace(/^Digit/,'').replace(/^Arrow/,'Arrow ').replace(/^Numpad/,'Numpad ');
}
export function bindingErrorText(error:BindingError){
  return error==='duplicate'?'Key in use':'Key unavailable';
}

// The default Shift accepts either physical key. Explicit side bindings
// remain independent, including when both are held at the same time.
const matchesCode=(key:string,code:string)=>key===code||(key==='Shift'&&(code==='ShiftLeft'||code==='ShiftRight'));
const overlaps=(a:string,b:string)=>matchesCode(a,b)||matchesCode(b,a);

function readKeys(value:unknown, actions:readonly DriveAction[]) {
  if(typeof value!=='object'||value===null||Array.isArray(value))return;
  const source=value as Record<string,unknown>,used:string[]=[];
  for(const action of actions){
    const keys=source[action];
    if(!Array.isArray(keys)||keys.length<1||keys.length>2)return;
    for(const key of keys){
      if(typeof key!=='string'||!isAssignableKey(key)||used.some(k=>overlaps(k,key)))return;
      used.push(key);
    }
  }
  return source as BindingMap;
}
function copyKeys(map:Record<DriveAction,readonly string[]>){
  return Object.fromEntries(ACTIONS.map(action=>[action,[...map[action]]])) as BindingMap;
}
export class ControlBindings {
  private values=copyKeys(DEFAULTS);
  keys(action:DriveAction):readonly string[]{return this.values[action];}
  matches(action:DriveAction,held:ReadonlySet<string>){
    return this.values[action].some(key=>held.has(key)||(key==='Shift'&&(held.has('ShiftLeft')||held.has('ShiftRight'))));
  }
  actionFor(code:string){return ACTIONS.find(action=>this.values[action].some(key=>matchesCode(key,code)));}
  has(code:string){return this.actionFor(code)!==undefined;}
  assign(action:DriveAction,code:string):'assigned'|BindingError{
    if(!isAssignableKey(code))return 'unsupported';
    if(ACTIONS.some(other=>other!==action&&this.values[other].some(key=>overlaps(key,code))))return 'duplicate';
    this.values[action]=[code,...this.values[action].slice(1).filter(key=>!overlaps(key,code))];
    return 'assigned';
  }
  snapshot():BindingMap{return copyKeys(this.values);}
  restore(value:unknown){
    const map=readKeys(value,ACTIONS);
    if(!map)return false;
    this.values=copyKeys(map);
    return true;
  }
  reset(){this.values=copyKeys(DEFAULTS);}
}

/** Versions 1/2 used R and E. Version 3 added the transmission controls
 * and moved recovery and lights to T and L. Preserve custom keys first. */
export function migrateLegacyBindings(value:unknown,version=2):BindingMap|undefined{
  const actions=version===3?previous:[...driving,'recover','lights'] as const;
  const source=readKeys(value,actions);
  if(!source)return;
  const old={...DEFAULTS,recover:[version===3?'KeyT':'KeyR'],lights:[version===3?'KeyL':'KeyE']};
  const next={} as BindingMap,used:string[]=[];
  for(const action of actions){
    if(source[action].join(',')!==old[action].join(',')){
      next[action]=[...source[action]];
      used.push(...next[action]);
    }
  }
  const free=(key:string)=>!used.some(other=>overlaps(key,other));
  // Allocate available defaults before fallbacks so e.g. a custom F never
  // displaces an unrelated V. At most 22 slots can be occupied.
  for(const action of ACTIONS)if(!next[action]){
    next[action]=DEFAULTS[action].filter(free);
    used.push(...next[action]);
  }
  const spare=['KeyU','KeyJ','KeyB','KeyG',...Array.from({length:26},(_,i)=>`Key${String.fromCharCode(65+i)}`)];
  for(const action of ACTIONS)if(!next[action].length){
    const key=spare.find(free)!;
    next[action]=[key];used.push(key);
  }
  return next;
}
