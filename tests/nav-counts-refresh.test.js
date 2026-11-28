const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function fakeClock() {
  const pending = new Map();
  let nextId = 1;
  return {
    setTimeout(handler, ms) { const id = nextId++; pending.set(id, { handler, ms }); return id; },
    clearTimeout(id) { pending.delete(id); },
    pending,
    fire() { const due = [...pending.values()]; pending.clear(); due.forEach((timer) => timer.handler()); },
  };
}

function loadDebounce() {
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(`${read('shared/trailing-debounce.js')}\nmodule.exports = { createTrailingDebounce };`, sandbox);
  return sandbox.module.exports;
}

function loadRefreshRules() {
  const sandbox = { module: { exports: {} }, refreshNavCounts: async () => {} };
  vm.runInNewContext(
    `${read('shared/trailing-debounce.js')}\n${read('transactions/nav-counts-refresh.js')}\n`
    + 'module.exports = { writeMayChangeNavCounts, NAV_COUNTS_REFRESH_DELAY_MS };',
    sandbox,
  );
  return sandbox.module.exports;
}

// The real nav-sidebar.js with a fake fetch; each reply is held until the test releases it.
function loadNav() {
  const requests = [];
  const sandbox = {
    module: { exports: {} },
    window: { BACKEND_URL: 'http://api.test', location: { hash: '', pathname: '/x.html' } },
    document: { addEventListener() {}, body: { getAttribute: () => null }, getElementById: () => null },
    localStorage: { getItem: () => 'token' },
    fetch: (url) => new Promise((resolve) => {
      requests.push({ url, release: (body) => resolve({ ok: true, status: 200, json: async () => body }) });
    }),
  };
  vm.runInNewContext(
    `${read('nav-sidebar.js')}\nmodule.exports = { navCountsReplyUsable, refreshNavCounts, updateNavCounts };`,
    sandbox,
    { filename: 'nav-sidebar.js' },
  );
  return { nav: sandbox.module.exports, requests };
}

test('a burst of calls makes one run, after the quiet time', () => {
  const { createTrailingDebounce } = loadDebounce();
  const clock = fakeClock();
  let runs = 0;
  const debounced = createTrailingDebounce(() => { runs += 1; }, 500, clock);
  debounced();
  debounced();
  debounced();
  assert.equal(runs, 0);
  assert.equal(clock.pending.size, 1);
  assert.equal([...clock.pending.values()][0].ms, 500);
  clock.fire();
  assert.equal(runs, 1);
});

test('a call after a run starts a new burst', () => {
  const { createTrailingDebounce } = loadDebounce();
  const clock = fakeClock();
  let runs = 0;
  const debounced = createTrailingDebounce(() => { runs += 1; }, 500, clock);
  debounced();
  clock.fire();
  debounced();
  clock.fire();
  assert.equal(runs, 2);
});

test('only a successful write under a row path asks for a new count', () => {
  const { writeMayChangeNavCounts } = loadRefreshRules();
  const base = 'http://api.test/api';
  assert.equal(writeMayChangeNavCounts('PUT', `${base}/transactions/t1`, 200), true);
  assert.equal(writeMayChangeNavCounts('POST', `${base}/transactions/bulk-edit`, 200), true);
  assert.equal(writeMayChangeNavCounts('DELETE', `${base}/transactions/t1`, 204), true);
  assert.equal(writeMayChangeNavCounts('POST', `${base}/categorization/transactions/t1/category?x=1`, 200), true);
  assert.equal(writeMayChangeNavCounts('POST', `${base}/bills/b1/toggle`, 200), true);
  assert.equal(writeMayChangeNavCounts('GET', `${base}/transactions/`, 200), false);
  assert.equal(writeMayChangeNavCounts(undefined, `${base}/transactions/`, 200), false);
  assert.equal(writeMayChangeNavCounts('PUT', `${base}/transactions/t1`, 400), false);
  assert.equal(writeMayChangeNavCounts('PUT', `${base}/transactions/t1`, 500), false);
  assert.equal(writeMayChangeNavCounts('POST', `${base}/transactions/bulk-edit/preflight`, 200), false);
  assert.equal(writeMayChangeNavCounts('POST', `${base}/transactions/import/analyze`, 200), false);
  assert.equal(writeMayChangeNavCounts('PUT', `${base}/transactions/transaction_viewer_settings`, 200), false);
  assert.equal(writeMayChangeNavCounts('POST', `${base}/transactions/sync_transactions`, 200), false);
  assert.equal(writeMayChangeNavCounts('PATCH', `${base}/user/privacy`, 200), false);
});

test('a reply replaces the counts unless the page owns them or a newer request exists', () => {
  const { nav } = loadNav();
  assert.equal(nav.navCountsReplyUsable({ pageOwnsCounts: false, requestNumber: 2, latestRequestNumber: 2 }), true);
  assert.equal(nav.navCountsReplyUsable({ pageOwnsCounts: true, requestNumber: 2, latestRequestNumber: 2 }), false);
  assert.equal(nav.navCountsReplyUsable({ pageOwnsCounts: false, requestNumber: 1, latestRequestNumber: 2 }), false);
});

test('a refresh reads the counts from the API', async () => {
  const { nav, requests } = loadNav();
  const done = nav.refreshNavCounts();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /\/api\/categorization\/nav-counts$/);
  requests[0].release({ unanswered_count: 0, catch_all_label: 'U: U', catch_all_transactions: 78 });
  await done;
});

test('a refresh on a page that hands the nav its own counts makes no request', async () => {
  const { nav, requests } = loadNav();
  nav.updateNavCounts({ unansweredCount: 1 });
  await nav.refreshNavCounts();
  assert.equal(requests.length, 0);
});
