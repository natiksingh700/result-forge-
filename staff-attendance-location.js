'use strict';
const crypto=require('node:crypto');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
function validPoint(p){return !!p&&typeof p==='object'&&!Array.isArray(p)&&Number.isFinite(p.latitude)&&Math.abs(p.latitude)<=90&&Number.isFinite(p.longitude)&&Math.abs(p.longitude)<=180;}
function validateConfig(p){if(!validPoint(p)||!Number.isInteger(p.radius)||p.radius<25||p.radius>500)throw fail('Enter valid school latitude, longitude and a radius of 25–500 metres.');if(p.verificationMode!==undefined&&!['strict','flexible'].includes(p.verificationMode))throw fail('Choose Strict or Flexible GPS verification.');const a=p.maxAccuracy;if(a!=null&&(!Number.isInteger(a)||a<25||a>500))throw fail('Choose a GPS accuracy limit of 25–500 metres.');return {latitude:p.latitude,longitude:p.longitude,radius:p.radius,...(p.verificationMode==='flexible'?{verificationMode:'flexible',...(a!=null?{maxAccuracy:a}:{})}:{})};}
const sameCoordinates=p=>validPoint(p)&&p.latitude===p.longitude;
function validateSetup(p){const c=validateConfig(p);if(sameCoordinates(c))throw fail('Latitude and longitude are identical. Copy both coordinates from the actual school map pin and try again.');return c;}
function distance(a,b){const rad=Math.PI/180,dlat=(a.latitude-b.latitude)*rad,dlon=(a.longitude-b.longitude)*rad;const h=Math.sin(dlat/2)**2+Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin(dlon/2)**2;return 6371000*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));}
// Strict retains its radius-based accuracy and full uncertainty circle. Flexible
// can explicitly configure a separate bounded accuracy allowance, but the GPS
// point must still lie inside the unchanged school attendance circle.
const accuracyLimit=c=>c.verificationMode==='flexible'?(c.maxAccuracy??c.radius):c.radius;
function checkLocation(config,p,now=Date.now()){
 if(!config)throw fail('The school has not configured its attendance location. Ask your school administrator.',409);
 const c=validateConfig(config);
 if(sameCoordinates(c))throw fail('School location needs correction. Ask your school administrator to save the actual map pin.',409);
 if(!validPoint(p)||!Number.isFinite(p.accuracy)||p.accuracy<=0||!Number.isFinite(p.timestamp)||p.timestamp<now-60000||p.timestamp>now+10000)throw fail('A fresh device location is required. Enable precise location and retry.',422);
 if(p.accuracy>accuracyLimit(c))throw Object.assign(fail('GPS accuracy is '+Math.ceil(p.accuracy)+' m; the GPS accuracy limit is '+accuracyLimit(c)+' m (approved campus radius '+c.radius+' m). Retry or request admin approval.',422),{code:'ATTENDANCE_LOCATION_RETRY'});
 const metres=distance(c,p);
 if(metres+(c.verificationMode==='flexible'?0:p.accuracy)>c.radius)throw Object.assign(fail('You are outside or near the school boundary: distance '+Math.round(metres)+' m, GPS accuracy '+Math.ceil(p.accuracy)+' m, approved radius '+c.radius+' m. Move toward the school centre or ask the administrator to check the saved campus pin and radius.',403),{code:'ATTENDANCE_LOCATION_RETRY'});
 return true;
}
// An uncertain reading may only create a request for supervised review. A
// clearly outside reading or stale/missing/implausible position never qualifies.
function checkReviewLocation(config,p,now=Date.now()){
 const c=validateSetup(config);
 if(!validPoint(p)||!Number.isFinite(p.accuracy)||p.accuracy<=0||p.accuracy>500||!Number.isFinite(p.timestamp)||p.timestamp<now-60000||p.timestamp>now+10000)throw fail('A recent GPS reading within 500 m accuracy is required for a review request.',422);
 const metres=distance(c,p);
 if(metres-p.accuracy>c.radius)throw fail('Your GPS reading is clearly outside the school area. Contact the administrator for supervised manual attendance.',403);
 if(p.accuracy<=accuracyLimit(c)&&metres+(c.verificationMode==='flexible'?0:p.accuracy)<=c.radius)throw fail('Your location is precise enough. Mark attendance normally.',409);
 return true;
}
// Challenge binds a recent on-site check to this authenticated staff session,
// school, punch phase and the approved campus coordinates. It carries no
// readable coordinates. Successful replay is idempotent at the attendance row.
function challenges(secret){
 const key=crypto.createHmac('sha256',secret).update('ResultForge attendance location v1').digest();
 function sign(context,issued,nonce){return crypto.createHmac('sha256',key).update(JSON.stringify([context,issued,nonce])).digest('base64url');}
 return {
  issue(context,now=Date.now()){const nonce=crypto.randomBytes(18).toString('base64url');return now+'.'+nonce+'.'+sign(context,now,nonce);},
  verify(value,context,now=Date.now()){
   const m=typeof value==='string'&&value.match(/^(\d{13})\.([A-Za-z0-9_-]{24})\.([A-Za-z0-9_-]{43})$/);
   if(!m)throw fail('Start a fresh on-site face check.',422);
   const issued=Number(m[1]),expected=sign(context,issued,m[2]);
   if(issued>now||now-issued>120000||!crypto.timingSafeEqual(Buffer.from(expected),Buffer.from(m[3])))throw fail('The on-site face check expired or changed. Start again at the school.',422);
   return true;
  }
 };
}
module.exports={validateConfig,validateSetup,sameCoordinates,distance,accuracyLimit,checkLocation,checkReviewLocation,challenges};
