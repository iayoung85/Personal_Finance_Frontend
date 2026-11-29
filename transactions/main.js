// ============================================================
// transactions/main.js — Application Bootstrap
// $(document).ready() — orchestrates startup, attaches
// delegated jQuery event handlers. Loaded LAST.
// ============================================================

$(document).ready(async function() {
  await window.BACKEND_URL_PROMISE;
  if (window.ensureLocalDevSession) {
    window.ensureLocalDevSession();
  }
  refreshAuthState();
  if (!token) {
    alert('Please log in first');
    window.location.href = 'index.html';
    return;
  }
  await initAppConfig();
  // After the server preferences land, so a new browser or a reset gets the
  // user's Default Date Range instead of the built-in fallback.
  setDefaultDates();
  initDateFilterActivityTracking();
  refreshFiscalDateFilter();
  initPrivacyMode();

  // Load accounts and settings in parallel; keep checkboxes unchecked until both complete
  await Promise.all([loadAccounts(), loadSettings()]);

  // Restore last-selected account from previous session, or default to all.
  // Deep-links with ?search= (e.g. report drill-downs) or ?category= (Uses links
  // on the Categories page) always show all accounts
  // so the filter matches across the full ledger.
  // Deep-links force "all dates" so historical drilldowns are never hidden by
  // the last-12-months default, but only in this tab: the saved filter and
  // account are shared with the user's other tabs.
  const savedAccountId = localStorage.getItem('pf_selected_account');
  const deepLink = parseTransactionsDeepLink(window.location.search);
  // The saved settings are loaded by now, so this is not overwritten by them.
  if (deepLink.showsPendingRows) showPendingRowsForThisPage();
  const startupPlan = transactionsStartupPlan(
    deepLink,
    localStorage.getItem('pf_date_filter_active'),
    savedAccountId,
    Boolean(savedAccountId) && accounts.some(a => a.account_id === savedAccountId),
  );

  if (startupPlan.showAllDatesForPage) {
    showAllDatesForThisPage();
  }

  if (startupPlan.restoreAccountId) {
    await selectAccount(startupPlan.restoreAccountId, true);
  } else {
    if (startupPlan.forgetSavedAccount) localStorage.removeItem('pf_selected_account');
    selectAllAccounts();
  }

  // Wait for IndexedDB worker to be ready, then run one-time migrations
  if (window.txnDB) {
    await window.txnDB.ready();
    try {
      // One-time: migrate localStorage → IndexedDB (Phase 2 leftover)
      var idbCount = await window.txnDB.count();
      if (idbCount === 0) {
        var lsRaw = localStorage.getItem('pf_cached_transactions');
        if (lsRaw) {
          var lsTs = localStorage.getItem('pf_transactions_cached_at');
          var parsed = JSON.parse(lsRaw);
          await window.txnDB.bulkWrite(parsed);
          if (lsTs) await window.txnDB.setMeta('cached_at', parseInt(lsTs));
          console.log('Migrated ' + parsed.length + ' transactions from localStorage to IndexedDB');
        }
      }
      // One-time: migrate ETag from localStorage → IndexedDB meta
      var lsEtag = localStorage.getItem('pf_transactions_etag');
      if (lsEtag) {
        await window.txnDB.setMeta('etag', lsEtag);
        localStorage.removeItem('pf_transactions_etag');
      }
      // Clean up any remaining localStorage transaction keys
      localStorage.removeItem('pf_cached_transactions');
      localStorage.removeItem('pf_transactions_cached_at');
    } catch (migrationErr) {
      console.warn('localStorage → IndexedDB migration failed (non-fatal):', migrationErr);
    }

    // Rebuild the cache once when its schema is older than this build.
    await ensureTransactionCacheSchema();

    // Load persisted ETag into the fetch function for 304 support
    try {
      var savedEtag = await window.txnDB.getMeta('etag');
      if (savedEtag) {
        _fetchTransactionsFromServer._cachedEtag = savedEtag;
      }
    } catch (e) { /* non-fatal */ }
  }

  // Load transactions on page load — no Plaid sync here.
  // Plaid webhooks keep the DB up to date automatically; the user can force
  // a sync by clicking the "Re-sync" button which calls syncTransactions().
  await fetchAllTransactions(false);

  // From here the open page keeps checking the server on its own: on return
  // to the tab and on a slow timer while it is in view.
  startTransactionRevalidation();

  // Sidebar badges depend on transaction data — rebuild now that txns are loaded
  renderAccountsSidebar();

  // Render dynamic period buttons after transactions are loaded
  renderDynamicPeriodButtons();
  initCustomDateListeners();
  refreshTrailingYearButtonLabel();

  // Load available categories for manual categorization dropdown
  await loadAvailableCategories();
  initCategoryFilterInput();
  applyCategoryDeepLink();
  initSearchBar();
  renderTransactionTable();

  // Initialize right-click context menu on transaction rows
  initContextMenu();

  // Initialize click-to-edit on date, description, and amount cells
  initInlineEditing();

  // Show the Resolution Center banner if there are orphaned manual rows
  await checkAndRenderReconciliationBanner();

  // A link to an orphaned transaction opens the Resolution Center, the only
  // place that lists one. The parameter is dropped so a reload does not
  // open it again.
  if (opensResolutionCenterLink(window.location.search)) {
    window.history.replaceState(null, '', 'transactions.html');
    openReconciliationCenter();
  }

  // If returning from categories.html after creating a category for a
  // pending manual transaction, auto-submit it now that the page is ready.
  await _submitPendingManualTransaction();

  // ── Delegated event handlers ──────────────────────────────

  // Track hidden-txn checkbox state for data-driven batch unhide
  // (virtual scroll means off-screen rows have no DOM checkboxes)
  $(document).on('change', '.hidden-txn-checkbox', function() {
    const txnId = this.dataset.txnId;
    if (this.checked) {
      _selectedHiddenTxnIds.add(txnId);
    } else {
      _selectedHiddenTxnIds.delete(txnId);
    }
  });

  // ── Bulk-edit selection handlers (TXN-018) ──
  // Per-row checkbox in the bulk-edit checkbox column.
  $(document).on('change', '.bulk-row-checkbox', function() {
    if (this.disabled) return;
    toggleBulkSelection(this.dataset.txnId, this.checked);
  });

  // Header "select all visible" checkbox.
  $(document).on('change', '.bulk-select-all-checkbox', function() {
    toggleSelectAllVisibleBulk(this.checked);
  });

  // Clear bulk selection if the user navigates away from /transactions.
  window.addEventListener('beforeunload', () => {
    bulkEditState.active = false;
    bulkEditState.selectedIds = new Set();
    bulkEditState.preflight = null;
  });

  // Re-render table when optional field checkboxes toggle
  $(document).on('change', '.field-checkbox', function() {
    renderTransactionTable();
  });

  // ── Inline memo editing (click-to-edit in the description column) ──
  // Clicking the memo text span opens an inline input; blur auto-saves.
  // Most memo-open clicks now route through inline-edit.js (any non-merchant
  // click in the description cell), but this handler catches direct clicks
  // on the memo span itself for rows without data-field="description".
  $(document).on('click', '.txn-memo-text', function(e) {
    if (!e.target.closest('td[data-field="description"]')) {
      _openInlineMemoEditor(this);
    }
  });

  // Tab handler for inline memo input — save memo and advance to same row's category
  $(document).on('keydown', '.inline-memo-input', function(e) {
    if (e.key === 'Tab') {
      e.preventDefault();
      const memoInputEl = $(this);
      // Find the row first: committing removes the input from the page, and
      // a detached input has no row to move focus within.
      const currentRow = memoInputEl.closest('tr');
      _commitInlineMemo(memoInputEl);

      if (e.shiftKey) {
        // Shift+Tab from memo → previous row's category
        const prevRow = currentRow.prev('tr');
        if (prevRow.length) {
          const prevCategoryInput = prevRow.find('.category-autocomplete');
          if (prevCategoryInput.length) {
            prevCategoryInput.focus();
          }
        }
      } else {
        // Tab from memo → same row's category input
        const categoryInput = currentRow.find('.category-autocomplete');
        if (categoryInput.length) {
          categoryInput.focus();
        }
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const enterMemoInput = $(this);
      _commitInlineMemo(enterMemoInput);
      enterMemoInput[0].blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      _closeInlineMemoEditor($(this), true);
    }
  });

  // Auto-save memo on blur
  $(document).on('blur', '.inline-memo-input', function() {
    const memoInputEl = $(this);
    // Small delay to allow Tab handler to fire first
    setTimeout(() => {
      if (document.activeElement !== memoInputEl[0]) {
        _commitInlineMemo(memoInputEl);
      }
    }, 80);
  });

  // Open inline bill modal when "Edit Bill" button is clicked on scheduled transactions
  $(document).on('click', '.bill-edit-btn', async function() {
    const billId = $(this).data('bill-id');
    if (billId) {
      try {
        showStatus('Loading bill schedule…', 'info');
        const bill = await fetchBill(billId);
        clearStatus();
        _openInlineBillModal(billId, { bill });
      } catch (fetchError) {
        showStatus(`Failed to load bill: ${fetchError.message}`, 'error');
      }
    } else {
      showStatus('Unable to edit bill: missing bill ID', 'error');
    }
  });

  // Date filtering is handled by toggle buttons — no text input listeners needed

  // Re-render on account selection change
  $(document).on('change', '.account-checkbox', function() {
    renderTransactionTable();
  });

  // Re-render when hide-transfers toggle changes
  $(document).on('change', '#hide-transfers', function() {
    renderTransactionTable();
  });

  // Re-render when show-unmatched toggle changes
  $(document).on('change', '#show-unmatched-toggle', function() {
    setShowUnmatchedOnlyEnabled(this.checked);
    renderTransactionTable();
  });

  $(document).on('change', '#unreviewed-only-toggle', function() {
    setUnreviewedOnlyView(this.checked);
  });

  // Choosing a date range means the user is done with the all-dates queue.
  // Capture phase, so the toggle is off before the date control re-renders.
  const dateFilterGroup = document.querySelector('.filter-group-dates');
  if (dateFilterGroup) {
    dateFilterGroup.addEventListener('click', function(event) {
      const unreviewedToggle = document.getElementById('unreviewed-only-toggle');
      const dateControl = event.target.closest('button, input');
      if (!unreviewedToggle || !unreviewedToggle.checked || !dateControl) return;
      unreviewedToggle.checked = false;
      dateFilterGroup.classList.remove('filter-group-overridden');
      // Buttons re-render on their own; the custom-range inputs wait for a change.
      if (dateControl.tagName === 'INPUT') renderTransactionTable();
    }, true);
  }

  // Re-render when show-pending toggle changes
  $(document).on('change', '#show-pending-toggle', function() {
    renderTransactionTable();
  });

  // Re-render when show-hidden toggle changes and manage batch toolbar visibility
  $(document).on('change', '#show-hidden-toggle', function() {
    syncBatchUnhideToolbar();
    renderTransactionTable();
  });

  // Manual categorize handler
  $(document).on('click', '.manual-category-save', function() {
    const txnId = $(this).data('txn-id');
    const select = $(`.manual-category-select[data-txn-id="${txnId}"]`);
    const selectedCategory = select.val();
    const accountId = select.data('account-id');
    const txn = transactions.find(t => t.transaction_id === txnId);
    if (!txnId || !accountId) {
      showStatus('Unable to categorize: missing transaction or account id', 'error');
      return;
    }
    openCategorizeModal(txn, selectedCategory, accountId, txnId);
  });

  // Global hotkey for creating manual transactions: Ctrl+M on every platform,
  // Control+M on a Mac. Cmd+M is the macOS minimize shortcut and never reaches
  // the page, so it is not bound.
  $(document).on('keydown', function(event) {
    // Only trigger if Ctrl is pressed with M key (and not inside a focused input)
    const isModifierKey = event.ctrlKey && !event.metaKey;
    const isMKey = event.key === 'm' || event.key === 'M';
    const activeElement = document.activeElement;
    
    // Don't trigger if user is typing in an input or textarea (unless it's a modal form field)
    const isInModalInput = activeElement && (
      activeElement.id === 'manual-txn-amount' ||
      activeElement.id === 'manual-txn-date' ||
      activeElement.id === 'manual-txn-merchant' ||
      activeElement.id === 'manual-txn-category' ||
      activeElement.id === 'manual-txn-memo'
    );
    const isInNormalInput = activeElement && (
      activeElement.tagName === 'INPUT' || 
      activeElement.tagName === 'TEXTAREA' || 
      activeElement.tagName === 'SELECT'
    ) && !isInModalInput;
    
    if (isModifierKey && isMKey && !isInNormalInput) {
      event.preventDefault();
      openAddManualTransactionModal();
    }
  });

});
