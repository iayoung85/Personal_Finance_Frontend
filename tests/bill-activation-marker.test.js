const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const box = { module: { exports: {} } };
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'bills/bill-status.js'), 'utf8')}\n`
    + 'module.exports = { billActivationMarker, billModalToggleState };',
  box,
  { filename: 'bill-status.js' },
);
const { billActivationMarker, billModalToggleState } = box.module.exports;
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
