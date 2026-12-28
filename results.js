// Numeric subjects have a maximum of 100; qualitative grades are shown as
// entered, never guessed into numerical scores. A/AB/ABSENT retain the legacy
// absent meaning. Enter Grade A for the literal qualitative grade A.
function markValue(value) {
    const raw=String(value??'').trim().toUpperCase();
    if(['A','AB','ABSENT'].includes(raw))return {value:'A',absent:true,marks:0,letter:null};
    if(/^(?:GRADE A|[A-F][+-]|[A-F][12]|[B-F])$/.test(raw))return {value:raw,absent:false,marks:null,letter:raw==='GRADE A'?'A':raw};
    if(/^\d+(?:\.\d{1,2})?$/.test(raw)&&Number(raw)<=100)return {value:String(Number(raw)),absent:false,marks:Number(raw),letter:null};
    throw Error('Enter marks from 0 to 100, A/AB for absent, or a valid letter grade (e.g. A+, B, C, Grade A).');
}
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
            let parsed;
            try{parsed=markValue(raw);}catch(e){throw Error(name+' marks: '+e.message);}
            const {marks,absent,letter}=parsed,minimum=rules.get(normalized)??min;
            return {name,marks,absent,minimum,letter,failed:absent||(letter? /^(E|F)(?:[+\-12])?$/.test(letter):marks<minimum)};
        });
    const numericRows=rows.filter(row=>!row.letter);
    const grandTotal = numericRows.reduce((sum, row) => sum + Math.round(row.marks * 100), 0) / 100;
    const percentage = numericRows.length?grandTotal/numericRows.length:null;
    const pass = (percentage===null||percentage>=aggregate) && (!(policy.required ?? true) || !rows.some((row) => row.failed));
    const overallGrade=percentage===null?'—':percentage>=91?'A1':percentage>=81?'A2':percentage>=71?'B1':percentage>=61?'B2':percentage>=51?'C1':percentage>=41?'C2':pass?'D':'E';
    return {
        rows,
        grandTotal,
        maxTotalMarks: numericRows.length * 100,
        percentage: percentage===null?'—':percentage.toFixed(2),
        cgpa: percentage===null?'—':Math.min(10, percentage / 10).toFixed(1),
        resultStatus: percentage===null?(pass?'Graded':'Failed'):(pass?'Passed':'Failed'),
        overallGrade,
    };
}
if (typeof module !== 'undefined') {module.exports = assess;module.exports.markValue=markValue;}
