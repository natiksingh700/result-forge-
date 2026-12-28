'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const assess = require('../results');
const { tidy, dateOK, yearOK, money } = require('../school-data');
test('CGPA, 0, 1, 3 and 12 subjects', () => {
    assert.throws(() => assess(''));
    for (const n of [1, 3, 12]) {
        const a = assess(Array.from({length:n},(_,i)=>'Subject '+i+':100').join('|'));
        assert.equal(a.cgpa, '10.0');
        assert.equal(a.maxTotalMarks, 100 * n);
    }
    assert.equal(assess('Music:65 | Art:85').cgpa, '7.5');
    assert.equal(assess('Music:0').cgpa, '0.0');
    assert.equal(assess('Social  Science:40|Math:100',{rules:'Social Science=60'}).resultStatus,'Failed');
    assert.throws(()=>assess('Math:50',{rules:'Math=33,Ｍａｔｈ=60'}),/Conflicting minimum/);
    assert.throws(()=>assess('Social  Science:80| social science:90'),/Duplicate subject/);
    assert.equal(assess('Math:100').overallGrade,'A1');
});
test('requirement per subject, aggregate and absences', () => {
    const pair = 'Math:40|Drama:100';
    assert.equal(assess(pair, { rules: 'MATH=41' }).resultStatus, 'Failed');
    assert.equal(assess(pair, { rules: 'math=41', required: false }).resultStatus, 'Passed');
    assert.equal(assess(pair, { min: 40, aggregate: 70 }).resultStatus, 'Passed');
    assert.equal(assess(pair, { aggregate: 71 }).resultStatus, 'Failed');
    assert.equal(assess('English:A|Math:99').resultStatus, 'Failed');
    for (const value of [-1, '', 101, '50x', 'NaN', '0xff', '1e2']) assert.throws(() => assess('Math:' + value));
});
test('ledger identity, calendar boundaries and year labels', () => {
    assert.equal(tidy('  Nia   Roy ').toLowerCase(), 'nia roy');
    for (const d of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-02-30', '0000-01-01']) assert(!dateOK(d));
    assert(dateOK('2024-02-29'));
    assert(yearOK('2026-27'));
    assert(!yearOK('2026-29'));
    assert(!yearOK('0000-0001'));
    assert(!yearOK(['2026-27']));
    for(const x of [null,false,true,[100],{amount:100},'1e3',''])assert(!money(x));
    assert(money('100.25'));assert(money(100.25));
});
