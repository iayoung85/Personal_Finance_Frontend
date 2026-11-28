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
