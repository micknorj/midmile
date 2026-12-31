import { VEHICLE } from './config';

// Effective game calibration, not an assertion of unpublished OEM gear ratios.
export const RATIOS = [3.9, 2.55, 1.86, 1.43, 1.15, .93, .78, .67] as const;
const FINAL_DRIVE = 3.8, REDLINE = 9500, SHIFT_TIME = .16;
// Mechanical power before driveline losses. Usable energy is a gameplay
// calibration, in joules. It lives only for the current drive.
export const HYBRID = { engine:607_000, electric:140_000, energy:2_400_000, motorForce:4_800 } as const;
const efficiency=.9;
export type TransmissionMode = 'Automatic' | 'Manual';
export type DriveDirection = 'Drive' | 'Reverse';
export type ShiftResult = 'shifted' | 'automatic' | 'reverse' | 'limit' | 'busy' | 'overrev';
export class Drivetrain {
  mode: TransmissionMode = 'Automatic';
  direction: DriveDirection = 'Drive';
  private forwardGear = 1;
  get gear() { return this.direction === 'Reverse' ? -1 : this.forwardGear; }
  rpm = 900;
  load = 0;
  shifting = 0;
  private cooldown = 0;
  get shiftReady() { return this.shifting <= 0 && this.cooldown <= 0; }
  private motorLoad = 0;
  private energy: number = HYBRID.energy;
  get reserve(){return this.energy/HYBRID.energy;}
  enginePower=0;
  electricPower=0;
  electricForce=0;
  boost=0;
  get power(){return this.enginePower+this.electricPower;}
  private clearPower(){
    this.enginePower=this.electricPower=this.electricForce=this.boost=0;
  }
  private fromRatio: number = RATIOS[0];
  reset() {
    // Recovery resets motion/direction; the user's transmission preference survives.
    this.direction = 'Drive'; this.forwardGear = 1; this.rpm = 900;
    this.clearPower();
    this.load = this.motorLoad = this.shifting = this.cooldown = 0;
  }
  setMode(mode: TransmissionMode) { this.mode = mode; }
  toggleDirection(speed: number, lateralSpeed = 0) {
    if (!Number.isFinite(speed) || !Number.isFinite(lateralSpeed) || Math.hypot(speed, lateralSpeed) > .8) return false;
    this.direction = this.direction === 'Drive' ? 'Reverse' : 'Drive';
    this.clearPower();
    this.load = this.motorLoad = this.shifting = this.cooldown = 0;
    return true;
  }
  private coupledRpm(speed: number, gear: number) { return Math.abs(speed) / VEHICLE.wheelRadius * 60 / (2 * Math.PI) * RATIOS[gear - 1] * FINAL_DRIVE; }
  shiftManual(change: -1 | 1, speed: number): ShiftResult {
    if (this.mode !== 'Manual') return 'automatic';
    if (this.direction === 'Reverse') return 'reverse';
    const gear = this.forwardGear + change;
    if (gear < 1 || gear > 8) return 'limit';
    if (!this.shiftReady) return 'busy';
    // Check road-coupled RPM, not the lagged audible RPM, before engaging a clutch.
    if (!Number.isFinite(speed) || (change < 0 && this.coupledRpm(speed, gear) > REDLINE - 250)) return 'overrev';
    this.shift(gear); return 'shifted';
  }
  step(dt: number, speed: number, throttle: number, request=false, braking=false, grounded=true, cruising=false) {
    this.clearPower();
    if(braking)throttle=0;
    this.cooldown = Math.max(0, this.cooldown - dt); this.shifting = Math.max(0, this.shifting - dt);
    const reverse = this.direction === 'Reverse';
    // Soften digital pedal tip-in at parking speeds, retaining quick lift-off.
    const response=throttle>this.load ? 6+6*Math.min(1,Math.abs(speed)/8) : 12;
    this.load += ((reverse ? 0 : throttle) - this.load) * (1 - Math.exp(-response * dt));
    this.motorLoad += (throttle - this.motorLoad) * (1 - Math.exp(-response * dt));
    if (reverse) {
      // OEM reverse is electric. No fictitious reverse ICE ratio or engine roar.
      this.rpm += (900 - this.rpm) * (1 - Math.exp(-12 * dt));
      const force = Math.min(5500, 70000 / Math.max(2, Math.abs(speed))) * Math.max(0, Math.min(1, (12 + speed) / 4));
      return -force * this.motorLoad;
    }
    let ratio = RATIOS[this.forwardGear - 1];
    const coupled = this.coupledRpm(speed, this.forwardGear);
    if (this.mode === 'Automatic' && this.cooldown === 0 && this.shifting === 0) {
      if (coupled > (throttle > .5 ? 8900 : 6400) && this.forwardGear < 8) this.shift(this.forwardGear + 1);
      else if (this.forwardGear > 1 && (coupled < 2400 || (throttle > .8 && coupled < 4800 && this.coupledRpm(speed, this.forwardGear - 1) < 8000))) this.shift(this.forwardGear - 1);
      ratio = RATIOS[this.forwardGear - 1];
    }
    if (this.shifting > 0) {
      const progress = 1 - this.shifting / SHIFT_TIME, blend = progress * progress * (3 - 2 * progress);
      ratio = this.fromRatio + (ratio - this.fromRatio) * blend;
    }
    const roadRpm = this.coupledRpm(speed, this.forwardGear);
    const targetRpm = Math.min(REDLINE, Math.max(900 + throttle * 1700 * Math.max(0, 1 - Math.abs(speed) / 8), roadRpm));
    this.rpm += (targetRpm - this.rpm) * (1 - Math.exp(-18 * dt));
    const torqueCurve = 560 + 180 * Math.exp(-(((this.rpm - 6800) / 3000) ** 2));
    // Bound power even while the audible RPM lags a clutch transition.
    const wheelRatio=ratio*FINAL_DRIVE/VEHICLE.wheelRadius;
    const velocity=Math.abs(speed),omega=Math.max(100,this.rpm*Math.PI/30,velocity*wheelRatio);
    const torque = Math.min(torqueCurve, HYBRID.engine/omega);
    // A manual low gear at excessive road speed slips/disengages rather than
    // over-speeding the engine or imposing an unlimited engine-braking impulse.
    const limiter = Math.max(0, Math.min(1, (REDLINE - Math.max(this.rpm, roadRpm)) / 400));
    const shiftCut = 1 - .72 * Math.sin(Math.PI * this.shifting / SHIFT_TIME) ** 2;
    this.enginePower=Math.min(HYBRID.engine,torque*omega)*this.load*limiter*shiftCut;
    const clutch = Math.max(0, Math.min(1, Math.abs(speed) / 2)) * Math.max(0, Math.min(1, (REDLINE + 400 - roadRpm) / 400));
    const engineBraking = Math.abs(speed) > .6 ? (45 + this.rpm * .009) * ratio * FINAL_DRIVE * .9 / VEHICLE.wheelRadius * (1 - this.load) * Math.sign(speed) * clutch : 0;
    if(dt>0&&grounded&&speed>=0){
      if(request&&throttle>0&&limiter>0){
        // Independent electric drive fills the clutch cut. Torque is limited
        // at launch and fades over the last 6% of charge without oscillating.
        const demand=Math.min(1,throttle)*limiter*Math.min(1,Math.sqrt(this.reserve/.06));
        const motorSpeed=Math.max(4,speed);
        const available=Math.min(HYBRID.electric,HYBRID.motorForce*motorSpeed/efficiency);
        this.electricPower=Math.min(available*demand,this.energy*efficiency/dt);
        this.electricForce=this.electricPower*efficiency/motorSpeed;
        this.boost=this.electricPower/available;
        this.energy=Math.max(0,this.energy-this.electricPower*dt/efficiency);
      }else if(speed>1&&this.energy<HYBRID.energy){
        // Reclaim a share of existing brake work. Do not add another
        // deceleration term on top of tyre-limited braking or overrun.
        let charge=0;
        if(braking)charge=Math.min(96_000,speed*4_000);
        else if(!throttle)charge=Math.min(30_000,speed*Math.max(0,engineBraking)*.75);
        else if(cruising||throttle<.8){
          const generator=Math.min(14_000,this.enginePower*.06,(HYBRID.energy-this.energy)/dt);
          this.enginePower-=generator;
          charge=generator*.85;
        }
        this.energy=Math.min(HYBRID.energy,this.energy+charge*dt);
      }
    }
    return this.enginePower/omega*wheelRatio*efficiency + this.electricForce - engineBraking;
  }
  private shift(gear: number) { this.fromRatio = RATIOS[this.forwardGear - 1]; this.forwardGear = gear; this.shifting = SHIFT_TIME; this.cooldown = this.mode === 'Automatic' ? .5 : .3; }
}
