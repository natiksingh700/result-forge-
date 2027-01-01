'use strict';
if(process.env.RF_DISPOSABLE!=='yes')throw Error('Only disposable tests');
require('node:http').createServer((req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1'),lat=Number(u.searchParams.get('lat'));
 if(lat>=27.35){res.writeHead(503,{'Content-Type':'application/json'});return res.end('{}');}
 const toward=lat>=27.346,properties={name:'Synthetic Location',street:toward?'Station Road':'Market Road',district:toward?'Station Area':'Market Area',city:'Test City',state:'Test State'};
 res.setHeader('Content-Type','application/json');res.end(JSON.stringify({features:[{properties}]}));
}).listen(5160,'127.0.0.1');
