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

// ── An account a form or a row already has ──────────────────

const loadListed = () => {
  const listedBox = { module: { exports: {} } };
  vm.runInNewContext(
    `${fs.readFileSync(path.join(__dirname, '..', 'shared/account-offered.js'), 'utf8')}\n`
      + 'module.exports = { isAccountListedInPicker, accountPickerLabel, isAccountArchived };',
    listedBox,
    { filename: 'account-offered.js' },
  );
  return listedBox.module.exports;
};

test('a picker lists an offered account, and keeps the one already picked whatever its state', () => {
  const { isAccountListedInPicker } = loadListed();
  assert.equal(isAccountListedInPicker({ account_id: 'open' }, null), true);
  assert.equal(isAccountListedInPicker({ account_id: 'closed', is_closed: true }, 'closed'), true);
  assert.equal(isAccountListedInPicker({ account_id: 'hidden', is_hidden: true }, 'hidden'), true);
});

test('a closed or hidden account that is not already picked is never newly listed', () => {
  const { isAccountListedInPicker } = loadListed();
  assert.equal(isAccountListedInPicker({ account_id: 'closed', is_closed: true }, 'other'), false);
  assert.equal(isAccountListedInPicker({ account_id: 'hidden', is_hidden: true }, null), false);
  assert.equal(isAccountListedInPicker({ account_id: 'hidden', is_hidden: true }, ''), false);
  assert.equal(isAccountListedInPicker(null, 'x'), false);
});

test('an account kept in a picker is marked with why it is not offered', () => {
  const { accountPickerLabel } = loadListed();
  assert.equal(accountPickerLabel('Chase - Card', { account_id: 'a' }), 'Chase - Card');
  assert.equal(accountPickerLabel('Chase - Card', { account_id: 'a', is_closed: true }), 'Chase - Card (closed)');
  assert.equal(accountPickerLabel('Chase - Card', { account_id: 'a', is_closed: true, is_hidden: true }), 'Chase - Card (closed)');
  assert.equal(accountPickerLabel('Chase - Card', { account_id: 'a', is_hidden: true }), 'Chase - Card (hidden)');
  assert.equal(accountPickerLabel('Chase - Card', { account_id: 'a', is_archived: true }), 'Chase - Card (archived)');
});

test('an account is archived by its own flag or its archived status, and the offered test uses the same answer', () => {
  const { isAccountArchived } = loadListed();
  assert.equal(isAccountArchived({ is_archived: true }), true);
  assert.equal(isAccountArchived({ status: 'archived' }), true);
  assert.equal(isAccountArchived({ is_archived: false, status: 'active' }), false);
  assert.equal(isAccountArchived(null), false);
});
