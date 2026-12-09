const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = relPath => fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const cents = amount => Math.round(amount * 100) / 100;

function load(relPaths, exportNames, globals = {}) {
  const sandbox = { module: { exports: {} }, console, ...globals };
  const source = relPaths.map(read).join('\n');
  vm.runInNewContext(`${source}\nmodule.exports = { ${exportNames} };`, sandbox, { filename: relPaths[0] });
  return sandbox.module.exports;
}

const { summarizeLotGains, partialBasisNote } = load(
  ['investments/utils.js'],
  'summarizeLotGains, partialBasisNote',
);

// The SGOV row as it stood on 2026-12-09: one lot imported with no cost basis.
const sgovLots = [
  { value: 3604.17, cost_basis: null },
  { value: 2301.47, cost_basis: 2305.79 },
  { value: 65.21, cost_basis: 65.16 },
  { value: 595.42, cost_basis: 595.06 },
  { value: 11134.53, cost_basis: 11127.99 },
  { value: 449.27, cost_basis: 449.96 },
  { value: 3849.98, cost_basis: 3852.00 },
];

test('a combined row gains what its lots gain, not its value less the known cost basis', () => {
  const summary = summarizeLotGains(sgovLots);
  assert.equal(cents(summary.gainLoss), -0.08);
  assert.equal(cents(summary.costBasis), 18395.96);
});

test('a row with a lot that has no cost basis is partial', () => {
  const summary = summarizeLotGains(sgovLots);
  assert.equal(summary.isPartial, true);
  assert.equal(summary.lotsWithoutBasis, 1);
  assert.equal(
    partialBasisNote(summary),
    '1 lot has no cost basis. Cost basis and gain cover the 6 lots that have one.',
  );
});

test('a row whose lots all have a cost basis is whole', () => {
  const summary = summarizeLotGains([
    { value: 120, cost_basis: 100 },
    { value: 80, cost_basis: 90 },
  ]);
  assert.deepEqual(plain(summary), {
    costBasis: 190, gainLoss: 10, lotCount: 2, lotsWithoutBasis: 0, isPartial: false,
  });
  assert.equal(partialBasisNote(summary), '');
});

test('a row with no cost basis on any lot shows no gain and is not called partial', () => {
  const summary = summarizeLotGains([
    { value: 431.67, cost_basis: null },
    { value: 1.61, cost_basis: undefined },
  ]);
  assert.equal(summary.costBasis, null);
  assert.equal(summary.gainLoss, null);
  assert.equal(summary.isPartial, false);
});

test('an empty lot with no cost basis hides nothing', () => {
  const summary = summarizeLotGains([
    { value: 500, cost_basis: 400 },
    { value: 0, cost_basis: null },
  ]);
  assert.equal(summary.gainLoss, 100);
  assert.equal(summary.isPartial, false);
});

test('a cost basis of zero is a cost basis', () => {
  const summary = summarizeLotGains([{ value: 50, cost_basis: 0 }]);
  assert.equal(summary.costBasis, 0);
  assert.equal(summary.gainLoss, 50);
});

test('the note counts the lots on both sides', () => {
  const summary = summarizeLotGains([
    { value: 10, cost_basis: 8 },
    { value: 10, cost_basis: null },
    { value: 10, cost_basis: null },
  ]);
  assert.equal(
    partialBasisNote(summary),
    '2 lots have no cost basis. Cost basis and gain cover the 1 lot that has one.',
  );
});

// ── The combined rows the table and the export are built from ──

function groupedRows() {
  const globals = {
    holdingsData: [
      {
        institution_name: 'Fidelity',
        accounts: [{ account_id: 'acc_hsa', type: 'investment', name: 'Health Savings Account' }],
        holdings: [
          { account_id: 'acc_hsa', security_id: 'sec_sgov', quantity: 10, institution_value: 1000, cost_basis: null },
        ],
      },
      {
        institution_name: 'Robinhood',
        accounts: [{ account_id: 'acc_ira', type: 'investment', name: 'Roth IRA' }],
        holdings: [
          { account_id: 'acc_ira', security_id: 'sec_sgov', quantity: 5, institution_value: 500, cost_basis: 510 },
          { account_id: 'acc_ira', security_id: 'sec_aapl', quantity: 2, institution_value: 400, cost_basis: 250 },
        ],
      },
    ],
    securitiesData: [
      { security_id: 'sec_sgov', ticker_symbol: 'SGOV', name: 'Treasury Bond ETF', type: 'etf', close_price: 100 },
      { security_id: 'sec_aapl', ticker_symbol: 'AAPL', name: 'Apple Inc', type: 'equity', close_price: 200 },
    ],
    investmentAccounts: [
      { account_id: 'acc_hsa', plaid_account_id: null },
      { account_id: 'acc_ira', plaid_account_id: null },
    ],
    selectedAccountIds: new Set(['acc_hsa', 'acc_ira']),
    document: {},
    window: {},
  };
  const { _buildGroupedByTicker } = load(
    ['investments/utils.js', 'investments/holdings-table.js'],
    '_buildGroupedByTicker',
    globals,
  );
  const rows = {};
  _buildGroupedByTicker(['acc_hsa', 'acc_ira']).forEach(group => { rows[group.ticker] = group; });
  return rows;
}

test('the combined row carries the sum of its lot gains and says it is partial', () => {
  const sgov = groupedRows().SGOV;
  assert.equal(sgov.total_value, 1500);
  assert.equal(sgov.total_cost_basis, 510);
  assert.equal(sgov.total_gain_loss, -10);
  assert.equal(sgov.basis_summary.isPartial, true);
});

test('a combined row with every cost basis present is whole', () => {
  const aapl = groupedRows().AAPL;
  assert.equal(aapl.total_gain_loss, 150);
  assert.equal(aapl.basis_summary.isPartial, false);
});
