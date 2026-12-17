// ============================================================
// transactions/row-renderers.js — Type-Dispatched Row Renderers
//
// Each transaction type (or type group) has a dedicated renderer
// that returns the type-specific HTML fragments: badge, category
// cell, action cell, row CSS class, source badge, and display name.
//
// The main renderTransactionTable() classifies each row once via
// getTransactionType(), then dispatches to the appropriate renderer
// here — collapsing 6 parallel classification trees into one.
//
// Depends on: transaction-types.js, utils.js, categories.js
// ============================================================


/**
 * Return the user-facing description for a transaction.
 * Prefers merchant_name from Plaid, falls back to the raw name field,
 * then to the legacy description field for backward compatibility.
 */
function _txnDescription(txn) {
  return txn.merchant_name || txn.name || txn.description || '';
}


/**
 * Render the unpaid / auto-pay badge that flags BILL_FUTURE / BILL_MISSING /
 * MANUAL_MISSING rows. Auto-pay bills get an "AUTO-PAY" badge (payment is
 * expected to happen on its own); everything else gets "UNPAID". When the
 * underlying bill is flagged important the badge switches to an orange
 * pulsing variant — replacing the legacy standalone orange dot so the
 * important state and the unpaid state share a single visual element.
 *
 * @param {Object} txn - Transaction record (uses is_important and auto_pay).
 * @returns {string} HTML fragment including a trailing space.
 */
function _unpaidBillBadge(txn) {
  const isImportant = !!txn.is_important;
  const isAutoPay = !!txn.auto_pay;
  const label = isAutoPay ? 'AUTO-PAY' : 'UNPAID';
  let title;
  if (isAutoPay) {
    title = isImportant
      ? 'Important auto-pay bill — pulses until the payment posts'
      : 'Auto-pay bill — will be paid automatically';
  } else {
    title = isImportant
      ? 'Important unpaid bill — pulses until marked paid'
      : 'Projected bill occurrence not yet paid';
  }
  const cssClass = [
    'unpaid-bill-badge',
    isAutoPay ? 'auto-pay' : '',
    isImportant ? 'is-important' : '',
  ].filter(Boolean).join(' ');
  return `<span class="${cssClass}" title="${title}">${label}</span> `;
}


/**
 * Render the "Modified" badge for plaid transactions whose amount has
 * been overridden by the user. The backend sets amount_modified=true on
 * any bank row, pending included, whose amount was changed via
 * PUT /api/transactions/<id>; reset-plaid-amount clears the flag.
 *
 * The hover names the bank's own amount (`plaid_amount`, ledger sign) so
 * the user can see it without resetting. An API that does not send it
 * gets the generic hover.
 *
 * @param {Object} txn - The transaction record.
 * @returns {string} HTML fragment (possibly empty) to prepend to the description cell.
 */
function _amountModifiedBadge(txn) {
  if (!txn || !txn.amount_modified) return '';
  const bankAmount = (txn.plaid_amount === null || txn.plaid_amount === undefined)
    ? NaN
    : Number(txn.plaid_amount);
  const title = Number.isFinite(bankAmount)
    ? `Bank shows ${_fmtCurrency(bankAmount, txn.iso_currency_code)} — right-click to reset to the bank's amount`
    : 'Amount edited by user — right-click to reset to original Plaid value';
  return `<span class="source-badge amount-modified" title="${escapeHtml(title)}">✎ Modified</span> `;
}


/**
 * The Modified badge for a piece of a split. The flag lives on the parent,
 * so every piece of a modified parent shows it, with the parent's bank amount
 * in the hover; pieces of any other parent show nothing.
 *
 * @param {Object} parentTxn - The split's parent record.
 * @returns {string} HTML fragment (possibly empty).
 */
function _splitPieceModifiedBadge(parentTxn) {
  if (!parentTxn || !parentTxn.amount_modified) return '';
  const bankAmount = (parentTxn.plaid_amount === null || parentTxn.plaid_amount === undefined)
    ? NaN
    : Number(parentTxn.plaid_amount);
  // A piece's menu also offers Reset to Plaid, which removes the split, so
  // the hover names the action that keeps it.
  const title = Number.isFinite(bankAmount)
    ? `Bank shows ${_fmtCurrency(bankAmount, parentTxn.iso_currency_code)} — right-click and choose "↺ Use bank amount" to rebalance the split at the bank's amount`
    : 'Amount edited by user — change it in the split editor';
  return `<span class="source-badge amount-modified" title="${escapeHtml(title)}">✎ Modified</span> `;
}


/**
 * The source badge a split's pieces carry: the one their parent would show.
 * The parent is never drawn, so the pieces speak for it; without this a
 * missing or scheduled parent's pieces would claim to be downloaded.
 *
 * @param {Object} parentCtx - The row context the parent would render with.
 * @returns {{label: string, cssClass: string, title: string}}
 */
function splitPieceSourceBadge(parentCtx) {
  return renderRowByType(parentCtx).sourceBadge;
}


/**
 * The attributes a date or amount cell carries while a closed account
 * freezes it: the cell is not editable, and says why on hover and on click.
 *
 * @param {{reason: string}|null} closedBlock From closedAccountEditBlock.
 * @returns {string} Attribute markup with a leading space, or ''.
 */
function closedLockCellAttrs(closedBlock) {
  if (!closedBlock) return '';
  return ` data-closed-lock="true" title="${escapeHtml(closedBlock.reason)}"`;
}

/**
 * A row's Delete button in its action cell. While a closed account freezes
 * the row, the button stays, disabled, with the reason on it.
 *
 * @param {{txn: Object, txnId: string}} ctx The row's render context.
 * @param {string} title The button's tooltip when it can be pressed.
 * @returns {string} The action cell's markup.
 */
function deleteActionCellHtml(ctx, title) {
  const heldAccounts = typeof accounts === 'undefined' ? [] : accounts;
  const closedBlock = closedAccountEditBlock(ctx.txn, heldAccounts);
  if (closedBlock) {
    const reason = escapeHtml(closedBlock.reason);
    // A disabled button shows no tooltip in some browsers, so the reason
    // sits on a wrapper around it.
    return `<td style="text-align: center;">
        <span class="closed-lock-wrap" title="${reason}"><button class="delete-transaction-btn" disabled aria-label="Delete: ${reason}">🗑</button></span>
      </td>`;
  }
  return `<td style="text-align: center;">
        <button class="delete-transaction-btn" onclick="deleteManualTransaction('${escapeHtml(ctx.txnId)}')" title="${title}">🗑</button>
      </td>`;
}

/**
 * Unlink button for the category cell's button bar.
 *
 * @param {string} txnId - Either side of the transfer pair.
 * @returns {string} HTML for the button.
 */
function _transferUnlinkButton(txnId) {
  return `<button class="transfer-unlink-btn" data-txn-id="${escapeHtml(txnId)}" onclick="unlinkTransfer('${escapeHtml(txnId)}')" title="Break this transfer pair">Unlink</button>`;
}


/**
 * Unlink button for renderers that win dispatch over the transfer renderer.
 * A linked row refuses any category but its partner's, so without this the
 * row has no way out of the pair.
 *
 * @param {RowRenderContext} ctx - Row context.
 * @returns {string} HTML for the button, or '' when the row is not linked.
 */
function _unlinkButtonIfLinked(ctx) {
  if (!ctx.txnId || !ctx.txn.transfer_pair_id) return '';
  return _transferUnlinkButton(ctx.txnId);
}


/**
 * Shared autocomplete input + buttons template used by most category cells.
 * Avoids duplicating the same 8-line HTML block across every renderer.
 *
 * @param {string} txnId - Transaction ID for data binding.
 * @param {string} accountId - Account ID for data binding.
 * @param {string} categoryValue - Pre-filled category string.
 * @param {string} placeholder - Input placeholder text.
 * @param {string} buttonsHtml - Complete buttons HTML for the category-buttons div.
 *   Each renderer builds its own button bar so ordering is explicit.
 * @returns {string} HTML string for the category cell.
 */
function _buildCategoryAutocomplete(txnId, accountId, categoryValue, placeholder, buttonsHtml) {
  if (!txnId) {
    return `<div class="category-cell"><span class="category-locked">${escapeHtml(categoryValue || 'Uncategorized')}</span></div>`;
  }
  return `
    <div class="category-cell">
      <div class="category-autocomplete-wrap" data-txn-id="${txnId}">
        <input type="text" class="category-autocomplete" data-txn-id="${txnId}" data-account-id="${accountId}"
               value="${escapeHtml(categoryValue)}" placeholder="${escapeHtml(placeholder)}" title="${escapeHtml(categoryValue)}"
               autocomplete="off" spellcheck="false">
        <div class="category-ac-list" data-txn-id="${txnId}"></div>
      </div>
      <div class="category-buttons">
        ${buttonsHtml}
      </div>
    </div>
  `;
}


/**
 * Category cell for a row that may not be recategorized: the category as
 * plain text, with the reason on hover.
 *
 * @param {string} categoryValue - The category the row shows.
 * @param {string} lockReason - Tooltip saying why it cannot be edited.
 * @returns {string} HTML string for the category cell.
 */
function _buildLockedCategoryCell(categoryValue, lockReason) {
  const shownCategory = categoryValue || 'Uncategorized';
  return `<div class="category-cell"><span class="category-locked" title="${escapeHtml(lockReason || shownCategory)}">${escapeHtml(shownCategory)}</span></div>`;
}


/**
 * Context object built once per-row in renderTransactionTable and passed
 * to every type renderer. Contains pre-computed values that all renderers
 * share so each renderer stays focused on type-specific logic only.
 *
 * @typedef {Object} RowRenderContext
 * @property {Object}  txn               - Raw transaction object from API.
 * @property {string}  txnId             - txn.transaction_id || ''.
 * @property {string}  accountId         - txn.account_id || ''.
 * @property {string}  currentFullCategory - Pre-parsed display category string.
 * @property {boolean} isBill            - Whether txn.is_bill is truthy.
 * @property {boolean} isTransfer        - Whether the row is a transfer.
 * @property {boolean} isPendingRow      - Whether txn.pending is truthy.
 * @property {boolean} isFutureBlockRow  - Whether the row sits in the future block.
 * @property {boolean} isMissingRow      - Whether the row sits in the missing block.
 * @property {string}  rowType           - The TXN_TYPE string from getTransactionType().
 */


/**
 * Result object returned by every type renderer.
 *
 * @typedef {Object} RowRenderResult
 * @property {string} typeBadge    - HTML for the badge in the description cell.
 * @property {string} categoryCell - HTML for the <td> category content.
 * @property {string} actionCell   - Full <td>...</td> HTML for the action column.
 * @property {string} rowCssClass  - CSS class(es) for the <tr>.
 * @property {Object} sourceBadge  - { label, cssClass, title } for the source column.
 * @property {string} displayName  - Transaction name to show in the description cell.
 */


// ── Type-specific renderers ────────────────────────────────────

function _renderOpeningBalanceRow(ctx) {
  const lockedCategory = `<div class="category-cell"><span class="category-locked">${escapeHtml(ctx.currentFullCategory || 'Uncategorized')}</span></div>`;
  const sourceTitle = ctx.txn.source === 'manual_opening_balance'
    ? 'Auto-generated manual opening balance'
    : 'Opening balance';

  return {
    typeBadge: '<span class="source-badge opening-balance" title="Opening balance">Opening Bal</span> ',
    categoryCell: lockedCategory,
    actionCell: '<td></td>',
    rowCssClass: '',
    sourceBadge: { label: 'Opening Bal', cssClass: 'opening-balance', title: sourceTitle },
    displayName: _txnDescription(ctx.txn),
  };
}


function _renderInvestmentTrendingRow(ctx) {
  const lockedCategory = `<div class="category-cell"><span class="category-locked">${escapeHtml(ctx.currentFullCategory || 'System: Investment Performance')}</span></div>`;

  // Green/red amount class based on whether the month was a gain or loss
  const amountClass = ctx.txn.amount > 0 ? 'trending-gain' : ctx.txn.amount < 0 ? 'trending-loss' : '';

  return {
    typeBadge: '<span class="source-badge investment-trending" title="System investment performance estimate">📈</span> ',
    categoryCell: lockedCategory,
    actionCell: '<td></td>',
    rowCssClass: 'investment-trending-row',
    sourceBadge: {
      label: 'Trend',
      cssClass: 'investment-trending',
      title: 'Monthly investment performance (system generated)',
    },
    displayName: _txnDescription(ctx.txn),
    amountCssExtra: amountClass,
  };
}


function _renderScheduledRow(ctx) {
  const scheduledIsTransfer = isTransferCategory(ctx.txn.user_category) || !!ctx.txn.transfer_pair_id;

  // Emoji type badge removed: AUTO-PAY / UNPAID badges now communicate future status.
  const badge = '';

  // Splits are persisted on the future row now and inherited by the
  // eventual cleared replacement, letting users plan paycheck splits ahead.
  const splitBtn = ctx.txnId
    ? `<button class="category-split" data-txn-id="${ctx.txnId}" onclick="window.splitModalTxnId='${escapeHtml(ctx.txnId)}'; openSplitModal(transactions.find(t => t.transaction_id === '${escapeHtml(ctx.txnId)}')); return false;" title="Split this transaction">Split</button>`
    : '';
  const buttons = _unlinkButtonIfLinked(ctx) + splitBtn;

  const categoryCell = _buildCategoryAutocomplete(
    ctx.txnId, ctx.accountId, ctx.currentFullCategory,
    'Type to search categories…', buttons
  );

  return {
    typeBadge: badge,
    categoryCell,
    actionCell: '<td></td>',
    rowCssClass: 'scheduled-row',
    sourceBadge: { label: 'Scheduled', cssClass: 'scheduled', title: 'Scheduled future transaction' },
    displayName: _txnDescription(ctx.txn),
  };
}


/**
 * Virtual BILL_FUTURE row: is theoretical (projected from the bill template, no DB row).
 * Right-click context menu provides Mark Paid, Modify, and Skip actions.
 */
function _renderVirtualBillRow(ctx) {
  const scheduledIsTransfer = isTransferCategory(ctx.txn.user_category) || !!ctx.txn.transfer_pair_id;
  const occNum = ctx.txn.occurrence_number || '?';
  const billName = escapeHtml(_txnDescription(ctx.txn) || 'Bill');
  const scheduleSummary = escapeHtml(ctx.txn.schedule_summary || '');
  const hoverTitle = `#${occNum} of ${billName}` + (scheduleSummary ? ` — ${scheduleSummary}` : '');

  // Emoji type badge removed: AUTO-PAY / UNPAID badges now communicate future status.
  const badge = _unpaidBillBadge(ctx.txn);

  // Edit-bill button removed; right-click "Edit schedule" context menu action covers this.
  const categoryCell = _buildCategoryAutocomplete(
    ctx.txnId, ctx.accountId, ctx.currentFullCategory,
    'Type to search categories…', ''
  );

  const actionCell = ctx.txn.bill_id
    ? `<td style="text-align: center;">
        <button class="skip-occurrence-btn" onclick="skipBillOccurrence('${escapeHtml(ctx.txn.bill_id)}', '${escapeHtml(ctx.txn.date)}')" title="Skip this bill occurrence">⏭</button>
      </td>`
    : '<td></td>';

  return {
    typeBadge: badge,
    categoryCell,
    actionCell,
    rowCssClass: 'scheduled-row bill-virtual-row',
    sourceBadge: { label: 'Bill', cssClass: 'scheduled bill-virtual', title: hoverTitle },
    displayName: _txnDescription(ctx.txn),
  };
}


/**
 * Materialized bill-originated MANUAL_FUTURE row: the user has acted on
 * this occurrence (mark paid, modify, etc.) so it has a real DB row.
 * Rendered with full opacity and a 📝 badge to distinguish from virtual
 * BILL_FUTURE rows, signaling it has been confirmed/customized.
 */
function _renderMaterializedBillRow(ctx) {
  const scheduledIsTransfer = isTransferCategory(ctx.txn.user_category) || !!ctx.txn.transfer_pair_id;
  const occNum = ctx.txn.occurrence_number || ctx.txn.bill_occurrence_number || '?';
  const billName = escapeHtml(_txnDescription(ctx.txn) || 'Bill');
  const scheduleSummary = escapeHtml(ctx.txn.schedule_summary || '');
  const hoverTitle = `Confirmed #${occNum} of ${billName}` + (scheduleSummary ? ` — ${scheduleSummary}` : '');

  // Emoji type badge removed: AUTO-PAY / UNPAID badges now communicate future status.
  const badge = '';

  // Allow splitting a materialized bill occurrence (e.g. paycheck day arrived
  // and the bill row needs its allocations now that the amount is known).
  const splitBtn = ctx.txnId
    ? `<button class="category-split" data-txn-id="${ctx.txnId}" onclick="window.splitModalTxnId='${escapeHtml(ctx.txnId)}'; openSplitModal(transactions.find(t => t.transaction_id === '${escapeHtml(ctx.txnId)}')); return false;" title="Split this transaction">Split</button>`
    : '';
  const buttons = _unlinkButtonIfLinked(ctx) + splitBtn;

  const categoryCell = _buildCategoryAutocomplete(
    ctx.txnId, ctx.accountId, ctx.currentFullCategory,
    'Type to search categories…', buttons
  );

  const actionCell = ctx.txnId
    ? deleteActionCellHtml(ctx, 'Delete this materialized occurrence')
    : '<td></td>';

  return {
    typeBadge: badge,
    categoryCell,
    actionCell,
    rowCssClass: 'scheduled-row bill-materialized-row',
    sourceBadge: { label: 'Confirmed', cssClass: 'scheduled bill-materialized', title: hoverTitle },
    displayName: _txnDescription(ctx.txn),
  };
}


function _renderMissingRow(ctx) {
  // Missing rows have real DB rows, so splits are persistable. Useful when
  // the user knows the expected payment will need allocation breakdown.
  const splitBtn = ctx.txnId
    ? `<button class="category-split" data-txn-id="${ctx.txnId}" onclick="window.splitModalTxnId='${escapeHtml(ctx.txnId)}'; openSplitModal(transactions.find(t => t.transaction_id === '${escapeHtml(ctx.txnId)}')); return false;" title="Split this transaction">Split</button>`
    : '';
  const buttons = _unlinkButtonIfLinked(ctx) + splitBtn;
  const categoryCell = _buildCategoryAutocomplete(
    ctx.txnId, ctx.accountId, ctx.currentFullCategory,
    'Type to search categories…', buttons
  );

  const actionCell = ctx.txnId
    ? `<td style="text-align: center;">
        <button class="resolve-missing-btn" onclick="resolveMissingTransaction('${escapeHtml(ctx.txnId)}')" title="Mark as resolved — remove this missing transaction">✖</button>
      </td>`
    : '<td></td>';

  // Bill badge when this missing row originated from a bill template
  let typeBadge = '<span class="source-badge missing" title="Expected payment not found">⚠</span> ';
  if (ctx.txn.is_bill || ctx.txn.bill_id) {
    const occNum = ctx.txn.occurrence_number || ctx.txn.bill_occurrence_number || '?';
    const billName = escapeHtml(_txnDescription(ctx.txn) || 'Bill');
    const scheduleSummary = escapeHtml(ctx.txn.schedule_summary || '');
    const hoverTitle = `Missing bill #${occNum} of ${billName}` + (scheduleSummary ? ` — ${scheduleSummary}` : '');
    typeBadge = `<span class="source-badge bill-provenance" data-tooltip="${hoverTitle}" title="${hoverTitle}">📋</span> ` + typeBadge;
  }

  // Unpaid / auto-pay badge appears on every missing row (bill- or manual-originated);
  // it carries the is_important pulse so users still see the important flag
  // even on rows that never had the standalone orange dot replacement applied.
  typeBadge += _unpaidBillBadge(ctx.txn);

  // Source badge differentiates bill-originated vs manual-originated missing
  const isBillMissing = ctx.rowType === TXN_TYPE.BILL_MISSING;
  const sourceTitle = isBillMissing
    ? 'Bill payment not yet matched to a plaid transaction'
    : 'Manual future transaction not yet matched to a plaid transaction';

  return {
    typeBadge,
    categoryCell,
    actionCell,
    rowCssClass: 'missing-row',
    sourceBadge: { label: 'Missing', cssClass: 'missing', title: sourceTitle },
    displayName: _txnDescription(ctx.txn),
  };
}


function _renderMatchedRow(ctx) {
  // A matched manual or bill row is a side of a waiting match, which the
  // API will not let be edited until the match is settled.
  const categoryCell = _buildLockedCategoryCell(ctx.currentFullCategory, WAITING_MATCH_LOCK_REASON);

  const approveOnclick = `event.stopPropagation(); approveMatchedTransactionAndRefresh('${escapeHtml(ctx.txnId)}', '${escapeHtml(ctx.accountId)}').catch(err => showStatus(err.message, 'error'));`;
  const unmatchOnclick = `event.stopPropagation(); unmatchScheduledTransaction('${escapeHtml(ctx.txnId)}')`;

  // Bill badge when this matched row originated from a bill template
  let billBadge = '';
  if (ctx.txn.is_bill || ctx.txn.bill_id) {
    const occNum = ctx.txn.occurrence_number || ctx.txn.bill_occurrence_number || '?';
    const billName = escapeHtml(_txnDescription(ctx.txn) || 'Bill');
    const scheduleSummary = escapeHtml(ctx.txn.schedule_summary || '');
    const hoverTitle = `Matched bill #${occNum} of ${billName}` + (scheduleSummary ? ` — ${scheduleSummary}` : '');
    billBadge = `<span class="source-badge bill-provenance" data-tooltip="${hoverTitle}" title="${hoverTitle}">📋</span> `;
  }

  const actionGroup = `<span class="match-action-group">`
    + `<button class="approve-match-badge" data-txn-id="${escapeHtml(ctx.txnId)}" onclick="${approveOnclick}" title="Approve this match — removes the manual counterpart">✓</button>`
    + `<button class="reject-match-badge" onclick="${unmatchOnclick}" title="Unmatch — revert to missing + unhide plaid transaction">✗</button>`
    + `</span> `;

  return {
    typeBadge: billBadge + actionGroup,
    categoryCell,
    actionCell: '<td></td>',
    rowCssClass: 'matched-row',
    sourceBadge: { label: 'Matched', cssClass: 'matched', title: ctx.txn.is_bill ? 'Bill-matched scheduled transaction' : 'Scheduled transaction matched with a plaid transaction' },
    displayName: _txnDescription(ctx.txn),
  };
}


/**
 * The 📋 badge a matched pair shows when the manual side came from a bill.
 *
 * @param {Object} matchInfo - The Plaid row's match_info.
 * @returns {string} HTML fragment with a trailing space, or '' for a non-bill match.
 */
function _matchedPairBillBadge(matchInfo) {
  if (!matchInfo || !matchInfo.matched_bill_id) return '';
  const occNum = matchInfo.matched_occurrence_number || '?';
  const billName = escapeHtml(matchInfo.matched_name || 'Bill');
  const scheduleSummary = escapeHtml(matchInfo.matched_schedule_summary || '');
  const hoverTitle = `Matched bill #${occNum} of ${billName}` + (scheduleSummary ? ` — ${scheduleSummary}` : '');
  return `<span class="source-badge bill-provenance" data-tooltip="${hoverTitle}" title="${hoverTitle}">📋</span> `;
}


/**
 * Bill badge for a cleared row that still carries its bill link: an approved
 * bank row, a manual payment marked paid, or a converted download. The API
 * clears is_bill when the bill has since been deleted, so a stale link
 * gets no badge.
 *
 * @param {Object} txn - The transaction row.
 * @returns {string} HTML for the badge, or ''.
 */
function _paidBillBadge(txn) {
  if (!txn.bill_id || !txn.is_bill) return '';
  const scheduledDate = escapeHtml(txn.bill_scheduled_date || '');
  const scheduleSummary = escapeHtml(txn.schedule_summary || '');
  let hoverTitle = 'Paid bill occurrence';
  if (txn.bill_attached_by_hand) {
    // A row added by hand never stood for a scheduled occurrence; its
    // scheduled date is only its own date.
    hoverTitle = 'Added to this bill by hand';
  } else if (scheduledDate) {
    hoverTitle += ` scheduled ${scheduledDate}`;
  }
  if (scheduleSummary) hoverTitle += ` — ${scheduleSummary}`;
  return `<span class="source-badge bill-provenance" data-tooltip="${hoverTitle}" title="${hoverTitle}">📋</span> `;
}


/**
 * The compare button that sits beside a waiting match's ✓ and ✗. Rows from
 * an API that sends no `compare` get none.
 *
 * @param {Object} matchInfo - The Plaid row's match_info.
 * @param {string} plaidTxnId - The Plaid row's id, where the popover reads `compare`.
 * @returns {string} HTML for the button, or ''.
 */
function _matchCompareButton(matchInfo, plaidTxnId) {
  if (!matchInfo || !matchInfo.compare || !plaidTxnId) return '';
  const safeId = escapeHtml(plaidTxnId);
  return `<button type="button" class="compare-match-badge" data-compare-txn-id="${safeId}"`
    + ` aria-haspopup="dialog" aria-expanded="false"`
    + ` onclick="event.stopPropagation(); toggleMatchCompare(this, '${safeId}')"`
    + ` title="Compare" aria-label="Compare your transaction with the Plaid-downloaded one">⇄</button>`;
}


function _renderMatchedPairRow(ctx) {
  const matchInfo = ctx.txn.match_info;
  const unmatchId = escapeHtml(matchInfo.matched_txn_id);
  // The row's plain fields already show what approval will write, so the
  // category is the row's own; it stays read-only until the match settles.
  const categoryCell = _buildLockedCategoryCell(ctx.currentFullCategory, WAITING_MATCH_LOCK_REASON);

  const approveOnclick = `event.stopPropagation(); approveMatchedTransactionAndRefresh('${unmatchId}', '${escapeHtml(ctx.accountId)}').catch(err => showStatus(err.message, 'error'));`;
  const unmatchOnclick = `event.stopPropagation(); unmatchScheduledTransaction('${unmatchId}')`;

  // Bill badge when the matched counterpart originated from a bill template
  const billBadge = _matchedPairBillBadge(matchInfo);

  const approveButton = `<button class="approve-match-badge" data-txn-id="${unmatchId}" onclick="${approveOnclick}" title="Approve this match — removes the manual counterpart">✓</button>`;
  const actionGroup = `<span class="match-action-group">`
    + approveButton
    + `<button class="reject-match-badge" onclick="${unmatchOnclick}" title="Unmatch — revert manual to missing + detach from plaid">✗</button>`
    + _matchCompareButton(matchInfo, ctx.txnId)
    + `</span> `;

  // Approval leaves the bank row's amount alone, so an amount the user set
  // on it is still theirs while the match waits and the row says so.
  return {
    typeBadge: billBadge + actionGroup + _amountModifiedBadge(ctx.txn),
    categoryCell,
    actionCell: '<td></td>',
    rowCssClass: 'matched-row',
    sourceBadge: { label: 'Matched', cssClass: 'matched', title: matchInfo.matched_bill_id ? 'Bill-matched plaid transaction' : 'Plaid transaction merged with user-entered counterpart' },
    displayName: _txnDescription(ctx.txn),
  };
}


// ── Split pieces ───────────────────────────────────────────────

/**
 * What a split piece shows and offers, decided from its parent as the API
 * returned it.
 *
 * A piece under a waiting Plaid row carries the match's approve, reject
 * and compare buttons and the green treatment, and offers no modify,
 * delete, repair or date edit: those go to the parent id, which the API
 * refuses while the match waits. The pieces may be the Plaid row's own or
 * lent by the hidden manual row (`splits_awaiting_match`); either way the
 * category, memo and description stay editable. A waiting split that no
 * longer sums to the Plaid amount still shows the warning.
 *
 * A split group is unreviewed when its parent is: a bank change to a split
 * row's amount or name, or a split pending row the bank dropped, un-reviews
 * the parent, which is never drawn. Its first piece then carries the dot,
 * and the dot marks the parent reviewed. A waiting match has none: the
 * match itself is what waits on the user.
 *
 * @param {Object} parentTxn - The row carrying the `splits` array.
 * @param {boolean} splitIsBroken - Whether the pieces differ from the parent amount.
 * @returns {{
 *   showBrokenBadge: boolean,
 *   firstPieceButton: ('modify'|'repair'|'none'),
 *   showDelete: boolean,
 *   dateEditable: boolean,
 *   rowCssClass: string,
 *   sourceBadge: ({label: string, cssClass: string, title: string}|null),
 *   billBadgeHtml: string,
 *   approve: ({call: string, args: Array, catchErrors: boolean, title: string}|null),
 *   reject: ({call: string, args: Array, title: string}|null),
 *   compareHtml: string,
 *   reviewDotTxnId: string,
 * }}
 */
function getSplitPieceTreatment(parentTxn, splitIsBroken) {
  const treatment = {
    showBrokenBadge: !!splitIsBroken,
    firstPieceButton: splitIsBroken ? 'repair' : 'modify',
    showDelete: true,
    dateEditable: true,
    rowCssClass: '',
    sourceBadge: null,
    billBadgeHtml: '',
    approve: null,
    reject: null,
    compareHtml: '',
    reviewDotTxnId: '',
  };

  if (!isWaitingMatchRow(parentTxn)) {
    if (parentTxn.reviewed === false) {
      treatment.reviewDotTxnId = parentTxn.transaction_id || '';
    }
    return treatment;
  }

  treatment.firstPieceButton = 'none';
  treatment.showDelete = false;
  treatment.dateEditable = false;

  const accountId = parentTxn.account_id || parentTxn.plaid_account_id || '';

  const matchInfo = parentTxn.match_info;
  if (matchInfo) {
    treatment.rowCssClass = 'matched-row';
    treatment.sourceBadge = {
      label: 'Matched',
      cssClass: 'matched',
      title: matchInfo.matched_bill_id
        ? 'Bill-matched plaid transaction'
        : 'Plaid transaction merged with user-entered counterpart',
    };
    treatment.billBadgeHtml = _matchedPairBillBadge(matchInfo);
    treatment.compareHtml = _matchCompareButton(matchInfo, parentTxn.transaction_id);
    treatment.approve = {
      call: 'approveMatchedTransactionAndRefresh',
      args: [matchInfo.matched_txn_id, accountId],
      catchErrors: true,
      title: 'Approve this match — removes the manual counterpart',
    };
    treatment.reject = {
      call: 'unmatchScheduledTransaction',
      args: [matchInfo.matched_txn_id],
      title: 'Unmatch — revert manual to missing + detach from plaid',
    };
  }
  return treatment;
}


/**
 * Inline-handler call text for a button: string arguments quoted and
 * escaped, numbers left bare.
 *
 * @param {string} call - Global function name.
 * @param {Array<string|number>} args
 * @returns {string}
 */
function _inlineCallText(call, args) {
  const argText = args
    .map(arg => (typeof arg === 'number' ? String(arg) : `'${escapeHtml(arg)}'`))
    .join(', ');
  return `${call}(${argText})`;
}


/**
 * The bill badge and ✓ ✗ buttons a waiting split piece carries in its
 * description cell; the same controls the unsplit waiting row has.
 *
 * @param {ReturnType<typeof getSplitPieceTreatment>} treatment
 * @returns {string} HTML fragment, empty for a piece that is not waiting.
 */
function renderWaitingPieceBadges(treatment) {
  if (!treatment || !treatment.approve || !treatment.reject) return '';

  const approveCall = _inlineCallText(treatment.approve.call, treatment.approve.args)
    + (treatment.approve.catchErrors ? ".catch(err => showStatus(err.message, 'error'))" : '');
  const rejectCall = _inlineCallText(treatment.reject.call, treatment.reject.args);

  const approveButton = `<button class="approve-match-badge" data-txn-id="${escapeHtml(String(treatment.approve.args[0]))}" onclick="event.stopPropagation(); ${approveCall};" title="${escapeHtml(treatment.approve.title)}">✓</button>`;

  return treatment.billBadgeHtml
    + `<span class="match-action-group">`
    + approveButton
    + `<button class="reject-match-badge" onclick="event.stopPropagation(); ${rejectCall}" title="${escapeHtml(treatment.reject.title)}">✗</button>`
    + (treatment.compareHtml || '')
    + `</span> `;
}


function _renderOrphanedRow(ctx) {
  const buttons = '';
  const categoryCell = _buildCategoryAutocomplete(
    ctx.txnId, ctx.accountId, ctx.currentFullCategory,
    'Type to search categories…', buttons
  );

  const actionCell = ctx.txnId
    ? deleteActionCellHtml(ctx, 'Delete orphaned transaction')
    : '<td></td>';

  return {
    typeBadge: '<span class="source-badge orphaned" title="Orphaned manual transaction">⚡</span> ',
    categoryCell,
    actionCell,
    rowCssClass: 'orphaned-row',
    sourceBadge: { label: 'Orphaned', cssClass: 'orphaned', title: 'Manual transaction orphaned after account re-link' },
    displayName: _txnDescription(ctx.txn),
  };
}


/**
 * PLAID_CONVERTED: transactions originally downloaded from Plaid that were
 * converted to offline when the bank was disconnected. Fully editable
 * (amount, description, date) like manual transactions, with delete & split.
 */
function _renderPlaidConvertedRow(ctx) {
  const clearOverrideBtn = ctx.txn.is_override
    ? `<button class='clear-override' data-txn-id='${ctx.txnId}' onclick='clearOverride(event)' title='Overridden category — click to restore default'>🔒</button>`
    : '';

  const buttons = _unlinkButtonIfLinked(ctx)
    + clearOverrideBtn
    + `<button class="category-rule" data-txn-id="${ctx.txnId}" data-account-id="${ctx.accountId}">Rule</button>`
    + `<button class="category-split" data-txn-id="${ctx.txnId}" onclick="window.splitModalTxnId='${escapeHtml(ctx.txnId)}'; openSplitModal(transactions.find(t => t.transaction_id === '${escapeHtml(ctx.txnId)}')); return false;" title="Split this transaction">Split</button>`;

  const categoryCell = _buildCategoryAutocomplete(
    ctx.txnId, ctx.accountId, ctx.currentFullCategory,
    'Type to search categories…', buttons
  );

  const actionCell = ctx.txnId
    ? deleteActionCellHtml(ctx, 'Delete converted transaction')
    : '<td></td>';

  return {
    typeBadge: _paidBillBadge(ctx.txn) + _amountModifiedBadge(ctx.txn),
    categoryCell,
    actionCell,
    rowCssClass: '',
    sourceBadge: { label: 'Prior Download', cssClass: 'plaid-converted', title: 'Originally downloaded from Plaid — now editable (bank disconnected)' },
    displayName: _txnDescription(ctx.txn),
  };
}


function _renderTransferRow(ctx) {
  const buttons = _transferUnlinkButton(ctx.txnId);
  const categoryCell = _buildCategoryAutocomplete(
    ctx.txnId, ctx.accountId, ctx.currentFullCategory,
    'Type [ to reassign transfer…', buttons
  );

  // Only a manual side can be deleted; a bank row never is. The API takes a
  // manual partner with it, and leaves a bank partner unlinked under the
  // Transfer In/Out label with a memo naming the account it was paired with.
  const canDelete = ctx.txnId && ctx.rowType === TXN_TYPE.MANUAL_CLEARED;
  const actionCell = canDelete
    ? deleteActionCellHtml(ctx, 'Delete this transfer row. A manual partner is deleted with it; a bank partner is unlinked and keeps a Transfer category.')
    : '<td></td>';

  return {
    typeBadge: _paidBillBadge(ctx.txn) + _amountModifiedBadge(ctx.txn) + '<span class="transfer-badge" title="Transfer">⇄</span> ',
    categoryCell,
    actionCell,
    rowCssClass: ctx.isPendingRow ? 'pending-row' : '',
    sourceBadge: _getDefaultSourceBadge(ctx),
    displayName: _txnDescription(ctx.txn),
  };
}


function _renderManualClearedRow(ctx) {
  // Manual transactions have no Plaid-assigned category to revert to — overrides
  // don't apply here. Category edits go directly to PUT /api/transactions/<id>.
  const buttons =
      `<button class="category-rule" data-txn-id="${ctx.txnId}" data-account-id="${ctx.accountId}">Rule</button>`
    + `<button class="category-split" data-txn-id="${ctx.txnId}" onclick="window.splitModalTxnId='${escapeHtml(ctx.txnId)}'; openSplitModal(transactions.find(t => t.transaction_id === '${escapeHtml(ctx.txnId)}')); return false;" title="Split this transaction">Split</button>`;

  const enhancedCategory = _buildCategoryAutocomplete(
    ctx.txnId, ctx.accountId, ctx.currentFullCategory,
    'Type to search categories…', buttons
  );

  const actionCell = ctx.txnId
    ? deleteActionCellHtml(ctx, 'Delete manual transaction')
    : '<td></td>';

  return {
    typeBadge: _paidBillBadge(ctx.txn),
    categoryCell: enhancedCategory,
    actionCell,
    rowCssClass: '',
    sourceBadge: { label: 'Manual', cssClass: 'manual', title: 'Added manually by user' },
    displayName: _txnDescription(ctx.txn),
  };
}


/**
 * Default renderer for plaid cleared/pending rows, reconciliation, and any
 * type that doesn't need special handling. Provides the full category
 * editing experience: autocomplete + override + rule + split buttons.
 */
function _renderDefaultRow(ctx) {
  const clearOverrideBtn = ctx.txn.is_override
    ? `<button class='clear-override' data-txn-id='${ctx.txnId}' onclick='clearOverride(event)' title='Overridden category — click to restore default'>🔒</button>`
    : '';

  const buttons = clearOverrideBtn
    + `<button class="category-rule" data-txn-id="${ctx.txnId}" data-account-id="${ctx.accountId}">Rule</button>`
    + `<button class="category-split" data-txn-id="${ctx.txnId}" onclick="window.splitModalTxnId='${escapeHtml(ctx.txnId)}'; openSplitModal(transactions.find(t => t.transaction_id === '${escapeHtml(ctx.txnId)}')); return false;" title="Split this transaction">Split</button>`;

  const enhancedCategory = _buildCategoryAutocomplete(
    ctx.txnId, ctx.accountId, ctx.currentFullCategory,
    'Type to search categories…', buttons
  );

  return {
    typeBadge: _paidBillBadge(ctx.txn) + _amountModifiedBadge(ctx.txn),
    categoryCell: enhancedCategory,
    actionCell: '<td></td>',
    rowCssClass: ctx.isPendingRow ? 'pending-row' : '',
    sourceBadge: _getDefaultSourceBadge(ctx),
    displayName: _txnDescription(ctx.txn),
  };
}


/**
 * Source badge lookup for types that don't have a special source identity.
 * Falls back to standard manual/plaid/reconciliation labels.
 */
function _getDefaultSourceBadge(ctx) {
  if (ctx.txn.source === 'manual') {
    return { label: 'Manual', cssClass: 'manual', title: 'Added manually by user' };
  }
  if (ctx.txn.source === 'reconciliation') {
    return { label: 'Reconcil.', cssClass: 'reconciliation', title: 'Auto-generated balance reconciliation' };
  }
  if (ctx.txn.source === 'plaid' && ctx.txn.status === 'converted') {
    return { label: 'Prior Download', cssClass: 'plaid-converted', title: 'Originally downloaded from Plaid — now editable (bank disconnected)' };
  }
  return { label: 'Downloaded', cssClass: 'plaid', title: 'Downloaded from Plaid' };
}


/**
 * Whether the user has worked on a pending row: set its category, written a
 * memo, renamed it, linked it as a transfer, set the amount they expect it
 * to post at, or split it. Such a row is one they have
 * accepted, so it is not offered the Hide button. A row a waiting match points
 * at, or one that took an approved match or import, is not offered it either,
 * because the API refuses to hide it. Mirrors the API's tests; this copy only decides a button.
 *
 * @param {Object} txn - The pending row.
 * @returns {boolean}
 */
function pendingRowCarriesUserWork(txn) {
  // Pieces shown for a waiting match belong to the other row, not this one.
  const hasOwnPieces = !txn.splits_awaiting_match
    && Boolean(txn.is_split || (Array.isArray(txn.splits) && txn.splits.length > 0));
  return Boolean(
    txn.match_info
    || txn.hide_refused_after_merge
    || txn.is_override
    || (txn.user_memo && String(txn.user_memo).trim())
    || txn.user_description_override
    || txn.transfer_pair_id
    || txn.amount_modified
    || hasOwnPieces
  );
}

/**
 * The Hide button a pending row carries beside its Pending badge, so a hold
 * can be dismissed without opening the right-click menu. It makes the same
 * call as the menu's Hide. A row the user has worked on, or the API refuses to
 * hide, gets none; the menu's Hide is still there for the first.
 *
 * @param {Object} txn - The pending row (the parent, for a split).
 * @returns {string} HTML fragment, empty for a row that is already hidden, that
 *   the user has worked on, or that the API refuses to hide.
 */
function renderPendingHideButton(txn) {
  const txnId = txn && txn.transaction_id;
  if (!txnId || txn.is_hidden || pendingRowCarriesUserWork(txn)) return '';
  return `<button type="button" class="pending-hide-btn" onclick="event.stopPropagation(); _handleContextHide({ txnId: '${escapeHtml(txnId)}' })" title="Hide this pending charge. It leaves the list and the forecast; if it posts later it comes back.">Hide</button> `;
}

/**
 * Bring a rendered pending row's Hide button in line with the row after an
 * edit that changed the row in place. Inline edits do not re-render the
 * table, so without this the button would stay on a row the user has just
 * worked on, or stay missing from one whose edit was undone.
 *
 * @param {Object} txn - The row as now held in memory.
 */
function syncPendingHideButton(txn) {
  if (!txn || !txn.pending || !txn.transaction_id) return;
  const row = document.querySelector(`tr[data-txn-id="${txn.transaction_id}"]`);
  if (!row) return;
  const existingButton = row.querySelector('.pending-hide-btn');
  const buttonHtml = renderPendingHideButton(txn);
  if (existingButton && !buttonHtml) {
    existingButton.remove();
  } else if (!existingButton && buttonHtml) {
    const pendingBadge = row.querySelector('.pending-badge');
    if (pendingBadge) {
      pendingBadge.insertAdjacentHTML('afterend', ` ${buttonHtml}`);
    }
  }
}


// ── Dispatcher ─────────────────────────────────────────────────

/**
 * Classify a transaction once and dispatch to the appropriate renderer.
 * Returns a RowRenderResult with all type-specific HTML fragments that
 * renderTransactionTable() splices into the row.
 *
 * Priority order matters: matched-pair detection (plaid row that has been
 * merged with its counterpart) is checked before the raw type, because
 * the plaid row's own type is still PLAID_CLEARED — the match_info flag
 * is the distinguishing signal.
 *
 * Transfer detection is also orthogonal to type: any non-system cleared
 * row could be a transfer, so it's checked after type-specific renderers
 * that take priority (opening balance, scheduled, missing, matched, orphaned).
 *
 * @param {RowRenderContext} ctx - Pre-computed context for this row.
 * @returns {RowRenderResult}
 */
function renderRowByType(ctx) {
  const rowType = ctx.rowType;

  // Opening balance types — locked category, no actions
  if (rowType === TXN_TYPE.SYSTEM_OPENING_BALANCE || rowType === TXN_TYPE.SYSTEM_MANUAL_OPENING_BALANCE) {
    return _renderOpeningBalanceRow(ctx);
  }

  // Investment trending rows — locked system row, projected in future block
  if (rowType === TXN_TYPE.SYSTEM_INVESTMENT_TRENDING) {
    return _renderInvestmentTrendingRow(ctx);
  }

  // Scheduled future block: three distinct visual treatments
  if (rowType === TXN_TYPE.BILL_FUTURE) {
    return _renderVirtualBillRow(ctx);
  }
  if (rowType === TXN_TYPE.MANUAL_FUTURE && ctx.isBill) {
    return _renderMaterializedBillRow(ctx);
  }
  if (rowType === TXN_TYPE.MANUAL_FUTURE) {
    return _renderScheduledRow(ctx);
  }

  // Missing bills — resolve button
  if (rowType === TXN_TYPE.BILL_MISSING) {
    return _renderMissingRow(ctx);
  }

  // Missing manual transactions — same visual treatment as missing bills
  if (rowType === TXN_TYPE.MANUAL_MISSING) {
    return _renderMissingRow(ctx);
  }

  // Matched rows (the manual/scheduled side) — approve + unmatch
  if (rowType === TXN_TYPE.BILL_MATCHED || rowType === TXN_TYPE.MANUAL_MATCH) {
    return _renderMatchedRow(ctx);
  }

  // Matched pair (the plaid side, carrying match_info) — approve + unmatch
  if (ctx.txn.match_info) {
    return _renderMatchedPairRow(ctx);
  }

  // Orphaned transactions — only shown in Resolution Center, not in ledger.
  // Renderer kept for Resolution Center usage if needed.
  if (rowType === TXN_TYPE.MANUAL_ORPHANED) {
    return _renderOrphanedRow(ctx);
  }

  // PLAID_CONVERTED — formerly plaid-synced, now editable (bank disconnected)
  if (rowType === TXN_TYPE.PLAID_CONVERTED) {
    return _renderPlaidConvertedRow(ctx);
  }

  // Transfer (orthogonal to type) — unlink button, bracket-notation category
  if (ctx.isTransfer) {
    return _renderTransferRow(ctx);
  }

  // Manual cleared rows — delete button, full category editing
  if (rowType === TXN_TYPE.MANUAL_CLEARED) {
    return _renderManualClearedRow(ctx);
  }

  // Everything else: plaid cleared/pending, reconciliation, investment trending, etc.
  return _renderDefaultRow(ctx);
}


/**
 * Render the leading bulk-select checkbox cell for a row. Selectable
 * rows get a live checkbox bound to `bulkEditState.selectedIds`; rows
 * that are bulk-rejected (system / match / virtual bill / split)
 * render a disabled and dimmed checkbox with a tooltip explaining why.
 *
 * @param {Object} txn - The transaction record.
 * @returns {string} HTML for a single `<td>` cell.
 */
function renderBulkCheckboxCell(txn) {
  const txnId = txn && txn.transaction_id ? txn.transaction_id : '';
  const rejected = isRowBulkRejected(txn);

  if (rejected || !txnId) {
    return `<td class="bulk-cell bulk-cell-disabled" title="Not bulk-editable">`
      + `<input type="checkbox" class="bulk-row-checkbox" disabled>`
      + `</td>`;
  }

  const isChecked = bulkEditState.selectedIds.has(txnId);
  return `<td class="bulk-cell">`
    + `<input type="checkbox" class="bulk-row-checkbox" data-txn-id="${escapeHtml(txnId)}"`
    + (isChecked ? ' checked' : '')
    + `>`
    + `</td>`;
}

