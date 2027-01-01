'use strict';
// Generate a private, geographically partitioned GeoNames public place index.
// Input: official IN.txt TSV on stdin, no live driver data.
const fs=require('node:fs'),path=require('node:path'),readline=require('node:readline');
const dest=path.join(__dirname,'..','.map-places'),tmp=dest+'.tmp';
(async()=>{
 fs.rmSync(tmp,{recursive:true,force:true});fs.mkdirSync(tmp,{recursive:true});
 const buckets=new Map();let count=0;
 for await(const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})){
  const p=line.split('\t'),lat=Number(p[4]),lon=Number(p[5]),name=p[1];
  if(p[6]!=='P'||['PPLQ','PPLH','PPLW'].includes(p[7])||!name||name.length>100||!Number.isFinite(lat)||!Number.isFinite(lon))continue;
  const cell=Math.floor(lat*4)+'_'+Math.floor(lon*4),rows=buckets.get(cell)||[];
  rows.push([Math.round(lat*10000)/10000,Math.round(lon*10000)/10000,name]);buckets.set(cell,rows);count++;
 }
 if(count<400000)throw Error('Incomplete India public place dataset');
 for(const [key,rows] of buckets)fs.writeFileSync(path.join(tmp,key+'.json'),JSON.stringify(rows));
 fs.rmSync(dest,{recursive:true,force:true});fs.renameSync(tmp,dest);console.log('Prepared public India towns and villages:',count);
})().catch(e=>{console.error(e.message);process.exitCode=1;});
