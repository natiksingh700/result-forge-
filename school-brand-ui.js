(()=>{
'use strict';
const meta=n=>document.querySelector('meta[name="'+n+'"]')?.content||'';
const prefix=meta('rf-brand-prefix'),name=meta('rf-brand-name'),logo=meta('rf-brand-logo');
if(!name)return;
const route=path=>prefix&&typeof path==='string'&&path.startsWith('/')&&!path.startsWith('//')&&!path.startsWith(prefix+'/')?prefix+path:path;
window.rfBrand={name,logo,route,path:location.pathname.slice(prefix.length)};
const native=window.fetch.bind(window);
window.fetch=(input,options)=>{
 if(typeof input==='string'){const u=new URL(input,location.origin);if(u.origin===location.origin&&u.pathname.startsWith('/api/'))input=route(u.pathname+u.search);}
 return native(input,options);
};
document.addEventListener('DOMContentLoaded',()=>{document.title=name+' | '+(location.pathname.endsWith('role-portal.html')?(new URLSearchParams(location.search).get('role')==='staff'?'Staff Portal':'Student Portal'):'School Portal');});
})();
