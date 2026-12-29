(() => {
    'use strict';
    if (!/\bResultForgeAndroid\//.test(navigator.userAgent)) return;
    document.documentElement.classList.add('rf-android-app');
    // Newer Android WebViews historically scale every CSS font by the OS
    // preference. Opt into fixed-size CSS text; retain normal pinch zoom.
    // Older engines ignore the meta tag and still get compact app CSS.
    const textScale = document.createElement('meta');
    textScale.name = 'text-scale';
    textScale.content = 'scale';
    document.head.appendChild(textScale);
    let port = null, counter = 0, queue = Promise.resolve();
    const pending = new Map(), blobs = new Map();
    window.addEventListener('message', event => {
        if (event.data !== 'resultforge-native-v1' || event.ports.length !== 1) return;
        if (port) port.close();
        port = event.ports[0];
        port.onmessage = ({data}) => {
            let reply; try { reply = JSON.parse(data); } catch { return; }
            const req = pending.get(reply.id); if (!req) return;
            pending.delete(reply.id); clearTimeout(req.timer);
            reply.ok ? req.resolve() : req.reject(Error(reply.error || 'App action failed.'));
        };
    });
    function call(type, fields = {}) {
        if (!port) return Promise.reject(Error('The app is still connecting. Please try again.'));
        return new Promise((resolve, reject) => {
            const id = String(++counter);
            const timer = setTimeout(() => { pending.delete(id); reject(Error('App action timed out. Retry.')); }, 30000);
            pending.set(id,{resolve,reject,timer});
            try { port.postMessage(JSON.stringify({id,type,...fields})); }
            catch (e) { clearTimeout(timer);pending.delete(id);reject(e); }
        });
    }
    const show = e => alert(e?.message || 'App action failed. Please try again.');
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = object => { const url = create(object); if(object instanceof Blob)blobs.set(url,object);return url; };
    URL.revokeObjectURL = url => { blobs.delete(url);revoke(url); };
    const read = blob => new Promise((resolve,reject) => {
        const r = new FileReader();r.onload=()=>resolve(r.result.split(',')[1]||'');r.onerror=()=>reject(r.error);r.readAsDataURL(blob);
    });
    function download(url,name) {
        // Capture before the website revokes the object URL.
        const source = blobs.has(url)?Promise.resolve(blobs.get(url)):fetch(url).then(r=>{if(!r.ok)throw Error('File unavailable.');return r.blob();});
        queue=queue.catch(()=>{}).then(async()=>{
            let begun=false;
            try{
                const blob=await source;
                await call('export-begin',{name:name||'ResultForge-download',mime:blob.type||'application/octet-stream',size:blob.size});begun=true;
                for(let offset=0;offset<blob.size;offset+=192*1024){
                    await call('export-chunk',{data:await read(blob.slice(offset,offset+192*1024))});
                }
                await call('export-end');
            }catch(e){if(begun)await call('export-cancel').catch(()=>{});show(e);}
        });
        return queue;
    }
    window.RFAndroidDownload=download;
    function isBlobDownload(anchor){
        return anchor?.hasAttribute('download') && /^(blob:|data:)/.test(anchor.href);
    }
    const click=HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click=function(){
        if(isBlobDownload(this))return void download(this.href,this.download);
        return click.call(this);
    };
    document.addEventListener('click',event=>{
        const anchor=event.target.closest?.('a[download]');
        if(isBlobDownload(anchor)){event.preventDefault();download(anchor.href,anchor.download);}
    },true);
    window.print=()=>{call('print',{popup:false}).catch(show);};
    const open=window.open.bind(window);
    window.open=function(...args){
        const child=open(...args);
        if(child){
            const install=()=>{try{child.print=()=>{setTimeout(()=>call('print',{popup:true}).catch(show),250);};}catch{}};
            install();try{child.addEventListener('load',install);}catch{}
        }
        return child;
    };
    const visible=el=>el&&!el.hidden&&el.getClientRects().length>0;
    window.RFAndroidBack=()=>{
        const dlg=[...document.querySelectorAll('dialog[open]')].pop();
        if(dlg){if(typeof dlg.requestClose==='function')dlg.requestClose();else dlg.close();return true;}
        if(document.getElementById('mainAppWrapper')?.classList.contains('drawer-open')){
            const close=document.getElementById('closeNav');if(visible(close)){close.click();return true;}
        }
        for(const id of ['reportBack','extraFeeClose']){
            const btn=document.getElementById(id);if(visible(btn)&&!btn.disabled){btn.click();return true;}
        }
        return false;
    };
})();
