'use strict';

/* A salary refund reverses an actual payout, not the configured salary owed.
 * Track salary and advance independently for the exact staff identity and
 * month/work date. Currency arithmetic stays in integer paise. */
const tidy = value => String(value || '').normalize('NFC').trim().replace(/\s+/gu, ' ');
const party = row => [tidy(row.name).toLowerCase(), tidy(row.staffRef ?? row.staff_ref).toLowerCase()];
const partyPeriod = (row, period) => JSON.stringify([...party(row), period]);
const paise = value => {
    const [whole, fraction = ''] = String(value).split('.');
    return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
};
const refundKind = kind => kind === 'refund' || kind === 'advance-refund';

// All callers already hold the school's transaction-scoped advisory lock.
// Skip the ledger scan for schools with no refunds, unless a new refund is
// being inserted. Include general payouts eligible for date-wise salary.
async function readRefundState(c, email, addingRefund = false) {
    if (!addingRefund && !(await c.query(
        "SELECT 1 FROM report_entries WHERE user_email=$1 AND pay_kind IN ('refund','advance-refund') LIMIT 1", [email]
    )).rows.length) return null;
    const workDates = (await c.query(
        'SELECT name,staff_ref,period FROM school_salaries WHERE user_email=$1 AND length(period)=10', [email]
    )).rows;
    const entries = (await c.query(`SELECT id,name,staff_ref,period,pay_kind,direction,amount,salary_excluded,
        to_char(entry_date,'YYYY-MM-DD') AS date,entry_time AS time FROM report_entries
        WHERE user_email=$1 AND (pay_kind<>'' OR (direction='out' AND salary_excluded=FALSE AND
        to_char(entry_date,'YYYY-MM-DD') IN (SELECT period FROM school_salaries WHERE user_email=$1 AND length(period)=10)))`, [email])).rows;
    return { entries, workDates };
}

function movements({ entries, workDates }) {
    const dates = new Set(workDates.map(r => partyPeriod(r, r.period)));
    const groups = new Map();
    for (const row of entries) {
        let kind = row.payKind ?? row.pay_kind ?? '', period = row.period;
        if (!kind && row.direction === 'out' && !(row.salaryExcluded ?? row.salary_excluded) && dates.has(partyPeriod(row, row.date))) {
            kind = 'salary'; period = row.date;
        }
        if (!['salary','advance','refund','advance-refund'].includes(kind) || !period) continue;
        const refund = refundKind(kind);
        if (row.direction !== (refund ? 'in' : 'out')) continue;
        const bucket = kind === 'advance' || kind === 'advance-refund' ? 'advance' : 'salary';
        const key = JSON.stringify([...party(row), period, bucket]);
        if (!groups.has(key)) groups.set(key, new Map());
        // The UI stores minute precision. At the same minute a payout and its
        // refund may legitimately be recorded together; aggregate that minute.
        const stamp = row.date + 'T' + String(row.time || '00:00').slice(0, 5);
        const times = groups.get(key);
        times.set(stamp, (times.get(stamp) || 0n) + paise(row.amount) * (refund ? -1n : 1n));
    }
    return groups;
}

// Reject a newly created or increased deficit at any point in the cash-date
// timeline. Existing legacy mistakes are not deleted or silently rewritten;
// unrelated changes and corrections that reduce those deficits still work.
function assertNoNewRefundDeficit(before, after) {
    if (!before) return;
    const old = movements(before), next = movements(after);
    for (const key of new Set([...old.keys(), ...next.keys()])) {
        const previous = old.get(key) || new Map(), updated = next.get(key) || new Map();
        let oldBalance = 0n, newBalance = 0n;
        for (const stamp of [...new Set([...previous.keys(), ...updated.keys()])].sort()) {
            oldBalance += previous.get(stamp) || 0n;
            newBalance += updated.get(stamp) || 0n;
            const oldDeficit = oldBalance < 0n ? -oldBalance : 0n;
            const nextDeficit = newBalance < 0n ? -newBalance : 0n;
            if (nextDeficit > oldDeficit) {
                const [name, ref, period, kind] = JSON.parse(key);
                throw Object.assign(new Error(
                    `Cannot save this change: ${kind} refunds for ${name}${ref ? ' (' + ref + ')' : ''} in ${period} ` +
                    'cannot exceed actual payments already made in that period. Reduce or remove the refund before changing its supporting payment.'
                ), { status: 400 });
            }
        }
    }
}

function checkEntryChange(state, id, after) {
    if (!state) return;
    const entries = state.entries.filter(r => String(r.id) !== String(id));
    if (after) entries.push(after);
    assertNoNewRefundDeficit(state, { ...state, entries });
}

function checkFolderDelete(state, removedEntries, removedSettings) {
    if (!state) return;
    const ids = new Set(removedEntries.map(r => String(r.id)));
    const dates = new Set(removedSettings.map(r => partyPeriod(r, r.period)));
    assertNoNewRefundDeficit(state, {
        entries: state.entries.filter(r => !ids.has(String(r.id))),
        workDates: state.workDates.filter(r => !dates.has(partyPeriod(r, r.period)))
    });
}

module.exports = { readRefundState, checkEntryChange, checkFolderDelete, assertNoNewRefundDeficit };
