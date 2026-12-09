// ============================================================
// investments/utils.js — Pure utility/formatting helpers
// No DOM manipulation, no network calls, no side effects.
// ============================================================

function formatCurrency(amount) {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—';
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);
}

function formatCompactCurrency(amount) {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0
  }).format(amount);
}

function formatDateTime(isoString) {
  if (!isoString) return 'Never';
  return new Date(isoString).toLocaleString();
}

function formatPercent(value, decimals = 1) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toFixed(decimals) + '%';
}

/**
 * Price fallback helper: prefer security prices; fall back to holding-level
 * prices or compute implied price from institution_value / quantity.
 */
function derivePrice(security, holding) {
  const candidates = [
    security.close_price,
    security.price,
    security.institution_price,
    holding.institution_price,
    holding.price
  ];
  let price = candidates.find(value => value !== null && value !== undefined && Number.isFinite(value) && value > 0);
  if (!price && holding.institution_value && holding.quantity) {
    price = holding.quantity !== 0 ? (holding.institution_value / holding.quantity) : 0;
  }
  return price || 0;
}

/**
 * Cost basis and gain of one combined row, totaled over its lots.
 *
 * A lot with no cost basis has no gain, so it adds to neither total: the
 * row's gain is always the sum of the gains its lots show. Subtracting the
 * known cost basis from the row's full value would count every lot with no
 * basis as pure gain. The totals are partial when some lots have a basis
 * and a lot that holds value does not.
 *
 * @param {Array<{value: number, cost_basis: (number|null)}>} lots
 * @returns {{costBasis: (number|null), gainLoss: (number|null), lotCount: number, lotsWithoutBasis: number, isPartial: boolean}}
 *   costBasis and gainLoss are null when no lot has a cost basis.
 */
function summarizeLotGains(lots) {
  let costBasis = null;
  let gainLoss = null;
  let lotsWithoutBasis = 0;

  lots.forEach(lot => {
    const lotValue = Number.isFinite(lot.value) ? lot.value : 0;
    if (lot.cost_basis === null || lot.cost_basis === undefined || !Number.isFinite(lot.cost_basis)) {
      if (lotValue !== 0) lotsWithoutBasis += 1;
      return;
    }
    costBasis = (costBasis || 0) + lot.cost_basis;
    gainLoss = (gainLoss || 0) + (lotValue - lot.cost_basis);
  });

  return {
    costBasis: costBasis,
    gainLoss: gainLoss,
    lotCount: lots.length,
    lotsWithoutBasis: lotsWithoutBasis,
    isPartial: costBasis !== null && lotsWithoutBasis > 0
  };
}

/**
 * The sentence a partial combined row shows on hover, or '' when its totals cover every lot.
 *
 * @param {{isPartial: boolean, lotCount: number, lotsWithoutBasis: number}} summary
 *   From summarizeLotGains.
 * @returns {string}
 */
function partialBasisNote(summary) {
  if (!summary || !summary.isPartial) return '';
  const missing = summary.lotsWithoutBasis;
  const subject = missing === 1 ? '1 lot has' : `${missing} lots have`;
  const covered = summary.lotCount - missing;
  const rest = covered === 1 ? 'the 1 lot that has one' : `the ${covered} lots that have one`;
  return `${subject} no cost basis. Cost basis and gain cover ${rest}.`;
}

function csvEscape(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\n]/.test(str)) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

/**
 * Build a human-readable display name for an investment account.
 * Custom name takes priority.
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

  const institution = account.institution_name || '';
  const accountName = account.account_name || 'Unknown Account';
  let nameWithMask = accountName;
  if (mask && !accountName.includes(mask)) {
    nameWithMask = `${accountName} (${mask})`;
  }
  return institution ? `${institution} - ${nameWithMask}` : nameWithMask;
}

/**
 * Look up a security object by its security_id from the global securitiesData array.
 */
function getSecurityById(securityId) {
  return securitiesData.find(sec => sec.security_id === securityId);
}

/**
 * Create a mapping from internal account_id to plaid_account_id
 * for matching selections against holdings data.
 */
function buildAccountIdToPlaidIdMap() {
  const mapping = {};
  investmentAccounts.forEach(acc => {
    mapping[acc.account_id] = acc.plaid_account_id;
  });
  return mapping;
}

/**
 * Get the set of plaid account IDs that correspond to currently selected accounts.
 * Also includes app account_ids for offline/CSV accounts (which use account_id
 * as the blob identifier instead of plaid_account_id).
 */
function getSelectedPlaidAccountIds() {
  const accountIds = getSelectedAccountIds();
  const mapping = buildAccountIdToPlaidIdMap();
  const plaidIds = accountIds.map(id => mapping[id]).filter(Boolean);

  // Offline/CSV accounts use app account_id in the blob — include those directly
  accountIds.forEach(id => {
    const acc = investmentAccounts.find(a => a.account_id === id);
    if (acc && !acc.plaid_account_id) plaidIds.push(id);
  });

  return plaidIds;
}

/**
 * Returns array of selected internal account_ids.
 */
function getSelectedAccountIds() {
  return Array.from(selectedAccountIds);
}

/**
 * Trigger a file download in the browser from a string.
 */
function downloadAsFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Why a holdings CSV cannot be imported because of a closed account, in
 * the API's own words when it gave them. A closed account has no holdings
 * and takes no file, so a file that names one is refused whole.
 *
 * @param {{refusal?: {error?: string}|null, closed_accounts?: Array<string>}|null} preview
 *   The body of POST /api/investments/csv-preview.
 * @returns {string} '' when no closed account stands in the way.
 */
function csvClosedAccountRefusal(preview) {
  if (!preview) return '';
  if (preview.refusal && preview.refusal.error) return preview.refusal.error;
  const closedNames = Array.isArray(preview.closed_accounts) ? preview.closed_accounts : [];
  if (closedNames.length === 0) return '';
  if (closedNames.length === 1) {
    return `${closedNames[0]} is closed, so its holdings cannot be imported. Reopen it first.`;
  }
  return `${closedNames.join(', ')} are closed, so their holdings cannot be imported. Reopen them first.`;
}

/**
 * The sentences the API sends when a holdings file lacks a column the
 * import stores something from, such as cost basis. They warn and do not
 * stop the import: account values need none of those columns.
 *
 * @param {{column_warnings?: Array<string>}|null} body
 *   The body of POST /api/investments/csv-preview or csv-import.
 * @returns {Array<string>} Empty when the file has every column.
 */
function csvColumnWarnings(body) {
  if (!body || !Array.isArray(body.column_warnings)) return [];
  return body.column_warnings.filter(sentence => typeof sentence === 'string' && sentence !== '');
}
