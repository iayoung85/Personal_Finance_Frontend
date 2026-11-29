// ============================================================
// accounts/archive-dialog-text.js — What the archive dialog says
// Turns an archive preview from the API into the dialog's model:
// its sentences, its sections, the accounts to tick, and when the
// confirm button may be pressed. Every count and every refusal is
// the server's; this file only words them. No DOM access, so node
// tests can load this file.
//
// The wording is keyed by the preview's `action`. Archive and
// unarchive read an archive preview; close and reopen read a close
// preview, which carries blockers instead of counts, so they build
// their sections in the second half of this file and share the
// model's shape with the first.
// ============================================================

const ARCHIVE_SCOPE_ACCOUNT = 'account';
const ARCHIVE_SCOPE_BANK = 'bank';
// Several accounts picked by hand: a preview with `accounts` and no bank.
const ARCHIVE_SCOPE_SET = 'accounts';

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

/**
 * What a net worth sentence calls the balance, by scope.
 * @param {string} scope
 * @returns {{subject: string, pronoun: string}}
 */
function _archiveBalanceSubject(scope) {
  if (scope === ARCHIVE_SCOPE_BANK) return { subject: "Its accounts' balance", pronoun: 'them' };
  if (scope === ARCHIVE_SCOPE_SET) return { subject: 'Their balance', pronoun: 'them' };
  return { subject: 'Its balance', pronoun: 'it' };
}

/**
 * Whether what an archive preview describes is connected to Plaid. A
 * several-accounts preview says so per account, not on top.
 * @param {string} scope
 * @param {object} preview
 * @returns {boolean}
 */
function _archivePreviewIsConnected(scope, preview) {
  if (scope !== ARCHIVE_SCOPE_SET) return Boolean(preview.plaid_connected);
  return (preview.accounts || []).some(section => section.plaid_connected);
}

// ── Wording, by action ───────────────────────────────────────

const ARCHIVE_DIALOG_WORDING = {
  archive: {
    title: { account: 'Archive Account', bank: 'Archive Bank', accounts: 'Archive Accounts' },
    confirmLabel: 'Archive',
    busyLabel: 'Archiving…',
    confirmKind: 'warn',

    meaning(scope, preview) {
      // The first sentence states what the user is declaring by confirming,
      // so the rest of the dialog reads as its consequences.
      if (scope === ARCHIVE_SCOPE_SET) {
        const setDeclaration = 'By archiving these accounts, you are saying that they and their transactions '
          + 'are not part of your books.';
        if (!_archivePreviewIsConnected(scope, preview)) {
          return `${setDeclaration} Their data is kept, out of sight.`;
        }
        return `${setDeclaration} A connected account among them stays connected and keeps syncing out of sight, `
          + "so its bank's monthly Plaid fee continues. To stop the sync and the fee, disconnect its bank.";
      }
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
      const { subject, pronoun } = _archiveBalanceSubject(scope);
      if (_archiveIsZeroAmount(balance)) {
        return `${subject} is $0.00, so net worth today does not change. The balance report leaves ${pronoun} `
          + 'out of past periods too.';
      }
      return `${subject} of ${_archiveMoneyText(balance)} leaves your net worth today, and the balance report `
        + `leaves ${pronoun} out of past periods too.`;
    },

    transfersLead(scope, total) {
      const betweenByScope = {
        bank: "this bank's accounts and your other accounts",
        accounts: 'these accounts and your other accounts',
        account: 'this account and your own accounts'
      };
      const between = betweenByScope[scope] || betweenByScope.account;
      return `${archiveCountText(total, 'transfer')} between ${between} will be unlinked. `
        + 'Tick each account to agree to its unlinks.';
    },

    transfersRelink: 'Unarchiving does not link them again. To pair them again, link each one by hand.',

    newRows(scope) {
      if (scope === ARCHIVE_SCOPE_SET) {
        return 'New transactions that sync into a connected account among them wait unreviewed and out of sight, '
          + 'in case you unarchive it.';
      }
      if (scope === ARCHIVE_SCOPE_BANK) {
        return 'New transactions that sync into its accounts wait unreviewed and out of sight, '
          + 'in case you unarchive the bank.';
      }
      return 'New transactions that sync into it wait unreviewed and out of sight, in case you unarchive it.';
    },

    success: 'Archived'
  },

  unarchive: {
    title: { account: 'Unarchive Account', bank: 'Unarchive Bank', accounts: 'Unarchive Accounts' },
    confirmLabel: 'Unarchive',
    busyLabel: 'Unarchiving…',
    confirmKind: 'primary',

    meaning(scope, preview) {
      if (scope === ARCHIVE_SCOPE_SET) {
        const accountCount = Array.isArray(preview.accounts) ? preview.accounts.length : 0;
        return `${accountCount === 1 ? 'This account comes' : `These ${archiveCountText(accountCount, 'account')} come`} `
          + 'back into your books: the transactions list, the reports, the Budget, spending alerts and net worth.';
      }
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
      const { subject, pronoun } = _archiveBalanceSubject(scope);
      if (_archiveIsZeroAmount(balance)) {
        return `${subject} is $0.00, so net worth today does not change. The balance report counts ${pronoun} `
          + 'in past periods again.';
      }
      return `${subject} of ${_archiveMoneyText(balance)} joins your net worth today, and the balance report `
        + `counts ${pronoun} in past periods again.`;
    },

    transfersLead(scope, total) {
      const betweenByScope = {
        bank: "this bank's accounts and accounts that stay archived",
        accounts: 'these accounts and accounts that stay archived',
        account: 'this account and accounts that stay archived'
      };
      const between = betweenByScope[scope] || betweenByScope.account;
      return `${archiveCountText(total, 'transfer')} between ${between} will be unlinked. `
        + 'Tick each account to agree to its unlinks.';
    },

    transfersRelink: 'They are not linked again later, even if the other account is unarchived.',

    newRows: null,

    success: 'Unarchived'
  },

  close: {
    usesClosePreview: true,
    title: { account: 'Close Account', bank: 'Close Bank', accounts: 'Close Accounts' },
    confirmLabel: 'Close',
    busyLabel: 'Closing…',
    confirmKind: 'warn',

    meaning(scope) {
      const frozen = 'no transaction can be added to it or deleted from it, and no amount or date on it can change.';
      if (scope === ARCHIVE_SCOPE_BANK) {
        return 'By closing this bank, you are saying that every account under it is yours and finished. '
          + `Each account's balance history is frozen: until you reopen an account, ${frozen}`;
      }
      if (scope === ARCHIVE_SCOPE_SET) {
        return 'By closing these accounts, you are saying that each one is yours and finished. '
          + `Each account's balance history is frozen: until you reopen an account, ${frozen}`;
      }
      return 'By closing this account, you are saying that it is yours and finished. '
        + `Its balance history is frozen: until you reopen it, ${frozen}`;
    },

    success: 'Closed'
  },

  reopen: {
    usesClosePreview: true,
    title: { account: 'Reopen Account', bank: 'Reopen Account', accounts: 'Reopen Account' },
    confirmLabel: 'Reopen',
    busyLabel: 'Reopening…',
    confirmKind: 'primary',

    meaning() {
      return 'Reopening this account unfreezes it: transactions can be added to it and deleted from it again, '
        + 'and their amounts and dates can change.';
    },

    success: 'Reopened'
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
 * The transfers section, or null when nothing will be unlinked. It is the
 * dialog's tick section for an archive or an unarchive: each account
 * listed must be ticked before the confirm button works.
 * @returns {{heading: string, lead: string, accounts: Array<{accountId: string, name: string, detail: string}>, notes: string[]}|null}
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
      detail: archiveCountText(Number(entry.count), 'transfer')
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
    lines,
    tags: []
  };
}

/**
 * Build everything the archive dialog shows from a preview.
 *
 * @param {object} preview The body of an archive preview or a close preview
 *   (for an account, a bank, or several accounts), or that body with a
 *   refusal from the action folded in (see archivePreviewWithRefusal). Its
 *   `action` picks the wording: archive, unarchive, close or reopen.
 * @param {string} scope ARCHIVE_SCOPE_ACCOUNT, ARCHIVE_SCOPE_BANK or
 *   ARCHIVE_SCOPE_SET. A several-accounts preview is the bank preview
 *   without the bank fields.
 * @param {{formatDate?: function(string): string, investmentAccountIds?: Iterable<string>}} [options]
 *   formatDate turns an ISO date into the user's format; a plain
 *   'Mar 4, 2025' otherwise. investmentAccountIds names the investment
 *   accounts among those being closed or reopened, which a close preview
 *   does not say; the holdings lines are worded for them.
 * @returns {{
 *   action: string, scope: string, title: string, subtitle: string,
 *   confirmLabel: string, busyLabel: string, confirmKind: string,
 *   refusal: {sentence: string, accounts: Array<{name: string, sentence: string}>,
 *     bills: Array<object>, rows: Array<object>, holdings: string[], retryable: boolean}|null,
 *   meaning: string,
 *   sections: Array<{key: string, heading: string, lines: string[], items?: Array<object>}>,
 *   ticks: {heading: string, lead: string, accounts: Array<{accountId: string, name: string, detail: string}>,
 *     notes: string[]}|null,
 *   trailingSections: Array<{key: string, heading: string, lines: string[], items?: Array<object>}>,
 *   groups: Array<{name: string, lines: string[], tags: string[]}>,
 *   successVerb: string, subjectName: string
 * }}
 */
function buildArchiveDialogModel(preview, scope, options = {}) {
  const formatDate = typeof options.formatDate === 'function' ? options.formatDate : _archiveIsoDateText;
  const wording = archiveDialogWording(preview.action);
  if (wording.usesClosePreview) {
    return _buildCloseDialogModel(preview, scope, wording, formatDate, options);
  }
  const isBank = scope === ARCHIVE_SCOPE_BANK;
  const isSet = scope === ARCHIVE_SCOPE_SET;
  const catchAllLabel = preview.catch_all_label || '';
  const accountSections = Array.isArray(preview.accounts) ? preview.accounts : [];

  let subjectName;
  if (isBank) subjectName = preview.bank_name || 'This bank';
  else if (isSet) subjectName = archiveCountText(accountSections.length, 'account');
  else subjectName = preview.account_name || 'This account';
  const subtitle = !isBank && !isSet && preview.bank_name && preview.bank_name !== subjectName
    ? `${subjectName} · ${preview.bank_name}`
    : subjectName;

  let refusal = null;
  if (preview.refusal || preview.allowed === false) {
    const refusalBody = preview.refusal || {};
    const bills = Array.isArray(refusalBody.blocking_bills) ? refusalBody.blocking_bills : preview.blocking_bills;
    refusal = {
      sentence: refusalBody.error || `This cannot be ${wording.success.toLowerCase()} right now.`,
      accounts: [],
      bills: archiveBlockingBillItems(bills, formatDate),
      rows: [],
      holdings: [],
      retryable: false
    };
  }

  const sections = [
    { key: 'rows', heading: 'Transactions', lines: wording.rows(scope, preview.rows, formatDate, catchAllLabel) },
    { key: 'net-worth', heading: 'Net worth', lines: [wording.netWorth(scope, preview.balance)] }
  ];

  const ticks = _archiveTransfersSection(wording, scope, preview.unlinked_transfers, catchAllLabel);

  const trailingSections = [];
  if (wording.newRows && _archivePreviewIsConnected(scope, preview)) {
    trailingSections.push({ key: 'new-rows', heading: 'New transactions', lines: [wording.newRows(scope)] });
  }
  const bankBack = preview.bank_unarchived;
  if (!isBank && !isSet && bankBack) {
    const others = Number(bankBack.accounts_still_archived) || 0;
    const lines = [`${bankBack.bank_name || 'Its bank'} is archived too, so it comes back with this account.`];
    if (others > 0) {
      lines.push(`Its other ${archiveCountText(others, 'account')} ${others === 1 ? 'stays' : 'stay'} archived.`);
    }
    trailingSections.push({ key: 'bank', heading: 'The bank', lines });
  }
  if (isSet) {
    trailingSections.push(..._archiveSetTrailingSections(preview, accountSections));
  }

  const groups = (isBank || isSet)
    ? accountSections.map(accountPreview => _archiveBankGroup(wording, accountPreview, formatDate, catchAllLabel))
    : [];

  return {
    action: preview.action,
    scope,
    title: wording.title[scope] || wording.title[ARCHIVE_SCOPE_ACCOUNT],
    subtitle,
    subjectName,
    confirmLabel: wording.confirmLabel,
    busyLabel: wording.busyLabel,
    confirmKind: wording.confirmKind,
    refusal,
    meaning: wording.meaning(scope, preview),
    sections,
    ticks,
    trailingSections,
    groups,
    successVerb: wording.success
  };
}

/** A list of names as words: 'A', 'A and B', 'A, B and C'. */
function _archiveNameList(names) {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The sections a several-accounts archive or unarchive adds after the
 * transfers: the links it keeps, the banks it changes, and the accounts it
 * passes over.
 * @param {object} preview A several-accounts archive preview.
 * @param {Array<object>} accountSections Its `accounts`.
 * @returns {Array<{key: string, heading: string, lines: string[]}>}
 */
function _archiveSetTrailingSections(preview, accountSections) {
  const archiving = preview.action === 'archive';
  const sections = [];

  if (accountSections.length > 1) {
    sections.push({
      key: 'kept-links',
      heading: 'Transfers between them',
      lines: [archiving
        ? 'A transfer between two of these accounts stays linked, since both sides are archived together.'
        : 'A transfer between two of these accounts stays linked, since both sides come back together.']
    });
  }

  const bankLines = [];
  (preview.banks || []).forEach(bank => {
    const name = bank.bank_name || 'A bank';
    if (archiving && !bank.is_archived) {
      bankLines.push(`${name} is archived as a bank too, with every account under it.`);
    } else if (!archiving && bank.is_archived) {
      bankLines.push(`${name} comes back as a bank too.`);
    }
  });
  (preview.banks_unarchived || []).forEach(bank => {
    const others = Number(bank.accounts_still_archived) || 0;
    let line = `${bank.bank_name || 'Its bank'} is archived, so it comes back with its accounts here.`;
    if (others > 0) {
      line += ` Its other ${archiveCountText(others, 'account')} ${others === 1 ? 'stays' : 'stay'} archived.`;
    }
    bankLines.push(line);
  });
  if (bankLines.length) sections.push({ key: 'banks', heading: 'Banks', lines: bankLines });

  const passedOver = Array.isArray(preview.accounts_passed_over) ? preview.accounts_passed_over : [];
  if (passedOver.length) {
    const names = _archiveNameList(passedOver.map(entry => entry.account_name || 'An account'));
    const single = passedOver.length === 1;
    const line = archiving
      ? `${names} ${single ? 'is archived already and is left as it is' : 'are archived already and are left as they are'}.`
      : `${names} ${single ? 'is not archived, so it is left as it is' : 'are not archived, so they are left as they are'}.`;
    sections.push({
      key: 'passed-over',
      heading: archiving ? 'Already archived' : 'Not archived',
      lines: [line]
    });
  }
  return sections;
}

/**
 * Whether the confirm button may be pressed, and if not, why. Every
 * account in the model's tick section (the transfers an archive unlinks,
 * the archived accounts a bank close closes) must be ticked first.
 *
 * @param {ReturnType<typeof buildArchiveDialogModel>} model
 * @param {Iterable<string>} tickedAccountIds The accounts ticked in the tick section.
 * @returns {{enabled: boolean, reason: string}}
 */
function archiveConfirmState(model, tickedAccountIds) {
  if (model.refusal && !model.refusal.retryable) {
    return { enabled: false, reason: `${model.confirmLabel} is not available. The reason is at the top.` };
  }
  const ticked = new Set(tickedAccountIds || []);
  const listed = model.ticks ? model.ticks.accounts : [];
  const unticked = listed.filter(entry => !ticked.has(entry.accountId));
  if (unticked.length > 0) {
    const where = model.ticks.heading;
    return {
      enabled: false,
      reason: unticked.length === listed.length && listed.length > 1
        ? `Tick each account under ${where} to agree.`
        : `Tick ${unticked.length === 1 ? unticked[0].name : `the other ${unticked.length} accounts`} under ${where} to agree.`
    };
  }
  return { enabled: true, reason: '' };
}

/**
 * The preview the dialog redraws from when the action itself is refused.
 *
 * The refusal is the action's own 400 body, so it replaces the preview's
 * refusal and, when it names bills, the bills the dialog lists. A close
 * refusal carries the blocked accounts' own sections, which replace the
 * preview's.
 *
 * @param {object} preview The preview the dialog was drawn from.
 * @param {{error: string, reason?: string, blocking_bills?: Array<object>}} refusalBody
 * @returns {object}
 */
function archivePreviewWithRefusal(preview, refusalBody) {
  if (archiveDialogWording(preview.action).usesClosePreview) {
    return _closePreviewWithRefusal(preview, refusalBody);
  }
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
  if (archiveDialogWording(model.action).usesClosePreview) {
    return _closeSuccessMessage(model, body);
  }
  let message = `${model.successVerb} ${model.subjectName}.`;
  if (model.scope === ARCHIVE_SCOPE_SET) {
    const changedCount = Array.isArray(body.accounts_changed) ? body.accounts_changed.length : 0;
    message = `${model.successVerb} ${archiveCountText(changedCount, 'account')}.`;
  }
  const unlinked = archiveUnlinkedTotal(body.unlinked_transfers);
  if (unlinked > 0) {
    const label = body.catch_all_label || 'your catch-all category';
    message += ` ${archiveCountText(unlinked, 'transfer was', 'transfers were')} unlinked and moved to ${label}.`;
  }
  if (body.bank_unarchived && body.bank_unarchived.bank_name) {
    message += ` ${body.bank_unarchived.bank_name} is back too.`;
  }
  const banksBack = (Array.isArray(body.banks_unarchived) ? body.banks_unarchived : [])
    .map(bank => bank.bank_name)
    .filter(Boolean);
  if (banksBack.length) {
    message += ` ${_archiveNameList(banksBack)} ${banksBack.length === 1 ? 'is' : 'are'} back too.`;
  }
  return message;
}

// ── Closing and reopening ────────────────────────────────────
// A close preview says whether each account is finished: its balance, the
// bills and rows that block it, and the holdings Plaid last reported. The
// same model shape comes out, so the dialog draws it with the same code.

const _CLOSE_ROW_STATUS_TEXT = {
  future: 'Scheduled',
  missing: 'Missing',
  matched: 'Waiting on its match',
  orphaned: 'Orphaned',
  pending: 'Pending at the bank'
};

// The fields of one account's section in a close preview or refusal.
const _CLOSE_SECTION_FIELDS = [
  'allowed', 'blockers', 'sentence', 'balance', 'blocking_rows', 'blocking_bills',
  'plaid_holdings', 'holdings_checked_on_close', 'is_closed', 'is_hidden', 'is_archived',
  'last_transaction_date', 'plaid_connected', 'connection_status'
];

/**
 * The calendar date of a timestamp from the API, in the browser's zone.
 * @param {string|null} isoTimestamp Naive UTC, or with an offset.
 * @returns {string} 'YYYY-MM-DD', or '' when it cannot be read.
 */
function _archiveLocalIsoDate(isoTimestamp) {
  if (!isoTimestamp) return '';
  const raw = String(isoTimestamp);
  const hasZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw);
  const parsed = new Date(hasZone || !raw.includes('T') ? raw : `${raw}Z`);
  if (Number.isNaN(parsed.getTime())) return raw.slice(0, 10);
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const day = String(parsed.getDate()).padStart(2, '0');
  return `${parsed.getFullYear()}-${month}-${day}`;
}

/**
 * The rows that block a close, ready to list with a link to each.
 *
 * A row links to the transactions list searched for it. A row matched to
 * a bank row links to that bank row, which is the one the list draws, and
 * an orphaned row links to the Resolution Center, the only place it shows.
 *
 * @param {Array<{transaction_id: string, date: string|null, description: string, amount: string,
 *   status: string, account_name: string, past_forecast_horizon: boolean,
 *   listed_transaction_id: string}>} rows A preview's `blocking_rows`.
 * A close is also blocked by the waiting other half of a transfer, a row
 * that sits in an account not being closed. Such a row says so: read as a
 * row of the closing account, it sends the user to look for a transaction
 * that account does not have.
 *
 * @param {function(string): string} formatDate
 * @param {Array<string>} [closingAccountIds] The accounts the close is of.
 *   Without it every row reads as a row of its own account.
 * @returns {Array<{transactionId: string, name: string, meta: string, href: string, linkTitle: string}>}
 */
function closeBlockingRowItems(rows, formatDate, closingAccountIds) {
  if (!Array.isArray(rows)) return [];
  const closingIds = new Set(closingAccountIds || []);
  return rows.map(row => {
    const isOrphaned = row.status === 'orphaned';
    const listedId = row.listed_transaction_id || row.transaction_id;
    const isOtherHalf = closingIds.size > 0 && Boolean(row.account_id) && !closingIds.has(row.account_id);
    const accountName = row.account_name || 'another account';
    const metaParts = [
      row.date ? formatDate(row.date) : 'No date',
      _archiveMoneyText(row.amount),
      _CLOSE_ROW_STATUS_TEXT[row.status] || row.status || '',
      isOtherHalf ? `Other side of a transfer, in ${accountName}` : (row.account_name || '')
    ];
    if (row.past_forecast_horizon) metaParts.push('Dated past your forecast range');
    return {
      transactionId: row.transaction_id,
      name: row.description || 'Unnamed transaction',
      meta: metaParts.filter(Boolean).join(' · '),
      href: isOrphaned
        ? 'transactions.html?resolution=open'
        : `transactions.html?search=${encodeURIComponent(`txn:${listedId}`)}`,
      linkTitle: isOrphaned ? 'Open the Resolution Center, where orphaned transactions are listed' : 'Open this transaction'
    };
  });
}

/**
 * What Plaid last reported an account holds, as one sentence.
 * @param {{positions: number, value: string, read_at: string|null}} holdings A section's `plaid_holdings`.
 * @param {string} where e.g. 'in this account'.
 * @param {function(string): string} formatDate
 * @returns {string}
 */
function _closeHoldingsSentence(holdings, where, formatDate) {
  const readOn = _archiveLocalIsoDate(holdings.read_at);
  const asOf = readOn ? `, as of ${formatDate(readOn)}` : '';
  const positions = Number(holdings.positions) || 0;
  if (positions === 0) return `Plaid last reported no holdings ${where}${asOf}.`;
  return `Plaid last reported ${archiveCountText(positions, 'position')} worth `
    + `${_archiveMoneyText(holdings.value)} ${where}${asOf}.`;
}

/**
 * Whether a close preview's account section says the account cannot be
 * closed yet. The several-accounts picker greys an account on the same test.
 * @param {{allowed?: boolean, blockers?: string[]}} section
 * @returns {boolean}
 */
function closeSectionIsBlocked(section) {
  if (section.allowed === false) return true;
  return Array.isArray(section.blockers) && section.blockers.length > 0;
}

/**
 * Whether a close preview's account section is an archived account. A
 * section without the field is read as not archived.
 * @param {{is_archived?: boolean}} section
 * @returns {boolean}
 */
function closeSectionIsArchived(section) {
  return Boolean(section && section.is_archived);
}

/**
 * Why a blocked account cannot be closed: the API's own sentence for it,
 * or a plain one when the section carries none. The dialog and the
 * several-accounts picker both show this.
 * @param {{sentence?: string|null}} section
 * @returns {string}
 */
function closeSectionReason(section) {
  return section.sentence || 'It is not finished, so it cannot be closed yet.';
}

/** One account's lines inside a bank's or a set's close dialog. */
function _closeAccountGroup(section, formatDate) {
  const lines = [`Balance ${_archiveMoneyText(section.balance)}`];
  if (closeSectionIsBlocked(section)) {
    lines.push(closeSectionReason(section));
  } else {
    lines.push('Ready to close');
  }
  if (section.plaid_holdings) {
    lines.push(_closeHoldingsSentence(section.plaid_holdings, 'in it', formatDate));
  }
  if (section.is_hidden) lines.push('Hidden as well; closing does not change that');
  return {
    name: section.account_name || 'An account',
    lines,
    tags: closeSectionIsArchived(section) ? ['Archived'] : []
  };
}

/**
 * The tick section of a bank close that can go ahead: each archived account
 * under the bank is closed with the rest, so each needs its own tick, as
 * each account an archive unlinks does. Null when none is archived.
 * @param {Array<object>} accountSections The preview's `accounts`.
 * @returns {{heading: string, lead: string, accounts: Array<{accountId: string, name: string, detail: string}>, notes: string[]}|null}
 */
function _closeArchivedTicks(accountSections) {
  const archived = accountSections.filter(section => closeSectionIsArchived(section) && !section.is_closed);
  if (archived.length === 0) return null;
  const single = archived.length === 1;
  const subject = single
    ? `${archived[0].account_name || 'An account'} is archived, and closing the bank closes it too.`
    : `${archiveCountText(archived.length, 'account')} under this bank are archived, and closing the bank closes them too.`;
  return {
    heading: 'Archived accounts to close',
    lead: `${subject} Tick ${single ? 'it' : 'each one'} to agree.`,
    accounts: archived.map(section => ({
      accountId: section.account_id,
      name: section.account_name || 'An account',
      detail: `Balance ${_archiveMoneyText(section.balance)}`
    })),
    notes: [
      `${single ? 'It stays' : 'They stay'} archived, so ${single ? 'its' : 'their'} transactions stay out of your books.`,
      'To keep an archived account open, cancel, then delete it, or move it to another bank if it was never '
        + 'connected to Plaid.'
    ]
  };
}

/** The sections of a close that is described before it is made. */
function _closeSections(preview, scope, accountSections, investmentIds, formatDate) {
  const isAccount = scope === ARCHIVE_SCOPE_ACCOUNT;
  const sections = [];

  sections.push({
    key: 'kept',
    heading: 'What stays',
    lines: [
      `${isAccount ? 'Its' : 'Their'} transactions stay in the transactions list, the reports, the Budget and net worth.`,
      'You can still change a category, a memo, a name or the reviewed mark, hide or split a transaction, '
        + 'and link or unlink a transfer.'
    ]
  });

  const whereLines = isAccount
    ? [
      'On the Transactions page it moves to Closed, inside Hidden Accounts. A click there still lists its transactions.',
      'It is no longer offered when you pick an account for a transaction, a transfer or a bill.'
    ]
    : [
      'On the Transactions page they move to Closed, inside Hidden Accounts. A click there still lists an '
        + "account's transactions.",
      'They are no longer offered when you pick an account for a transaction, a transfer or a bill.'
    ];
  if (isAccount && preview.is_hidden) whereLines.push('It is hidden as well, and closing does not change that.');
  sections.push({ key: 'where', heading: 'Where it shows', lines: whereLines });

  sections.push({
    key: 'connection',
    heading: 'The bank connection',
    lines: _closeConnectionLines(preview, scope, accountSections)
  });

  const holdingsLines = [];
  if (isAccount) {
    if (preview.plaid_holdings) {
      holdingsLines.push(_closeHoldingsSentence(preview.plaid_holdings, 'in this account', formatDate));
    }
    if (preview.holdings_checked_on_close) {
      holdingsLines.push(`${preview.plaid_holdings ? 'They are checked again' : 'Its holdings are checked'} with Plaid `
        + 'when you press Close. If Plaid cannot be reached, the account is not closed.');
    }
    if (preview.plaid_holdings || preview.holdings_checked_on_close || investmentIds.has(preview.account_id)) {
      holdingsLines.push('Closing forgets the holdings recorded for this account, and no holdings file is '
        + 'accepted for it while it is closed.');
    }
  } else {
    const checked = accountSections.some(section => section.holdings_checked_on_close);
    const holdsAny = accountSections.some(section =>
      section.plaid_holdings || section.holdings_checked_on_close || investmentIds.has(section.account_id));
    if (checked) {
      holdingsLines.push('For each connected investment account, holdings are checked again with Plaid when you '
        + 'press Close. If Plaid cannot be reached, nothing is closed.');
    }
    if (holdsAny) {
      holdingsLines.push('Closing forgets the holdings recorded for each investment account, and no holdings file '
        + 'is accepted for a closed account.');
    }
  }
  if (holdingsLines.length) sections.push({ key: 'holdings', heading: 'Holdings', lines: holdingsLines });

  return sections;
}

/** What a close does to the Plaid connection, and what a new bank row then does. */
function _closeConnectionLines(preview, scope, accountSections) {
  const reopens = 'A new transaction from the bank reopens its account by itself and arrives unreviewed. '
    + 'A change to a transaction already there does not.';
  if (scope === ARCHIVE_SCOPE_BANK) {
    if (preview.disconnects_plaid) {
      return [
        'Closing this bank also disconnects it from Plaid, once every account has passed its checks. '
          + 'Its sync and its monthly Plaid fee stop.',
        'The disconnect cannot be undone. Its accounts become manual accounts, and the bank can be connected again later.'
      ];
    }
    if (preview.plaid_connected) {
      return ['This bank is partway through a reconnection, so it cannot be disconnected yet. '
        + 'Its accounts can still be closed one at a time.'];
    }
    return ['This bank has no Plaid connection, so its accounts stay closed until you reopen them.'];
  }
  if (scope === ARCHIVE_SCOPE_SET) {
    if (!accountSections.some(section => section.plaid_connected)) {
      return ['None of these accounts is connected to a bank, so each stays closed until you reopen it.'];
    }
    return [
      'A connected bank stays connected to Plaid and keeps syncing. To disconnect a bank as well, use Close Bank on that bank.',
      reopens
    ];
  }
  if (!preview.plaid_connected) {
    return ['This account has no bank connection, so it stays closed until you reopen it.'];
  }
  return [
    'Its bank stays connected to Plaid and keeps syncing. To disconnect the bank as well, use Close Bank on the bank.',
    'A new transaction from the bank reopens this account by itself and arrives unreviewed. '
      + 'A change to a transaction already there does not.'
  ];
}

/** The sections of a reopen: where the account goes, and the bills that stay off. */
function _reopenSections(preview, investmentIds, formatDate) {
  const sections = [];
  sections.push({
    key: 'where',
    heading: 'Where it shows',
    lines: [preview.is_hidden
      ? 'It is hidden, so on the Transactions page it moves from Closed to the rest of Hidden Accounts, and it is '
        + 'still not offered when you pick an account. Unhide it to bring it back among your other accounts.'
      : 'It goes back among your accounts on the Transactions page and is offered again when you pick an account.']
  });

  const pausedBills = archiveBlockingBillItems(preview.paused_bills, formatDate);
  if (pausedBills.length) {
    const single = pausedBills.length === 1;
    sections.push({
      key: 'bills',
      heading: 'Bills',
      lines: [`${archiveCountText(pausedBills.length, 'bill')} on this account ${single ? 'is' : 'are'} paused and `
        + `${single ? 'stays' : 'stay'} paused. Resume ${single ? 'it' : 'each one'} on the Bills page when you want `
        + `${single ? 'it' : 'them'} back.`],
      items: pausedBills.map(bill => ({
        name: bill.name,
        href: bill.href,
        meta: `${bill.when} · ${bill.direction}`,
        linkTitle: 'Open this bill'
      }))
    });
  } else {
    sections.push({ key: 'bills', heading: 'Bills', lines: ['No paused bill uses this account.'] });
  }

  if (preview.plaid_connected) {
    sections.push({
      key: 'connection',
      heading: 'The bank connection',
      lines: ['Its bank is connected, so new transactions sync into it as before.']
    });
  }
  if (investmentIds.has(preview.account_id)) {
    sections.push({
      key: 'holdings',
      heading: 'Holdings',
      lines: ['It starts with no holdings. The next holdings sync or holdings file fills them in.']
    });
  }
  return sections;
}

/**
 * Build the dialog's model from a close preview. See buildArchiveDialogModel
 * for the arguments and the shape returned.
 */
function _buildCloseDialogModel(preview, scope, wording, formatDate, options) {
  const isAccount = scope === ARCHIVE_SCOPE_ACCOUNT;
  const isBank = scope === ARCHIVE_SCOPE_BANK;
  const isReopen = preview.action === 'reopen';
  const investmentIds = new Set(options.investmentAccountIds || []);
  const accountSections = isAccount ? [preview] : (Array.isArray(preview.accounts) ? preview.accounts : []);

  let subjectName;
  if (isBank) subjectName = preview.bank_name || 'This bank';
  else if (isAccount) subjectName = preview.account_name || 'This account';
  else subjectName = archiveCountText(accountSections.length, 'account');
  const subtitle = isAccount && preview.bank_name && preview.bank_name !== subjectName
    ? `${subjectName} · ${preview.bank_name}`
    : subjectName;

  let refusal = null;
  if (!isReopen && (preview.refusal || preview.allowed === false)) {
    const refusalBody = preview.refusal || {};
    const blockedSections = accountSections.filter(closeSectionIsBlocked);
    const holdings = blockedSections
      .filter(section => section.plaid_holdings && (section.blockers || []).includes('plaid_holdings'))
      .map(section => _closeHoldingsSentence(
        section.plaid_holdings,
        isAccount ? 'in this account' : `in ${section.account_name || 'an account'}`,
        formatDate
      ));
    refusal = {
      sentence: refusalBody.error
        || (isAccount && preview.sentence)
        || `This cannot be ${wording.success.toLowerCase()} right now.`,
      // One account's own reason is the sentence itself; a bank or a set
      // names the accounts in its sentence and gives each one's reason here.
      accounts: isAccount ? [] : blockedSections.map(section => ({
        name: section.account_name || 'An account',
        sentence: closeSectionReason(section)
      })),
      bills: archiveBlockingBillItems(preview.blocking_bills, formatDate),
      rows: closeBlockingRowItems(
        preview.blocking_rows, formatDate, accountSections.map(section => section.account_id).filter(Boolean)),
      holdings,
      retryable: refusalBody.reason === 'holdings_check_failed'
    };
  }

  const sections = isReopen
    ? _reopenSections(preview, investmentIds, formatDate)
    : _closeSections(preview, scope, accountSections, investmentIds, formatDate);

  const trailingSections = [];
  const alreadyClosed = Array.isArray(preview.already_closed) ? preview.already_closed : [];
  if (!isReopen && alreadyClosed.length) {
    const names = _archiveNameList(alreadyClosed.map(entry => entry.account_name || 'An account'));
    const single = alreadyClosed.length === 1;
    trailingSections.push({
      key: 'already-closed',
      heading: 'Already closed',
      lines: [`${names} ${single ? 'is' : 'are'} closed already and ${single ? 'is left as it is' : 'are left as they are'}.`]
    });
  }

  const groups = !isAccount && !isReopen
    ? accountSections.map(section => _closeAccountGroup(section, formatDate))
    : [];

  // A refusal that can be tried again (Plaid could not be asked) still
  // closes the archived accounts when it goes through, so they keep their ticks.
  const closeCanGoAhead = !refusal || refusal.retryable;
  const ticks = scope === ARCHIVE_SCOPE_BANK && !isReopen && closeCanGoAhead
    ? _closeArchivedTicks(accountSections)
    : null;

  return {
    action: preview.action,
    scope,
    title: wording.title[scope] || wording.title[ARCHIVE_SCOPE_ACCOUNT],
    subtitle,
    subjectName,
    confirmLabel: wording.confirmLabel,
    busyLabel: wording.busyLabel,
    confirmKind: wording.confirmKind,
    refusal,
    meaning: wording.meaning(scope, preview),
    sections,
    ticks,
    trailingSections,
    groups,
    successVerb: wording.success
  };
}

/** Every entry of `listKey` across the sections, the first time each id appears. */
function _closeListedOnce(sections, listKey, idKey) {
  const seenIds = new Set();
  const entries = [];
  sections.forEach(section => {
    (section[listKey] || []).forEach(entry => {
      if (seenIds.has(entry[idKey])) return;
      seenIds.add(entry[idKey]);
      entries.push(entry);
    });
  });
  return entries;
}

/**
 * A close preview with the action's refusal folded in.
 *
 * One account's refusal is that account's section, flat in the body. A
 * bank's or a set's lists the blocked accounts' sections in `accounts`;
 * an account it leaves out passed the action's checks, so its section is
 * cleared of blockers. A refusal with no sections (the holdings could not
 * be checked, the bank is still reconnecting) changes only the sentence.
 */
function _closePreviewWithRefusal(preview, refusalBody) {
  const next = { ...preview, allowed: false, refusal: { ...refusalBody } };
  const refused = Array.isArray(refusalBody.accounts) ? refusalBody.accounts : null;

  if (Array.isArray(preview.accounts)) {
    if (!refused) return next;
    const refusedById = new Map(refused.map(section => [section.account_id, section]));
    const knownIds = new Set(preview.accounts.map(section => section.account_id));
    next.accounts = preview.accounts.map(section => refusedById.get(section.account_id) || {
      ...section, allowed: true, blockers: [], sentence: null, blocking_rows: [], blocking_bills: []
    });
    refused.forEach(section => {
      if (!knownIds.has(section.account_id)) next.accounts.push(section);
    });
    next.blocking_rows = _closeListedOnce(next.accounts, 'blocking_rows', 'transaction_id');
    next.blocking_bills = _closeListedOnce(next.accounts, 'blocking_bills', 'bill_id');
    return next;
  }

  if (Array.isArray(refusalBody.blockers)) {
    _CLOSE_SECTION_FIELDS.forEach(field => {
      if (field in refusalBody) next[field] = refusalBody[field];
    });
    next.allowed = false;
  }
  return next;
}

/** The line shown once a close or a reopen succeeds. */
function _closeSuccessMessage(model, result) {
  if (model.action === 'reopen') {
    const pausedCount = Array.isArray(result.paused_bills) ? result.paused_bills.length : 0;
    if (pausedCount === 0) return `Reopened ${model.subjectName}.`;
    return `Reopened ${model.subjectName}. ${archiveCountText(pausedCount, 'bill')} on it `
      + `${pausedCount === 1 ? 'stays' : 'stay'} paused.`;
  }
  if (model.scope === ARCHIVE_SCOPE_BANK) {
    const closedCount = Number(result.accounts_closed) || 0;
    let message = `Closed ${model.subjectName}: ${archiveCountText(closedCount, 'account')} closed.`;
    if (result.disconnected) message += ' It was disconnected from Plaid.';
    return message;
  }
  if (model.scope === ARCHIVE_SCOPE_SET) {
    const closedCount = Array.isArray(result.accounts_closed) ? result.accounts_closed.length : 0;
    return `Closed ${archiveCountText(closedCount, 'account')}.`;
  }
  return `Closed ${model.subjectName}.`;
}
