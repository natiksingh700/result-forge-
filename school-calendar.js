'use strict';
const {AsyncLocalStorage}=require('node:async_hooks');
const context=new AsyncLocalStorage();
const active=()=>context.getStore()!==undefined;
const month=()=>context.getStore()||4;
const pad=n=>String(n).padStart(2,'0');
function startYear(date,m=month()){return Number(date.slice(0,4))-(Number(date.slice(5,7))<m?1:0);}
function months(year,m=month()){return Array.from({length:12},(_,i)=>(Number(year)+Math.floor((i+m-1)/12))+'-'+pad((i+m-1)%12+1));}
const startDate=y=>months(y)[0]+'-01';
const endDate=y=>new Date(Date.parse(startDate(Number(y)+1)+'T00:00:00Z')-86400000).toISOString().slice(0,10);
const read=async(db,email)=>Number((await db.query('SELECT academic_start_month FROM user_settings WHERE email=$1',[email])).rows[0]?.academic_start_month||4);
const run=(m,fn)=>context.run(Number(m)||4,fn);
const schema='ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS academic_start_month INTEGER NOT NULL DEFAULT 4 CHECK (academic_start_month BETWEEN 1 AND 12)';
module.exports={active,month,startYear,months,startDate,endDate,read,run,schema};
