'use strict';
const crypto = require('node:crypto');
const path = '/api/whatsapp';
const day = 86400000;
const number = v => typeof v === 'string' && /^[1-9]\d{5,14}$/.test(v);
const clean = (v,n=4096) => typeof v==='string' ? v.replace(/\0/g,'').trim().slice(0,n) : '';
const error = (status,message) => Object.assign(new Error(message),{publicStatus:status});
const types = {'image/jpeg':'jpg','image/png':'png','application/pdf':'pdf'};
const maxBytes=5*1024*1024;
function manualSender(school,env=process.env){
  return school&&String(school)===env.WA_SCHOOL_ID&&number(env.WA_MANUAL_SENDER)?env.WA_MANUAL_SENDER:null;
}
function config(env=process.env){
  // A manual sender must never fall back to the previous virtual number.
  if(manualSender(env.WA_SCHOOL_ID,env))return null;
  const {WA_SCHOOL_ID:school,WA_PHONE_ID:phone,WA_ACCOUNT_ID:account,WA_APP_SECRET:secret,
    WA_VERIFY_TOKEN:verifyToken,WA_ACCESS_TOKEN:token,WA_GRAPH_VERSION:version='v25.0'}=env;
  if(![school,phone,account].every(x=>/^[1-9]\d{0,19}$/.test(x)) ||
      !/^v\d+\.\d+$/.test(version)||!secret||!token||!(verifyToken?.length>=24)||verifyToken===token||verifyToken===secret)return null;
  return {school,phone,account,secret,verifyToken,token,version};
}
function equal(a,b){
  return typeof a==='string' && typeof b==='string' && Buffer.byteLength(a)===Buffer.byteLength(b) &&
    crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
}
function verify(req,res){
  const c=config(),q=req.query;
  res.set('Cache-Control','no-store');
  if(!c||q['hub.mode']!=='subscribe'||!equal(q['hub.verify_token'],c.verifyToken)||typeof q['hub.challenge']!=='string')return res.sendStatus(403);
  res.type('text/plain').send(q['hub.challenge']);
}
function authentic(raw,signature,secret){
  return Buffer.isBuffer(raw)&&equal(signature,'sha256='+crypto.createHmac('sha256',secret).update(raw).digest('hex'));
}
const schema=`
CREATE TABLE IF NOT EXISTS rf_wa_chat (
 school_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE, sender text NOT NULL,
 id bigserial PRIMARY KEY, peer text NOT NULL, profile text NOT NULL DEFAULT '',
 incoming boolean NOT NULL, body text NOT NULL, stamp timestamptz NOT NULL DEFAULT now(),
 seen boolean NOT NULL DEFAULT false, mid text, request_id uuid, state text NOT NULL,
 media text, mime text, filename text,
 UNIQUE(school_id,sender,mid), UNIQUE(school_id,sender,request_id));
CREATE INDEX IF NOT EXISTS rf_wa_thread ON rf_wa_chat(school_id,sender,peer,stamp DESC,id DESC);
CREATE TABLE IF NOT EXISTS rf_wa_status (
 school_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,sender text NOT NULL,
 mid text NOT NULL,peer text NOT NULL,stage int NOT NULL, PRIMARY KEY(school_id,sender,mid));
`;
let ready;
function init(pool){
  return ready ||= pool.query(schema).catch(e=>{ready=null;throw e;});
}
const stages=['pending','accepted','sent','failed','delivered','read'];
function events(data,c){
  const out=[];
  if(data?.object!=='whatsapp_business_account')return out;
  for(const entry of data.entry||[]){
    if(entry.id!==c.account)continue;
    for(const change of entry.changes||[]){
      const v=change.value;
      if(change.field!=='messages'||v?.metadata?.phone_number_id!==c.phone)continue;
      for(const m of v.messages||[]){
        const stamp=Number(m.timestamp)*1000;
        if(!number(m.from)||!clean(m.id)||!Number.isSafeInteger(stamp)||stamp<=0||stamp>Date.now()+60000)continue;
        const profile=v.contacts?.find(x=>x.wa_id===m.from)?.profile?.name;
        const file=['document','image'].includes(m.type)?m[m.type]:null;
        const media=file&&Object.hasOwn(types,file.mime_type)&&/^\d+$/.test(file.id)?file.id:null;
        const body=clean(m.text?.body||file?.caption||m.button?.text||m.interactive?.button_reply?.title||m.interactive?.list_reply?.title)||
          (media?'':'['+clean(m.type,30)+' message]');
        out.push({peer:m.from,mid:m.id,stamp,profile:clean(profile,100),body,media,mime:media?file.mime_type:null,filename:clean(file?.filename,150)});
      }
      for(const s of v.statuses||[]){
        const stage=stages.indexOf(s.status);
        if(stage>=2&&number(s.recipient_id)&&clean(s.id))out.push({stage,peer:s.recipient_id,mid:s.id});
      }
    }
  }
  return out;
}
async function receive(req,res,pool,dbReady){
  const c=config();
  if(!c||!authentic(req.body,req.get('x-hub-signature-256'),c.secret))return res.sendStatus(403);
  let batch;
  try{batch=events(JSON.parse(req.body.toString()),c);}catch{return res.sendStatus(400);}
  try{
    if(batch.length){await dbReady;await init(pool);}
    for(const e of batch){
      const args=[c.school,c.phone,e.mid,e.peer];
      if(e.stage)await pool.query(`INSERT INTO rf_wa_status(school_id,sender,mid,peer,stage) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(school_id,sender,mid) DO UPDATE SET stage=greatest(rf_wa_status.stage,excluded.stage)`,[...args,e.stage]);
      else await pool.query(`INSERT INTO rf_wa_chat(school_id,sender,mid,peer,profile,body,stamp,media,mime,filename,incoming,state)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true,'received') ON CONFLICT DO NOTHING`,
        [...args,e.profile,e.body,new Date(e.stamp),e.media,e.mime,e.filename]);
    }
    res.sendStatus(200);
  }catch{res.sendStatus(503);}
}
async function graph(c,endpoint,body){
  const headers={Authorization:'Bearer '+c.token};
  if(body&&!(body instanceof FormData)){headers['Content-Type']='application/json';body=JSON.stringify(body);}
  const r=await fetch('https://graph.facebook.com/'+c.version+'/'+endpoint,{
    method:body?'POST':'GET',body,headers,redirect:'error',signal:AbortSignal.timeout(25000)});
  if(r.status>=500)throw Error('Provider unavailable');
  if(!r.ok)throw error(502,'Meta request failed. Check permissions and sender status.');
  return r.json();
}
function validFile(bytes,mime){
  const magic={'image/jpeg':'ffd8ff','image/png':'89504e470d0a1a0a','application/pdf':'25504446'};
  return Object.hasOwn(magic,mime)&&bytes.length<=maxBytes&&bytes.subarray(0,8).toString('hex').startsWith(magic[mime]);
}
async function download(c,row,res){
  const meta=await graph(c,row.media+'?phone_number_id='+c.phone);
  const url=new URL(meta.url);
  if(url.protocol!=='https:'||url.hostname!=='lookaside.fbsbx.com'||url.port||Number(meta.file_size)>maxBytes)
    throw error(422,'Attachment unavailable or above 5 MB.');
  const r=await fetch(url,{headers:{Authorization:'Bearer '+c.token},redirect:'error',signal:AbortSignal.timeout(25000)});
  if(!r.ok)throw error(410,'Attachment no longer available.');
  const chunks=[];let size=0;
  for await(const part of r.body){
    if((size+=part.length)>maxBytes)throw error(413,'Attachment exceeds 5 MB.');
    chunks.push(part);
  }
  const b=Buffer.concat(chunks);
  if(!validFile(b,row.mime))throw error(422,'Unsupported file.');
  res.set('X-Content-Type-Options','nosniff').type(row.mime).send(b);
}
function canReply(last,now=Date.now()){
  const age=now-new Date(last).getTime();
  return !!last&&age>=0&&age<day;
}
async function reply(pool,c,peer,input){
  const {requestId,file}=input||{},body=clean(input?.text,4097);
  if(!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(requestId)||(!body&&!file)||body.length>(file?1024:4096))
    throw error(400,'Check the message length and try again.');
  let bytes,filename='';
  if(file){
    if(typeof file.data!=='string'||file.data.length>7000000||!validFile(bytes=Buffer.from(file.data,'base64'),file.mime))
      throw error(400,'Choose a JPEG, PNG or PDF up to 5 MB.');
    filename=clean(file.name,100).replace(/[^\w .-]/g,'_')||'attachment.'+types[file.mime];
  }
  const key=[c.school,c.phone,peer];
  const result=await pool.query(`INSERT INTO rf_wa_chat(school_id,sender,peer,body,incoming,state,request_id,filename,mime)
    SELECT $1::integer,$2::text,$3::text,$4,false,'pending',$5,$6,$7
    WHERE EXISTS (SELECT 1 FROM rf_wa_chat WHERE school_id=$1 AND sender=$2 AND peer=$3 AND incoming
      AND stamp>now()-interval '24 hours' AND stamp<=now()) ON CONFLICT DO NOTHING RETURNING id`,
    [...key,body,requestId,filename,file?.mime||null]);
  if(!result.rowCount)throw error(409,'Already submitted or outside the 24-hour reply window. Refresh the chat.');
  const id=result.rows[0].id;
  let media=null,mid=null,submitted=false;
  try{
    const payload={messaging_product:'whatsapp',to:peer,type:'text',text:{body,preview_url:false}};
    if(file){
      const form=new FormData();
      form.set('messaging_product','whatsapp');form.set('type',file.mime);
      form.set('file',new Blob([bytes],{type:file.mime}),filename);
      media=(await graph(c,c.phone+'/media',form)).id;
      if(!/^\d+$/.test(media))throw error(502,'Upload failed.');
      delete payload.text;
      payload.type=file.mime==='application/pdf'?'document':'image';
      payload[payload.type]={id:media,...(body?{caption:body}:{}),...(payload.type==='document'?{filename}:{})};
    }
    submitted=true;
    mid=(await graph(c,c.phone+'/messages',payload)).messages?.[0]?.id;
    if(!mid)throw Error();
    await pool.query("UPDATE rf_wa_chat SET state='accepted',mid=$2,media=$3 WHERE id=$1",[id,mid,media]);
    return {ok:true};
  }catch(e){
    const uncertain=submitted&&!e.publicStatus;
    await pool.query("UPDATE rf_wa_chat SET state=$2 WHERE id=$1 AND state='pending'",[id,uncertain?'unknown':'failed']);
    throw error(502,uncertain?'Delivery uncertain. Check the conversation before retrying.':'Not sent. Check Meta connection and permissions.');
  }
}
function install(app,{pool,requireAuth,phoneFor}){
  const route=(method,suffix,fn)=>app[method](path+suffix,requireAuth,async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    try{
      const c=config(),email=req.user.email,peer=req.params.peer;
      const allowed=c&&email!=='demo@school.com'&&(await pool.query('SELECT 1 FROM users WHERE id=$1 AND lower(email)=lower($2)',[c.school,email])).rowCount;
      if(!allowed){
        if(suffix==='/chats'||suffix==='/count')return res.json({configured:false,chats:[],count:0});
        return res.sendStatus(403);
      }
      if(peer!==undefined&&!number(peer))return res.sendStatus(400);
      await init(pool);
      const data=await fn(c,[c.school,c.phone],req,res);
      if(!res.headersSent)res.json(data);
    }catch(e){if(!res.headersSent)res.status(e.publicStatus||503).json({error:e.publicStatus?e.message:'WhatsApp is unavailable. Try again later.'});}
  });
  route('get','/count',async(c,key)=>({configured:true,count:(await pool.query(
    'SELECT count(*)::int AS n FROM rf_wa_chat WHERE school_id=$1 AND sender=$2 AND incoming AND NOT seen',key)).rows[0].n}));
  route('get','/chats',async(c,key,req)=>{
    const chats=(await pool.query(`SELECT * FROM (
        SELECT DISTINCT ON (peer) peer,body,filename,media IS NOT NULL AS attachment,stamp,incoming,
         count(*) FILTER (WHERE incoming AND NOT seen) OVER (PARTITION BY peer)::int AS unread,
         first_value(profile) OVER (PARTITION BY peer ORDER BY incoming DESC,stamp DESC,id DESC) AS profile
        FROM rf_wa_chat WHERE school_id=$1 AND sender=$2 ORDER BY peer,stamp DESC,id DESC
      ) latest ORDER BY stamp DESC`,key)).rows;
    if(chats.length){
      const peers=new Map(chats.map(x=>[x.peer,x]));
      const students=await pool.query('SELECT "studentName" AS name,"classSection" AS grade,"resultData" AS data FROM students WHERE user_email=$1',[req.user.email]);
      for(const s of students.rows){
        let meta;
        try{meta=typeof s.data==='string'?JSON.parse(s.data):s.data;}catch{continue;}
        const chat=peers.get(phoneFor(meta));
        if(chat)(chat.students ||= []).push([s.name,s.grade].filter(Boolean).join(' · '));
      }
    }
    return {configured:true,chats};
  });
  route('get','/chat/:peer',async(c,key,req)=>{
    const args=[...key,req.params.peer];
    const before=req.query.before;
    if(before&&!/^\d{1,18}$/.test(before))throw error(400,'Invalid page.');
    const {rows}=await pool.query(`SELECT m.id,m.stamp,m.body,m.incoming,m.mime,m.filename,m.media IS NOT NULL AS attachment,
      m.state,s.stage,m.seen FROM rf_wa_chat m LEFT JOIN rf_wa_status s USING(school_id,sender,mid,peer)
      WHERE school_id=$1 AND sender=$2 AND peer=$3 AND ($4::bigint IS NULL OR (m.stamp,m.id) <
        (SELECT stamp,id FROM rf_wa_chat WHERE school_id=$1 AND sender=$2 AND peer=$3 AND id=$4))
      ORDER BY m.stamp DESC,m.id DESC LIMIT 61`,[...args,before||null]);
    const last=(await pool.query('SELECT max(stamp) AS t FROM rf_wa_chat WHERE school_id=$1 AND sender=$2 AND peer=$3 AND incoming',args)).rows[0].t;
    const messages=rows.slice(0,60).reverse();
    for(const m of messages)if(m.stage)m.state=stages[m.stage];
    return {messages,more:rows.length>60,until:canReply(last)?new Date(last).getTime()+day:0};
  });
  route('post','/chat/:peer/seen',async(c,key,req)=>{
    const ids=req.body?.ids;
    if(!Array.isArray(ids)||ids.length>60||ids.some(i=>!/^\d{1,18}$/.test(i)))throw error(400,'Invalid selection.');
    await pool.query('UPDATE rf_wa_chat SET seen=true WHERE school_id=$1 AND sender=$2 AND peer=$3 AND incoming AND id=ANY($4::bigint[])',[...key,req.params.peer,ids]);
    return {ok:true};
  });
  route('post','/chat/:peer/reply',(c,key,req)=>reply(pool,c,req.params.peer,req.body));
  route('get','/chat/:peer/file/:id',async(c,key,req,res)=>{
    const row=(await pool.query('SELECT media,mime FROM rf_wa_chat WHERE school_id=$1 AND sender=$2 AND peer=$3 AND id=$4',[...key,req.params.peer,req.params.id])).rows[0];
    if(!row?.media)throw error(404,'File not available.');
    await download(c,row,res);
  });
}
module.exports={manualSender,install,verify,receive,authentic,events,canReply,validFile,reply,config};
