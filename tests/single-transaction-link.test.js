const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = relPath => fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function load(relPaths, exportNames, globals = {}) {
  const sandbox = { module: { exports: {} }, console, URLSearchParams, ...globals };
  vm.runInNewContext(
    `${relPaths.map(read).join('\n')}\nmodule.exports = { ${exportNames} };`,
    sandbox,
    { filename: relPaths[relPaths.length - 1] },
  );
  return sandbox.module.exports;
}

const search = load(
  ['transactions/search.js'],
  'parseSearchQuery, searchedTransactionId, isSearchedTransaction',
  { isTransferCategory: () => false },
);
const filters = load(
  ['transactions/filters.js'],
  'forecastHorizonRuling, viewSwitchKeepsRowOut',
  {
    TXN_TYPE: { BILL_FUTURE: 'BILL_FUTURE', MANUAL_FUTURE: 'MANUAL_FUTURE' },
    isTransferCategory: str => /^\[.+\]$/.test((str || '').trim()),
  },
);
const links = load(
  ['transactions/categories.js', 'transactions/category-filter.js'],
  'parseTransactionsDeepLink, opensResolutionCenterLink',
  { plaidTaxonomy: [] },
);
const dialogText = load(['accounts/archive-dialog-text.js'], 'closeBlockingRowItems');

const TODAY = '2026-11-28';
const FORECAST_END = '2027-02-26';
const searchedIdFor = query => search.searchedTransactionId(search.parseSearchQuery(query));

// ── Which search names one transaction ──────────────────────

test('a search that is one txn: term names that transaction', () => {
  assert.equal(searchedIdFor('txn:TXN_Rent_1'), 'txn_rent_1');
  assert.equal(searchedIdFor('id:abc'), 'abc');
  assert.equal(searchedIdFor('transaction_id:abc'), 'abc');
});

test('any other search names no single transaction', () => {
  assert.equal(searchedIdFor(''), '');
  assert.equal(searchedIdFor('rent'), '');
  assert.equal(searchedIdFor('txn:abc rent'), '');
  assert.equal(searchedIdFor('-txn:abc'), '');
  assert.equal(searchedIdFor('bill:abc'), '');
  assert.equal(searchedIdFor('plaid:abc'), '');
});

test('only the row whose whole id was searched is the searched row', () => {
  assert.equal(search.isSearchedTransaction({ transaction_id: 'TXN_Rent_1' }, 'txn_rent_1'), true);
  assert.equal(search.isSearchedTransaction({ transaction_id: 'txn_rent_10' }, 'txn_rent_1'), false);
  assert.equal(search.isSearchedTransaction({ transaction_id: 'txn_rent_1' }, ''), false);
  assert.equal(search.isSearchedTransaction({}, 'txn_rent_1'), false);
  assert.equal(search.isSearchedTransaction(null, 'txn_rent_1'), false);
});

// ── The forecast horizon ────────────────────────────────────

test('a scheduled row past the forecast is left out of an ordinary view', () => {
  const ruling = filters.forecastHorizonRuling({ date: '2029-03-05' }, 'MANUAL_FUTURE', TODAY, FORECAST_END, false);
  assert.deepEqual(plain(ruling), { leftOut: true, listedPastHorizon: false });
});

test('the row a link names is listed even past the forecast, and its date range does not remove it', () => {
  const manual = filters.forecastHorizonRuling({ date: '2029-03-05' }, 'MANUAL_FUTURE', TODAY, FORECAST_END, true);
  assert.deepEqual(plain(manual), { leftOut: false, listedPastHorizon: true });
  const bill = filters.forecastHorizonRuling({ date: '2029-03-05' }, 'BILL_FUTURE', TODAY, FORECAST_END, true);
  assert.deepEqual(plain(bill), { leftOut: false, listedPastHorizon: true });
});

test('a row inside the forecast, or of a type the forecast does not limit, is listed as before', () => {
  const inside = filters.forecastHorizonRuling({ date: '2026-12-15' }, 'MANUAL_FUTURE', TODAY, FORECAST_END, false);
  assert.deepEqual(plain(inside), { leftOut: false, listedPastHorizon: false });
  const insideSearched = filters.forecastHorizonRuling({ date: '2026-12-15' }, 'MANUAL_FUTURE', TODAY, FORECAST_END, true);
  assert.deepEqual(plain(insideSearched), { leftOut: false, listedPastHorizon: false });
  const cleared = filters.forecastHorizonRuling({ date: '2029-03-05' }, 'PLAID_CLEARED', TODAY, FORECAST_END, false);
  assert.deepEqual(plain(cleared), { leftOut: false, listedPastHorizon: false });
});

// ── The pending and hidden switches ─────────────────────────

const switchesOff = { showPending: false, showHidden: false, hideTransfers: false, unreviewedOnly: false };

test('with the switches off, a bank hold and a hidden row are left out of an ordinary view', () => {
  assert.equal(filters.viewSwitchKeepsRowOut({ pending: true }, switchesOff, false), true);
  assert.equal(filters.viewSwitchKeepsRowOut({ is_hidden: true }, switchesOff, false), true);
  assert.equal(filters.viewSwitchKeepsRowOut({ pending: false, is_hidden: false }, switchesOff, false), false);
});

test('the row a link names is listed when it is a bank hold or hidden, whatever the switches say', () => {
  assert.equal(filters.viewSwitchKeepsRowOut({ pending: true }, switchesOff, true), false);
  assert.equal(filters.viewSwitchKeepsRowOut({ is_hidden: true }, switchesOff, true), false);
  assert.equal(filters.viewSwitchKeepsRowOut({ pending: true, is_hidden: true }, switchesOff, true), false);
});

test('a switch that is on, or the unreviewed queue, lists those rows as before', () => {
  assert.equal(filters.viewSwitchKeepsRowOut({ pending: true }, { ...switchesOff, showPending: true }, false), false);
  assert.equal(filters.viewSwitchKeepsRowOut({ is_hidden: true }, { ...switchesOff, showHidden: true }, false), false);
  assert.equal(filters.viewSwitchKeepsRowOut({ pending: true }, { ...switchesOff, showHidden: true }, false), true);
  assert.equal(filters.viewSwitchKeepsRowOut({ pending: true, is_hidden: true }, { ...switchesOff, unreviewedOnly: true }, false), false);
});

// ── The hide-transfers setting ──────────────────────────────

const transferRow = { user_category: '[Chase Checking]' };
const hidingTransfers = { ...switchesOff, hideTransfers: true };

test('with Hide transfers on, a transfer row is left out of an ordinary view', () => {
  assert.equal(filters.viewSwitchKeepsRowOut(transferRow, hidingTransfers, false), true);
  assert.equal(filters.viewSwitchKeepsRowOut({ user_category: 'Food: Groceries' }, hidingTransfers, false), false);
  assert.equal(filters.viewSwitchKeepsRowOut(transferRow, switchesOff, false), false);
});

test('the row a link names is listed when it is a transfer, whatever Hide transfers says', () => {
  assert.equal(filters.viewSwitchKeepsRowOut(transferRow, hidingTransfers, true), false);
});

test('the unreviewed queue lists transfer rows with Hide transfers on, as before', () => {
  assert.equal(filters.viewSwitchKeepsRowOut(transferRow, { ...hidingTransfers, unreviewedOnly: true }, false), false);
});

// ── The links the close dialog writes ───────────────────────

const blockingRow = (extra = {}) => ({
  transaction_id: 'txn_rent', date: '2029-03-05', description: 'Rent', amount: '-25.00', status: 'future',
  account_name: 'AAA Groceries', past_forecast_horizon: true, listed_transaction_id: 'txn_rent', ...extra,
});
const queryOf = href => href.slice(href.indexOf('?'));

test('a blocking row links to a search the page reads as that one transaction', () => {
  const [item] = dialogText.closeBlockingRowItems([blockingRow()], iso => iso);
  const deepLink = links.parseTransactionsDeepLink(queryOf(item.href));
  assert.equal(deepLink.hasSearch, true);
  assert.equal(deepLink.forcesFullLedger, true);
  assert.equal(searchedIdFor(deepLink.search), 'txn_rent');
  assert.equal(links.opensResolutionCenterLink(queryOf(item.href)), false);
});

test('a row matched to a bank row links to the bank row, which is the one the list draws', () => {
  const [item] = dialogText.closeBlockingRowItems(
    [blockingRow({ status: 'matched', transaction_id: 'txn_manual', listed_transaction_id: 'txn_bank' })], iso => iso);
  assert.equal(searchedIdFor(links.parseTransactionsDeepLink(queryOf(item.href)).search), 'txn_bank');
});

test('an orphaned row links to the Resolution Center, which the page opens', () => {
  const [item] = dialogText.closeBlockingRowItems([blockingRow({ status: 'orphaned' })], iso => iso);
  assert.equal(links.opensResolutionCenterLink(queryOf(item.href)), true);
  assert.equal(links.parseTransactionsDeepLink(queryOf(item.href)).forcesFullLedger, false);
});

test('an ordinary address does not open the Resolution Center', () => {
  assert.equal(links.opensResolutionCenterLink(''), false);
  assert.equal(links.opensResolutionCenterLink('?search=rent'), false);
  assert.equal(links.opensResolutionCenterLink('?resolution=closed'), false);
});

test('the waiting other half of a transfer says which account it sits in', () => {
  const otherHalf = blockingRow({ status: 'missing', account_id: 'acc_checking', account_name: 'RH Checking' });
  const [item] = dialogText.closeBlockingRowItems([otherHalf], iso => iso, ['acc_card']);
  assert.match(item.meta, /Other side of a transfer, in RH Checking/);
});

test('a row of the account being closed is named by its account alone', () => {
  const ownRow = blockingRow({ account_id: 'acc_card', account_name: 'Apple CC' });
  const [item] = dialogText.closeBlockingRowItems([ownRow], iso => iso, ['acc_card']);
  assert.doesNotMatch(item.meta, /Other side of a transfer/);
  assert.match(item.meta, /Apple CC/);
});
