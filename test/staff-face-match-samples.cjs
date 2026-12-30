'use strict';
// Anonymous public upstream model demo image, not real school biometric data.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),jpeg=require('jpeg-js'),{chromium}=require('playwright-core'),{similarity,matchFrames,matchSelfFrames}=require('../staff-attendance-api');
assert.equal(process.env.RF_DISPOSABLE,'yes');
const base='http://127.0.0.1:'+process.env.PORT+'/';
const upstream=jpeg.decode(fs.readFileSync(path.join(__dirname,'../node_modules/@vladmandic/human/assets/screenshot-facematch.jpg')));
function crop(box,bright=1,mirror=false){const [x1,y1,x2,y2]=box.map(z=>Math.round(z*1920/950)),w=320,h=320,buf=Buffer.alloc(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(Math.min(upstream.height-1,y1+Math.floor(y*(y2-y1)/h))*upstream.width+Math.min(upstream.width-1,x1+Math.floor((mirror?w-1-x:x)*(x2-x1)/w)))*4,j=(y*w+x)*4;for(let k=0;k<3;k++)buf[j+k]=Math.min(255,Math.round(upstream.data[i+k]*bright));buf[j+3]=255;}
 return 'data:image/jpeg;base64,'+jpeg.encode({data:buf,width:w,height:h},90).data.toString('base64');}
(async()=>{
 const engine=(await import('@sparticuz/chromium')).default;const browser=await chromium.launch({executablePath:process.env.CHROME||await engine.executablePath(),args:[...engine.args,'--enable-unsafe-swiftshader','--no-sandbox']});
 try{
  const p=await browser.newPage();await p.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());await p.goto(base);await p.addScriptTag({url:base+'attendance-model/human.js'});
  const images=[crop([0,14,81,96]),crop([110,143,155,191]),crop([110,143,155,191],1.03),crop([110,143,155,191],.97),crop([166,143,208,191]),crop([166,143,208,191],1.03),crop([166,143,208,191],.97),crop([270,143,311,191]),crop([270,143,311,191],1.03),crop([270,143,311,191],.97),crop([689,418,735,466]),crop([689,418,735,466],.97),crop([689,418,735,466],1.03),crop([110,143,155,191],1,true),crop([166,143,208,191],1,true),crop([270,143,311,191],1,true),crop([0,14,81,96],1,true),crop([689,418,735,466],1,true)];
  const all=await p.evaluate(async images=>{const h=new window.Human.Human({backend:'webgl',modelBasePath:'/attendance-model/',cacheModels:true,async:false,skipAllowed:false,filter:{enabled:true,autoBrightness:true},gesture:{enabled:false},face:{enabled:true,detector:{maxDetected:3,minConfidence:0.6,rotation:true},mesh:{enabled:true},iris:{enabled:false},attention:{enabled:false},emotion:{enabled:false},description:{enabled:true},antispoof:{enabled:false},liveness:{enabled:false}},body:{enabled:false},hand:{enabled:false},object:{enabled:false},segmentation:{enabled:false}});await h.init();await h.load();const out=[];for(const data of images){const img=new Image();img.src=data;await img.decode();const r=await h.detect(img);out.push(r.face?.length===1?Array.from(r.face[0].embedding):null);}return out;},images);
  assert(all.every(e=>e?.length===1024));const ref=all[0],groups=[all.slice(1,4),all.slice(4,7),all.slice(7,10)],neg=all.slice(10,13);
  console.log("Mirrored score variants:", all.slice(13).map(v=>similarity(ref,v).toFixed(3)));
  console.log('Anonymous upstream model sample similarities',all.slice(1,13).map(v=>similarity(ref,v).toFixed(3)));
  assert(groups.some(g=>matchSelfFrames(ref,g)),'at least one alternative positive group matches');assert(!matchSelfFrames(ref,neg),'different person fixture must not match even using three frames');
  assert(matchSelfFrames(all[16],all.slice(4,6),[all[13],all[14]]),'mirrored enrolled portrait can use independently captured variant groups');assert(!matchSelfFrames(ref,[neg[0],neg[1]],[all[17],all[17]]),'mirrored different person remains rejected');
  assert(!matchFrames(ref,neg));assert(!matchSelfFrames(ref,[neg[0],neg[1],ref]),'one correct frame is insufficient');
  console.log('PASS genuine FaceRes embeddings, alternate photos and different-person controls');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
