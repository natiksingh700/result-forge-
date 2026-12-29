'use strict';
const {AsyncLocalStorage}=require('node:async_hooks');
const context=new AsyncLocalStorage();
const active=()=>context.getStore()!==undefined;
const month=()=>context.getStore()?.month||4;
const feeModes=()=>context.getStore()?.feeModes||{};
function feeMode(year,modes=feeModes(),kind='school'){const pattern=kind==='transport'?/^transport:\d{4}$/:/^\d{4}$/;const key=Object.keys(modes||{}).filter(y=>pattern.test(y)&&Number(y.slice(-4))<=Number(String(year).slice(0,4))).sort().at(-1);return key&&modes[key]==='annual'?'annual':'monthly';}
const annual=(year,kind='school')=>feeMode(year,feeModes(),kind)==='annual';
const pad=n=>String(n).padStart(2,'0');
function startYear(date,m=month()){return Number(date.slice(0,4))-(Number(date.slice(5,7))<m?1:0);}
function months(year,m=month()){return Array.from({length:12},(_,i)=>(Number(year)+Math.floor((i+m-1)/12))+'-'+pad((i+m-1)%12+1));}
const startDate=y=>months(y)[0]+'-01';
const endDate=y=>new Date(Date.parse(startDate(Number(y)+1)+'T00:00:00Z')-86400000).toISOString().slice(0,10);
const read=async(db,email)=>Number((await db.query('SELECT academic_start_month FROM user_settings WHERE email=$1',[email])).rows[0]?.academic_start_month||4);
const run=(m,fn,modes={})=>context.run({month:Number(m)||4,feeModes:modes||{}},fn);
async function readModes(db,email){return (await db.query('SELECT regular_fee_modes FROM user_settings WHERE email=$1',[email])).rows[0]?.regular_fee_modes||{};}
async function runFor(db,email,fn){const r=(await db.query('SELECT academic_start_month,regular_fee_modes FROM user_settings WHERE email=$1',[email])).rows[0]||{};return run(r.academic_start_month,fn,r.regular_fee_modes);}
const schema=`ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS academic_start_month INTEGER NOT NULL DEFAULT 4 CHECK (academic_start_month BETWEEN 1 AND 12); ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS regular_fee_modes jsonb NOT NULL DEFAULT '{}'::jsonb`;
module.exports={active,month,startYear,months,startDate,endDate,read,run,runFor,readModes,feeModes,feeMode,annual,schema};
