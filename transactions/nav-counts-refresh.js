// ============================================================
// transactions/nav-counts-refresh.js — Keep the sidebar badge current
// The nav reads its catch-all count once per page load. An edit made on
// this page can move rows in or out of that category, so a successful write
// asks the nav to read the count again, once for a whole burst of writes.
// Depends on shared/trailing-debounce.js and nav-sidebar.js.
// ============================================================

/** Quiet time after the last write before the count is read again. */
const NAV_COUNTS_REFRESH_DELAY_MS = 500;

// Writes under these paths can change a row's category or which rows exist.
const NAV_COUNTS_WRITE_PATH_PREFIXES = [
  '/api/transactions/',
  '/api/categorization/',
  '/api/bills/',
  '/api/accounts/',
];

// Requests under those paths that send data but change nothing. The sync
// is left to autoSyncAndLoadTransactions, which knows whether it brought rows.
const NAV_COUNTS_NON_ROW_PATHS = [
  '/api/transactions/sync_transactions',
  '/api/transactions/import/analyze',
  '/api/transactions/bulk-edit/preflight',
  '/api/transactions/transaction_viewer_settings',
];

/**
 * True when a finished request may have changed the catch-all count.
 *
 * @param {string} method HTTP method of the request.
 * @param {string} url Request URL.
 * @param {number} status HTTP status of the response.
 * @returns {boolean}
 */
function writeMayChangeNavCounts(method, url, status) {
  if (status < 200 || status >= 300) return false;
  const verb = String(method || 'GET').toUpperCase();
  if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') return false;

  const urlText = String(url || '');
  const apiStart = urlText.indexOf('/api/');
  if (apiStart < 0) return false;
  const path = urlText.slice(apiStart).split('?')[0];

  if (NAV_COUNTS_NON_ROW_PATHS.some(prefix => path.startsWith(prefix))) return false;
  return NAV_COUNTS_WRITE_PATH_PREFIXES.some(prefix => path.startsWith(prefix));
}

/**
 * Ask the nav to read its counts again, half a second after the last ask.
 * A failed read is silent, as the first load is.
 */
const scheduleNavCountsRefresh = createTrailingDebounce(function() {
  if (typeof refreshNavCounts !== 'function') return;
  refreshNavCounts().catch(function() {});
}, NAV_COUNTS_REFRESH_DELAY_MS);

/**
 * Called for every API response on this page; schedules a refresh when the
 * request was a write that may have moved rows between categories.
 *
 * @param {string} method
 * @param {string} url
 * @param {number} status
 */
function noteNavCountsAfterWrite(method, url, status) {
  if (writeMayChangeNavCounts(method, url, status)) scheduleNavCountsRefresh();
}
