'use strict';
const academic=require('./academic-session');
const fail=m=>Object.assign(Error(m),{status:409});
const schema=`
CREATE TABLE IF NOT EXISTS rf_session_closures(
 user_email text NOT NULL,start_year integer NOT NULL,balances jsonb NOT NULL,
 actor text NOT NULL,closed_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_email,start_year));
CREATE OR REPLACE FUNCTION rf_closed_fee_session() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
 IF TG_OP='DELETE' THEN r:=OLD; ELSE r:=NEW; END IF;
 IF current_setting('app.school_purge',true) IS DISTINCT FROM r.user_email AND
 EXISTS(SELECT FROM rf_session_closures WHERE user_email=r.user_email AND start_year=left(r.academic_year,4)::integer)
 THEN RAISE EXCEPTION 'Reopen the closed fee session before making changes.' USING ERRCODE='P0001'; END IF;
 RETURN r;
END $$;
`+['fee_ledger_years','fee_ledger_payments','fee_ledger_month_discounts','transport_ledger_years','transport_ledger_payments','transport_ledger_month_discounts','transport_ledger_month_charges'].map(t=>`
DROP TRIGGER IF EXISTS rf_session_guard ON ${t};
CREATE TRIGGER rf_session_guard BEFORE INSERT OR UPDATE OR DELETE ON ${t} FOR EACH ROW EXECUTE FUNCTION rf_closed_fee_session();
`).join('');
async function previous(db,email,year){
 if(year==null)return new Map();
 const found=await db.query('SELECT balances FROM rf_session_closures WHERE user_email=$1 AND start_year=$2',[email,year-1]);
 return new Map((found.rows[0]?.balances||[]).map(r=>[r.id,r]));
}
function plan(students){
 if(students.some(s=>s.review||s.unresolved||s.archived&&(s.paid||s.remaining)))throw fail('Review unassigned receipts and incomplete balances before closing this session.');
 return students.filter(s=>!s.archived).map(s=>({id:s.id,school:s.schoolBalance,transport:s.transportBalance})).sort((a,b)=>a.id.localeCompare(b.id));
}
function install(route,register,audit){
 route('put','fee-ledger/session-close',async(c,email,b,req)=>{
  const y=Number(b.year),today=academic.yearForDate();
  if(!Number.isInteger(y)||y<1000||y>=today||email==='demo@school.com')throw fail('Only completed academic sessions can be closed.');
  await require('./platform-control').assertUnlocked(c,email,'regular_fee','transport_fee');
  const state=(await c.query('SELECT start_year FROM rf_session_closures WHERE user_email=$1 AND start_year>=$2 ORDER BY start_year DESC LIMIT 1',[email,y])).rows[0];
  if(state&&state.start_year>y)throw fail('Reopen the later session first.');
  const data=await require('./fee-accounts').overview(c,email,{}, {query:{year:y}},register);
  const balances=state?(await c.query('SELECT balances FROM rf_session_closures WHERE user_email=$1 AND start_year=$2',[email,y])).rows[0].balances:plan(data.students);
  if(!balances.length)throw fail('There are no verified student balances for this year.');
  const action=state?'Reopen':'Close';
  const preview={action,year:y,students:balances.length,dues:0,credits:0};
  for(const r of balances)for(const p of [r.school,r.transport]){preview.dues+=Math.max(0,p);preview.credits+=Math.max(0,-p);}
  const revision=require('node:crypto').createHash('sha256').update(JSON.stringify([action,y,balances])).digest('hex');
  if(!b.confirm)return {...preview,revision};
  if(b.confirm!==revision)throw fail('Balances changed. Preview this session again.');
  if(state)await c.query('DELETE FROM rf_session_closures WHERE user_email=$1 AND start_year=$2',[email,y]);
  else await c.query('INSERT INTO rf_session_closures(user_email,start_year,balances,actor) VALUES($1,$2,$3::jsonb,$1)',[email,y,JSON.stringify(balances)]);
  await audit(req,{category:'fee',action:'edited',entityType:'fee_session',entityId:y,summary:action+' fee session '+y+' · '+balances.length+' students · '+(state?'Removed':'Applied')+' previous dues ₹'+preview.dues/100+' and credits ₹'+preview.credits/100,afterData:preview},c);
  return {success:true};
 });
}
module.exports={schema,previous,plan,install};
