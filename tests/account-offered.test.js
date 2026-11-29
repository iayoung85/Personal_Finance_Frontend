const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const box = { module: { exports: {} } };
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'shared/account-offered.js'), 'utf8')}\n`
    + 'module.exports = { isAccountOffered };',
  box,
  { filename: 'account-offered.js' },
);
const { isAccountOffered } = box.module.exports;

test('an open account of yours that is in sight is offered', () => {
  assert.equal(isAccountOffered({ account_id: 'a' }), true);
  assert.equal(isAccountOffered({ account_id: 'a', is_archived: false, is_hidden: false, is_closed: false }), true);
});

test('an archived, a hidden and a closed account are each left out', () => {
  assert.equal(isAccountOffered({ account_id: 'a', is_archived: true }), false);
  assert.equal(isAccountOffered({ account_id: 'a', status: 'archived' }), false);
  assert.equal(isAccountOffered({ account_id: 'a', is_hidden: true }), false);
  assert.equal(isAccountOffered({ account_id: 'a', is_closed: true }), false);
});

test('a closed account is left out whether or not it is also hidden', () => {
  assert.equal(isAccountOffered({ account_id: 'a', is_closed: true, is_hidden: true }), false);
  assert.equal(isAccountOffered({ account_id: 'a', is_closed: true, is_hidden: false }), false);
});

test('no account is not offered', () => {
  assert.equal(isAccountOffered(null), false);
  assert.equal(isAccountOffered(undefined), false);
});

test('it works as a filter over the accounts a page holds', () => {
  const accounts = [
    { account_id: 'open' },
    { account_id: 'hidden', is_hidden: true },
    { account_id: 'closed', is_closed: true },
    { account_id: 'archived', is_archived: true },
  ];
  assert.deepEqual(accounts.filter(isAccountOffered).map(account => account.account_id), ['open']);
});
