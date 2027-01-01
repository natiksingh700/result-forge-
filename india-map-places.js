'use strict';
// Public geographic names: GeoNames (https://www.geonames.org/), CC BY 4.0.
// Full India place index is prepared at build; compact included data covers
// towns, neighbourhoods, and Mathura district if the build download fails.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const folder=path.join(__dirname,'.map-places'),cache=new Map();let fallback;
const km=(lat,lon,a,b)=>Math.hypot((a-lat)*111.195,(b-lon)*111.195*Math.cos(lat*Math.PI/180));
function cell(x,y){
 const id=x+'_'+y;
 if(cache.has(id))return cache.get(id);
 let rows=[];try{rows=JSON.parse(fs.readFileSync(path.join(folder,id+'.json'),'utf8'));}catch{}
 cache.set(id,rows);while(cache.size>48)cache.delete(cache.keys().next().value);
 return rows;
}
function nearby(lat,lon){
 if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat<6||lat>38||lon<67||lon>98)return [];
 const x=Math.floor(lat*4),y=Math.floor(lon*4);let rows=[];
 for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)rows.push(...cell(x+i,y+j));
 if(!rows.length){try{fallback??=JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname,'india-map-places.json.gz'))));rows=fallback;}catch{return [];}}
 const result=rows.map(([latitude,longitude,name])=>({latitude,longitude,name,distanceKm:km(lat,lon,latitude,longitude)})).filter(x=>x.distanceKm<=12).sort((a,b)=>a.distanceKm-b.distanceKm);
 const seen=new Set();return result.filter(x=>{if(seen.has(x.name))return false;seen.add(x.name);return true;}).slice(0,12).map(x=>({...x,distanceKm:Math.round(x.distanceKm*10)/10}));
}
module.exports={nearby};
