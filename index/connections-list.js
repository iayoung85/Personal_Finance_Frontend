/**
 * Render the connected banks list on the dashboard.
 * Shows institution name, account count, sync status badges, quick actions,
 * and, under the user's own banks, an Archived group of connected archived
 * banks: one quiet line each, so a paid connection stays visible and can be
 * repaired or disconnected.
 * Handles the two disconnect flows: convert (keep the data) and hard-delete.
 */

const IndexConnectionsList = (() => {
  // Polling state for pending banks (auto-refresh while waiting for Plaid)
  let _pendingPollId = null;
  const PENDING_POLL_INTERVAL = 30 * 1000; // 30s

  // Every account the last banks response named, archived ones included.
  // Only the matching modal reads it, to show each candidate as it is now.
  let _accountStatesById = {};

  // Banks whose Finish matching found no question in this browser; their
  // line offers Skip matching until the match is no longer pending.
  const _lostQuestionBankIds = new Set();

  let _listActionsBound = false;

  /**
   * Fetch banks from backend and render the list.
   * @param {{requestedBankId?: string, canceledRefresh?: {bankId: string, wasPendingBefore: boolean}}} [options]
   *   requestedBankId: Finish matching was pressed for this bank; its
   *   question is opened from this load's fresh state. canceledRefresh: the
   *   user closed Plaid Link during a Refresh of this bank.
   */
  async function loadBanks({ requestedBankId = null, canceledRefresh = null } = {}) {
    const listElement = document.getElementById('connections-list');
    if (!listElement) return;

    _bindListActions(listElement);
    listElement.innerHTML = 'Loading connected banks...';

    try {
      const responseBanks = await IndexApi.fetchDashboardBanks();
      const { ownBanks, archivedConnections } = dashboardBankGroups(responseBanks);
      _accountStatesById = bankAccountStates(responseBanks);
      IndexState.setBanksCache(ownBanks);
      IndexState.setArchivedConnections(archivedConnections);

      const listedBanks = ownBanks.concat(archivedConnections);
      IndexState.setDeferredMatchingBanks(
        pruneDeferredMatching(IndexState.getDeferredMatchingBanks(), listedBanks),
      );
      IndexState.setMatchingDrafts(pruneMatchingDrafts(IndexState.getMatchingDrafts(), listedBanks));
      Array.from(_lostQuestionBankIds).forEach(bankId => {
        const stillPending = listedBanks.some(bank => bank.bank_id === bankId && bank.matching_pending);
        if (!stillPending) _lostQuestionBankIds.delete(bankId);
      });

      _renderConnectionAlerts(listedBanks);

      // Clear timestamps for banks that are no longer pending, and
      // decide whether to start/stop the pending poll based on current state.
      try {
        let hasPending = false;
        listedBanks.forEach(bank => {
          const itemId = bank.plaid_item_id || bank.item_id || null;
          if (!itemId) return;
          if (bank.connection_status === 'pending_initial_sync') {
            hasPending = true;
          } else {
            IndexState.clearActionTimestamp(itemId, 'initial_sync');
          }
          if (bank.connection_status === 'relink_pending') {
            hasPending = true;
          } else {
            IndexState.clearActionTimestamp(itemId, 'relink');
          }
        });
        if (hasPending) _startPendingPoll(); else _stopPendingPoll();
      } catch (err) {
        console.warn('Error clearing pending timestamps', err);
      }

      _renderBanksFromState();
      _checkForPendingAccountMatching(listedBanks, requestedBankId, canceledRefresh);
    } catch (loadError) {
      listElement.innerHTML = `<p class="banks-error">Error loading connected banks: ${escapeHtmlText(loadError.message)}</p>`;
    }
  }

  /** Draw the list from the banks the last load stored, without a request. */
  function _renderBanksFromState() {
    const listElement = document.getElementById('connections-list');
    if (!listElement) return;

    const ownBanks = IndexState.getBanksCache() || [];
    const archivedConnections = IndexState.getArchivedConnections() || [];
    const archivedGroupHtml = archivedConnectionsHtml(archivedConnections.map(bank => ({
      bank,
      statusHtml: _renderConnectionStatusIndicator(bank.connection_status),
      buttonsHtml: _bankButtonsHtml(bank, { archived: true }),
      questionLost: _lostQuestionBankIds.has(bank.bank_id),
    })));

    if (!ownBanks.length) {
      const emptyText = archivedConnections.length
        ? 'No banks of your own yet. Click "Connect New Bank" to get started.'
        : 'No connected banks yet. Click "Connect New Bank" to get started.';
      listElement.innerHTML = `<p class="banks-empty-state">${emptyText}</p>${archivedGroupHtml}`;
      return;
    }

    const visibleBanks = ownBanks.filter(bank => !_isEmptyManualBank(bank));

    if (!visibleBanks.length) {
      listElement.innerHTML = '<p class="banks-empty-state">No visible banks. All banks have only hidden, closed or archived accounts.</p>'
        + archivedGroupHtml;
      return;
    }

    listElement.innerHTML = _renderBankList(visibleBanks) + archivedGroupHtml;
  }

  /** Show a manual load button in place of the bank list, without calling the API. */
  function showLoadPaused() {
    const listElement = document.getElementById('connections-list');
    if (!listElement) return;

    listElement.innerHTML =
      '<p class="banks-empty-state">This page reopened too many times in a few seconds, so loading is paused.</p>' +
      '<button type="button" class="btn btn-secondary" id="banks-resume-load">Load banks</button>';
    document.getElementById('banks-resume-load').addEventListener('click', () => loadBanks());
  }

  // Start polling the backend while any bank is in a pending state.
  function _startPendingPoll() {
    if (_pendingPollId) return; // already running
    _pendingPollId = setInterval(() => {
      loadBanks().catch(err => console.warn('Pending poll loadBanks failed', err));
    }, PENDING_POLL_INTERVAL);
  }

  function _stopPendingPoll() {
    if (!_pendingPollId) return;
    clearInterval(_pendingPollId);
    _pendingPollId = null;
  }

  /** A dashboard message. Bank names are user text, so it is escaped. */
  function _say(message, type) {
    IndexUtils.showMessage('dashboard-message', escapeHtmlText(message), type);
  }

  // ── Line actions ───────────────────────────────────────

  /**
   * One click listener runs every button on every line. A button carries
   * only its action and its bank's id; the bank's name and connection come
   * from the banks the page loaded.
   */
  function _bindListActions(listElement) {
    if (_listActionsBound) return;
    _listActionsBound = true;
    listElement.addEventListener('click', event => {
      const button = event.target.closest('[data-bank-action]');
      if (!button || !listElement.contains(button)) return;
      _runBankAction(button.dataset.bankAction, button.dataset.bankId);
    });
  }

  function _runBankAction(action, bankId) {
    const bank = IndexState.findListedBank(bankId);
    if (!bank) return;
    const bankName = bankDisplayName(bank);
    const itemId = bank.plaid_item_id || '';

    switch (action) {
      case 'finish-matching':
        finishMatching(bank.bank_id);
        break;
      case 'skip-lost-matching':
        _skipLostMatching(bank.bank_id, bankName);
        break;
      case 'retry-relink':
        handleRetryRelink(bank.bank_id, bankName);
        break;
      case 'retry-initial-sync':
        handleRetryInitialSync(bank.bank_id, bankName);
        break;
      case 'refresh':
        handleRefresh(itemId, bankName, bank.plaid_item_status || '');
        break;
      case 'activate-transactions':
        handleActivateTransactions(bank.bank_id, bankName);
        break;
      case 'activate-investments':
        handleActivateInvestments(bank.bank_id, bankName, itemId);
        break;
      case 'relink':
        // Banks without an institution_id go through the institution picker first.
        if (bank.institution_id) {
          startRelink(bank.bank_id, bankName);
        } else {
          showInstitutionPicker(bank.bank_id, bankName);
        }
        break;
      case 'disconnect':
        handleDisconnect(bank.bank_id, bankName, bank.connection_status, itemId);
        break;
      default:
        break;
    }
  }

  // ── Rendering helpers ──────────────────────────────────

  /**
   * Manual or converted banks where every account is hidden, closed or
   * archived are not useful on the dashboard — manage them from
   * accounts.html. Those are the accounts no picker offers, so the one
   * definition of "offered" is asked.
   */
  function _isEmptyManualBank(bank) {
    const isManualOrConverted = bank.connection_status === 'manual' || bank.connection_status === 'converted';
    if (!isManualOrConverted) return false;

    const accounts = bank.accounts || [];
    if (accounts.length === 0) return true;

    return accounts.every(acc => !isAccountOffered(acc));
  }

  function _renderBankList(banks) {
    const bankCards = banks.map(bank => _renderBankCard(bank)).join('');
    return `<ul class="bank-list">${bankCards}</ul>`;
  }

  function _renderBankCard(bank) {
    const isLinked = bank.connection_status === 'linked';
    return ownBankCardHtml(bank, {
      statusHtml: _renderConnectionStatusIndicator(bank.connection_status),
      syncBadgesHtml: isLinked ? _renderSyncBadges(bank.billed_products || []) : '',
      countBreakdownHtml: _renderAccountCountBreakdown(bank),
      buttonsHtml: _bankButtonsHtml(bank, { archived: false }),
      questionLost: _lostQuestionBankIds.has(bank.bank_id),
    });
  }

  /**
   * A line's buttons. Retry Sync waits until a relink or initial sync has
   * been pending for 5 minutes, to avoid confusion while Plaid works; with
   * no stored start time it is offered, and the backend enforces its own
   * timing.
   */
  function _bankButtonsHtml(bank, { archived }) {
    const FIVE_MIN = 5 * 60 * 1000;
    const pendingItemId = bank.plaid_item_id || bank.item_id || null;
    const timestampAction = bank.connection_status === 'relink_pending' ? 'relink' : 'initial_sync';
    const pendingSince = pendingItemId ? IndexState.getActionTimestamp(pendingItemId, timestampAction) : null;
    const canRetry = pendingSince ? (Date.now() - pendingSince >= FIVE_MIN) : true;
    return bankButtonsHtml(bank, bankLineButtons(bank, { archived, canRetry }));
  }

  /**
   * Render hidden/closed/archived account counts alongside the active count so the
   * user can tell at a glance whether a bank row is hiding accounts behind
   * the default filter.
   */
  function _renderAccountCountBreakdown(bank) {
    const hiddenCount = bank.hidden_account_count || 0;
    const closedCount = bank.closed_account_count || 0;
    const archivedCount = bank.archived_account_count || 0;
    if (hiddenCount === 0 && closedCount === 0 && archivedCount === 0) return '';

    const parts = [];
    if (hiddenCount > 0) {
      parts.push(`<span class="bank-account-count bank-account-count-hidden" title="Accounts hidden from the default view">${hiddenCount} hidden</span>`);
    }
    if (closedCount > 0) {
      parts.push(`<span class="bank-account-count bank-account-count-hidden" title="Accounts of yours that are finished">${closedCount} closed</span>`);
    }
    if (archivedCount > 0) {
      parts.push(`<span class="bank-account-count bank-account-count-archived" title="Archived accounts">${archivedCount} archived</span>`);
    }
    return `<div class="bank-account-counts">${parts.join(' ')}</div>`;
  }

  function _renderConnectionStatusIndicator(connectionStatus) {
    switch (connectionStatus) {
      case 'linked':
        return '<span class="conn-status conn-status-linked" title="Actively connected via Plaid">● Linked</span>';
      case 'pending_initial_sync':
        return '<span class="conn-status conn-status-pending-sync" title="Initial sync in progress, bank will be linked once complete">⏳ Syncing...</span>';
      case 'relink_pending':
        return '<span class="conn-status conn-status-relink-pending" title="Waiting for complete transaction history from Plaid">⏳ Relink in progress</span>';
      case 'converted':
        return '<span class="conn-status conn-status-converted" title="Disconnected from Plaid, operates manually">● Manual (converted)</span>';
      case 'manual':
        return '<span class="conn-status conn-status-manual" title="Manual bank">● Manual</span>';
      default:
        return '';
    }
  }

  /**
   * Sync status badges — only shown for linked banks.
   * Displays which Plaid products are actively billed.
   */
  function _renderSyncBadges(billedProducts) {
    if (!billedProducts || !billedProducts.length) return '';

    const hasTransactions = billedProducts.includes('transactions');
    const hasInvestments = billedProducts.includes('investments');

    const badges = [];
    if (hasTransactions) {
      badges.push('<span class="sync-badge sync-badge-transactions" title="Transaction sync active">📊 Transactions</span>');
    }
    if (hasInvestments) {
      badges.push('<span class="sync-badge sync-badge-investments" title="Investment sync active">📈 Investments</span>');
    }

    if (!badges.length) return '';
    return `<div class="sync-badges">${badges.join(' ')}</div>`;
  }

  // ── Action handlers (run by the list's click listener) ─

  /**
   * Refresh a linked bank:
   *  - Broken item (error/needs_update/permission_revoked): open Plaid Link in update mode
   *  - Healthy item: open Plaid Link in update mode (lets user update sharing permissions)
   *
   * After Plaid Link completes, refreshes accounts and checks if any newly
   * added accounts match existing manual accounts for the same institution.
   * If matches are found, shows the account matching modal so the user can
   * merge them instead of having duplicates.
   */
  async function handleRefresh(itemId, bankName, itemStatus) {
    if (!IndexState.getAuthToken()) {
      _say('Please login first', 'error');
      return;
    }

    const bankBefore = IndexState.getBanksCache().concat(IndexState.getArchivedConnections())
      .find(bank => bank.plaid_item_id === itemId) || null;
    const wasPendingBefore = Boolean(bankBefore && bankBefore.matching_pending);

    try {
      // Update mode: pass itemId so backend generates an update-mode link token
      const linkToken = await IndexApi.fetchLinkToken({ itemId });
      const handler = Plaid.create({
        token: linkToken,
        onSuccess: async () => {
          try {
            const refreshResult = await IndexApi.refreshItemAccounts(itemId);
            if (refreshResult.ok) {
              invalidateItemInfoCache(itemId);

              // Check if the refresh detected manual accounts that might match
              // newly added Plaid accounts (cross-bank matching for update mode)
              const pendingMatching = refreshResult.data?.pending_account_matching;
              const targetBankId = refreshResult.data?.bank_id;

              if (pendingMatching && pendingMatching.needed && targetBankId) {
                _say(`✓ ${bankName} refreshed! We found existing accounts that may match — please review.`,
                  'success',
                );
                // Shown by the load below, once every account's archive flag is fresh.
                _queueFreshMatching(targetBankId, bankName, pendingMatching);
              } else {
                const newCount = refreshResult.data?.new_accounts_count || 0;
                const countMsg = newCount > 0 ? ` (${newCount} new account${newCount > 1 ? 's' : ''} added)` : '';
                _say(`✓ ${bankName} refreshed successfully!${countMsg}`, 'success');
              }
            } else {
              _say(`✓ ${bankName} refreshed, but failed to sync accounts`, 'success');
            }
            loadBanks();
          } catch (refreshError) {
            _say('Error: ' + refreshError.message, 'error');
          }
        },
        onExit: (exitError) => {
          if (exitError != null) {
            _say('Refresh canceled or failed', 'error');
          }
          // Why: asking for the link token may have flagged the bank as
          // matching, and with Link closed no refresh will clear it.
          if (bankBefore) {
            loadBanks({ canceledRefresh: { bankId: bankBefore.bank_id, wasPendingBefore } });
          }
        },
      });
      handler.open();
    } catch (linkError) {
      _say('Error: ' + linkError.message, 'error');
    }
  }

  // ── Smart Link Mode Detection ──────────────────────────

  /**
   * Determine the Plaid link mode based on the bank's account categories.
   * Returns 'investments_only', null (transactions default), or 'ask' if ambiguous.
   */
  function _resolveRelinkMode(bankId) {
    const bank = IndexState.findListedBank(bankId);
    const accounts = bank?.accounts || [];

    if (accounts.length === 0) return 'ask';

    const hasTransactionEligible = accounts.some(
      a => a.account_category === 'depository' || a.account_category === 'credit'
    );
    const hasInvestment = accounts.some(
      a => (a.account_category || '').toLowerCase() === 'investment'
    );

    if (hasInvestment && !hasTransactionEligible) return 'investments_only';
    if (hasTransactionEligible && !hasInvestment) return null; // transactions default
    return 'ask'; // mixed — need user input
  }

  /**
   * Entry point for (re-)linking a bank to Plaid. Auto-detects the best link
   * mode from the bank's account categories, or shows a modal if ambiguous.
   * @param {string} bankId
   * @param {string} bankName
   * @param {string|null} institutionId - Pre-selected institution (from picker).
   */
  function startRelink(bankId, bankName, institutionId = null) {
    if (institutionId) {
      // Coming from the institution picker — the user just chose which real
      // bank this custom bank maps to.  Always ask what Plaid product they
      // want because the existing manual accounts don't necessarily reflect
      // the intended connection type.
      _showLinkModeModal(bankId, bankName, institutionId);
      return;
    }
    const resolvedMode = _resolveRelinkMode(bankId);
    if (resolvedMode === 'ask') {
      _showLinkModeModal(bankId, bankName, institutionId);
    } else {
      handleRelink(bankId, bankName, institutionId, resolvedMode);
    }
  }

  /**
   * Show the link mode selection modal for banks with mixed or no accounts.
   */
  function _showLinkModeModal(bankId, bankName, institutionId) {
    const overlay = document.getElementById('link-mode-overlay');
    const bankNameEl = document.getElementById('link-mode-bank-name');
    const txnBtn = document.getElementById('link-mode-transactions');
    const invBtn = document.getElementById('link-mode-investments');
    const cancelBtn = document.getElementById('link-mode-cancel');

    bankNameEl.textContent = bankName;
    overlay.style.display = 'flex';

    txnBtn.onclick = () => {
      closeLinkModeModal();
      handleRelink(bankId, bankName, institutionId, null);
    };
    invBtn.onclick = () => {
      closeLinkModeModal();
      handleRelink(bankId, bankName, institutionId, 'investments_only');
    };
    cancelBtn.onclick = () => closeLinkModeModal();
  }

  function closeLinkModeModal() {
    const overlay = document.getElementById('link-mode-overlay');
    if (overlay) overlay.style.display = 'none';
  }

  /**
   * Relink a converted bank by starting a new Plaid Link session.
   * This connects a new Plaid item to the existing bank record.
   * @param {string} bankId
   * @param {string} bankName
   * @param {string|null} institutionId - Pre-selected institution for made-up banks.
   * @param {string|null} mode - 'investments_only' or null (transactions default).
   */
  async function handleRelink(bankId, bankName, institutionId = null, mode = null) {
    if (!IndexState.getAuthToken()) {
      _say('Please login first', 'error');
      return;
    }

    try {
      // Relink mode: pass bankId so backend scopes the link token to this bank's
      // institution and products, and set_access_token reattaches the new Plaid
      // item to the existing bank record (works for converted AND manual banks
      // that have a valid institution_id). institutionId is passed when the user
      // selected a real bank via the institution picker for made-up banks.
      // mode drives product selection on the backend (null = transactions,
      // 'investments_only' = investments).
      const linkToken = await IndexApi.fetchLinkToken({ bankId, institutionId, mode });
      const handler = Plaid.create({
        token: linkToken,
        onSuccess: async (publicToken) => {
          try {
            const exchangeResult = await IndexApi.exchangePublicToken(publicToken, bankId);
            // Record relink timestamp under the Plaid item id only.
            try {
              const itemId = exchangeResult.item_id || exchangeResult.plaid_item_id || null;
              if (itemId) IndexState.setActionTimestamp(itemId, 'relink');
            } catch (tsErr) {
              console.warn('Could not persist relink timestamp', tsErr);
            }
            invalidateItemInfoCache();

            // Check for pending account matching FIRST — this takes priority
            // regardless of whether the bank is relink_pending or already linked.
            // Pass 4 data is included in the response whenever auto-matching
            // couldn't resolve all accounts.
            const relinkDetails = exchangeResult.relink_details || {};
            const pendingMatching = relinkDetails.pending_account_matching;

            if (pendingMatching && pendingMatching.needed) {
              const statusMsg = exchangeResult.connection_status === 'relink_pending'
                ? ' Waiting for Plaid to deliver transaction history.'
                : '';
              _say(`✓ ${bankName} linked! We found accounts that need your input.${statusMsg}`,
                'success',
              );
              // Shown by the load below, once every account's archive flag is fresh.
              _queueFreshMatching(bankId, bankName, pendingMatching);
            } else if (exchangeResult.connection_status === 'relink_pending') {
              _say(`⏳ ${bankName} relink initiated — waiting for Plaid to deliver complete history. This may take a up to 5 minutes. if not successfull by then, you will be able to attempt a manual retry.`,
                'success',
              );
            } else {
              _say(`✓ ${bankName} relinked successfully!`, 'success');
            }

            loadBanks();
          } catch (exchangeError) {
            _say('Error: ' + exchangeError.message, 'error');
          }
        },
        onExit: (exitError) => {
          if (exitError != null) {
            _say('Relink canceled or failed', 'error');
          }
        },
      });
      handler.open();
    } catch (linkError) {
      _say('Error: ' + linkError.message, 'error');
    }
  }
  /** Retry initial sync for a bank that is stuck in pending_initial_sync state 
   * only show this button if it has been 5 minutes since the initial sync started, 
   * otherwise it may cause confusion if users click it while the initial sync is still in progress.
  */
  async function handleRetryInitialSync(bankId, bankName) {
    if (!IndexState.getAuthToken()) {
      _say('Please login first', 'error');
      return;
    }

    _say(`🔄 Retrying initial sync for ${bankName}... this may take a moment.`,
      'info',
    );

    try {
      const result = await IndexApi.retryInitialSync(bankId);
      // Clear stored initial_sync timestamp — resolve by finding the bank's item id
      try {
        const bank = IndexState.findListedBank(bankId);
        const itemId = bank?.plaid_item_id || bank?.item_id || null;
        if (itemId) IndexState.clearActionTimestamp(itemId, 'initial_sync');
      } catch (e) { /* noop */ }
      _say(`✅ ${bankName}: ${result.message}`,
        'success',
      );
      await loadBanks();
    } catch (retryError) {
      _say(`❌ Retry failed for ${bankName}: ${retryError.message}`,
        'error',
      );
    }
  }


  /**
   * Retry Phase 2 of a stuck relink — calls backend retry-relink endpoint
   * and reloads the bank list on success.
   */
  async function handleRetryRelink(bankId, bankName) {
    if (!IndexState.getAuthToken()) {
      _say('Please login first', 'error');
      return;
    }

    _say(`🔄 Retrying sync for ${bankName}... this may take a moment.`,
      'info',
    );

    try {
      const result = await IndexApi.retryRelink(bankId);
      // Clear stored relink timestamp — resolve by finding the bank's item id
      try {
        const bank = IndexState.findListedBank(bankId);
        const itemId = bank?.plaid_item_id || bank?.item_id || null;
        if (itemId) IndexState.clearActionTimestamp(itemId, 'relink');
      } catch (e) { /* noop */ }
      _say(`✅ ${bankName}: ${result.message}`,
        'success',
      );
      await loadBanks();
    } catch (retryError) {
      _say(`❌ Retry failed for ${bankName}: ${retryError.message}`,
        'error',
      );
    }
  }

  /**
   * Disconnect flow — a numbered choice (see disconnectChoices):
   * - Disconnect and keep the data (linked banks only). An archived bank
   *   stays archived and leaves the dashboard.
   * - Disconnect and close (linked banks of the user's own): leads to Close
   *   Bank on the Accounts page.
   * - Hard delete (irreversible)
   */
  async function handleDisconnect(bankId, bankName, connectionStatus, itemId) {
    if (!IndexState.getAuthToken()) {
      _say('Please login first', 'error');
      return;
    }

    const listedBank = IndexState.findListedBank(bankId);
    const isArchived = Boolean(listedBank && listedBank.is_archived);
    const choices = disconnectChoices({
      bankName,
      connectionStatus,
      isArchived,
      hasPlaidItem: Boolean(itemId),
      closedAccountNames: closedAccountNamesOfBank(listedBank),
    });

    const choice = prompt(choices.promptText);
    if (!choice) return; // User canceled

    const mode = disconnectModeForChoice(choices, choice);
    if (!mode) {
      _say('Invalid choice. Please try again.', 'error');
      return;
    }

    // Disconnect and close is confirmed on the Accounts page, in the dialog
    // that lists what blocks a close before the bank is disconnected.
    if (mode === DISCONNECT_MODE_CLOSE) {
      window.location.href = closeDialogHref(CLOSE_DIALOG_LINK_BANK, bankId);
      return;
    }

    // Extra confirmation for hard delete
    if (mode === 'delete') {
      const deleteConfirmed = confirm(
        `⚠️ PERMANENT DELETION WARNING\n\n` +
        `This will permanently destroy ${bankName} and ALL associated:\n` +
        `• Bank record\n` +
        `• Accounts\n` +
        `• Transactions\n` +
        `• Investment data\n\n` +
        `This action CANNOT be undone. Are you absolutely sure?`
      );
      if (!deleteConfirmed) return;
    }

    try {
      const { ok, data } = await IndexApi.removeBank(bankId, mode, itemId || null);

      if (ok) {
        if (itemId) invalidateItemInfoCache(itemId);
        markTransactionCacheStale();
        _say(disconnectSuccessMessage(bankName, mode, isArchived), 'success');
        loadBanks();
      } else {
        _say('Error: ' + (data.error || 'Failed to disconnect bank'), 'error');
      }
    } catch (disconnectError) {
      _say('Error: ' + disconnectError.message, 'error');
    }
  }

  // ── Account Matching Modal (pass 4 UI) ────────────────

  // bank_id → a relink question the server just returned, held in memory
  // until the next load shows it. The server can ask a relink question
  // again, so losing this copy loses nothing.
  const _freshMatchingPayloads = {};

  function _isMatchingModalOpen() {
    const overlay = document.getElementById('account-matching-overlay');
    return Boolean(overlay && overlay.style.display === 'flex');
  }

  /**
   * Keep a question the server just returned, for the next load to show
   * once every account's archive flag is fresh. An update-mode question
   * goes into the draft at once: the server cannot ask it again, so a
   * failed load, or a modal already open for another bank, must not lose
   * it. A new question on a bank the user had set aside comes up again.
   */
  function _queueFreshMatching(bankId, bankName, pendingMatching) {
    if (!bankId || !pendingMatching) return;
    IndexState.resumeMatchingForBank(bankId);
    _lostQuestionBankIds.delete(bankId);
    const payload = normalizeMatchingPayload(pendingMatching, _accountStatesById);
    if (payload.shape === MATCHING_SHAPE_UPDATE) {
      delete _freshMatchingPayloads[bankId];
      _saveMatchingDraft(bankId, matchingDraftForSave({ bankName, payload, picks: {} }));
      return;
    }
    _clearMatchingDraft(bankId);
    _freshMatchingPayloads[bankId] = pendingMatching;
  }

  /**
   * Show the account matching modal after a refresh or relink where the
   * account set changed (new accounts, orphaned accounts, or ID rotations).
   *
   * Layout:
   *   Left column: Plaid accounts detected during refresh
   *   Right column: dropdown of existing app accounts + "Create new account"
   *   Bottom: summary report of final account state after submission
   *
   * Direct matches (plaid_account_id unchanged) are locked — no override.
   * Auto-matched accounts are pre-selected but editable.
   * Genuinely new accounts default to "+ Create new account".
   * An archived account is marked Archived. For an archived Plaid account,
   * a candidate that is not archived is listed disabled: the server would
   * refuse that merge.
   *
   * @param {string} bankId - The bank being refreshed/relinked.
   * @param {string} bankName - Display name for messages.
   * @param {Object} payload - From normalizeMatchingPayload or refreshSavedUpdatePayload.
   * @param {{savedPicks?: Object<string, string>}} [options] Picks to put back.
   */
  function _showAccountMatchingModal(bankId, bankName, payload, { savedPicks = {} } = {}) {
    const overlay = document.getElementById('account-matching-overlay');
    const body = document.getElementById('matching-modal-body');
    const confirmBtn = document.getElementById('matching-confirm-btn');
    const skipBtn = document.getElementById('matching-skip-btn');
    const laterBtn = document.getElementById('matching-later-btn');
    const title = document.getElementById('matching-modal-title');

    if (!overlay || !body) return;

    _hideMatchingRefusal();
    title.textContent = `Match Accounts — ${bankName}`;

    const plaidRows = payload.plaid_rows || [];
    const existingAccounts = payload.existing_accounts || [];
    const orphanedAccountIds = new Set(payload.orphaned_account_ids || []);
    const suggestedMatches = payload.suggested_matches || {};
    const transactionsBilled = payload.transactions_billed || false;
    const optionsByRow = plaidRows.map(plaidRow => matchingCandidateOptions(plaidRow, existingAccounts, orphanedAccountIds));

    // Build rows — one per Plaid account
    const rowsHtml = plaidRows.map((plaidRow, rowIndex) => {
      const isDirect = plaidRow.match_status === 'direct';
      const isAutoMatched = plaidRow.match_status === 'auto_matched';
      const displayName = _escapeHtml(plaidRow.plaid_name || 'Unknown');
      const maskLabel = plaidRow.plaid_mask ? ` (••${_escapeHtml(plaidRow.plaid_mask)})` : '';
      const typeLabel = [plaidRow.plaid_type, plaidRow.plaid_subtype].filter(Boolean).join('/');
      const balanceFormatted = _formatCurrency(plaidRow.current_balance);
      const archivedBadge = plaidRow.is_archived
        ? ' <span class="status-badge status-archived" title="This account is archived: it is not part of your books">Archived</span>'
        : '';

      // Status badge
      let statusBadge = '';
      if (isDirect) {
        statusBadge = '<span class="status-badge status-linked">✓ linked</span>';
      } else if (isAutoMatched) {
        statusBadge = `<span class="status-badge status-converted">auto-matched (${plaidRow.match_method || 'mask'})</span>`;
      } else {
        statusBadge = '<span class="status-badge status-manual">new</span>';
      }

      // For direct matches: locked display, no dropdown
      if (isDirect) {
        return `
          <div class="matching-pair-row matching-row-locked" data-row-index="${rowIndex}">
            <div class="matching-plaid-card">
              <div class="card-name">${displayName}${maskLabel}</div>
              <div class="card-meta">${typeLabel} · ${statusBadge}${archivedBadge}</div>
              <div class="card-balance">Balance: ${balanceFormatted}</div>
            </div>
            <div class="matching-arrow">→</div>
            <div class="matching-existing-display">
              <span class="locked-match-label">✓ Remains linked (no change)</span>
              <input type="hidden" data-row="${rowIndex}" data-direct="true" value="__direct__" />
            </div>
          </div>`;
      }

      // Dropdown options — split into same-bank and cross-bank groups
      const rowOptions = optionsByRow[rowIndex];
      const optionHtml = option => {
        const attributes = [`value="${_escapeHtml(option.accountId)}"`];
        if (option.isCrossBank) attributes.push('data-cross-bank="true"');
        if (option.blocked) attributes.push('data-blocked="true"', 'disabled');
        return `<option ${attributes.join(' ')}>${_escapeHtml(option.text)}</option>`;
      };
      let existingOptionsHtml = rowOptions.filter(option => !option.isCrossBank).map(optionHtml).join('');
      const crossBankOptions = rowOptions.filter(option => option.isCrossBank);
      if (crossBankOptions.length) {
        existingOptionsHtml += `<optgroup label="⚠️ Cross-bank matches (different connection)">${crossBankOptions.map(optionHtml).join('')}</optgroup>`;
      }
      const blockedNote = rowOptions.some(option => option.blocked)
        ? '<div class="match-option-detail match-option-blocked">This account is archived, so an account that is not archived '
          + 'cannot be merged into it. To merge one, archive it first on the Accounts page; Decide later keeps this '
          + 'question waiting meanwhile.</div>'
        : '';

      return `
        <div class="matching-pair-row" data-row-index="${rowIndex}">
          <div class="matching-plaid-card">
            <div class="card-name">${displayName}${maskLabel}</div>
            <div class="card-meta">${typeLabel} · ${statusBadge}${archivedBadge}</div>
            <div class="card-balance">Balance: ${balanceFormatted}</div>
          </div>
          <div class="matching-arrow">→</div>
          <div class="matching-existing-select">
            <select data-row="${rowIndex}">
              <option value="${MATCHING_CREATE_NEW}">+ Create new account</option>
              ${existingOptionsHtml}
            </select>
            <div class="match-option-detail">Choose an existing account or create new</div>
            ${blockedNote}
            <div class="cross-bank-warning" style="display:none;">
              ⚠️ This account belongs to a different bank connection. Merging cross-bank is rarely correct — only proceed if you are sure these represent the same account.
            </div>
          </div>
        </div>`;
    }).join('');

    // Summary section — updated dynamically as the user changes selections
    body.innerHTML = rowsHtml + `
      <div class="matching-summary-section">
        <h3 class="matching-summary-title">Account Summary — Final State After Submission</h3>
        <div id="matching-summary-body"></div>
      </div>`;

    // Put back the picks already made, else pre-select the suggestion
    const selects = body.querySelectorAll('select[data-row]');
    selects.forEach(selectElement => {
      const rowIndex = parseInt(selectElement.dataset.row, 10);
      const plaidRow = plaidRows[rowIndex];
      if (!plaidRow) return;

      const rowOptions = optionsByRow[rowIndex];
      const pick = pickToRestore(savedPicks[plaidRow.plaid_account_id], rowOptions)
        || suggestedPickFor(plaidRow, suggestedMatches, rowOptions);
      if (pick) {
        const optionExists = Array.from(selectElement.options).some(opt => opt.value === pick);
        if (optionExists) selectElement.value = pick;
      }
    });

    const _currentPicks = () => {
      const picks = {};
      selects.forEach(selectElement => {
        const plaidRow = plaidRows[parseInt(selectElement.dataset.row, 10)];
        if (plaidRow) picks[plaidRow.plaid_account_id] = selectElement.value;
      });
      return picks;
    };

    const _saveDraft = () => {
      _saveMatchingDraft(bankId, matchingDraftForSave({ bankName, payload, picks: _currentPicks() }));
    };

    // ── Sync dropdowns + summary ────────────────────────────────────
    const _syncDropdowns = () => {
      const selectedValues = new Set(
        Array.from(selects).map(selectElement => selectElement.value)
          .filter(val => val !== '' && val !== MATCHING_CREATE_NEW),
      );

      selects.forEach(selectElement => {
        const ownValue = selectElement.value;
        Array.from(selectElement.options).forEach(opt => {
          if (opt.value === '' || opt.value === MATCHING_CREATE_NEW) return;
          const takenElsewhere = selectedValues.has(opt.value) && opt.value !== ownValue;
          opt.disabled = opt.dataset.blocked === 'true' || takenElsewhere;
        });

        // Show/hide cross-bank warning based on selected option
        const selectedOption = selectElement.options[selectElement.selectedIndex];
        const isCrossBank = selectedOption && selectedOption.dataset.crossBank === 'true';
        const warningDiv = selectElement.parentElement.querySelector('.cross-bank-warning');
        if (warningDiv) {
          warningDiv.style.display = isCrossBank ? 'block' : 'none';
        }
      });

      _updateSummary();
      _syncConfirmButton();
    };

    const _updateSummary = () => {
      const summaryBody = document.getElementById('matching-summary-body');
      if (!summaryBody) return;

      const summaryRows = [];
      const matchedExistingIds = new Set();

      // Rows from Plaid
      plaidRows.forEach((plaidRow, rowIndex) => {
        const plaidName = _escapeHtml(plaidRow.plaid_name || 'Unknown');
        const plaidMask = plaidRow.plaid_mask ? ` (••${_escapeHtml(plaidRow.plaid_mask)})` : '';

        if (plaidRow.match_status === 'direct') {
          summaryRows.push({
            name: plaidName + plaidMask,
            action: 'Remains linked',
            actionClass: 'summary-direct',
            pair: '',
          });
          return;
        }

        const selectElement = body.querySelector(`select[data-row="${rowIndex}"]`);
        const selectedVal = selectElement ? selectElement.value : MATCHING_CREATE_NEW;

        if (selectedVal === MATCHING_CREATE_NEW) {
          summaryRows.push({
            name: plaidName + plaidMask,
            action: 'New account',
            actionClass: 'summary-new',
            pair: '',
          });
        } else {
          const existingMatch = existingAccounts.find(
            account => account.account_id === selectedVal,
          );
          const existingDisplayName = existingMatch
            ? _escapeHtml(existingMatch.custom_name || existingMatch.account_name || 'Unknown')
            : _escapeHtml(selectedVal);
          const isCrossBankMatch = existingMatch && existingMatch.is_cross_bank;
          matchedExistingIds.add(selectedVal);

          let actionLabel = plaidRow.match_status === 'auto_matched' ? 'Auto-matched' : 'Matched by user';
          let actionClass = 'summary-matched';
          if (isCrossBankMatch) {
            actionLabel += ' ⚠️ cross-bank';
            actionClass = 'summary-cross-bank';
          }
          summaryRows.push({
            name: existingDisplayName,
            action: actionLabel,
            actionClass,
            pair: `← ${plaidName}${plaidMask}`,
          });
        }
      });

      // Orphaned accounts not matched by the user
      existingAccounts.forEach(existingAccount => {
        if (matchedExistingIds.has(existingAccount.account_id)) return;
        if (!orphanedAccountIds.has(existingAccount.account_id)) return;
        const existingName = _escapeHtml(existingAccount.custom_name || existingAccount.account_name || 'Unknown');
        summaryRows.push({
          name: existingName,
          action: '→ Manual (converted)',
          actionClass: 'summary-orphaned',
          pair: '',
        });
      });

      summaryBody.innerHTML = summaryRows.length
        ? `<table class="matching-summary-table">
            <thead><tr><th>Account</th><th>Action</th><th>Pair</th></tr></thead>
            <tbody>${summaryRows.map(row =>
              `<tr>
                <td>${row.name}</td>
                <td><span class="${row.actionClass}">${row.action}</span></td>
                <td>${row.pair}</td>
              </tr>`,
            ).join('')}</tbody>
          </table>`
        : '<p class="matching-summary-empty">No changes to display.</p>';
    };

    const _syncConfirmButton = () => {
      // Any non-direct row with a selection (including Create new) enables confirm
      const hasAnySelection = Array.from(selects).length > 0;
      confirmBtn.disabled = !hasAnySelection;
    };

    selects.forEach(selectElement => {
      selectElement.addEventListener('change', () => {
        _hideMatchingRefusal();
        _syncDropdowns();
        _saveDraft();
      });
    });

    // Initial sync
    _syncDropdowns();
    _saveDraft();

    // Wire up buttons
    confirmBtn.onclick = () => _handleConfirmMatches(
      bankId, bankName, plaidRows, existingAccounts, orphanedAccountIds, transactionsBilled,
    );
    if (laterBtn) {
      laterBtn.onclick = () => {
        _saveDraft();
        _deferAccountMatching(bankId, bankName);
      };
    }
    skipBtn.onclick = () => _skipAccountMatching(bankId, bankName, orphanedAccountIds);

    overlay.style.display = 'flex';
  }

  /**
   * Collect the user's match selections from the new swapped-column layout
   * and POST to confirm-account-matching.
   *
   * Each non-direct Plaid row with an existing account selected produces a
   * match pair.  Rows left on "Create new account" are no-ops (account
   * already created by backend upsert).
   *
   * Unmatched orphaned account IDs are sent so the backend can downgrade
   * them to converted status.
   *
   * A refusal (an archived account on one side only, or an active bill on
   * the account a match would archive) is shown in the modal, which stays
   * open with the picks as they were.
   */
  async function _handleConfirmMatches(bankId, bankName, plaidRows, existingAccounts, orphanedAccountIds, transactionsBilled) {
    const body = document.getElementById('matching-modal-body');
    const confirmBtn = document.getElementById('matching-confirm-btn');
    if (!body) return;

    const selects = body.querySelectorAll('select[data-row]');
    const matches = [];
    const matchedExistingIds = new Set();

    selects.forEach(selectElement => {
      const rowIndex = parseInt(selectElement.dataset.row, 10);
      const selectedVal = selectElement.value;

      if (selectedVal === MATCHING_CREATE_NEW || selectedVal === '') return;

      const plaidRow = plaidRows[rowIndex];
      if (!plaidRow) return;

      matchedExistingIds.add(selectedVal);
      matches.push({
        existing_account_id: selectedVal,
        plaid_account_id: plaidRow.app_account_id,
      });
    });

    // Orphans not matched by the user — to be downgraded to converted
    const unmatchedOrphans = Array.from(orphanedAccountIds).filter(
      orphanId => !matchedExistingIds.has(orphanId),
    );

    if (!matches.length && !unmatchedOrphans.length) {
      _skipAccountMatching(bankId, bankName, orphanedAccountIds);
      return;
    }

    // Disable button while processing
    _hideMatchingRefusal();
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Processing…';

    try {
      if (matches.length) {
        const confirmResult = await IndexApi.confirmAccountMatching(bankId, matches, unmatchedOrphans);
        _finishMatchingForBank(bankId);
        _closeAccountMatchingModal();

        const mergedCount = confirmResult.matches_processed || 0;
        const txnsMoved = confirmResult.transactions_moved || 0;
        const orphansConverted = confirmResult.orphans_converted || 0;

        let statusMessage = `✓ ${bankName} updated! ${mergedCount} account(s) merged, ${txnsMoved} transactions migrated.`;
        if (orphansConverted > 0) {
          statusMessage += ` ${orphansConverted} account(s) converted to manual.`;
        }
        _say(statusMessage, 'success');
      } else {
        // No matches but there are orphans to downgrade
        await IndexApi.skipAccountMatching(bankId, unmatchedOrphans);
        _finishMatchingForBank(bankId);
        _closeAccountMatchingModal();
        _say(`✓ ${bankName} updated! ${unmatchedOrphans.length} account(s) converted to manual.`,
          'success',
        );
      }
      loadBanks();
    } catch (confirmError) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = 'Confirm Matches';
      const refusalView = matchingRefusalView(confirmError.refusal)
        || { sentence: `Error: ${confirmError.message}`, links: [] };
      _showMatchingRefusal(refusalView);
    }
  }

  /**
   * Skip account matching — tell the backend to finalize without merges.
   * Orphaned accounts are downgraded to converted status.
   */
  async function _skipAccountMatching(bankId, bankName, orphanedAccountIds) {
    const skipBtn = document.getElementById('matching-skip-btn');
    if (skipBtn) {
      skipBtn.disabled = true;
      skipBtn.textContent = 'Skipping…';
    }

    const orphanIds = orphanedAccountIds instanceof Set
      ? Array.from(orphanedAccountIds)
      : (orphanedAccountIds || []);

    try {
      await IndexApi.skipAccountMatching(bankId, orphanIds);
      _finishMatchingForBank(bankId);
      _closeAccountMatchingModal();

      const orphanNote = orphanIds.length
        ? ` ${orphanIds.length} account(s) converted to manual.`
        : '';
      _say(`✓ ${bankName} updated successfully! (Account matching skipped —` +
        ` you can manually merge accounts later from the Accounts page.)${orphanNote}`,
        'success',
      );
      loadBanks();
    } catch (skipError) {
      if (skipBtn) {
        skipBtn.disabled = false;
        skipBtn.textContent = 'Skip (No Matches)';
      }
      _say('Error: ' + skipError.message, 'error');
    }
  }

  /**
   * Decide later: close the modal and leave the match pending. Nothing is
   * sent to the server. The modal stays down for this bank until Finish
   * matching is pressed or the user signs in again.
   */
  function _deferAccountMatching(bankId, bankName) {
    IndexState.deferMatchingForBank(bankId);
    _closeAccountMatchingModal();
    _renderBanksFromState();
    _say(`Account matching for ${bankName} is waiting. Press Finish matching on its line when you are ready.`,
      'info',
    );
  }

  /**
   * Finish matching: load the banks afresh, and let that load open this
   * bank's question, so every account shows as it is now.
   */
  async function finishMatching(bankId) {
    IndexState.resumeMatchingForBank(bankId);
    if (_isMatchingModalOpen()) return;
    await loadBanks({ requestedBankId: bankId });
  }

  /**
   * Skip matching, pressed on a bank whose question this browser no longer
   * has. The bank's new accounts are kept as separate accounts.
   */
  async function _skipLostMatching(bankId, bankName) {
    try {
      await IndexApi.skipAccountMatching(bankId);
      _lostQuestionBankIds.delete(bankId);
      _finishMatchingForBank(bankId);
      _say(`✓ ${bankName}: account matching skipped. Its new accounts are kept as separate accounts.`, 'success');
      loadBanks();
    } catch (skipError) {
      _say('Error: ' + skipError.message, 'error');
    }
  }

  /** The match is answered (confirmed or skipped): forget its draft and deferral. */
  function _finishMatchingForBank(bankId) {
    _clearMatchingDraft(bankId);
    IndexState.resumeMatchingForBank(bankId);
    delete _freshMatchingPayloads[bankId];
    // Why: a merge moves rows between accounts and a finished relink drains
    // staged rows, so the transactions page must download its list again.
    markTransactionCacheStale();
  }

  /**
   * Close the account matching modal and reset button state.
   */
  function _closeAccountMatchingModal() {
    const overlay = document.getElementById('account-matching-overlay');
    if (overlay) overlay.style.display = 'none';
    _hideMatchingRefusal();

    const confirmBtn = document.getElementById('matching-confirm-btn');
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'Confirm Matches';
    }

    const skipBtn = document.getElementById('matching-skip-btn');
    if (skipBtn) {
      skipBtn.disabled = false;
      skipBtn.textContent = 'Skip (No Matches)';
    }
  }

  /** Show a refused confirm's sentence inside the modal, with where to fix it. */
  function _showMatchingRefusal(refusalView) {
    const refusalElement = document.getElementById('matching-modal-refusal');
    if (!refusalElement || !refusalView) return;
    const links = refusalView.links.map(link =>
      `<a class="matching-refusal-link" href="${link.href}">${_escapeHtml(link.label)}</a>`,
    ).join(' ');
    refusalElement.innerHTML = `<span class="matching-refusal-text">${_escapeHtml(refusalView.sentence)}</span>`
      + (links ? ` ${links}` : '');
    refusalElement.hidden = false;
  }

  function _hideMatchingRefusal() {
    const refusalElement = document.getElementById('matching-modal-refusal');
    if (!refusalElement) return;
    refusalElement.hidden = true;
    refusalElement.innerHTML = '';
  }

  // ── Matching drafts (bank_id → picks, and an update-mode question) ──
  // Kept per signed-in user by IndexState.

  function _saveMatchingDraft(bankId, draft) {
    const drafts = IndexState.getMatchingDrafts();
    drafts[bankId] = draft;
    IndexState.setMatchingDrafts(drafts);
  }

  function _clearMatchingDraft(bankId) {
    const drafts = IndexState.getMatchingDrafts();
    if (!(bankId in drafts)) return;
    delete drafts[bankId];
    IndexState.setMatchingDrafts(drafts);
  }

  /**
   * Run one bank's step from planMatchingOnLoad.
   *
   * A relink question the server just returned is shown as it came; an
   * update-mode question comes from the draft, with every account brought
   * up to date from this load's banks; otherwise a relink question is
   * asked again from GET pending-account-matching. Saved picks are put
   * back where they still apply.
   * @param {Object} bank A listed bank with matching_pending.
   * @param {string} step A MATCHING_STEP_ value.
   * @param {boolean} requestedByUser Finish matching was pressed.
   */
  async function _runMatchingStep(bank, step, requestedByUser) {
    const bankId = bank.bank_id;
    const bankName = bankDisplayName(bank);
    const draft = IndexState.getMatchingDrafts()[bankId] || null;
    const savedPicks = (draft && draft.picks) || {};

    if (step === MATCHING_STEP_SHOW_FRESH) {
      const freshPayload = _freshMatchingPayloads[bankId];
      delete _freshMatchingPayloads[bankId];
      _showAccountMatchingModal(bankId, bankName, normalizeMatchingPayload(freshPayload, _accountStatesById));
      return;
    }

    if (step === MATCHING_STEP_SHOW_DRAFT) {
      _showAccountMatchingModal(
        bankId, bankName, refreshSavedUpdatePayload(draft.updatePayload, _accountStatesById), { savedPicks },
      );
      return;
    }

    if (step === MATCHING_STEP_ASK_SKIP) {
      _lostQuestionBankIds.add(bankId);
      _renderBanksFromState();
      return;
    }

    if (step !== MATCHING_STEP_FETCH) return;

    let serverAnswer;
    try {
      serverAnswer = await IndexApi.fetchPendingAccountMatching(bankId);
    } catch (fetchError) {
      console.warn('Could not load pending account matching from backend', fetchError);
      if (requestedByUser) _say(`Error: ${fetchError.message}`, 'error');
      return;
    }

    const nextStep = pendingMatchingStep({
      bank, deferred: false, requestedByUser, hasFreshPayload: false, hasSavedQuestion: false,
      serverAnswer: serverAnswer || null,
    });

    if (nextStep === MATCHING_STEP_AUTO_SKIP) {
      // A relink the server says has nothing left to match: skipping only
      // clears the flag and lets the relink finish.
      try {
        await IndexApi.skipAccountMatching(bankId);
        _finishMatchingForBank(bankId);
        console.info(`Auto-skipped account matching for bank ${bankId} (relink with nothing left to match)`);
        if (requestedByUser) _say(`Nothing is left to match for ${bankName}.`, 'info');
        loadBanks();
      } catch (skipError) {
        console.warn('Auto-skip account matching failed', skipError);
      }
      return;
    }

    if (nextStep !== MATCHING_STEP_SHOW_SERVER || _isMatchingModalOpen()) return;
    _showAccountMatchingModal(
      bankId, bankName, normalizeMatchingPayload(serverAnswer, _accountStatesById), { savedPicks },
    );
  }

  /**
   * On each load, act on one bank whose match is pending (see
   * planMatchingOnLoad). Archived connections count: their matches need
   * answering too.
   * @param {Array<Object>} banks Every listed bank.
   * @param {string|null} requestedBankId The bank Finish matching was pressed for.
   * @param {{bankId: string, wasPendingBefore: boolean}|null} canceledRefresh
   */
  async function _checkForPendingAccountMatching(banks, requestedBankId, canceledRefresh) {
    if (canceledRefresh) {
      const refreshedBank = (banks || []).find(bank => bank.bank_id === canceledRefresh.bankId) || null;
      const leftover = isCanceledRefreshLeftover({
        bank: refreshedBank,
        wasPendingBefore: canceledRefresh.wasPendingBefore,
        hasSavedQuestion: banksWithSavedQuestion(IndexState.getMatchingDrafts()).includes(canceledRefresh.bankId),
      });
      if (leftover) {
        try {
          await IndexApi.skipAccountMatching(refreshedBank.bank_id);
          _finishMatchingForBank(refreshedBank.bank_id);
          loadBanks();
        } catch (skipError) {
          console.warn('Clearing the flag a canceled refresh left failed', skipError);
        }
        return;
      }
    }

    Object.keys(_freshMatchingPayloads).forEach(bankId => {
      const stillPending = (banks || []).some(bank => bank.bank_id === bankId && bank.matching_pending);
      if (!stillPending) delete _freshMatchingPayloads[bankId];
    });

    const plan = planMatchingOnLoad({
      banks,
      deferredBankIds: IndexState.getDeferredMatchingBanks(),
      savedQuestionBankIds: banksWithSavedQuestion(IndexState.getMatchingDrafts()),
      freshBankIds: Object.keys(_freshMatchingPayloads),
      modalOpen: _isMatchingModalOpen(),
      requestedBankId,
    });
    if (!plan) return;

    if (!plan.bank || plan.step === MATCHING_STEP_NONE) {
      if (requestedBankId) _say('Account matching for that bank is already finished.', 'info');
      return;
    }

    await _runMatchingStep(plan.bank, plan.step, Boolean(requestedBankId));
  }

  /**
   * Render dismissible warning banners into #webhook-alerts-container for any
   * linked banks that are in a broken Plaid state (permission_revoked, error,
   * or needs_update), connected archived banks included. Clears the container
   * when no broken banks exist.
   */
  function _renderConnectionAlerts(banks) {
    const container = document.getElementById('webhook-alerts-container');
    if (!container) return;

    const brokenBanks = (banks || []).filter(bank =>
      bank.connection_status === 'linked' &&
      ['error', 'needs_update', 'permission_revoked'].includes(bank.plaid_item_status)
    );

    if (!brokenBanks.length) {
      container.innerHTML = '';
      return;
    }

    const alertsHtml = brokenBanks.map(bank => {
      const name = _escapeHtml(bank.custom_name || bank.bank_name || 'A bank');
      const isRevoked = bank.plaid_item_status === 'permission_revoked';
      const titleName = bank.is_archived ? `${name} (archived)` : name;
      const title = isRevoked
        ? `${titleName} — Permission Revoked`
        : `${titleName} — Connection Issue`;
      const detail = isRevoked
        ? `You revoked this app's access at ${name}. Transactions and balances may be out of date until you reconnect.`
        : `${name}'s Plaid connection has an error and may not be syncing.`;
      const where = bank.is_archived
        ? 'on its line in the Archived group below. Its monthly Plaid fee continues until you disconnect it'
        : 'on the bank card below';

      return `
        <div class="conn-alert conn-alert-warning" role="alert">
          <span class="conn-alert-icon">⚠️</span>
          <div class="conn-alert-body">
            <strong class="conn-alert-title">${title}</strong>
            <span class="conn-alert-detail">${detail} Use the <strong>Fix Connection</strong> button ${where}.</span>
          </div>
          <button class="conn-alert-dismiss" aria-label="Dismiss">&times;</button>
        </div>`;
    }).join('');

    container.innerHTML = alertsHtml;

    container.querySelectorAll('.conn-alert-dismiss').forEach(btn => {
      btn.addEventListener('click', () => btn.closest('.conn-alert').remove());
    });
  }

  /**
   * Format a balance value for display.
   * @param {string|number} value - The balance value.
   * @returns {string} Formatted currency string.
   */
  function _formatCurrency(value) {
    const numericValue = parseFloat(value) || 0;
    return numericValue.toLocaleString('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
    });
  }

  // ── Institution Picker (for made-up banks without institution_id) ──

  let _pickerBankId = null;
  let _pickerBankName = null;
  let _pickerSelectedInstitutionId = null;
  let _pickerSearchTimeout = null;

  /**
   * Show the institution picker modal so the user can select which real
   * bank corresponds to their made-up bank name.
   */
  async function showInstitutionPicker(bankId, bankName) {
    _pickerBankId = bankId;
    _pickerBankName = bankName;
    _pickerSelectedInstitutionId = null;

    const overlay = document.getElementById('institution-picker-overlay');
    const bankNameSpan = document.getElementById('institution-picker-bank-name');
    const searchInput = document.getElementById('institution-picker-search');
    const confirmBtn = document.getElementById('institution-picker-confirm');
    const resultsContainer = document.getElementById('institution-picker-results');

    bankNameSpan.textContent = bankName;
    searchInput.value = '';
    confirmBtn.disabled = true;
    resultsContainer.innerHTML = '<div class="institution-picker-empty">Loading popular banks...</div>';
    overlay.style.display = 'flex';
    searchInput.focus();

    // Wire up search input with debounce
    searchInput.oninput = () => {
      clearTimeout(_pickerSearchTimeout);
      _pickerSearchTimeout = setTimeout(() => _searchInstitutions(searchInput.value.trim()), 300);
    };

    // Wire up confirm button
    confirmBtn.onclick = () => {
      if (_pickerSelectedInstitutionId && _pickerBankId) {
        const capturedBankId = _pickerBankId;
        const capturedBankName = _pickerBankName;
        const capturedInstitutionId = _pickerSelectedInstitutionId;
        closeInstitutionPicker();
        startRelink(capturedBankId, capturedBankName, capturedInstitutionId);
      }
    };

    // Load popular institutions as initial list
    try {
      const response = await fetch(
        `${window.BACKEND_URL}/api/accounts/reference/popular-institutions`,
      );
      const data = await response.json();
      _renderInstitutionResults(data.institutions || []);
    } catch (fetchError) {
      resultsContainer.innerHTML =
        '<div class="institution-picker-empty">Failed to load institutions. Try searching.</div>';
    }
  }

  async function _searchInstitutions(query) {
    const resultsContainer = document.getElementById('institution-picker-results');
    if (query.length < 2) {
      // Too short — reload popular list
      try {
        const response = await fetch(
          `${window.BACKEND_URL}/api/accounts/reference/popular-institutions`,
        );
        const data = await response.json();
        _renderInstitutionResults(data.institutions || []);
      } catch {
        resultsContainer.innerHTML =
          '<div class="institution-picker-empty">Failed to load institutions.</div>';
      }
      return;
    }

    resultsContainer.innerHTML = '<div class="institution-picker-empty">Searching...</div>';
    try {
      const response = await fetch(
        `${window.BACKEND_URL}/api/accounts/reference/search-institutions?q=${encodeURIComponent(query)}`,
      );
      const data = await response.json();
      const institutions = data.institutions || [];
      if (institutions.length === 0) {
        resultsContainer.innerHTML =
          '<div class="institution-picker-empty">No matching banks found. Try different keywords.</div>';
        return;
      }
      _renderInstitutionResults(institutions);
    } catch {
      resultsContainer.innerHTML =
        '<div class="institution-picker-empty">Search failed. Please try again.</div>';
    }
  }

  function _renderInstitutionResults(institutions) {
    const resultsContainer = document.getElementById('institution-picker-results');
    const confirmBtn = document.getElementById('institution-picker-confirm');

    if (!institutions.length) {
      resultsContainer.innerHTML =
        '<div class="institution-picker-empty">No institutions available.</div>';
      return;
    }

    resultsContainer.innerHTML = institutions.map(inst => {
      const isSelected = inst.institution_id === _pickerSelectedInstitutionId;
      return `<div class="institution-picker-item${isSelected ? ' selected' : ''}"
                   data-institution-id="${inst.institution_id}">
                <span class="inst-name">${_escapeHtml(inst.name)}</span>
                <span class="inst-id">${_escapeHtml(inst.institution_id)}</span>
              </div>`;
    }).join('');

    // Click handlers for each item
    resultsContainer.querySelectorAll('.institution-picker-item').forEach(item => {
      item.addEventListener('click', () => {
        _pickerSelectedInstitutionId = item.dataset.institutionId;
        // Update visual selection
        resultsContainer.querySelectorAll('.institution-picker-item').forEach(el =>
          el.classList.remove('selected'),
        );
        item.classList.add('selected');
        confirmBtn.disabled = false;
      });
    });
  }

  function _escapeHtml(text) {
    return escapeHtmlText(text || '');
  }

  function closeInstitutionPicker() {
    const overlay = document.getElementById('institution-picker-overlay');
    overlay.style.display = 'none';
    _pickerBankId = null;
    _pickerBankName = null;
    _pickerSelectedInstitutionId = null;
  }

  async function handleActivateTransactions(bankId, bankName) {
    const confirmed = confirm(
      `Activate Transactions for ${bankName}?\n\n` +
      `This will enable the transactions product on your Plaid connection. ` +
      `Plaid billing for transactions will begin immediately.\n\n` +
      `Dormant accounts under this bank will be promoted to linked and ` +
      `historical transaction data will be synced from Plaid.`,
    );
    if (!confirmed) return;

    try {
      _say(`Activating transactions for ${bankName}…`, 'info');
      const result = await IndexApi.activateTransactions(bankId);
      const activatedCount = (result.accounts_activated || []).length;
      _say(`✓ Transactions activated for ${bankName}! ${activatedCount} account(s) promoted. ` +
        `Historical data will sync shortly via webhook.`,
        'success',
      );
      loadBanks();
    } catch (activateError) {
      _say('Error: ' + activateError.message, 'error');
    }
  }

  async function handleActivateInvestments(bankId, bankName, itemId) {
    const confirmed = confirm(
      `Activate Investments for ${bankName}?\n\n` +
      `This will enable the investments product on your Plaid connection. ` +
      `Plaid billing for investments will begin immediately.\n\n` +
      `Holdings data will be fetched and synced.`,
    );
    if (!confirmed) return;

    try {
      _say(`Activating investments for ${bankName}…`, 'info');
      await IndexApi.activateInvestments(itemId);
      _say(`✓ Investments activated for ${bankName}! Holdings data synced.`,
        'success',
      );
      loadBanks();
    } catch (activateError) {
      _say('Error: ' + activateError.message, 'error');
    }
  }

  return {
    loadBanks,
    showLoadPaused,
    handleRefresh,
    handleRelink,
    handleDisconnect,
    handleRetryRelink,
    finishMatching,
    handleActivateTransactions,
    handleActivateInvestments,
    showInstitutionPicker,
    closeInstitutionPicker,
    closeLinkModeModal,
    startRelink,
    handleRetryInitialSync,
  };
})();
