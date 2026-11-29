const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = relPath => fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

const box = { module: { exports: {} } };
vm.runInNewContext(
  `${read('shared/account-offered.js')}\n${read('accounts/utils.js')}\n${read('accounts/archive-dialog-text.js')}\n${read('accounts/account-set-picker-text.js')}\n`
    + 'module.exports = { buildAccountSetPickerModel, accountSetRequest, accountSetCheckRequest, '
    + 'accountSetTickBank, accountSetTickHidden, accountSetBankTickState, accountSetNextState, '
    + 'accountSetKeepSelectable, buildArchiveDialogModel, archiveConfirmState, archivePreviewWithRefusal, '
    + 'archiveSuccessMessage, ARCHIVE_SCOPE_SET, '
    + 'ACCOUNT_SET_MODE_ARCHIVE, ACCOUNT_SET_MODE_UNARCHIVE, ACCOUNT_SET_MODE_CLOSE };',
  box,
  { filename: 'account-set-picker-text.js' },
);
const {
  buildAccountSetPickerModel, accountSetRequest, accountSetCheckRequest,
  accountSetTickBank, accountSetTickHidden, accountSetBankTickState, accountSetNextState,
  accountSetKeepSelectable, buildArchiveDialogModel, archiveConfirmState, archivePreviewWithRefusal,
  archiveSuccessMessage, ARCHIVE_SCOPE_SET,
  ACCOUNT_SET_MODE_ARCHIVE, ACCOUNT_SET_MODE_UNARCHIVE, ACCOUNT_SET_MODE_CLOSE,
} = box.module.exports;

function account(id, name, extra = {}) {
  return {
    account_id: id,
    account_name: name,
    custom_name: null,
    account_category: 'depository',
    account_subcategory: 'checking',
    current_balance: '0.00',
    is_archived: false,
    is_hidden: false,
    is_closed: false,
    ...extra,
  };
}

// Chase: a live bank with a closed account under it.
// Wealthfront: every account hidden.
// Partner Bank: archived as a bank.
// Ally: one account archived on its own, one live.
const BANKS = [
  {
    bank_id: 'bank_wf', bank_name: 'Wealthfront', is_archived: false,
    accounts: [account('acc_wf_cash', 'Cash', { is_hidden: true }), account('acc_wf_inv', 'Invest', { is_hidden: true })],
  },
  {
    bank_id: 'bank_chase', bank_name: 'Chase', is_archived: false,
    accounts: [
      account('acc_chk', 'Checking', { current_balance: '812.40' }),
      account('acc_card', 'Old Card', { is_hidden: true, account_subcategory: 'credit card' }),
      account('acc_closed', 'Closed Savings', { is_closed: true }),
    ],
  },
  {
    bank_id: 'bank_partner', bank_name: 'Partner Bank', is_archived: true,
    accounts: [
      account('acc_p_chk', 'Partner Checking', { is_archived: true }),
      account('acc_p_card', 'Partner Card', { is_archived: true, is_closed: true }),
    ],
  },
  {
    bank_id: 'bank_ally', bank_name: 'Ally', is_archived: false,
    accounts: [account('acc_ally_sav', 'Savings', { is_archived: true }), account('acc_ally_spend', 'Spending')],
  },
];

const listing = model => model.groups.map(group => [group.name, group.accounts.map(entry => entry.name)]);
const entryOf = (model, accountId) => model.groups.flatMap(group => group.accounts).find(entry => entry.accountId === accountId);
const groupOf = (model, bankId) => model.groups.find(group => group.bankId === bankId);

// ── What each mode lists ────────────────────────────────────

test('archive lists the open accounts that are not archived, grouped by bank, with hidden ones marked', () => {
  const model = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_ARCHIVE);
  assert.equal(model.title, 'Archive Accounts');
  assert.deepEqual(plain(listing(model)), [
    ['Ally', ['Spending']],
    ['Chase', ['Checking', 'Old Card']],
    ['Wealthfront', ['Cash', 'Invest']],
  ]);
  assert.equal(model.listedCount, 5);
  assert.deepEqual(plain(entryOf(model, 'acc_card').tags), ['Hidden']);
  assert.deepEqual(plain(entryOf(model, 'acc_chk').tags), []);
  assert.equal(entryOf(model, 'acc_chk').detail, 'checking · $812.40');
});

test('close lists the same accounts as archive', () => {
  const archiveModel = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_ARCHIVE);
  const closeModel = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_CLOSE);
  assert.equal(closeModel.title, 'Close Accounts');
  assert.deepEqual(plain(listing(closeModel)), plain(listing(archiveModel)));
});

test('unarchive lists the archived accounts, by their own flag or their bank, closed ones marked', () => {
  const model = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_UNARCHIVE);
  assert.equal(model.title, 'Unarchive Accounts');
  assert.deepEqual(plain(listing(model)), [
    ['Ally', ['Savings']],
    ['Partner Bank', ['Partner Card', 'Partner Checking']],
  ]);
  assert.deepEqual(plain(entryOf(model, 'acc_p_card').tags), ['Closed']);
  assert.equal(groupOf(model, 'bank_partner').isArchived, true);
  assert.equal(groupOf(model, 'bank_ally').isArchived, false);
});

test('a mode with nothing to list says so', () => {
  const model = buildAccountSetPickerModel([BANKS[0]], ACCOUNT_SET_MODE_UNARCHIVE);
  assert.equal(model.listedCount, 0);
  assert.equal(model.empty, 'There is no archived account to bring back.');
  assert.equal(accountSetNextState(model, []).enabled, false);
});

// ── What each mode greys ────────────────────────────────────

const rentBill = { bill_id: 'bill_rent', name: 'Rent', next_date: '2026-12-01', direction: 'paying' };
const gymBill = { bill_id: 'bill_gym', name: 'Gym', next_date: '2026-12-03', direction: 'paying' };

function archiveCheckPreview(billsByAccount = {}) {
  const ids = ['acc_ally_spend', 'acc_chk', 'acc_card', 'acc_wf_cash', 'acc_wf_inv'];
  return {
    action: 'archive',
    allowed: Object.keys(billsByAccount).length === 0,
    accounts: ids.map(id => ({ account_id: id, account_name: id, blocking_bills: billsByAccount[id] || [] })),
  };
}

test('archive greys an account its own active bill uses, names the bill, and keeps it listed', () => {
  const model = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_ARCHIVE, {
    preview: archiveCheckPreview({ acc_chk: [rentBill], acc_wf_cash: [rentBill, gymBill] }),
  });
  assert.equal(model.listedCount, 5);
  const checking = entryOf(model, 'acc_chk');
  assert.equal(checking.greyed, true);
  assert.equal(checking.reason, 'An active bill uses it: Rent. Pause it or move it to another account first.');
  assert.equal(entryOf(model, 'acc_wf_cash').reason,
    'Active bills use it: Rent, Gym. Pause them or move them to other accounts first.');
  assert.equal(entryOf(model, 'acc_card').greyed, false);
  assert.deepEqual(plain(groupOf(model, 'bank_chase').selectableIds), ['acc_card']);
  assert.match(model.notice, /active bill cannot be archived/);
});

test('close greys an account with any blocker, with its section sentence', () => {
  const preview = {
    action: 'close',
    allowed: false,
    accounts: [
      { account_id: 'acc_chk', allowed: false, blockers: ['balance'], sentence: 'Checking has a balance of $812.40.' },
      { account_id: 'acc_card', allowed: true, blockers: [], sentence: null },
      { account_id: 'acc_wf_cash', allowed: false, blockers: ['rows'], sentence: null },
      { account_id: 'acc_wf_inv', allowed: true, blockers: [] },
      { account_id: 'acc_ally_spend', allowed: true, blockers: [] },
    ],
  };
  const model = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_CLOSE, { preview });
  assert.equal(entryOf(model, 'acc_chk').reason, 'Checking has a balance of $812.40.');
  assert.equal(entryOf(model, 'acc_wf_cash').reason, 'It is not finished, so it cannot be closed yet.');
  assert.equal(entryOf(model, 'acc_card').greyed, false);
  assert.equal(entryOf(model, 'acc_wf_inv').greyed, false);
});

test('a close preview does not grey for an archive, nor an archive preview for a close', () => {
  const closeModel = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_CLOSE, {
    preview: archiveCheckPreview({ acc_chk: [rentBill] }),
  });
  // An archive section has no `allowed` or `blockers`, so a close reads it as passing.
  assert.equal(entryOf(closeModel, 'acc_chk').greyed, false);
  const unarchiveModel = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_UNARCHIVE, {
    preview: { accounts: [{ account_id: 'acc_ally_sav', blocking_bills: [rentBill], allowed: false, blockers: ['bills'] }] },
  });
  assert.equal(entryOf(unarchiveModel, 'acc_ally_sav').greyed, false);
});

test('while the check is loading nothing can be ticked and Next says why', () => {
  const model = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_CLOSE, { checking: true });
  assert.equal(model.groups.every(group => group.selectableIds.length === 0), true);
  assert.deepEqual(plain(model.hiddenSelectableIds), []);
  const next = accountSetNextState(model, ['acc_chk']);
  assert.equal(next.enabled, false);
  assert.equal(next.reason, 'Checking which accounts can be closed…');
});

test('a check that failed greys nothing and says so', () => {
  const model = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_ARCHIVE, { checkFailed: true });
  assert.equal(model.noticeKind, 'error');
  assert.match(model.notice, /^Could not check which accounts can be archived/);
  assert.equal(model.groups.flatMap(group => group.accounts).some(entry => entry.greyed), false);
});

test('the check asks about every listed account one by one; unarchive asks nothing', () => {
  assert.deepEqual(plain(accountSetCheckRequest(BANKS, ACCOUNT_SET_MODE_ARCHIVE)), {
    action: 'archive',
    account_ids: ['acc_wf_cash', 'acc_wf_inv', 'acc_chk', 'acc_card', 'acc_ally_spend'],
    bank_ids: [],
  });
  assert.deepEqual(plain(accountSetCheckRequest(BANKS, ACCOUNT_SET_MODE_CLOSE)), {
    account_ids: ['acc_wf_cash', 'acc_wf_inv', 'acc_chk', 'acc_card', 'acc_ally_spend'],
  });
  assert.equal(accountSetCheckRequest(BANKS, ACCOUNT_SET_MODE_UNARCHIVE), null);
  assert.equal(accountSetCheckRequest([BANKS[2]], ACCOUNT_SET_MODE_CLOSE), null);
});

// ── Ticks and the request ───────────────────────────────────

test('a bank tick ticks every account under it that can be ticked, and unticks them', () => {
  const model = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_ARCHIVE, {
    preview: archiveCheckPreview({ acc_chk: [rentBill] }),
  });
  const chase = groupOf(model, 'bank_chase');
  let ticked = accountSetTickBank(model, new Set(), 'bank_chase', true);
  assert.deepEqual([...ticked], ['acc_card']);
  assert.equal(accountSetBankTickState(chase, ticked), 'all');
  ticked = accountSetTickBank(model, ticked, 'bank_wf', true);
  ticked.delete('acc_wf_inv');
  assert.equal(accountSetBankTickState(groupOf(model, 'bank_wf'), ticked), 'some');
  ticked = accountSetTickBank(model, ticked, 'bank_chase', false);
  assert.equal(accountSetBankTickState(chase, ticked), 'none');
  assert.deepEqual([...ticked], ['acc_wf_cash']);
});

test('a bank with nothing that can be ticked has its own tick disabled', () => {
  const model = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_ARCHIVE, {
    preview: archiveCheckPreview({ acc_ally_spend: [rentBill] }),
  });
  assert.equal(accountSetBankTickState(groupOf(model, 'bank_ally'), new Set()), 'disabled');
});

test('archive: a bank with every account ticked is sent as the bank, others as accounts', () => {
  const model = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_ARCHIVE);
  const ticked = new Set(['acc_wf_cash', 'acc_wf_inv', 'acc_chk', 'acc_ally_spend']);
  assert.deepEqual(plain(accountSetRequest(model, ticked)), {
    action: 'archive',
    // Ally's archived Savings is passed over by the bank's archive, so the bank goes whole.
    bank_ids: ['bank_ally', 'bank_wf'],
    account_ids: ['acc_chk'],
  });
});

test('archive: a bank holding a closed account is never sent whole, since the bank would archive it too', () => {
  const model = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_ARCHIVE);
  const chase = groupOf(model, 'bank_chase');
  assert.equal(chase.sendableAsBank, false);
  assert.equal(chase.wholeBankNote, '');
  assert.equal(groupOf(model, 'bank_wf').wholeBankNote, 'The bank is archived too');
  assert.deepEqual(plain(accountSetRequest(model, ['acc_chk', 'acc_card'])), {
    action: 'archive', account_ids: ['acc_chk', 'acc_card'], bank_ids: [],
  });
});

test('unarchive: a ticked bank is sent as the bank, archived or not', () => {
  const model = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_UNARCHIVE);
  assert.deepEqual(plain(accountSetRequest(model, ['acc_p_chk', 'acc_p_card', 'acc_ally_sav'])), {
    action: 'unarchive', account_ids: [], bank_ids: ['bank_ally', 'bank_partner'],
  });
  assert.deepEqual(plain(accountSetRequest(model, ['acc_p_chk'])), {
    action: 'unarchive', account_ids: ['acc_p_chk'], bank_ids: [],
  });
  assert.equal(groupOf(model, 'bank_partner').wholeBankNote, 'The bank comes back too');
  // A live bank has nothing of its own to bring back, so it says nothing.
  assert.equal(groupOf(model, 'bank_ally').wholeBankNote, '');
});

test('close: a bank tick only ticks its accounts, and only accounts are sent', () => {
  const model = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_CLOSE);
  const ticked = accountSetTickBank(model, new Set(), 'bank_wf', true);
  assert.deepEqual(plain(accountSetRequest(model, ticked)), { account_ids: ['acc_wf_cash', 'acc_wf_inv'] });
  assert.equal(groupOf(model, 'bank_wf').wholeBankNote, '');
});

test('a greyed account is never sent, even when it was ticked before the check came back', () => {
  const model = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_ARCHIVE, {
    preview: archiveCheckPreview({ acc_wf_inv: [rentBill] }),
  });
  assert.deepEqual([...accountSetKeepSelectable(model, ['acc_wf_cash', 'acc_wf_inv'])], ['acc_wf_cash']);
  assert.deepEqual(plain(accountSetRequest(model, ['acc_wf_cash', 'acc_wf_inv'])), {
    action: 'archive', account_ids: ['acc_wf_cash'], bank_ids: [],
  });
});

test('Select hidden accounts ticks every hidden account that is not greyed, keeping the ticks made', () => {
  const model = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_CLOSE, {
    preview: {
      action: 'close',
      accounts: [{ account_id: 'acc_wf_inv', allowed: false, blockers: ['balance'], sentence: 'Invest has a balance.' }],
    },
  });
  assert.deepEqual(plain(model.hiddenSelectableIds), ['acc_card', 'acc_wf_cash']);
  const ticked = accountSetTickHidden(model, new Set(['acc_chk']));
  assert.deepEqual([...ticked].sort(), ['acc_card', 'acc_chk', 'acc_wf_cash']);
});

test('Next counts the ticks, and asks for one when there is none', () => {
  const model = buildAccountSetPickerModel(BANKS, ACCOUNT_SET_MODE_ARCHIVE);
  assert.deepEqual(plain(accountSetNextState(model, [])), {
    enabled: false, reason: 'Tick at least one account to archive.', countText: '',
  });
  assert.deepEqual(plain(accountSetNextState(model, ['acc_chk', 'acc_card'])), {
    enabled: true, reason: '', countText: '2 accounts ticked',
  });
});

// ── The dialog drawn from a several-accounts archive preview ─

function setArchivePreview(extra = {}) {
  return {
    action: 'archive',
    allowed: true,
    refusal: null,
    rows: { count: 120, first_date: '2024-01-05', last_date: '2026-11-02', unreviewed_count: 0, catch_all_count: 0 },
    balance: '25.00',
    unlinked_transfers: [{ account_id: 'acc_mine', account_name: 'My Checking', count: 3 }],
    catch_all_label: 'Other: Other',
    blocking_bills: [],
    accounts: [
      {
        account_id: 'acc_wf_cash', account_name: 'Cash', bank_id: 'bank_wf', bank_name: 'Wealthfront',
        plaid_connected: false, connection_status: 'manual',
        rows: { count: 100, first_date: '2024-01-05', last_date: '2026-11-02', unreviewed_count: 0, catch_all_count: 0 },
        balance: '25.00',
        unlinked_transfers: [{ account_id: 'acc_mine', account_name: 'My Checking', count: 3 }],
        blocking_bills: [],
      },
      {
        account_id: 'acc_chk', account_name: 'Checking', bank_id: 'bank_chase', bank_name: 'Chase',
        plaid_connected: false, connection_status: 'manual',
        rows: { count: 20, first_date: '2025-02-01', last_date: '2026-10-01', unreviewed_count: 0, catch_all_count: 0 },
        balance: '0.00',
        unlinked_transfers: [],
        blocking_bills: [],
      },
    ],
    banks: [{ bank_id: 'bank_wf', bank_name: 'Wealthfront', is_archived: false, plaid_connected: false }],
    accounts_passed_over: [],
    banks_passed_over: [],
    banks_unarchived: [],
    ...extra,
  };
}

const sectionLines = (model, key) => {
  const section = model.sections.concat(model.trailingSections).find(entry => entry.key === key);
  return section ? section.lines : null;
};

test('archiving several accounts: totals on top, a group per account, and a tick per account that loses links', () => {
  const model = buildArchiveDialogModel(setArchivePreview(), ARCHIVE_SCOPE_SET);
  assert.equal(model.title, 'Archive Accounts');
  assert.equal(model.subtitle, '2 accounts');
  assert.equal(model.meaning,
    'By archiving these accounts, you are saying that they and their transactions are not part of your books. '
      + 'Their data is kept, out of sight.');
  assert.equal(sectionLines(model, 'rows')[0],
    '120 transactions, dated Jan 5, 2024 to Nov 2, 2026, leave the transactions list, the reports, the Budget and spending alerts.');
  assert.equal(sectionLines(model, 'net-worth')[0],
    'Their balance of $25.00 leaves your net worth today, and the balance report leaves them out of past periods too.');
  assert.equal(model.ticks.lead,
    '3 transfers between these accounts and your other accounts will be unlinked. Tick each account to agree to its unlinks.');
  assert.deepEqual(plain(model.ticks.accounts), [{ accountId: 'acc_mine', name: 'My Checking', detail: '3 transfers' }]);
  assert.deepEqual(plain(model.groups.map(group => group.name)), ['Cash', 'Checking']);
  assert.deepEqual(plain(sectionLines(model, 'kept-links')),
    ['A transfer between two of these accounts stays linked, since both sides are archived together.']);
  assert.deepEqual(plain(sectionLines(model, 'banks')), ['Wealthfront is archived as a bank too, with every account under it.']);
  assert.equal(sectionLines(model, 'new-rows'), null);

  assert.equal(archiveConfirmState(model, []).enabled, false);
  assert.equal(archiveConfirmState(model, ['acc_mine']).enabled, true);
  assert.equal(
    archiveSuccessMessage(model, {
      action: 'archive',
      accounts_changed: [{ account_id: 'acc_wf_cash' }, { account_id: 'acc_wf_inv' }, { account_id: 'acc_chk' }],
      unlinked_transfers: [{ account_id: 'acc_mine', count: 3 }],
      catch_all_label: 'Other: Other',
      banks_unarchived: [],
    }),
    'Archived 3 accounts. 3 transfers were unlinked and moved to Other: Other.');
});

test('a connected account in the set keeps syncing, and its new rows wait out of sight', () => {
  const preview = setArchivePreview();
  preview.accounts[1].plaid_connected = true;
  const model = buildArchiveDialogModel(preview, ARCHIVE_SCOPE_SET);
  assert.match(model.meaning, /A connected account among them stays connected and keeps syncing out of sight/);
  assert.deepEqual(plain(sectionLines(model, 'new-rows')),
    ['New transactions that sync into a connected account among them wait unreviewed and out of sight, in case you unarchive it.']);
});

test('one account in the set says nothing of links kept between them', () => {
  const preview = setArchivePreview({ accounts: setArchivePreview().accounts.slice(0, 1), banks: [] });
  const model = buildArchiveDialogModel(preview, ARCHIVE_SCOPE_SET);
  assert.equal(model.subtitle, '1 account');
  assert.equal(sectionLines(model, 'kept-links'), null);
  assert.equal(sectionLines(model, 'banks'), null);
});

test('a refused set archive puts the sentence and each bill on top and disables Archive', () => {
  const refusal = {
    error: 'An active bill uses Checking: Rent. Pause it or move it to another account, then archive. Nothing was archived.',
    reason: 'active_bills',
    account_names: ['Checking'],
    account_name: 'Checking',
    blocking_bills: [{ ...rentBill, account_name: 'Checking' }],
  };
  const model = buildArchiveDialogModel(archivePreviewWithRefusal(setArchivePreview(), refusal), ARCHIVE_SCOPE_SET);
  assert.equal(model.refusal.sentence, refusal.error);
  assert.deepEqual(plain(model.refusal.bills.map(bill => bill.href)), ['bills.html?edit=bill_rent']);
  assert.equal(archiveConfirmState(model, ['acc_mine']).enabled, false);
});

test('unarchiving several accounts names the banks that come back and the accounts passed over', () => {
  const preview = setArchivePreview({
    action: 'unarchive',
    unlinked_transfers: [],
    banks: [{ bank_id: 'bank_partner', bank_name: 'Partner Bank', is_archived: true }],
    banks_unarchived: [{ bank_id: 'bank_old', bank_name: 'Old Bank', accounts_still_archived: 2 }],
    accounts_passed_over: [{ account_id: 'acc_x', account_name: 'Spending' }],
  });
  const model = buildArchiveDialogModel(preview, ARCHIVE_SCOPE_SET);
  assert.equal(model.title, 'Unarchive Accounts');
  assert.equal(model.meaning,
    'These 2 accounts come back into your books: the transactions list, the reports, the Budget, spending alerts and net worth.');
  assert.equal(model.ticks, null);
  assert.deepEqual(plain(sectionLines(model, 'kept-links')),
    ['A transfer between two of these accounts stays linked, since both sides come back together.']);
  assert.deepEqual(plain(sectionLines(model, 'banks')), [
    'Partner Bank comes back as a bank too.',
    'Old Bank is archived, so it comes back with its accounts here. Its other 2 accounts stay archived.',
  ]);
  assert.deepEqual(plain(sectionLines(model, 'passed-over')), ['Spending is not archived, so it is left as it is.']);
  assert.equal(
    archiveSuccessMessage(model, {
      action: 'unarchive',
      accounts_changed: [{ account_id: 'acc_p_chk' }, { account_id: 'acc_p_card' }],
      unlinked_transfers: [],
      banks_unarchived: [{ bank_id: 'bank_old', bank_name: 'Old Bank', accounts_still_archived: 2 }],
    }),
    'Unarchived 2 accounts. Old Bank is back too.');
});
