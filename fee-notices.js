'use strict';
// Pending changes are separate from the immutable audit log. Every open
// acknowledges only changes that were already visible to that device.
const schema=`
CREATE TABLE IF NOT EXISTS rf_fee_notices(
 user_email text NOT NULL,kind text NOT NULL,student_id text NOT NULL,session text NOT NULL,
 month text NOT NULL,version bigint GENERATED ALWAYS AS IDENTITY,changes integer NOT NULL DEFAULT 1,
 PRIMARY KEY(user_email,kind,student_id,session,month));
CREATE OR REPLACE FUNCTION rf_notify_fee_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r jsonb; m text; start_month int;
BEGIN
 IF current_setting('app.audit_suppress',true)='on' OR current_setting('app.audit_clear',true)='on' THEN RETURN NULL; END IF;
 IF TG_OP='UPDATE' AND OLD IS NOT DISTINCT FROM NEW THEN RETURN NULL; END IF;
 r:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 m:=COALESCE(r->>'month',right(r->>'billing_month',2));
 IF m IS NULL AND r->>'payment_date' IS NOT NULL THEN
 SELECT academic_start_month INTO start_month FROM user_settings WHERE email=r->>'user_email';
 m:=CASE WHEN (r->>'payment_date')::date>=make_date(left(r->>'academic_year',4)::int+1,coalesce(start_month,4),1)
 THEN 'late' ELSE substr(r->>'payment_date',6,2) END;
 END IF;
 INSERT INTO rf_fee_notices(user_email,kind,student_id,session,month)
 VALUES(r->>'user_email',TG_ARGV[0],r->>'student_id',left(r->>'academic_year',4),coalesce(m,'year'))
 ON CONFLICT(user_email,kind,student_id,session,month) DO UPDATE SET version=DEFAULT,changes=rf_fee_notices.changes+1;
 RETURN NULL;
END $$;
`+['fee_ledger_payments','fee_ledger_month_discounts','transport_ledger_payments','transport_ledger_month_discounts','transport_ledger_month_charges'].map(table=>`
DROP TRIGGER IF EXISTS rf_fee_changed ON ${table};
CREATE TRIGGER rf_fee_changed AFTER INSERT OR UPDATE OR DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION rf_notify_fee_change('${table.startsWith('fee')?'school':'transport'}');
`).join('');
async function list(c,email,kind,sid=null,year=null){
 return (await c.query('SELECT student_id,session,month,version,changes FROM rf_fee_notices WHERE user_email=$1 AND kind=$2 AND ($3::text IS NULL OR student_id=$3) AND ($4::text IS NULL OR session=$4)',[email,kind,sid,year])).rows;
}
async function counts(c,email,kind,records,year){
 const map=new Map();
 for(const r of await list(c,email,kind,null,year))map.set(r.student_id,(map.get(r.student_id)||0)+r.changes);
 for(const r of records)r.unread=map.get(r.student_id??r.id)||0;
}
function install(route){
 for(const [path,kind] of [['fee-ledger','school'],['transport-ledger','transport']]){
  route('put',path+'/:studentId/seen',async(c,email,b,req)=>{
   const versions=Array.isArray(b.versions)?b.versions:[b.version];
   if(!versions.length||versions.length>50||versions.some(v=>!/^\d{1,19}$/.test(String(v))||BigInt(v)>9223372036854775807n))throw Object.assign(Error('Invalid update.'),{status:400});
   await c.query('DELETE FROM rf_fee_notices WHERE user_email=$1 AND kind=$2 AND student_id=$3 AND version=ANY($4::bigint[])',[email,kind,req.params.studentId,versions.map(String)]);
   return {success:true};
  });
 }
}
module.exports={schema,list,counts,install};
