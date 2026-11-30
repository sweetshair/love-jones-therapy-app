const { test } = require('node:test');
const assert = require('node:assert/strict');
const { signupSummary } = require('../netlify/functions/_shared/signup-summary');
const { createRequire } = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const now = Date.parse('2026-11-29T12:00:00Z');
const account = (age, verified = true) => ({ emailVerified: verified,
  metadata: { creationTime: new Date(now - age * 86400000).toISOString() },
  uid: 'private-uid', email: 'private@example.test', passwordHash: 'never-return' });

test('counts every Auth page, including owner/test/disabled accounts, with rolling date boundaries', async () => {
  const calls = [];
  const result = await signupSummary({ listUsers: async (size, token) => {
    calls.push([size, token]);
    return token ? { users: [account(30), account(31, false), { ...account(1), disabled: true }] }
      : { users: [account(0), account(7), account(8), account(-1), { metadata: { creationTime: 'invalid' } }], pageToken: 'next' };
  } }, now);
  assert.deepEqual(result, { totalAccounts: 8, verifiedAccounts: 6, signups7Days: 3, signups30Days: 5, checkedAt: new Date(now).toISOString() });
  assert.deepEqual(calls, [[1000, undefined], [1000, 'next']]);
  assert.doesNotMatch(JSON.stringify(result), /private|password|never-return/);
});
test('empty project gives actual zeroes; pagination failure never returns a partial count', async () => {
  assert.equal((await signupSummary({ listUsers: async () => ({ users: [] }) }, now)).totalAccounts, 0);
  await assert.rejects(signupSummary({ listUsers: async () => ({ users: [account(0)], pageToken: 'repeated' }) }, now));
  let pages = 0;
  await assert.rejects(signupSummary({ listUsers: async () => {
    if (pages++) throw Error('private upstream details');
    return { users: [account(0)], pageToken: 'next' };
  } }, now));
});
function handler({ identity = { uid: 'admin', email_verified: true }, admins = 'admin', suspended = false, deleted = false, failure = false } = {}) {
  const file = path.resolve(__dirname, '../netlify/functions/moderate-reports.js');
  const localRequire = createRequire(file), result = {};
  let reads = 0;
  vm.compileFunction(fs.readFileSync(file, 'utf8'), ['exports', 'require', 'process'], { filename: file })(result,
    name => name === './_shared/firebase-admin' ? {
      authenticatedUser: async (_, checkRevoked) => { assert.equal(checkRevoked, true); return identity; },
      firestore: () => ({ collection: name => ({ doc: () => ({ get: async () => ({ exists: name === 'accountSuspensions' ? suspended : deleted }) }) }) }),
      authAdmin: () => ({ listUsers: async () => { reads++; if (failure) throw Error('private credentials'); return { users: [account(0)] }; } })
    } : localRequire(name), { env: { MODERATOR_UIDS: admins } });
  return { request: method => result.handler({ httpMethod: method || 'GET', queryStringParameters: { action: 'summary' } }), reads: () => reads };
}
test('summary never enumerates accounts for anonymous, ordinary, unverified, deleted or suspended users', async () => {
  for (const options of [{ identity: null }, { admins: '' }, { identity: { uid: 'other', email_verified: true, admin: true } },
    { identity: { uid: 'admin', email_verified: false } }, { deleted: true }, { suspended: true }]) {
    const app = handler(options);
    assert.ok([401, 403].includes((await app.request()).statusCode));
    assert.equal(app.reads(), 0);
  }
});
test('verified exact administrator gets private counts; upstream errors are sanitized and not zeroes', async () => {
  const response = await handler().request();
  assert.equal(response.statusCode, 200);
  assert.match(response.headers['Cache-Control'], /no-store/);
  assert.equal(JSON.parse(response.body).totalAccounts, 1);
  assert.doesNotMatch(response.body, /private|password/);
  const failed = await handler({ failure: true }).request();
  assert.equal(failed.statusCode, 503);
  assert.deepEqual(JSON.parse(failed.body), { error: 'Signup totals are unavailable. Please retry.' });
  const app = handler(); assert.equal((await app.request('DELETE')).statusCode, 405); assert.equal(app.reads(), 0);
});
