/**
 * All backend API calls for the index/dashboard page.
 * No DOM manipulation here — returns data or throws errors for callers to handle.
 */

const IndexApi = (() => {

  /**
   * Wrapper that attaches the auth header and handles 401 → silent token refresh.
   * Every authenticated call in this module should go through this.
   */
  async function authenticatedFetch(url, options = {}) {
    const sentToken = IndexState.getAuthToken();
    const headers = {
      'Authorization': `Bearer ${sentToken}`,
      ...options.headers,
    };
    const response = await fetch(url, { ...options, headers, cache: 'no-cache' });

    if (response.status === 401) {
      const renewedToken = await renewSessionAfter401(sentToken);
      IndexState.recordOpenDiagnostic(renewedToken ? 'refresh-ok' : 'refresh-failed');
      if (renewedToken) {
        IndexState.refreshAuthState();
        headers['Authorization'] = `Bearer ${renewedToken}`;
        return fetch(url, { ...options, headers, cache: 'no-cache' });
      }
    }
    return response;
  }

  // ── Auth endpoints ──────────────────────────────────────

  async function login(email, password, totpCode = null) {
    const body = { email, password };
    if (totpCode) body.totp_code = totpCode;

    const response = await fetch(`${BACKEND_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-cache',
    });
    const data = await response.json();
    return { ok: response.ok, data };
  }

  async function register(payload) {
    const response = await fetch(`${BACKEND_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-cache',
    });
    const data = await response.json();
    return { ok: response.ok, data };
  }

  async function checkRegistrationStatus() {
    const response = await fetch(`${BACKEND_URL}/api/auth/registration-status`, {
      cache: 'no-cache',
    });
    const data = await response.json();
    return { ok: response.ok, data };
  }

  async function forgotPassword(email, frontendUrl) {
    const response = await fetch(`${BACKEND_URL}/api/auth/forgot_password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, frontend_url: frontendUrl }),
      cache: 'no-cache',
    });
    const data = await response.json();
    return { ok: response.ok, data };
  }

  // ── Dashboard data endpoints ────────────────────────────

  /** Fetch the signed-in user's profile (name, email) from the API. */
  async function fetchProfileInfo() {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/auth/profile-info`,
      { method: 'GET' }
    );
    if (!response.ok) {
      throw new Error('Failed to load profile');
    }
    return response.json();
  }

  /**
   * Fetch banks from the accounts module.
   * @param {{includeArchived?: boolean}} [options] includeArchived adds archived
   *   banks, and the archived accounts of every bank.
   */
  async function fetchBanks({ includeArchived = false } = {}) {
    const query = includeArchived ? '?include_archived=true' : '';
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/accounts/banks${query}`,
      { method: 'GET' }
    );
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Failed to load banks');
    }
    const data = await response.json();
    return data.banks || [];
  }

  /** Fetch Plaid item summaries from the connections module. */
  async function fetchPlaidItems() {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/connections/items`,
      { method: 'GET' }
    );
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Failed to load Plaid items');
    }
    const data = await response.json();
    return data.items || [];
  }

  /**
   * Fetch banks and Plaid items in parallel then merge Plaid metadata onto
   * each bank by plaid_item_id. Returns an enriched banks array with
   * billed_products and plaid_item_status added to linked banks.
   *
   * Archived banks and accounts are included, because a connected archived
   * bank still needs its connection looked after. The caller splits them
   * out with dashboardBankGroups before anything else reads the list.
   */
  async function fetchDashboardBanks() {
    const [banks, plaidItems] = await Promise.all([
      fetchBanks({ includeArchived: true }),
      fetchPlaidItems(),
    ]);

    // Build a lookup: plaid_item_id → item summary
    const itemsByPlaidId = {};
    for (const item of plaidItems) {
      itemsByPlaidId[item.plaid_item_id] = item;
    }

    // Enrich each bank with its Plaid item data (when linked)
    return banks.map(bank => {
      const plaidItem = itemsByPlaidId[bank.plaid_item_id];
      return {
        ...bank,
        billed_products: plaidItem?.billed_products || [],
        available_products: plaidItem?.available_products || [],
        plaid_item_status: plaidItem?.status || null,
      };
    });
  }

  // ── Plaid connection endpoints ──────────────────────────

  /**
   * Create a Plaid Link token.
   * @param {Object} options
   * @param {string|null} options.itemId  - Pass for update mode (fix broken connection).
   * @param {string|null} options.bankId  - Pass for relink mode (reconnect converted/manual bank).
   * @param {string|null} options.mode    - 'investments_only' for investment-focused new connections.
   * @param {string|null} options.institutionId - Pre-selected institution for banks without one.
   */
  async function fetchLinkToken({ itemId = null, bankId = null, mode = null, institutionId = null } = {}) {
    let url = `${BACKEND_URL}/api/connections/create_link_token`;
    const params = [];
    if (itemId) params.push(`item_id=${encodeURIComponent(itemId)}`);
    if (bankId) params.push(`bank_id=${encodeURIComponent(bankId)}`);
    if (mode) params.push(`mode=${encodeURIComponent(mode)}`);
    if (institutionId) params.push(`institution_id=${encodeURIComponent(institutionId)}`);
    if (params.length) url += `?${params.join('&')}`;

    const response = await authenticatedFetch(url, { method: 'GET' });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Failed to fetch link token');
    }
    const data = await response.json();
    return data.link_token;
  }

  /**
   * Exchange Plaid public token for access token.
   * @param {string} publicToken - From Plaid Link onSuccess callback.
   * @param {string|null} relinkBankId - If relinking, the bank_id to reattach to.
   */
  async function exchangePublicToken(publicToken, relinkBankId = null) {
    const body = { public_token: publicToken };
    if (relinkBankId) body.bank_id = relinkBankId;

    const response = await authenticatedFetch(`${BACKEND_URL}/api/connections/set_access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to connect bank');
    }
    return data;
  }

  async function refreshItemAccounts(itemId) {
    const response = await authenticatedFetch(`${BACKEND_URL}/api/connections/refresh_item_accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ item_id: itemId }),
    });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, data };
  }

  /**
   * Disconnect a bank: convert it to manual (data kept) or delete it.
   * @param {string} bankId - The bank_id to act on.
   * @param {string} mode - 'convert' | 'delete'.
   * @param {string|null} itemId - Optional plaid_item_id (for convert of linked banks).
   */
  async function removeBank(bankId, mode = 'convert', itemId = null) {
    const body = { bank_id: bankId, mode };
    if (itemId) body.item_id = itemId;

    const response = await authenticatedFetch(`${BACKEND_URL}/api/connections/remove_item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    return { ok: response.ok, data };
  }

  /**
   * Confirm user-driven account matching after a relink or update-mode refresh.
   * @param {string} bankId - The bank_id whose accounts are being matched.
   * @param {Array<{existing_account_id: string, plaid_account_id: string}>} matches
   *   Each element pairs an orphaned existing account with a Plaid account.
   * @param {Array<string>} [orphanedAccountIds] - Orphaned account IDs to
   *   downgrade to converted status (not matched by the user).
   * @returns {Promise<Object>} Reconciliation stats from the backend.
   */
  async function confirmAccountMatching(bankId, matches, orphanedAccountIds = []) {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/accounts/banks/${encodeURIComponent(bankId)}/confirm-account-matching`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matches, orphaned_account_ids: orphanedAccountIds }),
      },
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      // Why: a refusal carries a reason and names beside its sentence, and
      // the matching modal shows them in place.
      const confirmError = new Error(data.error || 'Failed to confirm account matching');
      confirmError.status = response.status;
      confirmError.refusal = response.status === 400 ? data : null;
      throw confirmError;
    }
    return data;
  }

  /**
   * Skip account matching — keep accounts separate, downgrade orphans.
   * @param {string} bankId
   * @param {Array<string>} [orphanedAccountIds] - Orphaned account IDs to
   *   downgrade to converted status.
   */
  async function skipAccountMatching(bankId, orphanedAccountIds = []) {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/accounts/banks/${encodeURIComponent(bankId)}/skip-account-matching`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orphaned_account_ids: orphanedAccountIds }),
      },
    );
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to skip account matching');
    }
    return data;
  }

  async function activateTransactions(bankId) {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/connections/banks/${encodeURIComponent(bankId)}/activate-transactions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
    );
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to activate transactions');
    }
    return data;
  }

  async function activateInvestments(itemId) {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/investments/sync`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item_id: itemId, activate: true }),
      },
    );
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to activate investments');
    }
    return data;
  }

  async function retryInitialSync(bankId) {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/connections/banks/${encodeURIComponent(bankId)}/retry-initial-sync`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
    );
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to retry initial sync');
    }
    return data;
  }

  async function fetchPendingAccountMatching(bankId) {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/accounts/banks/${encodeURIComponent(bankId)}/pending-account-matching`,
      { method: 'GET' },
    );
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to fetch pending account matching');
    }
    return data;
  }

  async function retryRelink(bankId) {
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/connections/banks/${encodeURIComponent(bankId)}/retry-relink`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
    );
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to retry relink');
    }
    return data;
  }

  // ── Expose for other modules ────────────────────────────

  async function transitionToInvestment(accountId, subcategory = 'brokerage') {
    const body = {};
    if (subcategory) body.account_subcategory = subcategory;

    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/accounts/${encodeURIComponent(accountId)}/transition-to-investment`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to transition account to investment');
    }
    return data;
  }

  async function transitionToDepository(accountId, openingBalanceAmount, openingBalanceDate, subcategory = 'savings') {
    const body = {
      opening_balance_amount: openingBalanceAmount,
      opening_balance_date: openingBalanceDate,
    };
    if (subcategory) body.account_subcategory = subcategory;

    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/accounts/${encodeURIComponent(accountId)}/transition-to-depository`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to transition account to depository');
    }
    return data;
  }

  return {
    authenticatedFetch,
    login,
    register,
    checkRegistrationStatus,
    forgotPassword,
    fetchProfileInfo,
    fetchBanks,
    fetchPlaidItems,
    fetchDashboardBanks,
    fetchLinkToken,
    exchangePublicToken,
    refreshItemAccounts,
    removeBank,
    confirmAccountMatching,
    skipAccountMatching,
    activateTransactions,
    activateInvestments,
    fetchPendingAccountMatching,
    retryRelink,
    retryInitialSync,
    transitionToInvestment,
    transitionToDepository,
  };
})();
