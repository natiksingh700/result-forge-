'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {randomUUID,timingSafeEqual}=require('node:crypto');
const MiB=1024*1024,MAX_BACKUP=96*MiB,CHUNK_BYTES=4*MiB,MAX_STAGED=256*MiB,MAX_UPLOADS=8,TTL=30*60*1000;
const error=(message,status=400)=>Object.assign(new Error(message),{status});
const gone=()=>error('Backup upload expired or the server restarted. Select the original file and upload again.',404);
const encode=(u)=>({uploadId:u.id,offset:u.offset,totalBytes:u.total,chunkBytes:CHUNK_BYTES,maxBytes:MAX_BACKUP});
function install(route,restore){
 // Temporary private files are never exposed through a static directory. Render
 // currently runs one instance; a restart invalidates these short-lived handles.
 // The signed restore transaction remains the only way to change school data.
 const uploads=new Map(),bySchool=new Map();let rootPromise=null,finishing=false;
 const dir=()=>rootPromise??=(fs.mkdtemp(path.join(os.tmpdir(),'rf-restore-')).then(async p=>{await fs.chmod(p,0o700);return p;}));
 const find=(email,id)=>{const u=uploads.get(id);if(!u||u.email!==email||!u.busy&&Date.now()-u.touched>TTL)throw gone();return u;};
 async function remove(u){
  if(uploads.get(u.id)!==u)return;
  uploads.delete(u.id);if(bySchool.get(u.email)===u.id)bySchool.delete(u.email);
  try{if(u.file)await fs.rm(u.file,{force:true});}catch(e){console.error('Backup staging cleanup failed',e.code||e.message);}
 }
 async function expire(){
  const now=Date.now();
  for(const u of uploads.values())if(!u.busy&&now-u.touched>TTL)await remove(u);
 }
 const timer=setInterval(()=>expire().catch(()=>{}),60000);timer.unref();
 route('post','school-restore/uploads',async(c,email,b)=>{
  await expire();
  const total=b.totalBytes,requestId=b.requestId;
  if(!Number.isSafeInteger(total)||total<1||total>MAX_BACKUP)
   throw error('Choose a JSON backup up to '+MAX_BACKUP/MiB+' MB. Larger backups need administrator assistance.',413);
  if(typeof requestId!=='string'||!/^[a-zA-Z0-9-]{20,128}$/.test(requestId))throw error('Invalid upload request.');
  const old=uploads.get(bySchool.get(email));
  if(old){
   if(old.requestId===requestId){
    if(old.total!==total)throw error('Upload size changed. Select the same backup file.',409);
    old.touched=Date.now();return encode(old);
   }
   throw error('Another backup upload is active for this school. Resume it, cancel it, or try again after it expires.',409);
  }
  const reserved=[...uploads.values()].reduce((n,u)=>n+u.total,0);
  if(uploads.size>=MAX_UPLOADS||reserved+total>MAX_STAGED)throw error('Backup upload storage is busy. Try again shortly.',503);
  const id=randomUUID(),u={id,email,file:null,total,requestId,offset:0,touched:Date.now(),busy:true};
  // Reserve before the asynchronous open. The server account lock serializes
  // two requests for one school; this reservation also protects the global cap.
  uploads.set(id,u);bySchool.set(email,id);
  try{u.file=path.join(await dir(),id+'.part');await fs.writeFile(u.file,Buffer.alloc(0),{flag:'wx',mode:0o600});u.busy=false;return encode(u);}
  catch(e){await remove(u);throw e;}
 });
 route('post','school-restore/uploads/:uploadId/chunk',async(c,email,b,req)=>{
  const u=find(email,req.params.uploadId),offset=b.offset,encoded=b.data;
  if(u.busy)throw error('Backup upload is busy. Retry this chunk.',409);
  if(!Number.isSafeInteger(offset)||offset<0||typeof encoded!=='string'||!encoded.length||
   encoded.length>Math.ceil(CHUNK_BYTES/3)*4||encoded.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))
   throw error('Invalid backup chunk.');
  const bytes=Buffer.from(encoded,'base64');
  if(!bytes.length||bytes.length>CHUNK_BYTES||offset+bytes.length>u.total)throw error('Invalid backup chunk size.');
  if(offset>u.offset||offset<u.offset&&offset+bytes.length>u.offset)throw error('Unexpected backup chunk offset.',409);
  u.busy=true;u.touched=Date.now();let handle;
  try{
   handle=await fs.open(u.file,'r+');
   if(offset<u.offset){
    // A lost response may cause a chunk to be retried. Read only the already
    // acknowledged range and accept it iff its contents are exactly identical.
    const old=Buffer.alloc(bytes.length);let pos=0;
    while(pos<old.length){const {bytesRead}=await handle.read(old,pos,old.length-pos,offset+pos);if(!bytesRead)break;pos+=bytesRead;}
    if(pos!==bytes.length||!timingSafeEqual(old,bytes))throw error('Previously uploaded backup chunk differs.',409);
   }else{
    let pos=0;while(pos<bytes.length){const {bytesWritten}=await handle.write(bytes,pos,bytes.length-pos,offset+pos);if(!bytesWritten)throw Error('Backup chunk write failed');pos+=bytesWritten;}
    u.offset+=bytes.length;
   }
   return encode(u);
  }finally{await handle?.close();u.busy=false;u.touched=Date.now();}
 });
 route('post','school-restore/uploads/:uploadId/finish',async(c,email,b,req)=>{
  const u=find(email,req.params.uploadId);
  if(u.offset!==u.total)throw error('Backup upload is incomplete. Continue uploading before restoring.',409);
  // At most one large JSON parse/restore runs per instance. Other authenticated
  // schools can still upload their bounded chunks while a restore completes.
  if(u.busy||finishing)throw error('Another backup is being restored. Retry shortly.',503);
  u.busy=finishing=true;u.touched=Date.now();
  try{
   if((await fs.stat(u.file)).size!==u.total)throw error('Backup upload is incomplete.',409);
   let data;
   try{data=JSON.parse(await fs.readFile(u.file,'utf8'));}catch(e){if(e instanceof SyntaxError){await remove(u);throw error('Invalid JSON backup file.');}throw e;}
   // Keep the staged file until the browser acknowledges the committed response.
   // If the finish response is lost, retrying runs the same transactional,
   // idempotent restore. Expiry removes abandoned staging automatically.
   try{if(!data||typeof data!=='object'||Array.isArray(data))throw error('Invalid JSON backup file.');return await restore(c,email,data,req);}
   catch(e){if(e.status===400){await remove(u);}throw e;}
  }finally{u.busy=false;finishing=false;u.touched=Date.now();}
 });
 route('delete','school-restore/uploads/:uploadId',async(c,email,b,req)=>{
  const u=find(email,req.params.uploadId);if(u.busy)throw error('Backup upload is busy.',409);
  await remove(u);return {success:true};
 });
}
module.exports={install,MAX_BACKUP,CHUNK_BYTES};
