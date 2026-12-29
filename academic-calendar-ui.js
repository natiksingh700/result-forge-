(() => {
'use strict';
let startMonth=4,feeModes={};
const feeMode=(year,kind='school')=>{const pattern=kind==='transport'?/^transport:\d{4}$/:/^\d{4}$/;const key=Object.keys(feeModes).filter(x=>pattern.test(x)&&Number(x.slice(-4))<=Number(String(year).slice(0,4))).sort().at(-1);return key&&feeModes[key]==='annual'?'annual':'monthly';};
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const startYear=(date=today())=>Number(date.slice(0,4))-(Number(date.slice(5,7))<startMonth?1:0);
const months=year=>Array.from({length:12},(_,i)=>(Number(String(year).slice(0,4))+Math.floor((i+startMonth-1)/12))+'-'+String((i+startMonth-1)%12+1).padStart(2,'0'));
const startDate=year=>months(year)[0]+'-01';
const endDate=year=>new Date(Date.parse(startDate(Number(String(year).slice(0,4))+1)+'T00:00:00Z')-86400000).toISOString().slice(0,10);
const monthLabel=m=>new Date(Date.UTC(2020,m-1,1)).toLocaleDateString('en-IN',{month:'long',timeZone:'UTC'});
window.rfCalendar={set:(m,modes)=>{startMonth=Number(m)||4;if(modes!==undefined)feeModes=modes||{};},setFeeModes:m=>{feeModes=m||{};},feeMode,get month(){return startMonth;},startYear,months,startDate,endDate,monthLabel};
const range=()=>{const y=startYear(),m=months(y);return 'Current session: '+monthLabel(Number(m[0].slice(5)))+' '+m[0].slice(0,4)+' – '+monthLabel(Number(m[11].slice(5)))+' '+m[11].slice(0,4)+'. ';};
const $=id=>document.getElementById(id);
const api=async(method='GET',body)=>{const r=await fetch('/api/school-calendar',{method,cache:'no-store',headers:{Authorization:'Bearer '+sessionStorage.getItem('authToken'),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();if(!r.ok)throw Error(data.error||'Unable to load calendar.');return data;};
function render(state){const form=$('rfAcademicCalendarForm');if(!form)return;
 window.rfCalendar.set(state.startMonth,state.feeModes);form.elements.startMonth.value=String(state.startMonth);form.elements.startMonth.disabled=state.locked;form.elements.save.disabled=state.locked;
 $('rfAcademicCalendarStatus').textContent=range()+(state.locked?'Academic records already exist. Calendar locked to preserve historical fees, results and promotions.':'Set the academic session before adding students or financial records.');
}
window.loadSchoolCalendar=async()=>{if(!$('rfAcademicCalendarForm'))return;try{render(await api());}catch(e){$('rfAcademicCalendarStatus').textContent=e.message;}};
document.addEventListener('DOMContentLoaded',()=>{const form=$('rfAcademicCalendarForm');if(!form)return;
 form.elements.startMonth.replaceChildren(...Array.from({length:12},(_,i)=>new Option(monthLabel(i+1),String(i+1))));
 form.addEventListener('submit',async e=>{e.preventDefault();try{const data=await api('PUT',{startMonth:Number(form.elements.startMonth.value)});render(data);location.reload();}catch(e){$('rfAcademicCalendarStatus').textContent=e.message;}});
});
})();
