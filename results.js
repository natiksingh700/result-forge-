// All subjects in the existing marksheet have a maximum of 100.
function assess(subjects, policy = {}) {
    function numeric(value, label) {
        if (!/^\d+(?:\.\d{1,2})?$/.test(String(value).trim()) || Number(value) > 100)
            throw Error(label + ' must be a number from 0 to 100 with at most two decimal places.');
        return Number(value);
    }
    const min = numeric(policy.min ?? 33, 'Subject minimum');
    const aggregate = numeric(policy.aggregate ?? 35, 'Minimum percentage');
    const subjectKey=value=>String(value??'').normalize('NFKC').trim().replace(/\s+/gu,' ').toUpperCase();
    const rules = new Map();
    for (const entry of String(policy.rules || '')
        .split(/[,\n]/)
        .filter((x) => x.trim())) {
        const [subject, value, ...others] = entry.split('=');
        if (!subject.trim() || others.length || !value) throw Error('Use Subject=marks, for example English=40.');
        const key=subjectKey(subject),minimum=numeric(value,'Subject minimum');
        if(rules.has(key)&&rules.get(key)!==minimum)throw Error('Conflicting minimum marks for '+subject.trim()+'.');
        rules.set(key,minimum);
    }
    const names=new Set();
    const rows = String(subjects || '')
        .split('|')
        .map((pair) => {
            const [subject, raw, ...extra] = pair.split(':');
            const name = subject.trim();
            if (!name || raw === undefined || extra.length) throw Error('Enter a subject and marks for each row.');
            const normalized=subjectKey(name);
            if(names.has(normalized))throw Error('Duplicate subject: '+name+'. Enter each subject only once.');
            names.add(normalized);
            const absent = raw.trim().toUpperCase() === 'A';
            const marks = absent ? 0 : numeric(raw, name + ' marks');
            const minimum = rules.get(normalized) ?? min;
            return { name, marks, absent, minimum, failed: absent || marks < minimum };
        });
    const grandTotal = rows.reduce((sum, row) => sum + Math.round(row.marks * 100), 0) / 100;
    const percentage = grandTotal / rows.length;
    const pass = percentage >= aggregate && (!(policy.required ?? true) || !rows.some((row) => row.failed));
    const overallGrade=percentage>=91?'A1':percentage>=81?'A2':percentage>=71?'B1':percentage>=61?'B2':percentage>=51?'C1':percentage>=41?'C2':pass?'D':'E';
    return {
        rows,
        grandTotal,
        maxTotalMarks: rows.length * 100,
        percentage: percentage.toFixed(2),
        cgpa: Math.min(10, percentage / 10).toFixed(1),
        resultStatus: pass ? 'Passed' : 'Failed',
        overallGrade,
    };
}
if (typeof module !== 'undefined') module.exports = assess;
