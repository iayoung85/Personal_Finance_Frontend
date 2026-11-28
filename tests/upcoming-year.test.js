const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dateHelpersPath = path.join(__dirname, '..', 'date-helpers.js');
const dateHelpersSource = fs.readFileSync(dateHelpersPath, 'utf8');
const sandbox = {
  module: { exports: {} },
  console,
  document: { addEventListener() {} },
};

vm.runInNewContext(
  `${dateHelpersSource}\nmodule.exports = { yearForUpcomingDate };`,
  sandbox,
  { filename: dateHelpersPath },
);

const { yearForUpcomingDate } = sandbox.module.exports;

const LATE_NOVEMBER = new Date(2026, 10, 28);

test('a January date typed in late November means the coming January', () => {
  assert.equal(yearForUpcomingDate(1, 15, LATE_NOVEMBER), 2027);
});

test('a date still ahead this year keeps this year', () => {
  assert.equal(yearForUpcomingDate(12, 18, LATE_NOVEMBER), 2026);
});

test('today keeps this year', () => {
  assert.equal(yearForUpcomingDate(11, 28, LATE_NOVEMBER), 2026);
});

test('a date earlier this month keeps this year', () => {
  assert.equal(yearForUpcomingDate(11, 5, LATE_NOVEMBER), 2026);
});

test('the window is ninety days ahead, to the day', () => {
  // Ninety days after 2026-11-28 is 2027-02-26.
  assert.equal(yearForUpcomingDate(2, 26, LATE_NOVEMBER), 2027);
  assert.equal(yearForUpcomingDate(2, 27, LATE_NOVEMBER), 2026);
});

test('a date months back and far from coming round again keeps this year', () => {
  assert.equal(yearForUpcomingDate(6, 15, LATE_NOVEMBER), 2026);
});

test('in mid-year, an early month stays in this year', () => {
  assert.equal(yearForUpcomingDate(1, 15, new Date(2026, 5, 10)), 2026);
});

test('on the last day of the year, tomorrow is next year', () => {
  assert.equal(yearForUpcomingDate(1, 1, new Date(2026, 11, 31)), 2027);
});
