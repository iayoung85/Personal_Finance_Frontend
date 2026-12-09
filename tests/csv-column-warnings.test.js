const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'investments/utils.js'), 'utf8');
const sandbox = { module: { exports: {} }, console };
vm.runInNewContext(`${source}\nmodule.exports = { csvColumnWarnings };`, sandbox, { filename: 'investments/utils.js' });
const { csvColumnWarnings } = sandbox.module.exports;
const plain = value => JSON.parse(JSON.stringify(value));

const sentence = 'This file has no "Cost basis total" column, so cost basis and gain will be blank. Account values are still imported.';

test('the warnings are the API\'s own sentences', () => {
  assert.deepEqual(plain(csvColumnWarnings({ column_warnings: [sentence] })), [sentence]);
});

test('a file with every column warns of nothing', () => {
  assert.deepEqual(plain(csvColumnWarnings({ column_warnings: [] })), []);
});

test('a response from an API that sends no warnings warns of nothing', () => {
  assert.deepEqual(plain(csvColumnWarnings({ can_import: true })), []);
  assert.deepEqual(plain(csvColumnWarnings(null)), []);
});
