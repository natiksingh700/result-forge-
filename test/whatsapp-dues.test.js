'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {load,tuition}=require('../whatsapp-dues');
const {summaryAmounts,phoneFor}=require('../fee-reminders-api');
const {manualSender,config}=require('../whatsapp-inbox-api');
const calendar=require('../school-calendar');
const school={id:'a',name:'Example',class_name:'9TH',start_year:2026,admission_year:2026,resultData:'{"feeAmount":12000,"mobileNumber":"9000000000"}'};
const ledger={history:[],payments:[],discounts:[],ledgers:[],rules:[]};
const today='2026-06-15';
function balance(data={},p=school){
 return summaryAmounts(tuition(p,{feeAmount:12000},{},2026,today,{...ledger,...data}),[],[],today);
}
test('manual account is school scoped and never uses virtual API credentials',()=>{
 const env={WA_SCHOOL_ID:'3',WA_MANUAL_SENDER:'919000000001',WA_PHONE_ID:'123',WA_ACCOUNT_ID:'456',WA_VERIFY_TOKEN:'X'.repeat(32),WA_ACCESS_TOKEN:'test',WA_APP_SECRET:'test2'};
 assert.equal(manualSender(3,env),env.WA_MANUAL_SENDER);
 assert.equal(manualSender(5,env),null);
 assert.equal(config(env),null);
});
test('monthly reminders only count elapsed installments, subtract receipts and waivers',()=>{
 const academic_year='2026-2027',pay={academic_year,date:'2026-04-06',amount:1500};
 assert.equal(balance()['Regular fee'],300000);
 assert.equal(balance({payments:[pay],discounts:[{academic_year,month:'05',amount:200}]})['Regular fee'],130000);
 assert.deepEqual(balance({payments:[{...pay,amount:3000}]}),{});
 assert.equal(balance({},{...school,admission_date:'2026-06-01'})['Regular fee'],100000);
 assert.deepEqual(balance({ledgers:[{academic_year,opening_balance_source:'manual',opening_balance:0}]}),{});
});
test('annual school fee uses remaining balance including manual opening',()=>{
 calendar.run(4,()=>{
  const academic_year='2026-2027';
  assert.equal(balance({ledgers:[{academic_year,opening_balance:4000,opening_balance_source:'manual'}],payments:[{academic_year,date:'2026-06-01',amount:1000}]})['Regular fee'],300000);
 },{'2026':'annual'});
});
test('batch result includes unpaid students, excludes locked fees and fully paid students',async()=>{
 const rows=[school,{...school,id:'b',resultData:'{"feeAmount":12000}'},{...school,id:'c',resultData:'{"feeAmount":12000,"mobileNumber":"bad"}'}];
 const db={query:async(sql,params)=>{
  assert.equal(params[0],'school@example.invalid');
  if(sql.includes('co.uniform_amount'))return {rows};
  if(sql.includes('FROM fee_ledger_payments'))return {rows:[{student_id:'b',academic_year:'2026-2027',date:'2026-04-01',amount:12000}]};
  return {rows:[]};
 }};
 const opts={locks:new Set(),config:{},summaryAmounts,phoneFor,dueExtras:()=>[]};
 const get=()=>load(db,'school@example.invalid',null,today,opts);
 const data=await get();assert.deepEqual(data.map(x=>x.id),['a','c']);assert.equal(data[0].phone,'919000000000');assert.equal(data[1].phone,null);
 opts.locks.add('regular_fee');assert.deepEqual(await get(),[]);
});
test('manual drafts split unpaid months across January and reconcile every category in paise',()=>{
 const date='2027-01-02',periods={},academic_year='2026-2027';
 const years=tuition(school,{feeAmount:12000},{},2026,date,{...ledger,
   payments:[{academic_year,date:'2026-04-01',amount:7500}],
   discounts:[{academic_year,month:'12',amount:125}]});
 const transport=[{months:['2026-12','2027-01','2027-02'].map(month=>({month,configured:true,due:250}))}];
 const amounts=summaryAmounts(years,transport,[],date,new Set(),periods);
 assert.deepEqual(periods,{
  '2026-11':{'Regular fee':50000},
  '2026-12':{'Regular fee':87500,'Transport fee':25000},
  '2027-01':{'Regular fee':100000,'Transport fee':25000}
 });
 assert.deepEqual(amounts,{'Regular fee':237500,'Transport fee':50000});
});
test('annual, late and non-monthly dues stay separate, locked items are excluded',()=>{
 const periods={};
 summaryAmounts([{start_year:2025,annual:{due:80},due:5},{months:[{month:'2026-11',regular_due:0,late_due:10}]}],
  [{academic_year:'2025-2026',annual_balance:{due:20}}],
  [{name:'Material fee',amount:5,due:'2026-10-01'},{name:'Uniform fee',amount:2,due:'2026-10-01',lock:'uniform'}],
  '2027-01-02',new Set(['uniform']),periods);
 assert.deepEqual(periods,{'annual-2025':{'Regular fee':8000,'Late fee':500,'Transport fee':2000},'2026-11':{'Late fee':1000},other:{'Material fee':500}});
});
