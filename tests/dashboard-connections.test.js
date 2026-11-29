const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const rulesSource = fs.readFileSync(path.join(__dirname, '..', 'index', 'connections-rules.js'), 'utf8');
const stateSource = fs.readFileSync(path.join(__dirname, '..', 'index', 'state.js'), 'utf8');

const rulesBox = { module: { exports: {} } };
vm.runInNewContext(
  `${rulesSource}\nmodule.exports = { isConnectedBank, dashboardBankGroups, bankAccountStates, `
    + 'pruneDeferredMatching, isMatchingWaiting, normalizeMatchingPayload, matchingKindForBank, '
    + 'pendingMatchingStep, planMatchingOnLoad, banksWithSavedQuestion, isCanceledRefreshLeftover, '
    + 'escapeHtmlText, bankLineButtons, bankButtonsHtml, ownBankCardHtml, archivedConnectionsHtml, '
    + 'lostMatchingQuestionText, matchingWaitingHtml, '
    + 'refreshSavedUpdatePayload, matchingCandidateOptions, matchingDraftForSave, pruneMatchingDrafts, '
    + 'pickToRestore, suggestedPickFor, matchingRefusalView, disconnectChoices, disconnectModeForChoice, '
    + 'disconnectSuccessMessage, closedAccountNamesOfBank, DISCONNECT_MODE_CLOSE, MATCHING_CREATE_NEW };',
  rulesBox,
  { filename: 'connections-rules.js' },
);
const rules = rulesBox.module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));

function loadState(storage = new Map()) {
  const sandbox = {
    module: { exports: {} },
    console,
    Date,
    JSON,
    localStorage: {
      getItem: key => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: key => storage.delete(key),
    },
  };
  vm.runInNewContext(
    `const ITEM_INFO_CACHE_KEY = 'itemInfoCache';\n${stateSource}\nmodule.exports = { IndexState };`,
    sandbox,
    { filename: 'state.js' },
  );
  return { IndexState: sandbox.module.exports.IndexState, storage };
}

function account(id, extra = {}) {
  return {
    account_id: id,
    account_name: `Account ${id}`,
    custom_name: null,
    account_category: 'depository',
    account_subcategory: 'checking',
    mask: '0000',
    current_balance: '10.00',
    is_archived: false,
    is_hidden: false,
    ...extra,
  };
}

function bank(id, extra = {}) {
  return {
    bank_id: id,
    bank_name: `Bank ${id}`,
    custom_name: null,
    connection_status: 'linked',
    plaid_item_id: `item_${id}`,
    is_archived: false,
    matching_pending: false,
    accounts: [],
    account_count: 0,
    ...extra,
  };
}

// ── Which banks the list shows ───────────────────────────────

test('a connected archived bank goes in the Archived group; one with no connection is not listed', () => {
  const banks = [
    bank('own', { accounts: [account('a1')], account_count: 1 }),
    bank('partner', { is_archived: true, accounts: [account('p1', { is_archived: true })], account_count: 1 }),
    bank('syncing', { is_archived: true, connection_status: 'pending_initial_sync' }),
    bank('old', { is_archived: true, connection_status: 'converted', plaid_item_id: null }),
    bank('cash', { is_archived: true, connection_status: 'manual', plaid_item_id: null }),
  ];
  const groups = rules.dashboardBankGroups(banks);
  assert.deepEqual(plain(groups.ownBanks.map(entry => entry.bank_id)), ['own']);
  assert.deepEqual(plain(groups.archivedConnections.map(entry => entry.bank_id)), ['partner', 'syncing']);
});

test('a bank with a status but no Plaid item is not connected', () => {
  assert.equal(rules.isConnectedBank(bank('x', { plaid_item_id: null })), false);
  assert.equal(rules.isConnectedBank(bank('x', { connection_status: 'relink_pending' })), true);
  assert.equal(rules.isConnectedBank(bank('x', { connection_status: 'converted' })), false);
});

test('own banks carry no archived account, and their account count leaves archived ones out', () => {
  const banks = [
    bank('chase', {
      accounts: [account('chk'), account('kid', { is_archived: true }), account('sav', { is_hidden: true })],
      account_count: 3,
    }),
    bank('partner', { is_archived: true, accounts: [account('p1', { is_archived: true, current_balance: '900.00' })] }),
  ];
  const { ownBanks } = rules.dashboardBankGroups(banks);
  const listedAccounts = ownBanks.flatMap(entry => entry.accounts);
  assert.ok(ownBanks.every(entry => !entry.is_archived));
  assert.ok(listedAccounts.every(entry => !entry.is_archived));
  assert.deepEqual(plain(listedAccounts.map(entry => entry.account_id)), ['chk', 'sav']);
  assert.equal(ownBanks[0].account_count, 2);
  const ownBalance = listedAccounts.reduce((sum, entry) => sum + Number(entry.current_balance), 0);
  assert.equal(ownBalance, 20);
});

test('the dashboard banks cache holds own banks only; an archived connection is found for its buttons', () => {
  const { IndexState } = loadState();
  const groups = rules.dashboardBankGroups([
    bank('own'),
    bank('partner', { is_archived: true }),
  ]);
  IndexState.setBanksCache(groups.ownBanks);
  IndexState.setArchivedConnections(groups.archivedConnections);
  assert.deepEqual(plain(IndexState.getBanksCache().map(entry => entry.bank_id)), ['own']);
  assert.equal(IndexState.findListedBank('partner').bank_id, 'partner');
  assert.equal(IndexState.findListedBank('nope'), null);
});

test('account states name every account, archived ones under live banks included', () => {
  const states = rules.bankAccountStates([
    bank('chase', { accounts: [account('chk'), account('kid', { is_archived: true })] }),
  ]);
  assert.equal(states.kid.is_archived, true);
  assert.equal(states.chk.is_archived, false);
  assert.equal(states.chk.bank_name, 'Bank chase');
});

// ── When the matching modal comes up by itself ───────────────

test('a deferred bank whose match is finished, or that left the list, is forgotten', () => {
  const banks = [bank('b', { matching_pending: true }), bank('c')];
  assert.deepEqual(rules.pruneDeferredMatching(['b', 'c', 'gone'], banks), ['b']);
});

test('the waiting line follows the server flag, archived or not', () => {
  assert.equal(rules.isMatchingWaiting(bank('a', { matching_pending: true, is_archived: true })), true);
  assert.equal(rules.isMatchingWaiting(bank('a')), false);
});

test('Decide later is remembered across reloads and ends at sign-out and at sign-in', () => {
  const storage = new Map();
  const first = loadState(storage).IndexState;
  first.deferMatchingForBank('b');
  first.deferMatchingForBank('b');
  first.deferMatchingForBank('c');

  const reloaded = loadState(storage).IndexState;
  assert.deepEqual(plain(reloaded.getDeferredMatchingBanks()), ['b', 'c']);

  reloaded.resumeMatchingForBank('b');
  assert.deepEqual(plain(reloaded.getDeferredMatchingBanks()), ['c']);

  reloaded.clearAll();
  assert.deepEqual(plain(reloaded.getDeferredMatchingBanks()), []);

  reloaded.deferMatchingForBank('d');
  reloaded.setAuthFromLogin({ access_token: 't', refresh_token: 'r', user: { email: 'x' } });
  assert.deepEqual(plain(reloaded.getDeferredMatchingBanks()), []);
});

// ── Which candidates the modal marks and disables ────────────

const updatePayload = {
  needed: true,
  plaid_rows: [
    { plaid_account_id: 'pl_1', app_account_id: 'new_1', plaid_name: 'Checking', plaid_mask: '1111', match_status: 'new', is_archived: true },
    { plaid_account_id: 'pl_2', app_account_id: 'new_2', plaid_name: 'Savings', plaid_mask: '2222', match_status: 'new', is_archived: false },
  ],
  existing_accounts: [
    account('old_live', { mask: '1111', is_cross_bank: false, bank_name: 'Chase' }),
    account('old_arch', { mask: '1111', is_archived: true, is_cross_bank: false, bank_name: 'Chase' }),
    account('other', { mask: '9999', is_cross_bank: true, bank_name: 'Manual Chase' }),
  ],
  orphaned_account_ids: ['old_live', 'old_arch'],
  suggested_matches: { pl_1: 'old_arch' },
  transactions_billed: true,
};

test('an archived candidate is marked Archived', () => {
  const options = rules.matchingCandidateOptions(updatePayload.plaid_rows[1], updatePayload.existing_accounts, ['old_live', 'old_arch']);
  const archived = options.find(option => option.accountId === 'old_arch');
  assert.equal(archived.isArchived, true);
  assert.match(archived.text, /\[orphaned\] \[Archived\]$/);
  assert.ok(options.every(option => !option.blocked));
});

test('for an archived Plaid row, a candidate that is not archived is shown disabled with what to do', () => {
  const options = rules.matchingCandidateOptions(updatePayload.plaid_rows[0], updatePayload.existing_accounts, ['old_live', 'old_arch']);
  assert.equal(options.length, 3, 'nothing is removed');
  const live = options.find(option => option.accountId === 'old_live');
  const archived = options.find(option => option.accountId === 'old_arch');
  const crossBank = options.find(option => option.accountId === 'other');
  assert.equal(live.blocked, true);
  assert.equal(live.blockedReason, 'Archive this account first');
  assert.match(live.text, / — Archive this account first$/);
  assert.equal(archived.blocked, false);
  assert.equal(crossBank.blocked, true);
  assert.match(crossBank.text, /^⚠️ .*\[from: Manual Chase\]/);
});

test('a blocked suggestion or saved pick is not put back; Create new and live picks are', () => {
  const row = { ...updatePayload.plaid_rows[0], suggested_existing_id: 'old_live' };
  const options = rules.matchingCandidateOptions(row, updatePayload.existing_accounts, []);
  assert.equal(rules.suggestedPickFor(row, {}, options), null);
  assert.equal(rules.suggestedPickFor(updatePayload.plaid_rows[0], updatePayload.suggested_matches, options), 'old_arch');
  assert.equal(rules.pickToRestore('old_live', options), null);
  assert.equal(rules.pickToRestore('old_arch', options), 'old_arch');
  assert.equal(rules.pickToRestore(rules.MATCHING_CREATE_NEW, options), rules.MATCHING_CREATE_NEW);
  assert.equal(rules.pickToRestore('deleted', options), null);
  assert.equal(rules.pickToRestore(undefined, options), null);
});

test('the relink payload takes each account archive flag from the banks response', () => {
  const relinkPayload = {
    needed: true,
    existing_candidates: [{ account_id: 'old_1', account_name: 'Old Checking' }],
    plaid_candidates: [{ account_id: 'new_1', plaid_name: 'Checking', plaid_mask: '1111' }],
    transactions_billed: true,
  };
  const states = { old_1: { is_archived: false }, new_1: { is_archived: true } };
  const normalized = rules.normalizeMatchingPayload(relinkPayload, states);
  assert.equal(normalized.shape, 'relink');
  assert.equal(normalized.plaid_rows[0].plaid_account_id, 'new_1');
  assert.equal(normalized.plaid_rows[0].app_account_id, 'new_1');
  assert.equal(normalized.plaid_rows[0].is_archived, true);
  assert.equal(normalized.existing_accounts[0].is_archived, false);
  assert.deepEqual(plain(normalized.orphaned_account_ids), ['old_1']);
  assert.equal(relinkPayload.plaid_rows, undefined, 'the server payload is not changed');
});

test('the update-mode payload keeps the server archive flags', () => {
  const normalized = rules.normalizeMatchingPayload(updatePayload, {});
  assert.equal(normalized.shape, 'update');
  assert.equal(normalized.plaid_rows[0].is_archived, true);
  assert.equal(normalized.existing_accounts[1].is_archived, true);
});

test('a reopened update-mode question shows each account as the banks response now has it', () => {
  const saved = rules.matchingDraftForSave({
    bankName: 'Chase', payload: rules.normalizeMatchingPayload(updatePayload, {}), picks: {}, savedAt: 1,
  }).updatePayload;
  const states = {
    new_1: { is_archived: true },
    new_2: { is_archived: false },
    old_live: { is_archived: true, account_name: 'Old Live', mask: '1111', current_balance: '5.00', bank_name: 'Chase' },
    other: { is_archived: false, account_name: 'Other', mask: '9999', current_balance: '1.00', bank_name: 'Manual Chase' },
  };
  const reopened = rules.refreshSavedUpdatePayload(saved, states);
  assert.deepEqual(plain(reopened.existing_accounts.map(entry => entry.account_id)), ['old_live', 'other'], 'a merged-away account is dropped');
  assert.equal(reopened.existing_accounts[0].is_archived, true, 'archived since the question was saved');
  assert.deepEqual(plain(reopened.orphaned_account_ids), ['old_live']);
  const options = rules.matchingCandidateOptions(reopened.plaid_rows[0], reopened.existing_accounts, reopened.orphaned_account_ids);
  assert.equal(options.find(option => option.accountId === 'old_live').blocked, false);
});

// ── What the saved draft keeps ───────────────────────────────

test('a relink draft keeps only the picks; the question is asked again from the server', () => {
  const relink = rules.normalizeMatchingPayload({
    existing_candidates: [{ account_id: 'old_1' }], plaid_candidates: [{ account_id: 'new_1' }],
  }, {});
  const draft = rules.matchingDraftForSave({ bankName: 'Chase', payload: relink, picks: { new_1: 'old_1' }, savedAt: 5 });
  assert.deepEqual(plain(draft), { bankName: 'Chase', shape: 'relink', picks: { new_1: 'old_1' }, savedAt: 5 });
});

test('an update-mode draft also keeps the question, which the server cannot rebuild', () => {
  const draft = rules.matchingDraftForSave({
    bankName: 'Chase', payload: rules.normalizeMatchingPayload(updatePayload, {}), picks: { pl_1: 'old_arch' }, savedAt: 5,
  });
  assert.equal(draft.shape, 'update');
  assert.deepEqual(plain(draft.picks), { pl_1: 'old_arch' });
  assert.deepEqual(Object.keys(draft.updatePayload).sort(), [
    'existing_accounts', 'orphaned_account_ids', 'plaid_rows', 'suggested_matches', 'transactions_billed',
  ]);
});

test('drafts of banks whose match is no longer pending are dropped', () => {
  const drafts = { b: { picks: {} }, c: { picks: {} } };
  const kept = rules.pruneMatchingDrafts(drafts, [bank('b', { matching_pending: true }), bank('c')]);
  assert.deepEqual(Object.keys(kept), ['b']);
});

// ── A refused confirm ────────────────────────────────────────

test('a merge_would_archive refusal shows the server sentence with a link to the Accounts page', () => {
  const sentence = 'Chase Checking is not archived, and Partner Chase is. Archive Chase Checking first, or unarchive Partner Chase, then match it again.';
  const view = rules.matchingRefusalView({ error: sentence, reason: 'merge_would_archive', account_name: 'Chase Checking' });
  assert.equal(view.sentence, sentence);
  assert.deepEqual(plain(view.links), [{ href: 'accounts.html', label: 'Open the Accounts page' }]);
});

test('an active_bills refusal links to the Accounts and Bills pages', () => {
  const view = rules.matchingRefusalView({ error: 'X is used by an active bill (Rent).', reason: 'active_bills' });
  assert.deepEqual(plain(view.links.map(link => link.href)), ['accounts.html', 'bills.html']);
  assert.deepEqual(plain(rules.matchingRefusalView({ error: 'No matches provided' }).links), []);
  assert.equal(rules.matchingRefusalView(null), null);
});

// ── The Disconnect prompt ────────────────────────────────────

test('the Disconnect prompt no longer offers to archive', () => {
  const choices = rules.disconnectChoices({ bankName: 'Chase', connectionStatus: 'linked', isArchived: false, hasPlaidItem: true });
  assert.deepEqual(plain(choices.modes), ['convert', 'close', 'delete']);
  assert.doesNotMatch(choices.promptText, /archive/i);
  assert.equal(rules.disconnectModeForChoice(choices, ' 1 '), 'convert');
  assert.equal(rules.disconnectModeForChoice(choices, '2'), 'close');
  assert.equal(rules.disconnectModeForChoice(choices, '3'), 'delete');
  assert.equal(rules.disconnectModeForChoice(choices, '4'), null);
  assert.equal(rules.disconnectModeForChoice(choices, 'x'), null);
});

test('a linked bank of your own is offered disconnect and close, which leads to the Accounts page', () => {
  const choices = rules.disconnectChoices({ bankName: 'Chase', connectionStatus: 'linked', isArchived: false, hasPlaidItem: true });
  assert.equal(rules.DISCONNECT_MODE_CLOSE, 'close');
  assert.match(choices.promptText, /\n2\. Disconnect & close — for a bank that is finished\. Opens the Accounts page, /);
  assert.match(choices.promptText, /Nothing is disconnected until you do\n3\. Hard delete/);
  assert.doesNotMatch(choices.promptText, /is closed\.|are closed\./);
});

test('an archived bank and a bank that is not linked are not offered disconnect and close', () => {
  const archived = rules.disconnectChoices({ bankName: 'Partner Chase', connectionStatus: 'linked', isArchived: true, hasPlaidItem: true });
  assert.deepEqual(plain(archived.modes), ['convert', 'delete']);
  const converted = rules.disconnectChoices({ bankName: 'Old Bank', connectionStatus: 'converted', isArchived: false, hasPlaidItem: false });
  assert.deepEqual(plain(converted.modes), ['delete']);
  assert.doesNotMatch(converted.promptText, /Disconnect & close/);
});

test('the prompt says a closed account under the bank is converted with the rest and stays closed', () => {
  const one = rules.disconnectChoices({
    bankName: 'Chase', connectionStatus: 'linked', isArchived: false, hasPlaidItem: true, closedAccountNames: ['Old Card'],
  });
  assert.match(one.promptText,
    /\n\nOld Card is closed\. Disconnecting converts it to a manual account with the rest, and it stays closed\.\n\nEnter the number/);
  const two = rules.disconnectChoices({
    bankName: 'Chase', connectionStatus: 'linked', isArchived: false, hasPlaidItem: true, closedAccountNames: ['Old Card', 'Old Savings'],
  });
  assert.match(two.promptText,
    /Old Card, Old Savings are closed\. Disconnecting converts them to manual accounts with the rest, and they stay closed\./);
  // A bank that is not linked cannot be converted, so there is nothing to say.
  const manual = rules.disconnectChoices({
    bankName: 'Cash', connectionStatus: 'manual', isArchived: false, hasPlaidItem: false, closedAccountNames: ['Old Card'],
  });
  assert.doesNotMatch(manual.promptText, /stays closed/);
});

test('the closed accounts of a bank are named as the user named them', () => {
  assert.deepEqual(plain(rules.closedAccountNamesOfBank(bank('chase', {
    accounts: [
      account('chk'),
      account('old', { is_closed: true, custom_name: 'Old Card' }),
      account('sav', { is_closed: true, custom_name: null, account_name: 'Savings' }),
    ],
  }))), ['Old Card', 'Savings']);
  assert.deepEqual(plain(rules.closedAccountNamesOfBank(null)), []);
});

test('a manual bank is offered hard delete only', () => {
  const choices = rules.disconnectChoices({ bankName: 'Cash', connectionStatus: 'manual', isArchived: false, hasPlaidItem: false });
  assert.deepEqual(plain(choices.modes), ['delete']);
  assert.equal(rules.disconnectModeForChoice(choices, '1'), 'delete');
  assert.doesNotMatch(choices.promptText, /finishes syncing/);
});

test('a bank still syncing says when keeping the data is offered', () => {
  const choices = rules.disconnectChoices({ bankName: 'Ally', connectionStatus: 'relink_pending', isArchived: true, hasPlaidItem: true });
  assert.deepEqual(plain(choices.modes), ['delete']);
  assert.match(choices.promptText, /Disconnecting and keeping the data is offered once the bank finishes syncing\./);
});

test('disconnecting an archived bank says its data is kept, out of sight, and the fee stops', () => {
  const choices = rules.disconnectChoices({ bankName: 'Partner Chase', connectionStatus: 'linked', isArchived: true, hasPlaidItem: true });
  assert.equal(
    choices.promptText,
    'How would you like to disconnect Partner Chase?\n\n'
      + 'Partner Chase is archived: it is not part of your books, but it stays connected and keeps syncing out of sight, '
      + 'so its monthly Plaid fee continues until you disconnect it.\n\n'
      + '1. Disconnect — stops the Plaid sync and its monthly fee. Its data is kept, out of sight, and it stays archived\n'
      + '2. Hard delete — permanently removes bank, accounts, and ALL transactions (IRREVERSIBLE)\n\n'
      + 'Enter the number of your choice:',
  );
  assert.equal(
    rules.disconnectSuccessMessage('Partner Chase', 'convert', true),
    '✓ Partner Chase disconnected. Its Plaid sync and monthly fee have stopped. '
      + 'Its data is kept, out of sight, and it stays archived on the Accounts page.',
  );
  assert.equal(rules.disconnectSuccessMessage('Chase', 'convert', false), '✓ Chase converted to manual successfully!');
  assert.equal(rules.disconnectSuccessMessage('Chase', 'delete', true), '✓ Chase deleted successfully!');
});

// ── What each pending bank gets on a load ────────────────────

function relinkBank(id, extra = {}) {
  return bank(id, { connection_status: 'relink_pending', matching_pending: true, ...extra });
}

function updateBank(id, extra = {}) {
  return bank(id, { connection_status: 'linked', matching_pending: true, ...extra });
}

function plan(banks, extra = {}) {
  return rules.planMatchingOnLoad({
    banks, deferredBankIds: [], savedQuestionBankIds: [], freshBankIds: [], modalOpen: false, ...extra,
  });
}

test('a relink is told from an update-mode match by the bank status', () => {
  assert.equal(rules.matchingKindForBank(relinkBank('r')), 'relink');
  assert.equal(rules.matchingKindForBank(updateBank('u')), 'update');
  assert.equal(rules.matchingKindForBank(updateBank('u', { is_archived: true })), 'update');
});

test('a relink with nothing left to match is skipped as housekeeping; one with a question is shown', () => {
  const step = answer => rules.pendingMatchingStep({
    bank: relinkBank('r'), deferred: false, requestedByUser: false, hasFreshPayload: false, hasSavedQuestion: false, serverAnswer: answer,
  });
  assert.equal(step(undefined), 'fetch');
  assert.equal(step({ needed: false }), 'auto-skip');
  assert.equal(step(null), 'auto-skip');
  assert.equal(step({ needed: true }), 'show-server');
});

test('an update-mode match with no saved question is never skipped by itself', () => {
  const base = { bank: updateBank('u'), deferred: false, hasFreshPayload: false, hasSavedQuestion: false };
  assert.equal(rules.pendingMatchingStep({ ...base, requestedByUser: false }), 'wait');
  assert.equal(rules.pendingMatchingStep({ ...base, requestedByUser: false, serverAnswer: { needed: false } }), 'wait');
  assert.equal(rules.pendingMatchingStep({ ...base, requestedByUser: true }), 'ask-skip');
  assert.equal(rules.pendingMatchingStep({ ...base, requestedByUser: true, serverAnswer: { needed: false } }), 'ask-skip');
  assert.equal(plan([updateBank('u')]), null, 'nothing is opened or sent on load');
});

test('an update-mode match whose question is saved opens from the draft', () => {
  assert.deepEqual(plain(plan([updateBank('u')], { savedQuestionBankIds: ['u'] })), {
    bankId: 'u', bank: plain(updateBank('u')), step: 'show-draft',
  });
});

test('Decide later holds the modal back until Finish matching names the bank', () => {
  const banks = [relinkBank('r')];
  assert.equal(plan(banks, { deferredBankIds: ['r'] }), null);
  assert.equal(plan(banks, { deferredBankIds: ['r'], requestedBankId: 'r' }).step, 'fetch');
  assert.equal(plan([updateBank('u')], { deferredBankIds: ['u'], savedQuestionBankIds: ['u'] }), null);
  assert.equal(plan([updateBank('u')], { deferredBankIds: ['u'], savedQuestionBankIds: ['u'], requestedBankId: 'u' }).step, 'show-draft');
});

test('a second pending bank comes up when the first waits, and a just-arrived question goes first', () => {
  const banks = [updateBank('u'), relinkBank('r1'), relinkBank('r2')];
  assert.equal(plan(banks).bankId, 'r1');
  assert.equal(plan(banks, { deferredBankIds: ['r1'] }).bankId, 'r2');
  assert.equal(plan(banks, { freshBankIds: ['r2'] }).bankId, 'r2');
  assert.equal(plan(banks, { freshBankIds: ['r2'] }).step, 'show-fresh');
  assert.equal(plan(banks, { modalOpen: true }), null);
});

test('a bank deleted meanwhile, or no longer pending, is not acted on', () => {
  assert.deepEqual(plain(plan([relinkBank('r')], { requestedBankId: 'gone' })), { bankId: 'gone', bank: null, step: 'none' });
  assert.equal(plan([bank('done')], { requestedBankId: 'done' }).step, 'none');
  assert.equal(plan([bank('done')], { freshBankIds: ['done'], savedQuestionBankIds: ['done'] }), null);
});

test('only an update-mode draft counts as a saved question', () => {
  const drafts = {
    u: { shape: 'update', picks: {}, updatePayload: { plaid_rows: [] } },
    r: { shape: 'relink', picks: { a: 'b' } },
    broken: { shape: 'update', picks: {} },
  };
  assert.deepEqual(plain(rules.banksWithSavedQuestion(drafts)), ['u']);
});

test('a canceled Refresh leftover is told apart from a real waiting match', () => {
  const now = updateBank('u');
  assert.equal(rules.isCanceledRefreshLeftover({ bank: now, wasPendingBefore: false, hasSavedQuestion: false }), true);
  assert.equal(rules.isCanceledRefreshLeftover({ bank: now, wasPendingBefore: true, hasSavedQuestion: false }), false);
  assert.equal(rules.isCanceledRefreshLeftover({ bank: now, wasPendingBefore: false, hasSavedQuestion: true }), false);
  assert.equal(rules.isCanceledRefreshLeftover({ bank: bank('u'), wasPendingBefore: false, hasSavedQuestion: false }), false);
  assert.equal(rules.isCanceledRefreshLeftover({ bank: relinkBank('r'), wasPendingBefore: false, hasSavedQuestion: false }), false);
  assert.equal(rules.isCanceledRefreshLeftover({ bank: null, wasPendingBefore: false, hasSavedQuestion: false }), false);
});

// ── Drafts belong to the user who made them ──────────────────

test('a draft belonging to another user is never read, pruned or cleared', () => {
  const storage = new Map();
  const state = loadState(storage).IndexState;
  state.setAuthFromLogin({ access_token: 't', refresh_token: 'r', user: { id: 1, email: 'a@x' } });
  state.setMatchingDrafts({ u: { shape: 'update', picks: {}, updatePayload: { plaid_rows: [] } } });
  assert.deepEqual(Object.keys(state.getMatchingDrafts()), ['u']);

  state.setAuthFromLogin({ access_token: 't2', refresh_token: 'r2', user: { id: 2, email: 'b@x' } });
  assert.deepEqual(plain(state.getMatchingDrafts()), {});
  assert.equal(plan([updateBank('u')], { savedQuestionBankIds: rules.banksWithSavedQuestion(state.getMatchingDrafts()) }), null);
  state.setMatchingDrafts({});
  state.setMatchingDrafts({ other: { shape: 'relink', picks: {} } });
  state.clearAll();

  const again = loadState(storage).IndexState;
  again.setAuthFromLogin({ access_token: 't', refresh_token: 'r', user: { id: 1, email: 'a@x' } });
  assert.deepEqual(Object.keys(again.getMatchingDrafts()), ['u']);
});

test('signing out clears the user\'s drafts, as it clears their other cached data', () => {
  const storage = new Map([['itemInfoCache', '{}'], ['index_account_matching_draft', '{"bankId":"x"}']]);
  const state = loadState(storage).IndexState;
  state.setAuthFromLogin({ access_token: 't', refresh_token: 'r', user: { id: 7 } });
  state.setMatchingDrafts({ u: { shape: 'relink', picks: {} } });
  assert.equal(storage.has('index_account_matching_draft'), false, 'the old shared draft is dropped');
  state.clearAll();
  assert.equal(storage.has('itemInfoCache'), false);
  assert.equal(storage.has('index_account_matching_drafts_by_user'), false);
  assert.deepEqual(plain(state.getMatchingDrafts()), {});
});

// ── The lines the list draws ─────────────────────────────────

const trickyName = 'Bob\'s "Joint" <img src=x onerror=alert(1)> & Co';

test('escapeHtmlText escapes markup and both quotes', () => {
  assert.equal(rules.escapeHtmlText('<a href="x">\'&'), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  assert.equal(rules.escapeHtmlText(null), '');
});

test('no line of either group carries a raw bank name or a handler built from one', () => {
  const ownBank = bank('own"1', { custom_name: trickyName, matching_pending: true, account_count: 2 });
  const archivedBank = bank('arch\'2', { custom_name: trickyName, is_archived: true, matching_pending: true, plaid_item_status: 'error' });
  const ownHtml = rules.ownBankCardHtml(ownBank, {
    statusHtml: '', syncBadgesHtml: '', countBreakdownHtml: '',
    buttonsHtml: rules.bankButtonsHtml(ownBank, rules.bankLineButtons(ownBank)),
    questionLost: true,
  });
  const archivedHtml = rules.archivedConnectionsHtml([{
    bank: archivedBank,
    statusHtml: '',
    buttonsHtml: rules.bankButtonsHtml(archivedBank, rules.bankLineButtons(archivedBank, { archived: true })),
    questionLost: true,
  }]);
  [ownHtml, archivedHtml].forEach(html => {
    assert.doesNotMatch(html, /<img/);
    assert.doesNotMatch(html, /onclick/);
    assert.doesNotMatch(html, /"Joint"/);
    assert.match(html, /Bob&#39;s &quot;Joint&quot; &lt;img src=x onerror=alert\(1\)&gt; &amp; Co/);
  });
  assert.match(ownHtml, /data-bank-id="own&quot;1"/);
  assert.match(archivedHtml, /data-bank-id="arch&#39;2"/);
  assert.match(archivedHtml, /data-bank-action="skip-lost-matching"/);
});

test('each line offers the buttons its connection has', () => {
  const actions = (entry, options) => plain(rules.bankLineButtons(entry, options).map(button => button.action || 'info'));
  const live = bank('l', {
    matching_pending: true, billed_products: [], available_products: ['transactions'],
    accounts: [account('a1')],
  });
  assert.deepEqual(actions(live), ['finish-matching', 'refresh', 'activate-transactions', 'disconnect']);
  assert.deepEqual(actions(live, { archived: true }), ['finish-matching', 'refresh', 'disconnect']);
  assert.deepEqual(actions(bank('c', { connection_status: 'converted' })), ['relink', 'disconnect']);
  assert.deepEqual(actions(bank('p', { connection_status: 'relink_pending' }), { canRetry: false }), ['info', 'disconnect']);
  assert.deepEqual(actions(bank('p', { connection_status: 'relink_pending' }), { canRetry: true }), ['info', 'retry-relink', 'disconnect']);
  assert.deepEqual(actions(bank('s', { connection_status: 'pending_initial_sync' })), ['info', 'retry-initial-sync', 'disconnect']);
  const broken = rules.bankLineButtons(bank('b', { plaid_item_status: 'error' }), { archived: true });
  assert.equal(broken[0].label, '🔧 Fix Connection');
});

test('the lost-question line names the bank and offers Skip matching', () => {
  const lost = bank('u', { custom_name: 'Partner Chase', matching_pending: true });
  assert.equal(
    rules.lostMatchingQuestionText(lost),
    'This browser no longer has the question for Partner Chase. Open the dashboard in the browser where you '
      + "pressed Decide later, or skip matching: the bank's new accounts are then kept as separate accounts.",
  );
  assert.match(rules.matchingWaitingHtml(lost, false), /^<span class="bank-matching-waiting">Account matching is waiting<\/span>$/);
  assert.match(rules.matchingWaitingHtml(lost, true), />Skip matching<\/button>/);
  assert.equal(rules.matchingWaitingHtml(bank('done'), true), '');
});
