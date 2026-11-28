const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Loads a source file into a sandbox and returns the named functions.
function load(relPath, exportsList) {
  const source = fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
  const sandbox = { module: { exports: {} }, console };
  vm.runInNewContext(`${source}\nmodule.exports = { ${exportsList} };`, sandbox);
  return sandbox.module.exports;
}

// Objects built inside a vm sandbox come from another realm; copy them first.
const plain = value => JSON.parse(JSON.stringify(value));

const { unreviewedRowsOutsideView, markVisibleReviewedMessage } = load(
  'transactions/transaction-types.js',
  'unreviewedRowsOutsideView, markVisibleReviewedMessage',
);

const row = (id, reviewed, extra = {}) => ({ transaction_id: id, reviewed, ...extra });
const outsideOf = (all, visible) => plain(unreviewedRowsOutsideView(all, visible));

// ── Rows the view does not show ────────────────────────────────

test('unreviewed rows outside the view are counted', () => {
  const visible = [row('a', true), row('b', true)];
  const all = [...visible, row('old-1', false), row('old-2', false), row('old-3', true)];
  assert.deepEqual(outsideOf(all, visible), { count: 2, hiddenCount: 0 });
});

test('an unreviewed row the view shows is not counted as outside', () => {
  const visible = [row('a', false)];
  assert.deepEqual(outsideOf([...visible, row('b', true)], visible), { count: 0, hiddenCount: 0 });
});

test('a row the user hid counts, and is counted apart as hidden', () => {
  const visible = [row('a', true)];
  const all = [
    ...visible,
    row('hidden', false, { is_hidden: true }),
    row('pending', false, { pending: true }),
    row('old', false),
  ];
  assert.deepEqual(outsideOf(all, visible), { count: 3, hiddenCount: 1 });
});

test('a hidden row the view is showing is not counted', () => {
  const visible = [row('hidden-shown', false, { is_hidden: true })];
  assert.deepEqual(outsideOf(visible, visible), { count: 0, hiddenCount: 0 });
});

test('a hidden row already reviewed is not counted', () => {
  assert.deepEqual(
    outsideOf([row('hidden', true, { is_hidden: true })], []),
    { count: 0, hiddenCount: 0 },
  );
});

test('the hidden half of a waiting match is not counted', () => {
  const all = [row('bank', true), row('stand-in', false, { hidden_by_match: true })];
  assert.deepEqual(outsideOf(all, []), { count: 0, hiddenCount: 0 });
});

test('a row with no reviewed flag is not counted', () => {
  assert.deepEqual(outsideOf([row('a', undefined), row('b', null)], []), { count: 0, hiddenCount: 0 });
});

test('empty and missing lists count nothing', () => {
  assert.deepEqual(outsideOf([], []), { count: 0, hiddenCount: 0 });
  assert.deepEqual(outsideOf(undefined, undefined), { count: 0, hiddenCount: 0 });
});

// ── The message ────────────────────────────────────────────────

const none = { count: 0, hiddenCount: 0 };

test('with nothing left outside, the message only reports the count', () => {
  assert.equal(markVisibleReviewedMessage(96, none), 'Marked 96 transactions reviewed.');
  assert.equal(markVisibleReviewedMessage(1, none), 'Marked 1 transaction reviewed.');
});

test('rows left outside the view are named, with where to find them', () => {
  assert.equal(
    markVisibleReviewedMessage(96, { count: 97, hiddenCount: 0 }),
    'Marked 96 transactions reviewed. 97 more unreviewed transactions are outside this view; '
      + 'turn on Unreviewed only to see them.',
  );
});

test('hidden rows among them are called out', () => {
  assert.equal(
    markVisibleReviewedMessage(96, { count: 97, hiddenCount: 3 }),
    'Marked 96 transactions reviewed. 97 more unreviewed transactions are outside this view, '
      + '3 of them hidden; turn on Unreviewed only to see them.',
  );
});

test('when every row left is hidden, the message says all of them', () => {
  assert.equal(
    markVisibleReviewedMessage(10, { count: 4, hiddenCount: 4 }),
    'Marked 10 transactions reviewed. 4 more unreviewed transactions are outside this view, '
      + 'all of them hidden; turn on Unreviewed only to see them.',
  );
});

test('one row left outside reads in the singular, hidden or not', () => {
  assert.equal(
    markVisibleReviewedMessage(3, { count: 1, hiddenCount: 0 }),
    'Marked 3 transactions reviewed. 1 more unreviewed transaction is outside this view; '
      + 'turn on Unreviewed only to see it.',
  );
  assert.equal(
    markVisibleReviewedMessage(3, { count: 1, hiddenCount: 1 }),
    'Marked 3 transactions reviewed. 1 more unreviewed transaction is outside this view, '
      + 'and it is hidden; turn on Unreviewed only to see it.',
  );
});

test('nothing visible to mark still says what is left outside', () => {
  assert.equal(
    markVisibleReviewedMessage(0, none),
    'Nothing to mark: every visible row is already reviewed.',
  );
  assert.equal(
    markVisibleReviewedMessage(0, { count: 5, hiddenCount: 2 }),
    'Nothing to mark: every visible row is already reviewed. '
      + '5 more unreviewed transactions are outside this view, 2 of them hidden; '
      + 'turn on Unreviewed only to see them.',
  );
});

test('a missing count is read as nothing left', () => {
  assert.equal(markVisibleReviewedMessage(2, undefined), 'Marked 2 transactions reviewed.');
});
