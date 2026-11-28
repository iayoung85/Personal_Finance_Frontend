const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const typesPath = path.join(__dirname, '..', 'transactions', 'transaction-types.js');
const sandbox = { module: { exports: {} }, console };

vm.runInNewContext(
  `${fs.readFileSync(typesPath, 'utf8')}\nmodule.exports = { TXN_TYPE, canDeleteRow };`,
  sandbox,
  { filename: typesPath },
);

const { TXN_TYPE, canDeleteRow } = sandbox.module.exports;

test('rows the user made can be deleted', () => {
  assert.equal(canDeleteRow(TXN_TYPE.MANUAL_CLEARED), true);
  assert.equal(canDeleteRow(TXN_TYPE.MANUAL_FUTURE), true);
  assert.equal(canDeleteRow(TXN_TYPE.PLAID_CONVERTED), true);
});

test('no other row type offers Delete', () => {
  const deletable = new Set([
    TXN_TYPE.MANUAL_CLEARED, TXN_TYPE.MANUAL_FUTURE, TXN_TYPE.PLAID_CONVERTED,
  ]);
  for (const txnType of Object.values(TXN_TYPE)) {
    if (deletable.has(txnType)) continue;
    assert.equal(canDeleteRow(txnType), false, txnType);
  }
});
