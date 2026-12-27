(()=>{
'use strict';
const meta=n=>document.querySelector('meta[name="'+n+'"]')?.content||'';
const prefix=meta('rf-brand-prefix'),slug=meta('rf-brand-slug'),name=meta('rf-brand-name'),logo=meta('rf-brand-logo');
if(!name)return;
const route=path=>prefix&&typeof path==='string'&&path.startsWith('/')&&!path.startsWith('//')&&!path.startsWith(prefix+'/')?prefix+path:path;
window.rfBrand={name,logo,slug,route,path:location.pathname.slice(prefix.length)};
const native=window.fetch.bind(window);
window.fetch=(input,options)=>{
 if(typeof input==='string'){const u=new URL(input,location.origin);if(u.origin===location.origin&&u.pathname.startsWith('/api/'))input=route(u.pathname+u.search);}
 return native(input,options);
};
document.addEventListener('click',async e=>{const button=e.target.closest('.rf-brand-share');if(!button)return;const url=new URL(button.dataset.apkLink,location.origin).href,status=button.closest('.rf-brand-app-card').querySelector('.rf-brand-share-status');try{if(navigator.share){await navigator.share({title:name+' Android app',url});status.textContent='';}else await navigator.clipboard.writeText(url),status.textContent='App link copied.';}catch(err){if(err.name!=='AbortError')status.textContent=url;}});
document.addEventListener('DOMContentLoaded',()=>{document.title=name+' | '+(location.pathname.endsWith('role-portal.html')?(new URLSearchParams(location.search).get('role')==='staff'?'Staff Portal':'Student Portal'):'School Portal');});
})();
