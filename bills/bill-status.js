// ============================================================
// bills/bill-status.js — Why a bill cannot be switched on
// Reads the API's `activation_problem` on a bill and says what the
// row shows. No DOM access, so node tests can load this file.
// ============================================================

/**
 * What a bill row shows when the API says the bill cannot be on.
 *
 * The API sets `activation_problem` while the bill's account (or the
 * account it transfers into) is archived. A paused bill then shows
 * "Paused: account archived" and Resume is disabled with the API's
 * sentence as the reason. A bill still on keeps its Pause button.
 *
 * @param {{is_active: boolean, activation_problem?: {code: string, message: string}|null}} bill
 * @returns {{label: string, reason: string, toggleDisabled: boolean}|null} null when nothing blocks it.
 */
function billActivationMarker(bill) {
  const problem = bill ? bill.activation_problem : null;
  if (!problem) return null;
  const reason = problem.message || 'This bill cannot be resumed right now.';
  if (bill.is_active) {
    return { label: 'Account archived', reason, toggleDisabled: false };
  }
  return { label: 'Paused: account archived', reason, toggleDisabled: true };
}

/**
 * What the Pause or Resume button in a bill's edit modal shows. Follows the
 * table row's rule through billActivationMarker: Resume is disabled, with
 * the API's sentence as the reason, while the bill's account is archived.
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
