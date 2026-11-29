// ============================================================
// shared/close-dialog-link.js — Links that open the close dialog
// Closing and reopening are confirmed in one dialog, on the
// Accounts page. Other pages send the user there with a link built
// here, and the Accounts page reads it back with the parser here,
// so the two cannot drift. The sentence every page shows on a
// control a closed account refuses is here too, for the same
// reason. No DOM access, so node tests can load this file.
// ============================================================

// Shown on each control the API refuses while an account is closed: an
// amount, a date, adding or deleting a row, and what rebuilds its rows.
const CLOSED_ACCOUNT_EDIT_REASON = 'This account is closed. Reopen it to change amounts, dates or rows.';

const CLOSE_DIALOG_LINK_ACCOUNT = 'account';
const CLOSE_DIALOG_LINK_BANK = 'bank';

/**
 * The address that opens the Accounts page on an account or a bank with
 * the close dialog showing. For a closed account the dialog describes
 * reopening it.
 *
 * @param {string} scope CLOSE_DIALOG_LINK_ACCOUNT or CLOSE_DIALOG_LINK_BANK.
 * @param {string} subjectId The account or bank id.
 * @returns {string}
 */
function closeDialogHref(scope, subjectId) {
  const key = scope === CLOSE_DIALOG_LINK_BANK ? CLOSE_DIALOG_LINK_BANK : CLOSE_DIALOG_LINK_ACCOUNT;
  return `accounts.html?dialog=close&${key}=${encodeURIComponent(subjectId)}`;
}

/**
 * Read a close-dialog link from the Accounts page's address.
 *
 * @param {string} queryString The address's query string, with or without "?".
 * @returns {{scope: string, subjectId: string}|null} null when the address is not such a link.
 */
function parseCloseDialogLink(queryString) {
  const params = new URLSearchParams(queryString || '');
  if (params.get('dialog') !== 'close') return null;
  const bankId = (params.get(CLOSE_DIALOG_LINK_BANK) || '').trim();
  if (bankId) return { scope: CLOSE_DIALOG_LINK_BANK, subjectId: bankId };
  const accountId = (params.get(CLOSE_DIALOG_LINK_ACCOUNT) || '').trim();
  if (accountId) return { scope: CLOSE_DIALOG_LINK_ACCOUNT, subjectId: accountId };
  return null;
}
