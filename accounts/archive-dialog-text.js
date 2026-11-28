// ============================================================
// accounts/archive-dialog-text.js — What the archive dialog says
// Turns an archive preview from the API into the dialog's model:
// its sentences, its sections, the accounts to tick, and when the
// confirm button may be pressed. Every count and every refusal is
// the server's; this file only words them. No DOM access, so node
// tests can load this file.
//
// The wording is keyed by the preview's `action`, so another kind
// of change (closing an account, say) adds an entry to
// ARCHIVE_DIALOG_WORDING and reuses the rest.
// ============================================================

const ARCHIVE_SCOPE_ACCOUNT = 'account';
const ARCHIVE_SCOPE_BANK = 'bank';

const _ARCHIVE_MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A count with its noun, singular or plural.
 * @param {number} count
 * @param {string} singular
 * @param {string} [plural] Defaults to singular + 's'.
 * @returns {string} e.g. '1 transfer', '40 transfers'.
 */
function archiveCountText(count, singular, plural) {
  const noun = count === 1 ? singular : (plural || `${singular}s`);
  return `${Number(count || 0).toLocaleString('en-US')} ${noun}`;
}

/**
 * An ISO date as 'Mar 4, 2025', read as a calendar date with no time zone.
 * @param {string|null} isoDate 'YYYY-MM-DD'.
 * @returns {string}
 */
function _archiveIsoDateText(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate || '');
  if (!match) return isoDate || '';
  const monthName = _ARCHIVE_MONTH_NAMES[Number(match[2]) - 1];
  return `${monthName} ${Number(match[3])}, ${match[1]}`;
}

/**
 * A balance string from the API as dollars.
 * @param {string|number|null} amount e.g. '812.40'.
 * @returns {string} e.g. '$812.40', '-$45.00'.
 */
function _archiveMoneyText(amount) {
  const numeric = Number.parseFloat(amount);
  const value = Number.isFinite(numeric) ? numeric : 0;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
}

function _archiveIsZeroAmount(amount) {
  const numeric = Number.parseFloat(amount);
  return !Number.isFinite(numeric) || Math.abs(numeric) < 0.005;
}

/** The transfers an entry list unlinks, summed for display. */
function archiveUnlinkedTotal(unlinkedTransfers) {
  if (!Array.isArray(unlinkedTransfers)) return 0;
  return unlinkedTransfers.reduce((sum, entry) => sum + (Number(entry.count) || 0), 0);
}

/**
 * The span of dates a row summary covers, as words.
 * @param {{first_date: string|null, last_date: string|null}} rows
 * @param {function(string): string} formatDate
 * @returns {string} e.g. 'dated Mar 4, 2025 to Nov 2, 2026', or ''.
 */
function _archiveDateSpanText(rows, formatDate) {
  if (!rows || !rows.first_date) return '';
  const first = formatDate(rows.first_date);
  if (!rows.last_date || rows.last_date === rows.first_date) return `dated ${first}`;
  return `dated ${first} to ${formatDate(rows.last_date)}`;
}

// ── Wording, by action ───────────────────────────────────────

const ARCHIVE_DIALOG_WORDING = {
  archive: {
    title: { account: 'Archive Account', bank: 'Archive Bank' },
    confirmLabel: 'Archive',
    busyLabel: 'Archiving…',
    confirmKind: 'warn',

    meaning(scope, preview) {
      // The first sentence states what the user is declaring by confirming,
      // so the rest of the dialog reads as its consequences.
      const subject = scope === ARCHIVE_SCOPE_BANK ? 'this bank' : 'this account';
      const declaration = `By archiving ${subject}, you are saying that it and its transactions `
        + 'are not part of your books.';
      if (!preview.plaid_connected) {
        return `${declaration} Its data is kept, out of sight.`;
      }
      if (scope === ARCHIVE_SCOPE_BANK) {
        return `${declaration} It stays connected and keeps `
          + 'syncing out of sight, so its monthly Plaid fee continues. To stop the sync and the fee, '
          + 'disconnect it first.';
      }
      return `${declaration} It stays connected and keeps `
        + "syncing out of sight, so its bank's monthly Plaid fee continues. To stop the sync, stop sharing "
        + 'this account with the app at the bank, or disconnect the bank.';
    },

    rows(scope, rows, formatDate) {
      if (!rows || !rows.count) {
        return ['No transactions leave the transactions list, the reports, the Budget or spending alerts.'];
      }
      const span = _archiveDateSpanText(rows, formatDate);
      return [
        `${archiveCountText(rows.count, 'transaction')}${span ? `, ${span},` : ''} leave the transactions list, `
          + 'the reports, the Budget and spending alerts.',
        'Totals for past periods in the reports and the Budget change with them.'
      ];
    },

    netWorth(scope, balance) {
      const subject = scope === ARCHIVE_SCOPE_BANK ? "Its accounts' balance" : 'Its balance';
      const pronoun = scope === ARCHIVE_SCOPE_BANK ? 'them' : 'it';
      if (_archiveIsZeroAmount(balance)) {
        return `${subject} is $0.00, so net worth today does not change. The balance report leaves ${pronoun} `
          + 'out of past periods too.';
      }
      return `${subject} of ${_archiveMoneyText(balance)} leaves your net worth today, and the balance report `
        + `leaves ${pronoun} out of past periods too.`;
    },

    transfersLead(scope, total) {
      const between = scope === ARCHIVE_SCOPE_BANK
        ? "this bank's accounts and your other accounts"
        : 'this account and your own accounts';
      return `${archiveCountText(total, 'transfer')} between ${between} will be unlinked. `
        + 'Tick each account to agree to its unlinks.';
    },

    transfersRelink: 'Unarchiving does not link them again. To pair them again, link each one by hand.',

    newRows(scope) {
      if (scope === ARCHIVE_SCOPE_BANK) {
        return 'New transactions that sync into its accounts wait unreviewed and out of sight, '
          + 'in case you unarchive the bank.';
      }
      return 'New transactions that sync into it wait unreviewed and out of sight, in case you unarchive it.';
    },

    success: 'Archived'
  },

  unarchive: {
    title: { account: 'Unarchive Account', bank: 'Unarchive Bank' },
    confirmLabel: 'Unarchive',
    busyLabel: 'Unarchiving…',
    confirmKind: 'primary',

    meaning(scope, preview) {
      if (scope === ARCHIVE_SCOPE_BANK) {
        const accountCount = Array.isArray(preview.accounts) ? preview.accounts.length : 0;
        return `This bank and its ${archiveCountText(accountCount, 'account')} come back into your books: `
          + 'the transactions list, the reports, the Budget, spending alerts and net worth.';
      }
      return 'This account comes back into your books: the transactions list, the reports, the Budget, '
        + 'spending alerts and net worth.';
    },

    rows(scope, rows, formatDate, catchAllLabel) {
      if (!rows || !rows.count) {
        return ['No transactions come back to the transactions list.'];
      }
      const span = _archiveDateSpanText(rows, formatDate);
      const lines = [
        `${archiveCountText(rows.count, 'transaction')}${span ? `, ${span},` : ''} come back to the transactions `
          + 'list, the reports, the Budget and spending alerts.',
        'Totals for past periods in the reports and the Budget change with them.'
      ];
      if (rows.unreviewed_count) {
        lines.push(`${archiveCountText(rows.unreviewed_count, 'of them arrives', 'of them arrive')} unreviewed.`);
      }
      if (rows.catch_all_count && catchAllLabel) {
        lines.push(`${archiveCountText(rows.catch_all_count, 'sits', 'sit')} on ${catchAllLabel} and `
          + `${rows.catch_all_count === 1 ? 'counts' : 'count'} in the sidebar badge beside Transactions `
          + 'until given a category.');
      }
      return lines;
    },

    netWorth(scope, balance) {
      const subject = scope === ARCHIVE_SCOPE_BANK ? "Its accounts' balance" : 'Its balance';
      const pronoun = scope === ARCHIVE_SCOPE_BANK ? 'them' : 'it';
      if (_archiveIsZeroAmount(balance)) {
        return `${subject} is $0.00, so net worth today does not change. The balance report counts ${pronoun} `
          + 'in past periods again.';
      }
      return `${subject} of ${_archiveMoneyText(balance)} joins your net worth today, and the balance report `
        + `counts ${pronoun} in past periods again.`;
    },

    transfersLead(scope, total) {
      const between = scope === ARCHIVE_SCOPE_BANK
        ? "this bank's accounts and accounts that stay archived"
        : 'this account and accounts that stay archived';
      return `${archiveCountText(total, 'transfer')} between ${between} will be unlinked. `
        + 'Tick each account to agree to its unlinks.';
    },

    transfersRelink: 'They are not linked again later, even if the other account is unarchived.',

    newRows: null,

    success: 'Unarchived'
  }
};

/**
 * The wording for a preview's action.
 * @param {string} action The preview's `action`.
 * @returns {object}
 * @throws {Error} For an action this dialog has no wording for.
 */
function archiveDialogWording(action) {
  const wording = ARCHIVE_DIALOG_WORDING[action];
  if (!wording) throw new Error(`The archive dialog has no wording for "${action}".`);
  return wording;
}

/**
 * The bills a refusal names, ready to list with a link to each.
 * @param {Array<{bill_id: string, name: string, next_date: string|null, direction: string, account_name: string}>} bills
 * @param {function(string): string} formatDate
 * @returns {Array<{billId: string, name: string, when: string, direction: string, href: string}>}
 */
function archiveBlockingBillItems(bills, formatDate) {
  if (!Array.isArray(bills)) return [];
  return bills.map(bill => ({
    billId: bill.bill_id,
    name: bill.name || 'Unnamed bill',
    when: bill.next_date ? `Next on ${formatDate(bill.next_date)}` : 'No dates left',
    direction: bill.direction === 'receiving'
      ? `Transfers into ${bill.account_name || 'this account'}`
      : `Pays from ${bill.account_name || 'this account'}`,
    href: `bills.html?edit=${encodeURIComponent(bill.bill_id)}`
  }));
}

/**
 * The transfers section, or null when nothing will be unlinked.
 * @returns {{heading: string, lead: string, accounts: Array<{accountId: string, name: string, countText: string}>, notes: string[]}|null}
 */
function _archiveTransfersSection(wording, scope, unlinkedTransfers, catchAllLabel) {
  const entries = Array.isArray(unlinkedTransfers)
    ? unlinkedTransfers.filter(entry => Number(entry.count) > 0)
    : [];
  if (entries.length === 0) return null;
  const label = catchAllLabel || 'your catch-all category';
  return {
    heading: 'Transfers to unlink',
    lead: wording.transfersLead(scope, archiveUnlinkedTotal(entries)),
    accounts: entries.map(entry => ({
      accountId: entry.account_id,
      name: entry.account_name || 'An account',
      countText: archiveCountText(Number(entry.count), 'transfer')
    })),
    notes: [
      `In each account listed, these rows move to ${label}.`,
      `They count under ${label} in the reports and the Budget until you give each one a category, `
        + 'and they show in the sidebar badge beside Transactions.',
      'Each row gets a note at the front of its memo naming the other account.',
      wording.transfersRelink
    ]
  };
}

/** One account's lines inside a bank's dialog. */
function _archiveBankGroup(wording, accountPreview, formatDate, catchAllLabel) {
  const lines = [];
  const rows = accountPreview.rows || {};
  if (rows.count) {
    const span = _archiveDateSpanText(rows, formatDate);
    lines.push(`${archiveCountText(rows.count, 'transaction')}${span ? `, ${span}` : ''}`);
  } else {
    lines.push('No transactions');
  }
  if (wording === ARCHIVE_DIALOG_WORDING.unarchive) {
    if (rows.unreviewed_count) lines.push(`${archiveCountText(rows.unreviewed_count, 'arrives', 'arrive')} unreviewed`);
    if (rows.catch_all_count && catchAllLabel) {
      lines.push(`${archiveCountText(rows.catch_all_count, 'sits', 'sit')} on ${catchAllLabel}`);
    }
  }
  lines.push(`Balance ${_archiveMoneyText(accountPreview.balance)}`);
  (accountPreview.unlinked_transfers || []).forEach(entry => {
    if (Number(entry.count) > 0) {
      lines.push(`Unlinks ${archiveCountText(Number(entry.count), 'transfer')} with ${entry.account_name || 'an account'}`);
    }
  });
  (accountPreview.blocking_bills || []).forEach(bill => {
    lines.push(`Used by the active bill ${bill.name || 'Unnamed bill'}`);
  });
  return {
    name: accountPreview.account_name || 'An account',
    lines
  };
}

/**
 * Build everything the archive dialog shows from a preview.
 *
 * @param {object} preview The body of `GET /api/accounts/<id>/archive-preview`
 *   or `GET /api/accounts/banks/<id>/archive-preview`, or that body with a
 *   refusal from the action folded in (see archivePreviewWithRefusal).
 * @param {string} scope ARCHIVE_SCOPE_ACCOUNT or ARCHIVE_SCOPE_BANK.
 * @param {{formatDate?: function(string): string}} [options] formatDate
 *   turns an ISO date into the user's format; a plain 'Mar 4, 2025' otherwise.
 * @returns {{
 *   action: string, scope: string, title: string, subtitle: string,
 *   confirmLabel: string, busyLabel: string, confirmKind: string,
 *   refusal: {sentence: string, bills: Array<object>}|null,
 *   meaning: string,
 *   sections: Array<{key: string, heading: string, lines: string[]}>,
 *   transfers: object|null,
 *   groups: Array<{name: string, lines: string[]}>,
 *   successVerb: string, subjectName: string
 * }}
 */
function buildArchiveDialogModel(preview, scope, options = {}) {
  const formatDate = typeof options.formatDate === 'function' ? options.formatDate : _archiveIsoDateText;
  const wording = archiveDialogWording(preview.action);
  const isBank = scope === ARCHIVE_SCOPE_BANK;
  const catchAllLabel = preview.catch_all_label || '';

  const subjectName = isBank
    ? (preview.bank_name || 'This bank')
    : (preview.account_name || 'This account');
  const subtitle = !isBank && preview.bank_name && preview.bank_name !== subjectName
    ? `${subjectName} · ${preview.bank_name}`
    : subjectName;

  let refusal = null;
  if (preview.refusal || preview.allowed === false) {
    const refusalBody = preview.refusal || {};
    const bills = Array.isArray(refusalBody.blocking_bills) ? refusalBody.blocking_bills : preview.blocking_bills;
    refusal = {
      sentence: refusalBody.error || `This cannot be ${wording.success.toLowerCase()} right now.`,
      bills: archiveBlockingBillItems(bills, formatDate)
    };
  }

  const sections = [
    { key: 'rows', heading: 'Transactions', lines: wording.rows(scope, preview.rows, formatDate, catchAllLabel) },
    { key: 'net-worth', heading: 'Net worth', lines: [wording.netWorth(scope, preview.balance)] }
  ];

  const transfers = _archiveTransfersSection(wording, scope, preview.unlinked_transfers, catchAllLabel);

  const trailingSections = [];
  if (wording.newRows && preview.plaid_connected) {
    trailingSections.push({ key: 'new-rows', heading: 'New transactions', lines: [wording.newRows(scope)] });
  }
  const bankBack = preview.bank_unarchived;
  if (!isBank && bankBack) {
    const others = Number(bankBack.accounts_still_archived) || 0;
    const lines = [`${bankBack.bank_name || 'Its bank'} is archived too, so it comes back with this account.`];
    if (others > 0) {
      lines.push(`Its other ${archiveCountText(others, 'account')} ${others === 1 ? 'stays' : 'stay'} archived.`);
    }
    trailingSections.push({ key: 'bank', heading: 'The bank', lines });
  }

  const groups = isBank && Array.isArray(preview.accounts)
    ? preview.accounts.map(accountPreview => _archiveBankGroup(wording, accountPreview, formatDate, catchAllLabel))
    : [];

  return {
    action: preview.action,
    scope,
    title: wording.title[isBank ? ARCHIVE_SCOPE_BANK : ARCHIVE_SCOPE_ACCOUNT],
    subtitle,
    subjectName,
    confirmLabel: wording.confirmLabel,
    busyLabel: wording.busyLabel,
    confirmKind: wording.confirmKind,
    refusal,
    meaning: wording.meaning(scope, preview),
    sections,
    transfers,
    trailingSections,
    groups,
    successVerb: wording.success
  };
}

/**
 * Whether the confirm button may be pressed, and if not, why.
 *
 * @param {ReturnType<typeof buildArchiveDialogModel>} model
 * @param {Iterable<string>} tickedAccountIds The accounts ticked under Transfers to unlink.
 * @returns {{enabled: boolean, reason: string}}
 */
function archiveConfirmState(model, tickedAccountIds) {
  if (model.refusal) {
    return { enabled: false, reason: `${model.confirmLabel} is not available. The reason is at the top.` };
  }
  const ticked = new Set(tickedAccountIds || []);
  const listed = model.transfers ? model.transfers.accounts : [];
  const unticked = listed.filter(entry => !ticked.has(entry.accountId));
  if (unticked.length > 0) {
    return {
      enabled: false,
      reason: unticked.length === listed.length && listed.length > 1
        ? 'Tick each account under Transfers to unlink to agree.'
        : `Tick ${unticked.length === 1 ? unticked[0].name : `the other ${unticked.length} accounts`} under Transfers to unlink to agree.`
    };
  }
  return { enabled: true, reason: '' };
}

/**
 * The preview the dialog redraws from when the action itself is refused.
 *
 * The refusal is the action's own 400 body, so it replaces the preview's
 * refusal and, when it names bills, the bills the dialog lists.
 *
 * @param {object} preview The preview the dialog was drawn from.
 * @param {{error: string, reason?: string, blocking_bills?: Array<object>}} refusalBody
 * @returns {object}
 */
function archivePreviewWithRefusal(preview, refusalBody) {
  const next = { ...preview, allowed: false, refusal: { ...refusalBody } };
  if (Array.isArray(refusalBody.blocking_bills)) next.blocking_bills = refusalBody.blocking_bills;
  return next;
}

/**
 * The line shown once the action succeeds.
 *
 * @param {ReturnType<typeof buildArchiveDialogModel>} model
 * @param {{unlinked_transfers?: Array<{count: number}>, catch_all_label?: string,
 *   bank_unarchived?: {bank_name: string}|null}} result The action's response.
 * @returns {string}
 */
function archiveSuccessMessage(model, result) {
  const body = result || {};
  let message = `${model.successVerb} ${model.subjectName}.`;
  const unlinked = archiveUnlinkedTotal(body.unlinked_transfers);
  if (unlinked > 0) {
    const label = body.catch_all_label || 'your catch-all category';
    message += ` ${archiveCountText(unlinked, 'transfer was', 'transfers were')} unlinked and moved to ${label}.`;
  }
  if (body.bank_unarchived && body.bank_unarchived.bank_name) {
    message += ` ${body.bank_unarchived.bank_name} is back too.`;
  }
  return message;
}
