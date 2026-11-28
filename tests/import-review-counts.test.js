const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const reviewPath = path.join(__dirname, '..', 'transactions', 'import', 'review.js');
const reviewSource = fs.readFileSync(reviewPath, 'utf8');

/**
 * The review step's counts for one analysis and one set of mapping choices.
 * The wizard keeps these three as page globals.
 */
function reviewStats(importAnalysis, importAccountMappings = {}, importCategoryMappings = {}) {
  const sandbox = { module: { exports: {} }, console, importAnalysis, importAccountMappings, importCategoryMappings };
  vm.runInNewContext(
    `${reviewSource}\nmodule.exports = _computeAccountReviewStats();`,
    sandbox,
    { filename: reviewPath },
  );
  return sandbox.module.exports;
}

// As the API reports it: `total_rows` is the rows it kept, and the rows it
// discarded (unreadable, or dated past the scheduling limit) are counted
// beside it, not inside it.
const analysis = (overrides = {}) => ({
  total_rows: 10,
  discarded_rows: 3,
  accounts: [
    { csv_name: 'Checking', transaction_count: 6 },
    { csv_name: 'Savings', transaction_count: 4 },
  ],
  categories: [],
  ...overrides,
});

const mapAll = { Checking: { action: 'map' }, Savings: { action: 'create_new' } };

test('discarded rows are not taken off the kept-row count a second time', () => {
  assert.equal(reviewStats(analysis(), mapAll).importableTransactions, 10);
});

test('rows of an ignored account are left out of the rows to import', () => {
  const stats = reviewStats(analysis(), { Checking: { action: 'map' }, Savings: { action: 'ignore' } });
  assert.equal(stats.importableTransactions, 6);
  assert.equal(stats.ignoredTransactions, 4);
});

test('rows of an ignored category are left out too, never below zero', () => {
  const withCategories = analysis({ categories: [{ csv_name: 'Fees', transaction_count: 2 }] });
  assert.equal(reviewStats(withCategories, mapAll, { Fees: { action: 'ignore' } }).importableTransactions, 8);

  const allIgnored = analysis({ categories: [{ csv_name: 'Fees', transaction_count: 50 }] });
  assert.equal(reviewStats(allIgnored, mapAll, { Fees: { action: 'ignore' } }).importableTransactions, 0);
});
