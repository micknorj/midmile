/** Estimate display cadence from the faster callbacks, independent of GPU
 * submission. Repeated missed frames lower resolution sooner than it rises. */
export class ResolutionController {
  private intervals = new Float32Array(240);
  private callbacks = 0;
  private submitted = 0;
  private elapsed = 0;
  private goodWindows = 0;
  private recoveryWindows = 3;
  private previousStep = 0;
  private target = 1/60;

  sample(seconds:number, ready:boolean, scale:number) {
    if (!(seconds>0) || !Number.isFinite(seconds)) return scale;
    this.intervals[this.callbacks++ % this.intervals.length] = seconds;
    this.submitted += Number(ready);
    this.elapsed += Math.min(seconds,.25);
    if (this.elapsed < 3 || this.callbacks < 12) return scale;

    const count = Math.min(this.callbacks,this.intervals.length);
    const sorted = this.intervals.subarray(0,count).sort();
    const cadence = sorted[Math.floor(count*.2)];
    // Limit the influence of a single dropped frame or an unusually short RAF.
    this.target = Math.max(1/165,Math.min(1/30,cadence,this.target*1.05));
    const load = this.elapsed / (Math.max(1,this.submitted)*this.target);
    const blocked = 1-this.submitted/this.callbacks;
    this.callbacks=this.submitted=this.elapsed=0;
    if (load>1.23 || blocked>.12) {
      this.goodWindows=0;
      if (this.previousStep>0) this.recoveryWindows=Math.min(12,this.recoveryWindows*2);
      this.previousStep=-1;
      return Math.max(.6,scale-(load>1.7?.05:.025));
    }
    if (load<1.07 && blocked<.015) {
      if (++this.goodWindows>=this.recoveryWindows) {
        this.goodWindows=0;
        this.previousStep=1;
        return Math.min(1,scale+.025);
      }
    } else this.goodWindows=0;
    return scale;
  }
}
