// ============================================================
// accounts/account-set-picker.js — The several-accounts picker
// Archive, unarchive or close several accounts at once. The picker
// lists the accounts the mode applies to, grouped by bank, greys the
// ones the action would refuse, and on Next opens the archive dialog
// on the ticked set. Back in that dialog returns here with the ticks
// kept. What is listed, greyed and sent comes from
// account-set-picker-text.js.
// ============================================================

/**
 * The open picker: its mode, the preview that greys accounts, the model
 * drawn, and the ticks. Kept while the archive dialog is open on the
 * ticked set, so Back can return to it. Null before the first open.
 */
let _accountSetPicker = null;

const _ACCOUNT_SET_ENTRIES = [
  {
    mode: ACCOUNT_SET_MODE_ARCHIVE,
    title: 'Archive Several Accounts',
    description: 'For accounts that are not yours, from any of your banks. Archived together, the transfers '
      + 'between them stay linked.',
    buttonLabel: 'Archive accounts…',
    buttonClass: 'btn-warn btn-sm',
    tooltipId: 'info-archive-accounts',
    tooltip: 'Lists every open account that is not archived, grouped by bank. An account used by an active bill '
      + 'is greyed, with the bill named. Ticking every account of a bank archives the bank too. Next shows what '
      + 'will change before anything is archived.'
  },
  {
    mode: ACCOUNT_SET_MODE_UNARCHIVE,
    title: 'Unarchive Several Accounts',
    description: 'Bring archived accounts back into your books. Brought back together, the transfers between '
      + 'them stay linked.',
    buttonLabel: 'Unarchive accounts…',
    buttonClass: 'btn-action',
    tooltipId: 'info-unarchive-accounts',
    tooltip: 'Lists every archived account, grouped by bank. Ticking every account of an archived bank brings '
      + 'the bank back too. Next shows what will change before anything is unarchived.'
  },
  {
    mode: ACCOUNT_SET_MODE_CLOSE,
    title: 'Close Several Accounts',
    description: 'For accounts of yours that are finished, from any of your banks. Each one\'s balance history '
      + 'is frozen, and its bank stays connected.',
    buttonLabel: 'Close accounts…',
    buttonClass: 'btn-warn btn-sm',
    tooltipId: 'info-close-accounts',
    tooltip: 'Lists every open account that is not archived, grouped by bank. An account that is not finished '
      + 'is greyed with its reason: a balance, an active bill, a transaction still waiting on you, or holdings '
      + 'Plaid still reports. Next shows what will change before anything is closed. To disconnect a bank as '
      + 'well, use Close Bank on that bank.'
  }
];

/**
 * The page's entries into the picker, one action row per mode. A mode with
 * nothing to list shows its button disabled with the reason.
 * @returns {string} HTML.
 */
function buildAccountSetActions() {
  return _ACCOUNT_SET_ENTRIES.map(entry => {
    const model = buildAccountSetPickerModel(banksCache, entry.mode);
    const buttonHtml = model.listedCount === 0
      ? `<span class="action-disabled-wrap" title="${_escapeHtml(model.empty)}"><button class="${entry.buttonClass}" disabled>${_escapeHtml(entry.buttonLabel)}</button></span>`
      : `<button class="${entry.buttonClass}" onclick="openAccountSetPicker('${entry.mode}')">${_escapeHtml(entry.buttonLabel)}</button>`;
    return _actionItem(
      entry.title,
      _escapeHtml(model.listedCount === 0 ? model.empty : entry.description),
      buttonHtml,
      entry.tooltipId,
      _escapeHtml(entry.tooltip)
    );
  }).join('');
}

/**
 * Open the picker in a mode, with nothing ticked. For archive and close it
 * asks for one preview of every listed account, to grey the ones the
 * action would refuse.
 * @param {string} mode ACCOUNT_SET_MODE_ARCHIVE, _UNARCHIVE or _CLOSE.
 */
async function openAccountSetPicker(mode) {
  document.getElementById('accounts-sidebar').classList.remove('open');
  const checkRequest = accountSetCheckRequest(banksCache, mode);
  const state = {
    mode,
    preview: null,
    checking: Boolean(checkRequest),
    checkFailed: false,
    model: null,
    ticked: new Set(),
    busy: false,
    returnFocusTo: document.activeElement
  };
  _accountSetPicker = state;
  _accountSetPickerDraw();
  _accountSetPickerShow();

  if (!checkRequest) return;
  try {
    state.preview = mode === ACCOUNT_SET_MODE_CLOSE
      ? await apiFetchAccountSetClosePreview(checkRequest.account_ids)
      : await apiFetchAccountSetArchivePreview(checkRequest);
  } catch (checkError) {
    console.warn('Could not check the accounts for the picker:', checkError.message);
    state.checkFailed = true;
  }
  if (_accountSetPicker !== state) return;
  state.checking = false;
  _accountSetPickerDraw();
}

function _accountSetPickerShow() {
  document.getElementById('account-set-modal').classList.remove('hidden');
  const closeButton = document.querySelector('#account-set-modal .modal-close');
  if (closeButton) closeButton.focus();
}

function closeAccountSetPicker() {
  const state = _accountSetPicker;
  if (state && state.busy) return;
  _accountSetPicker = null;
  document.getElementById('account-set-modal').classList.add('hidden');
  document.getElementById('account-set-modal-body').innerHTML = '';
  const target = state ? state.returnFocusTo : null;
  if (target && document.contains(target) && typeof target.focus === 'function') {
    target.focus({ preventScroll: true });
  }
}

function onAccountSetModalBackdropClick(event) {
  if (event.target === event.currentTarget) closeAccountSetPicker();
}

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !_accountSetPicker) return;
  if (document.getElementById('account-set-modal').classList.contains('hidden')) return;
  event.preventDefault();
  closeAccountSetPicker();
});

// ── Drawing ──────────────────────────────────────────────────

/** Draw the whole picker from its state. Ticks that can no longer be made are dropped. */
function _accountSetPickerDraw() {
  const state = _accountSetPicker;
  if (!state) return;
  state.model = buildAccountSetPickerModel(banksCache, state.mode, {
    preview: state.preview,
    checking: state.checking,
    checkFailed: state.checkFailed
  });
  state.ticked = accountSetKeepSelectable(state.model, state.ticked);
  const model = state.model;

  document.getElementById('account-set-modal-title').textContent = model.title;
  document.getElementById('account-set-modal-subtitle').textContent = model.listedCount
    ? `${archiveCountText(model.listedCount, 'account')} to choose from`
    : '';
  document.getElementById('account-set-modal-body').innerHTML = _accountSetBodyHtml(model);

  document.querySelectorAll('#account-set-modal-body input[data-account-id]').forEach(box => {
    box.addEventListener('change', _onAccountSetAccountTick);
  });
  document.querySelectorAll('#account-set-modal-body input[data-bank-id]').forEach(box => {
    box.addEventListener('change', _onAccountSetBankTick);
  });
  _accountSetPickerRefreshTicks();
}

function _accountSetBodyHtml(model) {
  let html = `<p class="archive-meaning">${_escapeHtml(model.lead)}</p>`;

  if (model.listedCount === 0) {
    return `${html}<div class="account-set-empty">${_escapeHtml(model.empty)}</div>`;
  }

  if (model.notice) {
    const noticeClass = model.noticeKind === 'error' ? 'account-set-notice account-set-notice-error' : 'account-set-notice';
    html += `<div class="${noticeClass}"${model.noticeKind === 'error' ? ' role="alert"' : ''}>${_escapeHtml(model.notice)}</div>`;
  }

  const hiddenCount = model.hiddenSelectableIds.length;
  const hiddenDisabledReason = model.checking ? model.notice : 'No hidden account here can be ticked.';
  html += `<div class="account-set-toolbar">
    <button type="button" class="btn-secondary btn-sm" id="account-set-select-hidden"
      onclick="accountSetPickerSelectHidden()"${hiddenCount ? '' : ` disabled title="${_escapeHtml(hiddenDisabledReason)}"`}>
      Select hidden accounts${hiddenCount ? ` (${hiddenCount})` : ''}
    </button>
    <button type="button" class="btn-secondary btn-sm" id="account-set-clear"
      onclick="accountSetPickerClear()">Clear ticks</button>
  </div>`;

  html += '<div class="account-set-server-error form-error hidden" role="alert"></div>';

  html += '<div class="account-set-groups">';
  model.groups.forEach(group => {
    const bankBoxDisabled = group.selectableIds.length === 0;
    const bankBoxTitle = bankBoxDisabled && !model.checking
      ? 'No account under this bank can be ticked.'
      : `Tick every account under ${group.name} that can be ticked`;
    html += `<section class="account-set-group">
      <label class="account-set-bank${bankBoxDisabled ? ' is-greyed' : ''}" title="${_escapeHtml(bankBoxTitle)}">
        <input type="checkbox" data-bank-id="${_escapeHtml(group.bankId)}"${bankBoxDisabled ? ' disabled' : ''}>
        <span class="account-set-bank-name">${_escapeHtml(group.name)}</span>
        ${group.isArchived ? '<span class="badge badge-archived account-set-tag">Archived bank</span>' : ''}
        <span class="account-set-bank-note hidden" data-bank-note="${_escapeHtml(group.bankId)}">${_escapeHtml(group.wholeBankNote)}</span>
        <span class="account-set-bank-count">${_escapeHtml(archiveCountText(group.accounts.length, 'account'))}</span>
      </label>
      <div class="account-set-accounts">
        ${group.accounts.map(entry => _accountSetAccountHtml(entry, model.checking)).join('')}
      </div>
    </section>`;
  });
  html += '</div>';
  return html;
}

function _accountSetAccountHtml(entry, checking) {
  const disabled = entry.greyed || checking;
  const tagsHtml = entry.tags.map(tag => {
    const tagClass = tag === 'Hidden' ? 'badge-hidden' : 'badge-closed';
    return `<span class="badge ${tagClass} account-set-tag">${_escapeHtml(tag)}</span>`;
  }).join('');
  return `<label class="account-set-account${entry.greyed ? ' is-greyed' : ''}"${entry.greyed ? ` title="${_escapeHtml(entry.reason)}"` : ''}>
    <input type="checkbox" data-account-id="${_escapeHtml(entry.accountId)}"${disabled ? ' disabled' : ''}>
    <span class="account-set-account-main">
      <span class="account-set-account-line">
        <span class="account-set-account-name">${_escapeHtml(entry.name)}</span>
        ${tagsHtml}
      </span>
      ${entry.detail ? `<span class="account-set-account-detail">${_escapeHtml(entry.detail)}</span>` : ''}
      ${entry.greyed ? `<span class="account-set-account-reason">${_escapeHtml(entry.reason)}</span>` : ''}
    </span>
  </label>`;
}

/** Bring every box, every bank note and the footer in line with the ticks. */
function _accountSetPickerRefreshTicks() {
  const state = _accountSetPicker;
  if (!state || !state.model) return;
  const body = document.getElementById('account-set-modal-body');

  body.querySelectorAll('input[data-account-id]').forEach(box => {
    box.checked = state.ticked.has(box.dataset.accountId);
  });
  state.model.groups.forEach(group => {
    const tickState = accountSetBankTickState(group, state.ticked);
    const bankBox = body.querySelector(`input[data-bank-id="${CSS.escape(group.bankId)}"]`);
    if (bankBox) {
      bankBox.checked = tickState === 'all';
      bankBox.indeterminate = tickState === 'some';
    }
    const note = body.querySelector(`[data-bank-note="${CSS.escape(group.bankId)}"]`);
    if (note) {
      const wholeBankTicked = group.accounts.every(entry => state.ticked.has(entry.accountId));
      note.classList.toggle('hidden', !(group.wholeBankNote && wholeBankTicked));
    }
  });

  const nextState = accountSetNextState(state.model, state.ticked);
  const nextButton = document.getElementById('account-set-modal-next');
  const reasonEl = document.getElementById('account-set-modal-reason');
  const enabled = nextState.enabled && !state.busy;
  nextButton.textContent = state.busy ? 'Checking…' : 'Next';
  nextButton.disabled = !enabled;
  nextButton.title = enabled ? '' : nextState.reason;
  reasonEl.textContent = enabled || state.busy ? nextState.countText : nextState.reason;

  const clearButton = document.getElementById('account-set-clear');
  if (clearButton) clearButton.disabled = state.ticked.size === 0 || state.busy;
}

function _accountSetShowServerError(message) {
  const box = document.querySelector('#account-set-modal-body .account-set-server-error');
  if (!box) return;
  box.textContent = message || '';
  box.classList.toggle('hidden', !message);
  if (message) box.scrollIntoView({ block: 'nearest' });
}

// ── Ticking ──────────────────────────────────────────────────

function _onAccountSetAccountTick(event) {
  const state = _accountSetPicker;
  if (!state) return;
  const accountId = event.target.dataset.accountId;
  if (event.target.checked) state.ticked.add(accountId);
  else state.ticked.delete(accountId);
  _accountSetPickerRefreshTicks();
}

function _onAccountSetBankTick(event) {
  const state = _accountSetPicker;
  if (!state || !state.model) return;
  state.ticked = accountSetTickBank(state.model, state.ticked, event.target.dataset.bankId, event.target.checked);
  _accountSetPickerRefreshTicks();
}

function accountSetPickerSelectHidden() {
  const state = _accountSetPicker;
  if (!state || !state.model || state.busy) return;
  state.ticked = accountSetTickHidden(state.model, state.ticked);
  _accountSetPickerRefreshTicks();
}

function accountSetPickerClear() {
  const state = _accountSetPicker;
  if (!state || state.busy) return;
  state.ticked = new Set();
  _accountSetPickerRefreshTicks();
}

// ── Next and Back ────────────────────────────────────────────

/**
 * Ask for the preview of the ticked set and open the archive dialog on it.
 * The picker is hidden, not closed, so Back can return to it.
 */
async function accountSetPickerNext() {
  const state = _accountSetPicker;
  if (!state || !state.model || state.busy) return;
  if (!accountSetNextState(state.model, state.ticked).enabled) return;

  const request = accountSetRequest(state.model, state.ticked);
  const closing = state.mode === ACCOUNT_SET_MODE_CLOSE;
  state.busy = true;
  _accountSetShowServerError('');
  _accountSetPickerRefreshTicks();

  let preview;
  try {
    preview = closing
      ? await apiFetchAccountSetClosePreview(request.account_ids)
      : await apiFetchAccountSetArchivePreview(request);
  } catch (previewError) {
    if (_accountSetPicker !== state) return;
    state.busy = false;
    _accountSetPickerRefreshTicks();
    _accountSetShowServerError(previewError.message);
    return;
  }
  if (_accountSetPicker !== state) return;
  state.busy = false;

  document.getElementById('account-set-modal').classList.add('hidden');
  // The dialog hands focus back to what was focused when it opened; the
  // picker's own Next button is hidden by then.
  if (state.returnFocusTo && document.contains(state.returnFocusTo)) {
    state.returnFocusTo.focus({ preventScroll: true });
  }
  openArchiveDialog(ARCHIVE_SCOPE_SET, null, {
    mode: closing ? ARCHIVE_DIALOG_MODE_CLOSE : ARCHIVE_DIALOG_MODE_ARCHIVE,
    preview,
    send: action => (closing
      ? apiCloseAccountSet(request.account_ids)
      : apiArchiveAccountSet({ ...request, action })),
    onBack: () => _accountSetPickerReturn(state)
  });
}

/** Back from the archive dialog: show the picker again with its ticks. */
function _accountSetPickerReturn(state) {
  if (_accountSetPicker !== state) return;
  _accountSetPickerDraw();
  _accountSetPickerShow();
}
