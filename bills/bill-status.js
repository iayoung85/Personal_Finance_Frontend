// ============================================================
// bills/bill-status.js — What a bill's row says about its state
// Why a bill cannot be switched on (the API's `activation_problem`),
// the date it skips this month (`skipped_date_this_month`), and how
// the page words its frequency and its next date.
// No DOM access, so node tests can load this file.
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

const BILL_STATUS_DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const BILL_STATUS_MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The note a bill row shows while a date its schedule skips is still ahead
 * this month. A page left open past the date still holds it, so a past one
 * is dropped here.
 *
 * @param {{skipped_date_this_month?: string|null}} bill
 * @param {string} todayStr - YYYY-MM-DD
 * @returns {string} e.g. 'Skips Jan 29'; empty when there is nothing to say.
 */
function billSkippedDateNote(bill, todayStr) {
  const skippedDate = bill ? bill.skipped_date_this_month : null;
  if (!skippedDate || skippedDate < todayStr) return '';
  const [, month, day] = skippedDate.split('-').map(Number);
  return `Skips ${BILL_STATUS_MONTH_NAMES[month - 1]} ${day}`;
}

/**
 * The frequency column's text.
 * @param {{frequency: string, interval: number, skip_third_in_month?: boolean}} bill
 * @param {string} frequencyLabel - the page's word for the bill's frequency
 * @returns {string} e.g. 'Monthly', 'Biweekly (skips 3rd)', 'Weekly (every 6)'
 */
function billFrequencyText(bill, frequencyLabel) {
  if (bill.frequency === 'weekly' && bill.interval === 2) {
    return bill.skip_third_in_month ? 'Biweekly (skips 3rd)' : 'Biweekly';
  }
  return bill.interval > 1 ? `${frequencyLabel} (every ${bill.interval})` : frequencyLabel;
}

/**
 * A date with its weekday, and its year when that is not this year.
 * @param {string} isoDate - YYYY-MM-DD
 * @param {string} todayStr - YYYY-MM-DD
 * @returns {string} e.g. 'Mon Dec 7', 'Sat Nov 29, 2036'
 */
function billShortDate(isoDate, todayStr) {
  const [year, month, day] = isoDate.split('-').map(Number);
  const weekday = BILL_STATUS_DAY_NAMES[new Date(year, month - 1, day).getDay()];
  const yearText = isoDate.slice(0, 4) === todayStr.slice(0, 4) ? '' : `, ${year}`;
  return `${weekday} ${BILL_STATUS_MONTH_NAMES[month - 1]} ${day}${yearText}`;
}
