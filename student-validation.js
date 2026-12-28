'use strict';
// This rule is deliberately per-school. The caller must hold the school advisory
// lock and supply the current and proposed roster. Legacy duplicates are not
// removed: only a collision introduced by a new/changed identity is rejected.
const tidy = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/gu,' ');
const normalized = value => tidy(value).toLowerCase();
const admissionKey = value => normalized(value).replace(/\s+/gu,'');
const recognizedClasses=new Set(['PG','LKG','UKG','1ST','2ND','3RD','4TH','5TH','6TH','7TH','8TH','9TH','10TH','11TH','12TH']);
const classIdentity=value=>{
    const raw=tidy(value).toUpperCase(),section=raw.match(/(?:\s+|[-/]\s*)([A-Z])$/);
    const stem=section?raw.slice(0,section.index).trim():raw;
    const canonical=require('./academic-session').normalizeClass(stem);
    // Match the same academic class aliases used by fee and promotion logic,
    // but keep genuine distinct sections and custom class labels separate.
    return recognizedClasses.has(canonical)&&!/[/-]/.test(stem)?canonical+(section?' '+section[1]:''):normalized(raw);
};
const meta = row => {
    if (!row) return {};
    if (row.resultData && typeof row.resultData === 'object') return row.resultData;
    if (typeof row.resultData === 'string') {
        try { return JSON.parse(row.resultData) || {}; } catch (_) { return {}; }
    }
    return {};
};
function admissionOf(row) {
    // Database rows store this ID inside resultData; client/import rows store it directly.
    return Object.hasOwn(row,'admitCardNo') ? row.admitCardNo : meta(row).admitCardNo;
}
function admissionNumber(value) {
    if (value == null || value === '') return '';
    if (typeof value !== 'string' && !(typeof value === 'number' && Number.isSafeInteger(value)))
        throw Error('Enter a valid admission number.');
    if (String(value).includes('\0') || String(value).length > 120)
        throw Error('Enter a valid admission number.');
    return String(value).trim();
}
function keys(row) {
    const name=normalized(row.studentName), cls=classIdentity(row.classSection);
    return {
        identity: name && cls ? JSON.stringify([name,cls,normalized(row.fatherName),normalized(row.motherName)]) : '',
        admission:admissionKey(admissionOf(row))
    };
}
function required(row, old, allowLegacyBlank) {
    for (const [field,label] of [['studentName','Student name'],['classSection','Class']]) {
        const value=row[field];
        if (typeof value === 'string' && tidy(value) && !value.includes('\0')) continue;
        // Bulk save always sends the whole roster, including possibly old invalid
        // records. Let the owner repair those without blocking unrelated updates.
        if (allowLegacyBlank && old && !tidy(old[field]) && !tidy(value) &&
            (value == null || typeof value === 'string')) continue;
        throw Error(label+' is required.');
    }
    for (const field of ['fatherName','motherName']) {
        const value=row[field];
        if (value!=null && (typeof value!=='string'||value.includes('\0')))
            throw Error('Enter valid parent names.');
    }
    const admission=admissionOf(row);
    // Preserve unchanged legacy IDs, but normalize and validate all new IDs.
    if (!old || admission!==admissionOf(old)) admissionNumber(admission);
}
function validateRoster(proposed, previous=new Map(), {strictId=null}={}) {
    const groups={identity:new Map(),admission:new Map()}, previousKeys=new Map();
    for (const [id, row] of previous) previousKeys.set(String(id),keys(row));
    const ids=new Set();
    for (const row of proposed) {
        if (!row || typeof row!=='object' || Array.isArray(row))
            throw Error('Every student must be a valid record.');
        const id=String(row.id);
        if (ids.has(id)) throw Error('Duplicate student ID in this file.');
        ids.add(id);
        required(row,previous.get(id),id!==strictId);
        for (const [kind,key] of Object.entries(keys(row))) {
            if (!key) continue;
            let group=groups[kind].get(key);
            if(!group) groups[kind].set(key,group=[]);
            group.push(id);
        }
    }
    for (const [kind,index] of Object.entries(groups)) {
        for (const [key,group] of index) {
            if(group.length <2) continue;
            if(group.every(id=>previousKeys.get(id)?.[kind]===key)) continue;
            throw Error(kind==='admission'
                ? 'This admission number is already assigned to another student in your school. Use a unique admission number.'
                : 'Duplicate student: a student with the same name, class and parent names already exists. Review the existing student record before adding or editing.');
        }
    }
}
module.exports={validateRoster,admissionNumber,classIdentity};
