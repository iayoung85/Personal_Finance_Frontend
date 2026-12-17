// ============================================================
// transactions/transaction-types.js — Centralized Type Classifier
//
// Maps every valid (source, status) pair to a canonical type string.
// Single source of truth for transaction type identity in the frontend.
// All branching on transaction type should dispatch on the string
// returned by getTransactionType() rather than inspecting raw
// source/status fields directly.
//
// Mirrors: src/modules/transactions/transaction_types.py
// ============================================================

// ── The 15 canonical transaction types ─────────────────────────
const TXN_TYPE = Object.freeze({
  PLAID_CLEARED:                'PLAID_CLEARED',
  PLAID_PENDING:                'PLAID_PENDING',
  PLAID_CONVERTED:              'PLAID_CONVERTED',
  MANUAL_CLEARED:               'MANUAL_CLEARED',
  MANUAL_ORPHANED:              'MANUAL_ORPHANED',
  MANUAL_FUTURE:                'MANUAL_FUTURE',
  MANUAL_MATCH:                 'MANUAL_MATCH',
  MANUAL_MISSING:               'MANUAL_MISSING',
  BILL_FUTURE:                  'BILL_FUTURE',
  BILL_MISSING:                 'BILL_MISSING',
  BILL_MATCHED:                 'BILL_MATCHED',
  SPLIT_CHILD:                  'SPLIT_CHILD',
  SYSTEM_OPENING_BALANCE:       'SYSTEM_OPENING_BALANCE',
  SYSTEM_MANUAL_OPENING_BALANCE:'SYSTEM_MANUAL_OPENING_BALANCE',
  SYSTEM_RECONCILIATION:        'SYSTEM_RECONCILIATION',
  SYSTEM_INVESTMENT_TRENDING:   'SYSTEM_INVESTMENT_TRENDING',
});

// ── (source:status) → type lookup ──────────────────────────────
const _SOURCE_STATUS_MAP = Object.freeze({
  'plaid:cleared':                TXN_TYPE.PLAID_CLEARED,
  'plaid:pending':                TXN_TYPE.PLAID_PENDING,
  'plaid:converted':              TXN_TYPE.PLAID_CONVERTED,
  'manual:cleared':               TXN_TYPE.MANUAL_CLEARED,
  'manual:orphaned':              TXN_TYPE.MANUAL_ORPHANED,
  'manual:future':                TXN_TYPE.MANUAL_FUTURE,
  'manual:matched':               TXN_TYPE.MANUAL_MATCH,
  'manual:missing':               TXN_TYPE.MANUAL_MISSING,
  'scheduled:future':             TXN_TYPE.BILL_FUTURE,
  'scheduled:missing':            TXN_TYPE.BILL_MISSING,
  'scheduled:matched':            TXN_TYPE.BILL_MATCHED,
  'split:cleared':                TXN_TYPE.SPLIT_CHILD,
  'opening_balance:cleared':      TXN_TYPE.SYSTEM_OPENING_BALANCE,
  'manual_opening_balance:cleared': TXN_TYPE.SYSTEM_MANUAL_OPENING_BALANCE,
  'reconciliation:cleared':       TXN_TYPE.SYSTEM_RECONCILIATION,
  'investment_trending:cleared':   TXN_TYPE.SYSTEM_INVESTMENT_TRENDING,
});


/**
 * Return the canonical type string for a transaction object.
 *
 * Reads txn.source and txn.status (from the API response) and maps
 * them to one of the 15 TXN_TYPE constants.
 *
 * @param {Object} txn - Transaction object with source and status fields.
 * @returns {string} One of the TXN_TYPE values (e.g. 'PLAID_CLEARED').
 * @throws {Error} If the (source, status) pair is not recognized.
 */
function getTransactionType(txn) {
  const key = `${txn.source}:${txn.status}`;
  const txnType = _SOURCE_STATUS_MAP[key];
  if (!txnType) {
    console.error(`Unknown transaction type: source='${txn.source}', status='${txn.status}'`);
    return null;
  }
  return txnType;
}


// ── Type groupings for capability checks ───────────────────────

const SYSTEM_TYPES = new Set([
  TXN_TYPE.SYSTEM_OPENING_BALANCE,
  TXN_TYPE.SYSTEM_MANUAL_OPENING_BALANCE,
  TXN_TYPE.SYSTEM_RECONCILIATION,
  TXN_TYPE.SYSTEM_INVESTMENT_TRENDING,
]);

const EDITABLE_TYPES = new Set([
  TXN_TYPE.MANUAL_CLEARED,
  TXN_TYPE.MANUAL_FUTURE,
  TXN_TYPE.MANUAL_MISSING,
  TXN_TYPE.MANUAL_ORPHANED,
  TXN_TYPE.PLAID_CONVERTED,
  TXN_TYPE.BILL_FUTURE,
  TXN_TYPE.BILL_MISSING,
]);

const DATE_EDITABLE_TYPES = new Set([
  ...EDITABLE_TYPES,
  TXN_TYPE.PLAID_CLEARED,
]);

const DESCRIPTION_EDITABLE_TYPES = new Set(EDITABLE_TYPES);

const AMOUNT_EDITABLE_TYPES = new Set([
  ...EDITABLE_TYPES,
  // Users can correct a plaid amount when Plaid reports the wrong value.
  // The backend sets amount_modified=true on the txn so the row can show
  // a "Modified" badge; the reset endpoint restores the original amount
  // from plaid_raw_blob.
  TXN_TYPE.PLAID_CLEARED,
  // A pending row takes only the amount the user expects it to post at.
  // Its date and name stay out of EDITABLE_TYPES: the bank sets the date
  // when the charge posts, and the name has its own override editor.
  TXN_TYPE.PLAID_PENDING,
]);

function isRowInlineEditable(txnType) {
  // PLAID_CLEARED supports date and amount editing but is excluded from
  // EDITABLE_TYPES (which gates description/full edits). Treat it as
  // inline-editable so the row click handler opens an edit session.
  return EDITABLE_TYPES.has(txnType) || txnType === TXN_TYPE.PLAID_CLEARED;
}

function canInlineEditDate(txnType) {
  // SPLIT_CHILD rows expose date editing too: the edit cascades to the
  // parent (which goes through the parent's normal state-machine date
  // rules) and to all sibling split children. Constraint resolution
  // (e.g. PLAID_CLEARED ±3 day window) still uses the parent's type.
  if (txnType === TXN_TYPE.SPLIT_CHILD) return true;
  return DATE_EDITABLE_TYPES.has(txnType);
}

function canInlineEditDescription(txnType) {
  return DESCRIPTION_EDITABLE_TYPES.has(txnType);
}

function canInlineEditAmount(txnType) {
  return AMOUNT_EDITABLE_TYPES.has(txnType);
}

function getInlineEditableFields(txnType) {
  const fields = [];
  if (canInlineEditDate(txnType)) fields.push('date');
  if (canInlineEditDescription(txnType)) fields.push('description');
  if (canInlineEditAmount(txnType)) fields.push('amount');
  return fields;
}


// ── Waiting matches ────────────────────────────────────────────

/** Tooltip for every edit a waiting match refuses. */
const WAITING_MATCH_LOCK_REASON = 'Approve or unmatch this match first';

/** Why a pending bank row under a waiting match is not offered Hide. */
const PENDING_MATCH_HIDE_REASON = 'Unmatch this pending transaction before hiding it';

/** Why a pending bank row that took a match or import is not offered Hide. */
const MERGED_PENDING_HIDE_REASON = 'A match or import was merged into this pending transaction, '
  + 'and hiding it could lose that. Reset transaction to Plaid first, which takes the merged data off.';

/**
 * Whether a row is either side of a waiting match: the Plaid row that
 * carries `match_info`, or a matched manual or bill row pointing at it.
 * The API refuses edits to both until the match is approved or unmatched;
 * hide, unhide and mark reviewed stay allowed. A split piece is not a
 * waiting row: the API lets its pieces be edited.
 *
 * A matched row waits only while it points at a bank row. The list sends
 * that pointer as `matched_transaction_id` and drops it once the bank row
 * is deleted, and `hidden_by_match` marks a pointer whose bank row is in
 * the same list; a matched row with neither is no longer waiting.
 *
 * @param {Object|null} txn - A row as the API returned it.
 * @returns {boolean}
 */
function isWaitingMatchRow(txn) {
  if (!txn) return false;
  if (txn.match_info || txn.hidden_by_match) return true;
  if (!txn.matched_transaction_id) return false;
  const txnType = _SOURCE_STATUS_MAP[`${txn.source}:${txn.status}`];
  return txnType === TXN_TYPE.MANUAL_MATCH || txnType === TXN_TYPE.BILL_MATCHED;
}

/**
 * Whether a row is waiting on the user: an unreviewed row, or the Plaid row
 * of a waiting match. The list sends a waiting Plaid row as approving will
 * leave it, `reviewed: true` included, so its own flag says nothing until
 * the match is approved or unmatched. The hidden matched row is not
 * counted, so a match counts once.
 *
 * @param {Object|null} txn - A row as the API returned it.
 * @returns {boolean}
 */
function rowNeedsReview(txn) {
  if (!txn) return false;
  return txn.reviewed === false || !!txn.match_info;
}

/**
 * The rows a "mark visible reviewed" leaves unreviewed because the current
 * view does not show them: another date, another account, a search or
 * category filter, a pending row, or a row the user hid. Hidden rows are
 * counted apart, since nothing on screen hints at them. A waiting match's
 * hidden matched row is not counted, as in rowNeedsReview.
 *
 * @param {Array<Object>} allRows - Every row the page holds.
 * @param {Array<Object>} visibleRows - The rows the table is showing.
 * @returns {{count: number, hiddenCount: number}} hiddenCount is part of count.
 */
function unreviewedRowsOutsideView(allRows, visibleRows) {
  const visibleIds = new Set((visibleRows || []).map(row => row && row.transaction_id));
  const outsideRows = (allRows || []).filter(row =>
    row && row.reviewed === false && !row.hidden_by_match && !visibleIds.has(row.transaction_id)
  );
  return {
    count: outsideRows.length,
    hiddenCount: outsideRows.filter(row => row.is_hidden).length,
  };
}

/**
 * The message after "mark visible reviewed". It names the rows still
 * unreviewed outside the view, and how many of those are hidden, so a clean
 * table is not read as a clean ledger.
 *
 * @param {number} markedCount - Rows this action marked reviewed.
 * @param {{count: number, hiddenCount: number}} outside - From unreviewedRowsOutsideView.
 * @returns {string}
 */
function markVisibleReviewedMessage(markedCount, outside) {
  const outsideCount = (outside && outside.count) || 0;
  const hiddenCount = (outside && outside.hiddenCount) || 0;
  const marked = markedCount > 0
    ? `Marked ${markedCount} transaction${markedCount === 1 ? '' : 's'} reviewed.`
    : 'Nothing to mark: every visible row is already reviewed.';
  if (!outsideCount) return marked;

  const single = outsideCount === 1;
  const left = single
    ? '1 more unreviewed transaction is outside this view'
    : `${outsideCount} more unreviewed transactions are outside this view`;
  let hiddenNote = '';
  if (hiddenCount > 0 && single) {
    hiddenNote = ', and it is hidden';
  } else if (hiddenCount > 0 && hiddenCount === outsideCount) {
    hiddenNote = ', all of them hidden';
  } else if (hiddenCount > 0) {
    hiddenNote = `, ${hiddenCount} of them hidden`;
  }
  return `${marked} ${left}${hiddenNote}; turn on Unreviewed only to see ${single ? 'it' : 'them'}.`;
}

/**
 * Which inline edits a ledger row offers. A waiting match offers none, so
 * the row never opens an editor the API would refuse.
 *
 * @param {Object} txn - The row as the API returned it.
 * @param {string} txnType - Its TXN_TYPE.
 * @returns {{date: boolean, description: boolean, amount: boolean, memo: boolean, category: boolean, lockReason: string}}
 */
function getRowEditAffordances(txn, txnType) {
  if (isWaitingMatchRow(txn)) {
    return {
      date: false,
      description: false,
      amount: false,
      memo: false,
      category: false,
      lockReason: WAITING_MATCH_LOCK_REASON,
    };
  }

  // Plaid rows edit their name through the description-override editor.
  const isPlaidRow = txnType === TXN_TYPE.PLAID_CLEARED || txnType === TXN_TYPE.PLAID_PENDING;
  return {
    date: canInlineEditDate(txnType),
    description: canInlineEditDescription(txnType) || isPlaidRow,
    // An auto-split bill keeps its parent equal to its pieces' sum.
    amount: canInlineEditAmount(txnType) && !(txn && txn.has_splits_template),
    memo: true,
    category: true,
    lockReason: '',
  };
}

// ── Closed accounts ─────────────────────────────────────────
// A closed account's balance history is frozen: the API refuses to change a
// row's amount or date, or to delete a row, on a closed account, and on a
// live row whose transfer partner sits on one. Labels stay editable. The
// row's controls are grayed from the account's `is_closed` and the row's
// own account ids; nothing here is asked of the server. The reason they
// show, CLOSED_ACCOUNT_EDIT_REASON, is in shared/close-dialog-link.js.

/**
 * The reason shown on a live row whose transfer partner is on a closed account.
 * @param {string} accountName The partner account's display name.
 * @returns {string}
 */
function closedPartnerEditReason(accountName) {
  return `Its other side is on a closed account. Reopen ${accountName || 'that account'} first.`;
}

/**
 * Whether a closed account keeps a row's amount, date and Delete from
 * being changed, and the sentence to show on them.
 *
 * @param {{account_id?: string, plaid_account_id?: string, transfer_partner_account_id?: string|null,
 *   transfer_partner_account_name?: string|null}|null} txn The row as the API returned it.
 * @param {Array<{account_id: string, is_closed?: boolean, custom_name?: string, account_name?: string}>} accountList
 *   The page's accounts.
 * @returns {{code: string, reason: string}|null} null when nothing is closed.
 *   code is 'account_closed' for a row on a closed account, and
 *   'transfer_partner_account_closed' for a live row paired with one.
 */
function closedAccountEditBlock(txn, accountList) {
  if (!txn || !Array.isArray(accountList)) return null;
  const ownAccountId = txn.account_id || txn.plaid_account_id;
  const partnerAccountId = txn.transfer_partner_account_id || null;

  // This runs for every row of every redraw, so it walks the accounts once
  // and builds nothing.
  let closedPartnerAccount = null;
  for (const account of accountList) {
    if (!account || !account.is_closed) continue;
    if (account.account_id === ownAccountId) {
      return { code: 'account_closed', reason: CLOSED_ACCOUNT_EDIT_REASON };
    }
    if (partnerAccountId && account.account_id === partnerAccountId) {
      closedPartnerAccount = account;
    }
  }
  if (!closedPartnerAccount) return null;

  const partnerName = txn.transfer_partner_account_name
    || closedPartnerAccount.custom_name
    || closedPartnerAccount.account_name;
  return { code: 'transfer_partner_account_closed', reason: closedPartnerEditReason(partnerName) };
}

// Menu actions the API refuses on a closed account's row: each one adds or
// deletes a row there, or changes an amount or a date.
const CLOSED_ACCOUNT_LOCKED_ACTIONS = new Set([
  'delete',
  'delete-missing',
  'delete-trending',
  'reset-plaid-amount',
  'reset-to-plaid',
  'mark-paid-missing',
  'match-to-adjacent',
  'force-match',
  'move-to-account',
  'edit-investment-balance',
  'add-trending',
]);

// The ones it also refuses on a live row paired with a closed account,
// since the change would reach the partner.
const CLOSED_PARTNER_LOCKED_ACTIONS = new Set([
  'delete',
  'delete-missing',
  'reset-plaid-amount',
  'mark-paid-missing',
  'match-to-adjacent',
  'force-match',
]);

/**
 * Disable the menu items the API refuses because of a closed account, with
 * the reason as each one's tooltip. Every other item is left as it is.
 *
 * @param {Array<{action: string, disabled?: boolean, disabledReason?: string}>} items
 * @param {{code: string, reason: string}|null} closedBlock From closedAccountEditBlock.
 * @returns {Array<Object>} The same array.
 */
function lockClosedAccountMenuItems(items, closedBlock) {
  if (!closedBlock) return items;
  const lockedActions = closedBlock.code === 'account_closed'
    ? CLOSED_ACCOUNT_LOCKED_ACTIONS
    : CLOSED_PARTNER_LOCKED_ACTIONS;
  items.forEach(item => {
    if (lockedActions.has(item.action) && !item.disabled) {
      item.disabled = true;
      item.disabledReason = closedBlock.reason;
    }
  });
  return items;
}

const MATCHABLE_TYPES = new Set([
  TXN_TYPE.BILL_MATCHED,
  TXN_TYPE.BILL_MISSING,
  TXN_TYPE.MANUAL_MATCH,
  TXN_TYPE.MANUAL_MISSING,
  TXN_TYPE.MANUAL_ORPHANED,
]);

const SPLITTABLE_TYPES = new Set([
  TXN_TYPE.PLAID_PENDING,
  TXN_TYPE.PLAID_CLEARED,
  TXN_TYPE.PLAID_CONVERTED,
  TXN_TYPE.MANUAL_CLEARED,
  // BILL_FUTURE intentionally excluded: virtual rows have no DB record
  // for split children to reference. User must materialize first (→ MANUAL_FUTURE).
  TXN_TYPE.MANUAL_FUTURE,
  TXN_TYPE.BILL_MISSING,
  TXN_TYPE.MANUAL_MISSING,
]);

// Rows the user made and may delete outright. A matched or orphaned manual
// row is resolved through its match, and a virtual bill row is skipped.
const DELETABLE_TYPES = new Set([
  TXN_TYPE.MANUAL_CLEARED,
  TXN_TYPE.MANUAL_FUTURE,
  TXN_TYPE.PLAID_CONVERTED,
]);

/**
 * Return true if the row offers Delete, in its menu and its edit panel.
 * @param {string} txnType - A TXN_TYPE value.
 * @returns {boolean}
 */
function canDeleteRow(txnType) {
  return DELETABLE_TYPES.has(txnType);
}

/**
 * Return true if the transaction type is system-generated bookkeeping.
 * @param {string} txnType - A TXN_TYPE value.
 * @returns {boolean}
 */
function isSystemType(txnType) {
  return SYSTEM_TYPES.has(txnType);
}

// ── Sort priority for anchor transactions ──────────────────────────
// Mirrors: transaction_types.py  anchor_sort_priority()
// Anchor rows (opening balance, manual opening balance) must always sort
// before regular transactions within the same day in the balance walk.
// In linked accounts this is a non-issue (OB date is the day before the
// earliest plaid transaction), but in converted accounts OB shares its
// date with other transactions.
const ANCHOR_SORT_PRIORITIES = {
  'manual_opening_balance': 0,
  'manual': 0.5,
  'opening_balance': 1,
  'investment_trending': 3,
};
const DEFAULT_SORT_PRIORITY = 2;
const PLAID_CONVERTED_SORT_PRIORITY = 0.75;

/**
 * Return a numeric sort key that orders anchors before regular rows.
 * Must stay in sync with backend anchor_sort_priority in transaction_types.py.
 * @param {string} source - Transaction source string.
 * @param {string} [status] - Transaction status string.
 * @returns {number} Sort priority (lower = earlier in ascending balance walk).
 */
function anchorSortPriority(source, status) {
  if (source === 'plaid' && status === 'converted') return PLAID_CONVERTED_SORT_PRIORITY;
  return ANCHOR_SORT_PRIORITIES[source] ?? DEFAULT_SORT_PRIORITY;
}
