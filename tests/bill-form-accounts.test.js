const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const plain = (value) => JSON.parse(JSON.stringify(value));

// The bill form, with the shared offered rule it applies.
const modalBox = {
  module: { exports: {} },
  console,
  formatCurrency: () => '',
  document: { addEventListener() {} },
};
vm.runInNewContext(
  `${read('shared/account-offered.js')}\n${read('bills/modal.js')}\n`
    + 'module.exports = { billModalAccountChoices };',
  modalBox,
  { filename: 'modal.js' },
);
const { billModalAccountChoices } = modalBox.module.exports;

// The Bills page's account read and its filter, against a faked API.
function loadBillsApi(banks) {
  const apiBox = {
    module: { exports: {} },
    console,
    BACKEND_URL: 'http://api',
    authenticatedFetch: async () => ({ ok: true, json: async () => ({ banks }) }),
  };
  vm.runInNewContext(
    `${read('shared/account-offered.js')}\n${read('bills/api.js')}\n${read('bills/bill-account-filter.js')}\n`
      + 'module.exports = { fetchAccounts, accountsUsedByBills };',
    apiBox,
    { filename: 'bills-api.js' },
  );
  return apiBox.module.exports;
}

const ACCOUNTS = [
  { account_id: 'chk', display_name: 'Chase - Checking' },
  { account_id: 'card', display_name: 'Chase - Old Card', is_closed: true },
  { account_id: 'loan', display_name: 'Chase - Ring Loan', is_closed: true },
  { account_id: 'sav', display_name: 'Ally - Savings', is_hidden: true },
];
const ids = (list) => plain(list.map((account) => account.account_id));
const names = (list) => plain(list.map((account) => account.display_name));

test('a bill on a closed account opens with that account listed, marked closed', () => {
  const choices = billModalAccountChoices(ACCOUNTS, { account_id: 'card', transfer_account_id: null });
  assert.deepEqual(ids(choices.accountChoices), ['chk', 'card']);
  assert.deepEqual(names(choices.accountChoices), ['Chase - Checking', 'Chase - Old Card (closed)']);
});

test('a transfer bill keeps its destination, marked closed, in the transfer list only', () => {
  const choices = billModalAccountChoices(ACCOUNTS, { account_id: 'chk', transfer_account_id: 'loan' });
  assert.deepEqual(ids(choices.accountChoices), ['chk']);
  assert.deepEqual(ids(choices.transferChoices), ['chk', 'loan']);
  assert.equal(choices.transferChoices[1].display_name, 'Chase - Ring Loan (closed)');
  // Picking it again writes the account's label, never the mark.
  assert.equal(choices.transferChoices[1].transfer_label, '[Chase - Ring Loan]');
});

test('a bill on a hidden account keeps it, marked hidden', () => {
  const choices = billModalAccountChoices(ACCOUNTS, { account_id: 'sav' });
  assert.deepEqual(names(choices.accountChoices), ['Chase - Checking', 'Ally - Savings (hidden)']);
});

test('a new bill is offered only the accounts a picker offers', () => {
  const choices = billModalAccountChoices(ACCOUNTS, null);
  assert.deepEqual(ids(choices.accountChoices), ['chk']);
  assert.deepEqual(ids(choices.transferChoices), ['chk']);
});

test('the Bills page reads closed and hidden accounts with their state, so a form and the filter can keep them', async () => {
  const { fetchAccounts } = loadBillsApi([{
    bank_name: 'Chase',
    accounts: [
      { account_id: 'chk', account_name: 'Checking' },
      { account_id: 'card', account_name: 'Old Card', is_closed: true },
      { account_id: 'sav', account_name: 'Savings', is_hidden: true },
    ],
  }]);
  const accounts = await fetchAccounts();
  assert.deepEqual(ids(accounts), ['chk', 'card', 'sav']);
  const card = accounts.find((account) => account.account_id === 'card');
  assert.equal(card.is_closed, true);
  assert.equal(card.display_name, 'Chase - Old Card');
});

test('the Bills page filter offers a closed account that a bill uses', async () => {
  const api = loadBillsApi([{
    bank_name: 'Chase',
    accounts: [
      { account_id: 'chk', account_name: 'Checking' },
      { account_id: 'card', account_name: 'Old Card', is_closed: true },
      { account_id: 'gone', account_name: 'Gone', is_closed: true },
    ],
  }]);
  const accounts = await api.fetchAccounts();
  const used = api.accountsUsedByBills(accounts, [{ account_id: 'card' }, { account_id: 'chk' }]);
  assert.deepEqual(ids(used), ['chk', 'card']);
});

test('the Bills page names a bank by the name the user gave it', async () => {
  const { fetchAccounts } = loadBillsApi([
    { bank_name: 'Unknown Bank', custom_name: 'My Assets', accounts: [{ account_id: 'fsa', account_name: 'Childcare FSA' }] },
    { bank_name: 'Chase', custom_name: null, accounts: [{ account_id: 'chk', account_name: 'Checking' }] },
  ]);
  const accounts = await fetchAccounts();
  const nameOf = (id) => accounts.find((account) => account.account_id === id).display_name;
  assert.equal(nameOf('fsa'), 'My Assets - Childcare FSA');
  assert.equal(nameOf('chk'), 'Chase - Checking');
});
