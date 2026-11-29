const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

const sandbox = {
  module: { exports: {} },
  console,
  URLSearchParams,
  escapeHtml: (text) => String(text || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'),
};
vm.runInNewContext(
  `${read('shared/close-dialog-link.js')}\n${read('transactions/transaction-types.js')}\n${read('transactions/resolution.js')}\n`
    + 'module.exports = { resolutionOrphanRowHtml, CLOSED_ACCOUNT_EDIT_REASON };',
  sandbox,
  { filename: 'resolution.js' },
);
const { resolutionOrphanRowHtml, CLOSED_ACCOUNT_EDIT_REASON } = sandbox.module.exports;

const pageAccounts = [
  { account_id: 'acc_open', account_name: 'Chase Checking' },
  { account_id: 'acc_closed', account_name: 'Old Card', is_closed: true },
];
const orphan = (accountId) => ({
  transaction_id: 'txn_1', account_id: accountId, date: '2026-11-01', description: 'Lost', amount: 5, user_category: 'Food',
});
const buttonsOf = (html) => html.match(/<button[^>]*>/g) || [];

test('an orphan on a closed account shows Delete and Force match disabled with the closed reason', () => {
  const html = resolutionOrphanRowHtml(orphan('acc_closed'), pageAccounts);
  const buttons = buttonsOf(html);
  assert.equal(buttons.length, 2);
  buttons.forEach((button) => {
    assert.match(button, / disabled/);
    assert.match(button, new RegExp(`title="${CLOSED_ACCOUNT_EDIT_REASON.replace(/\./g, '\\.')}"`));
    assert.doesNotMatch(button, /onclick/);
  });
  assert.match(html, /class="recon-missing-checkbox"[^>]* disabled/);
});

test('an orphan on an open account keeps its actions', () => {
  const html = resolutionOrphanRowHtml(orphan('acc_open'), pageAccounts);
  const buttons = buttonsOf(html);
  assert.match(buttons[0], /onclick="_singleOrphanedAction\('txn_1', 'delete'\)"/);
  assert.match(buttons[1], /onclick="_startForceMatchFromModal\('txn_1'\)"/);
  buttons.forEach((button) => assert.doesNotMatch(button, / disabled/));
  assert.doesNotMatch(html, /recon-missing-checkbox"[^>]* disabled/);
});
