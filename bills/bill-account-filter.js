// ============================================================
// bills/bill-account-filter.js — The Bills page's account filter
// Which accounts the dropdown offers, and which bills a picked account
// lists. A transfer bill uses two accounts, so both count. No DOM access,
// so node tests can load this file.
// ============================================================

/**
 * The accounts the filter dropdown offers: those some bill uses, as its
 * account or as a transfer's destination, each once.
 *
 * @param {Array<{account_id: string}>} accounts In the order the dropdown shows them.
 * @param {Array<{account_id?: string|null, transfer_account_id?: string|null}>} bills
 * @returns {Array<{account_id: string}>} The accounts in use, in the order given.
 */
function accountsUsedByBills(accounts, bills) {
  const usedIds = new Set();
  bills.forEach(bill => {
    if (bill.account_id) usedIds.add(bill.account_id);
    if (bill.transfer_account_id) usedIds.add(bill.transfer_account_id);
  });
  return accounts.filter(account => usedIds.has(account.account_id));
}

/**
 * Whether a bill is listed when an account is picked in the filter.
 *
 * @param {{account_id?: string|null, transfer_account_id?: string|null}} bill
 * @param {string} pickedAccountId Empty when no account is picked.
 * @returns {boolean} True for any bill when nothing is picked.
 */
function billMatchesAccountFilter(bill, pickedAccountId) {
  if (!pickedAccountId) return true;
  return bill.account_id === pickedAccountId || bill.transfer_account_id === pickedAccountId;
}
