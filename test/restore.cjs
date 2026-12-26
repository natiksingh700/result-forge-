'use strict';
// Start a second instance against a brand-new local database. Never connect to a remote host.
const { Client } = require('pg');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const path = require('node:path');
module.exports = async (backup, pass) => {
    assert.equal(process.env.RF_DISPOSABLE, 'yes');
    const db = new URL(process.env.DATABASE_URL);
    assert.equal(db.hostname, '127.0.0.1');
    assert(process.env.AUTH_TOKEN_SECRET);
    const admin = new Client({ connectionString: db.href });
    await admin.connect();
    const name = 'school_' + randomUUID().replaceAll('-', '');
    try {
        await admin.query('CREATE DATABASE ' + name);
    } finally {
        await admin.end();
    }
    db.pathname = '/' + name;
    const start = async () => {
        const child = spawn(process.execPath, [path.join(__dirname, '../server.js')], {
            env: { ...process.env, PORT: '5094', DATABASE_URL: db.href },
            stdio: ['ignore', 'ignore', 'inherit'],
        });
        for (let attempt = 0; attempt < 60; attempt++) {
            await delay(150);
            if ((await fetch('http://127.0.0.1:5094/api/health').catch(() => null))?.ok) return child;
        }
        child.kill();
        throw Error('Second school server did not start.');
    };
    let token = '';
    async function request(route, body) {
        const response = await fetch('http://127.0.0.1:5094/api/' + route, {
            method: body ? 'POST' : 'GET',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify(body),
        });
        const data = await response.json();
        assert(response.ok, data.error || route);
        return data;
    }
    const stop = (child) =>
        new Promise((resolve) => {
            child.once('exit', resolve);
            child.kill();
        });
    let child = await start();
    try {
        const user = { email: backup.archive.email, pass, inviteCode: process.env.SIGNUP_CODE };
        await request('auth/signup', user);
        token = (await request('auth/login', user)).token;
        const restored = await request('school-restore', backup);
        assert.deepEqual(restored.conflicts, []);
        assert(restored.added > 0);
        await stop(child);
        child = await start();
        token = (await request('auth/login', user)).token;
        const repeated = await request('school-restore', backup);
        assert.equal(repeated.added, 0);
        assert.deepEqual(repeated.conflicts, []);
        const again = (await request('school-backup')).archive.data;
        for (const [table, rows] of Object.entries(backup.archive.data)) {
            if (table !== 'audit_events') assert.equal(again[table].length, rows.length, table);
            const normalize = (row) => {
                const copy = { ...row };
                if (
                    [
                        'audit_events',
                        'fee_ledger_years',
                        'fee_ledger_payments',
                        'fee_ledger_month_discounts',
                    ].includes(table)
                )
                    delete copy.id;
                return JSON.stringify(copy);
            };
            const values = new Set(again[table].map(normalize));
            assert(
                rows.every((x) => values.has(normalize(x))),
                table,
            );
        }
        console.log('PASS independent database restore, all archived rows, populated restart and replay');
    } finally {
        if (child.exitCode === null && child.signalCode === null) await stop(child);
    }
};
