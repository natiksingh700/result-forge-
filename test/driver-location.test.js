'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{location,isDriver,dutyStart}=require('../driver-location');
test('driver designation and valid fresh bounded GPS sample',()=>{
 assert(isDriver({designation:'Driver'}));assert(isDriver({designation:'Teacher',secondary_designation:'Bus Driver'}));assert(!isDriver({designation:'Teacher'}));
 const now=Date.now(),body={shareId:randomUUID(),latitude:27.3,longitude:77.7,accuracy:20,timestamp:now};
 assert.deepEqual(location(body,now),[body.shareId,27.3,77.7,20,new Date(now).toISOString()]);
 for(const patch of [{timestamp:now-46000},{timestamp:now+11000},{latitude:100},{longitude:500},{accuracy:-1},{shareId:'wrong'},{latitude:'27'}])assert.throws(()=>location({...body,...patch},now));
});

test('consented foreground duty share survives recent-task removal but never silently restarts',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const manifest=fs.readFileSync(path.join(__dirname,'../android/AndroidManifest.xml'),'utf8');
 const native=fs.readFileSync(path.join(__dirname,'../android/src/com/resultforge/school/MainActivity.java'),'utf8');
 const service=native.slice(native.indexOf('public static final class DriverLocationService'));
 assert.match(manifest,/<service[^>]+DriverLocationService[^>]+android:exported="false"[^>]+android:foregroundServiceType="location"[^>]+android:stopWithTask="false"/);
 const task=service.match(/onTaskRemoved\(Intent rootIntent\)\{([^}]+)\}/)[1];
 assert(!/finish\(|stopSelf\(|stopForeground\(|requestStop\(/.test(task));
 assert.match(service,/onDestroy\(\)\{finish\(/);
 assert.match(service,/return START_NOT_STICKY/);
 assert.match(service,/MAX_DUTY=13L\*60\*60\*1000/);
 assert.match(service,/Stop sharing/);
});

test('reconnect consent is bounded to the original 13-hour duty',()=>{const now=Date.now();const started=now-30*60000;assert.deepEqual(dutyStart({resumeAfterOffline:true,dutyStartedAt:started},now),{resumable:true,startedAt:new Date(started).toISOString()});assert.throws(()=>dutyStart({resumeAfterOffline:true,dutyStartedAt:now-13*3600000},now),{status:409});assert.throws(()=>dutyStart({resumeAfterOffline:true,dutyStartedAt:now+60000},now),{status:409});assert.equal(dutyStart({},now).resumable,false);});
