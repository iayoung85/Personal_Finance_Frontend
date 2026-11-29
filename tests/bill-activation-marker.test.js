const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const box = { module: { exports: {} } };
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'bills/bill-status.js'), 'utf8')}\n`
    + 'module.exports = { billActivationMarker, billModalToggleState, isBillAccountRefusal, billSkippedDateNote, billFrequencyText, billShortDate };',
  box,
  { filename: 'bill-status.js' },
);
const { billActivationMarker, billModalToggleState, isBillAccountRefusal, billSkippedDateNote, billFrequencyText, billShortDate } = box.module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));

const problem = {
  code: 'bill_account_archived',
  message: "This bill's account is archived. Unarchive it, or pick another account for this bill.",
  account_name: 'Partner Checking',
  direction: 'paying',
};

test('a bill with no activation problem shows nothing', () => {
  assert.equal(billActivationMarker({ is_active: false, activation_problem: null }), null);
  assert.equal(billActivationMarker({ is_active: true }), null);
});

test('a paused bill on an archived account is marked and Resume is disabled with the API sentence', () => {
  assert.deepEqual(plain(billActivationMarker({ is_active: false, activation_problem: problem })), {
    label: 'Paused: account archived',
    reason: problem.message,
    toggleDisabled: true,
  });
});

test('a bill still on keeps its Pause button but carries the reason', () => {
  assert.deepEqual(plain(billActivationMarker({ is_active: true, activation_problem: problem })), {
    label: 'Account archived',
    reason: problem.message,
    toggleDisabled: false,
  });
});

test('the modal offers Pause on a bill that is on, and Resume on one that is paused', () => {
  assert.deepEqual(plain(billModalToggleState({ is_active: true, activation_problem: null })),
    { label: 'Pause bill', disabled: false, reason: '' });
  assert.deepEqual(plain(billModalToggleState({ is_active: false })),
    { label: 'Resume bill', disabled: false, reason: '' });
});

test('the modal shows Resume disabled with the API sentence while the account is archived', () => {
  assert.deepEqual(plain(billModalToggleState({ is_active: false, activation_problem: problem })),
    { label: 'Resume bill', disabled: true, reason: problem.message });
});

test('a bill still on keeps an enabled Pause in the modal even with an activation problem', () => {
  assert.deepEqual(plain(billModalToggleState({ is_active: true, activation_problem: problem })),
    { label: 'Pause bill', disabled: false, reason: '' });
});

// ── A bill whose account is closed ──────────────────────────

const closedProblem = {
  code: 'bill_account_closed',
  message: "This bill's account is closed. Reopen it, or pick another account for this bill.",
  account_name: 'AAA Groceries',
  direction: 'paying',
};

test('a paused bill on a closed account is marked and Resume is disabled with the API sentence', () => {
  assert.deepEqual(plain(billActivationMarker({ is_active: false, activation_problem: closedProblem })), {
    label: 'Paused: account closed',
    reason: closedProblem.message,
    toggleDisabled: true,
  });
  assert.deepEqual(plain(billModalToggleState({ is_active: false, activation_problem: closedProblem })),
    { label: 'Resume bill', disabled: true, reason: closedProblem.message });
});

test('a bill still on while its account is closed keeps Pause and carries the reason', () => {
  assert.deepEqual(plain(billActivationMarker({ is_active: true, activation_problem: closedProblem })), {
    label: 'Account closed',
    reason: closedProblem.message,
    toggleDisabled: false,
  });
});

test('a problem code this page does not know still blocks Resume, worded plainly', () => {
  const unknown = { code: 'bill_account_frozen', message: 'This bill cannot run right now.' };
  assert.deepEqual(plain(billActivationMarker({ is_active: false, activation_problem: unknown })), {
    label: 'Paused: account unavailable',
    reason: 'This bill cannot run right now.',
    toggleDisabled: true,
  });
});

test('the archived and closed refusals are the ones shown as whole sentences', () => {
  assert.equal(isBillAccountRefusal('bill_account_archived'), true);
  assert.equal(isBillAccountRefusal('bill_account_closed'), true);
  assert.equal(isBillAccountRefusal('something_else'), false);
  assert.equal(isBillAccountRefusal(null), false);
  assert.equal(isBillAccountRefusal('toString'), false);
});


test('a skipped date still ahead this month is noted; a past or absent one is not', () => {
  const bill = { skipped_date_this_month: '2027-01-29' };
  assert.equal(billSkippedDateNote(bill, '2027-01-04'), 'Skips Jan 29');
  assert.equal(billSkippedDateNote(bill, '2027-01-29'), 'Skips Jan 29');
  assert.equal(billSkippedDateNote(bill, '2027-01-30'), '');
  assert.equal(billSkippedDateNote({ skipped_date_this_month: null }, '2027-01-04'), '');
  assert.equal(billSkippedDateNote({}, '2027-01-04'), '');
});

test('the frequency column names a two-week bill, and the third it skips', () => {
  const biweekly = { frequency: 'weekly', interval: 2 };
  assert.equal(billFrequencyText({ ...biweekly, skip_third_in_month: true }, 'Weekly'), 'Biweekly (skips 3rd)');
  assert.equal(billFrequencyText({ ...biweekly, skip_third_in_month: false }, 'Weekly'), 'Biweekly');
  assert.equal(billFrequencyText(biweekly, 'Weekly'), 'Biweekly');
  assert.equal(billFrequencyText({ frequency: 'weekly', interval: 1 }, 'Weekly'), 'Weekly');
  assert.equal(billFrequencyText({ frequency: 'weekly', interval: 6 }, 'Weekly'), 'Weekly (every 6)');
  assert.equal(billFrequencyText({ frequency: 'monthly', interval: 2 }, 'Monthly'), 'Monthly (every 2)');
});

test('an important bill\'s date carries its year unless it is this year', () => {
  assert.equal(billShortDate('2026-12-07', '2026-11-29'), 'Mon Dec 7');
  assert.equal(billShortDate('2027-01-11', '2026-11-29'), 'Mon Jan 11, 2027');
  assert.equal(billShortDate('2036-11-29', '2026-11-29'), 'Sat Nov 29, 2036');
});
