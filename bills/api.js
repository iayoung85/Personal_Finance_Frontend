// ============================================================
// bills/api.js — Backend Communication
// All network calls for the bills page. No DOM rendering
// here — just fetch, parse, return. Uses authenticatedFetch()
// and BACKEND_URL globals provided by config-helpers.js / config.js.
// ============================================================

/**
 * An Error carrying the API's sentence, with the reason code on `reason`
 * (for example `bill_account_archived`), so the page can show the server's
 * sentence as it is.
 * @param {object} errorData The parsed error body.
 * @param {string} fallback Shown when the body has no `error`.
 * @returns {Error}
 */
function _billApiError(errorData, fallback) {
  const apiError = new Error((errorData && errorData.error) || fallback);
  apiError.reason = (errorData && errorData.reason) || null;
  return apiError;
}

async function fetchBills() {
  const response = await authenticatedFetch(`${BACKEND_URL}/api/bills/?upcoming=10`);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || 'Failed to fetch bills');
  }
  const data = await response.json();
  return data.bills || [];
}

async function fetchBill(billId) {
  const response = await authenticatedFetch(`${BACKEND_URL}/api/bills/${encodeURIComponent(billId)}`);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || 'Failed to fetch bill');
  }
  return response.json();
}

async function fetchAccounts() {
  const response = await authenticatedFetch(`${BACKEND_URL}/api/accounts/banks?include_archived=false`);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || 'Failed to fetch accounts');
  }
  const data = await response.json();
  // Flatten banks → accounts with display names
  const flatAccounts = [];
  const config = typeof getAppConfig === 'function' ? getAppConfig() : {};
  const showMask = config.showMaskWithName !== false;
  (data.banks || []).forEach(bank => {
    // The name the user gave the bank comes first, as on every other page.
    const bankName = bank.custom_name || bank.bank_name || bank.institution_id || 'Bank';
    // Closed and hidden accounts are read too, with their state: a bill
    // already on one keeps it in its form, and the page's filter can pick
    // it. Each form offers only what isAccountOffered allows.
    (bank.accounts || []).forEach(account => {
      const mask = account.effective_mask || account.user_mask || account.mask;
      let namePart = account.custom_name || account.account_name || 'Account';
      if (showMask && mask && !namePart.includes(mask)) {
        namePart = `${namePart} (${mask})`;
      }
      flatAccounts.push({
        account_id: account.account_id,
        display_name: `${bankName} - ${namePart}`,
        bank_name: bankName,
        transfer_label: account.transfer_label || null,
        is_closed: Boolean(account.is_closed),
        is_hidden: Boolean(account.is_hidden),
        is_archived: Boolean(account.is_archived),
        status: account.status || null
      });
    });
  });
  flatAccounts.sort((a, b) => a.display_name.localeCompare(b.display_name));
  return flatAccounts;
}

/**
 * Plaid's detailed categories, sorted by primary then detailed, as the API
 * sends them: `[{primary, detailed}]`.
 */
async function fetchPlaidTaxonomy() {
  const response = await authenticatedFetch(`${BACKEND_URL}/api/categorization/plaid-taxonomy`);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || 'Failed to fetch Plaid categories');
  }
  const data = await response.json();
  return data.categories || [];
}

async function apiCreateBill(billData) {
  const response = await authenticatedFetch(`${BACKEND_URL}/api/bills/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(billData)
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw _billApiError(errorData, 'Failed to create bill');
  }
  return response.json();
}

async function apiUpdateBill(billId, billData) {
  const response = await authenticatedFetch(`${BACKEND_URL}/api/bills/${billId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(billData)
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw _billApiError(errorData, 'Failed to update bill');
  }
  return response.json();
}

async function apiDeleteBill(billId) {
  const response = await authenticatedFetch(`${BACKEND_URL}/api/bills/${billId}`, {
    method: 'DELETE'
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || 'Failed to delete bill');
  }
  return response.json();
}

async function apiToggleBill(billId) {
  const response = await authenticatedFetch(`${BACKEND_URL}/api/bills/${billId}/toggle`, {
    method: 'PATCH'
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw _billApiError(errorData, 'Failed to toggle bill');
  }
  return response.json();
}
