/* Cash-basis analytics: reusable pure calculations plus interactive browser view. */
(function(root){
    'use strict';
    const clean=value=>String(value||'').normalize('NFC').trim().replace(/\s+/gu,' ');
    const norm=value=>clean(value).toLowerCase();
    const pad=n=>String(n).padStart(2,'0');
    const iso=(y,m,d)=>String(y).padStart(4,'0')+'-'+pad(m)+'-'+pad(d);
    const monthLength=(y,m)=>new Date(Date.UTC(y,m,0)).getUTCDate();
    const dateLabel=(date,monthOnly=false)=>new Date(date+'T00:00:00Z').toLocaleDateString('en-IN',{timeZone:'UTC',...(monthOnly?{month:'short',year:'numeric'}:{day:'numeric',month:'short',year:'numeric'})});
    const rupees=cents=>(cents/100).toLocaleString('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:cents%100===0?0:2,maximumFractionDigits:2});
    const percent=(n,d)=>d?100*n/d:null;
    const amountText=n=>n===null?'—':n.toLocaleString('en-IN',{maximumFractionDigits:1})+'%';
    const fixedModes=['Cash','UPI','Bank Transfer','Cheque','Card','Other'];
    function range(type,month,year,yearType){
        if(type==='monthly'){
            if(!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month))return null;
            const [y,m]=month.split('-').map(Number),last=monthLength(y,m);
            return {from:iso(y,m,1),to:iso(y,m,last),buckets:Array.from({length:last},(_,i)=>({id:iso(y,m,i+1),label:String(i+1),full:dateLabel(iso(y,m,i+1))}))};
        }
        const y=Number(year);if(!Number.isInteger(y)||y<1000||y>9998)return null;
        const first=yearType==='academic'?(typeof window==='undefined'?4:window.rfCalendar.month):1;
        const b=Array.from({length:12},(_,i)=>{
            const n=first+i,yy=y+Math.floor((n-1)/12),mm=(n-1)%12+1,start=iso(yy,mm,1);
            return {id:start.slice(0,7),label:new Date(start+'T00:00:00Z').toLocaleDateString('en-IN',{month:'short',timeZone:'UTC'}),full:dateLabel(start,true)};
        });
        const last=b[11].id.split('-').map(Number);
        return {from:b[0].id+'-01',to:iso(last[0],last[1],monthLength(...last)),buckets:b};
    }
    function sector(row){
        if(row.source==='fee')return {key:'fee',label:'Student fees',kind:'fee'};
        if(row.source==='transport')return {key:'transport',label:'Transportation fees',kind:'fee'};
        if(row.source==='uniform'||row.source==='exam'||row.source==='material')return {key:row.source,label:({uniform:'Uniform fees',exam:'Examination fees',material:'Material fees'})[row.source],kind:'fee'};
        if(row.direction==='in'){
            if(['refund','advance-refund'].includes(row.payKind))return {key:'refund',label:'Staff salary / advance refunds',kind:'refund'};
            const label=clean(row.purpose)||'Other receipts';
            return {key:'income:'+norm(label),label,kind:'other'};
        }
        if(row.payKind==='advance')return {key:'advance',label:'Staff advances',kind:'payroll'};
        if(row.payKind==='salary')return {key:'salary',label:'Staff salary payments',kind:'payroll'};
        const category=clean(row.expenseCategory),label=category&&norm(category)!=='expenses'?category:clean(row.purpose)||'General expenses';
        return {key:'expense:'+norm(label),label,kind:'expense'};
    }
    function summarize(rows,buckets,selected=null){
        const trend=buckets.map(b=>({...b,income:0,expenses:0,count:0})),bucketMap=new Map(trend.map(b=>[b.id,b]));
        const income=new Map(),expenses=new Map(),paymentModes=new Map(fixedModes.map(mode=>[mode,{label:mode,income:0,expenses:0,count:0}]));
        const sum={income:0,expenses:0,inCount:0,outCount:0};
        for(const r of rows){
            const b=bucketMap.get(r.date)||bucketMap.get(r.date.slice(0,7));if(!b||!['in','out'].includes(r.direction))continue;
            const value=Math.round(Number(r.amount)*100),count=Number(r.count)||0;
            if(!Number.isSafeInteger(value)||value<=0||!Number.isSafeInteger(count)||count<1)continue;
            const field=r.direction==='in'?'income':'expenses';
            b[field]+=value;b.count+=count;
            if(selected&&b.id!==selected)continue;
            sum[field]+=value;sum[r.direction==='in'?'inCount':'outCount']+=count;
            const info=sector(r),map=field==='income'?income:expenses;
            if(!map.has(info.key))map.set(info.key,{...info,amount:0,count:0});
            const item=map.get(info.key);item.amount+=value;item.count+=count;
            const mode=fixedModes.find(m=>norm(m)===norm(r.mode))||'Other',mv=paymentModes.get(mode);
            mv[field]+=value;mv.count+=count;
        }
        const ranked=map=>[...map.values()].sort((a,b)=>b.amount-a.amount||a.label.localeCompare(b.label));
        return {...sum,net:sum.income-sum.expenses,margin:percent(sum.income-sum.expenses,sum.income),incomeSectors:ranked(income),expenseSectors:ranked(expenses),modes:[...paymentModes.values()],trend:trend.map(b=>({...b,net:b.income-b.expenses}))};
    }
    function ideas(data){
        const list=[];
        if(!data.inCount&&!data.outCount)return [{title:'Start with recorded cash flow',text:'No transactions in this period. Add receipts in Fee Management and payments in Daily Reports & Entry to get meaningful suggestions.'}];
        if(data.net<0)list.push({title:'Close the cash shortfall',text:'Payments exceed receipts by '+rupees(-data.net)+'. To break even, collect that much extra or reduce future spending by that amount in combination. Review unpaid fee balances in Fee Management; avoid recording receipts twice.'});
        else if(data.net>0)list.push({title:'Preserve the current surplus',text:'You have a cash surplus of '+rupees(data.net)+'. Keep a portion for upcoming salaries, bills and refunds before committing to extra expenses.'});
        else list.push({title:'Build a small cash cushion',text:'Receipts and payments are equal. Plan for upcoming wages and essential bills before discretionary purchases.'});
        const biggest=data.expenseSectors[0];
        if(biggest)list.push({title:'Review '+biggest.label,text:biggest.label+' accounts for '+amountText(percent(biggest.amount,data.expenses))+' of spending ('+rupees(biggest.amount)+'). '+(biggest.kind==='payroll'?'Check schedules, advances and duplicate payments; honor agreed wages.':'Review receipts, compare quotes and avoid unnecessary repeat purchases.')});
        const discretionary=data.expenseSectors.find(x=>x.kind==='expense');
        if(discretionary)list.push({title:'Try a spending target',text:'If avoidable spending in '+discretionary.label+' drops by 10%, the illustrative saving is '+rupees(Math.round(discretionary.amount*.1))+'. Check which costs are essential before cutting.'});
        const fees=data.incomeSectors.find(x=>x.key==='fee');
        if(fees)list.push({title:'Keep fee collections on schedule',text:'Student fees contributed '+rupees(fees.amount)+' ('+amountText(percent(fees.amount,data.income))+' of receipts). Review actual outstanding balances and send timely reminders; do not treat unpaid amounts as cash already received.'});
        else list.push({title:'Check fee collection records',text:'No student fee receipts are recorded in the selected period. Verify whether fees have actually been received and entered in Fee Management.'});
        const transport=data.incomeSectors.find(x=>x.key==='transport');
        if(transport)list.push({title:'Review transport collections by route',text:'Transportation receipts total '+rupees(transport.amount)+'. Compare actual route collections and vehicle costs in Transportation Fee and Daily Reports & Entry; follow up on genuine outstanding balances.'});
        const negative=data.trend.filter(b=>b.net<0).sort((a,b)=>a.net-b.net)[0];
        if(negative&&data.trend.length>1)list.push({title:'Inspect the largest shortfall period',text:negative.full+' had a net outflow of '+rupees(-negative.net)+'. Select that bar to see the expense sectors and review unusual payments.'});
        return list;
    }
    if(typeof module!=='undefined'&&module.exports){module.exports={range,summarize,sector,ideas,rupees};return;}
    const $=id=>document.getElementById(id),view=$('profitLossView');
    const el=(tag,txt='',cls='')=>{const n=document.createElement(tag);if(txt!==null)n.textContent=txt;if(cls)n.className=cls;return n;};
    let request=null,controller=null,account=null,type='monthly',period=null,rows=[],selected=null,loaded=false,signature='',chartMode='flow';
    const active=()=>!view.classList.contains('hidden');
    const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    function setMode(mode,doLoad=true){
        type=mode;$('plMonthly').setAttribute('aria-pressed',String(mode==='monthly'));$('plYearly').setAttribute('aria-pressed',String(mode==='yearly'));
        $('plMonthLabel').hidden=mode!=='monthly';$('plYearLabel').hidden=$('plYearTypeLabel').hidden=mode!=='yearly';
        if(doLoad)load();
    }
    function status(message,error=false){$('plStatus').hidden=!message;$('plStatus').textContent=message;$('plStatus').classList.toggle('pl-error',error);}
    async function load(silent=false){
        if(!request||!active()||(silent&&controller))return;
        const next=range(type,$('plMonth').value,$('plYear').value,$('plYearType').value);
        controller?.abort();controller=null;
        if(!next){loaded=false;$('plDashboard').hidden=true;status('Choose a valid month or year.',true);return;}
        const different=!period||next.from!==period.from||next.to!==period.to||next.buckets.length!==period.buckets.length;
        if(different){selected=null;signature='';}
        period=next;$('plRange').textContent=dateLabel(period.from)+' – '+dateLabel(period.to);
        if(!silent||different){loaded=false;$('plDashboard').hidden=true;status('Loading financial report…');}
        const current=controller=new AbortController(),timer=setTimeout(()=>current.abort(),25000);
        try{
            const res=await request('/api/profit-loss?'+new URLSearchParams({from:next.from,to:next.to}),{signal:current.signal,cache:'no-store'});
            const data=await res.json();if(controller!==current)return;
            if(!res.ok||!Array.isArray(data.rows)||data.from!==next.from||data.to!==next.to)throw Error(data.error||'Could not load financial report.');
            const hash=JSON.stringify(data.rows);
            if(!loaded||hash!==signature){signature=hash;rows=data.rows;loaded=true;render();}
            $('plDashboard').hidden=false;status('');
        }catch(e){if(controller===current){loaded=false;$('plDashboard').hidden=true;status('Could not load Loss & Profit. Tap Refresh to retry.',true);}}
        finally{clearTimeout(timer);if(controller===current)controller=null;}
    }
    function metric(id,text){$(id).textContent=text;}
    function chartDetail(b){
        const container=$('plChartDetail');container.replaceChildren();
        const title=el('strong',b?b.full:'Whole period');container.append(title);
        const t=b||summarize(rows,period.buckets);
        for(const [label,value,cls] of [['Income',t.income,'pl-positive'],['Expenses',t.expenses,'pl-negative'],[t.net<0?'Loss':'Net',t.net,t.net<0?'pl-negative':'pl-positive']]){
            const block=el('span',label+' ');block.append(el('b',rupees(value),cls));container.append(block);
        }
    }
    function chart(total){
        const netMode=chartMode==='net';
        const max=Math.max(1,...total.trend.flatMap(b=>netMode?[Math.abs(b.net)]:[b.income,b.expenses]));
        const raw=max/(netMode?2:4),step=10**Math.floor(Math.log10(raw)),nice=Math.max(1,Math.ceil(raw/step)*step),ceiling=nice*(netMode?2:4);
        $('plAxis').replaceChildren(...(netMode?[2,1,0,-1,-2]:[4,3,2,1,0]).map(i=>el('span',rupees(nice*i))));
        $('plLegend').replaceChildren(...(netMode?['Profit / surplus','Loss / shortfall']:['Income','Expenses']).map((label,i)=>{const span=el('span');span.append(el('i','','pl-key '+(i?'pl-out-key':'pl-in-key')),document.createTextNode(label));return span;}));
        $('plFlowChart').setAttribute('aria-pressed',String(!netMode));$('plNetChart').setAttribute('aria-pressed',String(netMode));
        const box=$('plTrend');box.classList.toggle('pl-net-chart',netMode);box.style.setProperty('--pl-count',total.trend.length);box.replaceChildren();
        for(const b of total.trend){
            const btn=el('button','','pl-bar-group');btn.type='button';btn.dataset.bucket=b.id;btn.setAttribute('aria-pressed',String(b.id===selected));
            btn.setAttribute('aria-label',b.full+' income '+rupees(b.income)+', expenses '+rupees(b.expenses)+', net '+rupees(b.net));
            const bars=el('span','','pl-bars');
            if(netMode){
                const top=el('span','','pl-net-positive'),bottom=el('span','','pl-net-negative');
                const bar=el('span','','pl-bar '+(b.net<0?'pl-payment-bar':'pl-receipt-bar'));
                bar.style.height=(b.net?Math.max(1,100*Math.abs(b.net)/ceiling):0)+'%';
                (b.net<0?bottom:top).append(bar);bars.append(top,bottom);
            }else for(const [value,cls] of [[b.income,'pl-receipt-bar'],[b.expenses,'pl-payment-bar']]){
                const bar=el('span','','pl-bar '+cls);bar.style.height=(value?Math.max(1,100*value/ceiling):0)+'%';bars.append(bar);
            }
            btn.append(bars,el('span',b.label,'pl-bar-label'));
            btn.addEventListener('mouseenter',()=>chartDetail(b));btn.addEventListener('focus',()=>chartDetail(b));
            btn.addEventListener('mouseleave',()=>chartDetail(total.trend.find(x=>x.id===selected)));btn.addEventListener('blur',()=>chartDetail(total.trend.find(x=>x.id===selected)));
            btn.onclick=()=>{selected=selected===b.id?null:b.id;renderScope(total);for(const n of box.children)n.setAttribute('aria-pressed',String(n.dataset.bucket===selected));chartDetail(total.trend.find(x=>x.id===selected));};
            box.append(btn);
        }
        chartDetail(total.trend.find(b=>b.id===selected));
    }
    function sectors(items,total,id,detailId,cls){
        const box=$(id),detail=$(detailId);box.replaceChildren();detail.textContent='';
        if(!items.length){box.append(el('p','No transactions in this section.','pl-muted'));return;}
        for(const item of items){
            const button=el('button','','pl-sector');button.type='button';button.setAttribute('aria-pressed','false');
            const heading=el('span','','pl-sector-heading');heading.append(el('span',item.label),el('b',rupees(item.amount)));
            const track=el('span','','pl-track'),fill=el('span','','pl-sector-fill '+cls);fill.style.width=(percent(item.amount,total)||0)+'%';track.append(fill);
            const sub=el('span',amountText(percent(item.amount,total))+' · '+item.count+' transaction'+(item.count===1?'':'s'),'pl-muted');
            button.append(heading,track,sub);
            const inspect=()=>{detail.textContent=item.label+': '+rupees(item.amount)+' ('+amountText(percent(item.amount,total))+') across '+item.count+' transaction'+(item.count===1?'':'s')+'.';};
            button.addEventListener('mouseenter',inspect);button.addEventListener('focus',inspect);button.onclick=()=>{for(const n of box.children)n.setAttribute('aria-pressed','false');button.setAttribute('aria-pressed','true');inspect();};
            box.append(button);
        }
    }
    function modes(data){
        const box=$('plModes'),detail=$('plModeDetail'),max=Math.max(1,...data.modes.flatMap(m=>[m.income,m.expenses]));box.replaceChildren();detail.textContent='';
        for(const m of data.modes){
            const button=el('button','','pl-mode');button.type='button';button.setAttribute('aria-pressed','false');button.append(el('strong',m.label));
            for(const [label,n,cls] of [['Got',m.income,'pl-receipt-bar'],['Gave',m.expenses,'pl-payment-bar']]){
                const line=el('span','','pl-mode-line'),track=el('span','','pl-track'),fill=el('span','','pl-sector-fill '+cls);fill.style.width=100*n/max+'%';track.append(fill);line.append(el('span',label),track,el('b',rupees(n)));button.append(line);
            }
            const inspect=()=>{detail.textContent=m.label+' — received '+rupees(m.income)+', paid '+rupees(m.expenses)+', net '+rupees(m.income-m.expenses)+'.';};
            button.addEventListener('mouseenter',inspect);button.addEventListener('focus',inspect);button.onclick=()=>{for(const n of box.children)n.setAttribute('aria-pressed','false');button.setAttribute('aria-pressed','true');inspect();};
            box.append(button);
        }
    }
    function renderScope(total){
        const scoped=selected?summarize(rows,period.buckets.filter(b=>b.id===selected)):total;
        const bucket=total.trend.find(b=>b.id===selected);
        $('plShowAll').disabled=!selected;
        metric('plScope',bucket?bucket.full+' · selected from graph':'Whole selected period');
        sectors(scoped.incomeSectors,scoped.income,'plIncomeSectors','plIncomeSectorDetail','pl-receipt-bar');
        sectors(scoped.expenseSectors,scoped.expenses,'plExpenseSectors','plExpenseSectorDetail','pl-payment-bar');
        modes(scoped);
        $('plIdeas').replaceChildren(...ideas(scoped).map((idea,i)=>{const card=el('article','','pl-idea');card.append(el('span',String(i+1).padStart(2,'0'),'pl-idea-number'),el('h4',idea.title),el('p',idea.text));return card;}));
    }
    function render(){
        const total=summarize(rows,period.buckets);
        metric('plIncome',rupees(total.income));metric('plExpenses',rupees(total.expenses));metric('plNet',rupees(Math.abs(total.net)));
        $('plNetCard').classList.toggle('pl-in',total.net>0);$('plNetCard').classList.toggle('pl-out',total.net<0);
        metric('plNetLabel',total.net>0?'Net profit / surplus':total.net<0?'Net loss / shortfall':'Net balance');
        metric('plNetNote',total.net>0?'Income exceeds expenses':total.net<0?'Expenses exceed income':'Income equals expenses');
        metric('plIncomeCount',total.inCount+' receipt'+(total.inCount===1?'':'s'));metric('plExpenseCount',total.outCount+' payment'+(total.outCount===1?'':'s'));
        metric('plMargin',amountText(total.margin));
        metric('plTrendTitle',type==='monthly'?'Daily cash flow':'Monthly cash flow');
        metric('plTrendHint','Hover, tap or use the keyboard to inspect '+(type==='monthly'?'a day':'a month')+'. Select one to filter sectors below.');
        chart(total);renderScope(total);
    }
    $('plMonthly').onclick=()=>setMode('monthly');$('plYearly').onclick=()=>setMode('yearly');
    for(const id of ['plMonth','plYear','plYearType'])$(id).addEventListener('change',()=>load());
    $('plRefresh').onclick=()=>load();
    $('plFlowChart').onclick=()=>{chartMode='flow';if(loaded)chart(summarize(rows,period.buckets));};
    $('plNetChart').onclick=()=>{chartMode='net';if(loaded)chart(summarize(rows,period.buckets));};
    $('plShowAll').onclick=()=>{selected=null;render();};
    root.openProfitLoss=apiFetch=>{
        request=apiFetch;const user=sessionStorage.getItem('currentUser');
        if(user!==account){account=user;const now=today();$('plMonth').value=now.slice(0,7);$('plYear').value=now.slice(0,4);$('plYearType').value='calendar';period=null;rows=[];selected=null;signature='';chartMode='flow';loaded=false;setMode('monthly',false);}
        load();
    };
    function refresh(){if(active()&&!document.hidden)load(true);}
    window.addEventListener('focus',refresh);window.addEventListener('resultForge:activity-updated',refresh);document.addEventListener('visibilitychange',refresh);setInterval(refresh,30000);
})(typeof window!=='undefined'?window:globalThis);
