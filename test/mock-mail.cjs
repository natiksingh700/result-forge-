'use strict';
// Preload only in the disposable acceptance server. Never contact the provider.
const assert = require('node:assert/strict');
assert.equal(process.env.RF_DISPOSABLE, 'yes');
assert.equal(new URL(process.env.DATABASE_URL).hostname, '127.0.0.1');
assert(process.env.RF_MOCK_EMAIL);
process.env.RESEND_API_KEY = 'mock';
global.fetch = async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails');
    const body = JSON.parse(options.body);
    assert(String(body.to).endsWith('@example.invalid'));
    require('node:fs').writeFileSync(process.env.RF_MOCK_EMAIL, options.body, { mode: 0o600 });
    return Response.json({ id: 'local-test' });
};
