const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sourcePath = path.join(__dirname, '..', 'date-helpers.js');
const sandbox = { module: { exports: {} }, document: { addEventListener() {} } };
vm.runInNewContext(
  `${fs.readFileSync(sourcePath, 'utf8')}\nmodule.exports = { parseMonthInput };`,
  sandbox,
  { filename: sourcePath }
);
const { parseMonthInput } = sandbox.module.exports;

test('a month is read as typed, ignoring spaces around it', () => {
  assert.equal(parseMonthInput('2026-03'), '2026-03');
  assert.equal(parseMonthInput(' 2026-12 '), '2026-12');
});

test('anything that is not YYYY-MM is refused', () => {
  const refused = [
    '', null, undefined, '2026', '2026-3', '2026-00', '2026-13', '2026/03',
    '03/2026', 'March 2026', '2026-03-15', '2026-03x', '0000-01',
  ];
  refused.forEach((typed) => assert.equal(parseMonthInput(typed), '', String(typed)));
});
