// ============================================================
// accounts/api.js — Backend Communication
// All network calls for the accounts page. No DOM rendering
// here — just fetch, parse, return. Uses authenticatedFetch()
// for automatic 401 retry. Loaded after state.js.
// ============================================================

function refreshAuthState() {
  token = localStorage.getItem('authToken');
  refreshToken = localStorage.getItem('refreshToken');
  try {
    currentUser = JSON.parse(localStorage.getItem('currentUser') || 'null');
  } catch (parseError) {
    console.error('Error parsing currentUser', parseError);
    currentUser = null;
  }
}

refreshAuthState();

async function authenticatedFetch(url, options = {}) {
  const sentToken = token;
  const headers = {
    'Authorization': `Bearer ${sentToken}`,
    ...options.headers
  };

  const response = await fetch(url, { ...options, headers });

  if (response.status === 401) {
    const renewedToken = await renewSessionAfter401(sentToken);
    if (renewedToken) {
      token = renewedToken;
      headers['Authorization'] = `Bearer ${token}`;
      return fetch(url, { ...options, headers });
    }
  }

  return response;
}

// ── Data Loading ─────────────────────────────────────────────

// ── Detail Cache Helpers ─────────────────────────────────────

function _getCachedDetail(cacheKey) {
  const entry = DETAIL_CACHE.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > DETAIL_CACHE_TTL) {
    DETAIL_CACHE.delete(cacheKey);
    return null;
  }
  return entry.data;
}

function _setCachedDetail(cacheKey, data) {
  DETAIL_CACHE.set(cacheKey, { data, fetchedAt: Date.now() });
}

function clearDetailCache() {
  DETAIL_CACHE.clear();
}

/**
 * Fetch all banks (with nested accounts) from the backend.
 * Populates banksCache and accountsCache.
 */
async function apiFetchBanks(includeArchived = true) {
  const url = `${BACKEND_URL}/api/accounts/banks?include_archived=${includeArchived}`;
  const response = await authenticatedFetch(url);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || 'Failed to fetch banks');
  }
  const data = await response.json();
  return data.banks || [];
}

/**
 * Fetch available account categories and subcategories.
 */
async function apiFetchCategories() {
  const url = `${BACKEND_URL}/api/accounts/reference/categories`;
  const response = await fetch(url); // No auth required
  if (!response.ok) {
    throw new Error('Failed to fetch categories');
  }
  const data = await response.json();
  return data.categories || {};
}

/**
 * Fetch curated list of popular institutions for the official bank dropdown.
 * No auth required — reference data.
 */
async function apiFetchPopularInstitutions() {
  const url = `${BACKEND_URL}/api/accounts/reference/popular-institutions`;
  const response = await fetch(url); // No auth required
  if (!response.ok) {
    throw new Error('Failed to fetch popular institutions');
  }
  const data = await response.json();
  return data.institutions || [];
}

/**
 * Search institutions by name substring.
 * No auth required — reference data.
 * @param {string} query - Search term (min 2 characters)
 */
async function apiSearchInstitutions(query) {
  const url = `${BACKEND_URL}/api/accounts/reference/search-institutions?q=${encodeURIComponent(query)}`;
  const response = await fetch(url); // No auth required
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || 'Failed to search institutions');
  }
  const data = await response.json();
  return data.institutions || [];
}

/**
 * Get a single account's full detail.
 * Returns cached data if available and fresh, otherwise fetches from backend.
 */
async function apiFetchAccountDetail(accountId) {
  const cacheKey = `account:${accountId}`;
  const cached = _getCachedDetail(cacheKey);
  if (cached) return cached;

  const url = `${BACKEND_URL}/api/accounts/${accountId}`;
  const response = await authenticatedFetch(url);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || 'Failed to fetch account');
  }
  const data = await response.json();
  _setCachedDetail(cacheKey, data);
  return data;
}

// ── Account Mutations ────────────────────────────────────────

/**
 * Create a new manual account.
 */
async function apiCreateAccount(payload) {
  const response = await authenticatedFetch(`${BACKEND_URL}/api/accounts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'Failed to create account');
  }
  return data;
}

/**
 * Update account fields (custom_name, account_category, account_subcategory, is_archived, is_closed, notes, currency).
 * With `is_archived`, the response also carries `unlinked_transfers`,
 * `catch_all_label` and `bank_unarchived`. With `is_closed: false` it
 * carries `paused_bills`. A refusal throws with its body on `payload`.
 */
async function apiUpdateAccount(accountId, fields) {
  const response = await authenticatedFetch(`${BACKEND_URL}/api/accounts/${accountId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fields)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw _apiRefusalError(data, 'Failed to update account');
  }
  return data;
}

/**
 * An Error carrying the API's sentence, with the whole 400 body on
 * `payload` so a caller can redraw from a refusal's named fields.
 * @param {object} data The parsed error body.
 * @param {string} fallback Shown when the body has no `error`.
 * @returns {Error}
 */
function _apiRefusalError(data, fallback) {
  const refusalError = new Error((data && data.error) || fallback);
  refusalError.payload = data || null;
  return refusalError;
}

/**
 * What archiving an account or bank will do, or for an archived one what
 * unarchiving will. Writes nothing.
 * @param {string} scope 'account' or 'bank'.
 * @param {string} subjectId The account or bank id.
 * @returns {Promise<object>} The preview body.
 */
async function apiFetchArchivePreview(scope, subjectId) {
  const path = scope === 'bank'
    ? `/api/accounts/banks/${encodeURIComponent(subjectId)}/archive-preview`
    : `/api/accounts/${encodeURIComponent(subjectId)}/archive-preview`;
  const response = await authenticatedFetch(`${BACKEND_URL}${path}`);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Could not load what this will change.');
  }
  return data;
}

/**
 * Whether an account or a bank can be closed and what blocks it, or for a
 * closed account what reopening leaves. Writes nothing and never asks Plaid.
 * @param {string} scope 'account' or 'bank'.
 * @param {string} subjectId The account or bank id.
 * @returns {Promise<object>} The preview body.
 */
async function apiFetchClosePreview(scope, subjectId) {
  const path = scope === 'bank'
    ? `/api/accounts/banks/${encodeURIComponent(subjectId)}/close-preview`
    : `/api/accounts/${encodeURIComponent(subjectId)}/close-preview`;
  const response = await authenticatedFetch(`${BACKEND_URL}${path}`);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Could not load what this will change.');
  }
  return data;
}

// ── Several accounts at once ─────────────────────────────────

/**
 * POST a several-accounts body and return the response, or throw with the
 * API's sentence and, on `payload`, its whole error body.
 * @param {string} path e.g. '/api/accounts/archive'.
 * @param {object} body
 * @param {string} fallback Shown when the error body has no `error`.
 * @returns {Promise<object>}
 */
async function _apiPostAccountSet(path, body, fallback) {
  const response = await authenticatedFetch(`${BACKEND_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw _apiRefusalError(data, fallback);
  }
  return data;
}

/**
 * What archiving or unarchiving several accounts and banks at once will
 * do. Writes nothing. A bank named stands for every account under it.
 * @param {{action: string, account_ids: string[], bank_ids: string[]}} body
 *   action is 'archive' or 'unarchive'.
 * @returns {Promise<object>} Totals on top, a section per account in `accounts`.
 */
function apiFetchAccountSetArchivePreview(body) {
  return _apiPostAccountSet('/api/accounts/archive-preview', body, 'Could not load what this will change.');
}

/**
 * Archive or unarchive several accounts and banks at once, all of them or
 * none. A refusal throws with its body on `payload`.
 * @param {{action: string, account_ids: string[], bank_ids: string[]}} body
 * @returns {Promise<object>} accounts_changed, banks_changed, banks_unarchived,
 *   unlinked_transfers, catch_all_label and the lists passed over.
 */
function apiArchiveAccountSet(body) {
  const failure = body.action === 'unarchive' ? 'Failed to unarchive the accounts' : 'Failed to archive the accounts';
  return _apiPostAccountSet('/api/accounts/archive', body, failure);
}

/**
 * Whether each of several accounts can be closed and what blocks it.
 * Writes nothing and never asks Plaid.
 * @param {string[]} accountIds
 * @returns {Promise<object>} Totals on top, a section per account in `accounts`.
 */
function apiFetchAccountSetClosePreview(accountIds) {
  return _apiPostAccountSet('/api/accounts/close-preview', { account_ids: accountIds },
    'Could not load what this will change.');
}

/**
 * Close several accounts at once, all of them or none. Plaid stays
 * connected. A refusal throws with its body on `payload`.
 * @param {string[]} accountIds
 * @returns {Promise<object>} accounts_closed and already_closed.
 */
function apiCloseAccountSet(accountIds) {
  return _apiPostAccountSet('/api/accounts/close', { account_ids: accountIds }, 'Failed to close the accounts');
}

/** DEAD CODE could be a tool in the future for a user to fix a balance problem if they see
 *  it is a problem a lot. will implement in future if we get user feedback asking for it.
 * Reset balance history for an account (re-derive opening balance + rebuild ledger).
 * This is the lightweight version — re-derives without wiping transactions.
 */
async function apiResetBalanceHistory(accountId) {
  const response = await authenticatedFetch(`${BACKEND_URL}/api/accounts/reset-balance-history`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account_id: accountId })
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'Failed to reset balance history');
  }
  return data;
}

/**
 * Full account reset: wipe all transactions, history, snapshots and start fresh.
 * For Plaid-linked accounts: resets sync cursor, balance re-derives on next sync.
 * For manual accounts: accepts a new opening balance and date.
 */
async function apiResetAccount(accountId, openingBalance = null, openingBalanceDate = null) {
  const body = {};
  if (openingBalance !== null) body.opening_balance = openingBalance;
  if (openingBalanceDate !== null) body.opening_balance_date = openingBalanceDate;

  const response = await authenticatedFetch(`${BACKEND_URL}/api/accounts/${accountId}/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'Failed to reset account');
  }
  return data;
}

/**
 * Hard-delete an account and all its transactions, history, snapshots.
 * Refused for a Plaid-linked account.
 */
async function apiHardDeleteAccount(accountId) {
  const response = await authenticatedFetch(
    `${BACKEND_URL}/api/accounts/${accountId}?mode=delete`,
    { method: 'DELETE' }
  );
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'Failed to delete account');
  }
  return data;
}

/**
 * Move a manual account to a different bank.
 * Only works for origin=manual, connection_status=manual accounts.
 */
async function apiMoveAccountToBank(accountId, targetBankId) {
  const response = await authenticatedFetch(
    `${BACKEND_URL}/api/accounts/${accountId}/move`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target_bank_id: targetBankId })
    }
  );
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'Failed to move account');
  }
  return data;
}

/**
 * Transition an investment account to a depository ledger structure.
 * Converts trending rows, creates OB anchor, rebuilds balance history.
 */
async function apiTransitionToDepository(accountId, openingBalanceAmount, openingBalanceDate, subcategory = 'savings') {
  const body = {
    opening_balance_amount: openingBalanceAmount,
    opening_balance_date: openingBalanceDate,
  };
  if (subcategory) body.account_subcategory = subcategory;

  const response = await authenticatedFetch(
    `${BACKEND_URL}/api/accounts/${accountId}/transition-to-depository`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }
  );
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'Failed to transition account to depository');
  }
  return data;
}

/**
 * Transition a non-investment account to an investment ledger structure.
 * Snapshots balances, removes OB/MOB, purges balance history, backfills trending rows.
 */
async function apiTransitionToInvestment(accountId, subcategory = 'brokerage') {
  const body = {};
  if (subcategory) body.account_subcategory = subcategory;

  const response = await authenticatedFetch(
    `${BACKEND_URL}/api/accounts/${accountId}/transition-to-investment`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }
  );
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'Failed to transition account to investment');
  }
  return data;
}

// ── Bank Mutations ───────────────────────────────────────────

/**
 * Fetch a single bank's full detail (institution metadata, Plaid item info,
 * preserved metadata, account summary counts).
 * Returns cached data if available and fresh, otherwise fetches from backend.
 */
async function apiFetchBankDetail(bankId) {
  const cacheKey = `bank:${bankId}`;
  const cached = _getCachedDetail(cacheKey);
  if (cached) return cached;

  const url = `${BACKEND_URL}/api/accounts/banks/${bankId}`;
  const response = await authenticatedFetch(url);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || 'Failed to fetch bank detail');
  }
  const data = await response.json();
  _setCachedDetail(cacheKey, data);
  return data;
}

/**
 * Convert a Plaid-linked bank to manual mode (stops billing, preserves data).
 * Does NOT archive — the bank stays visible and usable in manual mode.
 */
async function apiConvertBankToManual(bankId) {
  const response = await authenticatedFetch(
    `${BACKEND_URL}/api/connections/banks/${bankId}/convert-to-manual`,
    { method: 'POST' }
  );
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'Failed to convert bank to manual');
  }
  return data;
}

/**
 * Update bank fields (custom_name, notes).
 */
async function apiUpdateBank(bankId, fields) {
  const response = await authenticatedFetch(`${BACKEND_URL}/api/accounts/banks/${bankId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fields)
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'Failed to update bank');
  }
  return data;
}

/**
 * Archive a bank and every account under it. A Plaid connection stays
 * connected. A refusal throws with its body on `payload`.
 */
async function apiArchiveBank(bankId) {
  const response = await authenticatedFetch(
    `${BACKEND_URL}/api/accounts/banks/${bankId}?mode=archive`,
    { method: 'DELETE' }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw _apiRefusalError(data, 'Failed to archive bank');
  }
  return data;
}

/**
 * Close every account under a bank, and disconnect the bank from Plaid
 * when it is linked. All of it or none. A refusal throws with its body on
 * `payload`.
 */
async function apiCloseBank(bankId) {
  const response = await authenticatedFetch(
    `${BACKEND_URL}/api/accounts/banks/${encodeURIComponent(bankId)}/close`,
    { method: 'POST' }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw _apiRefusalError(data, 'Failed to close bank');
  }
  return data;
}

/**
 * Hard-delete a bank and all its accounts + transactions. Irreversible.
 */
async function apiHardDeleteBank(bankId) {
  const response = await authenticatedFetch(
    `${BACKEND_URL}/api/accounts/banks/${bankId}?mode=delete`,
    { method: 'DELETE' }
  );
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'Failed to delete bank');
  }
  return data;
}

/**
 * Unarchive a bank and all its child accounts. A refusal throws with its
 * body on `payload`.
 */
async function apiUnarchiveBank(bankId) {
  const response = await authenticatedFetch(
    `${BACKEND_URL}/api/accounts/banks/${bankId}/unarchive`,
    { method: 'POST' }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw _apiRefusalError(data, 'Failed to unarchive bank');
  }
  return data;
}

// ── Backup / Restore ─────────────────────────────────────────

/**
 * Export all banks+accounts as a JSON backup file.
 * Returns a Blob so the caller can trigger a browser download.
 */
async function apiExportAccounts() {
  const response = await authenticatedFetch(
    `${BACKEND_URL}/api/accounts/backup/export`
  );
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || 'Failed to export accounts backup');
  }
  const blob = await response.blob();
  // Extract filename from Content-Disposition header or use a default
  const disposition = response.headers.get('Content-Disposition') || '';
  const filenameMatch = disposition.match(/filename="?([^";\n]+)"?/);
  const filename = filenameMatch
    ? filenameMatch[1]
    : `pfc-accounts-backup-${todayISO()}.json`;
  return { blob, filename };
}

/**
 * Upload a JSON backup to restore banks and accounts.
 * @param {object} jsonData - The parsed JSON backup object.
 * @returns {object} Summary with banks/accounts created/skipped and hash match info.
 */
async function apiImportAccounts(jsonData) {
  const response = await authenticatedFetch(
    `${BACKEND_URL}/api/accounts/backup/import`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(jsonData)
    }
  );
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'Failed to import accounts backup');
  }
  return data;
}
