(() => {
    'use strict';

    const $ = id => document.getElementById(id);
    const view = $('moneyReportView');
    const endpoint = '/api/money-report';
    const form = $('reportForm');
    const dialog = $('reportDialog');
    const filters = ['reportSource', 'reportClass', 'reportFlow', 'reportSearch'];
    const pageSize = 75;
    let request, normalizeClass, controller, selected;
    let entries = [], filtered = [], visible = pageSize, loaded = false, saving = false;
    const classes = new Map(Array.from($('dbClass').options, option => [option.value, option.textContent]));
    classes.delete('');
    const classLabel = row => classes.get(normalizeClass(row.className)) || row.className;
    const party = direction => direction === 'in' ? 'Received from' : 'Paid to';
    const sourceLabel = e => e.source === 'fee' ? 'Fee receipt' : 'Manual entry';
    const join = parts => parts.filter(Boolean).join(' · ');
    const day = date => [date.getFullYear(), date.getMonth()+1, date.getDate()]
        .map(part => String(part).padStart(2, '0')).join('-');
    const dateLabel = date => new Date(date + 'T00:00:00').toLocaleDateString('en-GB',
        {day: '2-digit', month: 'short', year: '2-digit'});
    const timeLabel = time => {
        const [h, m] = time.split(':');
        return (Number(h) % 12 || 12) + ':' + m + (Number(h) >= 12 ? ' PM' : ' AM');
    };
    const rupees = amount => Number(amount).toLocaleString('en-IN', {
        style: 'currency', currency: 'INR', minimumFractionDigits: Number.isInteger(Number(amount)) ? 0 : 2, maximumFractionDigits: 2
    });
    const element = (tag, text, style) => {
        const node = document.createElement(tag);
        node.textContent = text;
        if (style) node.className = style;
        return node;
    };
    function setPeriod(period) {
        const now = new Date();
        const y = now.getFullYear(), m = now.getMonth();
        const academic = m < 3 ? y - 1 : y;
        const ranges = {
            month: [new Date(y, m, 1), new Date(y, m + 1, 0)],
            today: [now, now],
            week: [new Date(y, m, now.getDate() - 6), now],
            previous: [new Date(y, m - 1, 1), new Date(y, m, 0)],
            session: [new Date(academic, 3, 1), new Date(academic + 1, 3, 0)]
        };
        $('reportPeriod').value = period;
        if (period === 'custom') {
            $('reportFrom').focus();
            return;
        }
        $('reportFrom').value = ranges[period] ? day(ranges[period][0]) : '';
        $('reportTo').value = ranges[period] ? day(ranges[period][1]) : '';
    }

    function message(text) {
        $('reportMessage').hidden = !text;
        $('reportMessage').textContent = text;
    }
    function updateClasses() {
        const select = $('reportClass');
        const previous = select.value;
        const labels = new Set(entries.map(classLabel).filter(Boolean));
        if (previous) labels.add(previous);
        select.replaceChildren(new Option('All classes', ''));
        [...labels].sort((a,b) => a.localeCompare(b, 'en', {numeric:true}))
            .forEach(label => select.add(new Option(label, label)));
        select.value = previous;
        $('reportClasses').replaceChildren(...[...new Set([...classes.values(), ...labels])]
            .map(label => new Option(label, label)));
    }

    // A late response for another date range must never replace the current totals.
    async function load(silent = false) {
        if (view.classList.contains('hidden') || (silent && (controller || saving || dialog.open))) return;
        controller?.abort();
        controller = null;
        const from = $('reportFrom').value, to = $('reportTo').value;
        if (!silent) {
            loaded = false;
            entries = [];
            render();
            message('Loading entries…');
        }
        if ($('reportPeriod').value !== 'all' && (!from || !to || from > to ||
            !$('reportFrom').validity.valid || !$('reportTo').validity.valid)) {
            message('Choose both dates. The start date must be on or before the end date.');
            return;
        }
        const active = controller = new AbortController();
        const timer = setTimeout(() => active.abort(), 20000);
        try {
            const response = await request(endpoint + (from ? '?' + new URLSearchParams({from, to}) : ''),
                {signal: active.signal, cache: 'no-store'});
            const data = await response.json();
            if (controller !== active) return;
            if (!response.ok || !Array.isArray(data.entries)) throw Error();
            if (!loaded || JSON.stringify(entries) !== JSON.stringify(data.entries)) {
                entries = data.entries;
                updateClasses();
                loaded = true;
                render();
            }
        } catch (_) {
            if (controller !== active) return;
            loaded = false;
            entries = [];
            render();
            message('Could not load entries. Tap the refresh button to try again.');
        } finally {
            clearTimeout(timer);
            if (controller === active) controller = null;
        }
    }

    function totals() {
        // Add in paise so fractional payments do not accumulate rounding errors.
        const sums = {in: 0, out: 0};
        for (const e of filtered) sums[e.direction] += Math.round(Number(e.amount) * 100);
        return {received: sums.in / 100, paid: sums.out / 100, net: (sums.in - sums.out) / 100};
    }
    function render() {
        const [source, cls, direction, search] = filters.map(id => $(id).value.trim());
        const words = search.toLowerCase().split(/\s+/).filter(Boolean);
        filtered = entries.filter(e => {
            if ((source && e.source !== source) || (cls && classLabel(e) !== cls) ||
                (direction && e.direction !== direction)) return false;
            if (!words.length) return true;
            const fields = [e.name, e.purpose, e.className, classLabel(e), e.mode, e.reference, e.receipt,
                e.year, e.notes, e.date, e.time, e.amount, rupees(e.amount), e.studentId, sourceLabel(e)]
                .join(' ').toLowerCase();
            return words.every(word => fields.includes(word));
        });
        const {received, paid, net} = totals();
        $('reportNet').textContent = loaded ? rupees(net) : '—';
        $('reportNet').className = net < 0 ? 'mr-out' : 'mr-in';
        $('reportIn').textContent = loaded ? rupees(received) : '—';
        $('reportOut').textContent = loaded ? rupees(paid) : '—';
        $('reportCount').textContent = loaded ? filtered.length + (filtered.length === 1 ? ' Entry' : ' Entries') : '—';
        $('reportExcel').disabled = $('reportPDF').disabled = !filtered.length;
        if (loaded) message(filtered.length ? '' : (entries.length ? 'No matching entries. Try another search or filter.'
            : 'No entries for these dates. Add an entry or change the date range.'));
        const rows = document.createDocumentFragment();
        for (const row of filtered.slice(0, visible)) {
            const button = element('button', '', 'mr-grid mr-entry');
            button.type = 'button';
            const info = element('span', '');
            const title = join([row.name, classLabel(row)]);
            info.append(element('b', title), element('small', join([dateLabel(row.date), timeLabel(row.time)])));
            const line = element('small', '');
            line.append(element('em', row.source === 'fee' ? 'School fee' : row.purpose),
                ' · ' + join([row.mode, row.receipt || row.reference, row.notes]));
            info.append(line);
            const amount = rupees(row.amount);
            button.setAttribute('aria-label', join([party(row.direction), title, amount, row.purpose, row.date, row.time]));
            button.append(info, element('span', row.direction === 'out' ? amount : '', 'mr-out'),
                element('span', row.direction === 'in' ? amount : '', 'mr-in'));
            button.addEventListener('click', () => details(row));
            rows.append(button);
        }
        $('reportRows').replaceChildren(rows);
        $('reportMore').hidden = visible >= filtered.length;
    }

    function showDialog(title, editing) {
        $('reportDialogTitle').textContent = title;
        $('reportDetails').hidden = editing;
        $('reportActions').hidden = editing || selected.source !== 'manual';
        $('reportConfirm').hidden = $('reportError').hidden = true;
        form.hidden = !editing;
        if (!dialog.open) dialog.showModal();
        dialog.scrollTop = 0;
    }
    function details(row) {
        selected = row;
        const box = $('reportDetails');
        box.replaceChildren(element('strong', rupees(row.amount), row.direction === 'in' ? 'mr-in' : 'mr-out'));
        const values = [
            [party(row.direction), row.name], ['Purpose', row.purpose], ['Class', classLabel(row)],
            ['Date & time', join([dateLabel(row.date), timeLabel(row.time)])], ['Mode', row.mode],
            ['Receipt', row.receipt], ['Reference', row.reference], ['Academic year', row.year],
            ['Notes', row.notes], ['Source', sourceLabel(row)]
        ];
        for (const [label, value] of values) {
            if (!value) continue;
            const field = element('div', '');
            field.append(element('span', label), element('b', value));
            box.append(field);
        }
        if (row.source === 'fee') {
            box.append(element('p', 'This receipt updates automatically. Manage it in Fee Management.', 'mr-hint'));
        }
        showDialog(row.direction === 'in' ? 'You Got' : 'You Gave', false);
    }
    function edit(row) {
        form.reset();
        const now = new Date();
        selected = row || {id: crypto.randomUUID(), direction: 'in', date: day(now),
            time: now.toTimeString().slice(0, 5), mode: 'Cash'};
        for (const key of ['name', 'purpose', 'direction', 'date', 'time', 'className', 'mode', 'amount', 'reference', 'notes']) {
            form.elements.namedItem(key).value = selected[key] ?? '';
        }
        $('reportParty').textContent = party(selected.direction);
        showDialog(row ? 'Edit Entry' : 'Add Entry', true);
        form.elements.namedItem('name').focus();
    }
    function showError(text) {
        $('reportError').textContent = text;
        $('reportError').hidden = false;
        $('reportError').scrollIntoView({block: 'nearest'});
    }
    async function save(remove) {
        if (saving || selected.source === 'fee') return;
        const values = remove ? {} : Object.fromEntries(new FormData(form));
        if (!remove && (!values.name.trim() || !values.purpose.trim() || !(Number(values.amount) > 0))) {
            return showError('Enter a name, purpose and amount greater than zero.');
        }
        saving = true;
        const buttons = dialog.querySelectorAll('button');
        buttons.forEach(b => b.disabled = true);
        $('reportError').hidden = true;
        const existing = selected.source === 'manual';
        const timeout = new AbortController();
        const timer = setTimeout(() => timeout.abort(), 20000);
        try {
            const res = await request(endpoint + (existing ? '/' + selected.id : ''), {
                method: remove ? 'DELETE' : existing ? 'PUT' : 'POST',
                headers: {'Content-Type': 'application/json'},
                signal: timeout.signal,
                body: JSON.stringify({...values, id: selected.id, version: selected.version})
            });
            const data = await res.json();
            if (!res.ok || !data.success) return showError(data.error || 'Could not save the change.');
            dialog.close();
            window.dispatchEvent(new Event('resultForge:activity-updated'));
            if (!remove) {
                if ($('reportPeriod').value !== 'all' &&
                    (values.date < $('reportFrom').value || values.date > $('reportTo').value || !$('reportFrom').value)) {
                    $('reportPeriod').value = 'custom';
                    $('reportFrom').value = $('reportTo').value = values.date;
                }
                // Keep the saved entry visible if a previous filter excluded it.
                if ($('reportSource').value === 'fee') $('reportSource').value = '';
                if ($('reportClass').value !== classLabel(values)) $('reportClass').value = '';
                if ($('reportFlow').value !== values.direction) $('reportFlow').value = '';
                $('reportSearch').value = '';
            }
            load();
        } catch (_) {
            showError('Could not confirm the change. Close and refresh the report before trying again.');
        } finally {
            clearTimeout(timer);
            buttons.forEach(b => b.disabled = false);
            saving = false;
        }
    }

    $('reportRefresh').onclick = () => load();
    $('reportAdd').onclick = () => edit();
    $('reportClose').onclick = () => dialog.close();
    dialog.oncancel = event => { if (saving) event.preventDefault(); };
    $('reportEdit').onclick = () => edit(selected);
    $('reportDelete').onclick = () => {
        $('reportConfirm').hidden = false;
        $('reportActions').hidden = true;
        $('reportCancel').focus();
    };
    $('reportCancel').onclick = () => details(selected);
    $('reportRemove').onclick = () => save(true);
    form.onchange = () => { $('reportParty').textContent = party(form.elements.direction.value); };
    form.onsubmit = event => { event.preventDefault(); save(false); };
    $('reportMore').onclick = () => { visible += pageSize; render(); };
    for (const id of filters) $(id).addEventListener('input', () => { visible = pageSize; render(); });
    for (const id of ['reportFrom','reportTo']) $(id).onchange = () => {
        $('reportPeriod').value = 'custom';
        visible = pageSize;
        load();
    };
    $('reportPeriod').onchange = () => {
        const period = $('reportPeriod').value;
        setPeriod(period);
        visible = pageSize;
        if (period !== 'custom' || !$('reportFrom').value) load();
    };

    window.openMoneyReport = (apiFetch, normalize) => {
        if (!request) {
            request = apiFetch;
            normalizeClass = normalize;
            setPeriod('month');
            const refresh = () => { if (!document.hidden && loaded) load(true); };
            window.addEventListener('focus', refresh);
            document.addEventListener('visibilitychange', refresh);
            setInterval(refresh, 30000);
        }
        load();
    };

    // Both exports use every matching entry, including rows after "Show more".
    function exportData() {
        const school = localStorage.getItem('instName_' + sessionStorage.getItem('currentUser')) || 'Result Forge';
        const range = $('reportFrom').value ? $('reportFrom').value + ' to ' + $('reportTo').value : 'All dates';
        const subtitle = join([range, ...filters.slice(0, 3).map(id => $(id).selectedOptions[0].textContent),
            $('reportSearch').value.trim()]);
        const {received, paid, net} = totals();
        const summary = [['Entries', 'You Gave (INR)', 'You Got (INR)', 'Net Balance (INR)'],
            [filtered.length, paid, received, net]];
        const header = ['Date', 'Time', 'Name', 'Class', 'Purpose', 'You Gave (INR)', 'You Got (INR)',
            'Payment mode', 'Receipt', 'Reference', 'Notes', 'Source', 'Academic year'];
        const rows = filtered.map(e => [e.date, timeLabel(e.time), e.name, classLabel(e), e.purpose,
            e.direction === 'out' ? Number(e.amount) : null, e.direction === 'in' ? Number(e.amount) : null,
            e.mode, e.receipt, e.reference, e.notes, sourceLabel(e), e.year]);
        return {school, subtitle, summary, header, rows};
    }
    $('reportExcel').onclick = () => {
        if (!window.XLSX) return message('Excel is unavailable. Reload the page or use Print / Save PDF.');
        const {school, subtitle, summary, header, rows} = exportData();
        const book = XLSX.utils.book_new();
        const info = XLSX.utils.aoa_to_sheet([[school], ['Money report'], [subtitle], [], ...summary]);
        info['!cols'] = [24,22,22,24].map(wch => ({wch}));
        const sheet = XLSX.utils.aoa_to_sheet([header, ...rows]);
        sheet['!cols'] = [14,14,28,12,24,18,18,20,20,25,42,16,16].map(wch => ({wch}));
        sheet['!autofilter'] = {ref: sheet['!ref']};
        XLSX.utils.book_append_sheet(book, info, 'Summary');
        XLSX.utils.book_append_sheet(book, sheet, 'Entries');
        XLSX.writeFile(book, 'Money-report-' + day(new Date()) + '.xlsx');
    };
    $('reportPDF').onclick = () => {
        const {school, subtitle, summary} = exportData();
        const print = window.open('', '_blank');
        if (!print) return message('Allow pop-ups to print or save the report as PDF.');
        const doc = print.document;
        doc.title = 'Money report ' + day(new Date());
        doc.head.append(element('style', `
            @page { size:A4; margin:13mm; }
            body { color:#14283e; font:11px/1.45 Arial,sans-serif; }
            h1 { font-size:20px; margin:0; color:#0b54a5; }
            table { width:100%; border-collapse:collapse; margin:18px 0; table-layout:fixed; }
            th,td { border-bottom:1px solid #ccd5df; padding:7px 5px; text-align:left;
                vertical-align:top; overflow-wrap:anywhere; white-space:pre-wrap; }
            th { color:#0b54a5; border-top:1px solid #ccd5df; }
            tr { break-inside:avoid; }
            table:last-of-type th:first-child { width:16%; }
            table:last-of-type th:nth-child(2) { width:43%; }
            table:last-of-type :is(th,td):nth-child(n+3) { text-align:right; font-weight:bold; }
            .out { color:#b01c40; } .in { color:#087650; }
            button { margin-bottom:14px; padding:10px; } @media print { button { display:none; } }
        `));
        const again = element('button', 'Print / Save as PDF');
        again.onclick = () => print.print();
        doc.body.append(again, element('h1', school), element('p', 'Money report · ' + subtitle));
        function table(labels) {
            const table = doc.createElement('table');
            const line = table.createTHead().insertRow();
            for (const label of labels) line.append(element('th', label));
            doc.body.append(table);
            return table.createTBody();
        }
        const totalsRow = table(summary[0]).insertRow();
        summary[1].forEach((value, index) => totalsRow.insertCell().textContent = index ? rupees(value) : value);
        const body = table(['Date & time', 'Entry details', 'You Gave', 'You Got']);
        for (const e of filtered) {
            const tr = body.insertRow();
            tr.insertCell().textContent = dateLabel(e.date) + '\n' + timeLabel(e.time);
            const info = tr.insertCell();
            info.append(element('b', join([e.name, classLabel(e)])), '\n' + join([e.purpose, e.mode, sourceLabel(e),
                e.receipt, e.reference, e.year, e.notes]));
            tr.append(element('td', e.direction === 'out' ? rupees(e.amount) : '', 'out'),
                element('td', e.direction === 'in' ? rupees(e.amount) : '', 'in'));
        }
        print.focus();
        print.print();
    };
})();
