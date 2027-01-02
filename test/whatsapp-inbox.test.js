'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const wa=require('../whatsapp-inbox-api');
const c={phone:'123',account:'456',school:'3',token:'dummy',version:'v25.0'};
const peer='919999999999',stamp=Date.now();
test('no credentials means no webhook or inbox access',()=>{
 assert.equal(wa.config({}),null);
 assert.equal(wa.config({WA_SCHOOL_ID:'3',WA_PHONE_ID:'123',WA_ACCOUNT_ID:'456',WA_VERIFY_TOKEN:'short',WA_APP_SECRET:'test',WA_ACCESS_TOKEN:'fake'}),null);
});
test('signature covers original bytes',()=>{
 const raw=Buffer.from('{"object": "whatsapp_business_account"}');
 const sig='sha256='+crypto.createHmac('sha256','key').update(raw).digest('hex');
 assert.ok(wa.authentic(raw,sig,'key'));
 assert.ok(!wa.authentic(Buffer.from('{}'),sig,'key'));
 assert.ok(!wa.authentic(raw,'','key'));
});
test('only messages and statuses for the configured account and number enter the inbox',()=>{
 const data={object:'whatsapp_business_account',entry:[{id:c.account,changes:[{field:'messages',value:{
  metadata:{phone_number_id:c.phone},contacts:[{wa_id:peer,profile:{name:'Test'}}],
  messages:[{from:peer,id:'a',type:'text',timestamp:Math.floor(stamp/1000),text:{body:'Hello'}}],
  statuses:[{status:'read',recipient_id:peer,id:'other'}]
 }}]}]};
 const items=wa.events(data,c);
 assert.equal(items.length,2);assert.equal(items[0].body,'Hello');assert.equal(items[0].profile,'Test');assert.equal(items[1].stage,5);
 assert.deepEqual(wa.events(data,{...c,phone:'wrong'}),[]);
 assert.deepEqual(wa.events(data,{...c,account:'wrong'}),[]);
});
test('reply window closes exactly 24 hours after a parent message',()=>{
 assert.ok(wa.canReply(new Date(stamp-86399999),stamp));
 for(const t of [null,new Date(stamp-86400000),new Date(stamp+1)])assert.equal(wa.canReply(t,stamp),false);
});
test('reject disguised uploads',()=>{
 assert.ok(wa.validFile(Buffer.from('%PDF-test'),'application/pdf'));
 assert.ok(!wa.validFile(Buffer.from('<svg>'),'image/png'));
 assert.ok(!wa.validFile(Buffer.from('%PDF-test'),'text/html'));
});
test('no call to Meta for unreserved requests or closed window',async t=>{
 t.mock.method(global,'fetch',async()=>assert.fail('unexpected send'));
 await assert.rejects(wa.reply({query:async()=>({rowCount:0})},c,peer,{requestId:crypto.randomUUID(),text:'hello'}),{publicStatus:409});
 assert.equal(global.fetch.mock.calls.length,0);
});
test('reply goes to the selected peer and stores provider ID without returning secrets',async t=>{
 const sql=[];
 t.mock.method(global,'fetch',async(url,opts)=>{
  assert.equal(url,'https://graph.facebook.com/v25.0/123/messages');assert.equal(JSON.parse(opts.body).to,peer);
  return Response.json({messages:[{id:'provider-id'}]});
 });
 const pool={query:async(q,args)=>{sql.push([q,args]);return {rowCount:1,rows:[{id:1}]};}};
 assert.deepEqual(await wa.reply(pool,c,peer,{requestId:crypto.randomUUID(),text:'hello'}),{ok:true});
 assert.deepEqual(sql[0][1].slice(0,3),[c.school,c.phone,peer]);assert.equal(sql[1][1][1],'provider-id');
});
test('wrong school cannot read an attachment',async t=>{
 const routes={},app={get:(p,auth,h)=>routes[p]=h,post:()=>{}};
 const settings={WA_PHONE_ID:'123',WA_ACCOUNT_ID:'456',WA_SCHOOL_ID:'3',WA_APP_SECRET:'dummy',WA_VERIFY_TOKEN:'123456789012345678901234',WA_ACCESS_TOKEN:'fake'};
 const saved={...process.env};Object.assign(process.env,settings);
 t.after(()=>{for(const k of Object.keys(settings))if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];});
 const pool={query:async(sql,args)=>{assert.deepEqual(args,['3','other@example.com']);return {rowCount:0};}};
 wa.install(app,{pool});
 let status;await routes['/api/whatsapp/chat/:peer/file/:id']({user:{email:'other@example.com'},params:{peer,id:'9'}},{set(){},sendStatus(n){status=n;}});
 assert.equal(status,403);
});
