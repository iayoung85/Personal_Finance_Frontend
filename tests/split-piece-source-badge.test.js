const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const stubs = `
  function escapeHtml(str) { return String(str || '').replace(/'/g, '&#39;'); }
  function isTransferCategory(str) { return /^\\[.*\\]$/.test((str || '').trim()); }
`;
const sandbox = { module: { exports: {} }, console };
vm.runInNewContext(
  `${stubs}\n${read('transactions/transaction-types.js')}\n${read('transactions/row-renderers.js')}\n`
    + 'module.exports = { splitPieceSourceBadge, TXN_TYPE };',
  sandbox,
  { filename: 'row-renderers.js' },
);
const { splitPieceSourceBadge, TXN_TYPE } = sandbox.module.exports;

function pieceLabel(rowType, txnExtra = {}, ctxExtra = {}) {
  const txn = { transaction_id: 'p1', account_id: 'a1', is_split: true, ...txnExtra };
  return splitPieceSourceBadge({
    txn,
    txnId: 'p1',
    accountId: 'a1',
    currentFullCategory: '',
    isBill: !!txn.is_bill,
    isTransfer: false,
    isPendingRow: false,
    isFutureBlockRow: false,
    isMissingRow: false,
    rowType: TXN_TYPE[rowType],
    ...ctxExtra,
  }).label;
}

test('pieces of a missing bill row say Missing, not Downloaded', () => {
  assert.equal(
    pieceLabel('BILL_MISSING', { source: 'scheduled', status: 'missing', bill_id: 'b1' }, { isMissingRow: true }),
    'Missing',
  );
});

test('pieces of a missing manual row say Missing', () => {
  assert.equal(pieceLabel('MANUAL_MISSING', { source: 'scheduled', status: 'missing' }, { isMissingRow: true }), 'Missing');
});

test('pieces of a scheduled future row say Scheduled', () => {
  assert.equal(pieceLabel('MANUAL_FUTURE', { source: 'scheduled', status: 'future' }, { isFutureBlockRow: true }), 'Scheduled');
});

test("pieces of a bill's confirmed future row say Confirmed", () => {
  assert.equal(
    pieceLabel('MANUAL_FUTURE', { source: 'scheduled', status: 'future', is_bill: true, bill_id: 'b1' }, { isFutureBlockRow: true }),
    'Confirmed',
  );
});

test('pieces of bank and manual rows keep the labels they had', () => {
  assert.equal(pieceLabel('PLAID_CLEARED', { source: 'plaid', status: 'cleared' }), 'Downloaded');
  assert.equal(pieceLabel('PLAID_CONVERTED', { source: 'plaid', status: 'converted' }), 'Prior Download');
  assert.equal(pieceLabel('MANUAL_CLEARED', { source: 'manual', status: 'cleared' }), 'Manual');
});
