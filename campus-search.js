'use strict';
// School setup is an occasional, explicitly submitted place search, not
// autocomplete, bulk geocoding or attendance/employee location tracking.
// The shared Photon demo permits very occasional searches. Keep a small
// cache and a global rate limit; the operator can configure a private endpoint.
const fail=(message,status)=>Object.assign(Error(message),{status});
function createSearch({fetchImpl=globalThis.fetch,now=Date.now,url=process.env.RF_CAMPUS_SEARCH_ENDPOINT||'https://photon.komoot.io/api/'}={}){
 const cache=new Map(),active=new Map(),requests=[];
 const trim=v=>typeof v==='string'?v.trim().slice(0,140):'';
 return async function search(input){
  const query=typeof input==='string'?input.trim().replace(/\s+/g,' '):'';
  if(query.length<3||query.length>120||/[<>\x00-\x1f\x7f]/.test(query)||/https?:\/\//i.test(query))throw fail('Enter a school name or public address (3–120 characters).',400);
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
    const response=await fetchImpl(endpoint,{headers:{Accept:'application/json','User-Agent':'VidyaAxis-school-campus-setup/1.0 (https://result-forge.onrender.com/)'},signal:AbortSignal.timeout(12000),redirect:'error'});
    if(!response.ok)throw Error('Search provider unavailable');
    const json=await response.json();if(!Array.isArray(json.features))throw Error('Invalid map results');
    const results=[];
    for(const f of json.features.slice(0,5)){
     const p=f?.properties||{},c=f?.geometry?.coordinates;
     if(f?.geometry?.type!=='Point'||!Array.isArray(c)||!Number.isFinite(c[0])||Math.abs(c[0])>180||!Number.isFinite(c[1])||Math.abs(c[1])>90)continue;
     const title=trim(p.name)||trim(p.street)||trim(p.city)||trim(p.county);
     if(!title)continue;
     const address=[p.housenumber,p.street,p.district,p.city,p.county,p.state,p.postcode,p.country].map(trim).filter(v=>v&&v!==title);
     const precise=p.osm_key==='building'||p.osm_key==='amenity'&&p.osm_value==='school'||p.type==='house';
     if(results.some(r=>r.latitude===c[1]&&r.longitude===c[0]))continue;
     results.push({title,address:[...new Set(address)].join(', ').slice(0,300),latitude:c[1],longitude:c[0],precise});
    }
    if(cache.size>=128)cache.delete(cache.keys().next().value);
    cache.set(key,{until:now()+86400000,results});return results;
   }catch(e){throw fail('Map search is temporarily unavailable. Try again later or use Google Maps / select the pin manually.',503);}
  })();
  active.set(key,job);try{return await job;}finally{active.delete(key);}
 };
}
module.exports={createSearch,searchCampus:createSearch()};
