// ============================================================
// bills/bill-status.js — Why a bill cannot be switched on
// Reads the API's `activation_problem` on a bill and says what the
// row shows. No DOM access, so node tests can load this file.
// ============================================================

// The reason codes the API puts on `activation_problem`, and on the refusal
// when a bill in that state is switched on, with the word for each state.
const BILL_ACTIVATION_PROBLEM_WORDS = {
  bill_account_archived: 'archived',
  bill_account_closed: 'closed',
};

/**
 * Whether a reason code from the API is one of the bill account refusals,
 * whose sentence already says what to do and is shown as it comes.
 * @param {string|null} reason
 * @returns {boolean}
 */
function isBillAccountRefusal(reason) {
  return Object.prototype.hasOwnProperty.call(BILL_ACTIVATION_PROBLEM_WORDS, reason || '');
}

/**
 * What a bill row shows when the API says the bill cannot be on.
 *
 * The API sets `activation_problem` while the bill's account (or the
 * account it transfers into) is archived or closed. A paused bill then
 * shows "Paused: account archived" or "Paused: account closed", and Resume
 * is disabled with the API's sentence as the reason. A bill still on keeps
 * its Pause button.
 *
 * @param {{is_active: boolean, activation_problem?: {code: string, message: string}|null}} bill
 * @returns {{label: string, reason: string, toggleDisabled: boolean}|null} null when nothing blocks it.
 */
function billActivationMarker(bill) {
  const problem = bill ? bill.activation_problem : null;
  if (!problem) return null;
  const reason = problem.message || 'This bill cannot be resumed right now.';
  // A code this page does not know still blocks Resume; it is worded plainly.
  const stateWord = BILL_ACTIVATION_PROBLEM_WORDS[problem.code];
  if (bill.is_active) {
    return { label: stateWord ? `Account ${stateWord}` : 'Account unavailable', reason, toggleDisabled: false };
  }
  return { label: stateWord ? `Paused: account ${stateWord}` : 'Paused: account unavailable', reason, toggleDisabled: true };
}

/**
 * What the Pause or Resume button in a bill's edit modal shows. Follows the
 * table row's rule through billActivationMarker: Resume is disabled, with
 * the API's sentence as the reason, while the bill's account is archived or
 * closed.
 *
 * @param {{is_active: boolean, activation_problem?: {code: string, message: string}|null}} bill
 * @returns {{label: string, disabled: boolean, reason: string}} reason is empty when the button is enabled.
 */
function billModalToggleState(bill) {
  const label = bill && bill.is_active ? 'Pause bill' : 'Resume bill';
  const marker = billActivationMarker(bill);
  if (marker && marker.toggleDisabled) {
    return { label, disabled: true, reason: marker.reason };
  }
  return { label, disabled: false, reason: '' };
}
