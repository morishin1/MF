// Pure calculation: planned intervals are 15-minute units; actual work is never rounded down.
export const DAY=/^\d{4}-\d{2}-\d{2}$/;
export const MONTH=/^\d{4}-(0[1-9]|1[0-2])$/;
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isDay=d=>typeof d==='string'&&DAY.test(d)&&!isNaN(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
export const addDays=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
export const jstDay=(now=Date.now())=>new Date(now+9*3600000).toISOString().slice(0,10);
export const monday=d=>isDay(d)&&new Date(d+'T00:00:00Z').getUTCDay()===1;
export const quarter=n=>Number.isInteger(n)&&n>=0&&n<=1440&&n%15===0;
export function validShift(s){
 return s.start_min===null&&s.end_min===null&&s.break_min===0 ||
 quarter(s.start_min)&&quarter(s.end_min)&&quarter(s.break_min)&&s.start_min<s.end_min&&s.break_min<s.end_min-s.start_min;
}
const millis=x=>typeof x==='string'?Date.parse(x):NaN;
function overlap(a,b,c,d){return Math.max(0,Math.min(b,d)-Math.max(a,c));}
function merge(xs){let out=[];for(const x of xs.filter(x=>x[1]>x[0]).sort((a,b)=>a[0]-b[0])){let last=out.at(-1);if(last&&x[0]<=last[1])last[1]=Math.max(last[1],x[1]);else out.push([...x]);}return out;}
export function reconcile(day,shift,entries,requests,now=Date.now()){
 const base=Date.parse(day+'T00:00:00+09:00'), approved=requests.filter(r=>r.status==='approved');
 const windows=merge([...(shift?.status==='confirmed'&&shift.start_min!==null?[[shift.start_min,shift.end_min]]:[]),...approved.map(r=>[r.start_min,r.end_min])]);
 const planned=shift?.start_min!=null?shift.end_min-shift.start_min-shift.break_min:0;
 const allowed=Math.max(0,windows.reduce((n,[a,b])=>n+b-a,0)-(shift?.status==='confirmed'?shift.break_min:0));
 let actual=0,outside=0,missing=false,hasClock=false;
 for(const e of entries){
  if(e.status==='absent'&&!e.clock_in)continue;
  let a=millis(e.clock_in),b=millis(e.clock_out);if(!Number.isFinite(a)){missing=true;continue;}
  hasClock=true;if(!Number.isFinite(b)){if(e.work_date===jstDay(now))b=now;else{missing=true;continue;}}
  if(b<a){missing=true;continue;}
  const breaks=merge((Array.isArray(e.breaks)?e.breaks:[]).map(x=>[millis(x.start),millis(x.end)||b]).filter(x=>Number.isFinite(x[0])&&Number.isFinite(x[1])));
  let work=b-a-breaks.reduce((n,[c,d])=>n+overlap(a,b,c,d),0);
  let inside=0;for(const [s,t] of windows){let x=Math.max(a,base+s*60000),y=Math.min(b,base+t*60000);if(y>x)inside+=y-x-breaks.reduce((n,[c,d])=>n+overlap(x,y,c,d),0);}
  actual+=Math.max(0,work)/60000;outside+=Math.max(0,work-inside)/60000;
 }
 const alerts=[];
 if(!shift)alerts.push('シフト未登録');
 else if(shift.status!=='confirmed')alerts.push('シフト確認待ち');
 if(hasClock&&!windows.length)alerts.push('予定外勤務');
 else if(outside>0.001||actual>allowed+0.001)alerts.push('予定超過');
 if(missing||(!hasClock&&shift?.status==='confirmed'&&planned>0&&day<jstDay(now)))alerts.push('打刻確認');
 if(requests.some(r=>r.status==='pending'))alerts.push('時間外申請待ち');
 return {planned,allowed,actual,outside,alerts};
}
