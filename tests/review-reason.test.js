const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const utilsPath = path.join(__dirname, '..', 'transactions', 'utils.js');
const sandbox = { module: { exports: {} }, console };
vm.runInNewContext(
  `${fs.readFileSync(utilsPath, 'utf8')}\nmodule.exports = { describeReviewReason, unreviewedDotTitle };`,
  sandbox,
  { filename: utilsPath },
);
const { describeReviewReason, unreviewedDotTitle } = sandbox.module.exports;

// Midday UTC keeps the local calendar day stable in any timezone within +/-11h.
const AT = '2026-10-19T12:00:00.123456';
const WHEN = ' (Oct 19)';
const make = (code, detail = null, extra = {}) => ({
  review_reason: code, review_reason_at: AT, review_reason_detail: detail, ...extra,
});

test('plaid_new, with and without pending', () => {
  assert.equal(describeReviewReason(make('plaid_new')), 'New from Plaid' + WHEN);
  assert.equal(describeReviewReason(make('plaid_new', null, { pending: true })), 'New pending charge from Plaid' + WHEN);
});

test('simple codes', () => {
  assert.equal(describeReviewReason(make('plaid_posted_from_pending', { pending_plaid_transaction_id: 'x' })),
    'Posted by the bank, replacing its pending charge' + WHEN);
  assert.equal(describeReviewReason(make('plaid_redelivered')), 'Plaid sent this back after removing it' + WHEN);
  assert.equal(describeReviewReason(make('plaid_removed_kept')),
    'Plaid removed this from the bank feed; kept in your ledger' + WHEN);
  assert.equal(describeReviewReason(make('plaid_removed_bank_dropped')),
    "Plaid removed this and your bank's balance no longer counts it; delete it if it's gone" + WHEN);
});

test('plaid_pending_dropped says the bank dropped the charge and the row was kept for the edit', () => {
  assert.equal(describeReviewReason(make('plaid_pending_dropped')),
    'The bank dropped this pending charge; kept in your ledger because you edited it' + WHEN);
  assert.match(unreviewedDotTitle(make('plaid_pending_dropped')), /bank dropped this pending charge/);
});

test('transfer_unlinked with and without partner', () => {
  assert.equal(describeReviewReason(make('transfer_unlinked', { partner_account_name: 'Savings' })),
    'Its transfer pair with Savings was unlinked' + WHEN);
  assert.equal(describeReviewReason(make('transfer_unlinked')), 'Its transfer pair was unlinked' + WHEN);
});

test('reset_to_plaid asks for a category check', () => {
  assert.equal(describeReviewReason(make('reset_to_plaid')), "Reset to the bank's data; check the category" + WHEN);
});

test('split_removed asks for a category check', () => {
  assert.equal(describeReviewReason(make('split_removed')), 'Its splits were removed; check the category' + WHEN);
});

test('plaid_modified lists each change', () => {
  const detail = { changes: [
    { field: 'amount', from: '-12.00', to: '-15.50' },
    { field: 'transaction_date', from: '2026-10-03', to: '2026-10-04' },
    { field: 'description', from: 'X', to: 'Y' },
    { field: 'merchant_name', from: 'A', to: 'B' },
    { field: 'status', from: 'pending', to: 'cleared' },
  ] };
  assert.equal(describeReviewReason(make('plaid_modified', detail)),
    'Plaid changed amount from -$12.00 to -$15.50, changed date from Oct 3 to Oct 4, changed description from "X" to "Y", changed merchant from A to B, cleared the pending charge' + WHEN);
});

test('plaid_modified category shift names old and new, alone and after a status change', () => {
  const alone = { changes: [
    { field: 'category', from: 'Food: Dining', to: 'Bills: Insurance' },
  ] };
  assert.equal(describeReviewReason(make('plaid_modified', alone)),
    'Plaid changed category from Food: Dining to Bills: Insurance' + WHEN);
  const withStatus = { changes: [
    { field: 'status', from: 'pending', to: 'cleared' },
    { field: 'category', from: 'Food: Dining', to: 'Bills: Insurance' },
  ] };
  assert.equal(describeReviewReason(make('plaid_modified', withStatus)),
    'Plaid cleared the pending charge, changed category from Food: Dining to Bills: Insurance' + WHEN);
});

test('plaid_modified category kept says the row did not move, with and without a previous Plaid label', () => {
  const withPrevious = { changes: [
    { field: 'category', from: 'Auto: Gas', to: 'Food: Dining', kept_user_value: 'Auto: Gas' },
  ] };
  assert.equal(describeReviewReason(make('plaid_modified', withPrevious)),
    'Plaid changed its category from Auto: Gas to Food: Dining (yours stays Auto: Gas)' + WHEN);
  const noPrevious = { changes: [
    { field: 'amount', from: '-12.00', to: '-15.50' },
    { field: 'category', from: null, to: 'Food: Dining', kept_user_value: 'Uncategorized: Uncategorized' },
  ] };
  assert.equal(describeReviewReason(make('plaid_modified', noPrevious)),
    'Plaid changed amount from -$12.00 to -$15.50, now suggests Food: Dining (yours stays Uncategorized: Uncategorized)' + WHEN);
});

test('plaid_modified reverted user edits', () => {
  const detail = { changes: [
    { field: 'description', from: 'A', to: 'B' },
    { field: 'amount', from: '-20.00', to: '-12.00', reverted_user_edit: true },
    { field: 'transaction_date', from: '2026-10-03', to: '2026-10-04', reverted_user_edit: true },
  ] };
  assert.equal(describeReviewReason(make('plaid_modified', detail)),
    'Plaid changed description from "A" to "B", replaced your edited amount -$20.00 with -$12.00, replaced your date Oct 3 with Oct 4' + WHEN);
});

test('a pending row that posts away from the expected amount says it replaced the edited amount', () => {
  const detail = { changes: [
    { field: 'amount', from: '-57.50', to: '-62.50', reverted_user_edit: true },
  ] };
  assert.equal(describeReviewReason(make('plaid_modified', detail)),
    'Plaid replaced your edited amount -$57.50 with -$62.50' + WHEN);
});

test('plaid_modified amount under a kept user override', () => {
  const detail = { changes: [
    { field: 'amount', from: '-12.00', to: '-15.00', kept_user_value: '-20.00' },
  ] };
  assert.equal(describeReviewReason(make('plaid_modified', detail)),
    'Plaid changed amount from -$12.00 to -$15.00 (your -$20.00 kept)' + WHEN);
});

test('plaid_modified with empty or missing changes', () => {
  assert.equal(describeReviewReason(make('plaid_modified', { changes: [] })), 'Plaid changed this transaction' + WHEN);
  assert.equal(describeReviewReason(make('plaid_modified')), 'Plaid changed this transaction' + WHEN);
});

test('null, missing, and unknown reasons give no reason line', () => {
  assert.equal(describeReviewReason({ review_reason: null }), '');
  assert.equal(describeReviewReason({}), '');
  assert.equal(describeReviewReason(make('something_new')), '');
});

test('date suffix omitted when review_reason_at is null', () => {
  assert.equal(describeReviewReason({ review_reason: 'plaid_new', review_reason_at: null }), 'New from Plaid');
});

test('dot title adds the action line', () => {
  assert.equal(unreviewedDotTitle({ review_reason: null }), 'Click to mark reviewed');
  assert.equal(unreviewedDotTitle(make('plaid_new')), 'New from Plaid (Oct 19)\nClick to mark reviewed');
});

test('a transfer side that followed the bank names the other side, for a plain change and a replaced expected amount', () => {
  const followed = { changes: [
    { field: 'amount', from: '50.00', to: '52.00', transfer_partner_account_name: 'Checking' },
  ] };
  assert.equal(describeReviewReason(make('plaid_modified', followed)),
    'Plaid changed amount from $50.00 to $52.00 to match the other side of this transfer (Checking)' + WHEN);
  const replaced = { changes: [
    { field: 'amount', from: '57.50', to: '62.50', reverted_user_edit: true, transfer_partner_account_name: 'Checking' },
  ] };
  assert.equal(describeReviewReason(make('plaid_modified', replaced)),
    'Plaid replaced your edited amount $57.50 with $62.50 to match the other side of this transfer (Checking)' + WHEN);
});

test('transfer_unlinked after a bank amount change says which side moved', () => {
  const onThisRow = { partner_account_name: 'Savings', amount_change: { from: '-50.00', to: '-52.00', on_this_row: true } };
  assert.equal(describeReviewReason(make('transfer_unlinked', onThisRow)),
    "Its transfer pair with Savings was unlinked: Plaid changed this side's amount from -$50.00 to -$52.00" + WHEN);
  const onPartner = { partner_account_name: 'Checking', amount_change: { from: '-50.00', to: '-52.00', on_this_row: false } };
  assert.equal(describeReviewReason(make('transfer_unlinked', onPartner)),
    "Its transfer pair with Checking was unlinked: Plaid changed the other side's amount from -$50.00 to -$52.00" + WHEN);
});

// ── A new bank row that reopened its closed account ─────────

const REOPENED = 'New from Plaid. Its account was closed and has been reopened.';
const reopened = (extra = {}) => ({ account_reopened: { paused_bill_count: 0, account_hidden: false, ...extra } });

test('a row that reopened its account says so under plaid_new, pending or posted', () => {
  assert.equal(describeReviewReason(make('plaid_new', reopened())), REOPENED + WHEN);
  assert.equal(
    describeReviewReason(make('plaid_new', reopened(), { pending: true })),
    'New pending charge from Plaid. Its account was closed and has been reopened.' + WHEN,
  );
});

test('the reopened sentence shows under plaid_posted_from_pending', () => {
  const detail = { pending_plaid_transaction_id: 'x', ...reopened() };
  assert.equal(describeReviewReason(make('plaid_posted_from_pending', detail)), REOPENED + WHEN);
});

test('the reopened sentence shows under plaid_modified and keeps what Plaid changed since', () => {
  const detail = { changes: [{ field: 'status', from: 'pending', to: 'cleared' }], ...reopened() };
  assert.equal(
    describeReviewReason(make('plaid_modified', detail)),
    REOPENED + ' Plaid has since cleared the pending charge.' + WHEN,
  );
  assert.equal(describeReviewReason(make('plaid_modified', reopened())), REOPENED + WHEN);
});

test('the reopened sentence shows under a reason code this client does not know', () => {
  assert.equal(describeReviewReason(make('some_future_code', reopened())), REOPENED + WHEN);
  assert.equal(describeReviewReason(make('some_future_code')), '');
});

test('it says where a hidden account is and how many of its bills are off', () => {
  assert.equal(
    describeReviewReason(make('plaid_new', reopened({ account_hidden: true }))),
    REOPENED + ' The account is hidden, so it is listed under Hidden Accounts.' + WHEN,
  );
  assert.equal(
    describeReviewReason(make('plaid_new', reopened({ paused_bill_count: 1 }))),
    REOPENED + ' 1 bill on it is paused and stays paused.' + WHEN,
  );
  assert.equal(
    describeReviewReason(make('plaid_new', reopened({ account_hidden: true, paused_bill_count: 3 }))),
    REOPENED + ' The account is hidden, so it is listed under Hidden Accounts.'
      + ' 3 bills on it are paused and stay paused.' + WHEN,
  );
});

test('a new row on an account that was open reads as before', () => {
  assert.equal(describeReviewReason(make('plaid_new', null)), 'New from Plaid' + WHEN);
  assert.equal(describeReviewReason(make('plaid_new', {})), 'New from Plaid' + WHEN);
});

test('the dot title carries the reopened sentence above the action line', () => {
  assert.equal(
    unreviewedDotTitle(make('plaid_new', reopened())),
    REOPENED + WHEN + '\nClick to mark reviewed',
  );
});

