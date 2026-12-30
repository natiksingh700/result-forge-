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
