'use strict';
const school=require('./school-data'),access=require('./platform-access');
const schema=`
CREATE TABLE IF NOT EXISTS portal_notices(
 user_email text NOT NULL,id uuid NOT NULL,title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 120),
 message text NOT NULL CHECK(char_length(message) BETWEEN 1 AND 3000),
 created_at timestamptz NOT NULL DEFAULT now(),removed_at timestamptz,
 PRIMARY KEY(user_email,id));
CREATE INDEX IF NOT EXISTS portal_notices_active ON portal_notices(user_email,created_at DESC,id) WHERE removed_at IS NULL;
`;
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const text=(value,max)=>typeof value==='string'&&value.length<=max&&!value.includes('\0')?value.trim():'';
const columns='id,title,message,created_at';
async function active(db,email){return (await db.query('SELECT '+columns+' FROM portal_notices WHERE user_email=$1 AND removed_at IS NULL ORDER BY created_at DESC,id',[email])).rows;}
function install({admin,pool}){
 admin('get','/notices',async email=>({notices:await active(pool,email),demo:email==='demo@school.com'||email==='indus-review-school-1@example.invalid'}));
 const write=(email,req,fn)=>school.transaction(pool,async c=>{
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[email]);
  await access.assertAdminSession(c,email,req.user.sid);
  return fn(c);
 });
 admin('post','/notices',async(email,req)=>{
  const id=req.body?.id,title=text(req.body?.title,120)||'School notice',message=text(req.body?.message,3000);
  if(!uuid(id)||!message||(req.body?.title!==undefined&&(typeof req.body.title!=='string'||req.body.title.length>120||req.body.title.includes('\0'))))throw fail('Enter a valid notice title and message.');
  return write(email,req,async c=>{
   const old=(await c.query('SELECT '+columns+',removed_at FROM portal_notices WHERE user_email=$1 AND id=$2',[email,id])).rows[0];
   if(old){if(old.title!==title||old.message!==message||old.removed_at)throw fail('This notice request was already used. Create a new notice.',409);return {notice:{id:old.id,title:old.title,message:old.message,created_at:old.created_at},already:true};}
   const count=Number((await c.query('SELECT count(*) FROM portal_notices WHERE user_email=$1 AND removed_at IS NULL',[email])).rows[0].count);
   if(count>=50)throw fail('Remove an older notice before publishing another (50 active notices maximum).',409);
   const notice=(await c.query('INSERT INTO portal_notices(user_email,id,title,message) VALUES($1,$2,$3,$4) RETURNING '+columns,[email,id,title,message])).rows[0];
   await c.query("INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,summary) VALUES($1,$1,'other','added','school_notice',$2,'Notice posted: '||$3)",[email,id,title]);
   return {notice,already:false};
  });
 });
 admin('delete','/notices/:id',async(email,req)=>{
  const id=req.params.id;if(!uuid(id))throw fail('Notice not found.',404);
  return write(email,req,async c=>{
   const old=(await c.query('SELECT title,removed_at FROM portal_notices WHERE user_email=$1 AND id=$2 FOR UPDATE',[email,id])).rows[0];
   if(!old)throw fail('Notice not found.',404);
   if(!old.removed_at){
    await c.query('UPDATE portal_notices SET removed_at=now() WHERE user_email=$1 AND id=$2',[email,id]);
    await c.query("INSERT INTO audit_events(user_email,actor_email,category,action,entity_type,entity_id,summary) VALUES($1,$1,'other','deleted','school_notice',$2,'Notice removed: '||$3)",[email,id,old.title]);
   }
   return {removed:true};
  });
 });
}
module.exports={schema,active,install};
