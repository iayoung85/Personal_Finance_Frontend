/**
 * Decide which balance data a finished sync made stale.
 *
 * @param {Object} syncData The sync response (added_count, modified_count,
 *   removed_count, trending_changed, affected_account_ids).
 * @param {string} selectedAccountMode 'single' or 'all'.
 * @param {string|null} selectedAccountId The selected account in single mode.
 * @returns {{evictAccountIds: string[], clearAll: boolean, refetchSelected: boolean, reloadAccounts: boolean}}
 */
function balanceRefreshAfterSync(syncData, selectedAccountMode, selectedAccountId) {
  const data = syncData || {};
  const totalChanges = (data.added_count || 0) + (data.modified_count || 0) + (data.removed_count || 0);
  const trendingChanged = data.trending_changed === true;
  const affected = Array.isArray(data.affected_account_ids) ? data.affected_account_ids : [];

  if (totalChanges === 0 && !trendingChanged) {
    return { evictAccountIds: [], clearAll: false, refetchSelected: false, reloadAccounts: false };
  }

  // The sync response does not name the investment accounts whose trending
  // rows were recalculated, so every cached history is suspect.
  const clearAll = trendingChanged;
  const selectedIsAffected = !!selectedAccountId
    && (clearAll || affected.includes(selectedAccountId));
  return {
    evictAccountIds: clearAll ? [] : affected.slice(),
    clearAll: clearAll,
    refetchSelected: selectedAccountMode === 'single' && selectedIsAffected,
    reloadAccounts: true,
  };
}

/**
 * Decide the next step of refreshing one account's rows.
 *
 * The page holds only the accounts `GET /api/accounts` lists, and that list
 * leaves archived accounts out. An account the page does not hold may be one
 * created since the last load, so the accounts are reloaded once; if it is
 * still absent it is archived (or gone), and its rows are never asked for,
 * since they belong in no view of the user's.
 *
 * @param {Array<{account_id: string}>} heldAccounts The page's accounts.
 * @param {string|null} accountId The account to refresh; falsy means all.
 * @param {boolean} accountsReloaded True once the accounts were reloaded for this refresh.
 * @returns {'full'|'fetch'|'reload'|'skip'} full: fetch every row; fetch:
 *   fetch this account's rows; reload: reload the accounts, then ask again;
 *   skip: leave this account alone.
 */
function accountRefreshStep(heldAccounts, accountId, accountsReloaded) {
  if (!accountId) return 'full';
  const held = Array.isArray(heldAccounts)
    && heldAccounts.some(account => account && account.account_id === accountId);
  if (held) return 'fetch';
  return accountsReloaded ? 'skip' : 'reload';
}
