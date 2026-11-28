const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const box = { module: { exports: {} } };
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'bills/bill-account-filter.js'), 'utf8')}\n`
    + 'module.exports = { accountsUsedByBills, billMatchesAccountFilter };',
  box,
  { filename: 'bill-account-filter.js' },
);
const { accountsUsedByBills, billMatchesAccountFilter } = box.module.exports;

const accounts = [
  { account_id: 'checking' },
  { account_id: 'ring-loan' },
  { account_id: 'savings' },
  { account_id: 'unused' },
];
const ids = (list) => list.map((account) => account.account_id);

test('an account used only as a transfer destination is offered', () => {
  const bills = [{ account_id: 'checking', transfer_account_id: 'ring-loan' }];
  assert.deepEqual(ids(accountsUsedByBills(accounts, bills)), ['checking', 'ring-loan']);
});

test('an account used on both sides appears once, in the order the accounts come in', () => {
  const bills = [
    { account_id: 'savings', transfer_account_id: 'checking' },
    { account_id: 'checking', transfer_account_id: null },
    { account_id: 'checking' },
  ];
  assert.deepEqual(ids(accountsUsedByBills(accounts, bills)), ['checking', 'savings']);
});

test('an account no bill uses is not offered', () => {
  const bills = [{ account_id: 'checking', transfer_account_id: null }];
  assert.deepEqual(ids(accountsUsedByBills(accounts, bills)), ['checking']);
  assert.deepEqual(ids(accountsUsedByBills(accounts, [])), []);
});

test('a bill on an account the list does not hold adds nothing', () => {
  assert.deepEqual(ids(accountsUsedByBills(accounts, [{ account_id: 'archived' }])), []);
});

test('a transfer bill matches on either side', () => {
  const bill = { account_id: 'checking', transfer_account_id: 'ring-loan' };
  assert.equal(billMatchesAccountFilter(bill, 'checking'), true);
  assert.equal(billMatchesAccountFilter(bill, 'ring-loan'), true);
  assert.equal(billMatchesAccountFilter(bill, 'savings'), false);
});

test('a plain bill matches only its own account', () => {
  const bill = { account_id: 'checking', transfer_account_id: null };
  assert.equal(billMatchesAccountFilter(bill, 'checking'), true);
  assert.equal(billMatchesAccountFilter(bill, 'savings'), false);
});

test('with no account picked every bill matches, and a null transfer account matches nothing by accident', () => {
  assert.equal(billMatchesAccountFilter({ account_id: 'checking', transfer_account_id: null }, ''), true);
  assert.equal(billMatchesAccountFilter({ account_id: 'checking' }, ''), true);
  assert.equal(billMatchesAccountFilter({ account_id: 'checking', transfer_account_id: null }, null), true);
  // An empty pick is "all", not a search for bills whose transfer account is empty.
  assert.equal(billMatchesAccountFilter({ account_id: 'checking', transfer_account_id: undefined }, 'undefined'), false);
});
