'use strict';
// School setup is an occasional, explicitly submitted place search, not
// autocomplete, bulk geocoding or attendance/employee location tracking.
// The shared Photon demo permits very occasional searches. Keep a small
// cache and a global rate limit; the operator can configure a private endpoint.
const fail=(message,status)=>Object.assign(Error(message),{status});
const cleanQuery=input=>{
 const query=typeof input==='string'?input.trim().replace(/\s+/g,' '):'';
 if(query.length<3||query.length>120||/[<>\x00-\x1f\x7f]/.test(query)||/https?:\/\//i.test(query))throw fail('Enter a school name or public address (3–120 characters).',400);
 return query;
};
// A school admin can always find their own previously saved pin by school
// name, even if the external geocoder is down. No other school's data is read.
function savedCampusMatch(input,school){
 const q=cleanQuery(input);
 const normalize=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const words=v=>normalize(v).split(' ').filter(x=>x.length>1);
 const search=words(q),address=normalize(school?.school_address);
 const names=[school?.display_name,school?.school_name].filter(Boolean);
 const matched=names.find(name=>{
  const terms=words(name),distinct=terms.filter(t=>!['school','public','academy','college','vidya','international'].includes(t));
  return distinct.some(t=>search.includes(t))&&search.length>=2&&
   (terms.every(t=>search.includes(t))||search.every(t=>terms.includes(t)||address.split(' ').includes(t)));
 });
 if(!matched)return null;
 let point;try{point=require('./staff-attendance-location').validateSetup(school.school_location);}catch{return null;}
 return {title:matched,address:'Previously saved school location — verify the pin on the map',latitude:point.latitude,longitude:point.longitude,precise:true,source:'saved-school'};
}
function createSearch({fetchImpl=globalThis.fetch,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms)),warn=code=>console.warn('Campus map provider unavailable:',code),url=process.env.RF_CAMPUS_SEARCH_ENDPOINT||'https://photon.komoot.io/api/'}={}){
 const cache=new Map(),active=new Map(),requests=[];
 const trim=v=>typeof v==='string'?v.trim().slice(0,140):'';
 return async function search(input){
  const query=cleanQuery(input);
  const key=query.toLocaleLowerCase('en'),time=now(),cached=cache.get(key);
  if(cached&&cached.until>time)return cached.results;
  if(active.has(key))return active.get(key);
  while(requests.length&&requests[0]<=time-60000)requests.shift();
  if(requests.length>=4||active.size>=1||requests.length&&time-requests.at(-1)<1500)throw fail('Map search is busy. Please wait a few seconds or use the map and Google Maps options.',429);
  requests.push(time);
  const job=(async()=>{
   try{
    const endpoint=new URL(url);if(endpoint.protocol!=='https:')throw Error('Invalid search endpoint');
    endpoint.searchParams.set('q',query);endpoint.searchParams.set('limit','5');
    const fetchOnce=async()=>{
     const response=await fetchImpl(endpoint,{headers:{Accept:'application/json','User-Agent':'VidyaAxis-school-campus-setup/1.0 (https://result-forge.onrender.com/)'},signal:AbortSignal.timeout(15000),redirect:'error'});
     if(!response.ok)throw Object.assign(Error('Search provider unavailable'),{providerStatus:response.status});
     return response;
    };
    let response;
    try{response=await fetchOnce();}catch(e){
     // Retry only transient upstream/network failures within the same shared
     // quota; never retry a provider's explicit refusal or rate limit.
     const retryable=[502,503,504].includes(e.providerStatus)||['TimeoutError','AbortError','TypeError'].includes(e.name);
     if(!retryable||requests.length>=4)throw e;
     await sleep(1600);
     const t=now();while(requests.length&&requests[0]<=t-60000)requests.shift();
     if(requests.length>=4||t-requests.at(-1)<1500)throw e;
     requests.push(t);response=await fetchOnce();
    }
    const json=await response.json();if(!Array.isArray(json.features))throw Error('Invalid map results');
    const results=[];
    for(const f of json.features.slice(0,5)){
     const p=f?.properties||{},c=f?.geometry?.coordinates;
     if(f?.geometry?.type!=='Point'||!Array.isArray(c)||!Number.isFinite(c[0])||Math.abs(c[0])>180||!Number.isFinite(c[1])||Math.abs(c[1])>90)continue;
     const title=trim(p.name)||trim(p.street)||trim(p.city)||trim(p.county);
     if(!title)continue;
     const address=[p.housenumber,p.street,p.district,p.city,p.county,p.state,p.postcode,p.country].map(trim).filter(v=>v&&v!==title);
     const precise=p.osm_key==='building'||p.osm_key==='amenity'&&p.osm_value==='school'||p.type==='house'&&p.osm_key!=='railway'&&p.osm_key!=='highway';
     if(results.some(r=>r.latitude===c[1]&&r.longitude===c[0]))continue;
     results.push({title,address:[...new Set(address)].join(', ').slice(0,300),latitude:c[1],longitude:c[0],precise});
    }
    if(cache.size>=128)cache.delete(cache.keys().next().value);
    cache.set(key,{until:now()+86400000,results});return results;
   }catch(e){
    // No query, coordinates, upstream URL or personal data in logs.
    const code=e.providerStatus?'HTTP '+e.providerStatus:String(e.cause?.code||e.name||'Error');
    warn(code.replace(/[^A-Za-z0-9_ -]/g,'').slice(0,60));
    if(cached&&cached.results.length&&cached.until+6*86400000>now())return cached.results;
    throw fail('Map provider is temporarily unavailable. Use Search in Google Maps, then paste the school coordinates into this search box, or retry.',503);
   }
  })();
  active.set(key,job);try{return await job;}finally{active.delete(key);}
 };
}
module.exports={cleanQuery,savedCampusMatch,createSearch,searchCampus:createSearch()};
