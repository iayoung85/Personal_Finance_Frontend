// ============================================================
// accounts/account-detail.js — Account Detail View
// Renders the main content area when an account is selected:
// metadata card, classification table, notes, and action list.
// ============================================================

/**
 * Render the Account Detail View in the main content area.
 * Fetches detail (from cache or backend), then builds the DOM.
 * Uses render versioning to discard stale responses during rapid navigation.
 */
async function renderAccountDetail(accountId) {
  const mainContent = document.getElementById('main-content');
  const renderVersion = ++_detailRenderVersion;

  mainContent.innerHTML = '<div style="padding: 40px; text-align: center; color: #888;">Loading account details…</div>';

  try {
    const account = await apiFetchAccountDetail(accountId);
    if (_detailRenderVersion !== renderVersion) return;
    mainContent.innerHTML = _buildAccountDetailHtml(account);
  } catch (fetchError) {
    if (_detailRenderVersion !== renderVersion) return;
    mainContent.innerHTML = `<div style="padding: 20px; color: #c62828;">Error loading account: ${fetchError.message}</div>`;
  }
}

function _buildAccountDetailHtml(account) {
  const displayName = account.custom_name || account.account_name || 'Unknown Account';
  const balance = parseFloat(account.current_balance) || 0;
  const balanceStr = formatCurrency(balance, account.currency || 'USD');
  const isNegative = balance < 0;
  const bankDisplayName = account.bank_name || 'Unknown Bank';

  // Look up parent bank for health info
  const parentBank = banksCache.find(bankItem => bankItem.bank_id === account.bank_id);
  const itemHealth = parentBank ? parentBank.item_health : null;

  // Badges
  const badges = [
    renderOriginBadge(account.origin),
    renderConnectionBadge(account.connection_status),
    renderHealthBadge(account.connection_status, itemHealth),
    renderArchivedBadge(account.is_archived),
    renderClosedBadge(account.is_closed),
    renderCategoryBadge(account.account_category),
    account.is_hidden ? '<span class="badge badge-hidden">Hidden</span>' : '',
    account.holdings_hidden ? '<span class="badge badge-holdings-hidden">Holdings Hidden</span>' : ''
  ].filter(Boolean).join(' ');

  // Subcategory label
  const subcategoryLabel = account.account_subcategory
    ? account.account_subcategory.replace(/_/g, ' ').replace(/\b\w/g, firstChar => firstChar.toUpperCase())
    : '—';

  return `
    <!-- Metadata Card -->
    <div class="detail-card">
      <div class="detail-card-header">
        <h2>${_escapeHtml(displayName)}</h2>
        <div class="detail-card-badges">${badges}</div>
      </div>

      <div class="metadata-grid">
        <div class="metadata-item">
          <span class="metadata-label">Current Balance</span>
          <span class="metadata-value balance ${isNegative ? 'negative' : ''}">${balanceStr}</span>
        </div>
        <div class="metadata-item">
          <span class="metadata-label">Balance Date</span>
          <span class="metadata-value">${account.balance_date || '—'}</span>
        </div>
        <div class="metadata-item">
          <span class="metadata-label">Category</span>
          <span class="metadata-value">${account.account_category || '—'}</span>
        </div>
        <div class="metadata-item">
          <span class="metadata-label">Subcategory</span>
          <span class="metadata-value">${subcategoryLabel}</span>
        </div>
        <div class="metadata-item">
          <span class="metadata-label">Mask</span>
          <span class="metadata-value">${account.effective_mask || '—'}</span>
        </div>
        <div class="metadata-item">
          <span class="metadata-label">Bank</span>
          <span class="metadata-value">
            <a onclick="selectBank('${account.bank_id}')">${_escapeHtml(bankDisplayName)}</a>
          </span>
        </div>
        <div class="metadata-item">
          <span class="metadata-label">Currency</span>
          <span class="metadata-value">${account.currency || 'USD'}</span>
        </div>
        <div class="metadata-item">
          <span class="metadata-label">Created</span>
          <span class="metadata-value">${account.created_at ? formatDate(account.created_at) : '—'}</span>
        </div>
        <div class="metadata-item">
          <span class="metadata-label">Transactions</span>
          <span class="metadata-value">${account.transaction_count !== undefined ? account.transaction_count.toLocaleString() : '—'}</span>
        </div>
      </div>

      <!-- Technical Identifiers -->
      <div class="technical-ids-section">
        <h4 class="section-subheading">Technical Identifiers</h4>
        <div class="technical-ids-grid">
          <div class="tech-id-item">
            <span class="tech-id-label">App Account ID</span>
            <span class="tech-id-value" title="Click to copy" onclick="copyTechId(this)">${_escapeHtml(account.account_id || '—')}</span>
          </div>
          ${account.plaid_account_id ? `
          <div class="tech-id-item">
            <span class="tech-id-label">Plaid Account ID</span>
            <span class="tech-id-value" title="Click to copy" onclick="copyTechId(this)">${_escapeHtml(account.plaid_account_id)}</span>
          </div>` : ''}
          ${account.last_balance_update ? `
          <div class="tech-id-item">
            <span class="tech-id-label">Last Balance Update</span>
            <span class="tech-id-value" title="Click to copy" onclick="copyTechId(this)">${new Date(account.last_balance_update).toLocaleString()}</span>
          </div>` : ''}
          ${account.earliest_plaid_transaction_date ? `
          <div class="tech-id-item">
            <span class="tech-id-label">Earliest Plaid Txn</span>
            <span class="tech-id-value" title="Click to copy" onclick="copyTechId(this)">${_escapeHtml(account.earliest_plaid_transaction_date)}</span>
          </div>` : ''}
        </div>
      </div>

      <!-- Classification Table -->
      <table class="classification-table">
        <thead>
          <tr>
            <th>Field</th>
            <th>Value</th>
            <th>Meaning</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Origin</td>
            <td>${renderOriginBadge(account.origin)}</td>
            <td>${account.origin === 'plaid' ? 'Created from a Plaid Link connection' : 'Created manually by user'}</td>
          </tr>
          <tr>
            <td>Connection</td>
            <td>${renderConnectionBadge(account.connection_status)}</td>
            <td>${_connectionMeaning(account.connection_status)}</td>
          </tr>
        </tbody>
      </table>

      <!-- Notes Field -->
      <div class="notes-field">
        <label class="metadata-label" style="margin-bottom: 4px; display: block;">Notes</label>
        <textarea id="account-notes-input" rows="2" placeholder="Add notes…">${_escapeHtml(account.notes || '')}</textarea>
        <div class="notes-save-row">
          <button class="btn-secondary btn-sm" onclick="saveAccountNotes('${account.account_id}')">Save Notes</button>
        </div>
      </div>
    </div>

    <!-- Actions Section -->
    <div class="actions-section">
      <h3>Account Actions</h3>
      <div class="action-list">
        ${_buildAccountActions(account)}
      </div>
    </div>
  `;
}

/**
 * Build the HTML for account action items.
 */
function _buildAccountActions(account) {
  let actions = '';

  // ── Rename ──
  actions += _actionItem(
    'Rename Account',
    'Change the custom display name for this account.',
    `<button class="btn-action" onclick="promptRenameAccount('${account.account_id}', '${_escapeAttr(account.custom_name || '')}')">Rename</button>`,
    'info-rename',
    'Sets a custom display name. Leave empty to reset to the default bank-account name format.'
  );

  // ── Set Mask ──
  const currentMask = account.user_mask || account.mask || '';
  const maskLabel = currentMask ? 'Change Mask' : 'Set Mask';
  const maskDesc = currentMask
    ? `Current mask: ${currentMask}. Change the last digits displayed alongside this account.`
    : 'No mask on this account. Set the last digits to display alongside the account name in sidebars.';
  actions += _actionItem(
    maskLabel,
    maskDesc,
    `<button class="btn-action" onclick="promptSetMask('${account.account_id}', '${_escapeAttr(currentMask)}')">${maskLabel}</button>`,
    'info-mask',
    'Sets a short identifier (e.g. last 4 digits) shown in parentheses next to the account name. Leave empty to clear. Does not affect Plaid data.'
  );

  // ── Change Category ──
  // A closed account cannot switch to or from an investment account, since
  // that rebuilds its rows. The other types stay available.
  actions += _actionItem(
    'Change Account Type',
    account.is_closed
      ? 'Reassign account category and subcategory. Switching to or from an investment account is not available while the account is closed. Reopen first.'
      : 'Reassign account category and subcategory. Does not affect transaction data.',
    `<button class="btn-action" onclick="promptChangeCategory('${account.account_id}', '${account.account_category}', '${account.account_subcategory || ''}')">Change</button>`,
    'info-change-type',
    'Changes the account classification (e.g., depository, credit, investment). All existing transaction data is preserved.'
  );

  // ── Hide / Unhide (sidebar visibility) ──
  if (account.is_hidden) {
    actions += _actionItem(
      'Unhide Account',
      'Show this account again in the transactions sidebar. Transactions are always included regardless.',
      `<button class="btn-action" onclick="toggleAccountHidden('${account.account_id}', false)">Unhide</button>`,
      'info-unhide',
      'Removes the hidden flag. The account reappears in the transactions sidebar. Transactions, reports, and net-worth calculations always include this account regardless of hidden state.'
    );
  } else {
    actions += _actionItem(
      'Hide Account',
      'Remove from transactions sidebar. Transactions, reports, and net-worth still include this account.',
      `<button class="btn-action" onclick="toggleAccountHidden('${account.account_id}', true)">Hide</button>`,
      'info-hide',
      'Hides the account from the transactions sidebar only. All transactions, balance calculations, reports, and net-worth are unaffected. Use this to declutter the sidebar for accounts you rarely need to view individually.'
    );
  }

  // ── Hide / Unhide Holdings (investment accounts only) ──
  if ((account.account_category || '').toLowerCase() === 'investment') {
    if (account.holdings_hidden) {
      actions += _actionItem(
        'Show Holdings',
        'Include this account in investment holdings and allocation views.',
        `<button class="btn-action" onclick="toggleAccountHoldingsHidden('${account.account_id}', false)">Show Holdings</button>`,
        'info-show-holdings',
        'Removes the holdings-hidden flag. This account\'s holdings will appear in investment holdings tables and allocation calculations.'
      );
    } else {
      actions += _actionItem(
        'Hide Holdings',
        'Exclude from investment holdings and allocation views. Transactions sidebar and transactions are unaffected.',
        `<button class="btn-action" onclick="toggleAccountHoldingsHidden('${account.account_id}', true)">Hide Holdings</button>`,
        'info-hide-holdings',
        'Hides this account\'s holdings from the investments page and allocation summary. Useful for brokerage cash accounts or emergency fund accounts at brokerages that skew allocation percentages. Cannot be overridden — holdings are always excluded.'
      );
    }

    // ── Link CSV Data (offline investment accounts only) ──
    if (account.connection_status !== 'linked') {
      const hasCsvMapping = account.csv_account_number || account.csv_account_name;
      const csvLabel = hasCsvMapping ? 'Update CSV Mapping' : 'Link CSV Data';
      const csvDesc = hasCsvMapping
        ? `Mapped to CSV account "${account.csv_account_number || '—'}".`
        : 'Map this account to a CSV export so holdings can be imported from the Investments page.';
      actions += _csvMappingActionItem(account, csvLabel, csvDesc);
    }
  }

  // ── Move to Bank (manual accounts only) ──
  if (account.origin === 'manual' && account.connection_status === 'manual') {
    actions += _actionItem(
      'Move to Different Bank',
      'Reassign this account to a different bank group.',
      `<button class="btn-action" onclick="promptMoveAccountToBank('${account.account_id}')">Move</button>`,
      'info-move-bank',
      'Moves this manual account under a different bank. If the source bank has no remaining accounts and no Plaid item, it is automatically removed.'
    );
  }

  // ── Close / Reopen ──
  // Both open the dialog in its closing mode, which lists what blocks a
  // close, or the bills that stay paused after a reopen, before it is sent.
  if (account.is_closed) {
    actions += _actionItem(
      'Reopen Account',
      'Unfreeze this account: transactions can be added, deleted and changed again.',
      `<button class="btn-action" onclick="openCloseDialog(ARCHIVE_SCOPE_ACCOUNT, '${account.account_id}')">Reopen</button>`,
      'info-reopen',
      'Shows what changes first: where the account goes on the Transactions page, and the bills on it that are paused and stay paused. Reopening does not change whether the account is hidden.'
    );
  } else {
    actions += _actionItem(
      'Close Account',
      'For an account of yours that is finished. Its balance history is frozen and it moves under Closed. Its transactions stay in every list, report and total.',
      `<button class="btn-warn btn-sm" onclick="openCloseDialog(ARCHIVE_SCOPE_ACCOUNT, '${account.account_id}')">Close</button>`,
      'info-close',
      'Shows what will change first. An account can be closed once its balance is zero, no active bill uses it, and no transaction on it is still waiting on you; anything in the way is listed with a link. For a connected investment account, its holdings are checked with Plaid first. A new transaction from the bank reopens a closed account by itself.'
    );
  }

  // ── Archive / Unarchive ──
  // Both open the archive dialog, which says what will change before it is sent.
  if (account.is_archived) {
    actions += _actionItem(
      'Unarchive Account',
      'Bring this account back into your books: the transactions list, reports, Budget, alerts and net worth.',
      `<button class="btn-action" onclick="openArchiveDialog(ARCHIVE_SCOPE_ACCOUNT, '${account.account_id}')">Unarchive</button>`,
      'info-unarchive',
      'Shows what comes back first: the transactions, how many are unreviewed or on your catch-all category, and any transfers that will be unlinked. If the bank is archived, it comes back with this account and its other accounts stay archived.'
    );
  } else {
    actions += _actionItem(
      'Archive Account',
      'For an account that is not yours. It leaves every list, report, total and alert. Its data is kept.',
      `<button class="btn-warn btn-sm" onclick="openArchiveDialog(ARCHIVE_SCOPE_ACCOUNT, '${account.account_id}')">Archive</button>`,
      'info-archive',
      'Shows what will change first: the transactions that leave your reports and Budget, the balance that leaves net worth, and any transfers with your own accounts that will be unlinked, which you agree to account by account. A connected account keeps syncing out of sight. An active bill that uses the account blocks it.'
    );
  }

  // ── Reset Account ──
  // The API refuses to reset a closed account, so the button is shown
  // disabled with the way out rather than left off.
  let resetDescription = 'Delete all transaction data and set a new opening balance.';
  if (account.is_closed) {
    resetDescription = 'Not available while the account is closed. Reopen first.';
  } else if (account.origin === 'plaid' && account.connection_status === 'linked') {
    resetDescription = 'Delete all historical Plaid transaction data and re-derive opening balance from next sync.';
  }
  const resetButton = account.is_closed
    ? `<span class="action-disabled-wrap" title="${CLOSED_ACCOUNT_ACTION_REASON}"><button class="btn-warn btn-sm" disabled>Reset</button></span>`
    : `<button class="btn-warn btn-sm" onclick="openResetAccountModal('${account.account_id}', '${account.origin}', '${account.connection_status}')">Reset</button>`;
  actions += _actionItem(
    'Reset Account',
    resetDescription,
    resetButton,
    'info-reset',
    'For Plaid accounts: deletes transaction history, resets sync cursor, and re-derives opening balance on next sync. For manual accounts: deletes all transactions and prompts for a new opening balance. Requires confirmation. A closed account has to be reopened first.'
  );

  // ── Delete Account ──
  // The API refuses to delete a connected account, so the button is shown
  // disabled with the way out rather than left off.
  const isLinked = account.connection_status === 'linked';
  const deleteButton = isLinked
    ? '<span class="action-disabled-wrap" title="A connected account cannot be deleted. Stop sharing it with the app at the bank first, which keeps it here as a manual account."><button class="btn-danger btn-sm" disabled>Delete</button></span>'
    : `<button class="btn-danger btn-sm" onclick="deleteAccount('${account.account_id}', '${_escapeAttr(account.custom_name || account.account_name)}')">Delete</button>`;
  actions += _actionItem(
    'Delete Account & All Data',
    isLinked
      ? 'Not available while the account is connected. To keep it out of your books, archive it instead.'
      : 'Permanently removes this account, all transactions, balance history, and snapshots. Irreversible.',
    deleteButton,
    'info-delete',
    isLinked
      ? 'A connected account cannot be deleted. To delete it, first stop sharing it with the app at the bank, which turns it into a manual account here, then delete it. To keep it and its data out of your books, archive it.'
      : 'This is a permanent, irreversible action. All transaction data, balance history, and snapshots for this account will be destroyed.'
  );

  return actions;
}

/**
 * Build a single action item row.
 */
function _actionItem(title, description, buttonHtml, tooltipId, tooltipText) {
  return `
    <div class="action-item">
      <div class="action-item-left">
        <span class="action-item-title">${title}</span>
        <span class="action-item-desc">${description}</span>
        ${tooltipId ? `<div id="${tooltipId}" class="info-tooltip">${tooltipText}</div>` : ''}
      </div>
      <div class="action-item-right">
        ${tooltipId ? `<button class="info-btn" onclick="toggleInfoTooltip('${tooltipId}')" title="More info">ⓘ</button>` : ''}
        ${buttonHtml}
      </div>
    </div>
  `;
}

/**
 * Build the CSV mapping action item with an inline expandable form.
 * The form fields are hidden until the user clicks the expand button.
 */
function _csvMappingActionItem(account, title, description) {
  const accountId = account.account_id;
  const currentNumber = _escapeAttr(account.csv_account_number || '');
  const currentName = _escapeAttr(account.csv_account_name || '');
  const formId = `csv-mapping-form-${accountId}`;

  return `
    <div class="action-item action-item-expandable">
      <div class="action-item-left" style="width: 100%;">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <div>
            <span class="action-item-title">${title}</span>
            <span class="action-item-desc" style="display: block;">${description}</span>
          </div>
          <div class="action-item-right">
            <button class="info-btn" onclick="toggleInfoTooltip('info-csv-mapping')" title="More info">ⓘ</button>
            <button class="btn-action" onclick="toggleCsvMappingForm('${formId}')">
              ${currentNumber ? 'Edit' : 'Map'}
            </button>
          </div>
        </div>
        <div id="info-csv-mapping" class="info-tooltip">
          Copy the account number and name exactly as they appear in your CSV export. These values let the system match CSV rows to this account during import on the Investments page.
        </div>
        <div id="${formId}" class="csv-mapping-form hidden">
          <div class="form-stack" style="margin-top: 10px;">
            <div class="form-field">
              <label>CSV Account Number</label>
              <input type="text" id="${formId}-number" value="${currentNumber}"
                     placeholder="e.g., Z12345678" maxlength="50" autocomplete="off">
              <div class="form-hint">The account number as shown in the CSV file.</div>
            </div>
            <div class="form-field">
              <label>CSV Account Name</label>
              <input type="text" id="${formId}-name" value="${currentName}"
                     placeholder="e.g., INDIVIDUAL - TOD" maxlength="255" autocomplete="off">
              <div class="form-hint">The account name/description as shown in the CSV file.</div>
            </div>
            <div id="${formId}-error" class="form-error hidden"></div>
            <div style="display: flex; gap: 8px; justify-content: flex-end;">
              <button class="btn-secondary btn-sm" onclick="toggleCsvMappingForm('${formId}')">Cancel</button>
              <button class="btn-primary btn-sm" onclick="saveCsvMapping('${accountId}', '${formId}')">Save Mapping</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function toggleCsvMappingForm(formId) {
  const form = document.getElementById(formId);
  if (form) form.classList.toggle('hidden');
}

async function saveCsvMapping(accountId, formId) {
  const numberInput = document.getElementById(`${formId}-number`);
  const nameInput = document.getElementById(`${formId}-name`);
  const errorEl = document.getElementById(`${formId}-error`);

  const csvAccountNumber = (numberInput?.value || '').trim();
  const csvAccountName = (nameInput?.value || '').trim();

  if (!csvAccountNumber) {
    errorEl.textContent = 'CSV Account Number is required.';
    errorEl.classList.remove('hidden');
    return;
  }

  errorEl.classList.add('hidden');

  try {
    showToast('Saving CSV mapping…', 'info');
    await apiUpdateAccount(accountId, {
      csv_account_number: csvAccountNumber,
      csv_account_name: csvAccountName || null
    });
    showToast('CSV mapping saved', 'success');
    await reloadAndReselect();
  } catch (saveError) {
    errorEl.textContent = saveError.message;
    errorEl.classList.remove('hidden');
  }
}

// ── Account Action Handlers ──────────────────────────────────

async function promptRenameAccount(accountId, currentCustomName) {
  const newName = prompt('Enter a custom name for this account (leave empty to reset):', currentCustomName);
  if (newName === null) return;

  try {
    showToast('Updating account name…', 'info');
    const result = await apiUpdateAccount(accountId, { custom_name: newName.trim() || null });

    // Backend relabels transfer-partner categories in-place and returns the
    // list so we can patch the local IndexedDB cache without a full refresh.
    if (result.relabeled_transactions && result.relabeled_transactions.length > 0) {
      const relabeled = result.relabeled_transactions;
      const txnIds = relabeled.map(function(entry) { return entry.transaction_id; });
      const newCategory = relabeled[0].user_category;
      if (window.txnDB) {
        window.txnDB.patchBatch(txnIds, { user_category: newCategory }).catch(function(patchError) {
          console.warn('Failed to patch relabeled transfers in IndexedDB:', patchError);
        });
      }
    }

    showToast('Account renamed successfully', 'success');
    await reloadAndReselect();
  } catch (renameError) {
    showToast(`Failed to rename: ${renameError.message}`, 'error');
  }
}

async function promptSetMask(accountId, currentMask) {
  const newMask = prompt('Enter account mask (e.g. last 4 digits). Leave empty to clear:', currentMask);
  if (newMask === null) return;

  const trimmed = newMask.trim();
  if (trimmed.length > 10) {
    showToast('Mask must be 10 characters or fewer', 'error');
    return;
  }

  try {
    showToast('Updating mask…', 'info');
    await apiUpdateAccount(accountId, { user_mask: trimmed || null });
    showToast(trimmed ? 'Mask updated' : 'Mask cleared', 'success');
    await reloadAndReselect();
  } catch (maskError) {
    showToast(`Failed to update mask: ${maskError.message}`, 'error');
  }
}

function promptChangeCategory(accountId, currentCategory, currentSubcategory) {
  // Build a small inline form in a modal-like approach using the confirm modal
  // For simplicity, use a prompt-based approach with the category reference
  const categoryKeys = Object.keys(categoriesReference);
  const changedAccount = accountsCache.find(acct => acct.account_id === accountId);
  const isClosed = Boolean(changedAccount && changedAccount.is_closed);
  // A switch to or from an investment account is listed with why it is off,
  // rather than left out.
  const categoryList = categoryKeys.map((key, index) => {
    const blocked = isClosed && isInvestmentSwitch(currentCategory, key);
    return `${index + 1}. ${key}${blocked ? ' (not available: this account is closed, reopen first)' : ''}`;
  }).join('\n');

  const choiceStr = prompt(
    `Current category: ${currentCategory}\n\nSelect new category (enter number):\n${categoryList}`,
    ''
  );
  if (choiceStr === null || choiceStr.trim() === '') return;

  const choiceIndex = parseInt(choiceStr, 10) - 1;
  if (isNaN(choiceIndex) || choiceIndex < 0 || choiceIndex >= categoryKeys.length) {
    showToast('Invalid category selection', 'error');
    return;
  }

  const newCategory = categoryKeys[choiceIndex];
  if (isClosed && isInvestmentSwitch(currentCategory, newCategory)) {
    showToast(`${CLOSED_ACCOUNT_ACTION_REASON} A closed account cannot switch to or from an investment account.`, 'error');
    return;
  }
  const subcategories = categoriesReference[newCategory]?.subtypes || [];

  let newSubcategory = null;
  if (subcategories.length > 0) {
    const subList = subcategories.map((sub, subIndex) => `${subIndex + 1}. ${sub}`).join('\n');
    const subChoiceStr = prompt(
      `Select subcategory for ${newCategory} (enter number, or leave empty for none):\n${subList}`,
      ''
    );
    if (subChoiceStr !== null && subChoiceStr.trim() !== '') {
      const subChoiceIndex = parseInt(subChoiceStr, 10) - 1;
      if (subChoiceIndex >= 0 && subChoiceIndex < subcategories.length) {
        newSubcategory = subcategories[subChoiceIndex];
      }
    }
  }

  // Detect investment transitions — these require dedicated endpoints
  const isTransitionToInvestment = isInvestmentSwitch(currentCategory, newCategory) && newCategory === 'investment';
  const isTransitionFromInvestment = isInvestmentSwitch(currentCategory, newCategory) && currentCategory === 'investment';

  if (isTransitionToInvestment) {
    _promptTransitionToInvestment(accountId, newSubcategory);
  } else if (isTransitionFromInvestment) {
    _promptTransitionToDepository(accountId, newCategory, newSubcategory);
  } else {
    _doChangeCategory(accountId, newCategory, newSubcategory);
  }
}

/**
 * Prompt the user with a warning before transitioning to investment type.
 * Uses the dedicated transition-to-investment endpoint.
 */
function _promptTransitionToInvestment(accountId, subcategory) {
  openConfirmModal(
    'Transition to Investment Account',
    'This will convert the account to an investment ledger. ' +
    'The opening balance and manual opening balance anchors will be removed, ' +
    'all balance history and snapshots will be purged, and historical trending rows ' +
    'will be backfilled. Existing manual transactions are preserved. ' +
    'This is a structural change — are you sure?',
    async () => {
      try {
        showToast('Transitioning to investment…', 'info');
        const transitionResult = await apiTransitionToInvestment(accountId, subcategory || 'brokerage');
        showToast('Account transitioned to investment', 'success');
        await reloadAndReselect();
        showNoticesToast(extractNotices(transitionResult));
      } catch (transitionError) {
        showToast(`Failed to transition: ${transitionError.message}`, 'error');
      }
    },
    { buttonLabel: 'Transition', buttonClass: 'btn-warn' }
  );
}

/**
 * Prompt the user with a warning + opening balance form before transitioning
 * from investment to a non-investment type (depository, credit, etc.).
 * Uses the dedicated transition-to-depository endpoint.
 */
function _promptTransitionToDepository(accountId, targetCategory, subcategory) {
  // For transition-to-depository, we need opening balance info.
  // Show the transition modal which has the form fields.
  const modal = document.getElementById('transition-to-depository-modal');
  const descEl = document.getElementById('transition-dep-description');
  const categoryLabel = targetCategory.charAt(0).toUpperCase() + targetCategory.slice(1);

  descEl.textContent =
    `This will convert the investment account to a ${categoryLabel} ledger. ` +
    'Non-zero trending transactions will be preserved as manual Adjustment transactions. ' +
    'Zero-amount trending rows will be deleted. An opening balance anchor will be created ' +
    'at the date and amount you specify below, and the running-balance ledger and snapshots ' +
    'will be rebuilt. Please provide the opening balance for the new ledger.';

  // Pre-populate subcategory select for the target category
  const subSelect = document.getElementById('transition-dep-subcategory');
  populateSubcategorySelect(subSelect, targetCategory, subcategory || '');

  // Clear previous values
  document.getElementById('transition-dep-balance').value = '';
  document.getElementById('transition-dep-date').value = '';
  document.getElementById('transition-dep-error').classList.add('hidden');

  // Store context for submit handler
  modal.dataset.accountId = accountId;
  modal.dataset.targetCategory = targetCategory;

  modal.classList.remove('hidden');
}

function closeTransitionToDepositoryModal() {
  document.getElementById('transition-to-depository-modal').classList.add('hidden');
}

async function submitTransitionToDepository() {
  const modal = document.getElementById('transition-to-depository-modal');
  const accountId = modal.dataset.accountId;
  const errorEl = document.getElementById('transition-dep-error');

  const balanceInput = document.getElementById('transition-dep-balance').value.trim();
  const dateInput = getDateInputValue('transition-dep-date').trim();
  const subcategory = document.getElementById('transition-dep-subcategory').value || null;

  if (!balanceInput || isNaN(parseFloat(balanceInput))) {
    errorEl.textContent = 'Please enter a valid opening balance amount.';
    errorEl.classList.remove('hidden');
    return;
  }
  if (!dateInput || !/^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
    errorEl.textContent = 'Please enter a valid date in YYYY-MM-DD format.';
    errorEl.classList.remove('hidden');
    return;
  }

  errorEl.classList.add('hidden');
  closeTransitionToDepositoryModal();

  try {
    showToast('Transitioning from investment…', 'info');
    const transitionResult = await apiTransitionToDepository(accountId, parseFloat(balanceInput), dateInput, subcategory || 'savings');
    showToast('Account transitioned successfully', 'success');
    await reloadAndReselect();
    showNoticesToast(extractNotices(transitionResult));
  } catch (transitionError) {
    showToast(`Failed to transition: ${transitionError.message}`, 'error');
  }
}

async function _doChangeCategory(accountId, category, subcategory) {
  try {
    showToast('Updating account type…', 'info');
    const fields = { account_category: category };
    if (subcategory) fields.account_subcategory = subcategory;
    await apiUpdateAccount(accountId, fields);
    showToast('Account type updated', 'success');
    await reloadAndReselect();
  } catch (categoryError) {
    showToast(`Failed to change type: ${categoryError.message}`, 'error');
  }
}

async function toggleAccountHidden(accountId, hidden) {
  try {
    showToast(hidden ? 'Hiding account…' : 'Unhiding account…', 'info');
    await apiUpdateAccount(accountId, { is_hidden: hidden });
    showToast(hidden ? 'Account hidden from sidebar' : 'Account visible in sidebar', 'success');
    await reloadAndReselect();
  } catch (error) {
    showToast(`Failed: ${error.message}`, 'error');
  }
}

async function toggleAccountHoldingsHidden(accountId, hidden) {
  try {
    showToast(hidden ? 'Hiding holdings…' : 'Showing holdings…', 'info');
    await apiUpdateAccount(accountId, { holdings_hidden: hidden });
    showToast(hidden ? 'Holdings hidden from investments' : 'Holdings visible in investments', 'success');
    await reloadAndReselect();
  } catch (error) {
    showToast(`Failed: ${error.message}`, 'error');
  }
}

let _pendingMoveAccountId = null;

function promptMoveAccountToBank(accountId) {
  _pendingMoveAccountId = accountId;

  const currentAccount = accountsCache.find(acct => acct.account_id === accountId);
  const currentBankId = currentAccount ? currentAccount.bank_id : null;

  const availableBanks = banksCache
    .filter(bank => bank.bank_id !== currentBankId)
    .sort((bankA, bankB) => buildBankDisplayName(bankA).localeCompare(buildBankDisplayName(bankB)));

  // Store for filter use
  _moveBankChoices = availableBanks;

  const searchInput = document.getElementById('move-bank-search');
  searchInput.value = '';
  _renderMoveBankList(availableBanks);

  document.getElementById('move-account-error').classList.add('hidden');
  document.getElementById('move-account-modal').classList.remove('hidden');

  // Auto-focus the search field
  setTimeout(() => searchInput.focus(), 50);
}

let _moveBankChoices = [];

function filterMoveBankList() {
  const query = (document.getElementById('move-bank-search').value || '').toLowerCase();
  const filtered = query
    ? _moveBankChoices.filter(bank => buildBankDisplayName(bank).toLowerCase().includes(query))
    : _moveBankChoices;
  _renderMoveBankList(filtered);
}

function _renderMoveBankList(banks) {
  const container = document.getElementById('move-bank-list');
  if (banks.length === 0) {
    container.innerHTML = '<div style="padding: 12px; color: var(--text-muted); text-align: center; font-size: 13px;">No matching banks</div>';
    return;
  }
  container.innerHTML = banks.map(bank => {
    const displayName = buildBankDisplayName(bank);
    const accountCount = (bank.accounts || []).length;
    return `
      <div class="move-bank-item" onclick="selectMoveBank('${bank.bank_id}', '${_escapeAttr(displayName)}')">
        <span class="status-dot ${getStatusDotClass(bank.connection_status, bank.item_health)}"></span>
        <span>${_escapeHtml(displayName)}</span>
        <span class="bank-account-count">${accountCount} acct${accountCount !== 1 ? 's' : ''}</span>
      </div>`;
  }).join('');
}

function selectMoveBank(targetBankId, targetBankName) {
  const accountIdToMove = _pendingMoveAccountId;
  closeMoveAccountModal();

  openConfirmModal(
    'Move Account',
    `Move this account to "${targetBankName}"?`,
    async () => {
      try {
        showToast('Moving account…', 'info');
        await apiMoveAccountToBank(accountIdToMove, targetBankId);
        showToast(`Account moved to ${targetBankName}`, 'success');
        await reloadAndReselect();
      } catch (moveError) {
        showToast(`Failed to move: ${moveError.message}`, 'error');
      }
    },
    { buttonLabel: 'Move', buttonClass: 'btn-action' }
  );
}

function closeMoveAccountModal() {
  document.getElementById('move-account-modal').classList.add('hidden');
  _pendingMoveAccountId = null;
}

function deleteAccount(accountId, accountName) {
  openConfirmModal(
    'Delete Account & All Data',
    `This will permanently delete "${accountName}" and ALL its transactions, balance history, and snapshots. This action cannot be undone.`,
    async () => {
      try {
        showToast('Deleting account…', 'info');
        await apiHardDeleteAccount(accountId);
        showToast('Account and all related data permanently deleted', 'success');
        selectedAccountId = null;
        await reloadAndReselect();
      } catch (deleteError) {
        showToast(`Failed to delete: ${deleteError.message}`, 'error');
      }
    },
    {
      buttonLabel: 'Delete Permanently',
      buttonClass: 'btn-danger'
    }
  );
}

function openResetAccountModal(accountId, origin, connectionStatus) {
  pendingResetAccountId = accountId;
  const descriptionEl = document.getElementById('reset-modal-description');
  const manualFields = document.getElementById('reset-manual-fields');
  const errorEl = document.getElementById('reset-account-error');
  errorEl.classList.add('hidden');

  if (origin === 'plaid' && connectionStatus === 'linked') {
    descriptionEl.textContent =
      'This will delete all historical Plaid transaction data and reset the sync cursor. ' +
      'The opening balance will be re-derived from the next Plaid sync. This cannot be undone.';
    manualFields.classList.add('hidden');
  } else {
    descriptionEl.textContent =
      'This will delete all transaction data for this account. ' +
      'You will need to provide a new opening balance and date.';
    manualFields.classList.remove('hidden');
    document.getElementById('reset-new-balance').value = '';
    document.getElementById('reset-new-date').value = todayISO();
  }

  document.getElementById('reset-account-modal').classList.remove('hidden');
}

function closeResetAccountModal() {
  document.getElementById('reset-account-modal').classList.add('hidden');
  pendingResetAccountId = null;
}

async function submitResetAccount() {
  if (!pendingResetAccountId) return;
  const errorEl = document.getElementById('reset-account-error');
  errorEl.classList.add('hidden');

  // Gather opening balance fields for manual accounts
  const manualFields = document.getElementById('reset-manual-fields');
  const isManualReset = manualFields && !manualFields.classList.contains('hidden');

  let openingBalance = null;
  let openingBalanceDate = null;

  if (isManualReset) {
    const balanceInput = document.getElementById('reset-new-balance');
    const dateInput = document.getElementById('reset-new-date');
    openingBalance = parseFloat(balanceInput?.value) || 0;
    openingBalanceDate = getDateInputValue(dateInput) || todayISO();
  }

  try {
    showToast('Resetting account…', 'info');
    await apiResetAccount(pendingResetAccountId, openingBalance, openingBalanceDate);
    showToast('Account reset successfully', 'success');
    closeResetAccountModal();
    await reloadAndReselect();
  } catch (resetError) {
    errorEl.textContent = resetError.message;
    errorEl.classList.remove('hidden');
  }
}

async function saveAccountNotes(accountId) {
  const notesInput = document.getElementById('account-notes-input');
  if (!notesInput) return;
  try {
    showToast('Saving notes…', 'info');
    await apiUpdateAccount(accountId, { notes: notesInput.value });
    showToast('Notes saved', 'success');
  } catch (notesError) {
    showToast(`Failed to save notes: ${notesError.message}`, 'error');
  }
}

// ── Helpers ──────────────────────────────────────────────────

function _connectionMeaning(connectionStatus) {
  const meanings = {
    linked: 'Actively connected to Plaid. Syncing data automatically.',
    dormant: 'Plaid-connected but transactions not yet billed. Operating as manual. Activate to start syncing.',
    converted: 'Was Plaid-linked, converted to manual. Plaid billing stopped. Re-link available.',
    manual: 'Manual data-entry mode. Transactions are entered by the user.'
  };
  return meanings[connectionStatus] || 'Unknown';
}

function _escapeAttr(text) {
  return (text || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');
}
