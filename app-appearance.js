/* Native app appearance is a device preference, not school/account data. Apply
   before the first paint so sign-in, loading and role switches use one theme. */
(() => {
  'use strict';
  const root=document.documentElement;
  if(!root.classList.contains('rf-android-app'))return;
  const key='school_theme';
  const saved=()=>{try{return localStorage.getItem(key)}catch{return null}};
  const dark=()=>root.dataset.theme==='dark';
  const icon=(on)=>on?'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19"/></svg>':'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 14.5A9 9 0 0 1 9.5 3.2 9 9 0 1 0 20.8 14.5Z"/></svg>';
  const controls=new Set();
  function sync(){
    for(const b of controls){
      const on=dark(),label=on?'Switch to light mode':'Switch to dark mode';
      b.setAttribute('aria-label',label);b.setAttribute('title',label);b.setAttribute('aria-pressed',String(on));
      b.innerHTML=icon(on)+(b.dataset.label==='true'?'<span>'+(on?'Light mode':'Dark mode')+'</span>':'');
    }
  }
  function set(on){
    if(on)root.dataset.theme='dark';else delete root.dataset.theme;
    try{localStorage.setItem(key,on?'dark':'light')}catch{}
    sync();
  }
  function makeButton(label=false){
    const b=document.createElement('button');b.type='button';b.className='rf-appearance-toggle';
    b.dataset.label=String(label);controls.add(b);b.addEventListener('click',()=>set(!dark()));sync();return b;
  }
  // Keep the user's established light default unless they chose a mode.
  if(saved()==='dark')root.dataset.theme='dark';
  new MutationObserver(sync).observe(root,{attributes:true,attributeFilter:['data-theme']});
  window.RFAppTheme={makeButton,toggle:()=>set(!dark())};
  document.addEventListener('DOMContentLoaded',()=>{
    const panel=document.querySelector('#authWrapper .signin-panel');
    if(panel){const row=document.createElement('div');row.className='rf-appearance-login';row.append(makeButton(true));panel.prepend(row);}
    const memberNav=document.querySelector('#rpTop nav');
    if(memberNav)memberNav.prepend(makeButton());
  });
  window.addEventListener('storage',e=>{if(e.key===key){if(e.newValue==='dark')root.dataset.theme='dark';else delete root.dataset.theme;}});
})();
