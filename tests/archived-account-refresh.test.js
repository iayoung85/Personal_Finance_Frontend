const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const box = { module: { exports: {} } };
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'transactions/sync-refresh-plan.js'), 'utf8')}\n`
    + 'module.exports = { accountRefreshStep };',
  box,
  { filename: 'sync-refresh-plan.js' },
);
const { accountRefreshStep } = box.module.exports;

const held = [{ account_id: 'checking' }, { account_id: 'savings' }];

test('no account id means a full fetch', () => {
  assert.equal(accountRefreshStep(held, null, false), 'full');
  assert.equal(accountRefreshStep(held, '', false), 'full');
});

test('an account the page holds is fetched', () => {
  assert.equal(accountRefreshStep(held, 'savings', false), 'fetch');
});

test('an account the page does not hold triggers one accounts reload', () => {
  assert.equal(accountRefreshStep(held, 'archived', false), 'reload');
});

test('after the reload an account that is still absent is skipped, never requested', () => {
  assert.equal(accountRefreshStep(held, 'archived', true), 'skip');
});

test('an account the reload brought in is fetched', () => {
  assert.equal(accountRefreshStep([...held, { account_id: 'new' }], 'new', true), 'fetch');
});

test('an empty or missing account list reloads first', () => {
  assert.equal(accountRefreshStep([], 'checking', false), 'reload');
  assert.equal(accountRefreshStep(undefined, 'checking', true), 'skip');
});
