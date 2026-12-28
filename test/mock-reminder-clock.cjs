'use strict';
const assert=require('node:assert/strict');
assert.equal(process.env.RF_DISPOSABLE,'yes');assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');assert(/^\d{4}-\d{2}-\d{2}$/.test(process.env.RF_TEST_REMINDER_DAY||''));
const billing=require('../transport-billing');billing.indiaDay=()=>process.env.RF_TEST_REMINDER_DAY;
