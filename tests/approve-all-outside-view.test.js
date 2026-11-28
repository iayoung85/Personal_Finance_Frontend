const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Loads source files into one sandbox (in order) and returns the exports.
function load(relPaths, exportsList, sandboxGlobals = {}) {
  const source = relPaths
    .map(relPath => fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8'))
    .join('\n');
  const sandbox = { module: { exports: {} }, console, ...sandboxGlobals };
  vm.runInNewContext(`${source}\nmodule.exports = { ${exportsList} };`, sandbox);
  return sandbox.module.exports;
}

// Objects built inside a vm sandbox come from another realm; copy them first.
const plain = value => JSON.parse(JSON.stringify(value));

const { waitingMatchesOutsideView, waitingMatchesOutsideNote } = load(
  ['transactions/transaction-types.js', 'transactions/context-menu.js'],
  'waitingMatchesOutsideView, waitingMatchesOutsideNote',
  { accounts: [], visibleTransactions: [] },
);

// The manual side of a waiting match: the row Approve All finds the pair through.
const matchedManual = (id, extra = {}) => ({
  transaction_id: id, source: 'manual', status: 'matched', hidden_by_match: true, ...extra,
});
const plainRow = id => ({ transaction_id: id, source: 'plaid', status: 'cleared' });
const outsideOf = (all, visible) => plain(waitingMatchesOutsideView(all, visible));

// ── Matches the view does not show ─────────────────────────────

test('a waiting match whose row the user hid is outside the view, and counted as hidden', () => {
  const shown = matchedManual('m-1');
  const hidden = matchedManual('m-2', { is_hidden: true });
  assert.deepEqual(outsideOf([shown, hidden, plainRow('p-1')], [shown]), { count: 1, hiddenCount: 1 });
});

test('a waiting match left out by another filter is outside the view, not hidden', () => {
  const shown = matchedManual('m-1');
  const otherDate = matchedManual('m-2');
  assert.deepEqual(outsideOf([shown, otherDate], [shown]), { count: 1, hiddenCount: 0 });
});

test('a hidden match the view is showing is not outside it', () => {
  const hiddenButShown = matchedManual('m-1', { is_hidden: true });
  assert.deepEqual(outsideOf([hiddenButShown], [hiddenButShown]), { count: 0, hiddenCount: 0 });
});

test('a bill match counts like any other', () => {
  const billMatch = { transaction_id: 'b-1', source: 'scheduled', status: 'bill_matched', is_hidden: true };
  assert.deepEqual(outsideOf([billMatch], []), { count: 1, hiddenCount: 1 });
});

test('a pair found in view through its bank row is not counted again through its hidden manual row', () => {
  const hiddenManual = matchedManual('manual-1', { is_hidden: true });
  const bankRow = {
    transaction_id: 'plaid-1', source: 'plaid', status: 'cleared',
    splits_awaiting_match: true, match_info: { matched_txn_id: 'manual-1' },
  };
  assert.deepEqual(outsideOf([hiddenManual, bankRow], [bankRow]), { count: 0, hiddenCount: 0 });
});

test('rows that are not waiting matches count nothing', () => {
  assert.deepEqual(outsideOf([plainRow('p-1'), plainRow('p-2')], []), { count: 0, hiddenCount: 0 });
  assert.deepEqual(outsideOf([], []), { count: 0, hiddenCount: 0 });
  assert.deepEqual(outsideOf(undefined, undefined), { count: 0, hiddenCount: 0 });
});

// ── The note ───────────────────────────────────────────────────

test('nothing outside the view gives no note', () => {
  assert.equal(waitingMatchesOutsideNote({ count: 0, hiddenCount: 0 }, true), '');
  assert.equal(waitingMatchesOutsideNote(undefined, true), '');
});

test('when every leftover match is hidden, the note says so and points at Unreviewed only', () => {
  assert.equal(
    waitingMatchesOutsideNote({ count: 50, hiddenCount: 50 }, true),
    '50 more waiting matches are hidden; turn on Unreviewed only to include them.',
  );
  assert.equal(
    waitingMatchesOutsideNote({ count: 1, hiddenCount: 1 }, true),
    '1 more waiting match is hidden; turn on Unreviewed only to include it.',
  );
});

test('when no leftover match is hidden, the note points at Unreviewed only', () => {
  assert.equal(
    waitingMatchesOutsideNote({ count: 4, hiddenCount: 0 }, true),
    '4 more waiting matches are outside this view; turn on Unreviewed only to include them.',
  );
  assert.equal(
    waitingMatchesOutsideNote({ count: 1, hiddenCount: 0 }, true),
    '1 more waiting match is outside this view; turn on Unreviewed only to include it.',
  );
});

test('a mix names how many are hidden', () => {
  assert.equal(
    waitingMatchesOutsideNote({ count: 12, hiddenCount: 5 }, true),
    '12 more waiting matches are outside this view, 5 of them hidden; turn on Unreviewed only to include them.',
  );
});

test('with nothing approved first, the note does not say "more"', () => {
  assert.equal(
    waitingMatchesOutsideNote({ count: 3, hiddenCount: 3 }, false),
    '3 waiting matches are hidden; turn on Unreviewed only to include them.',
  );
});
