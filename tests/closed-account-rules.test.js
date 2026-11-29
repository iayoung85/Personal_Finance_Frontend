const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = relPath => fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

// The closed-account sentence is shared by every page, so each page's file
// is loaded after the shared file that holds it.
function load(relPath, exportNames, globals = {}) {
  const sandbox = { module: { exports: {} }, console, URLSearchParams, ...globals };
  vm.runInNewContext(
    `${read('shared/close-dialog-link.js')}\n${read(relPath)}\nmodule.exports = { ${exportNames} };`,
    sandbox,
    { filename: relPath },
  );
  return sandbox.module.exports;
}

const types = load(
  'transactions/transaction-types.js',
  'closedAccountEditBlock, closedPartnerEditReason, lockClosedAccountMenuItems, CLOSED_ACCOUNT_EDIT_REASON',
);
const accountsPage = load(
  'accounts/utils.js',
  'isBankClosed, groupBanksForSidebar, closeBankDisabledReason, isInvestmentSwitch, CLOSED_ACCOUNT_EDIT_REASON',
);
const investments = load('investments/utils.js', 'csvClosedAccountRefusal');

// ── A row on the transactions page ──────────────────────────

const pageAccounts = [
  { account_id: 'acc_open', account_name: 'Chase Checking' },
  { account_id: 'acc_closed', account_name: 'Wealthfront Cash', custom_name: 'Wealthfront', is_closed: true },
];

test('a row on a closed account is frozen with the closed sentence', () => {
  assert.deepEqual(plain(types.closedAccountEditBlock({ account_id: 'acc_closed' }, pageAccounts)), {
    code: 'account_closed',
    reason: 'This account is closed. Reopen it to change amounts, dates or rows.',
  });
  assert.equal(types.CLOSED_ACCOUNT_EDIT_REASON, 'This account is closed. Reopen it to change amounts, dates or rows.');
});

test('a live row whose transfer partner is on a closed account is frozen and names that account', () => {
  const liveSide = {
    account_id: 'acc_open',
    transfer_partner_account_id: 'acc_closed',
    transfer_partner_account_name: 'Wealthfront',
  };
  assert.deepEqual(plain(types.closedAccountEditBlock(liveSide, pageAccounts)), {
    code: 'transfer_partner_account_closed',
    reason: 'Its other side is on a closed account. Reopen Wealthfront first.',
  });
});

test('the partner sentence falls back to the name the page holds for the account', () => {
  const liveSide = { account_id: 'acc_open', transfer_partner_account_id: 'acc_closed' };
  assert.equal(
    types.closedAccountEditBlock(liveSide, pageAccounts).reason,
    'Its other side is on a closed account. Reopen Wealthfront first.',
  );
  assert.equal(types.closedPartnerEditReason(''), 'Its other side is on a closed account. Reopen that account first.');
});

test('a row with nothing closed on either side is not frozen', () => {
  assert.equal(types.closedAccountEditBlock({ account_id: 'acc_open' }, pageAccounts), null);
  assert.equal(
    types.closedAccountEditBlock({ account_id: 'acc_open', transfer_partner_account_id: 'acc_other' }, pageAccounts),
    null,
  );
  assert.equal(types.closedAccountEditBlock({ account_id: 'acc_closed' }, [{ account_id: 'acc_closed' }]), null);
  assert.equal(types.closedAccountEditBlock(null, pageAccounts), null);
  assert.equal(types.closedAccountEditBlock({ account_id: 'acc_closed' }, undefined), null);
});

test('a bank row known by its Plaid account id is still found on its closed account', () => {
  assert.equal(
    types.closedAccountEditBlock({ plaid_account_id: 'acc_closed' }, pageAccounts).code,
    'account_closed',
  );
});

const menu = () => [
  { action: 'modify' }, { action: 'delete' }, { action: 'hide' }, { action: 'make-transfer' },
  { action: 'reset-plaid-amount' }, { action: 'move-to-account' }, { action: 'edit-investment-balance' },
  { action: 'add-trending' }, { action: 'match-to-adjacent' },
];
const disabledActions = items => items.filter(item => item.disabled).map(item => item.action);

test('on a closed account the menu disables what adds, deletes or moves a row or changes an amount, with the reason', () => {
  const closedBlock = types.closedAccountEditBlock({ account_id: 'acc_closed' }, pageAccounts);
  const items = types.lockClosedAccountMenuItems(menu(), closedBlock);
  assert.deepEqual(disabledActions(items), [
    'delete', 'reset-plaid-amount', 'move-to-account', 'edit-investment-balance', 'add-trending', 'match-to-adjacent',
  ]);
  assert.ok(items.filter(item => item.disabled).every(item => item.disabledReason === types.CLOSED_ACCOUNT_EDIT_REASON));
  // Category, memo and name edits, hide and transfer linking stay as they were.
  assert.deepEqual(items.filter(item => !item.disabled).map(item => item.action), ['modify', 'hide', 'make-transfer']);
});

test('on a live row paired with a closed account only the changes that reach the partner are disabled', () => {
  const closedBlock = types.closedAccountEditBlock(
    { account_id: 'acc_open', transfer_partner_account_id: 'acc_closed' }, pageAccounts);
  const items = types.lockClosedAccountMenuItems(menu(), closedBlock);
  assert.deepEqual(disabledActions(items), ['delete', 'reset-plaid-amount', 'match-to-adjacent']);
  assert.ok(items.filter(item => item.disabled).every(item => /Reopen Wealthfront first\.$/.test(item.disabledReason)));
});

test('an item already disabled keeps its own reason, and no block changes nothing', () => {
  const items = [{ action: 'delete', disabled: true, disabledReason: 'Waiting on its match' }];
  types.lockClosedAccountMenuItems(items, { code: 'account_closed', reason: types.CLOSED_ACCOUNT_EDIT_REASON });
  assert.equal(items[0].disabledReason, 'Waiting on its match');
  assert.deepEqual(disabledActions(types.lockClosedAccountMenuItems(menu(), null)), []);
});

// ── The Accounts page ───────────────────────────────────────

const bank = (bankId, accounts, extra = {}) => ({ bank_id: bankId, accounts, connection_status: 'manual', ...extra });

test('a bank is closed when it has accounts and every one of them is closed', () => {
  assert.equal(accountsPage.isBankClosed(bank('a', [{ is_closed: true }, { is_closed: true }])), true);
  assert.equal(accountsPage.isBankClosed(bank('b', [{ is_closed: true }, { is_closed: false }])), false);
  assert.equal(accountsPage.isBankClosed(bank('c', [])), false);
  assert.equal(accountsPage.isBankClosed(null), false);
});

test('the sidebar groups a bank whose every account is closed, and an archived bank stays under Archived', () => {
  const groups = accountsPage.groupBanksForSidebar([
    bank('live', [{ is_closed: false }]),
    bank('mixed', [{ is_closed: true }, { is_closed: false }]),
    bank('finished', [{ is_closed: true }]),
    bank('partner', [{ is_closed: true }], { is_archived: true }),
    bank('empty', []),
  ]);
  assert.deepEqual(plain(groups.active.map(entry => entry.bank_id)), ['live', 'mixed', 'empty']);
  assert.deepEqual(plain(groups.closed.map(entry => entry.bank_id)), ['finished']);
  assert.deepEqual(plain(groups.archived.map(entry => entry.bank_id)), ['partner']);
});

test('Close Bank is disabled with a reason for a bank with no accounts or with nothing left to close', () => {
  assert.equal(accountsPage.closeBankDisabledReason(bank('empty', [])), 'This bank has no accounts to close.');
  assert.equal(
    accountsPage.closeBankDisabledReason(bank('finished', [{ is_closed: true }])),
    'Every account under this bank is closed already. Reopen an account from its own page.',
  );
  assert.equal(accountsPage.closeBankDisabledReason(bank('live', [{ is_closed: false }])), '');
});

test('a linked bank whose accounts are all closed still offers Close, since closing is what disconnects it', () => {
  assert.equal(
    accountsPage.closeBankDisabledReason(bank('finished', [{ is_closed: true }], { connection_status: 'linked' })),
    '',
  );
});

test('only a change to or from an investment account is the switch a closed account refuses', () => {
  assert.equal(accountsPage.isInvestmentSwitch('depository', 'investment'), true);
  assert.equal(accountsPage.isInvestmentSwitch('investment', 'credit'), true);
  assert.equal(accountsPage.isInvestmentSwitch('depository', 'credit'), false);
  assert.equal(accountsPage.isInvestmentSwitch('investment', 'investment'), false);
  // The Accounts page shows the same closed-account sentence as the Transactions page.
  assert.equal(accountsPage.CLOSED_ACCOUNT_EDIT_REASON, types.CLOSED_ACCOUNT_EDIT_REASON);
});

// ── The Investments page ────────────────────────────────────

test('the holdings file preview shows the refusal in the words the server gave', () => {
  const refusal = {
    error: 'Wealthfront is closed, so its holdings cannot be imported. Reopen it first.',
    reason: 'holdings_account_closed',
    account_names: ['Wealthfront'],
    account_name: 'Wealthfront',
  };
  assert.equal(
    investments.csvClosedAccountRefusal({ can_import: false, closed_accounts: ['Wealthfront'], refusal }),
    refusal.error,
  );
});

test('with no refusal body the closed accounts are still named', () => {
  assert.equal(
    investments.csvClosedAccountRefusal({ can_import: false, closed_accounts: ['Wealthfront'], refusal: null }),
    'Wealthfront is closed, so its holdings cannot be imported. Reopen it first.',
  );
  assert.equal(
    investments.csvClosedAccountRefusal({ can_import: false, closed_accounts: ['Wealthfront', 'TIAA'] }),
    'Wealthfront, TIAA are closed, so their holdings cannot be imported. Reopen them first.',
  );
});

test('a preview with no closed account gives no refusal', () => {
  assert.equal(investments.csvClosedAccountRefusal({ can_import: true, closed_accounts: [], refusal: null }), '');
  assert.equal(investments.csvClosedAccountRefusal({ can_import: false }), '');
  assert.equal(investments.csvClosedAccountRefusal(null), '');
});
