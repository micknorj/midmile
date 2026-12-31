import { ControlBindings } from './bindings';
export interface DriveInput { throttle: boolean; brake: boolean; steer: number; boost?: boolean; }
export class Keyboard {
  private held = new Set<string>();
  private controller = new AbortController();
  constructor(isRunning: () => boolean, recover: () => void, private bindings=new ControlBindings(),toggleLights:()=>void=()=>{},shift:(change:-1|1)=>void=()=>{},direction:()=>void=()=>{},camera:()=>void=()=>{}) {
    window.addEventListener('keydown', event => {
      if (!isRunning() || event.altKey || event.ctrlKey || event.metaKey) return;
      const code=event.code||event.key;
      const action=this.bindings.actionFor(code);
      if(!action)return;
      event.preventDefault();
      if (event.repeat || this.held.has(code)) return;
      const alreadyHeld=this.bindings.matches(action,this.held);
      this.held.add(code);
      if(alreadyHeld)return;
      if(action==='recover')recover();
      if(action==='lights')toggleLights();
      if(action==='camera')camera();
      if(action==='shiftUp')shift(1);
      if(action==='shiftDown')shift(-1);
      if(action==='direction')direction();
    }, { signal: this.controller.signal });
    window.addEventListener('keyup', event => this.held.delete(event.code||event.key), { signal: this.controller.signal });
    window.addEventListener('blur',()=>this.clear(),{signal:this.controller.signal});
  }
  read(): DriveInput {
    // +Y yaw rotates +Z forward towards +X: the driver's left in this model's
    // right-handed frame (the chase camera projects +X to the screen's left).
    return { throttle:this.bindings.matches('accelerate',this.held),brake:this.bindings.matches('brake',this.held),
      boost:this.bindings.matches('boost',this.held),
      steer:Number(this.bindings.matches('left',this.held))-Number(this.bindings.matches('right',this.held)) };
  }
  clear() { this.held.clear(); }
  dispose() { this.clear(); this.controller.abort(); }
}
