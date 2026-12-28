'use strict';
const access=require('./platform-access');
const builder=require('./apk-builder');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const schema=`
CREATE TABLE IF NOT EXISTS rf_school_branding(
 user_email text PRIMARY KEY, enabled boolean NOT NULL DEFAULT false,
 slug text NOT NULL UNIQUE, display_name text NOT NULL,
 primary_color text NOT NULL, accent_color text NOT NULL,
 custom_domain text UNIQUE, logo text, apk_download_url text, apk_version text, updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE rf_school_branding ADD COLUMN IF NOT EXISTS apk_download_url text;
ALTER TABLE rf_school_branding ADD COLUMN IF NOT EXISTS apk_version text;
`;
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const slugOK=s=>typeof s==='string'&&/^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/.test(s)&&!['admin','api','www','mail','platform-control','resultforge','demo'].includes(s);
const domainOK=s=>typeof s==='string'&&s.length<=253&&/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/.test(s)&&!s.endsWith('.onrender.com')&&!s.endsWith('.localhost')&&!s.endsWith('.invalid')&&!s.endsWith('.test');
const colorOK=s=>typeof s==='string'&&/^#[0-9a-f]{6}$/i.test(s);
const escape=s=>String(s).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const select='SELECT b.user_email,b.enabled,b.slug,b.display_name,b.primary_color,b.accent_color,b.custom_domain,b.logo,b.apk_download_url,b.apk_version,(SELECT id FROM users WHERE lower(email)=b.user_email) AS school_id,'+builder.metadataSQL('b')+' AS generated_apk FROM rf_school_branding b';
const publicBrand=r=>r?{enabled:r.enabled,slug:r.slug,display_name:r.display_name,primary_color:r.primary_color,accent_color:r.accent_color,custom_domain:r.custom_domain,has_logo:!!r.logo,apk_download_url:r.apk_download_url,apk_version:r.apk_version}:null;
async function settings(db,email){return publicBrand((await db.query(select+' WHERE user_email=$1',[email])).rows[0]);}
function validLogo(value){
 if(value===null)return null;
 if(typeof value!=='string'||value.length>350000)throw fail('Logo must be PNG or JPEG, maximum 250 KB.');
 const m=value.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/);if(!m)throw fail('Upload a PNG or JPEG image.');
 const buf=Buffer.from(m[2],'base64');if(buf.length>250*1024)throw fail('Logo must be maximum 250 KB.');
 if(m[1]==='png'){if(buf.length<33||!buf.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||buf.toString('ascii',12,16)!=='IHDR'||buf.readUInt32BE(16)>2048||buf.readUInt32BE(20)>2048||!buf.readUInt32BE(16)||!buf.readUInt32BE(20))throw fail('Invalid PNG or image larger than 2048 pixels.');}
 else {try{const img=require('jpeg-js').decode(buf,{maxResolutionInMP:4,maxMemoryUsageInMB:32});if(img.width>2048||img.height>2048)throw Error();}catch{throw fail('Invalid JPEG or image larger than 2048 pixels.');}}
 return value;
}
// The builder publishes an APK plus a small release descriptor. Binding the
// descriptor to the immutable school ID prevents a later slug reuse from
// exposing a deleted school's installer. No signing keys are in this folder.
function hostedRelease(r){
 if(!r||!slugOK(r.slug)||!Number.isSafeInteger(Number(r.school_id)))return null;
 try{
  const base=path.join(__dirname,'android','releases','branded',r.slug),info=JSON.parse(fs.readFileSync(base+'.json','utf8'));
  const file=base+'.apk';
  if(info.schoolId!==Number(r.school_id)||info.slug!==r.slug||info.packageId!=='com.resultforge.school.s'+r.school_id||!/^\d{1,5}(?:\.\d{1,5}){1,3}$/.test(info.version)||! /^[a-f0-9]{64}$/.test(info.sha256)||!fs.statSync(file).isFile())return null;
  return {file,version:info.version,sha256:info.sha256};
 }catch{return null;}
}
function release(r){
 const generated=r?.generated_apk;if(generated?.has_apk&&Number(generated.school_id)===Number(r.school_id)&&generated.version&&generated.sha256)return {kind:'generated',version:generated.version,sha256:generated.sha256};
 const hosted=hostedRelease(r);if(hosted)return {kind:'hosted',...hosted};
 if(r?.apk_download_url){try{return {kind:'external',url:apkURL(r.apk_download_url),version:r.apk_version||'0.0.0'};}catch{}}
 return null;
}
function ownerSummary(s){
 if(!s.branding)return s;
 const r=release({...s.branding,school_id:s.id});
 s.branding={...s.branding,apk_ready:!!r,apk_hosted:!!r&&r.kind!=='external',apk_builder_ready:builder.ready(),published_apk_version:r?.version||null,apk_update_pending:!!(s.branding.enabled&&s.access_status==='active'&&builder.updateStatus(s.branding.generated_apk).pending)};
 return s;
}
function apkURL(raw){
 if(raw===null||raw==='')return null;
 if(typeof raw!=='string'||raw.length>2048||/[\x00-\x20\x7f]/.test(raw))throw fail('Enter a public HTTPS download URL for the signed school APK.');
 let u;try{u=new URL(raw);}catch{throw fail('Enter a valid HTTPS APK download URL.');}
 if(u.protocol!=='https:'||u.username||u.password||!u.hostname.includes('.')||u.hash||u.hostname==='result-forge.onrender.com'||/\/download\/(?:android|resultforge)\.apk\/?$/i.test(u.pathname))throw fail('Use the hosted school APK URL, not the share link or the generic VidyaAxis installer.');
 return u.href;
}
function apkVersion(raw){if(raw===null||raw==='')return null;if(typeof raw!=='string'||!/^\d{1,5}(?:\.\d{1,5}){1,3}$/.test(raw))throw fail('Enter a version such as 1.0.0 or leave it blank.');return raw;}
async function save(pool,b){
 const {email,schoolId,enabled,slug,displayName,primaryColor,accentColor}=b||{},domain=String(b?.customDomain||'').trim().toLowerCase()||null;
 if(typeof enabled!=='boolean'||!slugOK(slug)||typeof displayName!=='string'||!displayName.trim()||displayName.trim().length>100||/[\x00-\x1f\x7f]/.test(displayName)||!colorOK(primaryColor)||!colorOK(accentColor)||domain&&!domainOK(domain))throw fail('Enter a school name, unique lowercase URL slug, valid colors and optional domain without https:// or a path.');
 const logo=b.logo===undefined?undefined:validLogo(b.logo);
 const apk=b.apkDownloadUrl===undefined?undefined:apkURL(b.apkDownloadUrl),version=b.apkVersion===undefined?undefined:apkVersion(b.apkVersion);
 try{return await access.txn(pool,async c=>{const school=await access.target(c,email,schoolId);
 const old=(await c.query(select+' WHERE user_email=$1',[school])).rows[0];
 if(old&&old.slug!==slug)throw fail('The school link is permanent. Keep its saved URL slug.');
 await c.query(`INSERT INTO rf_school_branding(user_email,enabled,slug,display_name,primary_color,accent_color,custom_domain,logo,apk_download_url,apk_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
 ON CONFLICT(user_email) DO UPDATE SET enabled=excluded.enabled,display_name=excluded.display_name,primary_color=excluded.primary_color,accent_color=excluded.accent_color,custom_domain=excluded.custom_domain,logo=excluded.logo,apk_download_url=excluded.apk_download_url,apk_version=excluded.apk_version,updated_at=now()`,[school,enabled,slug,displayName.trim(),primaryColor,accentColor,domain,logo===undefined?old?.logo||null:logo,apk===undefined?old?.apk_download_url||null:apk,(apk===null?null:version===undefined?old?.apk_version||null:version)]);
 await c.query('INSERT INTO rf_school_access_history(user_email,action,details) VALUES($1,$2,$3)',[school,'branding',enabled?'White Label branding enabled or updated':'White Label branding disabled']);
 return {ok:true,branding:await settings(c,school)};});}catch(e){if(e.code==='23505')throw fail('This school link or domain is already assigned to another school.',409);throw e;}
}
const publicPath=r=>'/school/'+r.slug;
function middleware(pool,ready){
 return async(req,res,next)=>{
  const raw=req.url,match=raw.match(/^\/school\/([a-z0-9-]{1,48})(?=\/|\?|$)/),host=String(req.get('host')||'').toLowerCase().split(':')[0].replace(/\.$/,'');
  // The usual Render host and local test host incur no lookup for ordinary requests.
  if(!match&&(!host||host==='localhost'||host==='127.0.0.1'||host.endsWith('.onrender.com')))return next();
  try{
   await ready();
   // Resolve only the exact configured host, never forwarded host headers.
   const byHost=!host||host==='localhost'||host==='127.0.0.1'||host.endsWith('.onrender.com')?null:(await pool.query(select+' WHERE custom_domain=$1',[host])).rows[0];
   const r=match?(await pool.query(select+' WHERE slug=$1',[match[1]])).rows[0]:byHost;
   if(!r){if(match)return res.status(404).send('School portal not found.');return next();}
   if(!r.enabled||(byHost&&byHost.user_email!==r.user_email))return res.status(404).send('School portal is not available.');
   if(match){const rest=raw.slice(match[0].length);if(!rest||rest[0]==='?')return res.redirect(302,publicPath(r)+'/'+rest);req.url=rest;}
   req.schoolBrand=r;req.brandPrefix=match?publicPath(r):'';
   // Branded portals are existing-school entry points, not owner/signup routes.
   if(/^\/(?:platform-control|api\/platform-control|api\/auth\/signup)(?:\/|\?|$)/i.test(req.url))return res.status(404).json({error:'Not available on this school portal.'});
   res.set('Cache-Control','no-store');next();
  }catch(e){console.error('Brand lookup failed',e.code||e.message);res.status(503).send('School portal temporarily unavailable.');}
 };
}
function assertSchool(req,email){if(req.schoolBrand&&req.schoolBrand.user_email!==email)throw fail('Sign in with an account belonging to this school.',401);}
function render(html,req){
 const r=req.schoolBrand;if(!r)return html;
 const prefix=req.brandPrefix||'',name=escape(r.display_name),logo=prefix+'/brand-logo';
 const apk=!!release(r),download=prefix+'/download/android.apk';
 const apkCard=apk?'<div class="rf-brand-app-card no-print"><strong>School Android app</strong><a class="rf-brand-apk-link" href="'+download+'" target="_blank" rel="noopener noreferrer">Download Android App (APK)</a><button type="button" class="rf-brand-share" data-apk-link="'+download+'">Share app link</button><small class="rf-brand-share-status" role="status"></small></div>':'';
 return html.replace('<head>',()=>'<head><base href="/"><meta name="rf-brand-prefix" content="'+escape(prefix)+'"><meta name="rf-brand-slug" content="'+escape(r.slug)+'"><meta name="rf-brand-name" content="'+name+'"><meta name="rf-brand-logo" content="'+logo+'"><link rel="manifest" href="'+prefix+'/brand-manifest.json"><meta name="theme-color" content="'+r.primary_color+'"><script src="/school-brand-ui.js?v=3"></script>')
 .replace(/<title>(?:ResultForge|VidyaAxis)/g,()=>'<title>'+name)
 .replace(/(?:Result<span>Forge|Vidya<span>Axis)<\/span>/g,()=>name)
 .replace(/<strong>(?:ResultForge|VidyaAxis)<\/strong>/g,()=>'<strong>'+name+'</strong>')
 .replace(/(?:src|href)="\/?school-mark\.svg"/g,m=>m.split('=')[0]+'="'+logo+'"')
 .replace(/href="\/(\?portal=admin|role-portal\.html\?role=(?:staff|student))"/g,(_,p)=>'href="'+prefix+'/'+p+'"')
 .replace('<body','<body data-white-label="true"')
 .replace(/class="rf-apk-download (rf-(?:login|sidebar)-download)" href="\/download\/resultforge\.apk" download="ResultForge\.apk"/g,(_,cls)=>apk?'class="rf-apk-download rf-brand-apk '+cls+'" href="'+download+'" target="_blank" rel="noopener noreferrer"':'class="rf-apk-download '+cls+'" href="#" hidden')
 .replace('<div id="rpProfile" class="rf-profile-grid">',()=>apkCard+'<div id="rpProfile" class="rf-profile-grid">')
 .replace('<div id="rpStaffProfile" class="rf-profile-grid">',()=>apkCard+'<div id="rpStaffProfile" class="rf-profile-grid">')
 .replace('<p id="rpAuthMessage"',()=>apkCard+'<p id="rpAuthMessage"')
 .replace(/(<header class="page-title"><div><h2 id="rfAccountSettingsTitle"[^]*?<\/header>)/,(_,header)=>header+apkCard)
 .replace('</head>','<style>:root{--brand-primary:'+r.primary_color+';--brand-accent:'+r.accent_color+';--action:var(--brand-primary);--action-ink:var(--brand-primary)}'+
 'body[data-white-label] .hrn-logo,body[data-white-label] #demoLoginBtn,body[data-white-label] .login-divider,body[data-white-label] #showSignUpBtn,body[data-white-label] #signUpView,body[data-white-label] .rf-apk-download:not(.rf-brand-apk){display:none!important}'+
 'body[data-white-label] .rf-brand-app-card{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:16px 0;padding:14px;border:1px solid #dce6f4;border-radius:14px;background:var(--paper,#fff)}body[data-white-label] .rf-brand-app-card strong{width:100%}body[data-white-label] .rf-brand-app-card a,body[data-white-label] .rf-brand-app-card button{padding:10px 12px;border-radius:8px;background:var(--brand-primary);color:white;border:0;text-decoration:none;font:inherit;font-weight:700;cursor:pointer}body[data-white-label] .rf-brand-app-card small{width:100%;overflow-wrap:anywhere}'+
 'body[data-white-label] #loginForm>p:has(#showSignUpBtn){display:none!important}'+
 'body[data-white-label] .rf-brand,body[data-white-label] .rp-brand{white-space:normal!important;overflow-wrap:anywhere;min-width:0;line-height:1.15}'+
 'body[data-white-label] .rf-brand img,body[data-white-label] .rp-brand img{object-fit:contain;background:white;border-radius:10px;flex-shrink:0}'+
 'body[data-white-label] #authWrapper .welcome-panel,body[data-white-label] #portalNav,body[data-white-label] .rf-member-top,body[data-white-label] .rf-member-hero,body[data-white-label] .student-hero,body[data-white-label] #rfAppHub .rf-app-hero{background:linear-gradient(130deg,var(--brand-primary),var(--brand-accent))!important}'+
 'body[data-white-label] #authWrapper .btn-primary,body[data-white-label] .form-section .btn-primary:not(:disabled),body[data-white-label] #authWrapper .rf-role-pick [aria-current=page],body[data-white-label] #portalNav .active-nav{background:var(--brand-primary)!important;color:white!important}'+
 'body[data-white-label] .rf-app-tab.current,body[data-white-label] #rpAppNav button[aria-current=page]{color:var(--brand-primary)!important}</style></head>');
}
function logo(req,res){const r=req.schoolBrand;if(!r)return res.sendStatus(404);if(!r.logo)return res.sendFile(require('path').join(__dirname,'school-mark.svg'));const [,mime,data]=r.logo.match(/^data:image\/(png|jpeg);base64,(.*)$/);res.set('X-Content-Type-Options','nosniff').type('image/'+mime).send(Buffer.from(data,'base64'));}
function manifest(req,res){const r=req.schoolBrand;if(!r)return res.sendStatus(404);const prefix=req.brandPrefix||'';res.type('application/manifest+json').json({id:prefix+'/',name:r.display_name,short_name:r.display_name.slice(0,32),start_url:prefix+'/',scope:prefix+'/',display:'standalone',background_color:'#ffffff',theme_color:r.primary_color,icons:[{src:prefix+'/brand-logo',sizes:'any',type:r.logo?.startsWith('data:image/png')?'image/png':r.logo?'image/jpeg':'image/svg+xml',purpose:'any'}]});}
async function download(req,res,pool){
 const r=req.schoolBrand,app=r&&release(r);if(!app)return res.status(404).send('This school has not published its Android app yet.');
 res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});
 if(app.kind==='external')return res.redirect(302,app.url);
 let bytes;try{if(app.kind==='generated'){const r0=(await pool.query('SELECT apk FROM rf_school_apk_builds WHERE user_email=$1 AND school_id=$2 AND sha256=$3',[r.user_email,r.school_id,app.sha256])).rows[0];bytes=r0?.apk;}else bytes=fs.readFileSync(app.file);}catch{return res.status(503).send('School app unavailable. Try again.');}
 if(!bytes||crypto.createHash('sha256').update(bytes).digest('hex')!==app.sha256)return res.status(503).send('School app release could not be verified.');
 const filename=r.display_name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,80)||r.slug;
 res.attachment(filename+'.apk').type('application/vnd.android.package-archive').send(bytes);
}
module.exports={schema,settings,save,middleware,assertSchool,render,logo,manifest,download,release,ownerSummary,hostedRelease};
