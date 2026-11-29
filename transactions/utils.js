// ============================================================
// transactions/utils.js — Shared Pure Helpers
// Small utility functions used across multiple modules.
// No business logic, no network calls.
// ============================================================

// System-generated bookkeeping transaction source types.
// Mirror of SYSTEM_TRANSACTION_SOURCES in transactions_models.py.
// Kept for any remaining raw-source checks. Prefer isSystemType(getTransactionType(txn))
// from transaction-types.js for new code.
const SYSTEM_SOURCES = new Set([
  'opening_balance',
  'manual_opening_balance',
  'reconciliation',
  'investment_trending',
]);

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const _REVIEW_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-10-03" -> "Oct 3"; anything unparseable is returned as given. */
function _reviewShortDate(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoDate || ''));
  if (!match) return String(isoDate || '');
  return `${_REVIEW_MONTHS[Number(match[2]) - 1]} ${Number(match[3])}`;
}

/** "-12.5" -> "-$12.50"; non-numeric values are returned as given. */
function _reviewMoney(value) {
  const number = Number(value);
  if (value === null || value === undefined || value === '' || Number.isNaN(number)) {
    return String(value ?? '');
  }
  const text = `$${Math.abs(number).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return number < 0 ? `-${text}` : text;
}

/**
 * One entry of a plaid_modified detail's `changes` list, as a phrase that
 * carries its own verb ("changed ...", "replaced your ...").
 */
function _describeReviewChange(change) {
  const from = change.from;
  const to = change.to;
  // A row with no bank of its own that took the amount the bank sent for
  // the other half of its transfer names that half's account.
  const followedPartner = (change.field === 'amount' && change.transfer_partner_account_name)
    ? ` to match the other side of this transfer (${change.transfer_partner_account_name})`
    : '';
  if (change.reverted_user_edit) {
    if (change.field === 'amount') {
      return `replaced your edited amount ${_reviewMoney(from)} with ${_reviewMoney(to)}${followedPartner}`;
    }
    if (change.field === 'transaction_date') {
      return `replaced your date ${_reviewShortDate(from)} with ${_reviewShortDate(to)}`;
    }
  }
  if (change.field === 'amount' && change.kept_user_value != null) {
    return `changed amount from ${_reviewMoney(from)} to ${_reviewMoney(to)} (your ${_reviewMoney(change.kept_user_value)} kept)`;
  }
  // The row's category did not move: say so, or the user reads a suggestion
  // as a change already made.
  if (change.field === 'category' && change.kept_user_value != null) {
    const kept = `(yours stays ${change.kept_user_value})`;
    return from
      ? `changed its category from ${from} to ${to ?? 'none'} ${kept}`
      : `now suggests ${to ?? 'none'} ${kept}`;
  }
  switch (change.field) {
    case 'amount':
      return `changed amount from ${_reviewMoney(from)} to ${_reviewMoney(to)}${followedPartner}`;
    case 'transaction_date':
      return `changed date from ${_reviewShortDate(from)} to ${_reviewShortDate(to)}`;
    case 'description':
      return `changed description from "${from ?? ''}" to "${to ?? ''}"`;
    case 'merchant_name':
      return `changed merchant from ${from ?? 'none'} to ${to ?? 'none'}`;
    case 'status':
      return (from === 'pending' && to === 'cleared')
        ? 'cleared the pending charge'
        : `changed status from ${from ?? 'none'} to ${to ?? 'none'}`;
    case 'category':
      return `changed category from ${from ?? 'none'} to ${to ?? 'none'}`;
    default:
      return '';
  }
}

/**
 * Why a sync unlinked a transfer pair: the bank changed one side's amount.
 * `amountChange` is a transfer_unlinked detail's `amount_change` ({from, to,
 * on_this_row}); returns '' when the unlink carried none.
 */
function _describeUnlinkAmountChange(amountChange) {
  if (!amountChange || amountChange.from == null || amountChange.to == null) return '';
  const side = amountChange.on_this_row ? "this side's" : "the other side's";
  return `: Plaid changed ${side} amount from ${_reviewMoney(amountChange.from)} to ${_reviewMoney(amountChange.to)}`;
}

/**
 * What to say of a new bank row that reopened its closed account. The API
 * marks such a row with `account_reopened` in its review detail, under
 * whichever reason code the row carries by now.
 *
 * @param {Object} txn - The row; `pending` picks the opening words.
 * @param {{paused_bill_count?: number, account_hidden?: boolean}} marker - detail.account_reopened.
 * @param {string[]} laterChanges - Phrases for what Plaid changed after the row arrived, each starting with a verb.
 * @returns {string}
 */
function _describeAccountReopened(txn, marker, laterChanges) {
  const opening = txn.pending ? 'New pending charge from Plaid' : 'New from Plaid';
  let text = `${opening}. Its account was closed and has been reopened.`;
  if (laterChanges.length) {
    text += ` Plaid has since ${laterChanges.join(', ')}.`;
  }
  if (marker.account_hidden) {
    text += ' The account is hidden, so it is listed under Hidden Accounts.';
  }
  const pausedBillCount = Number(marker.paused_bill_count) || 0;
  if (pausedBillCount === 1) {
    text += ' 1 bill on it is paused and stays paused.';
  } else if (pausedBillCount > 1) {
    text += ` ${pausedBillCount} bills on it are paused and stay paused.`;
  }
  return text;
}

/**
 * Plain-language reason a transaction is unreviewed, from the API's
 * review_reason fields. Returns plain text (not HTML-escaped), or '' when
 * the reason is null or a code this client does not know.
 *
 * A row that reopened its closed account says so whatever its reason code:
 * the marker stays on the row while its code moves from new to posted or
 * modified.
 *
 * @param {Object} txn - Transaction with review_reason, review_reason_at (naive UTC ISO), review_reason_detail, pending.
 * @returns {string}
 */
function describeReviewReason(txn) {
  if (!txn || !txn.review_reason) return '';
  const detail = txn.review_reason_detail || {};
  const reopenedMarker = detail.account_reopened && typeof detail.account_reopened === 'object'
    ? detail.account_reopened
    : null;
  let changePhrases = [];
  let text;

  switch (txn.review_reason) {
    case 'plaid_new':
      text = txn.pending ? 'New pending charge from Plaid' : 'New from Plaid';
      break;
    case 'plaid_posted_from_pending':
      text = 'Posted by the bank, replacing its pending charge';
      break;
    case 'plaid_modified': {
      changePhrases = (Array.isArray(detail.changes) ? detail.changes : [])
        .map(_describeReviewChange)
        .filter(Boolean);
      text = changePhrases.length ? `Plaid ${changePhrases.join(', ')}` : 'Plaid changed this transaction';
      break;
    }
    case 'plaid_redelivered':
      text = 'Plaid sent this back after removing it';
      break;
    case 'plaid_removed_kept':
      text = 'Plaid removed this from the bank feed; kept in your ledger';
      break;
    case 'plaid_pending_dropped':
      text = 'The bank dropped this pending charge; kept in your ledger because you edited it';
      break;
    case 'plaid_removed_bank_dropped':
      text = "Plaid removed this and your bank's balance no longer counts it; delete it if it's gone";
      break;
    case 'transfer_unlinked':
      text = detail.partner_account_name
        ? `Its transfer pair with ${detail.partner_account_name} was unlinked`
        : 'Its transfer pair was unlinked';
      text += _describeUnlinkAmountChange(detail.amount_change);
      break;
    case 'split_removed':
      text = 'Its splits were removed; check the category';
      break;
    case 'reset_to_plaid':
      text = "Reset to the bank's data; check the category";
      break;
    default:
      if (!reopenedMarker) return '';
  }

  if (reopenedMarker) {
    text = _describeAccountReopened(txn, reopenedMarker, changePhrases);
  }

  if (txn.review_reason_at) {
    // The API sends naive UTC; without the Z the browser would read it as local time.
    const raw = String(txn.review_reason_at);
    const when = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : `${raw}Z`);
    if (!Number.isNaN(when.getTime())) {
      text += ` (${_REVIEW_MONTHS[when.getMonth()]} ${when.getDate()})`;
    }
  }
  return text;
}

/**
 * Hover text for the unreviewed dot: the reason (if any), then the action.
 * Plain text with a newline; escape before putting it in an attribute.
 */
function unreviewedDotTitle(txn) {
  const reason = describeReviewReason(txn);
  return reason ? `${reason}\nClick to mark reviewed` : 'Click to mark reviewed';
}

/**
 * Format an underscore-separated string to Title Case.
 * Example: "FOOD_AND_DRINK" → "Food And Drink"
 */
function formatCategoryDisplay(value) {
  return (value || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}

/** How long a warning or error stays up, each on its own timer. */
const STICKY_STATUS_MS = 10000;
const _STICKY_STATUS_TYPES = new Set(['warning', 'error']);

/**
 * Show a message in the status bar. Success and info messages replace the
 * bar's text. A warning or error is laid over the bar as its own toast for
 * STICKY_STATUS_MS, so a later message cannot hide it before it can be
 * read. Toasts that pile up stack downward over the page.
 *
 * @param {string} message
 * @param {'success'|'info'|'warning'|'error'} type
 */
function showStatus(message, type) {
  const statusDiv = document.getElementById('status-message');

  if (!_STICKY_STATUS_TYPES.has(type)) {
    statusDiv.className = `status-message ${type}`;
    statusDiv.textContent = message;
    // Do NOT toggle display — space is always reserved by CSS min-height.
    // Visibility is controlled by the type class in transactions.css.
    return;
  }

  // Older text under the toast is stale once a warning arrives; leave the
  // bar empty so it does not reappear when the toast goes.
  statusDiv.className = 'status-message';
  statusDiv.textContent = '';

  const toast = document.createElement('div');
  toast.className = `status-message status-toast ${type}`;
  toast.textContent = message;
  document.getElementById('status-toasts').appendChild(toast);
  setTimeout(() => toast.remove(), STICKY_STATUS_MS);
}

function clearStatus() {
  // Intentionally empty — the status bar is dedicated space that always
  // shows the most recent message. showStatus() overwrites as needed.
}

/**
 * Build a date-range string for export filenames.
 * Returns "YYYY-MM-DD_to_YYYY-MM-DD".
 */
function getDateRange() {
  const start = document.getElementById('start-date').value;
  const end = document.getElementById('end-date').value;
  return `${start}_to_${end}`;
}

// ===== Generic Reusable Modal =====

function openModal({ title, body, actions }) {
  const overlay = document.getElementById('modal-overlay');
  if (!overlay) {
    const newOverlay = document.createElement('div');
    newOverlay.id = 'modal-overlay';
    newOverlay.className = 'modal-overlay hidden';
    newOverlay.innerHTML = `
      <div class="modal">
        <div class="modal-header">
          <h3 id="modal-title"></h3>
          <button class="modal-close" onclick="closeModal()">×</button>
        </div>
        <div id="modal-body" class="modal-body"></div>
        <div id="modal-actions" class="modal-actions"></div>
      </div>
    `;
    document.body.appendChild(newOverlay);
  }

  const overlay2 = document.getElementById('modal-overlay');
  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  const actionsEl = document.getElementById('modal-actions');

  titleEl.textContent = title;
  bodyEl.innerHTML = body;
  actionsEl.innerHTML = '';

  // An action the rules block is still listed: pass `disabled` with the
  // reason in `title`, and the button shows grayed out with it.
  actions.forEach(action => {
    const btn = document.createElement('button');
    btn.textContent = action.label;
    if (action.className) btn.className = action.className;
    if (action.title) btn.title = action.title;
    if (action.disabled) {
      btn.disabled = true;
      if (action.title) btn.setAttribute('aria-label', `${action.label}: ${action.title}`);
    } else {
      btn.addEventListener('click', action.onClick);
    }
    actionsEl.appendChild(btn);
  });

  overlay2.classList.remove('hidden');
}

function closeModal() {
  const overlay = document.getElementById('modal-overlay');
  if (overlay) overlay.classList.add('hidden');
}

// ===== Confirmation Dialog =====

function showConfirmationDialog(title, message, onConfirm) {
  const backdrop = document.createElement('div');
  backdrop.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); z-index: 1000;';
  
  const dialog = document.createElement('div');
  dialog.className = 'confirmation-dialog';
  dialog.innerHTML = `
    <h3>${title}</h3>
    <p>${message}</p>
    <div class="confirmation-dialog-buttons">
      <button class="confirm-btn" onclick="this.closest('.confirmation-dialog').parentElement.remove()">No, Cancel</button>
      <button class="cancel-btn" onclick="this.closest('.confirmation-dialog').parentElement.remove()">Yes, Confirm</button>
    </div>
  `;
  
  const confirmBtn = dialog.querySelector('.cancel-btn');
  confirmBtn.onclick = () => {
    backdrop.remove();
    onConfirm();
  };
  
  const cancelBtn = dialog.querySelector('.confirm-btn');
  cancelBtn.onclick = () => {
    backdrop.remove();
  };
  
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);
}

/**
 * Bump when cached rows must be rebuilt from the server once (a new field the
 * cache lacks). A browser whose stored value differs drops its cached
 * transactions and does a cold full load on the next fetch.
 */
const TRANSACTION_CACHE_SCHEMA = 2;

function isTransactionCacheSchemaCurrent(storedSchema) {
  return storedSchema === TRANSACTION_CACHE_SCHEMA;
}
