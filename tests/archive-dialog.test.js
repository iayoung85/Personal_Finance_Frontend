const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const box = { module: { exports: {} } };
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'accounts/archive-dialog-text.js'), 'utf8')}\n`
    + 'module.exports = { buildArchiveDialogModel, archiveConfirmState, archivePreviewWithRefusal, '
    + 'archiveSuccessMessage, archiveBlockingBillItems, ARCHIVE_SCOPE_ACCOUNT, ARCHIVE_SCOPE_BANK };',
  box,
  { filename: 'archive-dialog-text.js' },
);
const {
  buildArchiveDialogModel, archiveConfirmState, archivePreviewWithRefusal,
  archiveSuccessMessage, archiveBlockingBillItems, ARCHIVE_SCOPE_ACCOUNT, ARCHIVE_SCOPE_BANK,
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
  assert.equal(model.transfers.heading, 'Transfers to unlink');
  assert.equal(model.transfers.lead,
    '40 transfers between this account and your own accounts will be unlinked. Tick each account to agree to its unlinks.');
  assert.deepEqual(plain(model.transfers.accounts), [
    { accountId: 'acc_chk', name: 'Chase Checking', countText: '38 transfers' },
    { accountId: 'acc_sav', name: 'Ally Savings', countText: '2 transfers' },
  ]);
  const notes = model.transfers.notes.join(' ');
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
  assert.equal(model.transfers, null);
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
  assert.equal(model.transfers.lead,
    "5 transfers between this bank's accounts and your other accounts will be unlinked. Tick each account to agree to its unlinks.");
  assert.deepEqual(plain(model.groups), [
    {
      name: 'Partner Checking',
      lines: ['200 transactions, dated Mar 1, 2023 to Nov 20, 2026', 'Balance $1,000.00', 'Unlinks 5 transfers with My Checking'],
    },
    { name: 'Partner Card', lines: ['No transactions', 'Balance $500.00'] },
  ]);
});

test('a bank still takes one tick per account of yours that loses links', () => {
  const model = buildArchiveDialogModel(bankPreview(), ARCHIVE_SCOPE_BANK);
  assert.equal(model.transfers.accounts.length, 1);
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
  assert.equal(model.transfers.lead,
    '1 transfer between this account and accounts that stay archived will be unlinked. Tick each account to agree to its unlinks.');
  assert.match(model.transfers.notes.join(' '), /not linked again later/);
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
  assert.equal(model.transfers, null);
});

test('an action with no wording is refused rather than drawn wrong', () => {
  assert.throws(() => buildArchiveDialogModel(accountPreview({ action: 'close' }), ARCHIVE_SCOPE_ACCOUNT), /no wording for "close"/);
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
