(() => {
 'use strict';
 const $=id=>document.getElementById(id),months=[['April','04'],['May','05'],['June','06'],['July','07'],['August','08'],['September','09'],['October','10'],['November','11'],['December','12'],['January','01'],['February','02'],['March','03']];
 let generation=0;
 const providers={none:'Not selected',razorpay:'Razorpay',cashfree:'Cashfree',phonepe:'PhonePe Business',paytm:'Paytm Business',bank:'Bank merchant QR'};
 async function api(method='GET',body){
  const token=sessionStorage.getItem('authToken');if(!token)throw Error('Sign in again to open payment settings.');
  const r=await fetch('/api/payment-settings',{method,cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const result=await r.json();if(!r.ok)throw Error(result.error||'Payment settings unavailable.');return result;
 }
 function text(id,s){$(id).textContent=s;}
 function state(result){
  $('rfPaymentProvider').value=result.provider;
  $('rfPaymentProvider').disabled=!!result.demo;
  $('rfSavePaymentProvider').disabled=!!result.demo;
  text('rfPaymentConnection','Not connected — automatic QR & receipts disabled');
  text('rfPaymentStatus',result.demo?'Demo account: payment settings cannot be saved.':(result.provider==='none'?'Choose your school’s existing merchant service.':'Provider preference: '+providers[result.provider]+'. Merchant verification is still required.'));
 }
 async function openSettings(){
  const dlg=$('rfAccountSettings'),auth=sessionStorage.getItem('authToken');if(!auth)return;
  text('rfAccountEmail',$('userEmailText')?.textContent||'School Admin');text('rfAccountSchool',$('schoolName')?.textContent||'School workspace');
  text('rfPaymentStatus','Loading this school’s payment settings…');$('rfPaymentProvider').disabled=true;$('rfSavePaymentProvider').disabled=true;
  if(!isSettingsVisible())return;
  const v=++generation;try{const result=await api();if(v===generation&&isSettingsVisible())state(result);}catch(e){if(v===generation&&isSettingsVisible())text('rfPaymentStatus',e.message);}
 }
 function isSettingsVisible(){return !$('rfAccountSettings').classList.contains('hidden');}
 window.loadPaymentSettings=openSettings;
 window.openPaymentSettings=()=>{if(window.RFOpenAccountSettings)window.RFOpenAccountSettings();else $('userProfileWidget').click();};
 $('rfPaymentSettingsForm').addEventListener('submit',async e=>{
  e.preventDefault();const provider=$('rfPaymentProvider').value,button=$('rfSavePaymentProvider'),v=++generation,auth=sessionStorage.getItem('authToken');button.disabled=true;$('rfPaymentProvider').disabled=true;
  text('rfPaymentStatus','Saving provider preference…');
  try{const saved=await api('PUT',{provider});if(v!==generation||auth!==sessionStorage.getItem('authToken')||!isSettingsVisible())return;state(saved);text('rfPaymentStatus','Saved '+providers[provider]+' as this school’s preference. Not connected; no payment collection is enabled.');}
  catch(err){if(v===generation&&isSettingsVisible()){text('rfPaymentStatus',err.message);button.disabled=false;$('rfPaymentProvider').disabled=false;}}
 });
 function updatePreview(){
  const y=$('rfQrYear').textContent,m=$('rfQrMonth').selectedOptions[0]?.textContent||'—',a=$('rfQrAmount').value;
  text('rfQrPreview',y+' · '+m+' · '+(Number(a)>0?'₹'+Number(a).toLocaleString('en-IN',{maximumFractionDigits:2}):'Enter amount'));
 }
 window.openStudentPaymentQr=({student,year,month})=>{
  if(!student||!sessionStorage.getItem('authToken'))return;
  text('rfQrStudent',student.studentName||'Student');text('rfQrYear',year);
  $('rfQrMonth').replaceChildren(...months.map(([name,value])=>new Option(name,value)));
  $('rfQrMonth').value=months.some(([,m])=>m===month)?month:'04';
  $('rfQrAmount').value='';updatePreview();
  text('rfQrConnectionStatus','Not connected. No payment QR has been generated. Configure your school’s merchant provider first.');
  if(!$('rfStudentQrDialog').open)$('rfStudentQrDialog').showModal();
 };
 $('rfQrMonth').addEventListener('change',updatePreview);$('rfQrAmount').addEventListener('input',updatePreview);
 $('rfQrClose').onclick=()=>$('rfStudentQrDialog').close();
 $('rfQrOpenSettings').onclick=()=>{$('rfStudentQrDialog').close();window.openPaymentSettings();};
})();
