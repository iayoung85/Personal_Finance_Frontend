const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const box = { module: { exports: {} } };
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'accounts/archive-dialog-text.js'), 'utf8')}\n`
    + 'module.exports = { buildArchiveDialogModel, archiveConfirmState, archivePreviewWithRefusal, '
    + 'archiveSuccessMessage, archiveBlockingBillItems, closeBlockingRowItems, '
    + 'ARCHIVE_SCOPE_ACCOUNT, ARCHIVE_SCOPE_BANK, ARCHIVE_SCOPE_SET };',
  box,
  { filename: 'archive-dialog-text.js' },
);
const {
  buildArchiveDialogModel, archiveConfirmState, archivePreviewWithRefusal,
  archiveSuccessMessage, archiveBlockingBillItems, closeBlockingRowItems,
  ARCHIVE_SCOPE_ACCOUNT, ARCHIVE_SCOPE_BANK, ARCHIVE_SCOPE_SET,
} = box.module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));

function accountPreview(extra = {}) {
  return {
    action: 'archive',
    account_id: 'acc_w',
    account_name: 'Wealthfront Cash',
    bank_name: 'Wealthfront',
    is_archived: false,
    plaid_connected: false,
    connection_status: 'manual',
    allowed: true,
    refusal: null,
    rows: { count: 148, first_date: '2024-01-05', last_date: '2026-11-02', unreviewed_count: 0, catch_all_count: 3 },
    balance: '812.40',
    unlinked_transfers: [
      { account_id: 'acc_chk', account_name: 'Chase Checking', count: 38 },
      { account_id: 'acc_sav', account_name: 'Ally Savings', count: 2 },
    ],
    catch_all_label: 'Other: Other',
    blocking_bills: [],
    bank_unarchived: null,
    ...extra,
  };
}

function sectionLines(model, key) {
  const all = model.sections.concat(model.trailingSections);
  const section = all.find(entry => entry.key === key);
  return section ? section.lines : null;
}

test('archiving a manual account says it is not in your books and its data is kept', () => {
  const model = buildArchiveDialogModel(accountPreview(), ARCHIVE_SCOPE_ACCOUNT);
  assert.equal(model.title, 'Archive Account');
  assert.equal(model.subtitle, 'Wealthfront Cash · Wealthfront');
  assert.equal(model.confirmLabel, 'Archive');
  assert.equal(model.meaning, 'By archiving this account, you are saying that it and its transactions are not part of your books. Its data is kept, out of sight.');
  assert.equal(model.refusal, null);
  assert.equal(sectionLines(model, 'new-rows'), null);
});

test('the rows section gives the count and the first and last dates, and warns past totals change', () => {
  const model = buildArchiveDialogModel(accountPreview(), ARCHIVE_SCOPE_ACCOUNT);
  assert.deepEqual(plain(sectionLines(model, 'rows')), [
    '148 transactions, dated Jan 5, 2024 to Nov 2, 2026, leave the transactions list, the reports, the Budget and spending alerts.',
    'Totals for past periods in the reports and the Budget change with them.',
  ]);
  assert.deepEqual(plain(sectionLines(model, 'net-worth')), [
    'Its balance of $812.40 leaves your net worth today, and the balance report leaves it out of past periods too.',
  ]);
});

test('a page date format is used when one is given', () => {
  const model = buildArchiveDialogModel(accountPreview(), ARCHIVE_SCOPE_ACCOUNT, { formatDate: iso => `<${iso}>` });
  assert.match(sectionLines(model, 'rows')[0], /dated <2024-01-05> to <2026-11-02>/);
});

test('an account with no rows and no balance says nothing leaves', () => {
  const model = buildArchiveDialogModel(
    accountPreview({ rows: { count: 0, first_date: null, last_date: null, unreviewed_count: 0, catch_all_count: 0 }, balance: '0.00' }),
    ARCHIVE_SCOPE_ACCOUNT,
  );
  assert.deepEqual(plain(sectionLines(model, 'rows')), [
    'No transactions leave the transactions list, the reports, the Budget or spending alerts.',
  ]);
  assert.match(sectionLines(model, 'net-worth')[0], /^Its balance is \$0\.00, so net worth today does not change\./);
});

test('a connected account keeps syncing, says the fee continues, and says new rows wait unreviewed', () => {
  const model = buildArchiveDialogModel(accountPreview({ plaid_connected: true, connection_status: 'linked' }), ARCHIVE_SCOPE_ACCOUNT);
  assert.match(model.meaning, /^By archiving this account, you are saying that it and its transactions are not part of your books\. It stays connected and keeps syncing out of sight/);
  assert.match(model.meaning, /monthly Plaid fee continues/);
  assert.deepEqual(plain(sectionLines(model, 'new-rows')), [
    'New transactions that sync into it wait unreviewed and out of sight, in case you unarchive it.',
  ]);
});

test('the transfers section lists each account that loses links, with its count and the catch-all label', () => {
  const model = buildArchiveDialogModel(accountPreview(), ARCHIVE_SCOPE_ACCOUNT);
  assert.equal(model.ticks.heading, 'Transfers to unlink');
  assert.equal(model.ticks.lead,
    '40 transfers between this account and your own accounts will be unlinked. Tick each account to agree to its unlinks.');
  assert.deepEqual(plain(model.ticks.accounts), [
    { accountId: 'acc_chk', name: 'Chase Checking', detail: '38 transfers' },
    { accountId: 'acc_sav', name: 'Ally Savings', detail: '2 transfers' },
  ]);
  const notes = model.ticks.notes.join(' ');
  assert.match(notes, /move to Other: Other/);
  assert.match(notes, /count under Other: Other in the reports and the Budget until you give each one a category/);
  assert.match(notes, /sidebar badge/);
  assert.match(notes, /memo/);
  assert.match(notes, /Unarchiving does not link them again/);
});

test('Archive stays disabled until every listed account is ticked', () => {
  const model = buildArchiveDialogModel(accountPreview(), ARCHIVE_SCOPE_ACCOUNT);
  const none = archiveConfirmState(model, []);
  assert.equal(none.enabled, false);
  assert.equal(none.reason, 'Tick each account under Transfers to unlink to agree.');

  const one = archiveConfirmState(model, ['acc_chk']);
  assert.equal(one.enabled, false);
  assert.equal(one.reason, 'Tick Ally Savings under Transfers to unlink to agree.');

  const ignoresStrangers = archiveConfirmState(model, ['acc_chk', 'acc_other']);
  assert.equal(ignoresStrangers.enabled, false);

  assert.deepEqual(plain(archiveConfirmState(model, ['acc_sav', 'acc_chk'])), { enabled: true, reason: '' });
});

test('with nothing to unlink there are no ticks and Archive is enabled', () => {
  const model = buildArchiveDialogModel(accountPreview({ unlinked_transfers: [] }), ARCHIVE_SCOPE_ACCOUNT);
  assert.equal(model.ticks, null);
  assert.deepEqual(plain(archiveConfirmState(model, [])), { enabled: true, reason: '' });
});

test('a blocked archive puts the refusal on top with each bill, its date, direction and link, and disables Archive', () => {
  const bills = [
    { bill_id: 'bill 1', name: 'Rent', next_date: '2026-12-01', direction: 'paying', account_id: 'acc_w', account_name: 'Wealthfront Cash' },
    { bill_id: 'b2', name: 'Allowance', next_date: null, direction: 'receiving', account_id: 'acc_w', account_name: 'Wealthfront Cash' },
  ];
  const refusal = {
    error: 'Active bills use Wealthfront Cash: Rent, Allowance. Pause them or move them to other accounts, then archive.',
    reason: 'active_bills',
    account_name: 'Wealthfront Cash',
    blocking_bills: bills,
  };
  const model = buildArchiveDialogModel(
    accountPreview({ allowed: false, refusal, blocking_bills: bills }),
    ARCHIVE_SCOPE_ACCOUNT,
  );
  assert.equal(model.refusal.sentence, refusal.error);
  assert.deepEqual(plain(model.refusal.bills), [
    { billId: 'bill 1', name: 'Rent', when: 'Next on Dec 1, 2026', direction: 'Pays from Wealthfront Cash', href: 'bills.html?edit=bill%201' },
    { billId: 'b2', name: 'Allowance', when: 'No dates left', direction: 'Transfers into Wealthfront Cash', href: 'bills.html?edit=b2' },
  ]);
  const confirm = archiveConfirmState(model, ['acc_chk', 'acc_sav']);
  assert.equal(confirm.enabled, false);
  assert.equal(confirm.reason, 'Archive is not available. The reason is at the top.');
  assert.ok(model.sections.length > 0, 'the rest of the dialog is still shown');
});

test('a refusal from the action redraws the dialog from its payload', () => {
  const preview = accountPreview();
  const refusalBody = {
    error: 'An active bill uses Wealthfront Cash: Rent. Pause it or move it to another account, then archive.',
    reason: 'active_bills',
    account_name: 'Wealthfront Cash',
    blocking_bills: [{ bill_id: 'b1', name: 'Rent', next_date: '2026-12-01', direction: 'paying', account_id: 'acc_w', account_name: 'Wealthfront Cash' }],
  };
  const redrawn = archivePreviewWithRefusal(preview, refusalBody);
  assert.equal(preview.allowed, true, 'the original preview is not changed');
  const model = buildArchiveDialogModel(redrawn, ARCHIVE_SCOPE_ACCOUNT);
  assert.equal(model.refusal.sentence, refusalBody.error);
  assert.equal(model.refusal.bills.length, 1);
  assert.equal(archiveConfirmState(model, ['acc_chk', 'acc_sav']).enabled, false);
});

test('a refusal with no bills, such as a transfer that cannot be unlinked, shows only its sentence', () => {
  const refusalBody = {
    error: 'The transfer "Move" of $50.00 on 2026-01-02 in Chase Checking cannot be unlinked, so this cannot be archived. Change or remove that transfer first.',
    reason: 'transfer_cannot_unlink',
    transaction: { name: 'Move', date: '2026-01-02', amount: -50, account_name: 'Chase Checking' },
  };
  const model = buildArchiveDialogModel(archivePreviewWithRefusal(accountPreview(), refusalBody), ARCHIVE_SCOPE_ACCOUNT);
  assert.equal(model.refusal.sentence, refusalBody.error);
  assert.deepEqual(plain(model.refusal.bills), []);
});

function bankPreview(extra = {}) {
  return {
    action: 'archive',
    bank_id: 'bank_c',
    bank_name: 'Partner Chase',
    is_archived: false,
    plaid_connected: true,
    connection_status: 'linked',
    allowed: true,
    refusal: null,
    rows: { count: 300, first_date: '2023-03-01', last_date: '2026-11-20', unreviewed_count: 4, catch_all_count: 0 },
    balance: '1500.00',
    unlinked_transfers: [{ account_id: 'acc_mine', account_name: 'My Checking', count: 5 }],
    catch_all_label: 'Other: Other',
    blocking_bills: [],
    accounts: [
      {
        account_id: 'acc_p1', account_name: 'Partner Checking', plaid_connected: true, connection_status: 'linked',
        rows: { count: 200, first_date: '2023-03-01', last_date: '2026-11-20', unreviewed_count: 4, catch_all_count: 0 },
        balance: '1000.00',
        unlinked_transfers: [{ account_id: 'acc_mine', account_name: 'My Checking', count: 5 }],
        blocking_bills: [],
      },
      {
        account_id: 'acc_p2', account_name: 'Partner Card', plaid_connected: true, connection_status: 'linked',
        rows: { count: 0, first_date: null, last_date: null, unreviewed_count: 0, catch_all_count: 0 },
        balance: '500.00',
        unlinked_transfers: [],
        blocking_bills: [],
      },
    ],
    ...extra,
  };
}

test('archiving a bank puts its totals on top and groups the same lines by account', () => {
  const model = buildArchiveDialogModel(bankPreview(), ARCHIVE_SCOPE_BANK);
  assert.equal(model.title, 'Archive Bank');
  assert.equal(model.subtitle, 'Partner Chase');
  assert.equal(model.meaning,
    'By archiving this bank, you are saying that it and its transactions are not part of your books. It stays connected and keeps syncing out of sight, '
    + 'so its monthly Plaid fee continues. To stop the sync and the fee, disconnect it first.');
  assert.match(sectionLines(model, 'rows')[0], /^300 transactions, dated Mar 1, 2023 to Nov 20, 2026, leave/);
  assert.match(sectionLines(model, 'net-worth')[0], /^Its accounts' balance of \$1,500\.00 leaves your net worth today/);
  assert.match(sectionLines(model, 'new-rows')[0], /sync into its accounts/);
  assert.equal(model.ticks.lead,
    "5 transfers between this bank's accounts and your other accounts will be unlinked. Tick each account to agree to its unlinks.");
  assert.deepEqual(plain(model.groups), [
    {
      name: 'Partner Checking',
      lines: ['200 transactions, dated Mar 1, 2023 to Nov 20, 2026', 'Balance $1,000.00', 'Unlinks 5 transfers with My Checking'],
      tags: [],
    },
    { name: 'Partner Card', lines: ['No transactions', 'Balance $500.00'], tags: [] },
  ]);
});

test('a bank still takes one tick per account of yours that loses links', () => {
  const model = buildArchiveDialogModel(bankPreview(), ARCHIVE_SCOPE_BANK);
  assert.equal(model.ticks.accounts.length, 1);
  assert.equal(archiveConfirmState(model, []).enabled, false);
  assert.equal(archiveConfirmState(model, []).reason, 'Tick My Checking under Transfers to unlink to agree.');
  assert.equal(archiveConfirmState(model, ['acc_mine']).enabled, true);
});

test('a bank that is not connected says its data is kept and says nothing of new rows', () => {
  const model = buildArchiveDialogModel(bankPreview({ plaid_connected: false, connection_status: 'manual' }), ARCHIVE_SCOPE_BANK);
  assert.equal(model.meaning, 'By archiving this bank, you are saying that it and its transactions are not part of your books. Its data is kept, out of sight.');
  assert.equal(sectionLines(model, 'new-rows'), null);
});

test('a blocked bank lists its bills in the refusal and names them in their account group', () => {
  const bill = { bill_id: 'b9', name: 'Card payment', next_date: '2026-12-15', direction: 'receiving', account_id: 'acc_p2', account_name: 'Partner Card' };
  const preview = bankPreview({
    allowed: false,
    refusal: { error: 'An active bill uses Partner Chase: Card payment. Pause it or move it to another account, then archive.', reason: 'active_bills', bank_name: 'Partner Chase', blocking_bills: [bill] },
    blocking_bills: [bill],
  });
  preview.accounts[1].blocking_bills = [bill];
  const model = buildArchiveDialogModel(preview, ARCHIVE_SCOPE_BANK);
  assert.equal(model.refusal.bills[0].direction, 'Transfers into Partner Card');
  assert.ok(model.groups[1].lines.includes('Used by the active bill Card payment'));
});

function unarchivePreview(extra = {}) {
  return accountPreview({
    action: 'unarchive',
    is_archived: true,
    rows: { count: 148, first_date: '2024-01-05', last_date: '2026-11-02', unreviewed_count: 12, catch_all_count: 40 },
    unlinked_transfers: [],
    ...extra,
  });
}

test('unarchiving says the rows come back, how many arrive unreviewed and how many sit on the catch-all', () => {
  const model = buildArchiveDialogModel(unarchivePreview({ plaid_connected: true }), ARCHIVE_SCOPE_ACCOUNT);
  assert.equal(model.title, 'Unarchive Account');
  assert.equal(model.confirmLabel, 'Unarchive');
  assert.equal(model.confirmKind, 'primary');
  assert.match(model.meaning, /^This account comes back into your books/);
  assert.deepEqual(plain(sectionLines(model, 'rows')), [
    '148 transactions, dated Jan 5, 2024 to Nov 2, 2026, come back to the transactions list, the reports, the Budget and spending alerts.',
    'Totals for past periods in the reports and the Budget change with them.',
    '12 of them arrive unreviewed.',
    '40 sit on Other: Other and count in the sidebar badge beside Transactions until given a category.',
  ]);
  assert.match(sectionLines(model, 'net-worth')[0], /^Its balance of \$812\.40 joins your net worth today/);
  assert.equal(sectionLines(model, 'new-rows'), null, 'no unreviewed-wait line on an unarchive');
  assert.equal(sectionLines(model, 'bank'), null);
  assert.deepEqual(plain(archiveConfirmState(model, [])), { enabled: true, reason: '' });
});

test('an unarchive that cuts transfers with accounts that stay archived asks for the tick too', () => {
  const model = buildArchiveDialogModel(
    unarchivePreview({ unlinked_transfers: [{ account_id: 'acc_w', account_name: 'Wealthfront Cash', count: 1 }] }),
    ARCHIVE_SCOPE_ACCOUNT,
  );
  assert.equal(model.ticks.lead,
    '1 transfer between this account and accounts that stay archived will be unlinked. Tick each account to agree to its unlinks.');
  assert.match(model.ticks.notes.join(' '), /not linked again later/);
  assert.equal(archiveConfirmState(model, []).enabled, false);
  assert.equal(archiveConfirmState(model, ['acc_w']).enabled, true);
});

test('unarchiving an account under an archived bank says the bank comes back and how many stay archived', () => {
  const model = buildArchiveDialogModel(
    unarchivePreview({ bank_unarchived: { bank_id: 'bank_c', bank_name: 'Partner Chase', accounts_still_archived: 4 } }),
    ARCHIVE_SCOPE_ACCOUNT,
  );
  assert.deepEqual(plain(sectionLines(model, 'bank')), [
    'Partner Chase is archived too, so it comes back with this account.',
    'Its other 4 accounts stay archived.',
  ]);
  const alone = buildArchiveDialogModel(
    unarchivePreview({ bank_unarchived: { bank_id: 'bank_c', bank_name: 'Partner Chase', accounts_still_archived: 1 } }),
    ARCHIVE_SCOPE_ACCOUNT,
  );
  assert.equal(sectionLines(alone, 'bank')[1], 'Its other 1 account stays archived.');
});

test('unarchiving a bank counts its accounts and groups what each brings back', () => {
  const preview = bankPreview({ action: 'unarchive', is_archived: true, unlinked_transfers: [] });
  preview.accounts[0].rows.catch_all_count = 2;
  preview.accounts[0].unlinked_transfers = [];
  const model = buildArchiveDialogModel(preview, ARCHIVE_SCOPE_BANK);
  assert.equal(model.title, 'Unarchive Bank');
  assert.match(model.meaning, /^This bank and its 2 accounts come back into your books/);
  assert.deepEqual(plain(model.groups[0].lines), [
    '200 transactions, dated Mar 1, 2023 to Nov 20, 2026', '4 arrive unreviewed', '2 sit on Other: Other', 'Balance $1,000.00',
  ]);
  assert.equal(model.ticks, null);
});

test('an action with no wording is refused rather than drawn wrong', () => {
  assert.throws(() => buildArchiveDialogModel(accountPreview({ action: 'delete' }), ARCHIVE_SCOPE_ACCOUNT), /no wording for "delete"/);
});

test('the success line names the unlinked total and the bank that came back', () => {
  const archiveModel = buildArchiveDialogModel(accountPreview(), ARCHIVE_SCOPE_ACCOUNT);
  assert.equal(
    archiveSuccessMessage(archiveModel, {
      unlinked_transfers: [{ account_id: 'acc_chk', count: 38 }, { account_id: 'acc_sav', count: 2 }],
      catch_all_label: 'Other: Other',
      bank_unarchived: null,
    }),
    'Archived Wealthfront Cash. 40 transfers were unlinked and moved to Other: Other.',
  );
  assert.equal(archiveSuccessMessage(archiveModel, { unlinked_transfers: [] }), 'Archived Wealthfront Cash.');

  const unarchiveModel = buildArchiveDialogModel(unarchivePreview(), ARCHIVE_SCOPE_ACCOUNT);
  assert.equal(
    archiveSuccessMessage(unarchiveModel, {
      unlinked_transfers: [{ account_id: 'acc_w', count: 1 }],
      catch_all_label: 'Other: Other',
      bank_unarchived: { bank_name: 'Partner Chase', accounts_still_archived: 4 },
    }),
    'Unarchived Wealthfront Cash. 1 transfer was unlinked and moved to Other: Other. Partner Chase is back too.',
  );
});

test('bill items survive a missing list', () => {
  assert.deepEqual(plain(archiveBlockingBillItems(undefined, iso => iso)), []);
});

// ── Closing and reopening ────────────────────────────────────

function closeSection(extra = {}) {
  return {
    account_id: 'acc_w',
    account_name: 'Wealthfront Cash',
    bank_name: 'Wealthfront',
    is_closed: false,
    is_hidden: false,
    plaid_connected: false,
    connection_status: 'manual',
    allowed: true,
    blockers: [],
    balance: '0.00',
    blocking_rows: [],
    blocking_bills: [],
    plaid_holdings: null,
    holdings_checked_on_close: false,
    sentence: null,
    ...extra,
  };
}

function closePreview(extra = {}) {
  return { action: 'close', ...closeSection(), refusal: null, paused_bills: [], ...extra };
}

const scheduledRow = {
  transaction_id: 'txn_rent', date: '2029-03-05', description: 'Rent', amount: '-25.00', status: 'future',
  source: 'manual', account_id: 'acc_g', account_name: 'AAA Groceries', past_forecast_horizon: true,
  listed_transaction_id: 'txn_rent',
};
const matchedRow = {
  transaction_id: 'txn_manual', date: '2026-11-20', description: 'Coffee', amount: '-4.50', status: 'matched',
  source: 'manual', account_id: 'acc_g', account_name: 'AAA Groceries', past_forecast_horizon: false,
  listed_transaction_id: 'txn_bank',
};
const orphanedRow = {
  transaction_id: 'txn_lost', date: '2026-11-01', description: 'Lost', amount: '5.00', status: 'orphaned',
  source: 'manual', account_id: 'acc_g', account_name: 'AAA Groceries', past_forecast_horizon: false,
  listed_transaction_id: 'txn_lost',
};
const gymBill = {
  bill_id: 'bill_gym', name: 'Gym', next_date: '2026-12-01', direction: 'paying',
  account_id: 'acc_g', account_name: 'AAA Groceries',
};

function blockedSection(extra = {}) {
  return closeSection({
    account_id: 'acc_g',
    account_name: 'AAA Groceries',
    bank_name: 'Manual Bank',
    allowed: false,
    blockers: ['balance', 'bills', 'rows'],
    balance: '12.34',
    blocking_rows: [scheduledRow, matchedRow, orphanedRow],
    blocking_bills: [gymBill],
    sentence: 'AAA Groceries has a balance of $12.34, 1 active bill and 3 transactions still waiting on you.',
    ...extra,
  });
}

test('closing an account says what freezing means, where it shows and that a manual account stays closed', () => {
  const model = buildArchiveDialogModel(closePreview(), ARCHIVE_SCOPE_ACCOUNT);
  assert.equal(model.title, 'Close Account');
  assert.equal(model.subtitle, 'Wealthfront Cash · Wealthfront');
  assert.equal(model.confirmLabel, 'Close');
  assert.equal(model.busyLabel, 'Closing…');
  assert.equal(model.meaning, 'By closing this account, you are saying that it is yours and finished. '
    + 'Its balance history is frozen: until you reopen it, no transaction can be added to it or deleted from it, '
    + 'and no amount or date on it can change.');
  assert.equal(model.refusal, null);
  assert.equal(model.ticks, null);
  assert.deepEqual(plain(model.sections.map(section => section.key)), ['kept', 'where', 'connection']);
  assert.deepEqual(plain(sectionLines(model, 'where')), [
    'On the Transactions page it moves to Closed, inside Hidden Accounts. A click there still lists its transactions.',
    'It is no longer offered when you pick an account for a transaction, a transfer or a bill.',
  ]);
  assert.deepEqual(plain(sectionLines(model, 'connection')), [
    'This account has no bank connection, so it stays closed until you reopen it.',
  ]);
  assert.deepEqual(plain(archiveConfirmState(model, new Set())), { enabled: true, reason: '' });
});

test('closing a connected account says Plaid stays connected and a new bank transaction reopens it', () => {
  const model = buildArchiveDialogModel(
    closePreview({ plaid_connected: true, connection_status: 'linked', is_hidden: true }), ARCHIVE_SCOPE_ACCOUNT);
  assert.deepEqual(plain(sectionLines(model, 'connection')), [
    'Its bank stays connected to Plaid and keeps syncing. To disconnect the bank as well, use Close Bank on the bank.',
    'A new transaction from the bank reopens this account by itself and arrives unreviewed. '
      + 'A change to a transaction already there does not.',
  ]);
  assert.equal(sectionLines(model, 'where')[2], 'It is hidden as well, and closing does not change that.');
});

test('a connected investment account shows the holdings Plaid last reported, their date, and the check on Close', () => {
  const preview = closePreview({
    plaid_connected: true,
    connection_status: 'linked',
    plaid_holdings: { positions: 0, value: '0.00', read_at: '2026-11-20T12:00:00' },
    holdings_checked_on_close: true,
  });
  const model = buildArchiveDialogModel(preview, ARCHIVE_SCOPE_ACCOUNT, { investmentAccountIds: ['acc_w'] });
  assert.deepEqual(plain(sectionLines(model, 'holdings')), [
    'Plaid last reported no holdings in this account, as of Nov 20, 2026.',
    'They are checked again with Plaid when you press Close. If Plaid cannot be reached, the account is not closed.',
    'Closing forgets the holdings recorded for this account, and no holdings file is accepted for it while it is closed.',
  ]);
});

test('a manual investment account is told its recorded holdings are forgotten; other accounts get no holdings section', () => {
  const investment = buildArchiveDialogModel(closePreview(), ARCHIVE_SCOPE_ACCOUNT, { investmentAccountIds: ['acc_w'] });
  assert.deepEqual(plain(sectionLines(investment, 'holdings')), [
    'Closing forgets the holdings recorded for this account, and no holdings file is accepted for it while it is closed.',
  ]);
  assert.equal(sectionLines(buildArchiveDialogModel(closePreview(), ARCHIVE_SCOPE_ACCOUNT), 'holdings'), null);
});

test('a blocked close puts the reason on top with each bill and row, their dates and links, and disables Close', () => {
  const refusalBody = { error: 'AAA Groceries cannot be closed yet.', reason: 'close_blocked', ...blockedSection() };
  const preview = { action: 'close', ...blockedSection(), refusal: refusalBody, paused_bills: [] };
  const model = buildArchiveDialogModel(preview, ARCHIVE_SCOPE_ACCOUNT);

  assert.equal(model.refusal.sentence, 'AAA Groceries cannot be closed yet.');
  assert.deepEqual(plain(model.refusal.accounts), []);
  assert.deepEqual(plain(model.refusal.bills), [{
    billId: 'bill_gym', name: 'Gym', when: 'Next on Dec 1, 2026', direction: 'Pays from AAA Groceries',
    href: 'bills.html?edit=bill_gym',
  }]);
  assert.deepEqual(plain(model.refusal.rows), [
    {
      transactionId: 'txn_rent', name: 'Rent',
      meta: 'Mar 5, 2029 · -$25.00 · Scheduled · AAA Groceries · Dated past your forecast range',
      href: 'transactions.html?search=txn%3Atxn_rent', linkTitle: 'Open this transaction',
    },
    {
      transactionId: 'txn_manual', name: 'Coffee',
      meta: 'Nov 20, 2026 · -$4.50 · Waiting on its match · AAA Groceries',
      href: 'transactions.html?search=txn%3Atxn_bank', linkTitle: 'Open this transaction',
    },
    {
      transactionId: 'txn_lost', name: 'Lost',
      meta: 'Nov 1, 2026 · $5.00 · Orphaned · AAA Groceries',
      href: 'transactions.html?resolution=open',
      linkTitle: 'Open the Resolution Center, where orphaned transactions are listed',
    },
  ]);
  assert.deepEqual(plain(archiveConfirmState(model, new Set())), {
    enabled: false, reason: 'Close is not available. The reason is at the top.',
  });
});

test('a preview that is blocked with no refusal body still shows the account sentence', () => {
  const model = buildArchiveDialogModel({ action: 'close', ...blockedSection(), refusal: null, paused_bills: [] }, ARCHIVE_SCOPE_ACCOUNT);
  assert.equal(model.refusal.sentence,
    'AAA Groceries has a balance of $12.34, 1 active bill and 3 transactions still waiting on you.');
});

test('holdings Plaid still reports are a reason on top, with the positions, value and date', () => {
  const section = closeSection({
    allowed: false,
    blockers: ['plaid_holdings'],
    plaid_connected: true,
    connection_status: 'linked',
    plaid_holdings: { positions: 3, value: '1204.33', read_at: '2026-11-27T12:00:00' },
    holdings_checked_on_close: true,
    sentence: 'Plaid still reports holdings in Wealthfront Cash: 3 positions worth $1,204.33.',
  });
  const model = buildArchiveDialogModel(
    { action: 'close', ...section, refusal: { error: section.sentence, reason: 'close_blocked' }, paused_bills: [] },
    ARCHIVE_SCOPE_ACCOUNT);
  assert.deepEqual(plain(model.refusal.holdings), [
    'Plaid last reported 3 positions worth $1,204.33 in this account, as of Nov 27, 2026.',
  ]);
  assert.equal(archiveConfirmState(model, new Set()).enabled, false);
});

test('a refusal from the close itself redraws the dialog from the account section it carries', () => {
  const drawn = closePreview({ account_id: 'acc_g', account_name: 'AAA Groceries' });
  const refusalBody = { error: 'AAA Groceries cannot be closed yet.', reason: 'close_blocked', ...blockedSection() };
  const next = archivePreviewWithRefusal(drawn, refusalBody);
  assert.equal(next.allowed, false);
  assert.deepEqual(plain(next.blockers), ['balance', 'bills', 'rows']);
  assert.equal(next.balance, '12.34');
  const model = buildArchiveDialogModel(next, ARCHIVE_SCOPE_ACCOUNT);
  assert.equal(model.refusal.sentence, 'AAA Groceries cannot be closed yet.');
  assert.equal(model.refusal.rows.length, 3);
  assert.equal(model.refusal.bills.length, 1);
});

test('when Plaid could not be asked, the sentence shows and Close can be pressed again', () => {
  const refusalBody = {
    error: "Could not check Wealthfront Cash's holdings with Plaid. Try again, or disconnect the bank and close Wealthfront Cash as a manual account.",
    reason: 'holdings_check_failed',
    account_names: ['Wealthfront Cash'],
    account_name: 'Wealthfront Cash',
  };
  const model = buildArchiveDialogModel(archivePreviewWithRefusal(closePreview(), refusalBody), ARCHIVE_SCOPE_ACCOUNT);
  assert.equal(model.refusal.sentence, refusalBody.error);
  assert.equal(model.refusal.retryable, true);
  assert.deepEqual(plain(archiveConfirmState(model, new Set())), { enabled: true, reason: '' });
});

function bankClosePreview(extra = {}) {
  const ready = closeSection({ account_id: 'acc_chk', account_name: 'Chase Checking', bank_name: 'Chase', plaid_connected: true, connection_status: 'linked' });
  const blocked = blockedSection({ bank_name: 'Chase', plaid_connected: true, connection_status: 'linked' });
  return {
    action: 'close',
    bank_id: 'bank_c',
    bank_name: 'Chase',
    plaid_connected: true,
    connection_status: 'linked',
    disconnects_plaid: true,
    allowed: false,
    refusal: { error: 'Chase cannot be closed yet: AAA Groceries is not finished.', reason: 'close_blocked', bank_name: 'Chase', accounts: [blocked] },
    balance: '12.34',
    blocking_rows: [scheduledRow, matchedRow, orphanedRow],
    blocking_bills: [gymBill],
    accounts: [ready, blocked],
    already_closed: [{ account_id: 'acc_old', account_name: 'Old Card' }],
    ...extra,
  };
}

test('closing a bank says it disconnects Plaid, groups each account, and names the ones already closed', () => {
  const model = buildArchiveDialogModel(
    bankClosePreview({ allowed: true, refusal: null, blocking_rows: [], blocking_bills: [], accounts: [bankClosePreview().accounts[0]] }),
    ARCHIVE_SCOPE_BANK);
  assert.equal(model.title, 'Close Bank');
  assert.equal(model.subtitle, 'Chase');
  assert.equal(model.refusal, null);
  assert.deepEqual(plain(sectionLines(model, 'connection')), [
    'Closing this bank also disconnects it from Plaid, once every account has passed its checks. '
      + 'Its sync and its monthly Plaid fee stop.',
    'The disconnect cannot be undone. Its accounts become manual accounts, and the bank can be connected again later.',
  ]);
  assert.deepEqual(plain(sectionLines(model, 'already-closed')), ['Old Card is closed already and is left as it is.']);
  assert.deepEqual(plain(model.groups), [{ name: 'Chase Checking', lines: ['Balance $0.00', 'Ready to close'], tags: [] }]);
});

test('a blocked bank names each account that is not finished with its own reason', () => {
  const model = buildArchiveDialogModel(bankClosePreview(), ARCHIVE_SCOPE_BANK);
  assert.equal(model.refusal.sentence, 'Chase cannot be closed yet: AAA Groceries is not finished.');
  assert.deepEqual(plain(model.refusal.accounts), [{
    name: 'AAA Groceries',
    sentence: 'AAA Groceries has a balance of $12.34, 1 active bill and 3 transactions still waiting on you.',
  }]);
  assert.equal(model.refusal.rows.length, 3);
  assert.equal(model.refusal.bills.length, 1);
  assert.deepEqual(plain(model.groups.map(group => group.lines[1])), [
    'Ready to close',
    'AAA Groceries has a balance of $12.34, 1 active bill and 3 transactions still waiting on you.',
  ]);
  assert.equal(archiveConfirmState(model, new Set()).enabled, false);
});

test('a bank refusal from the action marks the accounts it leaves out as passed', () => {
  const drawn = bankClosePreview({ allowed: true, refusal: null, blocking_rows: [], blocking_bills: [] });
  drawn.accounts = drawn.accounts.map(section => ({ ...section, allowed: true, blockers: [], sentence: null, blocking_rows: [], blocking_bills: [] }));
  const holdBlocked = closeSection({
    account_id: 'acc_chk', account_name: 'Chase Checking', allowed: false, blockers: ['pending_holds'],
    sentence: 'Chase Checking has a pending bank transaction.',
    blocking_rows: [{ ...scheduledRow, transaction_id: 'txn_hold', listed_transaction_id: 'txn_hold', status: 'pending', description: 'Hold', past_forecast_horizon: false, date: '2026-11-27' }],
  });
  const next = archivePreviewWithRefusal(drawn, {
    error: 'Chase cannot be closed yet: Chase Checking is not finished.', reason: 'close_blocked', bank_name: 'Chase', accounts: [holdBlocked],
  });
  assert.deepEqual(plain(next.accounts.map(section => [section.account_id, section.allowed])), [['acc_chk', false], ['acc_g', true]]);
  assert.deepEqual(plain(next.blocking_rows.map(row => row.transaction_id)), ['txn_hold']);
  const model = buildArchiveDialogModel(next, ARCHIVE_SCOPE_BANK);
  assert.match(model.refusal.rows[0].meta, /Pending at the bank/);
});

test('a bank still reconnecting cannot be closed, and the sentence says so without changing the accounts', () => {
  const drawn = bankClosePreview({ allowed: true, refusal: null, disconnects_plaid: false });
  const next = archivePreviewWithRefusal(drawn, {
    error: 'Chase is partway through a reconnection.', reason: 'bank_connection_not_ready', bank_name: 'Chase',
  });
  assert.equal(next.accounts.length, 2);
  const model = buildArchiveDialogModel(next, ARCHIVE_SCOPE_BANK);
  assert.equal(model.refusal.sentence, 'Chase is partway through a reconnection.');
  assert.deepEqual(plain(sectionLines(model, 'connection')), [
    'This bank is partway through a reconnection, so it cannot be disconnected yet. Its accounts can still be closed one at a time.',
  ]);
});

// ── Close Bank with an archived account under it ────────────

function partnerSection(extra = {}) {
  return closeSection({
    account_id: 'acc_partner', account_name: 'Partner Checking', bank_name: 'Chase',
    plaid_connected: true, connection_status: 'linked', is_archived: true, last_transaction_date: '2026-11-03',
    ...extra,
  });
}

function bankWithArchived(sections, extra = {}) {
  return bankClosePreview({
    allowed: true, refusal: null, blocking_rows: [], blocking_bills: [], already_closed: [], balance: '0.00',
    accounts: sections, ...extra,
  });
}

const readyChecking = () => closeSection({
  account_id: 'acc_chk', account_name: 'Chase Checking', bank_name: 'Chase', plaid_connected: true, connection_status: 'linked',
});

test('an archived account that blocks Close Bank is marked archived and shows the API sentence as it comes', () => {
  const apiSentence = 'Archived account Partner Checking has a balance of $12.34, and its last transaction was on 2026-11-03. '
    + 'Delete it, or close your own accounts with "Close accounts…", which leaves the bank connected.';
  const blockedPartner = partnerSection({ allowed: false, blockers: ['balance'], balance: '12.34', sentence: apiSentence });
  const preview = bankWithArchived([readyChecking(), blockedPartner], {
    allowed: false,
    refusal: { error: 'Chase cannot be closed yet: Partner Checking is not finished.', reason: 'close_blocked', bank_name: 'Chase', accounts: [blockedPartner] },
  });
  const model = buildArchiveDialogModel(preview, ARCHIVE_SCOPE_BANK);
  assert.deepEqual(plain(model.refusal.accounts), [{ name: 'Partner Checking', sentence: apiSentence }]);
  assert.deepEqual(plain(model.groups.map(group => group.tags)), [[], ['Archived']]);
  assert.equal(model.groups[1].lines[1], apiSentence);
  assert.equal(model.ticks, null);
  assert.equal(archiveConfirmState(model, new Set()).enabled, false);
});

test('when the bank can be closed, each archived account closed with it needs its own tick', () => {
  const model = buildArchiveDialogModel(bankWithArchived([readyChecking(), partnerSection()]), ARCHIVE_SCOPE_BANK);
  assert.equal(model.refusal, null);
  assert.equal(model.ticks.heading, 'Archived accounts to close');
  assert.deepEqual(plain(model.ticks.accounts), [{ accountId: 'acc_partner', name: 'Partner Checking', detail: 'Balance $0.00' }]);
  assert.match(model.ticks.lead, /^Partner Checking is archived, and closing the bank closes it too\./);
  assert.deepEqual(plain(model.groups.map(group => group.tags)), [[], ['Archived']]);

  assert.deepEqual(plain(archiveConfirmState(model, new Set())), {
    enabled: false, reason: 'Tick Partner Checking under Archived accounts to close to agree.',
  });
  assert.deepEqual(plain(archiveConfirmState(model, new Set(['acc_chk']))), {
    enabled: false, reason: 'Tick Partner Checking under Archived accounts to close to agree.',
  });
  assert.deepEqual(plain(archiveConfirmState(model, new Set(['acc_partner']))), { enabled: true, reason: '' });
});

test('with two archived accounts, Close is enabled only once both are ticked', () => {
  const model = buildArchiveDialogModel(bankWithArchived([
    readyChecking(),
    partnerSection(),
    partnerSection({ account_id: 'acc_partner_sav', account_name: 'Partner Savings' }),
  ]), ARCHIVE_SCOPE_BANK);
  assert.deepEqual(plain(model.ticks.accounts.map(entry => entry.accountId)), ['acc_partner', 'acc_partner_sav']);
  assert.match(model.ticks.lead, /^2 accounts under this bank are archived, and closing the bank closes them too\./);
  assert.equal(archiveConfirmState(model, []).reason, 'Tick each account under Archived accounts to close to agree.');
  assert.equal(archiveConfirmState(model, ['acc_partner']).reason, 'Tick Partner Savings under Archived accounts to close to agree.');
  assert.equal(archiveConfirmState(model, ['acc_partner', 'acc_partner_sav']).enabled, true);
});

test('a section with no is_archived field reads as not archived', () => {
  const plainSection = readyChecking();
  delete plainSection.is_archived;
  const model = buildArchiveDialogModel(bankWithArchived([plainSection]), ARCHIVE_SCOPE_BANK);
  assert.equal(model.ticks, null);
  assert.deepEqual(plain(model.groups[0].tags), []);
  assert.deepEqual(plain(archiveConfirmState(model, [])), { enabled: true, reason: '' });
});

test('when Plaid could not be asked, Close can be pressed again only with every archived account ticked', () => {
  const drawn = bankWithArchived([readyChecking(), partnerSection()]);
  const next = archivePreviewWithRefusal(drawn, {
    error: "Could not check Chase Checking's holdings with Plaid. Try again.", reason: 'holdings_check_failed',
  });
  const model = buildArchiveDialogModel(next, ARCHIVE_SCOPE_BANK);
  assert.equal(model.refusal.retryable, true);
  assert.equal(archiveConfirmState(model, []).enabled, false);
  assert.equal(archiveConfirmState(model, ['acc_partner']).enabled, true);
});

test('a single account refusal keeps the archived fields of its section', () => {
  const next = archivePreviewWithRefusal(closePreview(), {
    ...blockedSection({ is_archived: true, last_transaction_date: '2026-11-03' }),
    error: 'Archived account AAA Groceries has a balance of $12.34.', reason: 'close_blocked',
  });
  assert.equal(next.is_archived, true);
  assert.equal(next.last_transaction_date, '2026-11-03');
});

test('several accounts picked by hand: the bank preview shape without the bank fields', () => {
  const setPreview = {
    action: 'close',
    allowed: true,
    refusal: null,
    balance: '0.00',
    blocking_rows: [],
    blocking_bills: [],
    accounts: [
      closeSection({ account_id: 'acc_a', account_name: 'Old Card', plaid_connected: true, connection_status: 'linked', is_hidden: true }),
      closeSection({ account_id: 'acc_b', account_name: 'Old Savings' }),
    ],
    already_closed: [],
  };
  const model = buildArchiveDialogModel(setPreview, ARCHIVE_SCOPE_SET);
  assert.equal(model.title, 'Close Accounts');
  assert.equal(model.subtitle, '2 accounts');
  assert.match(model.meaning, /^By closing these accounts, you are saying that each one is yours and finished\./);
  assert.deepEqual(plain(sectionLines(model, 'connection')), [
    'A connected bank stays connected to Plaid and keeps syncing. To disconnect a bank as well, use Close Bank on that bank.',
    'A new transaction from the bank reopens its account by itself and arrives unreviewed. A change to a transaction already there does not.',
  ]);
  assert.deepEqual(plain(model.groups), [
    { name: 'Old Card', lines: ['Balance $0.00', 'Ready to close', 'Hidden as well; closing does not change that'], tags: [] },
    { name: 'Old Savings', lines: ['Balance $0.00', 'Ready to close'], tags: [] },
  ]);
  assert.equal(
    archiveSuccessMessage(model, { action: 'close', accounts_closed: [{ account_id: 'acc_a' }, { account_id: 'acc_b' }], already_closed: [] }),
    'Closed 2 accounts.');
});

test('reopening lists the bills that are paused and stay paused, and says where the account goes', () => {
  const preview = closePreview({
    action: 'reopen',
    is_closed: true,
    paused_bills: [gymBill, { ...gymBill, bill_id: 'bill_rent', name: 'Rent', next_date: null, direction: 'receiving' }],
  });
  const model = buildArchiveDialogModel(preview, ARCHIVE_SCOPE_ACCOUNT);
  assert.equal(model.title, 'Reopen Account');
  assert.equal(model.confirmLabel, 'Reopen');
  assert.equal(model.confirmKind, 'primary');
  assert.equal(model.refusal, null);
  assert.deepEqual(plain(sectionLines(model, 'where')), [
    'It goes back among your accounts on the Transactions page and is offered again when you pick an account.',
  ]);
  const bills = model.sections.find(section => section.key === 'bills');
  assert.deepEqual(plain(bills.lines), [
    '2 bills on this account are paused and stay paused. Resume each one on the Bills page when you want them back.',
  ]);
  assert.deepEqual(plain(bills.items), [
    { name: 'Gym', href: 'bills.html?edit=bill_gym', meta: 'Next on Dec 1, 2026 · Pays from AAA Groceries', linkTitle: 'Open this bill' },
    { name: 'Rent', href: 'bills.html?edit=bill_rent', meta: 'No dates left · Transfers into AAA Groceries', linkTitle: 'Open this bill' },
  ]);
  assert.deepEqual(plain(archiveConfirmState(model, new Set())), { enabled: true, reason: '' });
});

test('reopening a hidden account says it moves to the rest of Hidden Accounts; one with no paused bill says so', () => {
  const model = buildArchiveDialogModel(closePreview({ action: 'reopen', is_closed: true, is_hidden: true }), ARCHIVE_SCOPE_ACCOUNT);
  assert.match(sectionLines(model, 'where')[0], /^It is hidden, so on the Transactions page it moves from Closed to the rest of Hidden Accounts/);
  assert.deepEqual(plain(sectionLines(model, 'bills')), ['No paused bill uses this account.']);
});

test('the success lines for a close, a bank close and a reopen', () => {
  const closeModel = buildArchiveDialogModel(closePreview(), ARCHIVE_SCOPE_ACCOUNT);
  assert.equal(archiveSuccessMessage(closeModel, { account_id: 'acc_w', is_closed: true }), 'Closed Wealthfront Cash.');

  const bankModel = buildArchiveDialogModel(bankClosePreview({ allowed: true, refusal: null }), ARCHIVE_SCOPE_BANK);
  assert.equal(
    archiveSuccessMessage(bankModel, { bank_id: 'bank_c', action: 'close', accounts_closed: 2, disconnected: true }),
    'Closed Chase: 2 accounts closed. It was disconnected from Plaid.');

  const reopenModel = buildArchiveDialogModel(closePreview({ action: 'reopen', is_closed: true }), ARCHIVE_SCOPE_ACCOUNT);
  assert.equal(archiveSuccessMessage(reopenModel, { is_closed: false, paused_bills: [] }), 'Reopened Wealthfront Cash.');
  assert.equal(
    archiveSuccessMessage(reopenModel, { is_closed: false, paused_bills: [gymBill] }),
    'Reopened Wealthfront Cash. 1 bill on it stays paused.');
});

test('blocking row items survive a missing list', () => {
  assert.deepEqual(plain(closeBlockingRowItems(undefined, iso => iso)), []);
});

