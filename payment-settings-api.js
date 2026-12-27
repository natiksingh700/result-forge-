'use strict';
// This is a school-specific setup preference, not a connected merchant account.
// No bank credentials, QR images or payment confirmations are accepted here.
const PROVIDERS=new Set(['none','razorpay','cashfree','phonepe','paytm','bank']);
async function setup(c){await c.query(`CREATE TABLE IF NOT EXISTS school_payment_preferences(
 user_email text PRIMARY KEY, provider text NOT NULL CHECK(provider IN ('none','razorpay','cashfree','phonepe','paytm','bank')),
 updated_at timestamptz NOT NULL DEFAULT now()
)`);}
function install(app,{pool,dbReady,requireAuth}){
 const send=(res,provider,email)=>res.set('Cache-Control','no-store').json({provider:provider||'none',connected:false,autoReceiptEnabled:false,demo:email==='demo@school.com'});
 app.get('/api/payment-settings',requireAuth,async(req,res)=>{try{await dbReady;const email=req.user.email;const result=await pool.query('SELECT provider FROM school_payment_preferences WHERE user_email=$1',[email]);send(res,result.rows[0]?.provider,email);}catch(e){console.error('Payment settings read:',e.code||e.message);res.status(500).json({error:'Unable to load payment settings.'});}});
 app.put('/api/payment-settings',requireAuth,async(req,res)=>{const email=req.user.email,provider=req.body?.provider;if(email==='demo@school.com')return res.status(403).json({error:'Demo account is read-only for payment settings.'});if(!PROVIDERS.has(provider))return res.status(400).json({error:'Select a supported payment provider preference.'});
 try{await dbReady;await pool.query('INSERT INTO school_payment_preferences(user_email,provider) VALUES($1,$2) ON CONFLICT(user_email) DO UPDATE SET provider=excluded.provider,updated_at=now()',[email,provider]);send(res,provider,email);}catch(e){console.error('Payment settings save:',e.code||e.message);res.status(500).json({error:'Unable to save payment provider preference.'});}});
}
module.exports={setup,install};
