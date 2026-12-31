// Keep the joins clear of MP3 padding and the cut between the two takes.
// Blend uncorrelated drops at constant power, then wrap to the next sample.
export function rainLoops(buffer:AudioBuffer){
  if(buffer.numberOfChannels!==2||Math.abs(buffer.duration-40.1)>.1)throw new Error('Invalid rain recording');
  return [blendLoop(buffer,.15,23.65),blendLoop(buffer,23.95,39.95)];
}

export function cricketLoop(buffer:AudioBuffer){
  if(buffer.numberOfChannels!==1||Math.abs(buffer.duration-40)>.1)throw new Error('Invalid insect recording');
  return blendLoop(buffer,.15,39.85);
}

function blendLoop(buffer:AudioBuffer,start:number,end:number){
  const rate=buffer.sampleRate,overlap=Math.round(rate*1.2);
  const from=Math.round(start*rate),to=Math.round(end*rate);
  for(let channel=0;channel<buffer.numberOfChannels;channel++){
    const data=buffer.getChannelData(channel);
    for(let i=0;i<overlap;i++){
      const angle=i*Math.PI/(2*overlap),tail=to-overlap+i;
      data[tail]=data[tail]*Math.cos(angle)+data[from+i]*Math.sin(angle);
    }
  }
  return {start:(from+overlap)/rate,end:to/rate};
}

// Each 7.5 s slot holds a seven-second roll with quiet guard bands.
// Browsers remove different amounts of MP3 padding. Find the actual attack.
export function thunderOffsets(buffer:AudioBuffer){
  if(buffer.numberOfChannels!==1||Math.abs(buffer.duration-30)>.1)throw new Error('Invalid thunder recording');
  const data=buffer.getChannelData(0),rate=buffer.sampleRate;
  return [0,7.5,15,22.5].map(slot=>{
    const limit=Math.round((slot+.32)*rate);
    let frame=Math.round((slot+.1)*rate);
    while(frame<limit&&Math.abs(data[frame])<.004)frame++;
    if(frame===limit)throw new Error('Missing thunder attack');
    return frame/rate;
  });
}
