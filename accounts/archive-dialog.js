// ============================================================
// accounts/archive-dialog.js — The archive dialog
// The only way this page archives or unarchives an account or a
// bank. It asks the API what the change will do, shows it, and
// sends the change only once the user confirms. A refusal from the
// server redraws the dialog; it never closes it. The words come
// from archive-dialog-text.js.
// ============================================================

/**
 * The open dialog: what it is about, the preview it was drawn from,
 * the model built from that preview, and the accounts ticked so far.
 * Null while the dialog is closed.
 */
let _archiveDialog = null;

/**
 * Open the archive dialog for an account or a bank.
 * Archive or unarchive is the preview's call: it describes the archive of
 * a live account and the unarchive of an archived one.
 *
 * @param {string} scope ARCHIVE_SCOPE_ACCOUNT or ARCHIVE_SCOPE_BANK.
 * @param {string} subjectId The account or bank id.
 */
async function openArchiveDialog(scope, subjectId) {
  const state = {
    scope,
    subjectId,
    preview: null,
    model: null,
    ticked: new Set(),
    busy: false,
    returnFocusTo: document.activeElement
  };
  _archiveDialog = state;

  _archiveDialogShowLoading(scope);
  document.getElementById('archive-modal').classList.remove('hidden');
  const closeButton = document.querySelector('#archive-modal .modal-close');
  if (closeButton) closeButton.focus();

  let preview;
  try {
    preview = await apiFetchArchivePreview(scope, subjectId);
  } catch (previewError) {
    if (_archiveDialog !== state) return;
    _archiveDialogShowLoadError(previewError.message);
    return;
  }
  if (_archiveDialog !== state) return;
  _archiveDialogDraw(preview);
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

function _archiveDialogShowLoading(scope) {
  const isBank = scope === ARCHIVE_SCOPE_BANK;
  document.getElementById('archive-modal-title').textContent = isBank ? 'Archive or Unarchive Bank' : 'Archive or Unarchive Account';
  document.getElementById('archive-modal-subtitle').textContent = '';
  document.getElementById('archive-modal-body').innerHTML =
    '<div class="archive-loading">Checking what this will change…</div>';
  _archiveDialogSetFooter({ label: 'Archive', kind: 'warn', enabled: false, reason: '', showConfirm: true });
}

function _archiveDialogShowLoadError(message) {
  document.getElementById('archive-modal-body').innerHTML =
    `<div class="form-error" role="alert">${_escapeHtml(message || 'Could not load what this will change.')}</div>`;
  _archiveDialogSetFooter({ label: 'Archive', kind: 'warn', enabled: false, reason: '', showConfirm: false });
}

/**
 * Draw the dialog from a preview (or a preview with a refusal folded in).
 * Ticks already made on accounts still listed are kept.
 */
function _archiveDialogDraw(preview) {
  const state = _archiveDialog;
  if (!state) return;
  state.preview = preview;
  state.model = buildArchiveDialogModel(preview, state.scope, { formatDate });
  const model = state.model;

  const listedIds = new Set(model.transfers ? model.transfers.accounts.map(entry => entry.accountId) : []);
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
    html += `<div class="archive-refusal" role="alert">
      <p class="archive-refusal-sentence">${_escapeHtml(model.refusal.sentence)}</p>
      ${model.refusal.bills.length ? `<ul class="archive-bill-list">${model.refusal.bills.map(bill => `
        <li class="archive-bill">
          <a class="archive-bill-name" href="${_escapeHtml(bill.href)}">${_escapeHtml(bill.name)}</a>
          <span class="archive-bill-meta">${_escapeHtml(bill.when)} · ${_escapeHtml(bill.direction)}</span>
        </li>`).join('')}</ul>` : ''}
    </div>`;
  }

  html += '<div class="archive-server-error form-error hidden" role="alert"></div>';
  html += `<p class="archive-meaning">${_escapeHtml(model.meaning)}</p>`;

  for (const section of model.sections) {
    html += _archiveSectionHtml(section);
  }

  if (model.transfers) {
    const transfers = model.transfers;
    html += `<section class="archive-section archive-transfers">
      <h3 class="archive-section-heading">${_escapeHtml(transfers.heading)}</h3>
      <p>${_escapeHtml(transfers.lead)}</p>
      <div class="archive-tick-list">
        ${transfers.accounts.map(entry => `
          <label class="archive-tick">
            <input type="checkbox" data-account-id="${_escapeHtml(entry.accountId)}"${ticked.has(entry.accountId) ? ' checked' : ''}>
            <span class="archive-tick-name">${_escapeHtml(entry.name)}</span>
            <span class="archive-tick-count">${_escapeHtml(entry.countText)}</span>
          </label>`).join('')}
      </div>
      <ul class="archive-notes">
        ${transfers.notes.map(note => `<li>${_escapeHtml(note)}</li>`).join('')}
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
            <div class="archive-group-name">${_escapeHtml(group.name)}</div>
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
  </section>`;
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
    result = await _sendArchiveChange(state.scope, state.subjectId, state.model.action);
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
  // The transactions list and its cache drop or regain this account's rows,
  // and unlinked transfers changed rows in other accounts.
  markTransactionCacheStale();
  showToast(message, 'success');
  await reloadAndReselect();
}

/**
 * Send the archive or unarchive the dialog describes.
 * @returns {Promise<object>} The action's response.
 */
function _sendArchiveChange(scope, subjectId, action) {
  const archiving = action === 'archive';
  if (scope === ARCHIVE_SCOPE_BANK) {
    return archiving ? apiArchiveBank(subjectId) : apiUnarchiveBank(subjectId);
  }
  return apiUpdateAccount(subjectId, { is_archived: archiving });
}
