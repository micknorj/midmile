export type TimeOfDay = 'Day' | 'Golden Hour' | 'Night';
export type Weather = 'Auto' | 'Clear' | 'Mist' | 'Rain' | 'Thunderstorm';
export interface Climate { time: TimeOfDay; weather: Weather; lightning?: 'Auto' | 'Off' }
export interface Strike { time: number; distance: number; bearing: number; arrival: number }

export function validateClimate(value: unknown): Climate {
  const {time,weather,lightning} = (value ?? {}) as Partial<Climate>;
  return {
    time: time === 'Day' || time === 'Golden Hour' ? time : 'Night',
    weather: weather === 'Thunderstorm' || weather === 'Rain' || weather === 'Mist' || weather === 'Clear' ? weather : 'Auto',
    ...(lightning==='Off' ? {lightning} : {})
  };
}

// Linear light intensities. The sky, key light, fog and reflections share one sun direction.
export const lighting = {
  Night: {direction:[-.22,.205,.96], key:0xc4d5ed, strength:.44, sky:0xadc4e4, ground:0x64718a, fill:.47, fog:0x27364f, exposure:1.06},
  Day: {direction:[.82,.69,.25], key:0xfff1d5, strength:3.65, sky:0xb8d7ff, ground:0x8a795f, fill:1.05, fog:0x9fbad2, exposure:.92},
  'Golden Hour': {direction:[.095,.153,.98], key:0xffb668, strength:3.35, sky:0xaacbff, ground:0x716662, fill:.94, fog:0xb8a299, exposure:.95}
} as const;

export class Conditions {
  private readonly phase: number;
  climate = validateClimate(null);
  seconds = 0;
  rain = 0;
  mist = 0;
  wetness = 0;
  storm = 0;
  flash = 0;
  strike?: Strike;
  get bearing(){return this.strike?.bearing??0;}
  private untilStrike = 6;
  private strikes = 0;
  private readonly reduced = typeof matchMedia==='function'
    ? matchMedia('(prefers-reduced-motion: reduce), (prefers-reduced-flashing: reduce)') : undefined;
  get reducedMotion(){return !!this.reduced?.matches;}
  constructor(seed=0) {
    // Offset only the weather front. Strike times and the simulation clock
    // stay relative to this drive, independently of the selected sun angle.
    this.phase=(Math.imul(seed^(seed>>>16),0x9e3779b1)>>>0)*(2100/4294967296);
    this.update(0,true);
  }
  set(value:Climate) {
    const weatherChanged=this.climate.weather!==value.weather;
    this.climate = {...value};
    // Toggling flashes must take effect while paused without jumping from
    // accumulated wetness to the instantaneous weather target.
    if(weatherChanged)this.update(0,true);
    else this.updateStorm(0);
  }
  update(dt:number, snap=false) {
    this.seconds += dt;
    const weather = this.climate.weather;
    // A slow front crosses the valley independently of the selected sun position.
    const t=this.seconds+this.phase;
    const front = weather === 'Auto'
      ? .45 - .36*Math.cos(t/91) - .19*Math.cos(t/67)
      : weather === 'Clear' ? 0 : weather === 'Rain' || weather === 'Thunderstorm' ? 1 : .55;
    const storm=weather==='Thunderstorm'?1:weather==='Auto'?Math.min(1,Math.max(0,(front-.82)/.09)):0;
    this.storm+=(storm-this.storm)*(snap?1:1-Math.exp(-dt/6));
    this.updateStorm(dt);
    const rain = Math.min(1,Math.max(0,(front-.62)/.38));
    const mist = weather === 'Mist' ? 1 : Math.min(.78, Math.max(0,front-.18)*1.2);
    this.rain += (rain-this.rain)*(snap?1:1-Math.exp(-dt/4));
    this.mist += (mist-this.mist)*(snap?1:1-Math.exp(-dt/8));
    this.wetness += (this.rain-this.wetness)*(snap?1:1-Math.exp(-dt/(rain>this.wetness?12:56)));
  }

  private updateStorm(dt:number){
    if(this.storm<.25){
      this.untilStrike=6;
      this.strike=undefined;
      this.flash=0;
      return;
    }
    this.untilStrike-=dt;
    while(this.untilStrike<=0){
      // Preserve the instant of the discharge between frames. Distance is
      // in metres and sound travels at approximately 343 m/s in mild air.
      const time=this.seconds+this.untilStrike;
      const bearing=Math.sin(this.strikes*2.4+.25)*.78;
      const distance=660+1050*((this.strikes*.618)%1);
      this.strike={time,bearing,distance,arrival:time+distance/343};
      this.untilStrike+=12+8*((++this.strikes*.382)%1);
    }
    if(!this.strike)return;
    const age=this.seconds-this.strike.time;
    const visible=!this.reducedMotion&&this.climate.lightning!=='Off';
    this.flash=visible?this.storm*Math.min(1,age/.18)*Math.exp(-Math.max(0,age-.18)*4.8):0;
  }
}
