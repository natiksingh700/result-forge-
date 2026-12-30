'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{createSearch}=require('../campus-search');
const point=(name,longitude,latitude,props={})=>({geometry:{type:'Point',coordinates:[longitude,latitude]},properties:{name,...props}});
test('campus lookup sanitizes and limits results, caches repeated requests, and never forwards unrelated data',async()=>{
 let clock=10000,calls=[];
 const search=createSearch({now:()=>clock,fetchImpl:async url=>{calls.push(String(url));return {ok:true,json:async()=>({features:[
  point('QA school',77.72,27.34,{osm_key:'amenity',osm_value:'school',city:'Mathura',country:'India'}),
  point('QA locality',77.73,27.35,{type:'city',state:'Uttar Pradesh'}),
  point('bad',999,27),point('duplicate',77.72,27.34)
 ]})};}});
 const a=await search('  QA   school  ');assert.equal(a.length,2);assert.deepEqual(a[0],{title:'QA school',address:'Mathura, India',latitude:27.34,longitude:77.72,precise:true});assert.equal(a[1].precise,false);assert.equal(new URL(calls[0]).searchParams.get('q'),'QA school');
 assert.deepEqual(await search('qa school'),a);assert.equal(calls.length,1);
 await assert.rejects(search('https://example.com'),{status:400});await assert.rejects(search('other place'),{status:429});
 for(let i=0;i<3;i++){clock+=2000;await search('other place '+i);}clock+=2000;await assert.rejects(search('fifth place'),{status:429});
 clock+=60001;await search('fifth place');assert.equal(calls.length,5);
});
test('campus geocoder errors fail closed and identical concurrent requests share one call',async()=>{
 let done,calls=0;
 const search=createSearch({fetchImpl:async()=>{calls++;return new Promise(resolve=>{done=resolve;});}});
 const a=search('QA campus'),b=search('qa CAMPUS');await assert.rejects(search('different campus'),{status:429});done({ok:false});await assert.rejects(a,{status:503});await assert.rejects(b,{status:503});assert.equal(calls,1);
});
test('saved school match is specific, validates stored campus and never matches a generic locality',()=>{
 const {savedCampusMatch}=require('../campus-search');
 const school={display_name:'S. Tagore Academy Public School',school_name:'Tagore Academy',school_address:'Mahuvan Farah Mathura',school_location:{latitude:27.34,longitude:77.72,radius:100}};
 assert.equal(savedCampusMatch('S TAGORE ACADEMY PUBLIC SCHOOL Mahuvan',school).source,'saved-school');
 assert.equal(savedCampusMatch('Tagore Academy',school).longitude,77.72);
 assert.equal(savedCampusMatch('Farah Mathura',school),null);
 assert.equal(savedCampusMatch('Other Public School',school),null);
 assert.equal(savedCampusMatch('Tagore Academy',{...school,school_location:{latitude:27.34,longitude:27.34,radius:100}}),null);
 assert.equal(savedCampusMatch('Tagore Academy',{...school,school_location:null}),null);
});
test('transient upstream status retries once within global request quota, but explicit refusal never retries',async()=>{
 let clock=10000,calls=0;
 const search=createSearch({now:()=>clock,sleep:async ms=>{clock+=ms},warn:()=>{},fetchImpl:async()=> ++calls===1?{ok:false,status:503}:{ok:true,json:async()=>({features:[point('Farah',77.72,27.34)]})}});
 assert.equal((await search('Farah Mathura'))[0].title,'Farah');assert.equal(calls,2);
 clock+=2000;await search('second place');clock+=2000;await search('third place');clock+=2000;await assert.rejects(search('fourth place'),{status:429});
 let denial=0;const refused=createSearch({warn:()=>{},fetchImpl:async()=>{denial++;return {ok:false,status:429}}});
 await assert.rejects(refused('locality'),{status:503});assert.equal(denial,1);
});
test('temporary provider failure uses recent cached results but never invents new results',async()=>{
 let clock=10000,broken=false;
 const search=createSearch({now:()=>clock,sleep:async ms=>{clock+=ms},warn:()=>{},fetchImpl:async()=>broken?{ok:false,status:503}:{ok:true,json:async()=>({features:[point('Farah',77.72,27.34)]})}});
 const first=await search('Farah Mathura');
 clock+=86400001;broken=true;assert.deepEqual(await search('Farah Mathura'),first);
 clock+=2000;await assert.rejects(search('Unknown place'),{status:503});
});
