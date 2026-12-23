/** Simulation time only. Cancel an overturn countdown if the car starts moving again. */
export class RoadRecovery {
 remaining=0;settling=0;
 reason:'exploration'|'water'|'stranded'|undefined;
 update(dt:number,edgeDistance:number,submerged=false,stranded=false){
  dt=Math.max(0,Number.isFinite(dt)?dt:0);
  const outside=edgeDistance>(this.reason==='exploration'?300:305);
  const reason=submerged?'water':stranded?'stranded':outside?'exploration':undefined;
  if(!reason){this.reset();return false;}
  if(reason!==this.reason){
    this.reason=reason;
    this.settling=reason==='water'?2:reason==='stranded'?1.5:0;
    this.remaining=5;
  }
  if(this.settling>0){const used=Math.min(dt,this.settling);this.settling=Math.max(0,this.settling-used);dt-=used;if(this.settling<1e-7)this.settling=0;}
  this.remaining=Math.max(0,this.remaining-dt);if(this.remaining<1e-7)this.remaining=0;
  return this.remaining===0;
 }
 get seconds(){return this.settling>0?0:Math.max(0,Math.ceil(this.remaining-1e-8));}
 reset(){this.remaining=0;this.settling=0;this.reason=undefined;}
}
