// ============================================================
// index/connections-rules.js — What the dashboard's connections
// list and account-matching modal show, as pure functions.
//
// Which banks are listed and in which group, which matching
// candidates are marked or disabled, when the matching modal comes
// up by itself, what the saved matching draft keeps, and what the
// Disconnect prompt offers. Every flag read here (is_archived,
// matching_pending, connection_status) is the API's; this file only
// sorts and words them. No DOM access, so node tests can load it.
// ============================================================

const MATCHING_CREATE_NEW = '__create_new__';
const MATCHING_SHAPE_RELINK = 'relink';
const MATCHING_SHAPE_UPDATE = 'update';
const MATCHING_BLOCKED_REASON = 'Archive this account first';

const _DASHBOARD_UNCONNECTED_STATUSES = ['converted', 'manual'];

const _HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * Text made safe to put in HTML, inside an element or an attribute value.
 * @param {*} value
 * @returns {string}
 */
function escapeHtmlText(value) {
  return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, character => _HTML_ESCAPES[character]);
}

/**
 * The name the dashboard shows for a bank.
 * @param {Object} bank
 * @returns {string}
 */
function bankDisplayName(bank) {
  return (bank && (bank.custom_name || bank.bank_name)) || 'Unknown Bank';
}

// ── Which banks the list shows ───────────────────────────────

/**
 * Whether a bank still has a Plaid connection, and so a monthly fee.
 * A disconnect clears plaid_item_id and sets the status to converted.
 * @param {Object} bank A bank from GET /api/accounts/banks.
 * @returns {boolean}
 */
function isConnectedBank(bank) {
  if (!bank || !bank.plaid_item_id) return false;
  return !_DASHBOARD_UNCONNECTED_STATUSES.includes(bank.connection_status);
}

/**
 * Split the banks response (fetched with include_archived=true) into the
 * user's own banks and the connected archived ones.
 *
 * Own banks lose their archived accounts, and account_count is recounted
 * without them, which is exactly what the response without
 * include_archived carries. An archived bank is listed only while it is
 * connected; one with no connection costs nothing and is managed from
 * the Accounts page.
 * @param {Array<Object>} banks
 * @returns {{ownBanks: Array<Object>, archivedConnections: Array<Object>}}
 */
function dashboardBankGroups(banks) {
  const ownBanks = [];
  const archivedConnections = [];
  (banks || []).forEach(bank => {
    if (bank.is_archived) {
      if (isConnectedBank(bank)) archivedConnections.push(bank);
      return;
    }
    const ownAccounts = (bank.accounts || []).filter(account => !account.is_archived);
    ownBanks.push({ ...bank, accounts: ownAccounts, account_count: ownAccounts.length });
  });
  return { ownBanks, archivedConnections };
}

/**
 * Every account the banks response names, archived ones included, by id:
 * what the matching modal shows about a candidate right now.
 * @param {Array<Object>} banks The full response, before dashboardBankGroups.
 * @returns {Object<string, Object>} account_id → current account fields.
 */
function bankAccountStates(banks) {
  const states = {};
  (banks || []).forEach(bank => {
    (bank.accounts || []).forEach(account => {
      states[account.account_id] = {
        is_archived: Boolean(account.is_archived),
        account_name: account.account_name,
        custom_name: account.custom_name,
        account_category: account.account_category,
        account_subcategory: account.account_subcategory,
        mask: account.mask,
        current_balance: account.current_balance,
        bank_name: bank.bank_name,
      };
    });
  });
  return states;
}

// ── When the matching modal comes up by itself ───────────────

// What to do about one bank's pending match. 'show-fresh', 'show-draft' and
// 'show-server' open the modal; 'fetch' asks GET pending-account-matching
// first; 'auto-skip' finishes a relink the server says has nothing left to
// match; 'ask-skip' tells the user this browser lost the question and
// offers Skip matching; 'wait' leaves the line reading "Account matching is
// waiting"; 'none' means there is no pending match.
const MATCHING_STEP_SHOW_FRESH = 'show-fresh';
const MATCHING_STEP_SHOW_DRAFT = 'show-draft';
const MATCHING_STEP_SHOW_SERVER = 'show-server';
const MATCHING_STEP_FETCH = 'fetch';
const MATCHING_STEP_AUTO_SKIP = 'auto-skip';
const MATCHING_STEP_ASK_SKIP = 'ask-skip';
const MATCHING_STEP_WAIT = 'wait';
const MATCHING_STEP_NONE = 'none';

const _MATCHING_OPENING_STEPS = [MATCHING_STEP_SHOW_FRESH, MATCHING_STEP_SHOW_DRAFT, MATCHING_STEP_FETCH];

/**
 * Which kind of question a bank's pending match is, from the bank alone.
 *
 * A relink sets the bank to relink_pending in the same write that sets
 * matching_pending, and keeps it there until the match is answered; the
 * server can ask that question again. An update-mode refresh runs on a
 * linked bank and leaves it linked; that question exists only in the
 * answer the refresh returned, so a browser that did not keep it cannot
 * get it back.
 * @param {Object} bank
 * @returns {string} MATCHING_SHAPE_RELINK or MATCHING_SHAPE_UPDATE.
 */
function matchingKindForBank(bank) {
  return bank && bank.connection_status === 'relink_pending' ? MATCHING_SHAPE_RELINK : MATCHING_SHAPE_UPDATE;
}

/**
 * The next step for one bank's pending match.
 *
 * No match is finished without the user choosing, except a relink the
 * server says has nothing left to match: skipping that only clears the
 * flag and lets the relink finish. An update-mode match this browser holds
 * no question for is never skipped by itself; the user is asked.
 * @param {Object} options
 * @param {Object|null} options.bank The listed bank, or null when it is gone.
 * @param {boolean} options.deferred The user pressed Decide later for it.
 * @param {boolean} options.requestedByUser Finish matching was pressed.
 * @param {boolean} options.hasFreshPayload The server's question just arrived and is in memory.
 * @param {boolean} options.hasSavedQuestion This user's draft keeps the question.
 * @param {Object} [options.serverAnswer] GET pending-account-matching's answer, once fetched.
 * @returns {string} One of the MATCHING_STEP_ values.
 */
function pendingMatchingStep({ bank, deferred, requestedByUser, hasFreshPayload, hasSavedQuestion, serverAnswer }) {
  if (!bank || !bank.matching_pending) return MATCHING_STEP_NONE;
  if (deferred && !requestedByUser) return MATCHING_STEP_WAIT;
  if (hasFreshPayload) return MATCHING_STEP_SHOW_FRESH;
  if (hasSavedQuestion) return MATCHING_STEP_SHOW_DRAFT;

  if (matchingKindForBank(bank) === MATCHING_SHAPE_UPDATE) {
    return requestedByUser ? MATCHING_STEP_ASK_SKIP : MATCHING_STEP_WAIT;
  }
  if (serverAnswer === undefined) return MATCHING_STEP_FETCH;
  return serverAnswer && serverAnswer.needed ? MATCHING_STEP_SHOW_SERVER : MATCHING_STEP_AUTO_SKIP;
}

/**
 * On a load, the one bank whose pending match to act on, and how.
 *
 * Finish matching names its bank, which is acted on even if deferred. On
 * any other load, a bank whose question just arrived goes first, then the
 * first listed bank that is not waiting. Nothing is acted on while the
 * modal is already open.
 * @param {Object} options
 * @param {Array<Object>} options.banks Every listed bank, archived connections included.
 * @param {Array<string>} options.deferredBankIds
 * @param {Array<string>} options.savedQuestionBankIds Banks this user's drafts keep a question for.
 * @param {Array<string>} options.freshBankIds Banks whose question is in memory.
 * @param {boolean} options.modalOpen
 * @param {string|null} [options.requestedBankId] The bank Finish matching was pressed for.
 * @returns {{bankId: string, bank: Object|null, step: string}|null}
 */
function planMatchingOnLoad({ banks, deferredBankIds, savedQuestionBankIds, freshBankIds, modalOpen, requestedBankId }) {
  if (modalOpen) return null;
  const listedBanks = banks || [];
  const deferred = new Set(deferredBankIds || []);
  const savedQuestions = new Set(savedQuestionBankIds || []);
  const fresh = new Set(freshBankIds || []);

  const stepFor = (bank, requestedByUser) => pendingMatchingStep({
    bank,
    deferred: deferred.has(bank.bank_id),
    requestedByUser,
    hasFreshPayload: fresh.has(bank.bank_id),
    hasSavedQuestion: savedQuestions.has(bank.bank_id),
  });

  if (requestedBankId) {
    const requestedBank = listedBanks.find(bank => bank.bank_id === requestedBankId) || null;
    if (!requestedBank) return { bankId: requestedBankId, bank: null, step: MATCHING_STEP_NONE };
    return { bankId: requestedBankId, bank: requestedBank, step: stepFor(requestedBank, true) };
  }

  const ordered = listedBanks.filter(bank => fresh.has(bank.bank_id))
    .concat(listedBanks.filter(bank => !fresh.has(bank.bank_id)));
  for (const bank of ordered) {
    const step = stepFor(bank, false);
    if (_MATCHING_OPENING_STEPS.includes(step)) return { bankId: bank.bank_id, bank, step };
  }
  return null;
}

/**
 * Whether a bank's pending flag is only what a canceled Refresh left.
 *
 * Asking for an update-mode link sets matching_pending before Plaid Link
 * opens, on a bank with manual or converted accounts. When the user then
 * closes Link, no refresh runs, so no question exists anywhere, and new
 * transactions would wait behind the flag. Skipping it is what the server
 * does itself when a refresh finds nothing to match. Only a flag this
 * browser saw appear during that click counts.
 * @param {{bank: Object|null, wasPendingBefore: boolean, hasSavedQuestion: boolean}} options
 * @returns {boolean}
 */
function isCanceledRefreshLeftover({ bank, wasPendingBefore, hasSavedQuestion }) {
  if (!bank || !bank.matching_pending || wasPendingBefore || hasSavedQuestion) return false;
  return matchingKindForBank(bank) === MATCHING_SHAPE_UPDATE;
}

/**
 * The banks whose drafts keep an update-mode question.
 * @param {Object<string, Object>} drafts bank_id → draft, this user's only.
 * @returns {Array<string>}
 */
function banksWithSavedQuestion(drafts) {
  return Object.keys(drafts || {}).filter(bankId => {
    const draft = drafts[bankId];
    return Boolean(draft && draft.shape === MATCHING_SHAPE_UPDATE && draft.updatePayload);
  });
}

/**
 * The deferred bank ids still worth remembering: a bank whose match is
 * finished, or that is no longer listed, drops out, so a later match on
 * it comes up by itself again.
 * @param {Array<string>} deferredBankIds
 * @param {Array<Object>} banks Every listed bank.
 * @returns {Array<string>}
 */
function pruneDeferredMatching(deferredBankIds, banks) {
  const stillPending = new Set((banks || []).filter(bank => bank.matching_pending).map(bank => bank.bank_id));
  return (deferredBankIds || []).filter(bankId => stillPending.has(bankId));
}

/**
 * Whether a bank's line says its account matching is waiting.
 * @param {Object} bank
 * @returns {boolean}
 */
function isMatchingWaiting(bank) {
  return Boolean(bank && bank.matching_pending);
}

// ── The matching payload ─────────────────────────────────────

/**
 * Turn either matching payload into the modal's one shape.
 *
 * The relink payload (existing_candidates, plaid_candidates) carries no
 * archive flag, so each account's flag comes from the banks response the
 * page just loaded. The update-mode payload (plaid_rows,
 * existing_accounts) carries its own.
 * @param {Object} pendingMatching The server's pending_account_matching.
 * @param {Object<string, Object>} accountStates From bankAccountStates.
 * @returns {{shape: string, plaid_rows: Array, existing_accounts: Array,
 *   orphaned_account_ids: Array<string>, suggested_matches: Object, transactions_billed: boolean}}
 */
function normalizeMatchingPayload(pendingMatching, accountStates) {
  const payload = pendingMatching || {};
  const states = accountStates || {};
  const archivedFlag = (accountId, fallback) => {
    const state = states[accountId];
    return state ? state.is_archived : Boolean(fallback);
  };

  if (!payload.plaid_rows && payload.existing_candidates) {
    const existingCandidates = payload.existing_candidates || [];
    return {
      shape: MATCHING_SHAPE_RELINK,
      plaid_rows: (payload.plaid_candidates || []).map(candidate => ({
        plaid_account_id: candidate.plaid_account_id || candidate.account_id,
        app_account_id: candidate.account_id,
        plaid_name: candidate.plaid_name || candidate.account_name,
        plaid_mask: candidate.plaid_mask,
        plaid_type: candidate.plaid_type,
        plaid_subtype: candidate.plaid_subtype,
        current_balance: candidate.current_balance,
        match_status: 'new',
        match_method: null,
        suggested_existing_id: null,
        is_archived: archivedFlag(candidate.account_id, candidate.is_archived),
      })),
      existing_accounts: existingCandidates.map(candidate => ({
        ...candidate,
        mask: candidate.mask || null,
        is_archived: archivedFlag(candidate.account_id, candidate.is_archived),
      })),
      orphaned_account_ids: existingCandidates.map(candidate => candidate.account_id),
      suggested_matches: {},
      transactions_billed: Boolean(payload.transactions_billed),
    };
  }

  return {
    shape: MATCHING_SHAPE_UPDATE,
    plaid_rows: (payload.plaid_rows || []).map(row => ({ ...row, is_archived: Boolean(row.is_archived) })),
    existing_accounts: (payload.existing_accounts || []).map(account => ({
      ...account,
      is_archived: Boolean(account.is_archived),
    })),
    orphaned_account_ids: [...(payload.orphaned_account_ids || [])],
    suggested_matches: { ...(payload.suggested_matches || {}) },
    transactions_billed: Boolean(payload.transactions_billed),
  };
}

/**
 * Bring a saved update-mode payload up to the server's current state.
 *
 * The server cannot rebuild an update-mode question once it is asked, so
 * the draft keeps the question itself; everything the banks response
 * still says about each account (its archive flag, names, balance) is
 * taken from that response. A candidate the response no longer names
 * (deleted, or merged away) is dropped.
 * @param {Object} savedPayload The update-mode payload kept in the draft.
 * @param {Object<string, Object>} accountStates From bankAccountStates.
 * @returns {Object} A normalized payload, as normalizeMatchingPayload returns.
 */
function refreshSavedUpdatePayload(savedPayload, accountStates) {
  const states = accountStates || {};
  const normalized = normalizeMatchingPayload(savedPayload, states);
  normalized.plaid_rows = normalized.plaid_rows.map(row => {
    const state = row.app_account_id ? states[row.app_account_id] : null;
    return state ? { ...row, is_archived: state.is_archived } : row;
  });
  normalized.existing_accounts = normalized.existing_accounts
    .filter(account => Boolean(states[account.account_id]))
    .map(account => {
      const state = states[account.account_id];
      return {
        ...account,
        is_archived: state.is_archived,
        account_name: state.account_name,
        custom_name: state.custom_name,
        account_category: state.account_category,
        account_subcategory: state.account_subcategory,
        mask: state.mask,
        current_balance: state.current_balance,
        bank_name: state.bank_name || account.bank_name,
      };
    });
  const stillNamed = new Set(normalized.existing_accounts.map(account => account.account_id));
  normalized.orphaned_account_ids = normalized.orphaned_account_ids.filter(accountId => stillNamed.has(accountId));
  return normalized;
}

// ── The candidates one Plaid row offers ──────────────────────

function _matchingMoneyText(value) {
  const numericValue = Number.parseFloat(value) || 0;
  return numericValue.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
}

/**
 * The dropdown entries for one Plaid row: every candidate, in the
 * server's order, with its label, its Archived mark, and whether the
 * server would refuse the pick.
 *
 * The server refuses to merge an account that is not archived onto an
 * archived one (merge_would_archive). Such a candidate is still listed,
 * disabled, with what to do about it.
 * @param {Object} plaidRow A normalized Plaid row.
 * @param {Array<Object>} existingAccounts Normalized candidates.
 * @param {Array<string>|Set<string>} orphanedAccountIds
 * @returns {Array<{accountId: string, text: string, isCrossBank: boolean,
 *   isArchived: boolean, blocked: boolean, blockedReason: string|null}>}
 */
function matchingCandidateOptions(plaidRow, existingAccounts, orphanedAccountIds) {
  const orphans = new Set(orphanedAccountIds || []);
  const rowIsArchived = Boolean(plaidRow && plaidRow.is_archived);
  return (existingAccounts || []).map(candidate => {
    const label = candidate.custom_name || candidate.account_name || 'Unknown';
    const mask = candidate.mask ? ` (••${candidate.mask})` : '';
    const category = [candidate.account_category, candidate.account_subcategory].filter(Boolean).join('/');
    const balance = _matchingMoneyText(candidate.current_balance);
    const isArchived = Boolean(candidate.is_archived);
    const blocked = rowIsArchived && !isArchived;
    const isCrossBank = Boolean(candidate.is_cross_bank);

    let text = isCrossBank
      ? `⚠️ ${label}${mask} — ${category} — ${balance} [from: ${candidate.bank_name || 'Other Bank'}]`
      : `${label}${mask} — ${category} — ${balance}${orphans.has(candidate.account_id) ? ' [orphaned]' : ''}`;
    if (isArchived) text += ' [Archived]';
    if (blocked) text += ` — ${MATCHING_BLOCKED_REASON}`;

    return {
      accountId: candidate.account_id,
      text,
      isCrossBank,
      isArchived,
      blocked,
      blockedReason: blocked ? MATCHING_BLOCKED_REASON : null,
    };
  });
}

// ── The saved draft ──────────────────────────────────────────

/**
 * What the draft keeps for one bank's match.
 *
 * Picks always: the server cannot give them back. The question itself
 * only for update mode, which the server cannot rebuild; a relink
 * question is asked again from GET pending-account-matching.
 * @param {{bankName: string, payload: Object, picks: Object<string, string>, savedAt?: number}} options
 *   payload is a normalized payload.
 * @returns {Object}
 */
function matchingDraftForSave({ bankName, payload, picks, savedAt }) {
  const draft = {
    bankName: bankName || '',
    shape: payload && payload.shape === MATCHING_SHAPE_UPDATE ? MATCHING_SHAPE_UPDATE : MATCHING_SHAPE_RELINK,
    picks: { ...(picks || {}) },
    savedAt: savedAt || Date.now(),
  };
  if (draft.shape === MATCHING_SHAPE_UPDATE) {
    draft.updatePayload = {
      plaid_rows: payload.plaid_rows,
      existing_accounts: payload.existing_accounts,
      orphaned_account_ids: payload.orphaned_account_ids,
      suggested_matches: payload.suggested_matches,
      transactions_billed: payload.transactions_billed,
    };
  }
  return draft;
}

/**
 * Drop the drafts of banks whose match is no longer pending.
 * @param {Object<string, Object>} drafts bank_id → draft.
 * @param {Array<Object>} banks Every listed bank.
 * @returns {Object<string, Object>}
 */
function pruneMatchingDrafts(drafts, banks) {
  const stillPending = new Set((banks || []).filter(bank => bank.matching_pending).map(bank => bank.bank_id));
  const kept = {};
  Object.keys(drafts || {}).forEach(bankId => {
    if (stillPending.has(bankId)) kept[bankId] = drafts[bankId];
  });
  return kept;
}

/**
 * The pick to put back in a row's dropdown, or null to use the
 * suggestion. A saved pick whose candidate is gone, or is now disabled
 * because the account was archived or unarchived since, is not restored.
 * @param {string|undefined} savedPick
 * @param {Array<{accountId: string, blocked: boolean}>} options From matchingCandidateOptions.
 * @returns {string|null}
 */
function pickToRestore(savedPick, options) {
  if (!savedPick) return null;
  if (savedPick === MATCHING_CREATE_NEW) return savedPick;
  const option = (options || []).find(entry => entry.accountId === savedPick);
  return option && !option.blocked ? savedPick : null;
}

/**
 * The suggested pick for a row, unless the server's suggestion is one
 * the modal shows disabled.
 * @param {Object} plaidRow
 * @param {Object<string, string>} suggestedMatches
 * @param {Array<{accountId: string, blocked: boolean}>} options
 * @returns {string|null}
 */
function suggestedPickFor(plaidRow, suggestedMatches, options) {
  const suggestedId = plaidRow.suggested_existing_id || (suggestedMatches || {})[plaidRow.plaid_account_id] || '';
  if (!suggestedId) return null;
  const option = (options || []).find(entry => entry.accountId === suggestedId);
  return option && !option.blocked ? suggestedId : null;
}

// ── A refused confirm ────────────────────────────────────────

/**
 * What the modal shows when the server refuses Confirm Matches: the
 * server's sentence, and where the user goes to fix it.
 * @param {Object|null} refusal The 400 body: {error, reason, ...}.
 * @returns {{sentence: string, links: Array<{href: string, label: string}>}|null}
 */
function matchingRefusalView(refusal) {
  if (!refusal || !refusal.error) return null;
  const links = [];
  if (refusal.reason === 'merge_would_archive' || refusal.reason === 'active_bills') {
    links.push({ href: 'accounts.html', label: 'Open the Accounts page' });
  }
  if (refusal.reason === 'active_bills') {
    links.push({ href: 'bills.html', label: 'Open the Bills page' });
  }
  return { sentence: refusal.error, links };
}

// ── The lines the list draws ─────────────────────────────────

const _BROKEN_ITEM_STATUSES = ['error', 'needs_update', 'permission_revoked'];

/**
 * The buttons and notes on one bank's line, in order. Each button names an
 * action the list's one click listener runs for the line's bank, so no
 * bank name or id is ever written into a handler.
 * @param {Object} bank A listed bank.
 * @param {{archived?: boolean, canRetry?: boolean}} [options]
 *   archived: the bank is in the Archived group, which keeps only what
 *   looks after the connection. canRetry: a pending sync has waited long
 *   enough to offer Retry Sync.
 * @returns {Array<{action?: string, label?: string, title: string, className?: string, info?: string}>}
 */
function bankLineButtons(bank, { archived = false, canRetry = true } = {}) {
  const status = bank.connection_status;
  const buttons = [];

  if (isMatchingWaiting(bank)) {
    buttons.push({
      action: 'finish-matching', className: 'bank-btn-finish-matching', label: 'Finish matching',
      title: 'Answer the account-matching question for this bank',
    });
  }

  if (status === 'relink_pending') {
    buttons.push({ info: '⏳ Awaiting history from Plaid...', title: 'Waiting for Plaid to deliver complete transaction history' });
    if (canRetry) {
      buttons.push({
        action: 'retry-relink', className: 'bank-btn-retry', label: '🔄 Retry Sync',
        title: 'Retry syncing if relink appears stuck',
      });
    }
  } else if (status === 'pending_initial_sync') {
    buttons.push({
      info: '⏳ Initial sync in progress... may take up to 5 minutes',
      title: 'Initial sync in progress, bank will be linked once complete',
    });
    if (canRetry) {
      buttons.push({
        action: 'retry-initial-sync', className: 'bank-btn-retry', label: '🔄 Retry Sync',
        title: 'Retry initial sync if it takes longer than 5 minutes',
      });
    }
  } else if (status === 'linked') {
    const isBroken = _BROKEN_ITEM_STATUSES.includes(bank.plaid_item_status);
    buttons.push({
      action: 'refresh',
      className: 'bank-btn-refresh',
      label: isBroken ? '🔧 Fix Connection' : '🔄 Refresh',
      title: isBroken ? 'Fix broken connection (re-authenticate with your bank)' : 'Refresh bank connection',
    });

    // Why: turning on another billed product is for a bank of your own.
    if (!archived) {
      const billedProducts = bank.billed_products || [];
      const availableProducts = bank.available_products || [];
      const accounts = bank.accounts || [];
      // Transaction activation needs depository/credit accounts already linked;
      // investment-only connections have nothing to sync transactions for.
      const hasTransactionEligibleAccounts = accounts.some(
        account => account.account_category === 'depository' || account.account_category === 'credit',
      );
      const hasInvestmentAccounts = accounts.some(
        account => (account.account_category || '').toLowerCase() === 'investment',
      );
      if (!billedProducts.includes('transactions') && hasTransactionEligibleAccounts && availableProducts.includes('transactions')) {
        buttons.push({
          action: 'activate-transactions', className: 'bank-btn-activate', label: '📊 Activate Transactions',
          title: 'Activate the transactions product for this bank (Plaid billing applies)',
        });
      }
      if (!billedProducts.includes('investments') && hasInvestmentAccounts && availableProducts.includes('investments')) {
        buttons.push({
          action: 'activate-investments', className: 'bank-btn-activate', label: '📈 Activate Investments',
          title: 'Activate the investments product for this bank (Plaid billing applies)',
        });
      }
    }
  } else if ((status === 'converted' || status === 'manual') && !archived) {
    // Any converted or manual bank can be (re-)linked via Plaid.
    const isConverted = status === 'converted';
    buttons.push({
      action: 'relink',
      className: 'bank-btn-relink',
      label: isConverted ? '🔗 Relink' : '🔗 Link to Plaid',
      title: isConverted ? 'Reconnect to Plaid' : 'Connect this bank to Plaid for automatic syncing',
    });
  }

  buttons.push({ action: 'disconnect', className: 'bank-btn-disconnect', label: 'Disconnect', title: 'Disconnect options' });
  return buttons;
}

/**
 * The HTML for a line's buttons and notes.
 * @param {Object} bank
 * @param {Array<Object>} buttons From bankLineButtons.
 * @returns {string}
 */
function bankButtonsHtml(bank, buttons) {
  const bankIdAttribute = escapeHtmlText(bank.bank_id);
  return (buttons || []).map(entry => {
    if (entry.info) {
      return `<span class="bank-btn-info" title="${escapeHtmlText(entry.title)}">${escapeHtmlText(entry.info)}</span>`;
    }
    return `<button type="button" class="bank-btn ${escapeHtmlText(entry.className)}" title="${escapeHtmlText(entry.title)}" `
      + `data-bank-action="${escapeHtmlText(entry.action)}" data-bank-id="${bankIdAttribute}">${escapeHtmlText(entry.label)}</button>`;
  }).join('');
}

/**
 * The sentence shown when Finish matching finds this browser has no copy
 * of an update-mode question.
 * @param {Object} bank
 * @returns {string}
 */
function lostMatchingQuestionText(bank) {
  return `This browser no longer has the question for ${bankDisplayName(bank)}. Open the dashboard in the browser `
    + "where you pressed Decide later, or skip matching: the bank's new accounts are then kept as separate accounts.";
}

/**
 * The waiting line, and, once Finish matching found no question here, the
 * sentence with its Skip matching button.
 * @param {Object} bank
 * @param {boolean} questionLost
 * @returns {string}
 */
function matchingWaitingHtml(bank, questionLost) {
  if (!isMatchingWaiting(bank)) return '';
  const waiting = '<span class="bank-matching-waiting">Account matching is waiting</span>';
  if (!questionLost) return waiting;
  return `${waiting}<div class="bank-matching-lost" role="status">`
    + `<span>${escapeHtmlText(lostMatchingQuestionText(bank))}</span> `
    + `<button type="button" class="bank-btn bank-btn-skip-matching" data-bank-action="skip-lost-matching" `
    + `data-bank-id="${escapeHtmlText(bank.bank_id)}">Skip matching</button></div>`;
}

/**
 * One of the user's own banks, as a card.
 * @param {Object} bank
 * @param {{statusHtml: string, syncBadgesHtml: string, countBreakdownHtml: string,
 *   buttonsHtml: string, questionLost: boolean}} parts statusHtml, syncBadgesHtml and
 *   countBreakdownHtml are fixed markup holding no bank text.
 * @returns {string}
 */
function ownBankCardHtml(bank, { statusHtml, syncBadgesHtml, countBreakdownHtml, buttonsHtml, questionLost }) {
  const accountCount = Number(bank.account_count) || 0;
  const accountLabel = accountCount === 1 ? '1 account' : `${accountCount} accounts`;
  return `
      <li class="bank-card" data-bank-id="${escapeHtmlText(bank.bank_id)}">
        <div class="bank-card-left">
          <span class="bank-icon">🏦</span>
          <div class="bank-info">
            <span class="bank-name">${escapeHtmlText(bankDisplayName(bank))}</span>
            <span class="bank-meta">${accountLabel} ${statusHtml}</span>
            ${countBreakdownHtml}
            ${syncBadgesHtml}
            ${matchingWaitingHtml(bank, questionLost)}
          </div>
        </div>
        <div class="bank-card-actions">
          ${buttonsHtml}
        </div>
      </li>`;
}

/**
 * The Archived group: each connected archived bank on one quiet line,
 * marked as not in the user's books, with its connection's buttons. No
 * balance, account count or account row is shown for it.
 * @param {Array<{bank: Object, statusHtml: string, buttonsHtml: string, questionLost: boolean}>} lines
 * @returns {string}
 */
function archivedConnectionsHtml(lines) {
  if (!lines || !lines.length) return '';
  const linesHtml = lines.map(({ bank, statusHtml, buttonsHtml, questionLost }) => `
        <li class="bank-card bank-card-archived" data-bank-id="${escapeHtmlText(bank.bank_id)}">
          <div class="bank-archived-info">
            <span class="bank-name">${escapeHtmlText(bankDisplayName(bank))}</span>
            <span class="bank-archived-tag" title="Archived: this bank and its transactions are not part of your books">Archived · not in your books</span>
            ${statusHtml}
            ${matchingWaitingHtml(bank, questionLost)}
          </div>
          <div class="bank-card-actions">
            ${buttonsHtml}
          </div>
        </li>`).join('');

  return `
      <section class="archived-connections" aria-label="Archived connections">
        <h3 class="archived-connections-heading">Archived</h3>
        <p class="archived-connections-note">
          These banks are not part of your books. They stay connected and keep syncing out of sight,
          so each one's monthly Plaid fee continues. Disconnect one to stop its sync and its fee;
          its data is kept, out of sight.
        </p>
        <ul class="bank-list">${linesHtml}</ul>
      </section>`;
}

// ── The Disconnect prompt ────────────────────────────────────

// The Disconnect prompt's choice that is not a disconnect request: it leads
// to the Accounts page, where Close Bank shows what blocks it and asks for
// the confirmation before anything is disconnected.
const DISCONNECT_MODE_CLOSE = 'close';

/**
 * The names of the closed accounts under a bank, as the prompt lists them.
 * @param {{accounts?: Array<{is_closed?: boolean, custom_name?: string, account_name?: string}>}|null} bank
 * @returns {Array<string>}
 */
function closedAccountNamesOfBank(bank) {
  return ((bank && bank.accounts) || [])
    .filter(account => account.is_closed)
    .map(account => account.custom_name || account.account_name || 'An account');
}

/**
 * What a disconnect does to the closed accounts under the bank: each is
 * converted with the rest and stays closed.
 * @param {Array<string>} closedAccountNames
 * @returns {string|null} null when the bank holds no closed account.
 */
function _closedAccountsDisconnectNote(closedAccountNames) {
  const names = closedAccountNames || [];
  if (names.length === 0) return null;
  if (names.length === 1) {
    return `${names[0]} is closed. Disconnecting converts it to a manual account with the rest, and it stays closed.`;
  }
  return `${names.join(', ')} are closed. Disconnecting converts them to manual accounts with the rest, and they stay closed.`;
}

/**
 * What the Disconnect prompt offers for one bank, and the mode each
 * numbered choice stands for. 'convert' and 'delete' are sent to
 * POST /api/connections/remove_item; DISCONNECT_MODE_CLOSE is not sent
 * from here, it takes the user to Close Bank on the Accounts page.
 *
 * Keeping the data needs a linked bank (the API refuses convert
 * otherwise), and so does disconnect and close. Archiving is not offered:
 * it is not a disconnect. An archived bank is not the user's, so closing
 * it is not offered either.
 * @param {{bankName: string, connectionStatus: string, isArchived: boolean, hasPlaidItem: boolean,
 *   closedAccountNames?: Array<string>}} bank closedAccountNames: the closed accounts under the bank.
 * @returns {{promptText: string, modes: Array<string>}}
 */
function disconnectChoices({ bankName, connectionStatus, isArchived, hasPlaidItem, closedAccountNames = [] }) {
  const isLinked = connectionStatus === 'linked';
  const modes = [];
  const lines = [];

  if (isLinked) {
    modes.push('convert');
    lines.push(isArchived
      ? `${modes.length}. Disconnect — stops the Plaid sync and its monthly fee. Its data is kept, out of sight, and it stays archived`
      : `${modes.length}. Disconnect & use as manual — stops the Plaid sync and its monthly fee, keeps all data`);
  }
  if (isLinked && !isArchived) {
    modes.push(DISCONNECT_MODE_CLOSE);
    lines.push(`${modes.length}. Disconnect & close — for a bank that is finished. Opens the Accounts page, which shows what closing changes and anything in the way, and asks you to confirm there. Nothing is disconnected until you do`);
  }
  modes.push('delete');
  lines.push(`${modes.length}. Hard delete — permanently removes bank, accounts, and ALL transactions (IRREVERSIBLE)`);

  const intro = isArchived
    ? `${bankName} is archived: it is not part of your books, but it stays connected and keeps syncing out of sight, so its monthly Plaid fee continues until you disconnect it.`
    : null;
  const closedNote = isLinked ? _closedAccountsDisconnectNote(closedAccountNames) : null;
  const note = !isLinked && hasPlaidItem
    ? 'Disconnecting and keeping the data is offered once the bank finishes syncing.'
    : null;

  const promptText = [
    `How would you like to disconnect ${bankName}?`,
    intro,
    lines.join('\n'),
    closedNote,
    note,
    'Enter the number of your choice:',
  ].filter(Boolean).join('\n\n');

  return { promptText, modes };
}

/**
 * The mode a typed choice picks, or null for anything else.
 * @param {{modes: Array<string>}} choices From disconnectChoices.
 * @param {string|null} typed
 * @returns {string|null} 'convert', 'delete' or DISCONNECT_MODE_CLOSE.
 */
function disconnectModeForChoice(choices, typed) {
  const choiceNumber = Number.parseInt(String(typed || '').trim(), 10);
  if (!Number.isInteger(choiceNumber) || choiceNumber < 1) return null;
  return choices.modes[choiceNumber - 1] || null;
}

/**
 * The message after a disconnect succeeds.
 * @param {string} bankName
 * @param {string} mode 'convert' | 'delete'.
 * @param {boolean} isArchived
 * @returns {string}
 */
function disconnectSuccessMessage(bankName, mode, isArchived) {
  if (mode === 'delete') return `✓ ${bankName} deleted successfully!`;
  if (isArchived) {
    return `✓ ${bankName} disconnected. Its Plaid sync and monthly fee have stopped. `
      + 'Its data is kept, out of sight, and it stays archived on the Accounts page.';
  }
  return `✓ ${bankName} converted to manual successfully!`;
}
