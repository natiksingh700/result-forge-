'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{movement,forward,grid,placeFrom,createLookup,describe}=require('../driver-motion');
const now=Date.now(),sample=(lat,lon,accuracy,t)=>({latitude:lat,longitude:lon,accuracy,captured_at:new Date(t).toISOString()});
test('moving/stopped/uncertain uses real GPS change and accuracy',()=>{
 const a=sample(27,77,4,now-10000);
 let m=movement(a,sample(27.0009,77,4,now));assert.equal(m.motion,'moving');assert(m.speed_kmh>30&&m.speed_kmh<40);assert(m.bearing<1||m.bearing>359);
 m=movement(a,sample(27.00002,77,4,now));assert.equal(m.motion,'stopped');
 assert.equal(movement(sample(27,77,180,now-10000),sample(27.001,77,150,now)).motion,'unknown');
 assert.equal(movement(a,sample(27.0009,77,4,now-9500)).motion,'unknown');
 assert.equal(movement(null,sample(27,77,4,now)).motion,'unknown');
});
test('rounded public geography only, no private house address or exact driver point',async()=>{
 const urls=[],fetchImpl=async u=>{urls.push(new URL(u));return {ok:true,json:async()=>({features:[{properties:{name:'Private Home',housenumber:'5',street:'Test Road',district:'Test Area',city:'Test City',state:'Uttar Pradesh'}}]})}};
 const lookup=createLookup({fetchImpl,now:()=>10000,wait:async()=>{}});
 const point={latitude:27.345678,longitude:77.765432};
 const r=await lookup.lookup(point);assert.equal(r.label,'Test Road, Test Area, Test City, Uttar Pradesh');assert(!r.label.includes('Private Home'));
 assert.equal(urls[0].searchParams.get('lat'),grid(point.latitude,point.longitude).lat);
 assert.notEqual(urls[0].searchParams.get('lat'),String(point.latitude));
 assert.equal(await lookup.lookup({...point}),r);assert.equal(urls.length,1);
 assert.equal(placeFrom({features:[{properties:{name:'Private home',housenumber:'10'}}]}),null);
});
test('named direction is based on inferred movement, never cardinal or asserted destination',async()=>{
 const r={latitude:27,longitude:77,motion:'moving',bearing:0,captured_at:new Date(now)};
 const calls=[],lookup={keyFor:p=>JSON.stringify(grid(p.latitude,p.longitude)),lookup:async p=>{calls.push(p);return calls.length===1?{road:'First Road',area:'Market',city:'Test City',label:'First Road, Market, Test City'}:{road:'Other Road',area:'Station Area',city:'Test City',label:'Other Road, Station Area'};}};
 const a=await describe(r,lookup);assert.equal(a.place,'First Road, Market, Test City');assert.deepEqual(a.direction,{label:'Station Area, Test City',type:'toward'});assert(calls[1].latitude>r.latitude);assert(forward(27,77,90).longitude>77);
 const stopped=await describe({...r,motion:'stopped',bearing:null},lookup);assert.equal(stopped.direction,null);
});
test('named village takes precedence over county in reverse results',()=>{
 assert.equal(placeFrom({features:[{properties:{osm_key:'place',osm_value:'village',name:'Mahuan',county:'Mathura',state:'Uttar Pradesh'}}]}).label,'Mahuan, Mathura, Uttar Pradesh');
});
test('geocoder outage falls back to real public village names and nearby labels',async()=>{
 const lookup={lookup:async()=>null,keyFor:p=>JSON.stringify(grid(p.latitude,p.longitude))};
 const a=await describe({latitude:27.34,longitude:77.736,motion:'stopped',captured_at:new Date(now)},lookup);
 assert.match(a.place,/Mahwān|Mahuan/i);assert.equal(a.placeSource,'geonames');assert(a.nearby.some(x=>/Fatiha/i.test(x.name)));assert(a.nearby.every(x=>x.distanceKm>=0));
 assert.equal(a.direction,null);
});
