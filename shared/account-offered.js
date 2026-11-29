// ============================================================
// shared/account-offered.js — Which accounts a picker offers
// The one answer to "is this account offered": every account
// dropdown and every account suggestion list on every page asks
// here, so the lists cannot disagree. The rule that keeps the
// account a form already holds, and how it is marked, is here too.
// No DOM access, so node tests can load this file.
// ============================================================

/**
 * Whether an account is archived, by its own flag or by its archived
 * status. An archived bank archives its accounts too; a caller that holds
 * the bank asks that separately.
 *
 * @param {{is_archived?: boolean, status?: string}|null} account
 * @returns {boolean}
 */
function isAccountArchived(account) {
  if (!account) return false;
  return Boolean(account.is_archived || account.status === 'archived');
}

/**
 * Whether an account is offered where the user picks one: for a new
 * transaction, a transfer's other side, a bill, a rule, an import.
 *
 * An archived account is not the user's, a hidden one was put out of
 * sight on purpose, and a closed one is finished and takes no new rows.
 * None of the three is offered. An account already on a row or a bill
 * keeps showing there (see isAccountListedInPicker); this only decides
 * what can be newly picked.
 *
 * @param {{is_archived?: boolean, is_hidden?: boolean, is_closed?: boolean, status?: string}|null} account
 * @returns {boolean}
 */
function isAccountOffered(account) {
  if (!account) return false;
  if (isAccountArchived(account)) return false;
  if (account.is_hidden) return false;
  if (account.is_closed) return false;
  return true;
}

/**
 * Whether a picker lists an account: every offered account, and the one
 * the form or row already holds whatever its state. Without the second,
 * a bill or a mapping on a closed or hidden account would open with a
 * blank choice and could not be saved without moving it.
 *
 * @param {{account_id: string}|null} account
 * @param {string|null|undefined} keptAccountId The account already picked, if any.
 * @returns {boolean}
 */
function isAccountListedInPicker(account, keptAccountId) {
  if (!account) return false;
  if (isAccountOffered(account)) return true;
  return Boolean(keptAccountId) && account.account_id === keptAccountId;
}

/**
 * The name a picker shows for an account, marked with why it is not
 * offered when it is listed only because it is already picked.
 *
 * @param {string} displayName
 * @param {{is_archived?: boolean, is_hidden?: boolean, is_closed?: boolean, status?: string}} account
 * @returns {string} e.g. 'Chase - Old Card (closed)'.
 */
function accountPickerLabel(displayName, account) {
  if (!account || isAccountOffered(account)) return displayName;
  if (account.is_closed) return `${displayName} (closed)`;
  if (isAccountArchived(account)) return `${displayName} (archived)`;
  return `${displayName} (hidden)`;
}
