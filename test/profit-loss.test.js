'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {range,summarize,ideas}=require('../profit-loss');
test('calendar, leap month and academic year boundaries',()=>{
 assert.equal(range('monthly','2024-02').buckets.length,29);
 assert.equal(range('monthly','2025-02').to,'2025-02-28');
 assert.equal(range('yearly','',2024,'calendar').from,'2024-01-01');
 const academic=range('yearly','',2026,'academic');
 assert.equal(academic.from,'2026-04-01');assert.equal(academic.to,'2027-03-31');assert.equal(academic.buckets.length,12);
 assert.equal(range('monthly','2026-13'),null);
 assert.equal(range('yearly','',2026.5,'academic'),null);
});
test('cash totals, case-insensitive sector splits, dates, mode views and profit/loss ideas',()=>{
 const rows=[
  {source:'fee',date:'2026-12-01',direction:'in',mode:'Cash',amount:'12000.25',count:2},
  {source:'manual',date:'2026-12-02',direction:'out',mode:'UPI',payKind:'salary',expenseCategory:'Expenses',purpose:'Salary',amount:'6000.10',count:1},
  {source:'manual',date:'2026-12-02',direction:'out',mode:'UPI',payKind:'',expenseCategory:'Transport',purpose:'Diesel',amount:'500.15',count:1},
  {source:'manual',date:'2026-12-05',direction:'out',mode:'Cash',payKind:'',expenseCategory:' transport ',purpose:'Bus',amount:'1000',count:2},
  {source:'manual',date:'2026-12-04',direction:'in',mode:'Bank Transfer',payKind:'refund',purpose:'Refund',amount:'200',count:1},
  {source:'manual',date:'2027-01-01',direction:'out',mode:'Cash',purpose:'Outside',amount:'9999',count:1}
 ];
 const p=range('monthly','2026-12'),s=summarize(rows,p.buckets);
 assert.equal(s.income,1220025);assert.equal(s.expenses,750025);assert.equal(s.net,470000);
 assert.equal(s.inCount,3);assert.equal(s.outCount,4);assert.equal(s.expenseSectors.length,2);
 assert.equal(s.expenseSectors.find(x=>x.label==='Transport').amount,150015);
 assert.equal(s.modes.reduce((n,x)=>n+x.expenses,0),s.expenses);
 assert.equal(s.modes.reduce((n,x)=>n+x.income,0),s.income);
 const part=summarize(rows,p.buckets,'2026-12-02');assert.equal(part.net,-650025);assert.equal(part.expenseSectors.length,2);assert(ideas(part)[0].text.includes('₹6,500.25'));
 assert(ideas(s).some(x=>x.title==='Try a spending target'));
 assert.equal(summarize([],p.buckets).margin,null);assert.equal(ideas(summarize([],p.buckets)).length,1);
});
