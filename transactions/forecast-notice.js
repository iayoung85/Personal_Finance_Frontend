// ============================================================
// transactions/forecast-notice.js — Scheduled rows past the forecast
//
// A scheduled transaction dated past the forecast horizon is left out of
// the list, because a real row beyond where the projected bills stop would
// make the forecast ledger wrong. This file keeps such a row findable:
//
//   - one line at the far end of the forecast (the top of the scroll)
//     that describes the rows left out, opens them, and offers to extend
//     the forecast just far enough to show them;
//   - the status-line text for a save that lands past the forecast.
//
// The top half is pure and covered by tests/forecast-notice.test.js. The
// bottom half draws the line and wires its clicks.
//
// Depends on: transaction-types.js, filters.js (the horizon), settings.js
// (the save), utils.js (escapeHtml), and at click
// time table-renderer.js, row-renderers.js, waiting-match.js (popover
// placement), manual-transactions.js and split-transactions.js.
// ============================================================

const FORECAST_NOTICE_ROW_CLASS = 'forecast-notice-row';
const FORECAST_HIDDEN_ROWS_POPOVER_ID = 'forecast-hidden-rows-popover';
const _FORECAST_NOTICE_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _FORECAST_NOTICE_MS_PER_DAY = 24 * 60 * 60 * 1000;


// ── Dates ──────────────────────────────────────────────────────
// Calendar days are counted in UTC so a daylight-saving change between two
// dates never makes the count a day short.

/**
 * @param {string} isoDate - YYYY-MM-DD.
 * @returns {number} UTC milliseconds at that date's midnight; NaN when unreadable.
 */
function _isoDateToUtcMs(isoDate) {
  const parts = String(isoDate || '').slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some(part => !Number.isFinite(part) || part <= 0)) return NaN;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

/**
 * Whole calendar days from one date to another; negative when the second
 * date is earlier.
 *
 * @param {string} fromIso - YYYY-MM-DD.
 * @param {string} toIso - YYYY-MM-DD.
 * @returns {number} NaN when either date is unreadable.
 */
function daysBetweenIsoDates(fromIso, toIso) {
  return Math.round((_isoDateToUtcMs(toIso) - _isoDateToUtcMs(fromIso)) / _FORECAST_NOTICE_MS_PER_DAY);
}

/**
 * @param {string} isoDate - YYYY-MM-DD.
 * @param {number} days - May be negative.
 * @returns {string} YYYY-MM-DD.
 */
function addDaysToIsoDate(isoDate, days) {
  return new Date(_isoDateToUtcMs(isoDate) + days * _FORECAST_NOTICE_MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * A date as the notices write it inside a sentence, e.g. "Jun 16, 2027".
 *
 * @param {string} isoDate - YYYY-MM-DD.
 * @returns {string}
 */
function formatForecastNoticeDate(isoDate) {
  const dateMs = _isoDateToUtcMs(isoDate);
  if (Number.isNaN(dateMs)) return String(isoDate || '');
  const date = new Date(dateMs);
  return `${_FORECAST_NOTICE_MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

/**
 * The dates a group of rows spans, e.g. "Jun 16 – Oct 3, 2027". The first
 * date carries its year only when the two years differ.
 *
 * @param {string} firstIso - YYYY-MM-DD.
 * @param {string} lastIso - YYYY-MM-DD.
 * @returns {string}
 */
function formatForecastNoticeDateSpan(firstIso, lastIso) {
  if (firstIso === lastIso) return `all on ${formatForecastNoticeDate(firstIso)}`;
  const firstLabel = formatForecastNoticeDate(firstIso);
  const lastLabel = formatForecastNoticeDate(lastIso);
  const sameYear = String(firstIso).slice(0, 4) === String(lastIso).slice(0, 4);
  // "Jun 16, 2027" without its last six characters is "Jun 16".
  const firstShown = sameYear ? firstLabel.slice(0, -6) : firstLabel;
  return `${firstShown} – ${lastLabel}`;
}

function _dayCountLabel(days) {
  return days === 1 ? '1 day' : `${days} days`;
}


// ── A save that lands past the forecast ────────────────────────

/**
 * The status-line text for a scheduled row saved with a date past the
 * forecast, naming the day the row comes within the forecast and joins the
 * list. Null when the date is inside the forecast.
 *
 * @param {string} savedDateIso - The saved row's date, YYYY-MM-DD.
 * @param {string} todayIso - YYYY-MM-DD.
 * @param {number} horizonDays - The forecast setting; 0 is off.
 * @returns {string|null}
 */
function describeSavePastForecast(savedDateIso, todayIso, horizonDays) {
  const daysAhead = daysBetweenIsoDates(todayIso, savedDateIso);
  if (!Number.isFinite(daysAhead) || daysAhead <= horizonDays) return null;

  if (horizonDays === 0) {
    return `Saved. Your forecast is off; it joins the list on its date, ${formatForecastNoticeDate(savedDateIso)}.`;
  }
  const joinsListOn = addDaysToIsoDate(savedDateIso, -horizonDays);
  return `Saved. Past your ${horizonDays}-day forecast; it joins the list on ${formatForecastNoticeDate(joinsListOn)}.`;
}


// ── Which rows the line counts ─────────────────────────────────

/**
 * Whether the view being drawn reaches the far end of the forecast, which
 * is where the line sits. The unreviewed queue and the unmatched-only
 * narrowing list no scheduled rows, and a date range that stops before the
 * forecast ends never reaches it.
 *
 * @param {{endDate: string, forecastEndDate: string, unreviewedOnly: boolean,
 *   unmatchedOnly: boolean}} view
 * @returns {boolean}
 */
function viewShowsForecastEnd(view) {
  if (view.unreviewedOnly || view.unmatchedOnly) return false;
  if (!view.endDate || !view.forecastEndDate) return false;
  return view.endDate >= view.forecastEndDate;
}

/**
 * The rows the line describes: what this view would list if the forecast
 * reached them, soonest first.
 *
 * Only a saved scheduled row counts. A bill's projected occurrence past the
 * horizon is not a row yet; it exists once the forecast reaches it.
 *
 * A range that ends exactly where the forecast ends (Last 365 Days, MTD,
 * YTD, All) grows with the forecast, so every later row counts. A range
 * with its own later end date counts only the rows inside it.
 *
 * @param {Array<Object>} rowsPastHorizon - Rows the horizon left out that
 *   pass the view's account, toggle, search and category filters.
 * @param {{startDate: string, endDate: string, forecastEndDate: string,
 *   unreviewedOnly: boolean, unmatchedOnly: boolean}} view
 * @returns {Array<Object>}
 */
function rowsForForecastNotice(rowsPastHorizon, view) {
  if (!viewShowsForecastEnd(view)) return [];
  const rangeGrowsWithForecast = view.endDate === view.forecastEndDate;

  const counted = (rowsPastHorizon || []).filter(txn => {
    if (!txn || !txn.date) return false;
    if (getTransactionType(txn) !== TXN_TYPE.MANUAL_FUTURE) return false;
    // A scheduled row merged into its bank row is never drawn by itself.
    if (txn.hidden_by_match) return false;
    if (view.startDate && txn.date < view.startDate) return false;
    if (!rangeGrowsWithForecast && txn.date > view.endDate) return false;
    return true;
  });

  return counted.sort((rowA, rowB) => {
    const dateOrder = rowA.date.localeCompare(rowB.date);
    if (dateOrder !== 0) return dateOrder;
    return String(rowA.transaction_id || '').localeCompare(String(rowB.transaction_id || ''));
  });
}


// ── How far the forecast extends ───────────────────────────────

/**
 * The forecast setting that just reaches the last listed row, never past
 * the longest forecast the API allows. Null when that would not lengthen
 * the forecast.
 *
 * @param {Array<Object>} rows - From rowsForForecastNotice, soonest first.
 * @param {string} todayIso - YYYY-MM-DD.
 * @param {number} horizonDays - The forecast setting now.
 * @param {number} maxHorizonDays - The longest forecast allowed.
 * @returns {{days: number, reachesDate: string}|null} `reachesDate` is the
 *   last day the lengthened forecast covers.
 */
function forecastExtensionTarget(rows, todayIso, horizonDays, maxHorizonDays) {
  if (!rows || rows.length === 0) return null;
  const daysToLastRow = daysBetweenIsoDates(todayIso, rows[rows.length - 1].date);
  if (!Number.isFinite(daysToLastRow)) return null;
  const days = Math.min(daysToLastRow, maxHorizonDays);
  if (days <= horizonDays) return null;
  return { days, reachesDate: addDaysToIsoDate(todayIso, days) };
}

/**
 * The remembered extension, while it still describes the forecast setting.
 * Once the setting is changed some other way (the settings panel, another
 * device) the way back would restore a value the user has since replaced,
 * so it is dropped.
 *
 * @param {{fromDays: number, toDays: number}|null} extension
 * @param {number} horizonDays - The forecast setting now.
 * @returns {{fromDays: number, toDays: number}|null}
 */
function activeForecastExtension(extension, horizonDays) {
  if (!extension) return null;
  if (extension.toDays !== horizonDays) return null;
  if (extension.fromDays === extension.toDays) return null;
  return extension;
}


// ── What the line says ─────────────────────────────────────────

/**
 * The line's content as plain segments, or null when there is no line: no
 * row is past the forecast and the forecast was not extended from here.
 *
 * A segment with an `action` is drawn as a link:
 *   open-row  — opens the row's edit panel (carries `txnId`)
 *   show-list — opens the floating list of the rows
 *   extend    — lengthens the forecast to reach the last row
 *   back      — puts the forecast back to what it was before extending
 *
 * @param {Object} input
 * @param {Array<Object>} input.rows - From rowsForForecastNotice.
 * @param {number} input.horizonDays - The forecast setting now; 0 is off.
 * @param {{fromDays: number, toDays: number}|null} input.extension
 * @param {string} input.todayIso - YYYY-MM-DD.
 * @param {number} input.maxHorizonDays
 * @param {function(Object): string} input.formatAmount - The row's amount as shown.
 * @param {function(Object): string} input.rowName - The row's name as shown.
 * @returns {{description: Array<Object>, actions: Array<Object>}|null}
 */
function describeForecastNotice(input) {
  const rows = input.rows || [];
  const extension = input.extension || null;
  if (rows.length === 0 && !extension) return null;

  const description = [];
  const actions = [];

  if (extension) {
    const wasOff = extension.fromDays === 0;
    description.push({
      text: wasOff
        ? `Forecast turned on for ${_dayCountLabel(extension.toDays)}.`
        : `Forecast extended from ${extension.fromDays} to ${_dayCountLabel(extension.toDays)}.`,
    });
    actions.push({
      text: wasOff ? 'Turn it back off' : `Back to ${_dayCountLabel(extension.fromDays)}`,
      action: 'back',
    });
  }

  if (rows.length === 0) return { description, actions };

  // Why the rows are not in the list, worded for one row and for several.
  let oneRowLead = `Past your ${input.horizonDays}-day forecast:`;
  let severalRowsTail = `past your ${input.horizonDays}-day forecast`;
  if (extension) {
    oneRowLead = 'Still past it:';
    severalRowsTail = 'still past it';
  } else if (input.horizonDays === 0) {
    oneRowLead = 'Forecast is off, so not listed:';
    severalRowsTail = 'not listed while the forecast is off';
  }

  if (rows.length === 1) {
    const row = rows[0];
    description.push({ text: `${oneRowLead} ${formatForecastNoticeDate(row.date)} ·` });
    description.push({ text: input.rowName(row), action: 'open-row', txnId: row.transaction_id });
    description.push({ text: `· ${input.formatAmount(row)}` });
  } else {
    const dateSpan = formatForecastNoticeDateSpan(rows[0].date, rows[rows.length - 1].date);
    description.push({ text: `${rows.length} scheduled rows`, action: 'show-list' });
    description.push({ text: `${severalRowsTail}, ${dateSpan}` });
  }

  const target = forecastExtensionTarget(rows, input.todayIso, input.horizonDays, input.maxHorizonDays);
  if (target) {
    actions.push({ text: `Extend forecast to ${formatForecastNoticeDate(target.reachesDate)}`, action: 'extend' });
  }

  return { description, actions };
}

/**
 * The line as one string, the way it reads on screen.
 *
 * @param {{description: Array<Object>, actions: Array<Object>}|null} notice
 * @returns {string}
 */
function forecastNoticeText(notice) {
  if (!notice) return '';
  return notice.description.concat(notice.actions).map(segment => segment.text).join(' ');
}


// ── Where the list opens ───────────────────────────────────────

/**
 * The row the list opens on at a first visit: far enough down that only the
 * nearest scheduled rows show, and, when the line is there, at least one
 * row down so the line starts out just above the view.
 *
 * @param {number} futureSeparatorRowIndex - Index of the row that closes the
 *   scheduled block; -1 when the list has no scheduled rows.
 * @param {number} futureRowsToShow - Scheduled rows left in view.
 * @param {boolean} hasForecastNotice
 * @returns {number}
 */
function initialScrollRowIndex(futureSeparatorRowIndex, futureRowsToShow, hasForecastNotice) {
  const firstRowIndex = futureSeparatorRowIndex > futureRowsToShow
    ? futureSeparatorRowIndex - futureRowsToShow
    : 0;
  return hasForecastNotice ? Math.max(firstRowIndex, 1) : firstRowIndex;
}

/**
 * A remembered scroll position, moved by one row when the line has come or
 * gone since it was taken, so the rows under the user's eyes stay put.
 *
 * @param {number} scrollTop - The position as remembered.
 * @param {boolean} hadNotice - The line was there when it was taken.
 * @param {boolean} hasNotice - The line is there now.
 * @param {number} rowHeight
 * @returns {number}
 */
function scrollTopAcrossNoticeChange(scrollTop, hadNotice, hasNotice, rowHeight) {
  if (hadNotice === hasNotice) return scrollTop;
  return Math.max(0, scrollTop + (hasNotice ? rowHeight : -rowHeight));
}


// ============================================================
// Page wiring — everything below touches the DOM or page state
// ============================================================

// Page memory only: leaving the page forgets the way back, and the forecast
// then stays as extended until the user changes it in Settings.
let _forecastExtension = null;
// The rows the line on screen describes, for its links and floating list.
let _forecastNoticeRows = [];
let _forecastHorizonSaveInFlight = false;
let _forecastHiddenRowsAnchor = null;

function _forecastNoticeRowName(txn) {
  return txn.user_description_override || _txnDescription(txn) || '[merchant empty]';
}

// Shown as the list's rows show an amount: privacy mode does not mask the
// ledger, so it does not mask this line either.
function _forecastNoticeAmount(txn) {
  return _fmtCurrency(txn.amount, txn.iso_currency_code);
}

/**
 * Work out the line for the view being drawn and remember its rows.
 *
 * @param {Array<Object>} rowsPastHorizon - See rowsForForecastNotice.
 * @param {Object} view - See rowsForForecastNotice.
 * @returns {{description: Array<Object>, actions: Array<Object>}|null}
 */
function buildForecastNoticeForView(rowsPastHorizon, view) {
  const horizonDays = _getForecastHorizonDays();
  _forecastExtension = activeForecastExtension(_forecastExtension, horizonDays);

  _forecastNoticeRows = rowsForForecastNotice(rowsPastHorizon, view);
  const notice = describeForecastNotice({
    rows: _forecastNoticeRows,
    horizonDays,
    extension: viewShowsForecastEnd(view) ? _forecastExtension : null,
    todayIso: todayISO(),
    maxHorizonDays: MAX_FORECAST_HORIZON_DAYS,
    formatAmount: _forecastNoticeAmount,
    rowName: _forecastNoticeRowName,
  });
  return notice;
}

/** Forget the line when the list is drawn without one. */
function clearForecastNotice() {
  _forecastNoticeRows = [];
}

function _forecastNoticeSegmentHtml(segment) {
  const text = escapeHtml(segment.text);
  switch (segment.action) {
    case 'open-row':
      return `<button type="button" class="forecast-notice-link" data-forecast-txn-id="${escapeHtml(segment.txnId)}" onclick="openForecastHiddenRow(this.dataset.forecastTxnId)" title="Edit this transaction">${text}</button>`;
    case 'show-list':
      return `<button type="button" class="forecast-notice-link" aria-haspopup="true" aria-expanded="false" onclick="toggleForecastHiddenRowsList(this)" title="List these transactions">${text}</button>`;
    case 'extend':
      return `<button type="button" class="forecast-notice-link forecast-notice-action" onclick="extendForecastFromNotice()" title="Lengthen your forecast setting just far enough to show them">${text}</button>`;
    case 'back':
      return `<button type="button" class="forecast-notice-link forecast-notice-action" onclick="restoreForecastFromNotice()" title="Put your forecast setting back">${text}</button>`;
    default:
      return `<span>${text}</span>`;
  }
}

function _forecastNoticeLineHtml(notice) {
  const descriptionHtml = notice.description.map(_forecastNoticeSegmentHtml).join(' ');
  const actionsHtml = notice.actions.map(_forecastNoticeSegmentHtml).join('');
  return '<div class="forecast-notice-line">'
    + `<span class="forecast-notice-description">${descriptionHtml}</span>`
    + `<span class="forecast-notice-actions">${actionsHtml}</span>`
    + '</div>';
}

/**
 * The line as the first row of the list, so the list's row math, which
 * counts every entry as one row, needs no offset for it.
 *
 * @param {{description: Array<Object>, actions: Array<Object>}} notice
 * @param {number} columnCount
 * @returns {string}
 */
function forecastNoticeRowHtml(notice, columnCount) {
  return `<tr class="${FORECAST_NOTICE_ROW_CLASS}"><td colspan="${columnCount}">${_forecastNoticeLineHtml(notice)}</td></tr>`;
}

/**
 * The line by itself, for a view with no rows to list: a search that finds
 * only a row past the forecast would otherwise say nothing was found.
 *
 * @param {{description: Array<Object>, actions: Array<Object>}} notice
 * @returns {string}
 */
function forecastNoticeBlockHtml(notice) {
  return `<div class="forecast-notice-block">${_forecastNoticeLineHtml(notice)}</div>`;
}

/**
 * Open the edit panel of a row the list is not showing. The panels work
 * from the row in memory, so the row need not be drawn.
 *
 * @param {string} transactionId
 */
function openForecastHiddenRow(transactionId) {
  closeForecastHiddenRowsList();
  const txn = transactions.find(row => row.transaction_id === transactionId);
  if (!txn) {
    showStatus('Transaction not found', 'error');
    return;
  }
  // A split row is edited through its pieces, as in the list.
  if (txn.is_split && Array.isArray(txn.splits) && txn.splits.length > 0) {
    modifySplitModal(transactionId);
    return;
  }
  openEditManualTransactionModal(transactionId);
}

/**
 * Lengthen the forecast just far enough to reach the last row the line
 * lists, through the same settings save the settings panel uses.
 */
async function extendForecastFromNotice() {
  if (_forecastHorizonSaveInFlight) return;
  const horizonDays = _getForecastHorizonDays();
  const target = forecastExtensionTarget(_forecastNoticeRows, todayISO(), horizonDays, MAX_FORECAST_HORIZON_DAYS);
  if (!target) return;

  // Set before the save: the save redraws the list, and that draw must
  // already know the forecast was extended. A second extension keeps the
  // first one's starting point as the way back.
  const previousExtension = _forecastExtension;
  _forecastExtension = {
    fromDays: previousExtension ? previousExtension.fromDays : horizonDays,
    toDays: target.days,
  };
  await _saveForecastHorizonFromNotice(target.days, previousExtension);
}

/** Put the forecast back to what it was before it was extended from the line. */
async function restoreForecastFromNotice() {
  if (_forecastHorizonSaveInFlight) return;
  const extension = _forecastExtension;
  if (!extension) return;
  _forecastExtension = null;
  await _saveForecastHorizonFromNotice(extension.fromDays, extension);
}

/**
 * @param {number} days - The forecast setting to save.
 * @param {{fromDays: number, toDays: number}|null} extensionIfRefused - What
 *   the remembered extension goes back to when the save fails.
 */
async function _saveForecastHorizonFromNotice(days, extensionIfRefused) {
  closeForecastHiddenRowsList();
  _forecastHorizonSaveInFlight = true;
  try {
    const saved = await saveForecastHorizonDays(days);
    if (!saved) {
      _forecastExtension = extensionIfRefused;
      renderTransactionTable();
    }
  } finally {
    _forecastHorizonSaveInFlight = false;
  }
}


// ── The floating list of rows ──────────────────────────────────
// The compare popover's shell and placement with the right-click menu's
// items, so the list looks like the page's other floating panels.

function _forecastHiddenRowsListHtml() {
  const itemsHtml = _forecastNoticeRows.map(txn => (
    `<button type="button" class="ctx-menu-item forecast-hidden-row-item" data-forecast-txn-id="${escapeHtml(txn.transaction_id)}" onclick="openForecastHiddenRow(this.dataset.forecastTxnId)" title="Edit this transaction">`
      + `<span class="forecast-hidden-row-date">${escapeHtml(formatForecastNoticeDate(txn.date))}</span>`
      + `<span class="forecast-hidden-row-name">${escapeHtml(_forecastNoticeRowName(txn))}</span>`
      + `<span class="forecast-hidden-row-amount">${escapeHtml(_forecastNoticeAmount(txn))}</span>`
      + `<span class="forecast-hidden-row-account">${escapeHtml(txn.bank_account || '')}</span>`
      + '</button>'
  )).join('');
  return `<div class="forecast-hidden-rows-list">${itemsHtml}</div>`;
}

function _getForecastHiddenRowsPopover() {
  let popoverEl = document.getElementById(FORECAST_HIDDEN_ROWS_POPOVER_ID);
  if (!popoverEl) {
    popoverEl = document.createElement('div');
    popoverEl.id = FORECAST_HIDDEN_ROWS_POPOVER_ID;
    popoverEl.className = 'match-compare-popover forecast-hidden-rows-popover hidden';
    popoverEl.setAttribute('role', 'dialog');
    popoverEl.setAttribute('aria-label', 'Scheduled transactions past your forecast');
    popoverEl.tabIndex = -1;
    document.body.appendChild(popoverEl);
  }
  return popoverEl;
}

/**
 * Open the list of rows past the forecast under the line's count, or close
 * it when it is already open from that link.
 *
 * @param {HTMLElement} anchorButton - The count link that was clicked.
 */
function toggleForecastHiddenRowsList(anchorButton) {
  if (_forecastHiddenRowsAnchor && _forecastHiddenRowsAnchor === anchorButton) {
    closeForecastHiddenRowsList();
    return;
  }
  closeForecastHiddenRowsList();
  if (_forecastNoticeRows.length === 0) return;

  const popoverEl = _getForecastHiddenRowsPopover();
  popoverEl.innerHTML = _forecastHiddenRowsListHtml();
  popoverEl.style.left = '0px';
  popoverEl.style.top = '0px';
  popoverEl.classList.remove('hidden');

  const popoverRect = popoverEl.getBoundingClientRect();
  const position = placeMatchComparePopover(
    anchorButton.getBoundingClientRect(),
    { width: popoverRect.width, height: popoverRect.height },
    { width: window.innerWidth, height: window.innerHeight },
  );
  popoverEl.style.left = `${position.left}px`;
  popoverEl.style.top = `${position.top}px`;

  _forecastHiddenRowsAnchor = anchorButton;
  anchorButton.setAttribute('aria-expanded', 'true');
  anchorButton.setAttribute('aria-controls', FORECAST_HIDDEN_ROWS_POPOVER_ID);

  document.addEventListener('mousedown', _onForecastHiddenRowsOutsidePointer, true);
  document.addEventListener('touchstart', _onForecastHiddenRowsOutsidePointer, true);
  document.addEventListener('keydown', _onForecastHiddenRowsKeydown, true);
  document.addEventListener('scroll', _onForecastHiddenRowsDismiss, true);
  window.addEventListener('resize', _onForecastHiddenRowsDismiss);
}

/**
 * Close the list if it is open.
 *
 * @param {{restoreFocus?: boolean}} [options] - Return focus to the count
 *   link, as after Escape (default false).
 */
function closeForecastHiddenRowsList(options = {}) {
  const anchorButton = _forecastHiddenRowsAnchor;
  _forecastHiddenRowsAnchor = null;

  document.removeEventListener('mousedown', _onForecastHiddenRowsOutsidePointer, true);
  document.removeEventListener('touchstart', _onForecastHiddenRowsOutsidePointer, true);
  document.removeEventListener('keydown', _onForecastHiddenRowsKeydown, true);
  document.removeEventListener('scroll', _onForecastHiddenRowsDismiss, true);
  window.removeEventListener('resize', _onForecastHiddenRowsDismiss);

  const popoverEl = document.getElementById(FORECAST_HIDDEN_ROWS_POPOVER_ID);
  if (popoverEl) {
    popoverEl.classList.add('hidden');
    popoverEl.innerHTML = '';
  }

  if (!anchorButton) return;
  anchorButton.setAttribute('aria-expanded', 'false');
  if (options.restoreFocus && anchorButton.isConnected) {
    anchorButton.focus();
  }
}

function _onForecastHiddenRowsOutsidePointer(event) {
  const popoverEl = document.getElementById(FORECAST_HIDDEN_ROWS_POPOVER_ID);
  if (popoverEl && popoverEl.contains(event.target)) return;
  // A press on the open link is left to its click, which closes the list.
  if (_forecastHiddenRowsAnchor && _forecastHiddenRowsAnchor.contains(event.target)) return;
  closeForecastHiddenRowsList();
}

function _onForecastHiddenRowsKeydown(event) {
  if (event.key !== 'Escape') return;
  event.stopPropagation();
  closeForecastHiddenRowsList({ restoreFocus: true });
}

function _onForecastHiddenRowsDismiss(event) {
  // Scrolling inside the list itself is not a reason to close it.
  const popoverEl = document.getElementById(FORECAST_HIDDEN_ROWS_POPOVER_ID);
  if (event && event.target && popoverEl && popoverEl.contains(event.target)) return;
  closeForecastHiddenRowsList();
}


// ── Status line after a save ───────────────────────────────────

/**
 * The status-line text for a row just saved, when it landed past the
 * forecast; null otherwise.
 *
 * @param {Object|null} savedRow - The saved row from the response, if it carried one.
 * @param {string} fallbackDateIso - The date that was sent, for a response without the row.
 * @returns {string|null}
 */
function pastForecastNoticeForSavedRow(savedRow, fallbackDateIso) {
  if (savedRow && getTransactionType(savedRow) !== TXN_TYPE.MANUAL_FUTURE) return null;
  const savedDateIso = (savedRow && savedRow.date) || fallbackDateIso;
  return describeSavePastForecast(savedDateIso, todayISO(), _getForecastHorizonDays());
}

/**
 * Tell the user a save landed past the forecast, if it did.
 *
 * @param {Object|null} savedRow - See pastForecastNoticeForSavedRow.
 * @param {string} fallbackDateIso
 * @returns {boolean} True when the status line now carries the notice.
 */
function showPastForecastSaveNotice(savedRow, fallbackDateIso) {
  const notice = pastForecastNoticeForSavedRow(savedRow, fallbackDateIso);
  if (!notice) return false;
  showStatus(notice, 'info');
  return true;
}
