'use strict';
const crypto=require('node:crypto');
const valid=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value);
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const create=()=>crypto.randomBytes(32).toString('base64url');
const cookieName=(role,req)=>'rf_device_'+role+(req?.schoolBrand?'_brand_'+req.schoolBrand.slug.replace(/-/g,'_'):'');
const options={httpOnly:true,secure:process.env.RF_DISPOSABLE!=='yes',sameSite:'strict',path:'/'};
function read(req,role){const prefix=cookieName(role,req)+'=';const value=String(req.headers.cookie||'').split(/;\s*/).find(x=>x.startsWith(prefix))?.slice(prefix.length);return valid(value)?value:null;}
function set(res,role,value){res.cookie(cookieName(role,res.req),value,{...options,maxAge:365*24*60*60*1000});}
function clear(res,role){res.clearCookie(cookieName(role,res.req),options);}
module.exports={valid,hash,create,read,set,clear};
