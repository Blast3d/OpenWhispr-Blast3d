// Piper supplies a WAV and text, but no word timestamps. Use its speech envelope
// and punctuation pauses to estimate a cadence, always on the playback clock.
function planSubtitle(text, buffer) {
  const normalized=String(text||'').replace(/\s+/gu,' ').trim();
  if(!normalized||!buffer)return [];
  const segmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'});
  const chars=[...segmenter.segment(normalized)].map(item=>item.segment);
  const samples=buffer.getChannelData(0),step=Math.max(1,Math.round(buffer.sampleRate*.01));
  const rms=[];
  for(let start=0;start<samples.length;start+=step) {
    let energy=0,count=0;
    for(let i=start;i<Math.min(samples.length,start+step);i+=2){energy+=samples[i]*samples[i];count++;}
    rms.push(Math.sqrt(energy/Math.max(1,count)));
  }
  const peak=rms.reduce((a,b)=>Math.max(a,b),0);
  if(peak<.0001)return [];
  const threshold=Math.max(.00012,peak*.025);
  const active=rms.map((value,i)=>Math.max(value,rms[i-1]||0,rms[i+1]||0)>threshold);
  for(let i=0;i<active.length;) {
    if(active[i]){i++;continue;}
    const first=i;while(i<active.length&&!active[i])i++;
    if(first>0&&i<active.length&&(i-first)*step/buffer.sampleRate<=.09)active.fill(true,first,i);
  }
  const cumulative=[0],pauses=[];
  const seconds=step/buffer.sampleRate;
  for(let i=0;i<rms.length;i++)cumulative.push(cumulative[i]+(active[i]?seconds*(.75+.25*Math.sqrt(rms[i]/peak)):0));
  const total=cumulative.at(-1);
  for(let i=0;i<active.length;) {
    if(active[i]){i++;continue;}
    const first=i;while(i<active.length&&!active[i])i++;
    if(first>0&&i<active.length&&(i-first)*seconds>=.15)pauses.push({mass:cumulative[first],duration:(i-first)*seconds});
  }
  const weights=chars.map(ch=>/\s/u.test(ch)?.2:/[\p{P}\p{S}]/u.test(ch)?.18:/[aeiouy]/i.test(ch)?1.25:.85);
  for(let start=0;start<chars.length;) {
    if(/\s/u.test(chars[start])){start++;continue;}
    let end=start;while(end<chars.length&&!/\s/u.test(chars[end]))end++;
    const word=chars.slice(start,end).join(''),syllables=(word.match(/[aeiouy]+/gi)||[]).length;
    const target=.8+.85*Math.max(1,syllables)+.20*(word.match(/[\p{L}\p{N}]/gu)||[]).length;
    const sum=weights.slice(start,end).reduce((a,b)=>a+b,0);
    for(let i=start;i<end;i++)weights[i]*=target/sum;
    start=end;
  }
  const textMass=[0];for(const weight of weights)textMass.push(textMass.at(-1)+weight);
  const textTotal=textMass.at(-1),anchors=[{text:0,audio:0}];
  for(let i=0;i<chars.length-1;i++) {
    if(!/[.,!?;:]/u.test(chars[i])||!/^\s$/u.test(chars[i+1]))continue;
    const position=textMass[i+1],expected=position/textTotal*total,last=anchors.at(-1);
    let best=null,bestDistance=Infinity;
    for(const pause of pauses) {
      const distance=Math.abs(pause.mass-expected);
      if(pause.mass>last.audio+.02&&pause.mass<total-.02&&distance<total*.12&&distance<bestDistance) {best=pause;bestDistance=distance;}
    }
    if(best)anchors.push({text:position,audio:best.mass});
  }
  anchors.push({text:textTotal,audio:total});
  function audioTime(mass) {
    let lo=0,hi=rms.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(cumulative[mid+1]<=mass)lo=mid+1;else hi=mid;}
    const i=Math.min(lo,rms.length-1),width=cumulative[i+1]-cumulative[i];
    return Math.min(buffer.duration,(i+(width?(mass-cumulative[i])/width:0))*seconds);
  }
  let anchor=0,previous=-1;
  return chars.map((char,index)=>{
    const position=textMass[index]+weights[index]*.3;
    while(anchor<anchors.length-2&&position>anchors[anchor+1].text)anchor++;
    const a=anchors[anchor],b=anchors[anchor+1];
    const spokenAt=audioTime(a.audio+(position-a.text)/(b.text-a.text)*(b.audio-a.audio));
    const arrival=Math.max(.08,spokenAt-.13,previous+.008);
    previous=arrival;
    return {char,index,spokenAt,arrival};
  });
}
