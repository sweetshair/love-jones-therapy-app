const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../moderation.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
function setup(summaryResponse = { totalAccounts: 18, verifiedAccounts: 12, signups7Days: 0, signups30Days: 3, checkedAt: '2026-11-29T12:00:00Z' }) {
  const nodes = new Map(), events = {}, requests = [];
  const node = () => ({ textContent: '', hidden: true, disabled: false, value: 'new', children: [],
    append(...children) { this.children.push(...children); }, replaceChildren() { this.children = []; }, focus() {} });
  const get = id => { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); };
  let user = { uid: 'admin' }, allowed = true, response = summaryResponse;
  const context = { location: { hostname: 'deploy-preview-13--example.test' },
    document: { getElementById: get, createElement: node },
    window: { addEventListener: (name, fn) => { events[name] = fn; }, confirm: () => true,
      ljtFirebase: { currentUser: () => user, getCurrentUserIdToken: async () => 'test' } },
    fetch: async (url, options) => {
      requests.push(url); assert.equal(options.cache, 'no-store'); assert.equal(options.headers.Authorization, 'Bearer test');
      let data = url.includes('action=access') ? { allowed }
        : url.includes('action=summary') ? await (typeof response === 'function' ? response() : response)
        : { reports: [], next: null, suspensionEnabled: false };
      return { ok: !data.error, json: async () => data };
    }
  };
  vm.runInNewContext(source, context);
  return { get, requests, setResponse: value => { response = value; },
    switchUser: async value => { user = value; allowed = false; await events['ljt-auth-change'](); },
    ready: tick };
}
test('authorized dashboard shows genuine counts including zero, and explains disabled suspensions', async () => {
  const app = setup(); await app.ready();
  assert.equal(app.get('summary').hidden, false);
  assert.equal(app.get('totalAccounts').textContent, '18');
  assert.equal(app.get('signups7Days').textContent, '0');
  assert.match(app.get('summaryStatus').textContent, /Checked/);
  assert.equal(app.get('suspensionNotice').hidden, false);
  assert.equal(app.get('suspensionHelp').hidden, true);
});
test('failed refresh clears stale totals rather than displaying zero or old values', async () => {
  const app = setup(); await app.ready();
  app.setResponse({ error: 'Signup totals are unavailable. Please retry.' });
  await app.get('refreshSummary').onclick();
  assert.equal(app.get('totalAccounts').textContent, '—');
  assert.match(app.get('summaryStatus').textContent, /unavailable/);
  assert.equal(app.get('refreshSummary').disabled, false);
});
test('account switch clears counts and late responses cannot populate an ordinary account', async () => {
  const app = setup(); await app.ready();
  let finish;
  app.setResponse(() => new Promise(resolve => { finish = resolve; }));
  const pending = app.get('refreshSummary').onclick(); await tick();
  await app.switchUser({ uid: 'ordinary' });
  finish({ totalAccounts: 999, verifiedAccounts: 999, signups7Days: 999, signups30Days: 999, checkedAt: '2026-11-29T12:00:00Z' });
  await pending;
  assert.equal(app.get('summary').hidden, true);
  assert.equal(app.get('totalAccounts').textContent, '—');
  assert.equal(app.requests.filter(url => url.includes('summary')).length, 2);
  assert.match(app.get('status').textContent, /Administrator access is required/);
});
