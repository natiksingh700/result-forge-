'use strict';
// Test-only missing-row simulation for restore tests. A real cancellation
// creates an archive and must never be resurrected by a backup.
const assert=require('node:assert/strict'),{Pool}=require('pg');
module.exports=async function missingReceipt(email,table,id){
 assert.equal(process.env.RF_DISPOSABLE,'yes');
 assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
 assert(email.endsWith('@example.invalid'));
 assert(['fee_ledger_payments','transport_ledger_payments','extra_fee_payments'].includes(table));
 const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:false}),c=await pool.connect();
 try{await c.query('BEGIN');await c.query("SELECT set_config('app.audit_suppress','on',true)");assert.equal((await c.query('DELETE FROM '+table+' WHERE user_email=$1 AND id=$2',[email,id])).rowCount,1);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();await pool.end();}
};
