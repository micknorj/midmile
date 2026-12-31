import type {Conditions, Strike} from '../rendering/climate';
import {assetUrl} from '../assets';
import {regionAt,riverChannelAt,landscapeNoise} from '../world/road';
import type {VehiclePhysics} from '../vehicle/physics';
import {smooth} from './automation';
import {cricketLoop,rainLoops,thunderOffsets} from './weather-recordings';
/** Looking along +Z, listener right is local -X. */
export function riverPan(dx:number,dz:number,heading:number,distance:number){
  const right=dz*Math.sin(heading)-dx*Math.cos(heading);
  return Math.max(-1,Math.min(1,right/Math.max(20,distance)));
}

/** Persistent habitat graph with independently optional local recordings. */
export class EnvironmentAudio {
  readonly ready:Promise<void>;
  private nodes:AudioNode[]=[];
  private sources:(AudioBufferSourceNode|OscillatorNode)[]=[];
  private rain:GainNode;
  private patter?:GainNode;
  private rainFallback=false;
  private rolls?:{buffer:AudioBuffer;offsets:number[];index:number;source:AudioBufferSourceNode};
  private thunder:GainNode;
  private thunderLevel:GainNode;
  private thunderFilter:BiquadFilterNode;
  private thunderPan:StereoPannerNode;
  private lastStrike?:Strike;
  private air:GainNode;private leaves:GainNode;private insects?:GainNode;private owl:GainNode;
  private owlPitch:OscillatorNode;
  private owlPan:StereoPannerNode;
  private cricketGain?:GainNode;private cricketPan?:StereoPannerNode;
  private request=new AbortController();private disposed=false;
  private budgetStarted=false;
  private recordingFrames=0;
  private streams:{gain:GainNode;pan:StereoPannerNode;offset:number}[]=[];
  constructor(private ctx:BaseAudioContext,destination:AudioNode){
    const gain=(value=0)=>{const node=ctx.createGain();node.gain.value=value;node.connect(destination);this.nodes.push(node);return node;};
    const filter=(to:AudioNode,type:BiquadFilterType,frequency:number,q=.7)=>{const node=ctx.createBiquadFilter();node.type=type;node.frequency.value=frequency;node.Q.value=q;node.connect(to);this.nodes.push(node);return node;};
    const buffer=ctx.createBuffer(1,ctx.sampleRate*5,ctx.sampleRate),data=buffer.getChannelData(0);let seed=0x73aa921,brown=0;
    for(let i=0;i<data.length;i++){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;const white=(seed>>>0)/2147483648-1;brown=(brown+.026*white)/1.026;data[i]=white*.6+brown*.45;}
    const noise=(to:AudioNode,phase=0)=>{const source=ctx.createBufferSource();source.buffer=buffer;source.loop=true;source.connect(to);source.start(0,phase);this.sources.push(source);return source;};
    this.rain=gain();
    this.thunder=gain();
    this.thunderPan=ctx.createStereoPanner();
    this.thunderPan.connect(this.thunder);
    this.thunderLevel=ctx.createGain();
    this.thunderLevel.gain.value=0;
    this.thunderLevel.connect(this.thunderPan);
    this.nodes.push(this.thunderPan,this.thunderLevel);
    this.thunderFilter=filter(this.thunderLevel,'lowpass',100,.65);
    this.air=gain();const weather=noise(filter(this.air,'lowpass',280));
    this.leaves=gain();noise(filter(filter(this.leaves,'lowpass',3700),'highpass',850),1.73);
    for(const [index,offset] of [-60,0,60].entries()){
      const pan=ctx.createStereoPanner();pan.connect(destination);this.nodes.push(pan);
      const stream=ctx.createGain();stream.gain.value=0;stream.connect(pan);this.nodes.push(stream);
      noise(filter(stream,'bandpass',850+index*390,.55),index*1.11);this.streams.push({gain:stream,pan,offset});
    }
    this.owl=gain();const owlPan=this.owlPan=ctx.createStereoPanner();owlPan.pan.value=-.6;owlPan.connect(filter(this.owl,'lowpass',850));this.nodes.push(owlPan);
    this.owlPitch=ctx.createOscillator();this.owlPitch.type='triangle';this.owlPitch.frequency.value=410;this.owlPitch.connect(owlPan);this.owlPitch.start();this.sources.push(this.owlPitch);
    this.ready=Promise.all([
      this.loadRecording('audio/night-crickets.mp3',buffer=>this.startCrickets(destination,buffer),()=>{
        this.insects=gain();
        const cricket=ctx.createOscillator();cricket.frequency.value=4300;
        cricket.connect(this.insects);cricket.start();this.sources.push(cricket);
      }),
      this.loadRecording('audio/rain.mp3',buffer=>{
        const loops=rainLoops(buffer);
        this.patter=gain();
        loops.forEach(({start,end},index)=>{
          const source=ctx.createBufferSource();
          source.buffer=buffer;source.loop=true;source.loopStart=start;source.loopEnd=end;
          source.playbackRate.value=index?.946:1;
          source.connect(index?this.patter!:this.rain);
          source.start(0,start);this.sources.push(source);
        });
      },()=>{this.rainFallback=true;weather.connect(filter(this.rain,'bandpass',1650,.42));}),
      this.loadRecording('audio/thunder.mp3',buffer=>{
        this.rolls={buffer,offsets:thunderOffsets(buffer),index:0,source:ctx.createBufferSource()};
      },()=>weather.connect(this.thunderFilter))
    ]).then(()=>{});
  }
  beginPlayback(){
    // Start the grace period at first playback. World preparation and shader
    // compilation can outlast a slow download, especially on first Drive.
    if(this.budgetStarted||this.disposed)return;
    this.budgetStarted=true;
    const timeout=setTimeout(()=>this.request.abort(),15000);
    void this.ready.finally(()=>clearTimeout(timeout));
  }
  private async loadRecording(id:string,play:(buffer:AudioBuffer)=>void,fallback:()=>void){
    try{
      const response=await fetch(assetUrl(id),{signal:this.request.signal,credentials:'omit',priority:'low'});
      if(!response.ok)throw new Error('Ambience unavailable');const bytes=await response.arrayBuffer();if(this.disposed)return;
      const buffer=await this.ctx.decodeAudioData(bytes);if(this.disposed)return;
      play(buffer);
    }catch{if(!this.disposed)fallback();}
  }
  private startCrickets(destination:AudioNode,buffer:AudioBuffer){
      const loop=cricketLoop(buffer);
      const pan=this.cricketPan=this.ctx.createStereoPanner();pan.connect(destination);
      const gain=this.cricketGain=this.ctx.createGain();gain.gain.value=0;gain.connect(pan);
      const filter=this.ctx.createBiquadFilter();filter.type='highpass';filter.frequency.value=170;filter.connect(gain);
      const source=this.ctx.createBufferSource();source.buffer=buffer;source.loop=true;source.loopStart=loop.start;source.loopEnd=loop.end;source.connect(filter);source.start(0,loop.start);
      this.nodes.push(pan,gain,filter);this.sources.push(source);this.recordingFrames=buffer.length;
  }
  private updateThunder(time:number,heading:number,outdoor:number,conditions?:Conditions){
    const strike=conditions?.strike;
    if(!strike&&!this.lastStrike)return;
    smooth(this.thunder.gain,(conditions?.storm??0)*outdoor,time,.05);
    if(strike){
      // The sky projects the channel at direction (bearing, 0, 1).
      smooth(this.thunderPan.pan,.66*Math.sin(heading-Math.atan(strike.bearing)),time,.1);
    }
    if(strike===this.lastStrike)return;
    this.lastStrike=strike;
    const level=this.thunderLevel.gain,cutoff=this.thunderFilter.frequency;
    smooth(level,0,time,.01);
    cutoff.cancelScheduledValues(time);
    if(this.rolls?.index)this.rolls.source.stop(time+.05);
    if(!strike||!conditions)return;

    // Schedule once on the audio clock so a slow frame cannot smear the
    // first crack into the rolling returns from the valley.
    const start=time+Math.max(0,strike.arrival-conditions.seconds);
    const near=660/strike.distance;
    if(this.rolls){
      const rolls=this.rolls;
      // Buffer sources are single-use. Replace just the previous one-shot,
      // keeping its filter, envelope, pan and live tunnel attenuation.
      if(rolls.index){
        rolls.source.disconnect();
        rolls.source=this.ctx.createBufferSource();
      }
      const source=rolls.source;
      source.buffer=rolls.buffer;
      source.playbackRate.value=.85+.14*near+.045*strike.bearing;
      source.connect(this.thunderFilter);
      cutoff.setValueAtTime(700+4900*near*near,start);
      level.setValueAtTime(0,start);
      level.linearRampToValueAtTime(.87*near,start+.003);
      source.start(start,rolls.offsets[rolls.index++%rolls.offsets.length],7);
      return;
    }
    const width=1+.42*(1-near);
    const branch=.13+.05*strike.bearing;
    const echo=.66-.27*strike.bearing;
    const brightness=near*near;
    cutoff.setValueAtTime(240+1400*brightness,start);
    level.setValueAtTime(0,start);
    // Short, uneven arrivals from different parts of the channel. Air
    // absorbs the top end of the crack faster than the low rumble.
    for(const [offset,amplitude,frequency] of [
      [.009,1.35,240+1400*brightness],[.034,.38,410],[.05,1.72,280+500*brightness],
      [branch-.017,.8,235],[branch,1.65,230+670*brightness],[branch+.075,2.5,245],
      [.32,1.45,172],[echo-.05,2.25,132],[echo,2.62,160+117*brightness],
      [echo+.18,3.5,118],[1.24,1.21,103],[1.55,2.36,134],[2.14,.93,98],
      [2.45,1.57,113],[3.02,.53,83],[3.46,.82,101],[4.65,.24,74],[5.8,0,61]
    ]){
      const at=start+offset*width;
      level.linearRampToValueAtTime(amplitude*near,at);
      cutoff.exponentialRampToValueAtTime(frequency,at);
    }
  }
  update(car:Pick<VehiclePhysics,'x'|'y'|'z'|'seed'|'heading'|'speed'>,enclosure=0,conditions?:Conditions){
    const time=this.ctx.currentTime,speed=Math.abs(car.speed),forest=regionAt(car.z,car.seed).forest;
    const patch=landscapeNoise(car.x/180,car.z/300,car.seed+719);
    const gust=.55+.25*Math.sin(time*.37+patch*4)+.2*Math.sin(time*.83+1.7);
    const outdoor=1-enclosure*.92;
    const rain=conditions?.rain??0;
    const night=conditions?.climate.time==='Day'?0:conditions?.climate.time==='Golden Hour'?.35:1;
    const mask=outdoor/(1+speed*.025);
    const wildlife=mask*night*(1-.85*rain);
    const storm=conditions?.storm??0;
    this.updateThunder(time,car.heading,outdoor,conditions);
    if(this.patter){
      const swell=Math.sin(time*.111+patch)*.5+Math.sin(time*.163)*.5;
      smooth(this.rain.gain,rain*(.105+.01*swell+.026*storm)*outdoor,time,.65);
      smooth(this.patter.gain,rain*(.059-.012*swell+.04*storm+.012*gust)*outdoor,time,.5);
    }else if(this.rainFallback)smooth(this.rain.gain,rain*(.061+.022*gust+.038*storm)*outdoor,time,.4);
    smooth(this.air.gain,(.017*(1-forest*.5)*(.6+gust)+Math.min(.065,(speed/420)**2)*(.82+.32*gust))*outdoor,time,.7);
    smooth(this.leaves.gain,(.015+.032*storm)*forest*(.3+gust)*mask,time,.45);
    for(const stream of this.streams){
      const z=car.z+stream.offset,river=riverChannelAt(z,car.seed),dx=river.x-car.x,dz=z-car.z,dy=river.y-car.y;
      const distance=Math.hypot(dx,dz,dy);
      const attenuation=1/(1+(distance/28)**2);
      smooth(stream.gain.gain,.055*attenuation*(.8+.2*Math.sin(time*.73+stream.offset))*(.75+.25*mask)*outdoor,time,.4);
      smooth(stream.pan.pan,riverPan(dx,dz,car.heading,distance),time,.3);
    }
    const phase=(time+patch*7)%4.8;
    const chirp=phase<.33||phase>.7&&phase<.95?Math.sin(time*43)**2:0;
    if(this.insects)smooth(this.insects.gain,.007*chirp*(.2+forest*.8)*wildlife,time,.008);
    if(this.cricketGain){
      smooth(this.cricketGain.gain,(.016+.042*forest)*(.8+.2*Math.sin(time*.12+patch))*wildlife,time,.7);
      smooth(this.cricketPan!.pan,Math.sin(patch*6.283-car.heading)*.35,time,.6);
    }
    const owlPhase=(time+patch*9)%47;
    const envelope=(start:number,length:number)=>{const t=(owlPhase-start)/length;return t>0&&t<1?Math.sin(t*Math.PI)**2:0;};
    const hoot=envelope(21,.65)+.75*envelope(22.3,1.15);
    smooth(this.owl.gain,.012*hoot*forest*wildlife,time,.025);
    smooth(this.owlPitch.frequency,410-45*Math.sin(owlPhase*1.3),time,.06);
    smooth(this.owlPan.pan,Math.sin(patch*6.283-car.heading)*.8,time,.4);
  }
  get nodeCount(){return this.nodes.length+this.sources.length+(this.rolls?1:0);}
  get recording(){return {loaded:!!this.cricketGain&&!this.disposed,decodedBytes:this.recordingFrames*4,rain:!!this.patter,thunder:!!this.rolls};}
  dispose(){
    this.disposed=true;this.request.abort();
    if(this.rolls){this.sources.push(this.rolls.source);this.rolls=undefined;}
    for(const source of this.sources){try{source.stop();}catch{/* Stopped. */}source.disconnect();}
    for(const node of this.nodes)node.disconnect();
    this.sources=[];this.nodes=[];this.patter=undefined;
    this.cricketGain=undefined;this.cricketPan=undefined;this.recordingFrames=0;
  }
}
