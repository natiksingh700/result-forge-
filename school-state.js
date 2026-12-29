// The server owns school records. Local storage is read once for per-school migration.
window.schoolState = (() => {
    const fields = {
        resultForgeSavedAdmitCards: 'cards',
        resultForgeAdmitClassTemplates: 'templates',
        resultForgeClassFees: 'fees',
        resultForgeSubjectTemplatesV1: 'subjects',
    };
    const field = (key) => fields[key.split('_')[0]] || key;
    const empty = () => ({ classes: [], cards: [], templates: {}, fees: {}, admissionFees: {}, subjects: {} });
    let data = empty(),
        version = 0,
        ready = false,
        queue = Promise.resolve(),
        error = null;
    const request = async (path, method = 'GET', body) => {
        const r = await fetch('/api/' + path, {
            method,
            headers: {
                Authorization: 'Bearer ' + sessionStorage.getItem('authToken'),
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
        });
        const value = await r.json();
        if (!r.ok) throw Error(value.error || 'School data unavailable.');
        return value;
    };
    function persist() {
        const payload = structuredClone(data);
        queue = queue
            .then(async () => {
                if (error) return;
                const saved = await request('school-records', 'PUT', { version, payload });
                version = saved.version;
                window.dispatchEvent(new Event('resultForge:activity-updated'));
            })
            .catch((e) => {
                error = e;
                alert('Changes were not saved. ' + e.message);
            });
    }
    async function flush() {
        await queue;
        if (error) throw error;
    }
    function set(key, value) {
        if (!ready) throw Error('School data has not loaded yet.');
        const k = field(key);
        if (JSON.stringify(data[k]) === JSON.stringify(value)) return;
        data[k] = value;
        persist();
    }
    async function init() {
        ready = false;
        const user = sessionStorage.getItem('currentUser');
        const saved = await request('school-records');
        version = saved.version;
        data = { ...empty(), ...saved.payload };
        error = null;
        const marker = 'rf-migrated-v2_' + user;
        if (!localStorage.getItem(marker)) {
            const before = JSON.stringify(data);
            for (const [key, k] of Object.entries(fields)) {
                const raw = localStorage.getItem(key + '_' + user);
                if (!raw) continue;
                const legacy = JSON.parse(raw);
                if (k === 'cards') {
                    const ids = new Set(data.cards.map((x) => x.id));
                    for (const card of legacy)
                        if (card.id && !ids.has(card.id)) {
                            data.cards.push(card);
                            ids.add(card.id);
                        }
                } else data[k] = { ...legacy, ...data[k] };
            }
            if (JSON.stringify(data) !== before) {
                persist();
                await flush();
            }
            localStorage.setItem(marker, '1');
        }
        ready = true;
        const policy = data.policy || {};
        for (const [id, v] of Object.entries({
            minMarks: policy.min ?? 33,
            aggregateMin: policy.aggregate ?? 35,
            subjectRules: policy.rules || '',
        }))
            document.getElementById(id).value = v;
        document.getElementById('subjectRequired').checked = policy.required ?? true;
    }
    return {
        init,
        request,
        flush,
        set,
        async applyFeePlan(feeHeads,fees,admissionFees,feeApplication) {
            if(!ready)throw Error('School settings are still loading.');
            await flush();
            const payload={...data,feeHeads,fees,admissionFees};
            const saved=await request('school-records','PUT',{version,payload,feeApplication});
            version=saved.version;
            data=payload;
            return saved.applied;
        },
        get data() {
            return data;
        },
        getItem: (key) => JSON.stringify(data[field(key)]),
        setItem: (key, value) => set(key, JSON.parse(value)),
        removeItem: (key) => set(key, empty()[field(key)]),
    };
})();
