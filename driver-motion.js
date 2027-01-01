'use strict';
// GPS-derived estimates, not a vehicle sensor or routing/destination promise.
const R=6371000,rad=x=>x*Math.PI/180,deg=x=>x*180/Math.PI;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
function movement(old,next){
 const unknown={motion:'unknown',speed_kmh:null,bearing:null};
 if(!old||!next)return unknown;
 const a=Number(old.accuracy),b=Number(next.accuracy),seconds=(new Date(next.captured_at).getTime()-new Date(old.captured_at).getTime())/1000;
 if(!Number.isFinite(seconds)||seconds<5||seconds>90||![a,b].every(x=>Number.isFinite(x)&&x>=0&&x<=65))return unknown;
 const p=rad(Number(old.latitude)),q=rad(Number(next.latitude)),d=rad(Number(next.longitude)-Number(old.longitude));
 const hav=Math.sin((q-p)/2)**2+Math.cos(p)*Math.cos(q)*Math.sin(d/2)**2,dist=2*R*Math.asin(Math.sqrt(clamp(hav,0,1)));
 const rawSpeed=dist/seconds,uncertainty=a+b;
 if(dist>Math.max(12,uncertainty)&&rawSpeed>=1.2&&rawSpeed<70){
  const bearing=(deg(Math.atan2(Math.sin(d)*Math.cos(q),Math.cos(p)*Math.sin(q)-Math.sin(p)*Math.cos(q)*Math.cos(d)))+360)%360;
  return {motion:'moving',speed_kmh:Math.round(rawSpeed*3.6),bearing};
 }
 if(seconds>=7&&a<=30&&b<=30&&dist<=Math.max(8,uncertainty)&&rawSpeed<1)return {motion:'stopped',speed_kmh:0,bearing:null};
 return unknown;
}
function forward(latitude,longitude,bearing,metres=400){
 const p=rad(latitude),l=rad(longitude),b=rad(bearing),d=metres/R;
 const q=Math.asin(Math.sin(p)*Math.cos(d)+Math.cos(p)*Math.sin(d)*Math.cos(b));
 const w=l+Math.atan2(Math.sin(b)*Math.sin(d)*Math.cos(p),Math.cos(d)-Math.sin(p)*Math.sin(q));
 return {latitude:deg(q),longitude:((deg(w)+540)%360)-180};
}
// Only public map cell centres, not exact driver coordinates, are sent to the
// name lookup provider. The cell is ~200 metres in India and not a building ID.
function grid(latitude,longitude){const round=n=>(Math.round(n/0.002)*0.002).toFixed(3);return {lat:round(latitude),lon:round(longitude)};}
const trim=x=>typeof x==='string'?x.trim().slice(0,120):'';
function placeFrom(json){
 const f=Array.isArray(json?.features)?json.features.filter(x=>x?.properties):[];
 if(!f.length)return null;
 const properties=f.map(x=>x.properties),p=properties[0];
 const namedPlace=properties.find(x=>x.osm_key==='place'&&['village','hamlet','suburb','neighbourhood','town','city','locality'].includes(x.osm_value));
 const locality=trim((p.osm_key==='place'&&p.name)||p.locality||p.district||p.suburb||p.village||p.town||p.city||namedPlace?.name||p.county);
 const city=trim(p.city||p.town||p.village||p.county),state=trim(p.state);
 // No house numbers or private household/address names. Named street or
 // public locality / highway is enough for the written map estimate.
 const road=trim(p.street)||trim(properties.find(x=>x.osm_key==='highway'&&x.name)?.name)||trim(properties.find(x=>x.street)?.street);
 const area=locality||city||trim(properties.find(x=>x.osm_key==='place')?.name);
 const pieces=[...new Set([road,area,city,state].filter(Boolean))];
 return pieces.length?{road,area,city,label:pieces.join(', ')}:null;
}
function createLookup({fetchImpl=globalThis.fetch,now=Date.now,wait=ms=>new Promise(r=>setTimeout(r,ms)),endpoint=process.env.RF_DRIVER_REVERSE_URL||'https://photon.komoot.io/reverse',limit=45}={}){
 const cache=new Map(),jobs=new Map(),timestamps=[];let chain=Promise.resolve(),last=0;
 const keyFor=p=>{const q=grid(p.latitude,p.longitude);return q.lat+','+q.lon;};
 async function lookup(point){
  const q=grid(point.latitude,point.longitude),key=keyFor(point),t=now(),saved=cache.get(key);
  if(saved&&saved.until>t)return saved.value;
  if(jobs.has(key))return jobs.get(key);
  // A public demo geocoder is shared infrastructure. Bound queues and
  // requests per hour, reuse public map cells, never query in background.
  if(jobs.size>=3)return null;
  const task=chain.catch(()=>{}).then(async()=>{
   const start=now();while(timestamps.length&&timestamps[0]<start-3600000)timestamps.shift();
   if(timestamps.length>=limit)return null;
   if(last&&now()-last<1500)await wait(1500-(now()-last));
   last=now();timestamps.push(last);
   let result=null;
   try{
    const url=new URL(endpoint);
    if(url.protocol!=='https:'&&!(process.env.RF_DISPOSABLE==='yes'&&url.hostname==='127.0.0.1'))return null;
    url.searchParams.set('lat',q.lat);url.searchParams.set('lon',q.lon);url.searchParams.set('limit','3');url.searchParams.set('lang','en');
    const response=await fetchImpl(url,{headers:{Accept:'application/json','User-Agent':'VidyaAxis school map (coarse area lookup)'},redirect:'error',signal:AbortSignal.timeout(6500)});
    if(response.ok)result=placeFrom(await response.json());
   }catch{} // Never log sensitive coordinates or fail the live GPS view.
   cache.set(key,{until:now()+(result?600000:20000),value:result});
   while(cache.size>160)cache.delete(cache.keys().next().value);
   return result;
  });
  jobs.set(key,task);chain=task;
  try{return await task;}finally{jobs.delete(key);}
 }
 return {lookup,keyFor};
}
async function describe(row,lookup,{nearby=require('./india-map-places').nearby}={}){
 const q=grid(Number(row.latitude),Number(row.longitude)),names=nearby(Number(q.lat),Number(q.lon));
 const fallback=near=>near[0]?{road:'',area:near[0].name,city:'',label:near[0].name,source:'geonames'}:null;
 const current=(await lookup.lookup({latitude:Number(row.latitude),longitude:Number(row.longitude)}))||fallback(names);
 let toward=null;
 if(current&&row.motion==='moving'&&row.bearing!=null&&Number.isFinite(Number(row.bearing))){
  const ahead=forward(Number(row.latitude),Number(row.longitude),Number(row.bearing));
  if(lookup.keyFor(ahead)!==lookup.keyFor(row)){
   const aq=grid(ahead.latitude,ahead.longitude);
   const result=(await lookup.lookup(ahead))||fallback(nearby(Number(aq.lat),Number(aq.lon)));
   if(result){
    if(result.area&&result.area!==current.area)toward={label:result.area+(result.city&&result.city!==result.area?', '+result.city:''),type:'toward'};
    else if(result.road&&result.road!==current.road)toward={label:result.road,type:'toward'};
   }
  }
  if(!toward&&current.road)toward={label:current.road,type:'along'};
 }
 return {place:current?.label||null,road:current?.road||null,area:current?.area||null,placeSource:current?.source||'photon',nearby:names.slice(0,8),direction:toward,capturedAt:row.captured_at};
}
module.exports={movement,forward,grid,placeFrom,createLookup,describe};
