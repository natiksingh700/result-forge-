'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{location,isDriver}=require('../driver-location');
test('driver designation and valid fresh bounded GPS sample',()=>{
 assert(isDriver({designation:'Driver'}));assert(isDriver({designation:'Teacher',secondary_designation:'Bus Driver'}));assert(!isDriver({designation:'Teacher'}));
 const now=Date.now(),body={shareId:randomUUID(),latitude:27.3,longitude:77.7,accuracy:20,timestamp:now};
 assert.deepEqual(location(body,now),[body.shareId,27.3,77.7,20,new Date(now).toISOString()]);
 for(const patch of [{timestamp:now-46000},{timestamp:now+11000},{latitude:100},{longitude:500},{accuracy:-1},{shareId:'wrong'},{latitude:'27'}])assert.throws(()=>location({...body,...patch},now));
});
