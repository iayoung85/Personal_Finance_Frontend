// ============================================================
// accounts/utils.js — Shared Helpers
// Currency formatting, badge rendering, validation helpers,
// status toast, and confirmation dialogs. No network calls,
// no direct DOM rendering of page sections.
// ============================================================

/**
 * Format a numeric value as USD currency string.
 */
function formatCurrency(amount, currency = 'USD') {
  const numericAmount = parseFloat(amount) || 0;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency
  }).format(numericAmount);
}

/**
 * Build the human-readable display name for an account.
 * When showMaskWithName preference is on, appends (mask) to custom names
 * unless the mask is already embedded.  Falls back to "BankName - AccountName (mask)".
 */
function buildAccountDisplayName(account) {
  const mask = account.effective_mask || account.user_mask || account.mask;
  const config = typeof getAppConfig === 'function' ? getAppConfig() : {};
  const showMask = config.showMaskWithName !== false;

  if (account.custom_name) {
    if (showMask && mask && !account.custom_name.includes(mask)) {
      return `${account.custom_name} (${mask})`;
    }
    return account.custom_name;
  }

  const bankName = account.bank_name || '';
  const accountName = account.account_name || 'Unknown Account';

  let nameWithMask = accountName;
  if (mask && !accountName.includes(mask)) {
    nameWithMask = `${accountName} (${mask})`;
  }

  return bankName ? `${bankName} - ${nameWithMask}` : nameWithMask;
}

/**
 * Build the display name for a bank. Prefers custom_name.
 */
function buildBankDisplayName(bank) {
  return bank.custom_name || bank.bank_name || 'Unknown Bank';
}

/**
 * Create HTML for an origin badge.
 */
function renderOriginBadge(origin) {
  const cssClass = origin === 'plaid' ? 'badge-origin-plaid' : 'badge-origin-manual';
  const label = origin === 'plaid' ? 'Plaid' : 'Manual';
  return `<span class="badge ${cssClass}">${label}</span>`;
}

/**
 * Create HTML for a connection status badge.
 */
function renderConnectionBadge(connectionStatus) {
  const map = {
    linked:    { css: 'badge-conn-linked',    label: 'Linked' },
    dormant:   { css: 'badge-conn-dormant',   label: 'Dormant' },
    converted: { css: 'badge-conn-converted', label: 'Converted' },
    manual:    { css: 'badge-conn-manual',    label: 'Manual' }
  };
  const entry = map[connectionStatus] || map.manual;
  return `<span class="badge ${entry.css}">${entry.label}</span>`;
}

/**
 * Create HTML for a health badge (only meaningful when connection=linked).
 * Requires bank-level item health info which may come from the plaid_item status.
 */
function renderHealthBadge(connectionStatus, itemHealth) {
  if (connectionStatus !== 'linked') return '';

  if (!itemHealth || itemHealth === 'active' || itemHealth === 'ok') {
    return '<span class="badge badge-health-ok">✓ OK</span>';
  }
  if (itemHealth === 'needs_update') {
    return '<span class="badge badge-health-warn">⚠ Needs Update</span>';
  }
  return '<span class="badge badge-health-error">✗ Error</span>';
}

/**
 * Create HTML for an archived badge (shown when is_archived=true).
 */
function renderArchivedBadge(isArchived) {
  if (!isArchived) return '';
  return '<span class="badge badge-archived">Archived</span>';
}

/**
 * Create HTML for a closed badge (shown when is_closed=true).
 */
function renderClosedBadge(isClosed) {
  if (!isClosed) return '';
  return '<span class="badge badge-closed">Closed</span>';
}

/**
 * Whether a bank counts as closed. A bank has no closed flag of its own:
 * it is closed when it has accounts and every one of them is.
 * @param {{accounts?: Array<{is_closed?: boolean}>}} bank A bank from GET /api/accounts/banks.
 * @returns {boolean}
 */
function isBankClosed(bank) {
  const childAccounts = (bank && bank.accounts) || [];
  if (childAccounts.length === 0) return false;
  return childAccounts.every(account => Boolean(account.is_closed));
}

/**
 * Split the banks the sidebar lists into its three groups. An archived bank
 * is not the user's, so it goes under Archived whether or not its accounts
 * are closed.
 * @param {Array<object>} banks In the order to list them.
 * @returns {{active: Array<object>, closed: Array<object>, archived: Array<object>}}
 */
function groupBanksForSidebar(banks) {
  const groups = { active: [], closed: [], archived: [] };
  (banks || []).forEach(bank => {
    if (bank.is_archived) groups.archived.push(bank);
    else if (isBankClosed(bank)) groups.closed.push(bank);
    else groups.active.push(bank);
  });
  return groups;
}

// Shown on each control the API refuses while an account is closed.
const CLOSED_ACCOUNT_ACTION_REASON = 'This account is closed. Reopen first.';

/**
 * Whether changing an account's type from one category to another is the
 * switch to or from an investment account, which rebuilds its rows.
 * @param {string} currentCategory
 * @param {string} newCategory
 * @returns {boolean}
 */
function isInvestmentSwitch(currentCategory, newCategory) {
  return (currentCategory === 'investment') !== (newCategory === 'investment');
}

/**
 * Why the Close Bank button cannot be pressed, or '' when it can.
 * A bank whose accounts are all closed still offers Close while it is
 * linked, since closing it is what disconnects it.
 * @param {{accounts?: Array<object>, connection_status?: string}} bank
 * @returns {string}
 */
function closeBankDisabledReason(bank) {
  const childAccounts = (bank && bank.accounts) || [];
  if (childAccounts.length === 0) return 'This bank has no accounts to close.';
  if (isBankClosed(bank) && bank.connection_status !== 'linked') {
    return 'Every account under this bank is closed already. Reopen an account from its own page.';
  }
  return '';
}

/**
 * Create HTML for a category badge.
 */
function renderCategoryBadge(category) {
  if (!category) return '';
  const label = category.charAt(0).toUpperCase() + category.slice(1);
  return `<span class="badge badge-category">${label}</span>`;
}

/**
 * Return the CSS class for a status dot based on connection_status and optional health.
 */
function getStatusDotClass(connectionStatus, itemHealth) {
  if (connectionStatus === 'linked') {
    if (itemHealth === 'needs_update') return 'needs-update';
    if (itemHealth === 'error') return 'error';
    return 'linked';
  }
  if (connectionStatus === 'converted') return 'converted';
  return 'manual';
}

/**
 * Copy a technical ID value to clipboard and show brief feedback.
 */
function copyTechId(el) {
  const text = el.textContent.trim();
  if (!text || text === '—') return;
  navigator.clipboard.writeText(text).then(() => {
    el.classList.add('copied');
    setTimeout(() => el.classList.remove('copied'), 1200);
  });
}

/**
 * Show a floating status toast message.
 */
function showToast(message, type = 'info') {
  const toast = document.getElementById('status-toast');
  toast.textContent = message;
  toast.className = `status-toast ${type}`;
  toast.onclick = null;
  // Auto-hide after delay
  clearTimeout(toast._hideTimer);
  toast._hideTimer = setTimeout(() => {
    toast.classList.add('hidden');
  }, type === 'error' ? 5000 : 3000);
}

/**
 * Show API notices in the status toast and keep them up until the user
 * clicks the toast, since they explain something the user has to act on or
 * know about and the normal toast would be gone in seconds.
 *
 * @param {string[]} notices - Messages from the API response; nothing is shown when empty.
 */
function showNoticesToast(notices) {
  if (!notices || notices.length === 0) return;
  const toast = document.getElementById('status-toast');
  clearTimeout(toast._hideTimer);
  toast.textContent = notices.join('\n\n') + '\n\n(Click to dismiss)';
  toast.className = 'status-toast info sticky';
  toast.onclick = () => {
    toast.classList.add('hidden');
    toast.onclick = null;
  };
}

/**
 * Open the reusable confirmation modal.
 * @param {string} title - Modal title.
 * @param {string} message - Description of what will happen.
 * @param {Function} onConfirm - Callback when user confirms.
 * @param {object} options - { buttonLabel: string, buttonClass: string }
 */
function openConfirmModal(title, message, onConfirm, options = {}) {
  const {
    buttonLabel = 'Confirm',
    buttonClass = 'btn-danger'
  } = options;

  document.getElementById('confirm-modal-title').textContent = title;
  document.getElementById('confirm-modal-message').textContent = message;

  const confirmBtn = document.getElementById('confirm-modal-btn');
  confirmBtn.textContent = buttonLabel;
  confirmBtn.className = buttonClass;

  pendingConfirmAction = { onConfirm };

  document.getElementById('confirm-modal').classList.remove('hidden');

  // Auto-focus the confirm button so Enter triggers it immediately
  confirmBtn.focus();
}

function closeConfirmModal() {
  document.getElementById('confirm-modal').classList.add('hidden');
  pendingConfirmAction = null;
}

function executeConfirmedAction() {
  if (!pendingConfirmAction) return;
  const { onConfirm } = pendingConfirmAction;
  closeConfirmModal();
  onConfirm();
}

/**
 * Populate the category <select> options from the categoriesReference cache.
 */
function populateCategorySelect(selectElement, selectedValue = '') {
  let html = '<option value="">— Select Category —</option>';
  for (const [key, catInfo] of Object.entries(categoriesReference)) {
    const selected = key === selectedValue ? ' selected' : '';
    const label = catInfo.label || key;
    html += `<option value="${key}"${selected}>${label}</option>`;
  }
  selectElement.innerHTML = html;
}

/**
 * Populate subcategory <select> based on a chosen category.
 */
function populateSubcategorySelect(selectElement, category, selectedValue = '') {
  let html = '<option value="">— Optional —</option>';
  const catInfo = categoriesReference[category];
  if (catInfo && catInfo.subtypes) {
    for (const subtype of catInfo.subtypes) {
      const selected = subtype === selectedValue ? ' selected' : '';
      const label = subtype.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
      html += `<option value="${subtype}"${selected}>${label}</option>`;
    }
  }
  selectElement.innerHTML = html;
}

/**
 * Build an info-button + collapsible tooltip snippet.
 * @param {string} tooltipId - Unique ID for toggling.
 * @param {string} tooltipText - Help text.
 */
function renderInfoButton(tooltipId, tooltipText) {
  return `
    <button class="info-btn" onclick="toggleInfoTooltip('${tooltipId}')" title="More info">ⓘ</button>
    <div id="${tooltipId}" class="info-tooltip">${tooltipText}</div>
  `;
}

function toggleInfoTooltip(tooltipId) {
  const el = document.getElementById(tooltipId);
  if (el) el.classList.toggle('visible');
}
