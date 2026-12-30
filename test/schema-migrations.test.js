'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{planInfo,ensureSchema,catalogMatches,CATALOG_QUERY}=require('../schema-migrations'),baseline=require('../schema-catalog-baseline.json');
test('schema digest uses the complete SQL plan; regenerate the catalog baseline after migration changes',async()=>{
 const a=await planInfo(),b=await planInfo();assert.equal(a.digest,b.digest);assert.equal(a.digest,baseline.digest,'Regenerate baseline from a disposable migrated database after schema changes');assert(a.tables.includes('users'));assert(a.tables.includes('portal_notices'));assert(a.tables.includes('rf_school_branding'));assert(a.statements>100);
 const c=await planInfo(async db=>db.query('CREATE TABLE IF NOT EXISTS sample(id int)'));const d=await planInfo(async db=>db.query('CREATE TABLE IF NOT EXISTS sample(id text)'));assert.notEqual(c.digest,d.digest);
});
test('catalog check needs all expected definitions but permits known legacy timestamp and existing extra indexes',()=>{
 const legacy=[{kind:'column',object_name:'password_resets.expires_at',signature:'timestamp without time zone|true'}];
 const expected=[{kind:'column',object_name:'password_resets.expires_at',signature:'timestamp with time zone|true'}];assert(catalogMatches(legacy,expected));assert(!catalogMatches([],expected));
});
test('unchanged verified catalog skips DDL; missing definition runs normal migration; changed signature forces migration',async()=>{
 const plan=async db=>db.query('CREATE TABLE IF NOT EXISTS sample(id int)');
 const digest=(await planInfo(plan)).digest,entry={kind:'table',object_name:'sample',signature:'r'};
 let actual=[],queries=[];
 const pool={connect:async()=>({query:async(sql)=>{queries.push(sql);if(sql===CATALOG_QUERY)return {rows:actual};if(sql.startsWith('SELECT relname'))return {rows:[]};return {rows:[],rowCount:0};},release(){}})};
 const opts={catalogBaseline:{digest,entries:[entry]}};
 assert.equal((await ensureSchema(pool,plan,opts)).changed,true);assert(queries.some(x=>x.includes('CREATE TABLE IF NOT EXISTS sample')));
 actual=[entry];queries=[];assert.equal((await ensureSchema(pool,plan,opts)).changed,false);assert(!queries.some(x=>x.includes('CREATE TABLE IF NOT EXISTS sample')));
 queries=[];assert.equal((await ensureSchema(pool,plan,{catalogBaseline:{digest:'wrong',entries:[entry]}})).changed,true);
});
