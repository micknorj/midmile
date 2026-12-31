import {browserDistance,displayDistance,displaySpeed} from './app/distance';
import {browserPreferences} from './app/preferences';
import type {TransmissionMode} from './vehicle/drivetrain';
import {type Handling} from './vehicle/handling';
import {transition,type AppState,type AppEvent} from './app/state';
import type {Game} from './app/game';
import {currentPreset,preset,validateGraphics,type Detail,type Graphics} from './rendering/graphics';
import {ControlBindings,ACTIONS,keyLabel,bindingErrorText,type DriveAction} from './input/bindings';
import {DriveAudio,type Volumes} from './audio/drive-audio';

const element=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const landing=element('landing'),scene=element('scene'),hud=element('hud'),overlay=element('menu-overlay');
const settingsPage=element('settings-page'),aboutPage=element('about-page');
const play=element<HTMLButtonElement>('play'),status=element('load-status'),speed=element('speed');
let canvas=element<HTMLCanvasElement>('game');
const preferences=browserPreferences(),saved=preferences.load();
const bindings=new ControlBindings(),volumes:Volumes={...saved.volumes};bindings.restore(saved.bindings);
let state:AppState='landing',game:Game|undefined,sessionAudio:DriveAudio|undefined;
let boot:Promise<void>|undefined,loadAttempt=0,worldReady=false,pendingDrive=false,progress=0;
let transmission=saved.transmission;
let paint=saved.paint;
const paintOptions=document.querySelectorAll<HTMLButtonElement>('[data-paint]');
function showPaint(){
  for(const option of paintOptions)option.setAttribute('aria-pressed',String(option.dataset.paint===paint));
}
for(const option of paintOptions)option.addEventListener('click',()=>{
  paint=option.dataset.paint==='Matte Black'?'Matte Black':'Satin White';
  showPaint();game?.setPaint(paint);savePreferences();
});
showPaint();
let speedUnit=saved.speedUnit,shownSpeed=0;
const unitButtons=document.querySelectorAll<HTMLButtonElement>('[data-speed-unit]');
function updateSpeed(forward:number,lateral:number){
  const next=displaySpeed(forward,lateral,speedUnit);
  if(next!==shownSpeed){speed.textContent=String(next);shownSpeed=next;}
}
function showUnits(){
  element('speed-unit').textContent=speedUnit;
  for(const option of unitButtons)option.setAttribute('aria-pressed',String(option.dataset.speedUnit===speedUnit));
  if(game)updateSpeed(game.physics.speed,game.physics.lateralSpeed);
}
for(const option of unitButtons)option.addEventListener('click',()=>{
  speedUnit=option.dataset.speedUnit==='mph'?'mph':'km/h';
  showUnits();savePreferences();
});
showUnits();
let lightsOn=saved.lights,fullscreenIntent=saved.fullscreen;
const distance=browserDistance(),handling:Handling={...saved.handling};
function toggleLights(){if(state!=='running')return;lightsOn=!lightsOn;game?.setLights(lightsOn);savePreferences();canvas.focus({preventScroll:true});}
const climate = saved.climate;
for (const key of ['time','weather','lightning'] as const) {
  const buttons = document.querySelectorAll<HTMLButtonElement>('[data-'+key+']');
  for (const button of buttons) {
    button.setAttribute('aria-pressed',String(button.dataset[key]===(climate[key]??'Auto')));
    button.onclick=()=>{
      Object.assign(climate,{[key]:button.dataset[key]});
      for (const option of buttons) option.setAttribute('aria-pressed',String(option===button));
      game?.setClimate(climate);
      savePreferences();
    };
  }
}
const graphics:Graphics={...saved.graphics};let capture:DriveAction|undefined;
function savePreferences(){preferences.save({paint,speedUnit,climate,transmission,graphics,volumes,handling,bindings:bindings.snapshot(),lights:lightsOn,fullscreen:fullscreenIntent});}
function showGraphics(){
 const active=currentPreset(graphics);
 element('preset-label').textContent=active==='Custom'?'Preset (Custom)':'Preset';
 for(const option of document.querySelectorAll<HTMLButtonElement>('[data-graphics], [data-preset]')){
  const value=option.hasAttribute('data-preset')?active:graphics[option.dataset.graphics as keyof Graphics];
  option.setAttribute('aria-pressed',String(value===option.dataset.value));
 }
}
showGraphics();
function audioAvailability(available:boolean){
  element<HTMLFieldSetElement>('audio-settings').disabled=!available;
  element('audio-status').textContent=available?'':'Audio unavailable.';
}
audioAvailability(typeof AudioContext!=='undefined');
let bindingTimer:number|undefined;
function renderBindings(feedback=''){
  window.clearTimeout(bindingTimer);
  element('binding-status').textContent=feedback;
  if(feedback)bindingTimer=window.setTimeout(()=>{capture=undefined;renderBindings();},1500);
  for(const action of ACTIONS){
    const button=document.querySelector<HTMLButtonElement>(`[data-binding="${action}"]`)!;
    const keys=bindings.keys(action).map(keyLabel).join(' / ');
    button.textContent=capture===action?(feedback||'Press a key…'):keys;
    button.setAttribute('aria-label',`${button.dataset.label}, ${keys}${capture===action?', press a key or Escape to cancel':''}`);
    button.setAttribute('aria-pressed',String(capture===action));
  }
}
function render(){
  const running=state==='running',settings=state.endsWith('-settings'),about=state.endsWith('-about');
  landing.hidden=running||settings||about;settingsPage.hidden=!settings;aboutPage.hidden=!about;
  hud.hidden=!running;overlay.hidden=running;scene.hidden=!worldReady;
  status.hidden=running||state==='paused';
  element('distance-milestone').hidden=state!=='paused';
  element('distance-milestone').textContent=`Distance driven · ${displayDistance(distance.kilometres,speedUnit)}`;
  if(!running)distance.flush();
  play.disabled=pendingDrive&&state==='loading';
  play.textContent=state==='paused'?'- Resume -':pendingDrive?`- Loading ${progress}% -`:status.textContent?'- Retry -':'- Drive -';
  play.setAttribute('aria-label',state==='paused'?'Resume':pendingDrive?`Loading ${progress}%`:status.textContent?'Retry':'Drive');
  if(running){canvas.focus({preventScroll:true});game?.resume();}
  else game?.pause();
}
function dispatch(event:AppEvent){
  const previous=state,next=transition(state,event);if(next===previous)return;
  if(capture){capture=undefined;renderBindings();}
  if(event==='settings'||event==='about'){pendingDrive=false;game?.clearInput();}
  state=next;render();
  if(state.endsWith('-settings'))element('settings-back').focus({preventScroll:true});
  else if(state.endsWith('-about'))element('about-back').focus({preventScroll:true});
  else if(state!=='running'){
    if(event==='back'||event==='escape')element(previous.endsWith('-about')?'landing-about':previous.endsWith('-settings')?'landing-settings':'play').focus({preventScroll:true});
    else play.focus({preventScroll:true});
    if(worldReady&&state==='landing')game?.menuFrame();
  }
}
function fail(message:string){
  loadAttempt++;pendingDrive=false;worldReady=false;boot=undefined;
  const failed=game;game=undefined;
  try{failed?.dispose();}catch{/* Preserve a usable failure screen. */}
  sessionAudio?.dispose();sessionAudio=undefined;
  updateSpeed(0,0);element('recovery-status').textContent='';element('transmission-status').textContent='';
  const replacement=canvas.cloneNode(false) as HTMLCanvasElement;canvas.replaceWith(replacement);canvas=replacement;
  status.textContent=message;
  if(state.endsWith('-settings')||state.endsWith('-about')){state=state.endsWith('-settings')?'landing-settings':'landing-about';render();}else{state='error';render();play.focus();}
}
function prepareWorld(){
  if(boot)return boot;
  const attempt=++loadAttempt;progress=0;status.textContent='';
  boot=(async()=>{
    try{
      const {Game}=await import('./app/game');if(attempt!==loadAttempt)return;
      game=new Game(canvas,updateSpeed,fail,bindings,seconds=>{
        element('recovery-status').textContent=seconds>0?`Returning to road in ${seconds}…`:'';
      },toggleLights,metres=>distance.add(metres),text=>{element('transmission-status').textContent=text;});
      game.setPaint(paint);game.setHandling(handling);game.setTransmission(transmission);
      game.setClimate(climate);game.setLights(lightsOn);game.setGraphics(graphics);
      await game.initialize(value=>{if(attempt===loadAttempt){progress=value;if(pendingDrive){play.textContent=`- Loading ${value}% -`;play.setAttribute('aria-label',`Loading ${value}%`);}}});
      if(attempt!==loadAttempt)return;worldReady=true;render();
    }catch(error){if(attempt===loadAttempt)fail(error instanceof Error?error.message:'Unable to start.');}
  })();return boot;
}
play.addEventListener('click',async()=>{
  if(state==='paused'){if(!document.hidden)dispatch('resume');return;}
  if(pendingDrive)return;
  if(fullscreenIntent&&document.fullscreenEnabled&&!document.fullscreenElement)void document.documentElement.requestFullscreen().catch(()=>{element('graphics-status').textContent='Fullscreen unavailable.';});
  pendingDrive=true;dispatch('play');
  const audio=sessionAudio??new DriveAudio(()=>audioAvailability(false));sessionAudio=audio;
  audio.setVolumes(volumes);audio.pause();
  const world=prepareWorld(),attempt=loadAttempt;
  await Promise.all([world,audio.ready]);
  if(attempt!==loadAttempt||!worldReady)return;
  game?.attachAudio(audio);audioAvailability(audio.diagnostics.available);
  if(pendingDrive&&state==='loading'){
    pendingDrive=false;dispatch('ready');
    if(document.hidden||!document.hasFocus())dispatch('blur');
  }else{pendingDrive=false;render();}
});
// The focused button retains native Enter/Space activation. Keep arrows local to the menu.
landing.addEventListener('keydown',event=>{
  if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
  if(event.key!=='ArrowUp'&&event.key!=='ArrowDown')return;
  const active=event.target;
  if(!(active instanceof HTMLButtonElement)||active!==document.activeElement||!active.matches('.menu-action'))return;
  const choices=[...landing.querySelectorAll<HTMLButtonElement>('.menu-action:enabled')];
  const step=event.key==='ArrowDown'?1:-1;
  event.preventDefault();
  choices[(choices.indexOf(active)+step+choices.length)%choices.length].focus();
});
element('pause').addEventListener('click',()=>dispatch('pause'));
element('landing-settings').addEventListener('click',()=>dispatch('settings'));
element('landing-about').addEventListener('click',()=>dispatch('about'));
element('settings-back').addEventListener('click',()=>dispatch('back'));
element('about-back').addEventListener('click',()=>dispatch('back'));
for(const button of document.querySelectorAll<HTMLButtonElement>('[data-graphics], [data-preset]'))button.addEventListener('click',()=>{
 const {graphics:key,value}=button.dataset;
 Object.assign(graphics,key?validateGraphics({[key]:value},graphics):preset(value as Detail));
 game?.setGraphics(graphics);savePreferences();showGraphics();
});
function labelSlider(control:HTMLInputElement,description?:string){
  const value=`${control.value}%${description?', '+description:''}`;
  control.setAttribute('aria-label',`${control.labels![0].textContent}, ${value}`);
  control.setAttribute('aria-valuetext',value);
}
for(const key of ['master','engine','environment'] as const){
  const control=element<HTMLInputElement>(key);
  const update=()=>{labelSlider(control);control.style.setProperty('--range-fill',`${control.value}%`);element(`${key}-value`).textContent=`${control.value}%`;volumes[key]=Number(control.value)/100;sessionAudio?.setVolumes(volumes);};
  control.value=String(Math.round(volumes[key]*100));control.addEventListener('input',()=>{update();savePreferences();});update();
}
function renderHandling(){
 for(const key of ['balance','grip'] as const){
  const control=element<HTMLInputElement>(`handling-${key}`),value=handling[key];
  const text=key==='balance'?(value===0?'Balanced':value<0?'Understeer':'Oversteer'):(value===0?'Normal':value<0?'Low':'High');
  control.value=String(Math.round(value*100));element(`handling-${key}-value`).textContent=text;
  labelSlider(control,text);control.style.setProperty('--range-fill',`${(value+1)*50}%`);
 }
}
for(const key of ['balance','grip'] as const){
 const control=element<HTMLInputElement>(`handling-${key}`);
 control.addEventListener('input',()=>{handling[key]=Number(control.value)/100;game?.setHandling(handling);renderHandling();savePreferences();});
}
renderHandling();
function renderTransmission(){for(const button of document.querySelectorAll<HTMLButtonElement>('[data-transmission]'))button.setAttribute('aria-pressed',String(button.dataset.transmission===transmission));}
for(const button of document.querySelectorAll<HTMLButtonElement>('[data-transmission]'))button.addEventListener('click',()=>{
 transmission=button.dataset.transmission as TransmissionMode;game?.setTransmission(transmission);game?.clearInput();renderTransmission();savePreferences();
});
renderTransmission();
element('reset-handling').addEventListener('click',()=>{
 handling.balance=0;handling.grip=0;game?.setHandling(handling);renderHandling();savePreferences();
});
const fullscreenOptions=[...document.querySelectorAll<HTMLButtonElement>('[data-fullscreen]')];
for(const button of fullscreenOptions){
  button.disabled=!document.fullscreenEnabled;
  button.addEventListener('click',async()=>{
    try{
      if(button.dataset.fullscreen==='on'&&!document.fullscreenElement)await document.documentElement.requestFullscreen();
      if(button.dataset.fullscreen==='off'&&document.fullscreenElement)await document.exitFullscreen();
      fullscreenIntent=button.dataset.fullscreen==='on';savePreferences();element('graphics-status').textContent='';
    }catch{element('graphics-status').textContent='Fullscreen unavailable.';}
  });
}
if(!document.fullscreenEnabled)element('graphics-status').textContent='Fullscreen unavailable.';
document.addEventListener('fullscreenchange',()=>fullscreenOptions.forEach(button=>button.setAttribute('aria-pressed',String((button.dataset.fullscreen==='on')===!!document.fullscreenElement))));
for(const button of document.querySelectorAll<HTMLButtonElement>('[data-binding]')){
  button.addEventListener('click',()=>{
    capture=button.dataset.binding as DriveAction;game?.clearInput();renderBindings();
  });
}
element('reset-controls').addEventListener('click',()=>{capture=undefined;bindings.reset();game?.clearInput();renderBindings();savePreferences();});
window.addEventListener('keydown',event=>{
  if(capture){
    event.preventDefault();event.stopImmediatePropagation();if(event.repeat)return;
    if(event.code==='Escape'){capture=undefined;renderBindings();return;}
    const result=event.altKey||event.ctrlKey||event.metaKey?'unsupported':bindings.assign(capture,event.code||event.key);
    if(result==='assigned'){capture=undefined;game?.clearInput();renderBindings();savePreferences();}
    else renderBindings(bindingErrorText(result));
    return;
  }
  if(event.code==='Escape'){event.preventDefault();if(!event.repeat&&!document.hidden)dispatch('escape');}
},true);
window.addEventListener('blur',()=>{game?.clearInput();if(capture){capture=undefined;renderBindings();}dispatch('blur');});
document.addEventListener('visibilitychange',()=>{if(document.hidden)dispatch('blur');});
window.addEventListener('pagehide',event=>{
  distance.flush();
  if(event.persisted){dispatch('blur');return;}loadAttempt++;game?.dispose();game=undefined;sessionAudio?.dispose();
});
if(import.meta.env.DEV){
  Object.defineProperty(window,'__midmile',{configurable:true,value:{
    snapshot:()=>({state,...game?.diagnostics}),
    inspectDistance:(z:number)=>game?.inspectDistance(z),
    inspectPose:(turn:number,pitch:number,roll:number)=>game?.inspectPose(turn,pitch,roll),
    inspectFrame:()=>game?.inspectFrame(),inspectSpeed:(speed:number)=>game?.inspectSpeed(speed),
    inspectHeadlights:(lamp:-1|0|1|2)=>game?.inspectHeadlights(lamp),
    inspectCamera:(eye:[number,number,number],target:[number,number,number])=>game?.inspectCamera(eye,target),
    inspectPosition:(x:number,z:number)=>game?.inspectPosition(x,z),
  }});
}
renderBindings();render();void prepareWorld();
