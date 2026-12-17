// ============================================================
// transactions/context-menu.js — Right-Click Context Menu
// Custom context menu on transaction rows with type-aware
// menu item filtering and action dispatching.
// ============================================================

/**
 * Initialize the context menu system.
 * Called once from main.js during page bootstrap.
 *
 * Why a single delegated listener on #table-container instead of per-row:
 * the table is re-rendered frequently (filter changes, syncs, etc.), so
 * attaching to each <tr> would leak listeners or require teardown logic.
 */
function initContextMenu() {
  // Create the floating menu container once (appended to <body> to avoid
  // clipping by the scroll pane's overflow:hidden).
  const menuEl = document.createElement('div');
  menuEl.id = 'txn-context-menu';
  menuEl.className = 'txn-context-menu hidden';
  document.body.appendChild(menuEl);

  // Delegated contextmenu listener on the table scroll container
  const tableContainer = document.getElementById('table-container');
  if (tableContainer) {
    tableContainer.addEventListener('contextmenu', _handleContextMenu);
  }

  // Dismiss menu on click-outside, Escape, or scroll
  document.addEventListener('click', _dismissContextMenu);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') _dismissContextMenu();
  });
  if (tableContainer) {
    tableContainer.addEventListener('scroll', _dismissContextMenu);
  }
}

// ─── Event handler: contextmenu on table container ────────────

function _handleContextMenu(event) {
  // Ctrl/⌘ + Right-Click → let native browser menu through
  if (event.ctrlKey || event.metaKey) return;

  // If target is an interactive element, let native menu through
  // (paste/spell-check in inputs, button right-click, etc.)
  const targetTag = event.target.tagName.toLowerCase();
  if (['input', 'select', 'textarea', 'button'].includes(targetTag)) return;
  // Also check if target is inside a button (e.g. icon inside <button>)
  if (event.target.closest('button')) return;

  // Find the closest <tr> (transaction row)
  const row = event.target.closest('tr');
  if (!row) return;

  // Skip header rows and separator rows
  if (row.closest('thead')) return;
  if (row.classList.contains('scheduled-separator-row')
   || row.classList.contains('missing-separator-row')
   || row.classList.contains('pending-separator-row')
   || row.classList.contains('zone-separator')
   || row.classList.contains(FORECAST_NOTICE_ROW_CLASS)) return;

  const txnData = _buildContextTxnData(row);
  if (!txnData) return;

  event.preventDefault();

  const menuItems = _buildMenuItems(txnData);
  if (menuItems.length === 0) return; // no actions available for this type

  _showContextMenu(event.clientX, event.clientY, menuItems, txnData);
}

function _buildContextTxnData(row) {
  const txnId = row.dataset.txnId || '';
  if (!txnId) return null;

  const parentTxnId = row.dataset.parentTxnId || txnId;
  const splitIndexRaw = row.dataset.splitIndex;
  const splitIndex = splitIndexRaw !== undefined && splitIndexRaw !== ''
    ? parseInt(splitIndexRaw, 10)
    : null;

  const parentTxn = transactions.find(txn => txn.transaction_id === parentTxnId)
    || transactions.find(txn => txn.transaction_id === txnId)
    || null;

  let localTransaction = parentTxn;
  let relatedData = null;
  let relatedTitle = '';

  if (Number.isInteger(splitIndex)) {
    const splitTxn = parentTxn?.splits?.[splitIndex];
    if (!splitTxn) return null;
    localTransaction = splitTxn;
    relatedData = parentTxn;
    relatedTitle = 'Parent Transaction';
  }

  const fallbackTxn = localTransaction || parentTxn || {};

  return {
    txnId,
    source: row.dataset.source || fallbackTxn.source || '',
    status: row.dataset.status || fallbackTxn.status || '',
    pending: row.dataset.pending
      ? row.dataset.pending === 'true'
      : !!(fallbackTxn.pending || parentTxn?.pending),
    isBill: row.dataset.isBill
      ? row.dataset.isBill === 'true'
      : !!(fallbackTxn.is_bill || parentTxn?.is_bill),
    billId: row.dataset.billId || fallbackTxn.bill_id || parentTxn?.bill_id || '',
    accountId: row.dataset.accountId
      || fallbackTxn.account_id
      || parentTxn?.account_id
      || fallbackTxn.plaid_account_id
      || parentTxn?.plaid_account_id
      || '',
    amount: row.dataset.amount !== undefined && row.dataset.amount !== ''
      ? (parseFloat(row.dataset.amount) || 0)
      : (fallbackTxn.amount || 0),
    isSplit: row.dataset.isSplit === 'true' || !!parentTxn?.is_split,
    isSplitChild: Number.isInteger(splitIndex),
    splitIndex,
    name: row.dataset.txnDescription
      || fallbackTxn.description
      || fallbackTxn.name
      || parentTxn?.description
      || parentTxn?.name
      || '',
    userCategory: row.dataset.userCategory || fallbackTxn.user_category || parentTxn?.user_category || '',
    merchantName: row.dataset.merchantName || fallbackTxn.merchant_name || parentTxn?.merchant_name || '',
    matchManualTxnId: row.dataset.matchManualTxnId || parentTxn?.match_info?.matched_txn_id || '',
    isHidden: row.dataset.isHidden
      ? row.dataset.isHidden === 'true'
      : !!(fallbackTxn.is_hidden || parentTxn?.is_hidden),
    amountModified: !!(fallbackTxn.amount_modified || parentTxn?.amount_modified),
    // Read from the row itself, never the parent: a split piece neither
    // carries a transfer link nor is added to a bill by hand.
    transferPairId: fallbackTxn.transfer_pair_id || '',
    billAttachedByHand: !!fallbackTxn.bill_attached_by_hand,
    txnDate: row.dataset.txnDate || fallbackTxn.date || parentTxn?.date || '',
    localTransaction,
    parentTransaction: parentTxn,
    relatedData,
    relatedTitle,
  };
}

function _appendInspectMenuItem(items, txnData) {
  if (!txnData?.localTransaction && !txnData?.relatedData) {
    return items;
  }

  if (items.length > 0) {
    items[items.length - 1].separator = true;
  }

  items.push({
    label: '🔍 Inspect Data',
    action: 'inspect-data',
    separator: false,
  });

  // Always let the user clear the pulsing unreviewed dots from whatever
  // they're currently looking at. Scoping to the filtered view lines up
  // with how the user thinks about "I've finished eyeballing this page."
  const visibleRows = Array.isArray(visibleTransactions) ? visibleTransactions : [];
  const unreviewedCount = visibleRows.filter(txn => txn && txn.reviewed === false).length;
  if (unreviewedCount > 0) {
    items[items.length - 1].separator = true;
    items.push({
      label: `✓ Mark ${unreviewedCount} visible reviewed`,
      action: 'mark-visible-reviewed',
      separator: false,
    });
  }

  return items;
}

/**
 * Whether an account is a linked, non-investment one: the accounts where a
 * hand-entered row can be matched to a bank row.
 *
 * @param {string} accountId
 * @param {Array<Object>} accountList - Accounts, as the page holds them.
 * @returns {boolean}
 */
function _isLinkedNonInvestmentAccount(accountId, accountList) {
  const account = (accountList || []).find(acct => acct.account_id === accountId);
  return !!account
    && account.connection_status === 'linked'
    && account.plaid_type !== 'investment';
}

/**
 * Whether a row that is not yet due, a hand-entered future row or an upcoming
 * bill occurrence, may offer "Match to Transaction": the bank row can arrive
 * as a pending hold before the row's date, so the user can pair them at once.
 *
 * @param {string} txnType - A TXN_TYPE value.
 * @param {string} accountId
 * @param {Array<Object>} accountList - Accounts, as the page holds them.
 * @returns {boolean}
 */
function _canMatchNotYetDueRow(txnType, accountId, accountList) {
  if (txnType !== TXN_TYPE.MANUAL_FUTURE && txnType !== TXN_TYPE.BILL_FUTURE) return false;
  return _isLinkedNonInvestmentAccount(accountId, accountList);
}

/**
 * Whether a split piece's menu may offer "Match to Transaction". The piece
 * row itself says source "split", so the decision follows the parent's type
 * and account: the same parents the unsplit menu offers Match for.
 *
 * Parents that already carry a match offer nothing here.
 *
 * @param {Object|null} parentTxn - The split's parent as the API returned it.
 * @param {Array<Object>} accountList - Accounts, for the linked/investment check.
 * @returns {boolean}
 */
function _canMatchSplitParent(parentTxn, accountList) {
  if (!parentTxn || parentTxn.match_info) return false;

  const parentType = getTransactionType(parentTxn);
  if (parentType === TXN_TYPE.BILL_MISSING || parentType === TXN_TYPE.MANUAL_MISSING) return true;
  if (parentType === TXN_TYPE.PLAID_CONVERTED) return true;

  if (parentType === TXN_TYPE.MANUAL_CLEARED || parentType === TXN_TYPE.MANUAL_FUTURE) {
    const parentAccountId = parentTxn.account_id || parentTxn.plaid_account_id || '';
    return _isLinkedNonInvestmentAccount(parentAccountId, accountList);
  }

  return false;
}

/**
 * Menu items for a piece under a waiting row, whether the pieces are the
 * Plaid row's own or lent by the manual row: the actions the unsplit
 * waiting row offers, without Modify, Match or Delete, which the API
 * refuses while the match waits. The caller adds Inspect Data.
 *
 * @param {Object} txnData - Context data for the right-clicked row.
 * @returns {Array<Object>|null} Items, or null when the row is not such a piece.
 */
function _buildWaitingPieceMenuItems(txnData) {
  const parentTxn = txnData && txnData.parentTransaction;
  if (!txnData.isSplitChild || !isWaitingMatchRow(parentTxn)) return null;

  if (parentTxn.match_info) {
    return [
      _approveMatchItem(),
      { label: '✓ Approve All Matches', action: 'approve-all-matches', separator: false },
      { label: '✗ Unmatch', action: 'unmatch', separator: true },
      { label: '🔍 Inspect Match', action: 'inspect-match', separator: false },
    ];
  }

  return null;
}

/**
 * The Approve Match entry.
 *
 * @returns {{label: string, action: string, separator: boolean}}
 */
function _approveMatchItem() {
  return { label: '✓ Approve Match', action: 'approve-match', separator: false };
}

/**
 * The Hide entry for a Plaid row. It is shown disabled, with the reason, on
 * the two pending rows the API refuses to hide: one a match waits on, and one
 * that took an approved match or import. A posted row keeps Hide.
 *
 * @param {Object} txnData - Context data for the right-clicked row.
 * @param {boolean} isPendingUnderMatch - The row is pending and carries the match.
 * @returns {{label: string, action: string, separator: boolean, disabled?: boolean, disabledReason?: string}}
 */
function _hideItem(txnData, isPendingUnderMatch) {
  const item = { label: '👁‍🗨 Hide', action: 'hide', separator: false };
  if (isPendingUnderMatch) {
    item.disabled = true;
    item.disabledReason = PENDING_MATCH_HIDE_REASON;
  } else if (txnData.localTransaction?.hide_refused_after_merge) {
    item.disabled = true;
    item.disabledReason = MERGED_PENDING_HIDE_REASON;
  }
  return item;
}

/** Menu actions the API refuses on either side of a waiting match. */
const WAITING_MATCH_LOCKED_ACTIONS = new Set([
  'modify',
  'make-transfer',
  'delete',
  'delete-missing',
  'reset-plaid-amount',
  'match-to-adjacent',
  'force-match',
  'add-to-bill',
  'remove-from-bill',
]);

/**
 * Whether the right-clicked row is a side of a waiting match. A row the
 * cache cannot find falls back to what its row attributes say.
 *
 * @param {Object} txnData - Context data for the right-clicked row.
 * @returns {boolean}
 */
function _isWaitingMatchMenuRow(txnData) {
  if (!txnData || txnData.isSplitChild) return false;
  const row = txnData.localTransaction || { source: txnData.source, status: txnData.status };
  return isWaitingMatchRow(row) || !!txnData.matchManualTxnId;
}

/**
 * Disable the items a waiting match refuses, with the reason as a tooltip.
 * Every other item is left as it is.
 *
 * @param {Array<Object>} items
 * @returns {Array<Object>} The same array.
 */
function _lockWaitingMatchItems(items) {
  items.forEach(item => {
    if (WAITING_MATCH_LOCKED_ACTIONS.has(item.action)) {
      item.disabled = true;
      item.disabledReason = WAITING_MATCH_LOCK_REASON;
    }
  });
  return items;
}

// ─── Build menu items based on transaction type ───────────────
// Visibility matrix from the implementation plan in transactions.md

/**
 * The Edit Schedule entry, offered on every row whose bill still exists.
 *
 * @returns {{label: string, action: string, separator: boolean}}
 */
function _editScheduleItem() {
  return {
    label: '📋 Edit Schedule',
    action: 'edit-schedule',
    separator: false,
  };
}

/** Today as YYYY-MM-DD in the user's own time zone, as row dates are. */
function _localIsoToday() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * The "Add to existing bill" entry for a row, or null where adding has no
 * meaning. The API decides which rows may be added; this mirrors its rule
 * only to choose what the menu shows: a posted bank row, a converted bank
 * row or a cleared manual row, dated today or earlier, with no bill link,
 * and not a split piece. A split parent qualifies, and so does one side of a
 * linked transfer: the picker then shows which bills it may join.
 *
 * @param {Object} txnData - Context data for the right-clicked row.
 * @param {string} txnType - The row's TXN_TYPE value.
 * @returns {{label: string, action: string, separator: boolean}|null}
 */
function _addToBillItem(txnData, txnType) {
  if (!txnData || txnData.isSplitChild || txnData.billId) return null;
  const isAttachableType = txnType === TXN_TYPE.PLAID_CLEARED
    || txnType === TXN_TYPE.PLAID_CONVERTED
    || txnType === TXN_TYPE.MANUAL_CLEARED;
  if (!isAttachableType) return null;
  // Both are ISO dates, which sort as text.
  if (txnData.txnDate && txnData.txnDate > _localIsoToday()) return null;

  return { label: '📎 Add to existing bill', action: 'add-to-bill', separator: false };
}

/**
 * The "Remove from bill" entry, offered only on a row whose bill link was
 * added by hand: a link that came from a match goes back through Reset to
 * Plaid instead.
 *
 * @param {Object} txnData - Context data for the right-clicked row.
 * @returns {{label: string, action: string, separator: boolean}|null}
 */
function _removeFromBillItem(txnData) {
  if (!txnData || txnData.isSplitChild) return null;
  if (!txnData.billId || !txnData.billAttachedByHand) return null;
  return { label: '✕ Remove from bill', action: 'remove-from-bill', separator: false };
}

/**
 * Push the given menu items, skipping the nulls.
 *
 * @param {Array<Object>} items
 * @param {...(Object|null)} candidates
 */
function _pushMenuItems(items, ...candidates) {
  candidates.forEach((candidate) => {
    if (candidate) items.push(candidate);
  });
}

/** Statuses of a bank row (source plaid) the API resets to the bank's data. */
const RESET_TO_PLAID_STATUSES = new Set(['pending', 'cleared', 'converted']);

/**
 * Whether the row is a bank row that may offer "Reset transaction to Plaid": source
 * plaid, status pending, cleared or converted (each keeps the bank's stored
 * data), not a split piece, and not a side of a waiting match. Whether the reset can run
 * (a transfer pair, a missing bank amount) is the API's call, which answers
 * with a sentence the user sees.
 *
 * @param {Object} txnData - Context data for the right-clicked row.
 * @returns {boolean}
 */
function _canResetToPlaid(txnData) {
  if (!txnData || txnData.isSplitChild) return false;
  if (txnData.source !== 'plaid') return false;
  if (!RESET_TO_PLAID_STATUSES.has(txnData.status)) return false;
  return !_isWaitingMatchMenuRow(txnData);
}

/**
 * Whether "Reset amount to Plaid…" may be offered for a split parent: a bank row
 * (plaid source, pending, cleared or converted) whose amount the user
 * changed and whose bank amount is known.
 * @param {Object|null} parentTxn The split's parent as the page holds it.
 * @returns {boolean}
 */
function _canUseBankAmount(parentTxn) {
  if (!parentTxn || parentTxn.source !== 'plaid' || !parentTxn.amount_modified) return false;
  if (!['pending', 'cleared', 'converted'].includes(parentTxn.status)) return false;
  if (parentTxn.plaid_amount === null || parentTxn.plaid_amount === undefined) return false;
  return Number.isFinite(Number(parentTxn.plaid_amount));
}

/**
 * The Reset amount to Plaid entry on a piece of a changed bank row. It opens
 * the split editor at the bank's amount, since the pieces must be rebalanced
 * with it; the ellipsis says a step follows.
 *
 * @returns {{label: string, action: string, separator: boolean}}
 */
function _useBankAmountItem() {
  return {
    label: '↺ Reset amount to Plaid…',
    action: 'use-bank-amount',
    separator: false,
  };
}

/**
 * The Reset transaction to Plaid entry.
 *
 * @returns {{label: string, action: string, separator: boolean}}
 */
function _resetToPlaidItem() {
  return {
    label: '↺ Reset transaction to Plaid',
    action: 'reset-to-plaid',
    separator: false,
  };
}

/**
 * Whether a row is an open occurrence: one not yet dealt with, upcoming or
 * missing, that no bank row is matched to. A paid, orphaned, converted or
 * waiting row is not.
 *
 * @param {{source: string, status: string, matched_transaction_id?: string}} row
 * @returns {boolean}
 */
function _isOpenOccurrenceRow(row) {
  const rowType = getTransactionType(row);
  const isOpenType = rowType === TXN_TYPE.BILL_FUTURE
    || rowType === TXN_TYPE.MANUAL_FUTURE
    || rowType === TXN_TYPE.BILL_MISSING
    || rowType === TXN_TYPE.MANUAL_MISSING;
  return isOpenType && !row.matched_transaction_id;
}

/**
 * The earliest open occurrence of the row's bill dated before the row, in the
 * row's account, or null; null too when the row is not itself an open
 * occurrence of a bill. The API refuses the user's match of a later open
 * occurrence while an earlier one is open; this is the same question asked of
 * the rows the page holds, so the menu can say so first.
 *
 * @param {Object} txnData - Context data for the right-clicked row.
 * @param {Array<Object>} allTransactions - The rows the page holds.
 * @returns {Object|null} The earlier row, as the API returned it.
 */
function earlierOpenBillOccurrence(txnData, allTransactions) {
  if (!txnData || !txnData.billId || !txnData.txnDate) return null;
  if (!_isOpenOccurrenceRow({ source: txnData.source, status: txnData.status })) return null;
  let earliest = null;
  (allTransactions || []).forEach(txn => {
    if (txn.bill_id !== txnData.billId) return;
    if ((txn.account_id || txn.plaid_account_id) !== txnData.accountId) return;
    if (!_isOpenOccurrenceRow(txn)) return;
    // Both are ISO dates, which sort as text.
    if (!txn.date || txn.date >= txnData.txnDate) return;
    if (!earliest || txn.date < earliest.date) earliest = txn;
  });
  return earliest;
}

/**
 * Why "Match to Transaction" is locked behind an earlier occurrence.
 *
 * @param {string} isoDate - The earlier occurrence's date, YYYY-MM-DD.
 * @returns {string}
 */
function earlierOccurrenceLockReason(isoDate) {
  const occurrenceDate = new Date(`${isoDate}T00:00:00`);
  const shownDate = Number.isNaN(occurrenceDate.getTime())
    ? isoDate
    : occurrenceDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `Match, skip or delete the ${shownDate} occurrence of this bill first`;
}

/**
 * Disable "Match to Transaction" on a bill occurrence while an earlier one of
 * the same bill is open, with the earlier date as the tooltip.
 *
 * @param {Array<Object>} items
 * @param {Object} txnData - Context data for the right-clicked row.
 * @param {Array<Object>} allTransactions - The rows the page holds.
 * @returns {Array<Object>} The same array.
 */
function _lockMatchBehindEarlierOccurrence(items, txnData, allTransactions) {
  if (!items.some(item => item.action === 'match-to-adjacent' && !item.disabled)) return items;
  const earlierOccurrence = earlierOpenBillOccurrence(txnData, allTransactions);
  if (!earlierOccurrence) return items;
  items.forEach(item => {
    if (item.action === 'match-to-adjacent' && !item.disabled) {
      item.disabled = true;
      item.disabledReason = earlierOccurrenceLockReason(earlierOccurrence.date);
    }
  });
  return items;
}

function _buildMenuItems(txnData) {
  const heldTransactions = typeof transactions === 'undefined' ? [] : transactions;
  const items = _lockMatchBehindEarlierOccurrence(_buildMenuItemsForRow(txnData), txnData, heldTransactions);
  return lockClosedAccountMenuItems(items, _closedBlockForMenuRow(txnData));
}

/**
 * Whether a closed account freezes the right-clicked row. A split piece
 * answers for its parent, and a row the cache cannot find falls back to the
 * account its row attributes name.
 *
 * @param {Object} txnData - Context data for the right-clicked row.
 * @returns {{code: string, reason: string}|null}
 */
function _closedBlockForMenuRow(txnData) {
  const heldAccounts = typeof accounts === 'undefined' ? [] : accounts;
  const heldRow = (txnData && (txnData.parentTransaction || txnData.localTransaction)) || {};
  const menuRow = { ...heldRow, account_id: heldRow.account_id || (txnData && txnData.accountId) || '' };
  return closedAccountEditBlock(menuRow, heldAccounts);
}

function _buildMenuItemsForRow(txnData) {
  const { isBill, isSplit } = txnData;
  // A row that already carries a bill link must not offer to become one.
  const isLinkedToBill = !!txnData.billId;
  // The API clears is_bill when the bill behind the link has been deleted,
  // so only a link to a bill that still exists can open its schedule.
  const hasLiveBill = isLinkedToBill && !!txnData.isBill;

  if (isSplit) {
    const waitingPieceItems = _buildWaitingPieceMenuItems(txnData);
    if (waitingPieceItems) {
      return _appendInspectMenuItem(waitingPieceItems, txnData);
    }

    const splitItems = [];
    if (txnData.isSplitChild && _canMatchSplitParent(txnData.parentTransaction, accounts)) {
      splitItems.push({
        label: '🔗 Match to Transaction',
        action: 'match-to-adjacent',
        separator: false,
      });
    }
    // A split parent can join a bill: the link sits on the parent, as it
    // does when a bill's split template makes the pieces.
    if (!txnData.isSplitChild) {
      const billLinkItems = [];
      _pushMenuItems(billLinkItems, _addToBillItem(txnData, getTransactionType(txnData)), _removeFromBillItem(txnData));
      if (_isWaitingMatchMenuRow(txnData)) _lockWaitingMatchItems(billLinkItems);
      splitItems.push(...billLinkItems);
    }
    // A piece of a changed bank row may go back to the bank's amount; the
    // split editor opens there so the pieces are rebalanced in the same save.
    if (txnData.isSplitChild && _canUseBankAmount(txnData.parentTransaction)) {
      splitItems.push(_useBankAmountItem());
    }
    // A split bank row keeps its menu to Reset transaction to Plaid, which removes the split.
    if (_canResetToPlaid(txnData)) {
      splitItems.push(_resetToPlaidItem());
    }
    return _appendInspectMenuItem(splitItems, txnData);
  }

  // Classify once via the centralized type classifier
  const txnType = getTransactionType(txnData);

  const isPlaid = txnType === TXN_TYPE.PLAID_CLEARED || txnType === TXN_TYPE.PLAID_PENDING;
  const isManual = txnType === TXN_TYPE.MANUAL_CLEARED;
  const isPlaidConverted = txnType === TXN_TYPE.PLAID_CONVERTED;
  const isPending = txnType === TXN_TYPE.PLAID_PENDING;
  const isBillFuture = txnType === TXN_TYPE.BILL_FUTURE;
  const isManualFuture = txnType === TXN_TYPE.MANUAL_FUTURE;
  const isScheduled = isBillFuture || isManualFuture;
  const isMissing = txnType === TXN_TYPE.BILL_MISSING || txnType === TXN_TYPE.MANUAL_MISSING;
  const isMatched = txnType === TXN_TYPE.BILL_MATCHED || txnType === TXN_TYPE.MANUAL_MATCH;
  const isMatchedPair = !!txnData.matchManualTxnId;
  const isOpeningBalance = txnType === TXN_TYPE.SYSTEM_OPENING_BALANCE || txnType === TXN_TYPE.SYSTEM_MANUAL_OPENING_BALANCE;
  const isOrphaned = txnType === TXN_TYPE.MANUAL_ORPHANED;
  const isReconciliation = txnType === TXN_TYPE.SYSTEM_RECONCILIATION;

  const isInvestmentTrending = txnType === TXN_TYPE.SYSTEM_INVESTMENT_TRENDING;

  // Opening balance and reconciliation rows remain non-actionable.
  if (isOpeningBalance || isReconciliation) return [];

  const items = [];

  // Investment trending rows: Edit Account Balance + Add new trending
  if (isInvestmentTrending) {
    const account = accounts.find(a => a.account_id === txnData.accountId);
    const isLinked = account && account.connection_status === 'linked';
    const txnMonth = (txnData.txnDate || '').slice(0, 7);
    const currentMonth = toISODateStr(new Date()).slice(0, 7);
    const isCurrentMonth = txnMonth === currentMonth;
    const isLocked = isLinked && isCurrentMonth;

    items.push({
      label: isLocked ? '🔒 Edit Account Balance (locked)' : '💰 Edit Account Balance',
      action: 'edit-investment-balance',
      separator: false,
      disabled: isLocked,
    });
    items.push({
      label: '📈 Add Trending Transaction',
      action: 'add-trending',
      separator: false,
    });
    return _appendInspectMenuItem(items, txnData);
  }

  // Orphaned transactions get the same edit capability as manual, plus
  // reconciliation-specific quick-fix actions (force match, relocate).
  if (isOrphaned) {
    items.push({
      label: '✏️ Modify',
      action: 'modify',
      separator: false,
    });
    items.push({
      label: '🔗 Force Match',
      action: 'force-match',
      separator: false,
    });
    items.push({
      label: '↪ Move to Account',
      action: 'move-to-account',
      separator: false,
    });
    items.push({
      label: '🗑️ Delete',
      action: 'delete-missing',
      separator: true,
      destructive: true,
    });
    return _appendInspectMenuItem(items, txnData);
  }

  // Missing transactions get similar quick-fix options
  if (isMissing) {
    // Show "Mark Paid/Received" for BILL_MISSING and MANUAL_MISSING rows
    // in all accounts. For linked accounts this allows users to mark a transaction as paid.
    // when plaid fails to deliver the transaction in a timely fashion which is quite often.
    if (txnType === TXN_TYPE.BILL_MISSING || txnType === TXN_TYPE.MANUAL_MISSING) {
      const acct = accounts.find(findAcct => findAcct.account_id === txnData.accountId);
      const isLinkedNonInvestment = acct
        && acct.connection_status === 'linked'
        && acct.plaid_type !== 'investment';
      
      const markPaidLabel = txnData.amount < 0 ? '✅ Mark Paid' : '✅ Mark Received';
      items.push({
        label: markPaidLabel,
        action: 'mark-paid-missing',
        separator: false,
      });
      
    }
    items.push({
      label: '✏️ Modify',
      action: 'modify',
      separator: false,
    });
    if (hasLiveBill) {
      items.push(_editScheduleItem());
    }
    items.push({
      label: '🔗 Match to Transaction',
      action: 'match-to-adjacent',
      separator: false,
    });
    items.push({
      label: '🗑️ Delete',
      action: 'delete-missing',
      separator: false,
      destructive: true,
    });
    return _appendInspectMenuItem(items, txnData);
  }

  // Matched transactions get approve actions, bill, and transfer. Edits
  // the API refuses while the match waits are shown disabled.
  if (isMatched || isMatchedPair || _isWaitingMatchMenuRow(txnData)) {
    items.push(_approveMatchItem());
    items.push({
      label: '✓ Approve All Matches',
      action: 'approve-all-matches',
      separator: true,
    });
    if (!isLinkedToBill) {
      items.push({
        label: '📅 This is a Bill',
        action: 'this-is-a-bill',
        separator: false,
      });
    }
    _pushMenuItems(items, _addToBillItem(txnData, txnType));
    if (hasLiveBill) {
      items.push(_editScheduleItem());
    }
    _pushMenuItems(items, _removeFromBillItem(txnData));
    items.push({
      label: '⇄ Make Transfer',
      action: 'make-transfer',
      separator: false,
    });
    if (isPlaid) {
      items.push(txnData.isHidden
        ? { label: '👁 Unhide', action: 'unhide', separator: false }
        : _hideItem(txnData, isPending && isMatchedPair));
    }
    if ((isPlaid || isPlaidConverted) && txnData.amountModified) {
      items.push({
        label: '↺ Reset amount to Plaid',
        action: 'reset-plaid-amount',
        separator: false,
      });
    }
    items.push({
      label: '🔍 Inspect Match',
      action: 'inspect-match',
      separator: false,
    });
    return _appendInspectMenuItem(_lockWaitingMatchItems(items), txnData);
  }

  // ── Virtual BILL_FUTURE gets its own menu: mark paid, modify, skip ──
  // These are virtual rows (no DB record) — actions trigger materialization.
  // Split and transfer are not available because there is no DB row to
  // attach child rows or transfer_pair_id to.
  if (isBillFuture) {
    const markPaidLabel = txnData.amount < 0 ? '✅ Mark Paid' : '✅ Mark Received';
    items.push({
      label: markPaidLabel,
      action: 'mark-paid',
      separator: false,
    });
    items.push({
      label: '✏️ Modify',
      action: 'modify',
      separator: false,
    });
    items.push(_editScheduleItem());
    if (_canMatchNotYetDueRow(txnType, txnData.accountId, accounts)) {
      items.push({
        label: '🔗 Match to Transaction',
        action: 'match-to-adjacent',
        separator: false,
      });
    }
    items.push({
      label: '⏭ Skip Occurrence',
      action: 'skip-occurrence',
      separator: false,
      destructive: true,
    });
    return _appendInspectMenuItem(items, txnData);
  }

  // "Modify" — manual transactions, MANUAL_FUTURE, and PLAID_CONVERTED
  const showModify = isManual || isManualFuture || isPlaidConverted;
  if (showModify) {
    items.push({
      label: '✏️ Modify',
      action: 'modify',
      separator: false,
    });
  }

  // "Edit Schedule" — any materialized, approved, or converted row whose bill still exists
  if (hasLiveBill) {
    items.push(_editScheduleItem());
  }
  _pushMenuItems(items, _removeFromBillItem(txnData));

  // "Hide" / "Unhide" — plaid cleared and plaid pending in linked accounts
  if (isPlaid) {
    if (txnData.isHidden) {
      items.push({
        label: '👁 Unhide',
        action: 'unhide',
        separator: false,
      });
    } else {
      items.push(_hideItem(txnData, false));
    }
  }

  // "Reset amount to Plaid" — visible only when the user has overridden the
  // original Plaid-reported amount. Restores the value from plaid_raw_blob
  // and clears the amount_modified flag.
  if ((isPlaid || isPlaidConverted) && txnData.amountModified) {
    items.push({
      label: '↺ Reset amount to Plaid',
      action: 'reset-plaid-amount',
      separator: false,
    });
  }

  // "Reset transaction to Plaid" — every bank row, pending or posted, that is not on a waiting match.
  // Strips the user's changes and puts the bank's amount and date back.
  if (_canResetToPlaid(txnData)) {
    items.push(_resetToPlaidItem());
  }

  // "This is a Bill" — plaid, manual, plaid-converted, pending (NOT scheduled, missing, split, opening, orphaned)
  const showBill = !isLinkedToBill && (isPlaid || (isManual && !isOrphaned) || isPlaidConverted || isPending);
  if (showBill) {
    items.push({
      label: '📅 This is a Bill',
      action: 'this-is-a-bill',
      separator: false,
    });
  }
  _pushMenuItems(items, _addToBillItem(txnData, txnType));

  // "Make Transfer" — plaid, manual, plaid-converted, pending, MANUAL_FUTURE, missing
  // (NOT split, opening balance, orphaned, matched, BILL_FUTURE)
  const showTransfer = isPlaid || isManual || isPlaidConverted || isPending || isManualFuture || isMissing;
  if (showTransfer) {
    items.push({
      label: '⇄ Make Transfer',
      action: 'make-transfer',
      separator: false,
    });
  }

  // "Match to Transaction" — MANUAL_CLEARED in linked depository accounts.
  // When a user hand-enters a transaction and Plaid later delivers the real
  // one, this lets them merge metadata onto the Plaid row instead of
  // deleting and re-entering.
  if (isManual && _isLinkedNonInvestmentAccount(txnData.accountId, accounts)) {
    items.push({
      label: '🔗 Match to Transaction',
      action: 'match-to-adjacent',
      separator: false,
    });
  }
  // A row not yet due too: its bank row may already be there as a pending hold.
  if (_canMatchNotYetDueRow(txnType, txnData.accountId, accounts)) {
    items.push({
      label: '🔗 Match to Transaction',
      action: 'match-to-adjacent',
      separator: false,
    });
  }
  if (isPlaidConverted) {
    items.push({
      label: '🔗 Match to Transaction',
      action: 'match-to-adjacent',
      separator: false,
    });
  }

  // Visual separator before destructive actions
  if (items.length > 0) {
    items[items.length - 1].separator = true;
  }

  if (canDeleteRow(txnType)) {
    items.push({
      label: '🗑️ Delete',
      action: 'delete',
      separator: false,
      destructive: true,
    });
  }

  _appendInspectMenuItem(items, txnData);

  // Remove trailing separator if delete wasn't added
  if (items.length > 0 && !items[items.length - 1].destructive && items[items.length - 1].action !== 'inspect-data') {
    items[items.length - 1].separator = false;
  }

  return items;
}

// ─── Show / Dismiss the floating menu ─────────────────────────

function _showContextMenu(cursorX, cursorY, menuItems, txnData) {
  const menuEl = document.getElementById('txn-context-menu');
  if (!menuEl) return;

  // Build menu HTML
  let html = '';
  menuItems.forEach(item => {
    const destructiveClass = item.destructive ? ' ctx-destructive' : '';
    const disabledClass = item.disabled ? ' ctx-disabled' : '';
    const disabledAttr = item.disabled ? ' disabled aria-disabled="true"' : '';
    const titleAttr = item.disabled && item.disabledReason ? ` title="${escapeHtml(item.disabledReason)}"` : '';
    html += `<button class="ctx-menu-item${destructiveClass}${disabledClass}" data-action="${item.action}"${disabledAttr}${titleAttr}>${item.label}</button>`;
    if (item.separator) {
      html += '<div class="ctx-menu-separator"></div>';
    }
  });
  menuEl.innerHTML = html;

  // Attach click handlers — use event delegation on the menu container
  menuEl.onclick = (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn || btn.disabled) return;
    _dismissContextMenu();
    _dispatchContextAction(btn.dataset.action, txnData);
  };

  // Position near cursor, clamped to viewport
  menuEl.classList.remove('hidden');
  const menuRect = menuEl.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  let posX = cursorX;
  let posY = cursorY;

  // Prevent overflow off right edge
  if (posX + menuRect.width > viewportWidth - 8) {
    posX = viewportWidth - menuRect.width - 8;
  }
  // Prevent overflow off bottom edge
  if (posY + menuRect.height > viewportHeight - 8) {
    posY = viewportHeight - menuRect.height - 8;
  }

  menuEl.style.left = `${posX}px`;
  menuEl.style.top = `${posY}px`;
}

function _dismissContextMenu() {
  const menuEl = document.getElementById('txn-context-menu');
  if (menuEl) {
    menuEl.classList.add('hidden');
    menuEl.onclick = null;
  }
}

// ─── Action dispatcher ────────────────────────────────────────

function _dispatchContextAction(action, txnData) {
  switch (action) {
    case 'modify':
      _handleContextModify(txnData);
      break;
    case 'this-is-a-bill':
      _handleContextThisIsABill(txnData);
      break;
    case 'add-to-bill':
      openAddToBillModal(txnData);
      break;
    case 'remove-from-bill':
      removeFromBillFromMenu(txnData);
      break;
    case 'make-transfer':
      _handleContextMakeTransfer(txnData);
      break;
    case 'delete':
      _handleContextDelete(txnData);
      break;
    case 'match-to-adjacent':
      _handleContextMatchToAdjacent(txnData);
      break;
    case 'force-match':
      _handleContextForceMatch(txnData);
      break;
    case 'move-to-account':
      _handleContextMoveToAccount(txnData);
      break;
    case 'delete-missing':
      _handleContextDeleteMissing(txnData);
      break;
    case 'approve-match':
      _handleContextApproveMatch(txnData);
      break;
    case 'approve-all-matches':
      _handleContextApproveAllMatches(txnData);
      break;
    case 'unmatch':
      _handleContextUnmatch(txnData);
      break;
    case 'mark-visible-reviewed':
      _handleContextMarkVisibleReviewed();
      break;
    case 'mark-paid':
      _handleContextMarkPaid(txnData);
      break;
    case 'mark-paid-missing':
      _handleContextMarkPaidMissing(txnData);
      break;
    case 'skip-occurrence':
      _handleContextSkipOccurrence(txnData);
      break;
    case 'edit-schedule':
      _handleContextEditSchedule(txnData);
      break;
    case 'hide':
      _handleContextHide(txnData);
      break;
    case 'unhide':
      _handleContextUnhide(txnData);
      break;
    case 'reset-plaid-amount':
      _handleContextResetPlaidAmount(txnData);
      break;
    case 'reset-to-plaid':
      _handleContextResetToPlaid(txnData);
      break;
    case 'use-bank-amount':
      _handleContextUseBankAmount(txnData);
      break;
    case 'inspect-data':
      _handleContextInspectData(txnData);
      break;
    case 'inspect-match':
      _handleContextInspectMatch(txnData);
      break;
    case 'edit-investment-balance':
      _handleContextEditInvestmentBalance(txnData);
      break;
    case 'add-trending':
      _openAddTrendingModal(txnData.accountId);
      break;
    case 'delete-trending':
      _handleContextDeleteTrending(txnData);
      break;
    default:
      console.warn('Unknown context menu action:', action);
  }
}

// ─── Action handlers ──────────────────────────────────────────

/**
 * RC-2: Modify — open edit modal for manual transactions.
 *        For virtual BILL_FUTURE rows the modal opens pre-filled with
 *        bill data; on save the backend materializes it first, then
 *        applies the edits (handled transparently by the update route).
 */
function _handleContextModify(txnData) {
  if (typeof openEditManualTransactionModal === 'function') {
    openEditManualTransactionModal(txnData.txnId);
  } else {
    showStatus('Edit modal not available', 'error');
  }
}

/**
 * RC-3: This is a Bill — open inline bill modal with transaction data pre-filled.
 * Replaces the old page-navigation flow (bills.html?prefill=…).
 */
function _handleContextThisIsABill(txnData) {
  const txn = transactions.find(findTxn => findTxn.transaction_id === txnData.txnId);

  const prefillData = {
    description: txn?.name || txnData.name || '',
    amount: Math.abs(txnData.amount),
    type: txnData.amount < 0 ? 'debit' : 'credit',
    account_id: txnData.accountId,
    user_category: txn?.user_category || txnData.userCategory || '',
    merchant_name: txn?.merchant_name || txnData.merchantName || '',
    plaid_name: txn?.name || txnData.name || '',
    pfc_detailed: txn?.personal_finance_category?.detailed
      || txnData.pfcDetailed
      || '',
  };

  _openInlineBillModal(null, { prefill: prefillData });
}

/**
 * Edit Schedule — fetch the bill and open the inline bill modal in edit mode.
 * Used for any row that carries a bill_id whose bill still exists.
 */
async function _handleContextEditSchedule(txnData) {
  if (!txnData.billId) {
    showStatus('No bill schedule found for this transaction', 'error');
    return;
  }

  try {
    showStatus('Loading bill schedule…', 'info');
    const bill = await fetchBill(txnData.billId);
    clearStatus();
    _openInlineBillModal(txnData.billId, { bill });
  } catch (fetchError) {
    showStatus(`Failed to load bill: ${fetchError.message}`, 'error');
  }
}

/**
 * Shared helper: build accounts list for the bill modal and open it.
 * Converts the transactions-page `accounts` array shape to the
 * {account_id, display_name} format that bills/modal.js expects. Every
 * account goes in with its state: the modal offers only what a picker
 * offers, and keeps the accounts a bill being edited already uses.
 */
function _openInlineBillModal(billId, extraOptions) {
  const billModalAccounts = accounts
    .slice()
    .sort((a, b) => {
      const nameA = a.bank_name ? `${a.bank_name} - ${a.custom_name || a.account_name}` : (a.custom_name || a.account_name || '');
      const nameB = b.bank_name ? `${b.bank_name} - ${b.custom_name || b.account_name}` : (b.custom_name || b.account_name || '');
      return nameA.localeCompare(nameB);
    })
    .map(acct => ({
      account_id: acct.account_id,
      display_name: acct.bank_name
        ? `${acct.bank_name} - ${acct.custom_name || acct.account_name || 'Account'} (${acct.mask || '****'})`
        : `${acct.custom_name || acct.account_name || 'Account'} (${acct.mask || '****'})`,
      transfer_label: acct.transfer_label || null,
      is_closed: Boolean(acct.is_closed),
      is_hidden: Boolean(acct.is_hidden),
      is_archived: Boolean(acct.is_archived),
      status: acct.status || null,
    }));

  // A save and a Pause or Resume both answer with the bill's rebuilt
  // forecast rows, which patch the cache the same way.
  const applyBillResult = (result) => {
    // Granular Dexie cache update using the virtual transaction data
    // returned by the bill CRUD endpoints.
    const purgedIds = result.purged_virtual_ids || [];
    const newVirtuals = result.affected_virtual_transactions || [];

    purgedIds.forEach(virtualId => _removeCachedTransaction(virtualId));
    newVirtuals.forEach(virtualTxn => _replaceCachedTransaction(virtualTxn.transaction_id, virtualTxn));

    // Wipe the stored ETag so the next reload downloads the full list;
    // until then the patched rows are what the page draws first.
    if (window.txnDB) {
      window.txnDB.setMeta('etag', null).catch(() => {});
    }

    renderTransactionTable();
  };

  openBillModal(billId, Object.assign({
    accounts: billModalAccounts,
    categories: availableCategories,
    onSave: applyBillResult,
    onToggle: applyBillResult,
  }, extraOptions));
}

/**
 * RC-4: Delete — delegates to existing deleteManualTransaction()
 */
function _handleContextDelete(txnData) {
  if (typeof deleteManualTransaction === 'function') {
    deleteManualTransaction(txnData.txnId);
  } else {
    showStatus('Delete function not available', 'error');
  }
}

/**
 * RC-5: Make Transfer — open transfer assignment modal
 */
function _handleContextMakeTransfer(txnData) {
  if (typeof openTransferAssignmentModal === 'function') {
    openTransferAssignmentModal(txnData.txnId, txnData.accountId, txnData.amount);
  } else {
    showStatus('Transfer assignment not available', 'error');
  }
}

// ─── Reconciliation quick-fix context menu handlers ─────────

/**
 * Match to Transaction: enters pick mode so the user can click the bank
 * transaction the row belongs to. Delegates to the reconciliation module.
 */
function _handleContextMatchToAdjacent(txnData) {
  if (typeof enterMatchToTransactionPickMode === 'function') {
    enterMatchToTransactionPickMode(txnData.txnId);
  } else {
    showStatus('Match to Transaction not available', 'error');
  }
}

/**
 * Force-match: enters pick mode so user can click any plaid transaction
 * to force-match the orphan to. Delegates to reconciliation module.
 */
function _handleContextForceMatch(txnData) {
  if (typeof enterForceMatchPickMode === 'function') {
    enterForceMatchPickMode(txnData.txnId);
  } else {
    showStatus('Force match not available', 'error');
  }
}

/**
 * Move orphan to a manual/converted account via the account picker modal.
 */
function _handleContextMoveToAccount(txnData) {
  if (typeof openRelocateAccountPicker === 'function') {
    openRelocateAccountPicker(txnData.txnId);
  } else {
    showStatus('Move to account not available', 'error');
  }
}

/**
 * Delete a missing/orphaned transaction permanently.
 */
async function _handleContextDeleteMissing(txnData) {
  if (!confirm('Delete this transaction permanently?')) return;

  try {
    const batchResult = await resolveReconciliationBatch({ delete_missing: [txnData.txnId] });
    const skippedReason = skippedOrphanReasons(batchResult).get(txnData.txnId);
    if (skippedReason) {
      await applyAffectedAccounts(batchResult);
      showStatus(`Not deleted: ${skippedReason}`, 'error');
      return;
    }
    showStatus('Transaction deleted', 'success');
    await applyRowChangesFromResponse(batchResult, txnData.accountId ? [txnData.accountId] : null);
    renderTransactionTable();
    await checkAndRenderReconciliationBanner();
  } catch (deleteError) {
    showStatus(`Failed to delete transaction: ${deleteError.message}`, 'error');
  }
}

/**
 * Mark a BILL_MISSING or MANUAL_MISSING row as paid in an offline or transitioned account.
 * Transitions BILL_MISSING → MANUAL_CLEARED via the resolve_missing
 * endpoint with action='keep'.
 */
async function _handleContextMarkPaidMissing(txnData) {
  try {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/transactions/resolve_missing/${encodeURIComponent(txnData.txnId)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'keep' }),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      showStatus(data.error || 'Failed to mark as paid', 'error');
      return;
    }

    const paidLabel = txnData.amount < 0 ? 'paid' : 'received';
    showStatus(`Bill marked as ${paidLabel}`, 'success');

    // The response drops the old BILL_MISSING row and carries the new
    // MANUAL_CLEARED one, its transfer partner and any rebuilt opening balance.
    await applyRowChangesFromResponse(data, fallbackAccountIdsForRow(transactions.find((txn) => txn.transaction_id === txnData.txnId)), { siteSettlesLedger: true });

    if (selectedAccountMode === 'single' && selectedAccountId) {
      if (data.affected_balance_history) {
        delete balanceHistoryLookup[txnData.txnId];
        _patchBalanceHistoryCache(txnData.accountId, data.affected_balance_history);
      } else {
        await fetchBalanceHistory(selectedAccountId);
      }
    }
    renderTransactionTable();
  } catch (networkError) {
    showStatus(`Failed to mark as paid: ${networkError.message}`, 'error');
  }
}

/**
 * Approve a single matched transaction — deletes the manual side,
 * the plaid row survives with all migrated metadata intact.
 */
async function _handleContextApproveMatch(txnData) {
  // For merged matched pairs, the approve target is the hidden manual
  // row's transaction_id, not the displayed plaid row's.
  const approveId = txnData.matchManualTxnId || txnData.txnId;
  try {
    const refetchAccountIds = approveFallbackAccountIds(approveId, txnData.accountId);
    const result = await approveMatch(approveId);
    await _applyApprovedMatch(result, refetchAccountIds);
    showStatus('Match approved — manual transaction removed', 'success');
  } catch (approveError) {
    showStatus(`Failed to approve match: ${approveError.message}`, 'error');
  }
}

/**
 * Undo a waiting match from the menu of one of its split pieces. The
 * counterpart to unmatch is the hidden manual row, not the displayed one.
 */
function _handleContextUnmatch(txnData) {
  const manualTxnId = txnData.matchManualTxnId;
  if (!manualTxnId) {
    showStatus('No matched counterpart found for this transaction', 'error');
    return;
  }
  unmatchScheduledTransaction(manualTxnId);
}

/**
 * The ids Approve All Matches sends for the rows in view.
 *
 * A matched pair is found through its hidden manual row. A waiting match
 * whose manual side is split is also found through the Plaid row that
 * shows its pieces: the hidden row has no pieces of its own, so a search or
 * category filter that the pieces satisfy would otherwise leave it out.
 *
 * @param {Array<Object>} visibleRows - Rows that passed the ledger filters.
 * @returns {Array<string>} Manual-side ids, each once.
 */
function _collectApproveAllMatchIds(visibleRows) {
  const approveIds = new Set();

  (visibleRows || []).forEach(txn => {
    if (!txn) return;

    // A "matched" row in the ledger is anything with status === 'matched'
    // (plaid side) or 'bill_matched' (bill side). The backend handles the
    // plaid/manual reparenting, so sending either id from a merged pair
    // resolves the same match.
    if (txn.status === 'matched' || txn.status === 'bill_matched') {
      approveIds.add(txn.matchManualTxnId || txn.transaction_id);
      return;
    }

    if (txn.splits_awaiting_match && txn.match_info && txn.match_info.matched_txn_id) {
      approveIds.add(txn.match_info.matched_txn_id);
    }
  });

  approveIds.delete(undefined);
  approveIds.delete('');
  return Array.from(approveIds);
}

/**
 * The waiting matches Approve All Matches leaves alone because the current
 * view does not show them: another date or account, a search or category
 * filter, or a row the user hid. Hidden ones are counted apart, since
 * nothing on screen hints at them.
 *
 * @param {Array<Object>} allRows - Every row the page holds.
 * @param {Array<Object>} visibleRows - Rows that passed the ledger filters.
 * @returns {{count: number, hiddenCount: number}} hiddenCount is part of count.
 */
function waitingMatchesOutsideView(allRows, visibleRows) {
  const inViewIds = new Set(_collectApproveAllMatchIds(visibleRows));
  const outsideIds = new Set();
  const hiddenIds = new Set();

  (allRows || []).forEach(txn => {
    // Each row names at most one match; ask the collector which, so this
    // never disagrees with what Approve All would send.
    const [matchId] = _collectApproveAllMatchIds([txn]);
    if (!matchId || inViewIds.has(matchId)) return;
    outsideIds.add(matchId);
    if (txn.is_hidden) hiddenIds.add(matchId);
  });

  return { count: outsideIds.size, hiddenCount: hiddenIds.size };
}

/**
 * The sentence that names waiting matches outside the view, or '' when
 * there are none. It always points at Unreviewed only: that view skips the
 * date range and the hidden filter, so it reaches a hidden match in another
 * month where Show hidden alone would not.
 *
 * @param {{count: number, hiddenCount: number}} outside - From waitingMatchesOutsideView.
 * @param {boolean} afterAnApproval - True when this follows matches that
 *   were just approved, so the rest read as "more".
 * @returns {string}
 */
function waitingMatchesOutsideNote(outside, afterAnApproval) {
  const count = (outside && outside.count) || 0;
  const hiddenCount = (outside && outside.hiddenCount) || 0;
  if (!count) return '';

  const single = count === 1;
  const more = afterAnApproval ? ' more' : '';
  const subject = single ? `1${more} waiting match` : `${count}${more} waiting matches`;
  const remedy = `turn on Unreviewed only to include ${single ? 'it' : 'them'}`;

  if (hiddenCount === count) {
    return `${subject} ${single ? 'is' : 'are'} hidden; ${remedy}.`;
  }
  const where = `${subject} ${single ? 'is' : 'are'} outside this view`;
  if (hiddenCount === 0) return `${where}; ${remedy}.`;
  return `${where}, ${hiddenCount} of them hidden; ${remedy}.`;
}

/**
 * Reasons the API left matches waiting during a bulk approval, one phrase
 * per non-zero skip count. Each phrase carries its own remedy so the user
 * knows what to change before approving again.
 * @param {Object} result - Response from the approve-all-matches call.
 * @returns {string[]}
 */
function _approveAllSkipReasons(result) {
  const reasons = [];
  const skippedBothSplit = (result && result.skipped_both_split) || 0;
  const skippedTransferBankRow = (result && result.skipped_transfer_bank_row) || 0;
  if (skippedBothSplit > 0) {
    reasons.push(`${skippedBothSplit} left waiting because both rows are split (unmatch first)`);
  }
  if (skippedTransferBankRow > 0) {
    reasons.push(`${skippedTransferBankRow} left waiting because the bank row is a transfer (unmatch first)`);
  }
  return reasons;
}

/**
 * Warning toast text for a bulk approval that skipped some matches.
 * @param {number} approvedCount
 * @param {string[]} skipReasons - From _approveAllSkipReasons.
 * @returns {string}
 */
function _buildApproveAllWarning(approvedCount, skipReasons) {
  return `Approved ${approvedCount} match(es); ${skipReasons.join('; ')}.`;
}

/**
 * Approve every matched transaction in the current filtered view.
 * Collects the IDs visible in the ledger (honoring search, date filter,
 * hide-transfers, etc.) and asks the backend to approve only those —
 * rather than sweeping every match across every account.
 */
async function _handleContextApproveAllMatches() {
  const visibleRows = Array.isArray(visibleTransactions) ? visibleTransactions : [];
  const matchedIds = _collectApproveAllMatchIds(visibleRows);

  if (matchedIds.length === 0) {
    const outsideNote = waitingMatchesOutsideNote(
      waitingMatchesOutsideView(transactions, visibleRows), false,
    );
    showStatus(`No matched transactions in the current view.${outsideNote ? ` ${outsideNote}` : ''}`, 'info');
    setTimeout(() => clearStatus(), outsideNote ? 8000 : 2500);
    return;
  }

  const confirmMsg = `Approve ${matchedIds.length} matched transaction(s) in the current view? This will permanently delete the manual counterpart for each.`;
  if (!confirm(confirmMsg)) return;

  try {
    const result = await approveAllMatches(matchedIds);
    await applyAffectedAccounts(result);
    const skipReasons = _approveAllSkipReasons(result);
    const resultMessage = skipReasons.length > 0
      ? _buildApproveAllWarning(result.approved_count, skipReasons)
      : `Approved ${result.approved_count} match(es).`;
    const resultType = skipReasons.length > 0 ? 'warning' : 'success';
    _invalidateTransactionCache();
    await fetchAllTransactions(true);
    await refreshSelectedLedgerAfterAffected(result);
    renderTransactionTable();

    // Only the refreshed rows can say what is still waiting; a match hidden
    // from this view was never sent, and the approved count does not show
    // it. The message is shown once, here: a warning is a toast, and a
    // second call would stack a second one.
    const outsideNote = waitingMatchesOutsideNote(
      waitingMatchesOutsideView(transactions, visibleTransactions), true,
    );
    showStatus(outsideNote ? `${resultMessage} ${outsideNote}` : resultMessage, resultType);
  } catch (approveError) {
    showStatus(`Failed to approve matches: ${approveError.message}`, 'error');
  }
}

/**
 * Clear the pulsing unreviewed dot from every visible transaction.
 * Scoped to the filtered/search view so users can chunk their review work
 * without accidentally acknowledging rows they haven't looked at yet.
 */
async function _handleContextMarkVisibleReviewed() {
  const visibleRows = Array.isArray(visibleTransactions) ? visibleTransactions : [];
  const unreviewedIds = visibleRows
    .filter(txn => txn && txn.reviewed === false && txn.transaction_id)
    .map(txn => txn.transaction_id);

  if (unreviewedIds.length === 0) {
    const outside = unreviewedRowsOutsideView(transactions, visibleRows);
    showStatus(markVisibleReviewedMessage(0, outside), 'info');
    setTimeout(() => clearStatus(), outside.count ? 8000 : 2500);
    return;
  }

  try {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/transactions/mark_reviewed`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transaction_ids: unreviewedIds }),
      }
    );
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to mark transactions reviewed');
    }

    // Patch the local cache in place so the dots disappear immediately
    // without a full refetch.
    const updatedSet = new Set(data.updated_ids || unreviewedIds);
    for (const txn of transactions) {
      if (updatedSet.has(txn.transaction_id)) txn.reviewed = true;
    }
    _cacheTransactions(transactions);
    renderTransactionTable();
    renderAccountsSidebar();

    const outside = unreviewedRowsOutsideView(transactions, visibleRows);
    showStatus(
      markVisibleReviewedMessage(data.updated_count || unreviewedIds.length, outside),
      'success',
    );
    setTimeout(() => clearStatus(), outside.count ? 8000 : 2500);
  } catch (markError) {
    showStatus(`Failed to mark reviewed: ${markError.message}`, 'error');
  }
}


// ─── Bill-future specific context menu handlers ─────────────

/**
 * Mark Paid: materializes a virtual BILL_FUTURE occurrence into a real
 * MANUAL_FUTURE row in the database. The backend handles the state
 * machine transition (BILL_FUTURE → MANUAL_FUTURE via MATERIALIZE) and
 * adds the occurrence to Bill.skipped_future_occurrences so the virtual slot
 * is suppressed on the next fetch.
 *
 * The row appears in-place in the scheduled block after refresh, now
 * rendered as a materialized bill-originated MANUAL_FUTURE with the 📝
 * badge instead of the greyed-out 📅 bill badge.
 */
async function _handleContextMarkPaid(txnData) {
  try {
    // The update route detects virtual IDs (bill_{id}_occ_{N}) and
    // materializes automatically. Sending an empty payload triggers
    // materialization without changing any fields.
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/transactions/${encodeURIComponent(txnData.txnId)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      showStatus(data.error || 'Failed to mark as paid', 'error');
      return;
    }

    showStatus('Marked as paid — occurrence materialized', 'success');

    // The response drops the virtual BILL_FUTURE row and any counterpart, and
    // carries the materialized MANUAL_FUTURE row and its transfer partner.
    await applyRowChangesFromResponse(data, fallbackAccountIdsForRow(transactions.find((txn) => txn.transaction_id === txnData.txnId)), { siteSettlesLedger: true });

    if (selectedAccountMode === 'single' && selectedAccountId) {
      if (data.affected_balance_history) {
        _patchBalanceHistoryCache(txnData.accountId, data.affected_balance_history);
      } else {
        await fetchBalanceHistory(selectedAccountId);
      }
    }
    renderTransactionTable();
  } catch (networkError) {
    showStatus(`Failed to mark as paid: ${networkError.message}`, 'error');
  }
}


/**
 * Skip Occurrence: adds the occurrence number to the bill's
 * skipped_future_occurrences list so it no longer appears in the scheduled
 * future block. Delegates to the existing skipBillOccurrence() in
 * manual-transactions.js.
 */
function _handleContextSkipOccurrence(txnData) {
  if (!txnData.billId) {
    showStatus('Cannot skip — no bill associated', 'error');
    return;
  }
  // Find the full transaction object from the cached list to get the
  // occurrence date for the skip endpoint.
  const txn = transactions.find(findTxn => findTxn.transaction_id === txnData.txnId);
  const occurrenceDate = txn?.date || '';
  if (!occurrenceDate) {
    showStatus('Cannot determine occurrence date', 'error');
    return;
  }

  if (typeof skipBillOccurrence === 'function') {
    skipBillOccurrence(txnData.billId, occurrenceDate);
  } else {
    showStatus('Skip function not available', 'error');
  }
}


// ─── Hide / Unhide handlers ──────────────────────────────────

/**
 * Hide a plaid transaction — out of the main ledger view and the summaries;
 * its amount still counts in the balance.
 * Common use cases: reversed fees (debit + credit pair), micro-deposits,
 * and hotel pre-auth holds.
 */
async function _handleContextHide(txnData) {
  try {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/transactions/${encodeURIComponent(txnData.txnId)}/hide`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hide: true }),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      showStatus(data.error || 'Failed to hide transaction', 'error');
      return;
    }

    showStatus('Transaction hidden', 'success');
    // The API marks a row reviewed when it hides it; the row it returns
    // carries that, so the row leaves the unreviewed count and queue now.
    await applyRowChangesFromResponse(
      data,
      fallbackAccountIdsForRow(transactions.find((txn) => txn.transaction_id === txnData.txnId)),
    );
    renderTransactionTable();
    renderAccountsSidebar();
  } catch (networkError) {
    showStatus(`Failed to hide transaction: ${networkError.message}`, 'error');
  }
}

/**
 * Unhide a plaid transaction — restores it to the ledger view and summaries.
 */
async function _handleContextUnhide(txnData) {
  try {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/transactions/${encodeURIComponent(txnData.txnId)}/hide`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hide: false }),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      showStatus(data.error || 'Failed to unhide transaction', 'error');
      return;
    }

    showStatus('Transaction unhidden', 'success');
    // The API marks a row reviewed when it unhides it too; the row it returns
    // carries that, so the row has no stale dot.
    await applyRowChangesFromResponse(
      data,
      fallbackAccountIdsForRow(transactions.find((txn) => txn.transaction_id === txnData.txnId)),
    );
    renderTransactionTable();
    renderAccountsSidebar();
  } catch (networkError) {
    showStatus(`Failed to unhide transaction: ${networkError.message}`, 'error');
  }
}

/**
 * Reset a plaid transaction's amount to the value recorded in
 * plaid_raw_blob. Clears amount_modified, triggers a balance walk on
 * the backend, and refreshes the affected account so the ledger and
 * balance history reflect the restored amount.
 */
async function _handleContextResetPlaidAmount(txnData) {
  try {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/transactions/${encodeURIComponent(txnData.txnId)}/reset-plaid-amount`,
      { method: 'POST' }
    );

    const data = await response.json();

    if (!response.ok) {
      showStatus(data.error || 'Failed to reset amount', 'error');
      return;
    }

    // The response carries the row, its transfer partner, the opening-balance
    // row, the rows of an investment account or split parent the reset
    // rewrote, and the rewritten ledger rows. Without the fields the row's
    // account is fetched again, and every account when the row is half of a
    // transfer.
    const affectedAccountId = txnData.accountId;
    await applyRowChangesFromResponse(
      data,
      fallbackAccountIdsForRow(transactions.find((txn) => txn.transaction_id === txnData.txnId)),
      { siteSettlesLedger: true },
    );
    if (selectedAccountMode === 'single' && selectedAccountId && selectedAccountId === affectedAccountId) {
      if (data.affected_balance_history) {
        _patchBalanceHistoryCache(affectedAccountId, data.affected_balance_history);
      } else {
        await fetchBalanceHistory(affectedAccountId);
      }
    }
    renderTransactionTable();
    showStatus(data.message || 'Plaid amount restored', 'success');
  } catch (networkError) {
    showStatus(`Failed to reset amount: ${networkError.message}`, 'error');
  }
}

/** What the Reset transaction to Plaid confirm tells the user before anything is sent. */
const RESET_TO_PLAID_CONFIRM_TEXT = [
  "Reset this transaction to the bank's data?",
  '',
  "- The amount and date go back to the bank's. The name, memo, category, bill link, splits and hidden state are cleared, and the transaction is marked unreviewed.",
  "- If it was matched to a bill, that bill's occurrence comes back as its own row.",
  '- A hand-entered transaction that was merged into this one by an approved match does not come back.',
].join('\n');

/**
 * The success message for a reset, from the response's two outcome fields.
 *
 * @param {Object|null} data - The parsed success response.
 * @returns {string}
 */
function _resetToPlaidSuccessMessage(data) {
  if (data && data.rematched) {
    return "Transaction reset to Plaid. The bill's occurrence was matched to another bank transaction.";
  }
  if (data && data.recreated_transaction_id) {
    return "Transaction reset to Plaid. The bill's occurrence is back as its own row.";
  }
  return 'Transaction reset to Plaid';
}

/**
 * Reset a pending or posted bank row to the bank's data. The API refuses with a
 * sentence for the user (a transfer half, a waiting match); it is shown as is.
 */
async function _handleContextResetToPlaid(txnData) {
  if (!confirm(RESET_TO_PLAID_CONFIRM_TEXT)) {
    return;
  }

  // Used only when the response carries no changed rows.
  const refetchAccountIds = txnData.accountId ? [txnData.accountId] : null;

  try {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/transactions/${encodeURIComponent(txnData.txnId)}/reset-to-plaid`,
      { method: 'POST' }
    );

    if (!response.ok) {
      const errorData = await response.json().catch(() => null);
      showStatus((errorData && errorData.error) || 'Failed to reset transaction', 'error');
      return;
    }

    const data = await response.json().catch(() => null);

    showStatus(_resetToPlaidSuccessMessage(data), 'success');
    await applyRowChangesFromResponse(data, refetchAccountIds);
    renderTransactionTable();
  } catch (networkError) {
    showStatus(`Failed to reset transaction: ${networkError.message}`, 'error');
  }
}

/**
 * Open the split editor on a piece's parent with the bank's amount already in
 * the amount input. Nothing is sent until the user rebalances and saves.
 */
function _handleContextUseBankAmount(txnData) {
  const parentTxn = txnData.parentTransaction;
  if (!_canUseBankAmount(parentTxn)) return;
  modifySplitModal(parentTxn.transaction_id, { parentAmount: Number(parentTxn.plaid_amount) });
}

// ─── Inspect Data handler ─────────────────────────────────────

/**
 * Inspect Data: opens a side-by-side view of the immutable Plaid raw
 * blob and the app's current working data for a plaid-sourced transaction.
 */
function _handleContextInspectData(txnData) {
  if (typeof openInspectDataModal === 'function') {
    openInspectDataModal(txnData);
  } else {
    showStatus('Inspect data modal not available', 'error');
  }
}

/**
 * Inspect Match — side-by-side comparison of the displayed Plaid row
 * and the hidden matched manual/scheduled counterpart.
 * Both datasets are already in the frontend transactions array.
 */
function _handleContextInspectMatch(txnData) {
  if (typeof openInspectDataModal !== 'function') {
    showStatus('Inspect data modal not available', 'error');
    return;
  }

  const matchedTxnId = txnData.matchManualTxnId;
  if (!matchedTxnId) {
    showStatus('No matched counterpart found for this transaction', 'error');
    return;
  }

  const matchedTxn = transactions.find(txn => txn.transaction_id === matchedTxnId);
  if (!matchedTxn) {
    showStatus('Matched transaction not found in local data', 'error');
    return;
  }

  const sourceLabel = matchedTxn.source === 'scheduled'
    ? 'Matched Scheduled Transaction'
    : 'Matched Manual Transaction';

  openInspectDataModal({
    ...txnData,
    relatedData: matchedTxn,
    relatedTitle: sourceLabel,
    forceLocal: true,
  });
}

/**
 * Mark the transaction cache as stale so the next fetchAllTransactions(true)
 * pulls fresh data from the server. The cached rows are preserved in IndexedDB
 * (not deleted) — _cacheTransactions() will atomically replace them once the
 * fresh network response arrives, preventing a window where the cache is empty.
 */
function _invalidateTransactionCache() {
  // Clear cached ETag so the next fetch doesn't short-circuit with 304
  if (typeof _fetchTransactionsFromServer !== 'undefined') {
    _fetchTransactionsFromServer._cachedEtag = null;
  }
  // Zero the cache stamp but keep the rows: the page still draws them first,
  // and the missing ETag makes the next load a full download that replaces them.
  if (window.txnDB) {
    window.txnDB.setMeta('etag', null).catch(function() {});
    window.txnDB.setMeta('cached_at', 0).catch(function() {});
  }
}

/**
 * The accounts the given cached rows sit in, for a batch save's fallback
 * refetch. Null (every account) when none of the rows is cached.
 *
 * @param {Array<string>} rowIds Transaction ids.
 * @returns {Array<string>|null}
 */
function _accountIdsOfRows(rowIds) {
  const wanted = new Set(rowIds);
  const accountIds = new Set();
  transactions.forEach((txn) => {
    if (wanted.has(txn.transaction_id) && txn.account_id) accountIds.add(txn.account_id);
  });
  return accountIds.size > 0 ? Array.from(accountIds) : null;
}

/**
 * Batch unhide: unhides all currently selected hidden transactions.
 * Uses the data-driven _selectedHiddenTxnIds set so off-screen rows
 * (not in the DOM due to virtual scroll) are included.
 */
async function batchUnhideSelected() {
  // Merge DOM-checked IDs into the data set (covers the visible rows)
  const checkboxes = document.querySelectorAll('.hidden-txn-checkbox:checked');
  checkboxes.forEach(cb => _selectedHiddenTxnIds.add(cb.dataset.txnId));

  const transactionIds = Array.from(_selectedHiddenTxnIds);

  if (transactionIds.length === 0) {
    showStatus('No hidden transactions selected', 'error');
    return;
  }

  try {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/transactions/batch-unhide`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transaction_ids: transactionIds }),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      showStatus(data.error || 'Failed to unhide transactions', 'error');
      return;
    }

    showStatus(`Unhid ${data.unhidden_count} transaction(s)`, 'success');
    await applyRowChangesFromResponse(data, _accountIdsOfRows(transactionIds));
    renderTransactionTable();
  } catch (networkError) {
    showStatus(`Failed to batch unhide: ${networkError.message}`, 'error');
  }
}

/**
 * Batch unhide all hidden transactions visible in current filter view.
 * Uses the data-driven _hiddenTxnIdSet so all hidden transactions are
 * included regardless of virtual scroll position.
 */
async function batchUnhideAll() {
  const transactionIds = Array.from(_hiddenTxnIdSet);

  if (transactionIds.length === 0) {
    showStatus('No hidden transactions to unhide', 'error');
    return;
  }

  if (!confirm(`Unhide all ${transactionIds.length} hidden transaction(s)?`)) return;

  try {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/transactions/batch-unhide`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transaction_ids: transactionIds }),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      showStatus(data.error || 'Failed to unhide transactions', 'error');
      return;
    }

    showStatus(`Unhid all ${data.unhidden_count} transaction(s)`, 'success');
    await applyRowChangesFromResponse(data, _accountIdsOfRows(transactionIds));
    renderTransactionTable();
  } catch (networkError) {
    showStatus(`Failed to batch unhide: ${networkError.message}`, 'error');
  }
}


// ─── Investment trending context menu handlers ──────────────

/**
 * Edit Account Balance: opens a focused modal to edit balance_at_date
 * on a trending row. PATCH /api/transactions/<id>/investment-balance
 */
function _handleContextEditInvestmentBalance(txnData) {
  const txn = transactions.find(t => t.transaction_id === txnData.txnId);
  const currentBalance = txn?.balance_at_date ?? '';
  const txnDate = txn?.date || txnData.txnDate || '';

  // Find account name for display
  const account = accounts.find(a => a.account_id === txnData.accountId);
  const accountName = account?.name || account?.official_name || 'Account';

  // Build and show the modal
  let overlay = document.getElementById('edit-balance-modal');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'edit-balance-modal';
    overlay.className = 'modal-overlay hidden';
    document.body.appendChild(overlay);
  }

  overlay.innerHTML = `
    <div class="modal modal-edit-balance">
      <div class="modal-header">
        <h2>💰 Edit Account Balance</h2>
        <button class="modal-close" id="edit-balance-close">✕</button>
      </div>
      <div class="modal-body">
        <p class="edit-balance-context">
          <strong>${escapeHtml(accountName)}</strong> — ${escapeHtml(txnDate)}
        </p>
        <div class="form-group">
          <label for="edit-balance-input">Account Balance ($)</label>
          <input type="number" id="edit-balance-input" step="0.01"
                 value="${currentBalance}" placeholder="e.g. 53000.00"
                 autofocus>
        </div>
      </div>
      <div class="modal-footer">
        <button class="secondary" id="edit-balance-cancel">Cancel</button>
        <button class="primary" id="edit-balance-save">Save</button>
      </div>
    </div>
  `;

  overlay.classList.remove('hidden');

  // Wire up events
  const closeModal = () => overlay.classList.add('hidden');
  document.getElementById('edit-balance-close').onclick = closeModal;
  document.getElementById('edit-balance-cancel').onclick = closeModal;
  overlay.onclick = (e) => { if (e.target === overlay) closeModal(); };

  const input = document.getElementById('edit-balance-input');
  input.focus();
  input.select();

  const saveBalance = async () => {
    const newBalance = parseFloat(input.value);
    if (isNaN(newBalance)) {
      showStatus('Please enter a valid dollar amount', 'error');
      return;
    }

    try {
      const response = await authenticatedFetch(
        `${BACKEND_URL}/api/transactions/${encodeURIComponent(txnData.txnId)}/investment-balance`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ balance_at_date: newBalance }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        showStatus(data.error || 'Failed to update balance', 'error');
        return;
      }

      closeModal();

      // The response drops a deleted row (balance set to $0 on the oldest
      // row) and carries every trending row it recalculated. Without the
      // fields the account's rows are fetched again.
      if (data.deleted) {
        showStatus(`Trending row removed (${data.rows_deleted} row${data.rows_deleted !== 1 ? 's' : ''} deleted)`, 'success');
      } else {
        showStatus('Account balance updated', 'success');
      }

      // Accounts first inside the helper: the ledger cache is signed with the
      // account's last_updated, and rendering needs the new balance.
      await applyRowChangesFromResponse(data, [txnData.accountId], { siteSettlesLedger: true });

      if (selectedAccountMode === 'single' && selectedAccountId) {
        await fetchBalanceHistory(selectedAccountId);
      }

      renderTransactionTable();
    } catch (networkError) {
      showStatus(`Failed to update balance: ${networkError.message}`, 'error');
    }
  };

  document.getElementById('edit-balance-save').onclick = saveBalance;
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveBalance();
    if (e.key === 'Escape') closeModal();
  });
}

/**
 * Delete a trending row via the standard manual transaction delete endpoint.
 * The backend state machine now allows DELETE on investment_trending rows.
 */
async function _handleContextDeleteTrending(txnData) {
  if (!confirm('Delete this trending row? The backend will recalculate adjacent months.')) return;

  try {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/transactions/manual/${encodeURIComponent(txnData.txnId)}`,
      { method: 'DELETE' }
    );

    const data = await response.json().catch(() => null);
    if (!response.ok) {
      showStatus((data && data.error) || 'Failed to delete trending row', 'error');
      return;
    }

    showStatus('Trending row deleted', 'success');
    await applyRowChangesFromResponse(data, [txnData.accountId], { siteSettlesLedger: true });
    if (selectedAccountMode === 'single' && selectedAccountId) {
      await fetchBalanceHistory(selectedAccountId);
    }
    renderTransactionTable();
  } catch (networkError) {
    showStatus(`Failed to delete trending row: ${networkError.message}`, 'error');
  }
}
