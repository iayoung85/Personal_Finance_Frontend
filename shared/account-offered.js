// ============================================================
// shared/account-offered.js — Which accounts a picker offers
// The one answer to "is this account offered": every account
// dropdown and every account suggestion list on every page asks
// here, so the lists cannot disagree. No DOM access, so node
// tests can load this file.
// ============================================================

/**
 * Whether an account is offered where the user picks one: for a new
 * transaction, a transfer's other side, a bill, a rule, an import.
 *
 * An archived account is not the user's, a hidden one was put out of
 * sight on purpose, and a closed one is finished and takes no new rows.
 * None of the three is offered. An account already on a row or a bill
 * keeps showing there; this only decides what can be picked.
 *
 * @param {{is_archived?: boolean, is_hidden?: boolean, is_closed?: boolean, status?: string}|null} account
 * @returns {boolean}
 */
function isAccountOffered(account) {
  if (!account) return false;
  if (account.is_archived || account.status === 'archived') return false;
  if (account.is_hidden) return false;
  if (account.is_closed) return false;
  return true;
}
