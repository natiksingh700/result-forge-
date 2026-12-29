'use strict';
const clean=x=>String(x??'').normalize('NFC').trim().replace(/\s+/gu,' ');
const norm=x=>clean(x).toLowerCase();
const error=(message,status=400)=>Object.assign(new Error(message),{status});
const same=(a,b)=>norm(a?.name)===norm(b?.name)&&norm(a?.staffRef)===norm(b?.staffRef);
async function directory(db,email){return (await db.query('SELECT p.id,p.name,p.staff_code AS "staffRef",p.role,p.archived,p.directory_category AS "directoryCategory",c.label AS "directoryCategoryLabel" FROM staff_attendance_people p LEFT JOIN staff_directory_categories c ON c.user_email=p.user_email AND c.category_key=p.directory_category WHERE p.user_email=$1 ORDER BY p.archived,p.name,p.staff_code',[email])).rows;}
async function byId(db,email,id){if(typeof id!=='string'||id.length>100)throw error('Select a registered staff member.');const p=(await db.query('SELECT id,name,staff_code AS "staffRef",role,archived FROM staff_attendance_people WHERE user_email=$1 AND id=$2 FOR SHARE',[email,id])).rows[0];if(!p)throw error('Staff member not found in this school.',404);return p;}
async function ledgerExists(db,email,person){const n=norm(person.name),r=norm(person.staffRef);return (await db.query(`SELECT EXISTS(SELECT 1 FROM report_entries WHERE user_email=$1 AND former_due_year IS NULL AND lower(regexp_replace(btrim(name),'\\s+',' ','g'))=$2 AND lower(regexp_replace(btrim(staff_ref),'\\s+',' ','g'))=$3 UNION ALL SELECT 1 FROM school_salaries WHERE user_email=$1 AND party=$4) AS yes`,[email,n,r,JSON.stringify([n,r])])).rows[0].yes;}
// Canonical name and code are sourced from the school's real Staff Database.
// Existing historical/manual ledgers keep their identity unless an explicit link
// operation was confirmed. A new registered entry cannot use another person's ID.
async function resolve(db,email,body,person,{before=null,legacy=false}={}){
 const original={name:clean(person.name),staffRef:clean(person.staffRef)};
 if(body.registeredStaffId){const p=await byId(db,email,body.registeredStaffId);if(p.archived&&!(before&&same(before,p)))throw error('This staff member is archived. Choose an active staff member.');if(before&&!same(before,p)&&!(same(before,original)))throw error('Link the existing staff folder before changing its registered identity.');return {name:clean(p.name),staffRef:p.staffRef};}
 if(before&&same(before,original))return original;
 if(legacy&&await ledgerExists(db,email,original))return original;
 const list=await directory(db,email),code=original.staffRef,byCode=code?list.find(x=>norm(x.staffRef)===norm(code)):null,byName=list.filter(x=>!x.archived&&norm(x.name)===norm(original.name));
 if(byCode){if(norm(byCode.name)!==norm(original.name))throw error('That Staff ID belongs to a different staff member. Select the correct registered staff.');if(byCode.archived)throw error('This staff member is archived. Choose an active staff member.');return {name:clean(byCode.name),staffRef:byCode.staffRef};}
 if(byName.length>1)throw error('More than one staff member has this name. Select their exact Staff ID.');
 if(byName.length===1){if(code)throw error('Use the registered Staff ID for this member, or link the old staff folder.');return {name:clean(byName[0].name),staffRef:byName[0].staffRef};}
 return original; // Preserve genuinely unregistered historical/contract labour entries.
}
module.exports={clean,norm,same,directory,byId,resolve,ledgerExists,error};
