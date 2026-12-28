'use strict';
const {randomUUID,createHash}=require('node:crypto');
const school=require('./school-data'),academic=require('./academic-session'),platform=require('./platform-control'),access=require('./platform-access');
const schema=`
CREATE TABLE IF NOT EXISTS school_supply_stock(
 user_email text NOT NULL,id uuid NOT NULL,fee_type text NOT NULL CHECK(fee_type IN ('material','uniform')),
 category text NOT NULL,item text NOT NULL,size numeric(6,2),item_key text NOT NULL,
 remaining integer NOT NULL CHECK(remaining>=0),unit_price numeric(12,2) NOT NULL CHECK(unit_price>=0),
 note text NOT NULL DEFAULT '',version integer NOT NULL DEFAULT 1,last_request text NOT NULL,
 PRIMARY KEY(user_email,id),UNIQUE(user_email,fee_type,item_key));
ALTER TABLE school_supply_stock ADD COLUMN IF NOT EXISTS rate_pending boolean NOT NULL DEFAULT false;
ALTER TABLE school_supply_stock ADD COLUMN IF NOT EXISTS purchase_lots jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE school_supply_stock ADD COLUMN IF NOT EXISTS archived_at timestamptz;
-- Removed inventory IDs are not stock. Preserve only purchase accounting and
-- the removal marker so a stale request/backup cannot recreate deleted stock.
CREATE TABLE IF NOT EXISTS school_supply_stock_removals(
 user_email text NOT NULL,id uuid NOT NULL,fee_type text NOT NULL CHECK(fee_type IN ('material','uniform')),
 category text NOT NULL,item text NOT NULL,size numeric(6,2),purchase_lots jsonb NOT NULL DEFAULT '[]'::jsonb,
 removed_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_email,id));

CREATE TABLE IF NOT EXISTS school_supply_issues(
 user_email text NOT NULL,id uuid NOT NULL,fee_type text NOT NULL CHECK(fee_type IN ('material','uniform')),
 stock_id uuid NOT NULL,student_id text NOT NULL,academic_year text NOT NULL,student_name text NOT NULL,class_section text NOT NULL,
 category text NOT NULL,item text NOT NULL,size numeric(6,2),quantity integer NOT NULL CHECK(quantity>0),
 amount numeric(12,2) NOT NULL CHECK(amount>=0),charge_mode text NOT NULL CHECK(charge_mode IN ('included','add')),
 issued_at timestamptz NOT NULL DEFAULT now(),staff_ref text NOT NULL,staff_name text NOT NULL,payload_hash text NOT NULL,
 PRIMARY KEY(user_email,id));
ALTER TABLE school_supply_issues ADD COLUMN IF NOT EXISTS issued_unit_price numeric(12,2);
ALTER TABLE school_supply_issues ADD COLUMN IF NOT EXISTS purchase_cost numeric(16,2);
ALTER TABLE school_supply_issues ADD COLUMN IF NOT EXISTS costed_quantity integer;
ALTER TABLE school_supply_issues ADD COLUMN IF NOT EXISTS voided_at timestamptz;
ALTER TABLE school_supply_issues ADD COLUMN IF NOT EXISTS voided_receipts jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX IF NOT EXISTS supply_issue_student ON school_supply_issues(user_email,fee_type,student_id,academic_year);
`;
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const typeOK=t=>{if(!['material','uniform'].includes(t))throw fail('Choose Material or Uniform Records.');return t;};
const year=()=>academic.yearLabel(academic.yearForDate());
const uuid=v=>{if(typeof v!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(v))throw fail('Invalid request or item ID.');return v.toLowerCase();};
const label=(v,max=120,required=true)=>{if(typeof v!=='string')throw fail('Enter valid text.');const x=v.trim().replace(/\s+/g,' ');if((required&&!x)||x.length>max||/[\x00-\x1f\x7f]/.test(x))throw fail('Check item name or note.');return x;};
const amount=v=>{if(!school.money(v)||Number(v)>9999999999.99)throw fail('Enter a valid amount.');return Number(v);};
const integer=(v,min,max)=>{if(!['string','number'].includes(typeof v)||!/^\d+$/.test(String(v))||!Number.isSafeInteger(Number(v))||Number(v)<min||Number(v)>max)throw fail('Enter a valid quantity.');return Number(v);};
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const stockName=(r)=>r.item+(r.size!=null?' · Size '+Number(r.size):'');
const roleReq=(email,actor,type,studentId)=>({user:{email},params:{type,studentId},staffRecordActor:actor?.staff_name});
// FIFO: undocumented opening/adjustment stock has unknown cost, never zero.
function consumeStock(stock,quantity){
 const lots=structuredClone(stock.purchase_lots||[]),known=lots.reduce((n,p)=>n+p.remaining,0);
 if(known>stock.remaining)throw fail('Stock purchase quantities need review before changing inventory.',409);
 let needed=Math.max(0,quantity-(stock.remaining-known)),cost=0,costed=0;
 for(const lot of lots){const take=Math.min(needed,lot.remaining);lot.remaining-=take;needed-=take;costed+=take;cost+=take*lot.unitCostCents;}
 return {lots,cost:cost/100,costed};
}
async function uniformBalances(db,email,student){
 const result=await db.query(`WITH price_groups AS (
 SELECT academic_year,item,size,issued_unit_price,SUM(quantity) AS quantity,SUM(amount) AS amount
 FROM school_supply_issues WHERE user_email=$1 AND student_id=$2 AND fee_type='uniform' AND voided_at IS NULL
 GROUP BY academic_year,item,size,issued_unit_price
 ), billed AS (
 SELECT academic_year,SUM(amount) AS amount,array_agg(DISTINCT size ORDER BY size) FILTER (WHERE size IS NOT NULL) AS sizes,
 jsonb_agg(jsonb_build_object('item',item,'size',size,'unit_price',issued_unit_price,'quantity',quantity,'amount',amount) ORDER BY item,size,issued_unit_price) AS price_breakdown
 FROM price_groups GROUP BY academic_year
 ), paid AS (SELECT academic_year,SUM(amount) AS paid FROM extra_fee_payments WHERE user_email=$1 AND student_id=$2 AND fee_type='uniform' GROUP BY academic_year)
 SELECT b.academic_year,b.amount,b.sizes,b.price_breakdown,COALESCE(p.paid,0) AS paid,GREATEST(b.amount-COALESCE(p.paid,0),0) AS due FROM billed b LEFT JOIN paid p USING(academic_year) ORDER BY b.academic_year DESC`,[email,student]);
 return result.rows;
}
async function supplyIssues(db,email,student,type){
 return (await db.query(`SELECT id,academic_year,category,item,size,quantity,amount,issued_unit_price,issued_at FROM school_supply_issues
  WHERE user_email=$1 AND student_id=$2 AND fee_type=$3 AND voided_at IS NULL ORDER BY issued_at DESC,id`,[email,student,typeOK(type)])).rows;
}
const uniformIssues=(db,email,student)=>supplyIssues(db,email,student,'uniform');
const materialIssues=(db,email,student)=>supplyIssues(db,email,student,'material');
async function isVoidedUniformReceipt(c,email,row){
 const issue=String(row.supply_issue_id??row.supplyIssueId??'')||(/^supply-issue:([a-f0-9-]{36})$/i.exec(String(row.request_key??row.requestKey??''))?.[1]||/^(?:Inventory issue|Payment for purchase) ([a-f0-9-]{36})$/i.exec(String(row.remarks||''))?.[1]||'');
 const receipt=String(row.receipt_no??row.receiptNo??'').trim().toLowerCase();
 if(!issue&&!receipt)return false;
 return (await c.query(`SELECT 1 FROM school_supply_issues WHERE user_email=$1 AND fee_type='uniform' AND voided_at IS NOT NULL
 AND (id::text=$2 OR EXISTS(SELECT 1 FROM jsonb_array_elements(voided_receipts) p WHERE lower(p->>'receipt_no')=$3)) LIMIT 1`,[email,issue.toLowerCase(),receipt])).rowCount>0;
}
function service(recordPayment,audit){
 const log=async(c,email,actor,event)=>audit(roleReq(email,actor),{...event,summary:event.summary+(actor?.staff_name?' · Entered by '+actor.staff_name:' · Admin')},c);
 async function read(c,email,type){
  type=typeOK(type);await academic.ensure(c,email);const y=year();
  const [stock,roster,issues,payments,uncostedSales,removedPurchases]=await Promise.all([
   c.query('SELECT id,category,item,size,remaining,unit_price,note,version,rate_pending,purchase_lots,archived_at FROM school_supply_stock WHERE user_email=$1 AND fee_type=$2 AND archived_at IS NULL ORDER BY category,item,size',[email,type]),
   c.query(`WITH paid AS (SELECT student_id,SUM(amount) AS paid FROM extra_fee_payments WHERE user_email=$1 AND fee_type=$2 AND academic_year=$3 GROUP BY student_id),
   billed AS (SELECT student_id,SUM(amount) AS amount FROM school_supply_issues WHERE user_email=$1 AND fee_type='uniform' AND academic_year=$3 AND voided_at IS NULL GROUP BY student_id)
   SELECT s.id,s."studentName" AS name,s."classSection" AS class,CASE WHEN $2='material' THEN m.amount ELSE b.amount END AS amount,coalesce(p.paid,0) AS paid,
    CASE WHEN (CASE WHEN $2='material' THEN m.amount ELSE b.amount END) IS NULL THEN NULL ELSE greatest((CASE WHEN $2='material' THEN m.amount ELSE b.amount END)-coalesce(p.paid,0),0) END AS due
   FROM students s LEFT JOIN student_session_profiles sp ON sp.user_email=s.user_email AND sp.student_id=s.id LEFT JOIN paid p ON p.student_id=s.id
   LEFT JOIN material_fee_balances m ON m.user_email=s.user_email AND m.student_id=s.id AND m.academic_year=$3 LEFT JOIN billed b ON b.student_id=s.id
   WHERE s.user_email=$1 AND NOT coalesce(sp.completed,false) ORDER BY s."classSection",s."studentName",s.id`,[email,type,y]),
   c.query('SELECT id,stock_id,student_id,student_name,class_section,category,item,size,quantity,amount,issued_unit_price,charge_mode,issued_at,staff_name,purchase_cost,costed_quantity FROM school_supply_issues WHERE user_email=$1 AND fee_type=$2 AND academic_year=$3 AND voided_at IS NULL ORDER BY issued_at DESC,id',[email,type,y]),
   c.query(`SELECT p.id,p.student_id,p.student_snapshot->>'name' AS student_name,rf_fee_class(p.user_email,p.student_id,p.academic_year,p.student_snapshot->>'class') AS class_section,p.payment_date::text,p.payment_time,p.amount,p.payment_mode,p.receipt_no,p.uniform_size,p.quantity,p.material_category,p.material_item,i.id AS issue_id
    FROM extra_fee_payments p LEFT JOIN school_supply_issues i ON i.user_email=p.user_email AND i.student_id=p.student_id AND i.academic_year=p.academic_year AND i.fee_type=p.fee_type AND i.voided_at IS NULL
    AND (p.supply_issue_id=i.id OR (p.supply_issue_id IS NULL AND p.request_key='supply-issue:'||i.id::text))
    WHERE p.user_email=$1 AND p.fee_type=$2 AND p.academic_year=$3 ORDER BY p.payment_date DESC,p.payment_time DESC,p.created_at DESC`,[email,type,y]),
   c.query('SELECT id,stock_id,student_name,class_section,academic_year,quantity,costed_quantity,issued_at FROM school_supply_issues WHERE user_email=$1 AND fee_type=$2 AND voided_at IS NULL AND COALESCE(costed_quantity,0)<quantity ORDER BY issued_at,id',[email,type]),
   c.query(`SELECT id,category,item,size,purchase_lots,removed_at FROM school_supply_stock_removals WHERE user_email=$1 AND fee_type=$2
    UNION ALL SELECT id,category,item,size,purchase_lots,archived_at AS removed_at FROM school_supply_stock WHERE user_email=$1 AND fee_type=$2 AND archived_at IS NOT NULL`,[email,type])
  ]);
  return {year:y,today:school.todayInIndia(),stock:stock.rows,students:roster.rows,issues:issues.rows,payments:payments.rows,uncostedSales:uncostedSales.rows,removedPurchases:removedPurchases.rows};
 }
 async function saveStock(c,email,type,b,actor){
  type=typeOK(type);const id=uuid(b.id),request=uuid(b.requestId),item=label(b.item),category=type==='material'?label(b.category||'Books'):'',size=type==='uniform'?amount(b.size):null;
  if(type==='uniform'&&(!size||size>9999.99))throw fail('Enter a positive numerical uniform size.');
  const remaining=integer(b.remaining,0,1000000),unit=amount(b.unitPrice),note=label(b.note||'',500,false),key=JSON.stringify([category.toLowerCase(),item.toLowerCase(),size]),version=integer(b.version??0,0,1000000000);
  const existing=(await c.query('SELECT * FROM school_supply_stock WHERE user_email=$1 AND id=$2 FOR UPDATE',[email,id])).rows[0];
  const restock=b.restock===true;
  const requestHash=request+':'+hash([type,item,category,size,remaining,unit,note,version,...(restock?['restock']:[])]);
  if(existing?.last_request?.startsWith(request+':')){if(existing.last_request!==requestHash)throw fail('This stock request already has different details.',409);return {stock:existing,skipped:true};}
  if(existing&&existing.fee_type!==type)throw fail('Stock item not found.',404);
  if(existing?.archived_at||(!existing&&(await c.query('SELECT 1 FROM school_supply_stock_removals WHERE user_email=$1 AND id=$2',[email,id])).rowCount))throw fail('This stock was deleted. Create a new item instead.',409);
  if(restock&&(!existing||remaining<=existing.remaining||Math.round(Number(existing.unit_price)*100)!==Math.round(unit*100)))throw fail('Restocking must increase quantity without changing the saved rate. Refresh and review.',409);
  const ratePending=restock&&!!existing.rate_pending;
  if(existing&&existing.version!==version||!existing&&version!==0)throw fail('Stock has changed. Refresh and review the remaining quantity.',409);
  if(existing&&(existing.item_key!==key))throw fail('Create a separate item or size instead of changing an existing stock identity.');
  const collision=(await c.query('SELECT * FROM school_supply_stock WHERE user_email=$1 AND fee_type=$2 AND item_key=$3 AND id<>$4 FOR UPDATE',[email,type,key,id])).rows[0];
  if(collision?.archived_at)await retireStock(c,email,collision,actor);
  else if(collision)throw fail('Use Edit stock to set the remaining quantity or Add stock to increase the quantity of the existing item.',409);
  const lots=existing&&remaining<existing.remaining?consumeStock(existing,existing.remaining-remaining).lots:existing?.purchase_lots||[];
  const row=(await c.query(`INSERT INTO school_supply_stock(user_email,id,fee_type,category,item,size,item_key,remaining,unit_price,note,last_request,rate_pending,purchase_lots) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
   ON CONFLICT(user_email,id) DO UPDATE SET remaining=excluded.remaining,unit_price=excluded.unit_price,note=excluded.note,last_request=excluded.last_request,rate_pending=excluded.rate_pending,purchase_lots=excluded.purchase_lots,version=school_supply_stock.version+1 RETURNING *`,[email,id,type,category,item,size,key,remaining,unit,note,requestHash,ratePending,JSON.stringify(lots)])).rows[0];
  await log(c,email,actor,{category:'fee',action:existing?'edited':'added',entityType:type+'_stock',entityId:id,summary:'Stock '+stockName(row)+' · '+(existing?.remaining??0)+' → '+remaining,beforeData:existing?{remaining:existing.remaining,note:existing.note,unitPrice:Number(existing.unit_price),ratePending:existing.rate_pending}:null,afterData:{remaining,note,unitPrice:unit,ratePending}});
  return {stock:row};
 }
 async function purchase(c,email,type,b,actor){
  type=typeOK(type);const id=uuid(b.stockId),request=uuid(b.requestId),quantity=integer(b.quantity,1,1000000),unit=amount(b.unitCost),date=String(b.purchaseDate||''),supplier=label(b.supplier||'',120,false),reference=label(b.reference||'',120,false);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date>school.todayInIndia())throw fail('Choose a valid purchase date, not in the future.');
  const cents=Math.round(unit*100);if(!Number.isSafeInteger(cents*quantity)||cents*quantity>99999999999999)throw fail('Purchase total is too large.');
  const included=b.existingQuantity===true,history=b.historyIssueIds??[];
  if(!Array.isArray(history)||history.length>1000||history.length&&!included)throw fail('Choose earlier sales only when recording an existing purchase.');
  const historyIds=[...new Set(history.map(uuid))].sort();if(historyIds.length!==history.length)throw fail('Select each earlier sale only once.');
  const digest=hash([type,id,quantity,cents,date,supplier,reference,b.newStock||null,included,...(historyIds.length?[historyIds]:[])]);
  let stock=(await c.query('SELECT * FROM school_supply_stock WHERE user_email=$1 AND fee_type=$2 AND id=$3 FOR UPDATE',[email,type,id])).rows[0];
  const old=stock?.purchase_lots?.find(p=>p.id===request);
  if(old){if(old.hash!==digest)throw fail('This purchase request already exists with different details.',409);return {skipped:true,stock};}
  if(!stock&&b.newStock){stock=(await saveStock(c,email,type,{...b.newStock,id,requestId:request,remaining:0,version:0},actor)).stock;}
  if(!stock)throw fail('Choose an existing stock item or create a new one.',404);
  if(stock.archived_at)throw fail('Restore this deleted stock before recording a purchase.',409);
  const known=(stock.purchase_lots||[]).reduce((n,p)=>n+p.remaining,0);let allocated=0,priorSales=[];
  if(historyIds.length){
   priorSales=(await c.query('SELECT id,quantity,purchase_cost,costed_quantity,issued_at FROM school_supply_issues WHERE user_email=$1 AND fee_type=$2 AND stock_id=$3 AND id=ANY($4::uuid[]) AND voided_at IS NULL FOR UPDATE',[email,type,id,historyIds])).rows;
   if(priorSales.length!==historyIds.length)throw fail('Earlier sale does not belong to this stock.',409);
   for(const sale of priorSales){const missing=sale.quantity-Number(sale.costed_quantity||0);if(missing<=0)throw fail('A selected sale already has its buying cost. Refresh and review.',409);if(date>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(sale.issued_at)))throw fail('Purchase date must be on or before selected earlier sale dates.');allocated+=missing;sale.missing=missing;}
  }
  const onHand=quantity-allocated;
  if(onHand<0||included&&onHand>stock.remaining-known)throw fail('Purchase quantity must equal selected sold pieces plus remaining pieces without buying cost.');
  if(!included&&stock.remaining+quantity>1000000)throw fail('Stock quantity exceeds allowed limit.');
  for(const sale of priorSales)await c.query('UPDATE school_supply_issues SET purchase_cost=COALESCE(purchase_cost,0)+$3,costed_quantity=quantity WHERE user_email=$1 AND id=$2',[email,sale.id,sale.missing*cents/100]);
  const lots=[...(stock.purchase_lots||[]),{id:request,hash:digest,quantity,remaining:onHand,unitCostCents:cents,purchaseDate:date,supplier,reference,enteredAt:new Date().toISOString(),enteredBy:actor?.staff_name||'Admin',stockTreatment:included?'existing':'delivery',historyIssueIds:historyIds}];
  const updated=(await c.query('UPDATE school_supply_stock SET remaining=remaining+$3,purchase_lots=$4::jsonb,version=version+1 WHERE user_email=$1 AND id=$2 RETURNING *',[email,id,included?0:quantity,JSON.stringify(lots)])).rows[0];
  await log(c,email,actor,{category:'fee',action:'added',entityType:type+'_school_purchase',entityId:request,summary:'School bought '+stockName(stock)+' × '+quantity+' · ₹'+(cents*quantity/100),afterData:{quantity,unitCost:unit,total:cents*quantity/100,purchaseDate:date,supplier,reference,stockTreatment:included?'existing':'delivery',historyIssueIds:historyIds,allocatedToSales:allocated}});
  return {stock:updated};
 }
 async function retireStock(c,email,stock,actor=null){
  await c.query(`INSERT INTO school_supply_stock_removals(user_email,id,fee_type,category,item,size,purchase_lots,removed_at)
   VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,COALESCE($8::timestamptz,now())) ON CONFLICT(user_email,id) DO NOTHING`,[email,stock.id,stock.fee_type,stock.category,stock.item,stock.size,JSON.stringify(stock.purchase_lots||[]),stock.archived_at||null]);
  await c.query('DELETE FROM school_supply_stock WHERE user_email=$1 AND id=$2',[email,stock.id]);
  await log(c,email,actor,{category:'fee',action:'deleted',entityType:stock.fee_type+'_stock',entityId:stock.id,summary:'Permanently deleted stock: '+stockName(stock)+' · '+stock.remaining+' remaining pieces removed; earlier sales, receipts and purchase costs kept',beforeData:{remaining:stock.remaining,unitPrice:stock.unit_price},afterData:{deleted:true}});
 }
 async function archiveStock(c,email,type,b){
  type=typeOK(type);const id=uuid(b.stockId),version=integer(b.version,1,1000000000);
  if(b.archived===false)throw fail('Deleted stock cannot be restored. Add a new stock item.',409);
  const stock=(await c.query('SELECT * FROM school_supply_stock WHERE user_email=$1 AND fee_type=$2 AND id=$3 FOR UPDATE',[email,type,id])).rows[0];
  if(!stock){if((await c.query('SELECT 1 FROM school_supply_stock_removals WHERE user_email=$1 AND fee_type=$2 AND id=$3',[email,type,id])).rowCount)return {skipped:true};throw fail('Stock item not found.',404);}
  if(stock.version!==version)throw fail('Stock changed. Refresh and review before deleting.',409);
  await retireStock(c,email,stock);
  return {success:true};
 }
 async function cancelPurchase(c,email,type,b){
  type=typeOK(type);const id=uuid(b.stockId),lotId=uuid(b.lotId),version=integer(b.version,1,1000000000);
  const stock=(await c.query('SELECT * FROM school_supply_stock WHERE user_email=$1 AND fee_type=$2 AND id=$3 FOR UPDATE',[email,type,id])).rows[0];
  if(!stock)throw fail('Stock item not found.',404);
  const lots=structuredClone(stock.purchase_lots||[]),lot=lots.find(l=>l.id===lotId);if(!lot)throw fail('Purchase record not found.',404);
  if(lot.kind==='sale_return')throw fail('Returned stock is not a school purchase.',409);if(lot.cancelledAt)return {skipped:true};if(stock.version!==version)throw fail('Stock changed. Refresh before cancelling.',409);
  if(lot.remaining!==lot.quantity||lot.historyIssueIds?.length)throw fail('Some of this purchase has been sold or adjusted. It cannot be cancelled without correcting its history.',409);
  // Older records predate a stored treatment field. Only infer when the
  // original request hash establishes which option was used.
  let mode=lot.stockTreatment;
  if(!mode){for(const included of [false,true])if(lot.hash===hash([type,id,lot.quantity,lot.unitCostCents,lot.purchaseDate,lot.supplier,lot.reference,null,included]))mode=included?'existing':'delivery';}
  if(!mode&&String(stock.last_request||'').startsWith(lot.id+':'))mode='delivery';
  if(!['delivery','existing'].includes(mode))throw fail('The original stock treatment cannot be verified. Do not cancel automatically.',409);
  const remove=mode==='delivery'?lot.quantity:0;lot.cancelledAt=new Date().toISOString();lot.remaining=0;lot.stockTreatment=mode;
  await c.query('UPDATE school_supply_stock SET remaining=remaining-$3,purchase_lots=$4::jsonb,version=version+1 WHERE user_email=$1 AND id=$2',[email,id,remove,JSON.stringify(lots)]);
  await log(c,email,null,{category:'fee',action:'deleted',entityType:type+'_school_purchase',entityId:lotId,summary:'Cancelled unused school purchase '+stockName(stock)+' × '+lot.quantity+'; stock adjustment '+remove,afterData:{cancelled:true,removedQuantity:remove}});
  return {success:true};
 }
 // Purchase corrections never change student charges or receipts. A batch
 // whose quantity was consumed/adjusted has no reliable per-sale lot mapping in
 // older records: permit metadata corrections but protect cost and quantity.
 async function correctPurchase(c,email,type,b,deleting=false){
  type=typeOK(type);const id=uuid(b.stockId),lotId=uuid(b.lotId),revision=integer(b.revision??0,0,1000000000);
  let stock=(await c.query('SELECT * FROM school_supply_stock WHERE user_email=$1 AND fee_type=$2 AND id=$3 FOR UPDATE',[email,type,id])).rows[0];
  const removedRow=!stock;
  if(!stock)stock=(await c.query('SELECT * FROM school_supply_stock_removals WHERE user_email=$1 AND fee_type=$2 AND id=$3 FOR UPDATE',[email,type,id])).rows[0];
  if(!stock)throw fail('Purchase record not found.',404);
  const removed=removedRow||!!stock.archived_at;
  const lots=structuredClone(stock.purchase_lots||[]),lot=lots.find(l=>l.id===lotId);
  if(!lot||lot.kind==='sale_return')throw fail('Purchase record not found.',404);
  if(deleting&&lot.deletedAt)return {skipped:true};
  if(lot.cancelledAt)throw fail('This purchase was already cancelled.',409);
  if(removed!==b.removed||Number(lot.revision||0)!==revision||!removed&&stock.version!==integer(b.version,1,1000000000))throw fail('Purchase or stock changed. Refresh and review.',409);
  const unused=lot.remaining===lot.quantity&&!lot.historyIssueIds?.length;
  let mode=lot.stockTreatment;
  if(!mode)for(const included of [false,true])if(lot.hash===hash([type,id,lot.quantity,lot.unitCostCents,lot.purchaseDate,lot.supplier,lot.reference,null,included]))mode=included?'existing':'delivery';
  if(!mode&&String(stock.last_request||'').startsWith(lot.id+':'))mode='delivery';
  const before={...lot},qty=deleting?0:integer(b.quantity,1,1000000),cost=deleting?lot.unitCostCents:Math.round(amount(b.unitCost)*100);
  const date=deleting?lot.purchaseDate:String(b.purchaseDate||''),supplier=deleting?lot.supplier:label(b.supplier||'',120,false),reference=deleting?lot.reference:label(b.reference||'',120,false);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date>school.todayInIndia())throw fail('Choose a valid purchase date, not in the future.');
  if(!Number.isSafeInteger(cost*qty)||cost*qty>99999999999999)throw fail('Purchase total is too large.');
  const financial=deleting||qty!==lot.quantity||cost!==lot.unitCostCents||date!==lot.purchaseDate;
  if(financial&&!unused)throw fail('This purchase has sold or adjusted pieces. Only supplier/reference can be edited; changing the cost or deleting it could invalidate recorded profit.',409);
  const delta=qty-lot.quantity;
  if(!removed&&delta&&!['delivery','existing'].includes(mode))throw fail('Original stock treatment cannot be verified. Quantity cannot be changed safely.',409);
  let stockDelta=0;
  if(!removed&&delta){
   stockDelta=mode==='delivery'?delta:0;
   const known=lots.reduce((n,l)=>n+l.remaining,0);
   if(stock.remaining+stockDelta<0||stock.remaining+stockDelta>1000000||known+delta>stock.remaining+stockDelta)throw fail('Corrected quantity exceeds available stock. Review the stock count first.',409);
  }
  if(deleting){lot.cancelledAt=new Date().toISOString();lot.deletedAt=lot.cancelledAt;lot.remaining=0;}
  else{lot.quantity=qty;lot.remaining+=delta;lot.unitCostCents=cost;lot.purchaseDate=date;lot.supplier=supplier;lot.reference=reference;}
  if(mode)lot.stockTreatment=mode;
  lot.revision=revision+1;lot.correctedAt=new Date().toISOString();
  if(removedRow)await c.query('UPDATE school_supply_stock_removals SET purchase_lots=$3::jsonb WHERE user_email=$1 AND id=$2',[email,id,JSON.stringify(lots)]);
  else await c.query('UPDATE school_supply_stock SET remaining=remaining+$3,purchase_lots=$4::jsonb,version=version+1 WHERE user_email=$1 AND id=$2',[email,id,stockDelta,JSON.stringify(lots)]);
  await log(c,email,null,{category:'fee',action:deleting?'deleted':'edited',entityType:type+'_school_purchase',entityId:lotId,summary:(deleting?'Deleted':'Edited')+' school purchase '+stockName(stock)+' · stock adjustment '+stockDelta,beforeData:before,afterData:lot});
  return {success:true};
 }
 async function voidSale(c,email,type,b){
  type=typeOK(type);if(type!=='uniform')throw fail('Only uniform sales can be deleted with this action.');
  const id=uuid(b.issueId),expected=b.expectedReceiptIds;
  if(!Array.isArray(expected)||expected.length>1000)throw fail('Refresh the sale and review its linked receipts.');
  const expectedIds=expected.map(uuid).sort();if(new Set(expectedIds).size!==expectedIds.length)throw fail('Review linked receipts.');
  const i=(await c.query('SELECT * FROM school_supply_issues WHERE user_email=$1 AND fee_type=$2 AND id=$3 FOR UPDATE',[email,type,id])).rows[0];
  if(!i)throw fail('Sale not found in this school.',404);if(i.voided_at)return {skipped:true};
  const s=(await c.query('SELECT s.id,p.completed FROM students s LEFT JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND s.id=$2',[email,i.student_id])).rows[0];
  if(!s||s.completed&&i.academic_year===year())throw fail('This archived student sale is read-only.',409);
  const receiptResult=await c.query(`SELECT id,receipt_no,amount,payment_date,payment_time,payment_mode,request_key FROM extra_fee_payments
    WHERE user_email=$1 AND fee_type=$2 AND student_id=$3 AND academic_year=$4 AND (supply_issue_id=$5 OR (supply_issue_id IS NULL AND request_key='supply-issue:'||$5::text)) ORDER BY id FOR UPDATE`,[email,type,i.student_id,i.academic_year,id]);
  const receipts=receiptResult.rows,actualIds=receipts.map(p=>p.id).sort();
  if(JSON.stringify(expectedIds)!==JSON.stringify(actualIds))throw fail('Linked payments changed. Refresh and review the entire sale before deleting.',409);
  const stock=(await c.query('SELECT * FROM school_supply_stock WHERE user_email=$1 AND fee_type=$2 AND id=$3 FOR UPDATE',[email,type,i.stock_id])).rows[0];
  const removedStock=!stock&&(await c.query('SELECT 1 FROM school_supply_stock_removals WHERE user_email=$1 AND fee_type=$2 AND id=$3',[email,type,i.stock_id])).rowCount;
  if(!stock&&!removedStock)throw fail('Original stock item cannot be found. Sale not deleted.',409);
  if(stock&&stock.remaining+i.quantity>1000000)throw fail('Returning this sale exceeds the stock quantity limit.',409);
  const lots=structuredClone(stock?.purchase_lots||[]),known=Number(i.costed_quantity||0),costCents=Math.round(Number(i.purchase_cost||0)*100);
  if(known<0||known>i.quantity||costCents<0||!Number.isSafeInteger(costCents)||known===0&&costCents!==0||(stock&&lots.reduce((n,l)=>n+l.remaining,0)>stock.remaining))throw fail('The original inventory cost needs review before this sale can be deleted.',409);
  if(stock&&known){
   const unit=Math.floor(costCents/known),extra=costCents-unit*known;
   // Keep the original school purchase cost unchanged. The returned pieces
   // carry the saved cost of this exact sale, even for old mixed-rate batches.
   for(const [quantity,unitCostCents] of [[known-extra,unit],[extra,unit+1]])if(quantity)lots.push({id:randomUUID(),kind:'sale_return',returnedIssueId:id,quantity,remaining:quantity,unitCostCents,purchaseDate:school.todayInIndia(),enteredAt:new Date().toISOString(),enteredBy:'Admin'});
  }
  if(stock)await c.query('UPDATE school_supply_stock SET remaining=remaining+$3,purchase_lots=$4::jsonb,version=version+1 WHERE user_email=$1 AND id=$2',[email,stock.id,i.quantity,JSON.stringify(lots)]);
  await c.query('UPDATE school_supply_issues SET voided_at=now(),voided_receipts=$3::jsonb WHERE user_email=$1 AND id=$2',[email,id,JSON.stringify(receipts)]);
  if(receipts.length)await c.query("SELECT set_config('app.rf_receipt_reason',$1,true)",['Linked uniform sale cancelled']);
  if(receipts.length)await c.query('DELETE FROM extra_fee_payments WHERE user_email=$1 AND id=ANY($2::uuid[])',[email,actualIds]);
  for(const p of receipts)await log(c,email,null,{category:'fee',action:'deleted',entityType:'uniform_fee',entityId:p.id,studentId:i.student_id,studentName:i.student_name,classSection:i.class_section,summary:'Receipt '+p.receipt_no+' removed with cancelled uniform sale · ₹'+p.amount,beforeData:p});
  await log(c,email,null,{category:'fee',action:'deleted',entityType:'uniform_issue',entityId:id,studentId:i.student_id,studentName:i.student_name,classSection:i.class_section,summary:'Deleted uniform sale '+stockName(i)+' × '+i.quantity+' · ₹'+i.amount+'; '+receipts.length+' linked receipts removed, '+(stock?'stock returned':'original stock permanently deleted; no inventory recreated'),beforeData:{quantity:i.quantity,amount:i.amount,purchaseCost:i.purchase_cost,stockRemaining:stock?.remaining??null},afterData:{voided:true,stockRemaining:stock?stock.remaining+i.quantity:null,receipts:receipts.map(p=>p.receipt_no)}});
  return {success:true,removedReceipts:receipts.length,returnedQuantity:stock?i.quantity:0,chargeRemoved:Number(i.amount)};
 }
 async function activeStudent(c,email,id){
  const s=(await c.query('SELECT s.id,s."studentName" AS name,s."classSection" AS class,p.completed FROM students s LEFT JOIN student_session_profiles p ON p.user_email=s.user_email AND p.student_id=s.id WHERE s.user_email=$1 AND s.id=$2',[email,id])).rows[0];
  if(!s||s.completed)throw fail('Choose an active student from this school.',404);return s;
 }
 function paymentInput(b,stock,quantity,requestId,paid,remarks){
  return {requestId,amount:paid,paymentDate:b.paymentDate,paymentTime:b.paymentTime,paymentMode:b.paymentMode,transactionId:b.transactionId||'',remarks:remarks||'',quantity,uniformSize:stock.size==null?undefined:Number(stock.size),materialCategory:stock.category,materialItem:stock.item,uniformItem:stock.size!=null&&stock.item!=='Uniform'?stock.item:undefined};
 }
 async function issue(c,email,type,b,actor){
  type=typeOK(type);const id=uuid(b.requestId),stockId=uuid(b.stockId),sid=String(b.studentId||''),quantity=integer(b.quantity,1,999),paid=amount(b.paidAmount??0);let total=b.amount==null?null:amount(b.amount);
  const chargeMode=type==='uniform'?'add':b.chargeMode;if(!['included','add'].includes(chargeMode))throw fail('Choose whether material charge is already in the opening balance.');
  const expectedBalance=type==='material'&&Object.hasOwn(b,'materialBalanceExpected')?(b.materialBalanceExpected===null?null:amount(b.materialBalanceExpected)):undefined;
  if(total!==null&&paid>total)throw fail('Payment cannot exceed this purchase amount. Record other dues separately.');
  if(paid&&school.academicYearForDate(b.paymentDate)!==year())throw fail('Choose a receipt date in the current academic session.');
  const digestFor=()=>hash([type,stockId,sid,quantity,total,paid,chargeMode,expectedBalance??null,b.paymentDate||'',b.paymentTime||'',b.paymentMode||'',b.transactionId||'']);
  const prior=(await c.query('SELECT * FROM school_supply_issues WHERE user_email=$1 AND id=$2',[email,id])).rows[0];
  if(prior){if(prior.voided_at)throw fail('This sale was deleted. Create a new sale only if the item is issued again.',409);if(total===null)total=Number(prior.amount);if(prior.payload_hash!==digestFor())throw fail('This issue request already exists with different details.',409);return {issue:prior,skipped:true};}
  await academic.ensure(c,email);
  const s=await activeStudent(c,email,sid);await school.validateFeeAllocation(c,email,s.id,year());
  const stock=(await c.query('SELECT * FROM school_supply_stock WHERE user_email=$1 AND fee_type=$2 AND id=$3 FOR UPDATE',[email,type,stockId])).rows[0];
  if(!stock)throw fail('Stock item not found.',404);if(stock.archived_at)throw fail('This stock has been deleted from active inventory.',409);if(stock.rate_pending)throw fail('Set the uniform fee rate before issuing this stock.',409);if(stock.remaining<quantity)throw fail('Not enough stock. Refresh the inventory.',409);
  // Saved inventory rate is authoritative for both supply types. The submitted
  // total only confirms the displayed price; never rewrite older issues.
  const configuredRate=Number(stock.unit_price);
  {
   const computed=amount(Math.round(configuredRate*100)*quantity/100);
   if(total!==null&&Math.round(total*100)!==Math.round(computed*100))throw fail('The '+type+' fee must match the saved item rate × quantity (₹'+computed+'). Refresh the stock and review the amount.',409);
   total=computed;
  }
  if(paid>total)throw fail('Payment cannot exceed this purchase amount. Record other dues separately.');
  const digest=digestFor();
  if(type==='material'&&total>0){
   const args=[email,s.id,year()],balance=(await c.query('SELECT amount FROM material_fee_balances WHERE user_email=$1 AND student_id=$2 AND academic_year=$3 FOR UPDATE',args)).rows[0];
   if(expectedBalance!==undefined&&(balance?Number(balance.amount):null)!==expectedBalance)throw fail('The material opening balance changed. Refresh and review whether this charge is already included.',409);
   if(chargeMode==='included'&&!balance)throw fail('No material opening balance is set. Choose Add new charge.');
   if(chargeMode==='add'){
    const next=Math.round((Number(balance?.amount||0)+total)*100)/100;if(!school.money(next))throw fail('Material balance exceeds the allowed amount.');
    await c.query('INSERT INTO material_fee_balances(user_email,student_id,academic_year,amount) VALUES($1,$2,$3,$4) ON CONFLICT(user_email,student_id,academic_year) DO UPDATE SET amount=excluded.amount',[...args,next]);
    await log(c,email,actor,{category:'fee',action:balance?'edited':'added',entityType:'material_fee',entityId:s.id,studentId:s.id,studentName:s.name,classSection:s.class,summary:'Material charge added from inventory issue · ₹'+total,beforeData:balance||null,afterData:{amount:next}});
   }
  }
  const cost=consumeStock(stock,quantity);
  const saved=(await c.query(`INSERT INTO school_supply_issues(user_email,id,fee_type,stock_id,student_id,academic_year,student_name,class_section,category,item,size,quantity,amount,charge_mode,staff_ref,staff_name,payload_hash,issued_unit_price,purchase_cost,costed_quantity)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,[email,id,type,stockId,s.id,year(),s.name,s.class||'',stock.category,stock.item,stock.size,quantity,total,chargeMode,actor?.staff_ref||'',actor?.staff_name||'Admin',digest,configuredRate,cost.cost,cost.costed])).rows[0];
  await c.query('UPDATE school_supply_stock SET remaining=remaining-$3,purchase_lots=$4::jsonb,version=version+1 WHERE user_email=$1 AND id=$2',[email,stockId,quantity,JSON.stringify(cost.lots)]);
  let payment=null;if(paid>0){const result=await recordPayment(c,email,paymentInput(b,stock,quantity,'supply-issue:'+id,paid,'Inventory issue '+id),{...roleReq(email,actor,type,s.id),supplyIssueId:id});payment=result.payment;}
  await log(c,email,actor,{category:'fee',action:'added',entityType:type+'_issue',entityId:id,studentId:s.id,studentName:s.name,classSection:s.class,summary:'Issued '+stockName(stock)+' × '+quantity+' · ₹'+total+(chargeMode==='included'?' (already in fee balance)':''),afterData:{quantity,total,unitPrice:configuredRate,chargeMode,receipt:payment?.receipt_no||null}});
  return {issue:saved,payment};
 }
 async function payment(c,email,type,b,actor){
  type=typeOK(type);const requestId=uuid(b.requestId),sid=String(b.studentId||''),stockId=b.stockId?uuid(b.stockId):null,paid=amount(b.amount);
  if(!paid)throw fail('Enter the amount actually received.');if(school.academicYearForDate(b.paymentDate)!==year())throw fail('Choose a receipt date in the current academic session.');
  await academic.ensure(c,email);const s=await activeStudent(c,email,sid);
  const issueId=b.issueId?uuid(b.issueId):null;
  if(issueId){
   const purchase=(await c.query('SELECT * FROM school_supply_issues WHERE user_email=$1 AND fee_type=$2 AND student_id=$3 AND academic_year=$4 AND id=$5 AND voided_at IS NULL FOR UPDATE',[email,type,s.id,year(),issueId])).rows[0];
   if(!purchase)throw fail('Purchase not found for this student and session.',404);
   const result=await recordPayment(c,email,paymentInput(b,purchase,purchase.quantity,'supply-payment:'+requestId,paid,'Payment for purchase '+issueId),{...roleReq(email,actor,type,s.id),supplyIssueId:issueId});
   if(!result.skipped){
    const used=(await c.query("SELECT COALESCE(SUM(amount),0) AS paid FROM extra_fee_payments WHERE user_email=$1 AND fee_type=$2 AND student_id=$3 AND academic_year=$4 AND (supply_issue_id=$5 OR (supply_issue_id IS NULL AND request_key='supply-issue:'||$5::text))",[email,type,s.id,year(),issueId])).rows[0];
    if(Math.round(Number(used.paid)*100)>Math.round(Number(purchase.amount)*100))throw fail('Payment exceeds this purchase remaining due. Refresh before saving.',409);
   }
   return result;
  }
  const stock=stockId?(await c.query('SELECT * FROM school_supply_stock WHERE user_email=$1 AND fee_type=$2 AND id=$3',[email,type,stockId])).rows[0]:{category:type==='material'?label(b.materialCategory||'Books'):'',item:type==='material'?label(b.materialItem):b.uniformItem?label(b.uniformItem):'Uniform',size:type==='uniform'?amount(b.uniformSize):null};if(!stock||stock.archived_at)throw fail('Choose an active item or the exact earlier sale being paid for.',404);
  // A general payment remains unassigned to a specific purchase; it still
  // reduces the shared student balance without another charge or stock issue.
  return recordPayment(c,email,paymentInput(b,stock,integer(b.quantity??1,1,999),'supply-payment:'+requestId,paid,'Payment recorded for '+stockName(stock)),roleReq(email,actor,type,s.id));
 }
 async function linkPayment(c,email,type,b,actor){
  type=typeOK(type);const receiptId=uuid(b.receiptId),issueId=uuid(b.issueId);
  const p=(await c.query('SELECT * FROM extra_fee_payments WHERE user_email=$1 AND fee_type=$2 AND academic_year=$3 AND id=$4 FOR UPDATE',[email,type,year(),receiptId])).rows[0];
  if(!p)throw fail('Receipt not found in this school and session.',404);
  const i=(await c.query('SELECT * FROM school_supply_issues WHERE user_email=$1 AND fee_type=$2 AND student_id=$3 AND academic_year=$4 AND id=$5 AND voided_at IS NULL FOR UPDATE',[email,type,p.student_id,p.academic_year,issueId])).rows[0];
  if(!i)throw fail('Purchase not found for this student.',404);
  if(p.supply_issue_id===issueId||p.request_key==='supply-issue:'+issueId)return {skipped:true};
  if(p.supply_issue_id||String(p.request_key||'').startsWith('supply-issue:'))throw fail('This receipt is already linked to another purchase.',409);
  const noted=type==='uniform'?require('./extra-fee-data').uniformItemFor(p):null;
  if(type==='uniform'&&(Number(p.uniform_size)!==Number(i.size)||(noted&&noted.toLowerCase()!==i.item.toLowerCase()))||type==='material'&&(String(p.material_category).toLowerCase()!==String(i.category).toLowerCase()||String(p.material_item).toLowerCase()!==String(i.item).toLowerCase()))throw fail('Receipt item or size does not match this purchase.',409);
  const used=(await c.query("SELECT COALESCE(SUM(amount),0) AS paid FROM extra_fee_payments WHERE user_email=$1 AND fee_type=$2 AND student_id=$3 AND academic_year=$4 AND (supply_issue_id=$5 OR (supply_issue_id IS NULL AND request_key='supply-issue:'||$5::text))",[email,type,p.student_id,p.academic_year,issueId])).rows[0];
  if(Math.round(Number(used.paid)*100)+Math.round(Number(p.amount)*100)>Math.round(Number(i.amount)*100))throw fail('Receipt amount exceeds the remaining purchase due. Keep it as a general payment.',409);
  await c.query('UPDATE extra_fee_payments SET supply_issue_id=$1 WHERE user_email=$2 AND id=$3',[issueId,email,receiptId]);
  await log(c,email,actor,{category:'fee',action:'edited',entityType:type+'_payment',entityId:receiptId,studentId:p.student_id,studentName:p.student_snapshot?.name,classSection:p.student_snapshot?.class,summary:'Linked receipt '+p.receipt_no+' to purchase '+stockName(i)+' · no amount changed',beforeData:{supplyIssueId:null},afterData:{supplyIssueId:issueId}});
  return {success:true};
 }
 return {read,saveStock,issue,payment,linkPayment,purchase,archiveStock,cancelPurchase,correctPurchase,voidSale};
}
function installAdmin(route,s){
 route('get','supply/:type',(c,e,b,r)=>s.read(c,e,r.params.type));
 route('put','supply/:type/stock',(c,e,b,r)=>s.saveStock(c,e,r.params.type,b));
 route('put','supply/:type/delete-stock',(c,e,b,r)=>s.archiveStock(c,e,r.params.type,b));
 route('put','supply/:type/archive-stock',(c,e,b,r)=>s.archiveStock(c,e,r.params.type,b));
 route('put','supply/:type/edit-purchase',(c,e,b,r)=>s.correctPurchase(c,e,r.params.type,b));
 route('put','supply/:type/delete-purchase',(c,e,b,r)=>s.correctPurchase(c,e,r.params.type,b,true));
 route('put','supply/:type/cancel-purchase',(c,e,b,r)=>s.cancelPurchase(c,e,r.params.type,b));
 route('put','supply/:type/void-sale',(c,e,b,r)=>s.voidSale(c,e,r.params.type,b));
 route('post','supply/:type/purchase',(c,e,b,r)=>s.purchase(c,e,r.params.type,b));
 route('post','supply/:type/issue',(c,e,b,r)=>s.issue(c,e,r.params.type,b));
 route('post','supply/:type/payment',(c,e,b,r)=>s.payment(c,e,r.params.type,b));
 route('put','supply/:type/link-payment',(c,e,b,r)=>s.linkPayment(c,e,r.params.type,b));
}
function installMember({pool,memberRoute,service:s}){
 function run(action){return async(i,req)=>{
  const type=typeOK(req.params.type);if(i.role!=='staff')throw fail('Staff access required.',403);
  return school.transaction(pool,async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[i.user_email]);await access.assertActive(c,i.user_email);
   await platform.assertUnlocked(c,i.user_email,'staff_portal',platform.feeFeatures[type]);
   const p=(await c.query(`SELECT p.id,p.name,p.staff_code,p.record_modules FROM staff_attendance_people p JOIN portal_sessions s ON s.user_email=p.user_email AND s.member_id=p.id AND s.role='staff'
     JOIN portal_credentials pc ON pc.user_email=s.user_email AND pc.role=s.role AND pc.member_id=s.member_id
     WHERE p.user_email=$1 AND p.id=$2 AND NOT p.archived AND s.token_hash=$3 AND s.expires_at>now() AND NOT pc.must_change FOR SHARE OF p,s`,[i.user_email,i.member_id,i.tokenHash])).rows[0];
   if(!p||!Array.isArray(p.record_modules)||!p.record_modules.includes(type))throw fail('This records duty is not assigned to your account.',403);
   return s[action](c,i.user_email,type,req.body||{},{staff_ref:p.id,staff_name:p.name+' ('+p.staff_code+')'});
  });
 };}
 memberRoute('get','/supply/:type',run('read'));
 memberRoute('put','/supply/:type/stock',run('saveStock'));
 memberRoute('post','/supply/:type/purchase',run('purchase'));
 memberRoute('post','/supply/:type/issue',run('issue'));
 memberRoute('post','/supply/:type/payment',run('payment'));
 memberRoute('put','/supply/:type/link-payment',run('linkPayment'));
}
module.exports={schema,consumeStock,isVoidedUniformReceipt,service,installAdmin,installMember,uniformBalances,uniformIssues,materialIssues};
