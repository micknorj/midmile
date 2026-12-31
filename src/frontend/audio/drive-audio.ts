import type {Conditions} from '../rendering/climate';
import {bridgeAt,deckSection,landscapeNoise} from '../world/road';
import {waterDepth} from '../world/surface';
import {VEHICLE} from '../vehicle/config';
import type { VehiclePhysics } from '../vehicle/physics';
import { EnvironmentAudio } from './environment';
import { EngineVoice } from './engine-voice';
import { engineAudioRpm } from './audio-rpm';
import { idleEngineLevel } from './idle-level';
import {smooth,fade,hold} from './automation';

export interface Volumes { master: number; engine: number; environment: number; }
export const DEFAULT_VOLUMES:Readonly<Volumes>={master:1,engine:1,environment:1};
// Keep the measured compressor input and downstream headroom at full scale.
export const MIX_TRIM:Readonly<Volumes>={master:.7,engine:.7,environment:.65};
export function outputCurve() {
  // The compressor has a finite attack time. Catch coincident transients
  // above 80% only. The centre of the odd-length table is exactly silent.
  const curve=new Float32Array(4097);
  for(let i=0;i<curve.length;i++){
    const x=i/2048-1;
    curve[i]=Math.abs(x)<=.8?x:Math.sign(x)*(.8+.2*Math.tanh((Math.abs(x)-.8)*5));
  }
  return curve;
}
/** Reusable mix graph. Each thunder strike replaces one single-use sample source. */
export class DriveAudio {
  readonly ready:Promise<void>;
  private context?: AudioContext;
  private master?: GainNode; private engineBus?: GainNode; private environmentBus?: GainNode;
  private voice?:EngineVoice;
  private voiceLevel?:GainNode;
  private presence?:BiquadFilterNode;private body?:BiquadFilterNode;
  private spray?:GainNode;private gravel?:GainNode;private wind?:GainNode;
  private joints?:GainNode;private lastDeckSection?:number;
  private splash?:GainNode;private inWater=false;
  private tunnelWet?:GainNode;private enclosure=0;
  private engineActivated=false;
  private tire?: GainNode; private tireFilter?: BiquadFilterNode;
  private nature?:EnvironmentAudio;
  private impact?: GainNode; private impactFilter?: BiquadFilterNode;
  private nodes: AudioNode[] = []; private sources: AudioScheduledSourceNode[] = [];
  private motor?:OscillatorNode;
  private motorLevel?:GainNode;
  private volumes: Volumes = { ...DEFAULT_VOLUMES };
  private timer?: ReturnType<typeof setTimeout>;
  private generation = 0; private running = false; private disposed = false; private lastImpact = 0;
  private events=new AbortController();
  constructor(onUnavailable:()=>void=()=>{}) {
    try {
      const ctx = this.context = new AudioContext({ latencyHint: 'interactive' });
      ctx.addEventListener('statechange',()=>{if(ctx.state==='closed'&&!this.disposed){this.dispose();onUnavailable();}},{signal:this.events.signal});
      const gain = (destination: AudioNode, value = 0) => { const node = ctx.createGain(); node.gain.value = value; node.connect(destination); this.nodes.push(node); return node; };
      const limiter = ctx.createDynamicsCompressor(); limiter.threshold.value = -14; limiter.knee.value = 12; limiter.ratio.value = 5; limiter.attack.value = .004; limiter.release.value = .12;
      this.nodes.push(limiter);
      // Master is downstream of compression, so it scales the complete audible
      // output rather than changing the compressor's threshold response.
      this.master = gain(ctx.destination);
      const ceiling=ctx.createWaveShaper();
      ceiling.curve=outputCurve();this.nodes.push(ceiling);
      limiter.connect(ceiling);ceiling.connect(this.master);
      this.engineBus = gain(limiter, MIX_TRIM.engine); this.environmentBus = gain(limiter, MIX_TRIM.environment);
      // A single phase-continuous motor order follows axle speed through
      // gear changes. It shares the engine trim, pause and mute path.
      this.motorLevel=gain(this.engineBus);
      this.motor=ctx.createOscillator();
      this.motor.frequency.value=165;
      this.motor.connect(this.motorLevel);this.motor.start();
      this.sources.push(this.motor);

      const filter = (destination: AudioNode, type: BiquadFilterType, frequency: number, q = .7) => { const node = ctx.createBiquadFilter(); node.type = type; node.frequency.value = frequency; node.Q.value = q; node.connect(destination); this.nodes.push(node); return node; };
      // Preserve the recorded firing pitch while softening sustained upper harmonics.
      this.presence=filter(this.engineBus,'highshelf',2100);
      this.body=filter(this.presence,'lowshelf',350);
      this.voiceLevel=gain(this.body,0);
      const echo=ctx.createConvolver(),low=ctx.createBiquadFilter();low.type='lowpass';low.frequency.value=2200;
      // Early wall reflections followed by a diffuse stereo decay. Scale the
      // tail by sample rate so convolution energy stays consistent across devices.
      const impulse=ctx.createBuffer(2,Math.ceil(ctx.sampleRate*.72),ctx.sampleRate);
      let seed=0x34681;
      for(let ch=0;ch<2;ch++){
        const data=impulse.getChannelData(ch);
        for(let i=Math.round(ctx.sampleRate*.045);i<data.length;i++){
          seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
          data[i]=((seed>>>0)/2147483648-1)*Math.sqrt(9/ctx.sampleRate)*Math.exp(-8*(i/ctx.sampleRate-.045));
        }
        for(const [index,delay] of [.021,.043,.079,.123,.197,.289].entries()){
          const at=Math.round((delay+ch*.003)*ctx.sampleRate);
          data[at]+=(.34-index*.05)*(index%2?-1:1);
        }
      }
      echo.normalize=false;echo.buffer=impulse;this.tunnelWet=gain(this.engineBus);
      this.presence.connect(low);low.connect(echo);echo.connect(this.tunnelWet);this.nodes.push(echo,low);
      const noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate), samples = noise.getChannelData(0);
      let state = 0x138fa9, brown = 0;
      for (let i = 0; i < samples.length; i++) { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; const white = (state >>> 0) / 2147483648 - 1; brown = (brown + white * .04) / 1.02; samples[i] = white * .45 + brown * .8; }
      // Independent read heads avoid phase reinforcement when surfaces overlap.
      const noiseTo=(node:AudioNode,offset:number)=>{
        const source=ctx.createBufferSource();source.buffer=noise;source.loop=true;
        source.connect(node);source.start(0,offset);this.sources.push(source);
      };
      const layer=(frequency:number,q:number,offset:number)=>{
        const level=gain(this.engineBus!);
        noiseTo(filter(level,'bandpass',frequency,q),offset);
        return level;
      };
      this.tire=gain(this.engineBus);this.tire.connect(low);
      this.tireFilter=filter(this.tire,'bandpass',410,.75);noiseTo(this.tireFilter,0);
      this.spray=layer(3650,.65,.41);
      this.gravel=layer(1430,.95,.89);
      this.wind=layer(235,.58,1.28);
      this.joints=layer(115,1.9,1.67);
      this.splash=layer(940,.42,2.04);
      this.nature=new EnvironmentAudio(ctx,this.environmentBus);
      this.impact=gain(this.engineBus);this.impactFilter=filter(this.impact,'bandpass',500,1);noiseTo(this.impactFilter,2.47);
      const voiceReady=EngineVoice.create(ctx,this.voiceLevel,true,this.events.signal).then(voice=>{
        if(this.disposed){voice.dispose();return;}this.voice=voice;
        voice.node.addEventListener('processorerror',()=>{this.dispose();onUnavailable();},{once:true});
      });
      // Optional recordings fade in independently, even if the network stalls.
      this.ready=voiceReady.catch(()=>{this.dispose();onUnavailable();});
      // Unlock during the Drive gesture, while the muted world is loading.
      void ctx.resume().catch(() => {});
    } catch { this.dispose();this.ready=Promise.resolve(); }
  }
  setVolumes(volumes: Volumes) {
    const level=(value:number)=>Number.isFinite(value)?Math.max(0,Math.min(1,value)):0;
    this.volumes = {master:level(volumes.master),engine:level(volumes.engine),environment:level(volumes.environment)};
    if (!this.context) return;
    const time = this.context.currentTime;
    if (this.engineBus) fade(this.engineBus.gain, this.volumes.engine*MIX_TRIM.engine, time);
    if (this.environmentBus) fade(this.environmentBus.gain, this.volumes.environment*MIX_TRIM.environment, time);
    if (this.master && this.running) fade(this.master.gain, this.volumes.master*MIX_TRIM.master, time);
  }
  resume() {
    if (!this.context || this.disposed) return;
    this.nature?.beginPlayback();
    clearTimeout(this.timer); this.running = true; const generation = ++this.generation;
    void this.context.resume().then(() => { if (this.running && generation === this.generation && this.master && this.context) fade(this.master.gain, this.volumes.master*MIX_TRIM.master, this.context.currentTime); }).catch(() => {});
  }
  pause() {
    this.running = false; this.generation++; clearTimeout(this.timer);
    if (!this.context || !this.master || this.disposed) return;
    fade(this.master.gain, 0, this.context.currentTime);
    this.timer = setTimeout(() => { if (!this.running && this.context?.state !== 'closed') void this.context?.suspend().catch(() => {}); }, 45);
  }
  update(car: VehiclePhysics,enclosure=0,conditions?:Conditions) {
    const ctx = this.context; if (!ctx || !this.running || this.disposed) return;
    const time = ctx.currentTime, rpm = car.drivetrain.rpm, speed = Math.abs(car.speed);
    this.engineActivated=true;
    const load=car.drivetrain.load,high=Math.max(0,Math.min(1,(rpm-5300)/3800));
    const boost=car.drivetrain.boost;
    smooth(this.motor!.frequency,165+Math.min(1420,speed*17),time,.055);
    smooth(this.motorLevel!.gain,.018*boost/(1+speed*.009),time,boost>0?.045:.115);
    this.voice?.update(engineAudioRpm(rpm),time,load,car.drivetrain.shifting>0);
    // Idle fades in on Drive. On overrun retain the low exhaust note while
    // unloading the bright intake harmonics, especially near the redline.
    // The unloaded bank has hotter low-frequency peaks. Keep some headroom
    // between lift and power without suppressing its firing pulses.
    smooth(this.voiceLevel!.gain,idleEngineLevel(speed)*(.7+.3*load)*(1-.13*high),time,.16);
    smooth(this.body!.gain,1.35*(1-load),time,.10);
    smooth(this.presence!.gain,-7+5.5*load-3*high-1.5*enclosure,time,.09);
    this.enclosure=Math.max(0,Math.min(1,enclosure));
    smooth(this.tunnelWet!.gain,this.enclosure*.37,time,.22);
    this.roadSounds(car,time,conditions?.wetness??car.wetness);
    this.nature?.update(car,this.enclosure,conditions);
    if (car.impacts !== this.lastImpact) {
      this.lastImpact = car.impacts; this.impactFilter!.frequency.value = car.impactMaterial === 'metal' ? 1800 : car.impactMaterial === 'wood' ? 230 : 550;
      const param = this.impact!.gain; param.cancelScheduledValues(time); param.setValueAtTime(param.value,time); param.linearRampToValueAtTime(Math.min(.42, car.impactStrength / 45), time+.006); param.exponentialRampToValueAtTime(.0001, time + .25);
    }
  }
  private roadSounds(car:VehiclePhysics,time:number,wet:number){
    const speed=Math.hypot(car.speed,car.lateralSpeed);
    const contact=car.wheelContact.reduce((n,touching)=>n+Number(touching),0)/4;
    const roll=Math.min(1,speed/49)*contact;
    const bridge=bridgeAt(car.z,car.seed),deck=bridge.active&&!car.offRoad;
    const depth=waterDepth(car.x,car.z,car.seed,car.y);
    const water=Math.min(1,depth/.16);
    const patch=landscapeNoise(car.x/2.8,car.z/6,car.seed+714);
    const puddle=Math.max(0,Math.min(1,(patch-.52)/.32))*wet*wet;
    const slip=Math.min(1,car.slip)*contact;
    smooth(this.tire!.gain,(1-water)*((car.offRoad?.045:.113)*roll+slip*.058),time,.09);
    smooth(this.tireFilter!.frequency,(deck?230:355)+roll*180+slip*1550,time,.08);
    smooth(this.spray!.gain,roll*(wet*.069+puddle*.07),time,.08);
    const grit=.55+.45*Math.sin(car.distanceTravelled*1.73+patch*6)**2;
    smooth(this.gravel!.gain,car.offRoad?(.114*roll+.055*slip)*grit*(1-water):0,time,.045);
    smooth(this.wind!.gain,.145*Math.min(1,speed/78)**1.65*(1-.4*this.enclosure),time,.28);

    // Cross the same expansion joints as the asphalt shader. Schedule the
    // second axle on the audio clock, independent of frame rate.
    const section=deck?deckSection(car.z,bridge):undefined;
    const axleDelay=VEHICLE.wheelbase/Math.max(2,speed);
    if(section!==this.lastDeckSection&&contact>0&&speed>2){
      const amp=this.joints!.gain,level=Math.min(.54,speed*.023);
      hold(amp,time);
      for(const [at,gain] of [[time,level],[time+axleDelay,level*.79]]){
        amp.linearRampToValueAtTime(gain,at+.004);
        amp.exponentialRampToValueAtTime(.0001,at+Math.min(.09,axleDelay*.9));
      }
    }
    this.lastDeckSection=section;
    const entering=depth>.018&&!this.inWater;
    this.inWater=depth>(this.inWater?.006:.018);
    const splash=this.splash!.gain,wake=Math.min(.19,speed*.016)*water;
    if(entering){
      hold(splash,time);
      splash.linearRampToValueAtTime(Math.min(.45,speed*.038),time+.015);
      splash.setTargetAtTime(wake,time+.015,.18);
    }else smooth(splash,wake,time,.18);
  }
  get diagnostics() { return { available: !!this.voice && !this.disposed, state: this.context?.state ?? 'unavailable', running: this.running,tunnelEnclosure:this.enclosure,engineActivated:this.engineActivated,voice:this.voice?.diagnostics,nature:this.nature?.recording, nodes: this.nodes.length + this.sources.length+(this.voice?.nodeCount??0)+(this.nature?.nodeCount??0), volumes: { ...this.volumes } }; }
  dispose() {
    this.disposed = true; this.running = false; this.generation++; clearTimeout(this.timer);this.events.abort();
    this.voice?.dispose();this.voice=undefined;
    this.nature?.dispose();this.nature=undefined;
    this.sources.forEach(source => { try { source.stop(); } catch { /* Already stopped. */ } source.disconnect(); });
    this.nodes.forEach(node => node.disconnect()); this.sources = []; this.nodes = [];
    if (this.context && this.context.state !== 'closed') void this.context.close().catch(() => {});
  }
}
