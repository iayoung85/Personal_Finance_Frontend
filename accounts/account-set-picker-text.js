// ============================================================
// accounts/account-set-picker-text.js — What the several-accounts
// picker lists and sends
// Archive, unarchive or close several accounts at once: which accounts
// each mode lists, grouped by bank, which are greyed and why, what the
// ticks on a bank and the hidden-accounts shortcut do, and the request
// the ticks make. Whether an account can be archived or closed is the
// API's call, read from one preview of every listed account; this file
// only applies it. No DOM access, so node tests can load this file.
// Needs utils.js (display names, money) and archive-dialog-text.js
// (closeSectionIsBlocked, archiveCountText).
// ============================================================

const ACCOUNT_SET_MODE_ARCHIVE = 'archive';
const ACCOUNT_SET_MODE_UNARCHIVE = 'unarchive';
const ACCOUNT_SET_MODE_CLOSE = 'close';

const ACCOUNT_SET_PICKER_WORDING = {
  archive: {
    title: 'Archive Accounts',
    lead: 'Tick each account that is not yours. Accounts archived together keep the transfers between them linked.',
    greyedNote: 'An account used by an active bill cannot be archived until the bill is paused or moved.',
    empty: 'There is no account to archive. Every account is archived already or closed.',
    checking: 'Checking which accounts can be archived…',
    checkFailed: 'Could not check which accounts can be archived, so none is greyed. Next checks the ticked ones again.',
    wholeBankNote: 'The bank is archived too',
    emptyReason: 'Tick at least one account to archive.'
  },
  unarchive: {
    title: 'Unarchive Accounts',
    lead: 'Tick each archived account to bring back into your books. Accounts brought back together keep the '
      + 'transfers between them linked.',
    greyedNote: '',
    empty: 'There is no archived account to bring back.',
    checking: '',
    checkFailed: '',
    wholeBankNote: 'The bank comes back too',
    emptyReason: 'Tick at least one account to unarchive.'
  },
  close: {
    title: 'Close Accounts',
    lead: 'Tick each account of yours that is finished. Its transactions stay in every list, report and total.',
    greyedNote: 'An account that is not finished cannot be closed yet. Its reason is under its name.',
    empty: 'There is no open account to close.',
    checking: 'Checking which accounts can be closed…',
    checkFailed: 'Could not check which accounts can be closed, so none is greyed. Next checks the ticked ones again.',
    wholeBankNote: '',
    emptyReason: 'Tick at least one account to close.'
  }
};

/**
 * The picker's wording for a mode.
 * @param {string} mode ACCOUNT_SET_MODE_ARCHIVE, _UNARCHIVE or _CLOSE.
 * @returns {object}
 * @throws {Error} For a mode the picker does not have.
 */
function accountSetPickerWording(mode) {
  const wording = ACCOUNT_SET_PICKER_WORDING[mode];
  if (!wording) throw new Error(`The account picker has no mode "${mode}".`);
  return wording;
}

/** Whether an account counts as archived: by its own flag or its bank's. */
function _accountSetIsArchived(account, bank) {
  return Boolean(account.is_archived || account.status === 'archived' || (bank && bank.is_archived));
}

/**
 * Whether a mode lists an account. Archive and close list the open
 * accounts that are not archived; unarchive lists the archived ones,
 * closed or not.
 * @param {object} account An account from GET /api/accounts/banks.
 * @param {object} bank Its bank.
 * @param {string} mode
 * @returns {boolean}
 */
function accountSetListsAccount(account, bank, mode) {
  const archived = _accountSetIsArchived(account, bank);
  if (mode === ACCOUNT_SET_MODE_UNARCHIVE) return archived;
  return !archived && !account.is_closed;
}

/**
 * Whether the bank's own archive or unarchive would change an account the
 * picker does not list. Archive Bank archives a closed account under it,
 * which archive mode leaves out, so a bank with one is never sent as the
 * bank: its ticked accounts are sent one by one instead.
 */
function _accountSetBankChangesUnlisted(bank, mode) {
  if (mode !== ACCOUNT_SET_MODE_ARCHIVE) return false;
  return (bank.accounts || []).some(account => !_accountSetIsArchived(account, bank) && account.is_closed);
}

/**
 * Why an archive preview's account section greys the account, or null.
 * @param {{blocking_bills?: Array<{name: string}>}} section
 * @returns {string|null}
 */
function _accountSetArchiveReason(section) {
  const bills = Array.isArray(section.blocking_bills) ? section.blocking_bills : [];
  if (bills.length === 0) return null;
  const names = bills.map(bill => bill.name || 'Unnamed bill').join(', ');
  if (bills.length === 1) {
    return `An active bill uses it: ${names}. Pause it or move it to another account first.`;
  }
  return `Active bills use it: ${names}. Pause them or move them to other accounts first.`;
}

/**
 * The accounts a preview of every listed account greys, with the reason.
 * Archive greys on the account's own blocking bills, close on any blocker
 * in its section. Unarchive greys nothing.
 * @param {string} mode
 * @param {{accounts?: Array<object>}|null} preview The several-accounts
 *   archive or close preview of every account the mode lists.
 * @returns {Map<string, string>} Account id to reason.
 */
function accountSetGreyedReasons(mode, preview) {
  const reasons = new Map();
  if (!preview || !Array.isArray(preview.accounts)) return reasons;
  preview.accounts.forEach(section => {
    if (mode === ACCOUNT_SET_MODE_ARCHIVE) {
      const reason = _accountSetArchiveReason(section);
      if (reason) reasons.set(section.account_id, reason);
    } else if (mode === ACCOUNT_SET_MODE_CLOSE && closeSectionIsBlocked(section)) {
      reasons.set(section.account_id, section.sentence || 'It is not finished, so it cannot be closed yet.');
    }
  });
  return reasons;
}

/**
 * Build what the picker lists.
 *
 * @param {Array<object>} banks The page's banksCache: banks with nested accounts.
 * @param {string} mode ACCOUNT_SET_MODE_ARCHIVE, _UNARCHIVE or _CLOSE.
 * @param {{preview?: object|null, checking?: boolean, checkFailed?: boolean}} [options]
 *   preview: the preview of every listed account, which greys accounts.
 *   checking: that preview is still loading, so nothing can be ticked yet.
 *   checkFailed: it could not be loaded, so nothing is greyed.
 * @returns {{
 *   mode: string, title: string, lead: string, notice: string, noticeKind: string,
 *   empty: string, checking: boolean,
 *   groups: Array<{bankId: string, name: string, isArchived: boolean, sendableAsBank: boolean,
 *     wholeBankNote: string, selectableIds: string[],
 *     accounts: Array<{accountId: string, bankId: string, name: string, detail: string,
 *       tags: string[], isHidden: boolean, greyed: boolean, reason: string}>}>,
 *   listedCount: number, hiddenSelectableIds: string[]
 * }}
 */
function buildAccountSetPickerModel(banks, mode, options = {}) {
  const wording = accountSetPickerWording(mode);
  const checking = Boolean(options.checking);
  const reasons = accountSetGreyedReasons(mode, options.preview || null);

  const groups = [];
  (banks || []).forEach(bank => {
    const listed = (bank.accounts || []).filter(account => accountSetListsAccount(account, bank, mode));
    if (listed.length === 0) return;

    const accounts = listed.map(account => {
      // The bank's name heads the group, so the row leaves it out.
      const name = buildAccountDisplayName({ ...account, bank_name: '' });
      const typeLabel = account.account_subcategory || account.account_category || '';
      const balance = formatCurrency(account.current_balance, account.currency || 'USD');
      const tags = [];
      if (account.is_hidden) tags.push('Hidden');
      if (mode === ACCOUNT_SET_MODE_UNARCHIVE && account.is_closed) tags.push('Closed');
      const reason = reasons.get(account.account_id) || '';
      return {
        accountId: account.account_id,
        bankId: bank.bank_id,
        name,
        detail: [typeLabel, balance].filter(Boolean).join(' · '),
        tags,
        isHidden: Boolean(account.is_hidden),
        greyed: Boolean(reason),
        reason
      };
    }).sort((entryA, entryB) => entryA.name.localeCompare(entryB.name));

    const sendableAsBank = mode !== ACCOUNT_SET_MODE_CLOSE && !_accountSetBankChangesUnlisted(bank, mode);
    let wholeBankNote = '';
    if (sendableAsBank && (mode === ACCOUNT_SET_MODE_ARCHIVE || bank.is_archived)) {
      wholeBankNote = wording.wholeBankNote;
    }

    groups.push({
      bankId: bank.bank_id,
      name: buildBankDisplayName(bank),
      isArchived: Boolean(bank.is_archived),
      sendableAsBank,
      wholeBankNote,
      selectableIds: checking ? [] : accounts.filter(entry => !entry.greyed).map(entry => entry.accountId),
      accounts
    });
  });
  groups.sort((groupA, groupB) => groupA.name.localeCompare(groupB.name));

  const allAccounts = groups.flatMap(group => group.accounts);
  let notice = '';
  let noticeKind = '';
  if (checking) {
    notice = wording.checking;
    noticeKind = 'info';
  } else if (options.checkFailed) {
    notice = wording.checkFailed;
    noticeKind = 'error';
  } else if (allAccounts.some(entry => entry.greyed)) {
    notice = wording.greyedNote;
    noticeKind = 'info';
  }

  return {
    mode,
    title: wording.title,
    lead: wording.lead,
    notice,
    noticeKind,
    empty: wording.empty,
    emptyReason: wording.emptyReason,
    checking,
    groups,
    listedCount: allAccounts.length,
    hiddenSelectableIds: checking
      ? []
      : allAccounts.filter(entry => entry.isHidden && !entry.greyed).map(entry => entry.accountId)
  };
}

/**
 * The ticks with the ones the model no longer lets be ticked dropped.
 * @param {ReturnType<typeof buildAccountSetPickerModel>} model
 * @param {Iterable<string>} tickedIds
 * @returns {Set<string>}
 */
function accountSetKeepSelectable(model, tickedIds) {
  const selectable = new Set(model.groups.flatMap(group => group.selectableIds));
  return new Set([...(tickedIds || [])].filter(accountId => selectable.has(accountId)));
}

/**
 * How a bank's own tick shows: every account that can be ticked is,
 * some are, or none. 'disabled' when none of its accounts can be ticked.
 * @param {{selectableIds: string[]}} group
 * @param {Set<string>} ticked
 * @returns {'all'|'some'|'none'|'disabled'}
 */
function accountSetBankTickState(group, ticked) {
  if (group.selectableIds.length === 0) return 'disabled';
  const tickedCount = group.selectableIds.filter(accountId => ticked.has(accountId)).length;
  if (tickedCount === 0) return 'none';
  if (tickedCount === group.selectableIds.length) return 'all';
  return 'some';
}

/**
 * Tick or untick a bank: every account under it that can be ticked.
 * @param {ReturnType<typeof buildAccountSetPickerModel>} model
 * @param {Set<string>} ticked
 * @param {string} bankId
 * @param {boolean} checked
 * @returns {Set<string>} The new ticks.
 */
function accountSetTickBank(model, ticked, bankId, checked) {
  const next = new Set(ticked);
  const group = model.groups.find(entry => entry.bankId === bankId);
  if (!group) return next;
  group.selectableIds.forEach(accountId => {
    if (checked) next.add(accountId);
    else next.delete(accountId);
  });
  return next;
}

/**
 * The "Select hidden accounts" shortcut: tick every hidden account that is
 * not greyed, keeping the ticks already made.
 * @param {ReturnType<typeof buildAccountSetPickerModel>} model
 * @param {Set<string>} ticked
 * @returns {Set<string>}
 */
function accountSetTickHidden(model, ticked) {
  const next = new Set(ticked);
  model.hiddenSelectableIds.forEach(accountId => next.add(accountId));
  return next;
}

/**
 * Whether a bank goes in the request as the bank: in archive and
 * unarchive mode, when every account it lists is ticked and its own
 * action changes nothing the picker does not list.
 */
function _accountSetSendsBank(group, ticked) {
  if (!group.sendableAsBank) return false;
  return group.accounts.length > 0 && group.accounts.every(entry => ticked.has(entry.accountId));
}

/**
 * The body the ticks make, for the mode's preview and its action.
 *
 * In archive and unarchive mode a bank whose every account is ticked is
 * sent as the bank, so the bank itself changes with them. In close mode a
 * bank's tick only ticks its accounts, and only accounts are sent: Close
 * Bank, which also disconnects, is a separate action.
 *
 * @param {ReturnType<typeof buildAccountSetPickerModel>} model
 * @param {Iterable<string>} tickedIds
 * @returns {{action: string, account_ids: string[], bank_ids: string[]}|{account_ids: string[]}}
 */
function accountSetRequest(model, tickedIds) {
  const ticked = accountSetKeepSelectable(model, tickedIds);
  const accountIds = [];
  const bankIds = [];
  model.groups.forEach(group => {
    if (model.mode !== ACCOUNT_SET_MODE_CLOSE && _accountSetSendsBank(group, ticked)) {
      bankIds.push(group.bankId);
      return;
    }
    group.accounts.forEach(entry => {
      if (ticked.has(entry.accountId)) accountIds.push(entry.accountId);
    });
  });
  if (model.mode === ACCOUNT_SET_MODE_CLOSE) return { account_ids: accountIds };
  return { action: model.mode, account_ids: accountIds, bank_ids: bankIds };
}

/**
 * The body of the preview that greys accounts: every account the mode
 * lists, one by one. Null for unarchive, which greys nothing.
 * @param {Array<object>} banks
 * @param {string} mode
 * @returns {{action: string, account_ids: string[], bank_ids: string[]}|{account_ids: string[]}|null}
 */
function accountSetCheckRequest(banks, mode) {
  if (mode === ACCOUNT_SET_MODE_UNARCHIVE) return null;
  const accountIds = [];
  (banks || []).forEach(bank => {
    (bank.accounts || []).forEach(account => {
      if (accountSetListsAccount(account, bank, mode)) accountIds.push(account.account_id);
    });
  });
  if (accountIds.length === 0) return null;
  if (mode === ACCOUNT_SET_MODE_CLOSE) return { account_ids: accountIds };
  return { action: mode, account_ids: accountIds, bank_ids: [] };
}

/**
 * Whether Next may be pressed, and the line beside it.
 * @param {ReturnType<typeof buildAccountSetPickerModel>} model
 * @param {Iterable<string>} tickedIds
 * @returns {{enabled: boolean, reason: string, countText: string}}
 */
function accountSetNextState(model, tickedIds) {
  const tickedCount = accountSetKeepSelectable(model, tickedIds).size;
  const countText = tickedCount ? `${archiveCountText(tickedCount, 'account')} ticked` : '';
  if (model.checking) return { enabled: false, reason: model.notice, countText };
  if (tickedCount === 0) return { enabled: false, reason: model.emptyReason, countText };
  return { enabled: true, reason: '', countText };
}
