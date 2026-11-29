// ============================================================
// accounts/archive-dialog.js — The archive and close dialog
// The only way this page archives, unarchives, closes or reopens an
// account or a bank. It asks the API what the change will do, shows
// it, and sends the change only once the user confirms. A refusal
// from the server redraws the dialog; it never closes it. The words
// come from archive-dialog-text.js.
//
// The dialog has two modes, picked by the caller: archiving (an
// archive preview, which describes an archive or an unarchive) and
// closing (a close preview, which describes a close or a reopen).
// ============================================================

const ARCHIVE_DIALOG_MODE_ARCHIVE = 'archive';
const ARCHIVE_DIALOG_MODE_CLOSE = 'close';

// What the dialog shows while its preview loads, before the preview's
// `action` says which of a mode's two changes this is.
const _ARCHIVE_DIALOG_LOADING = {
  archive: {
    title: { account: 'Archive or Unarchive Account', bank: 'Archive or Unarchive Bank', accounts: 'Archive or Unarchive Accounts' },
    confirmLabel: 'Archive'
  },
  close: {
    title: { account: 'Close or Reopen Account', bank: 'Close Bank', accounts: 'Close Accounts' },
    confirmLabel: 'Close'
  }
};

/**
 * The open dialog: what it is about, the preview it was drawn from,
 * the model built from that preview, and the accounts ticked so far.
 * Null while the dialog is closed.
 */
let _archiveDialog = null;

/**
 * Open the dialog for an account, a bank, or several accounts.
 *
 * Which of a mode's two changes is described is the preview's call: an
 * archive preview describes the archive of a live account and the
 * unarchive of an archived one; a close preview describes the close of
 * an open account and the reopen of a closed one.
 *
 * For one account or one bank, the dialog fetches the preview and sends
 * the change itself. For several accounts (ARCHIVE_SCOPE_SET) the caller
 * hands over the preview it already asked for and the function that sends
 * the change, since only the caller knows what was picked.
 *
 * @param {string} scope ARCHIVE_SCOPE_ACCOUNT, ARCHIVE_SCOPE_BANK or ARCHIVE_SCOPE_SET.
 * @param {string|null} subjectId The account or bank id; null for ARCHIVE_SCOPE_SET.
 * @param {{mode?: string, preview?: object, send?: function(string): Promise<object>, onBack?: function(): void}} [options]
 *   mode: ARCHIVE_DIALOG_MODE_ARCHIVE (the default) or ARCHIVE_DIALOG_MODE_CLOSE.
 *   preview: a preview already fetched; the dialog then asks for none.
 *   send: sends the change and resolves with the action's response, or
 *   rejects with an Error whose `payload` is the API's 400 body. It is
 *   given the preview's `action`. Required for ARCHIVE_SCOPE_SET.
 *   onBack: when given, the footer shows Back, which closes the dialog and
 *   calls it, so the caller can return to whatever opened the dialog.
 */
async function openArchiveDialog(scope, subjectId, options = {}) {
  const mode = options.mode === ARCHIVE_DIALOG_MODE_CLOSE ? ARCHIVE_DIALOG_MODE_CLOSE : ARCHIVE_DIALOG_MODE_ARCHIVE;
  const state = {
    scope,
    subjectId,
    mode,
    send: typeof options.send === 'function' ? options.send : null,
    onBack: typeof options.onBack === 'function' ? options.onBack : null,
    preview: null,
    model: null,
    ticked: new Set(),
    busy: false,
    returnFocusTo: document.activeElement
  };
  _archiveDialog = state;

  _archiveDialogShowLoading(scope, mode);
  document.getElementById('archive-modal').classList.remove('hidden');
  const closeButton = document.querySelector('#archive-modal .modal-close');
  if (closeButton) closeButton.focus();

  if (options.preview) {
    _archiveDialogDraw(options.preview);
    return;
  }

  let preview;
  try {
    preview = mode === ARCHIVE_DIALOG_MODE_CLOSE
      ? await apiFetchClosePreview(scope, subjectId)
      : await apiFetchArchivePreview(scope, subjectId);
  } catch (previewError) {
    if (_archiveDialog !== state) return;
    _archiveDialogShowLoadError(previewError.message);
    return;
  }
  if (_archiveDialog !== state) return;
  _archiveDialogDraw(preview);
}

/**
 * Open the dialog in its closing mode for an account or a bank: the close
 * of an open account, the reopen of a closed one, or the close of a bank.
 *
 * @param {string} scope ARCHIVE_SCOPE_ACCOUNT or ARCHIVE_SCOPE_BANK.
 * @param {string} subjectId The account or bank id.
 */
function openCloseDialog(scope, subjectId) {
  return openArchiveDialog(scope, subjectId, { mode: ARCHIVE_DIALOG_MODE_CLOSE });
}

function closeArchiveDialog() {
  const state = _archiveDialog;
  if (state && state.busy) return;
  _archiveDialog = null;
  document.getElementById('archive-modal').classList.add('hidden');
  document.getElementById('archive-modal-body').innerHTML = '';
  const target = state ? state.returnFocusTo : null;
  if (target && document.contains(target) && typeof target.focus === 'function') {
    target.focus({ preventScroll: true });
  }
}

/** Back: close the dialog and return to what opened it, unless a request is running. */
function archiveDialogBack() {
  const state = _archiveDialog;
  if (!state || state.busy || !state.onBack) return;
  const onBack = state.onBack;
  state.returnFocusTo = null;
  closeArchiveDialog();
  onBack();
}

/** A click on the backdrop, or Escape, closes the dialog unless a request is running. */
function onArchiveModalBackdropClick(event) {
  if (event.target === event.currentTarget) closeArchiveDialog();
}

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !_archiveDialog) return;
  event.preventDefault();
  closeArchiveDialog();
});

// ── Drawing ──────────────────────────────────────────────────

function _archiveDialogShowLoading(scope, mode) {
  const loading = _ARCHIVE_DIALOG_LOADING[mode];
  document.getElementById('archive-modal-title').textContent = loading.title[scope] || loading.title[ARCHIVE_SCOPE_ACCOUNT];
  document.getElementById('archive-modal-subtitle').textContent = '';
  document.getElementById('archive-modal-body').innerHTML =
    '<div class="archive-loading">Checking what this will change…</div>';
  _archiveDialogSetFooter({ label: loading.confirmLabel, kind: 'warn', enabled: false, reason: '', showConfirm: true });
}

function _archiveDialogShowLoadError(message) {
  const state = _archiveDialog;
  const loading = _ARCHIVE_DIALOG_LOADING[state ? state.mode : ARCHIVE_DIALOG_MODE_ARCHIVE];
  document.getElementById('archive-modal-body').innerHTML =
    `<div class="form-error" role="alert">${_escapeHtml(message || 'Could not load what this will change.')}</div>`;
  _archiveDialogSetFooter({ label: loading.confirmLabel, kind: 'warn', enabled: false, reason: '', showConfirm: false });
}

/**
 * The investment accounts among those a close preview names. The preview
 * does not carry an account's type, and the holdings lines depend on it.
 * @param {object} preview
 * @returns {string[]} Account ids.
 */
function _archiveDialogInvestmentIds(preview) {
  const namedIds = new Set();
  if (preview.account_id) namedIds.add(preview.account_id);
  (preview.accounts || []).forEach(section => namedIds.add(section.account_id));
  return accountsCache
    .filter(account => namedIds.has(account.account_id)
      && (account.account_category || '').toLowerCase() === 'investment')
    .map(account => account.account_id);
}

/**
 * Draw the dialog from a preview (or a preview with a refusal folded in).
 * Ticks already made on accounts still listed are kept.
 */
function _archiveDialogDraw(preview) {
  const state = _archiveDialog;
  if (!state) return;
  state.preview = preview;
  state.model = buildArchiveDialogModel(preview, state.scope, {
    formatDate,
    investmentAccountIds: _archiveDialogInvestmentIds(preview)
  });
  const model = state.model;

  const listedIds = new Set(model.ticks ? model.ticks.accounts.map(entry => entry.accountId) : []);
  state.ticked = new Set([...state.ticked].filter(accountId => listedIds.has(accountId)));

  document.getElementById('archive-modal-title').textContent = model.title;
  document.getElementById('archive-modal-subtitle').textContent = model.subtitle;
  document.getElementById('archive-modal-body').innerHTML = _archiveDialogBodyHtml(model, state.ticked);

  document.querySelectorAll('#archive-modal-body .archive-tick input[type="checkbox"]').forEach(box => {
    box.addEventListener('change', _onArchiveTickChange);
  });
  _archiveDialogRefreshFooter();
}

function _archiveDialogBodyHtml(model, ticked) {
  let html = '';

  if (model.refusal) {
    const refusal = model.refusal;
    html += `<div class="archive-refusal" role="alert">
      <p class="archive-refusal-sentence">${_escapeHtml(refusal.sentence)}</p>
      ${refusal.accounts.length ? `<ul class="archive-refusal-accounts">${refusal.accounts.map(entry => `
        <li><strong>${_escapeHtml(entry.name)}</strong>: ${_escapeHtml(entry.sentence)}</li>`).join('')}</ul>` : ''}
      ${refusal.holdings.map(line => `<p class="archive-refusal-detail">${_escapeHtml(line)}</p>`).join('')}
      ${refusal.bills.length ? `${refusal.rows.length ? '<h4 class="archive-refusal-heading">Bills</h4>' : ''}
        ${_archiveLinkListHtml(refusal.bills.map(bill => ({
          name: bill.name, href: bill.href, meta: `${bill.when} · ${bill.direction}`, linkTitle: 'Open this bill'
        })))}` : ''}
      ${refusal.rows.length ? `<h4 class="archive-refusal-heading">Transactions still waiting on you</h4>
        ${_archiveLinkListHtml(refusal.rows)}` : ''}
    </div>`;
  }

  html += '<div class="archive-server-error form-error hidden" role="alert"></div>';
  html += `<p class="archive-meaning">${_escapeHtml(model.meaning)}</p>`;

  for (const section of model.sections) {
    html += _archiveSectionHtml(section);
  }

  // The one tick section: the transfers an archive unlinks, or the archived
  // accounts a bank close closes with the rest.
  if (model.ticks) {
    const ticks = model.ticks;
    html += `<section class="archive-section archive-ticks">
      <h3 class="archive-section-heading">${_escapeHtml(ticks.heading)}</h3>
      <p>${_escapeHtml(ticks.lead)}</p>
      <div class="archive-tick-list">
        ${ticks.accounts.map(entry => `
          <label class="archive-tick">
            <input type="checkbox" data-account-id="${_escapeHtml(entry.accountId)}"${ticked.has(entry.accountId) ? ' checked' : ''}>
            <span class="archive-tick-name">${_escapeHtml(entry.name)}</span>
            <span class="archive-tick-detail">${_escapeHtml(entry.detail)}</span>
          </label>`).join('')}
      </div>
      <ul class="archive-notes">
        ${ticks.notes.map(note => `<li>${_escapeHtml(note)}</li>`).join('')}
      </ul>
    </section>`;
  }

  for (const section of model.trailingSections) {
    html += _archiveSectionHtml(section);
  }

  if (model.groups.length) {
    html += `<section class="archive-section">
      <h3 class="archive-section-heading">By account</h3>
      <div class="archive-group-list">
        ${model.groups.map(group => `
          <div class="archive-group">
            <div class="archive-group-name">${_escapeHtml(group.name)}${(group.tags || []).map(tag =>
              ` <span class="badge badge-archived account-set-tag">${_escapeHtml(tag)}</span>`).join('')}</div>
            <ul class="archive-group-lines">
              ${group.lines.map(line => `<li>${_escapeHtml(line)}</li>`).join('')}
            </ul>
          </div>`).join('')}
      </div>
    </section>`;
  }

  return html;
}

function _archiveSectionHtml(section) {
  return `<section class="archive-section archive-section-${_escapeHtml(section.key)}">
    <h3 class="archive-section-heading">${_escapeHtml(section.heading)}</h3>
    ${section.lines.map(line => `<p>${_escapeHtml(line)}</p>`).join('')}
    ${section.items && section.items.length ? _archiveLinkListHtml(section.items) : ''}
  </section>`;
}

/**
 * A list of things to open: a bill, or a transaction still waiting.
 * @param {Array<{name: string, href: string, meta: string, linkTitle?: string}>} items
 * @returns {string}
 */
function _archiveLinkListHtml(items) {
  return `<ul class="archive-bill-list">${items.map(item => `
    <li class="archive-bill">
      <a class="archive-bill-name" href="${_escapeHtml(item.href)}"${item.linkTitle ? ` title="${_escapeHtml(item.linkTitle)}"` : ''}>${_escapeHtml(item.name)}</a>
      <span class="archive-bill-meta">${_escapeHtml(item.meta)}</span>
    </li>`).join('')}</ul>`;
}

function _onArchiveTickChange(event) {
  const state = _archiveDialog;
  if (!state) return;
  const accountId = event.target.dataset.accountId;
  if (event.target.checked) state.ticked.add(accountId);
  else state.ticked.delete(accountId);
  _archiveDialogRefreshFooter();
}

function _archiveDialogRefreshFooter() {
  const state = _archiveDialog;
  if (!state || !state.model) return;
  const confirmState = archiveConfirmState(state.model, state.ticked);
  _archiveDialogSetFooter({
    label: state.busy ? state.model.busyLabel : state.model.confirmLabel,
    kind: state.model.confirmKind,
    enabled: confirmState.enabled && !state.busy,
    reason: confirmState.reason,
    showConfirm: true
  });
}

/**
 * Set the footer. A blocked confirm stays on screen, disabled, with why.
 */
function _archiveDialogSetFooter({ label, kind, enabled, reason, showConfirm }) {
  const confirmButton = document.getElementById('archive-modal-confirm');
  const reasonEl = document.getElementById('archive-modal-reason');
  confirmButton.textContent = label;
  confirmButton.className = kind === 'primary' ? 'btn-primary' : 'btn-warn';
  confirmButton.disabled = !enabled;
  confirmButton.title = enabled ? '' : reason;
  confirmButton.classList.toggle('hidden', !showConfirm);
  reasonEl.textContent = enabled ? '' : reason;

  const state = _archiveDialog;
  const backButton = document.getElementById('archive-modal-back');
  if (backButton) {
    backButton.classList.toggle('hidden', !(state && state.onBack));
    backButton.disabled = Boolean(state && state.busy);
  }
}

function _archiveDialogShowServerError(message) {
  const box = document.querySelector('#archive-modal-body .archive-server-error');
  if (!box) return;
  box.textContent = message || '';
  box.classList.toggle('hidden', !message);
  if (message) box.scrollIntoView({ block: 'nearest' });
}

// ── Confirming ───────────────────────────────────────────────

async function confirmArchiveDialog() {
  const state = _archiveDialog;
  if (!state || !state.model || state.busy) return;
  if (!archiveConfirmState(state.model, state.ticked).enabled) return;

  state.busy = true;
  _archiveDialogShowServerError('');
  _archiveDialogRefreshFooter();

  let result;
  try {
    result = state.send
      ? await state.send(state.model.action)
      : await _sendArchiveChange(state.scope, state.subjectId, state.model.action);
  } catch (actionError) {
    if (_archiveDialog !== state) return;
    state.busy = false;
    const body = actionError.payload;
    if (body && body.reason) {
      // The action's own refusal: redraw from it so the dialog shows why.
      _archiveDialogDraw(archivePreviewWithRefusal(state.preview, body));
    } else {
      _archiveDialogRefreshFooter();
      _archiveDialogShowServerError(actionError.message);
    }
    return;
  }

  const message = archiveSuccessMessage(state.model, result);
  state.busy = false;
  closeArchiveDialog();
  // An archive drops or returns this account's rows and unlinks transfers in
  // other accounts; a close or a reopen changes which rows the list lets
  // the user edit. Either way the cached list is out of date.
  markTransactionCacheStale();
  showToast(message, 'success');
  await reloadAndReselect();
}

/**
 * Send the change the dialog describes for one account or one bank.
 * @param {string} scope ARCHIVE_SCOPE_ACCOUNT or ARCHIVE_SCOPE_BANK.
 * @param {string} subjectId The account or bank id.
 * @param {string} action The preview's `action`: archive, unarchive, close or reopen.
 * @returns {Promise<object>} The action's response.
 */
function _sendArchiveChange(scope, subjectId, action) {
  if (scope !== ARCHIVE_SCOPE_ACCOUNT && scope !== ARCHIVE_SCOPE_BANK) {
    return Promise.reject(new Error('This dialog was opened without a way to send its change.'));
  }
  if (action === 'close' || action === 'reopen') {
    if (scope === ARCHIVE_SCOPE_BANK) return apiCloseBank(subjectId);
    return apiUpdateAccount(subjectId, { is_closed: action === 'close' });
  }
  const archiving = action === 'archive';
  if (scope === ARCHIVE_SCOPE_BANK) {
    return archiving ? apiArchiveBank(subjectId) : apiUnarchiveBank(subjectId);
  }
  return apiUpdateAccount(subjectId, { is_archived: archiving });
}
