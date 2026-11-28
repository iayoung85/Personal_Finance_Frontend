const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

const stubs = `
  function escapeHtml(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
`;
const sandbox = { module: { exports: {} }, console };
vm.runInNewContext(
  `${stubs}\n${read('transactions/transaction-types.js')}\n${read('transactions/forecast-notice.js')}\n`
    + 'module.exports = { daysBetweenIsoDates, addDaysToIsoDate, formatForecastNoticeDate, '
    + 'formatForecastNoticeDateSpan, describeSavePastForecast, viewShowsForecastEnd, rowsForForecastNotice, '
    + 'forecastExtensionTarget, activeForecastExtension, describeForecastNotice, forecastNoticeText, '
    + 'initialScrollRowIndex, scrollTopAcrossNoticeChange, forecastNoticeRowHtml, forecastNoticeBlockHtml };',
  sandbox,
  { filename: 'forecast-notice.test.js' },
);
const {
  daysBetweenIsoDates, addDaysToIsoDate, formatForecastNoticeDate, formatForecastNoticeDateSpan,
  describeSavePastForecast, viewShowsForecastEnd, rowsForForecastNotice, forecastExtensionTarget,
  activeForecastExtension, describeForecastNotice, forecastNoticeText, initialScrollRowIndex,
  scrollTopAcrossNoticeChange, forecastNoticeRowHtml, forecastNoticeBlockHtml,
} = sandbox.module.exports;

const plain = value => JSON.parse(JSON.stringify(value));

const TODAY = '2026-11-28';
const MAX_DAYS = 730;
// A 41-day forecast from TODAY ends here.
const FORECAST_END = '2027-01-08';

const manualFuture = (id, date, extra = {}) => ({
  transaction_id: id, date, amount: -120, source: 'manual', status: 'future', merchant_name: `Payee ${id}`, ...extra,
});
const billOccurrence = (id, date) => ({
  transaction_id: id, date, amount: -50, source: 'scheduled', status: 'future',
});

// The default view: a range that ends where the forecast ends.
const view = (overrides = {}) => ({
  startDate: '2025-11-28',
  endDate: FORECAST_END,
  forecastEndDate: FORECAST_END,
  unreviewedOnly: false,
  unmatchedOnly: false,
  ...overrides,
});

const describe = (rows, overrides = {}) => describeForecastNotice({
  rows,
  horizonDays: 41,
  extension: null,
  todayIso: TODAY,
  maxHorizonDays: MAX_DAYS,
  formatAmount: txn => `$${Math.abs(txn.amount).toFixed(2)}`,
  rowName: txn => txn.merchant_name,
  ...overrides,
});

// ── Dates ──────────────────────────────────────────────────────

test('days are counted by the calendar, across a daylight-saving change and a leap day', () => {
  assert.equal(daysBetweenIsoDates('2026-11-28', '2026-11-28'), 0);
  assert.equal(daysBetweenIsoDates('2027-03-01', '2027-04-01'), 31);
  assert.equal(daysBetweenIsoDates('2028-02-28', '2028-03-01'), 2);
  assert.equal(daysBetweenIsoDates('2026-11-28', '2026-11-27'), -1);
  assert.equal(addDaysToIsoDate('2026-11-28', 41), FORECAST_END);
  assert.equal(addDaysToIsoDate('2027-06-16', -41), '2027-05-06');
});

test('a notice date reads as month, day, year', () => {
  assert.equal(formatForecastNoticeDate('2027-06-16'), 'Jun 16, 2027');
  assert.equal(formatForecastNoticeDate('2027-10-03'), 'Oct 3, 2027');
});

test('a date span names the year once unless the years differ', () => {
  assert.equal(formatForecastNoticeDateSpan('2027-06-16', '2027-10-03'), 'Jun 16 – Oct 3, 2027');
  assert.equal(formatForecastNoticeDateSpan('2027-12-16', '2028-02-03'), 'Dec 16, 2027 – Feb 3, 2028');
  assert.equal(formatForecastNoticeDateSpan('2027-06-16', '2027-06-16'), 'all on Jun 16, 2027');
});

// ── The save notice ────────────────────────────────────────────

test('a save inside the forecast says nothing', () => {
  assert.equal(describeSavePastForecast(FORECAST_END, TODAY, 41), null);
  assert.equal(describeSavePastForecast(TODAY, TODAY, 41), null);
  assert.equal(describeSavePastForecast('2026-01-01', TODAY, 41), null);
  assert.equal(describeSavePastForecast('', TODAY, 41), null);
});

test('a save past the forecast names the day the row joins the list', () => {
  // 2027-11-13 is 350 days out; it comes within 41 days on 2027-10-03.
  assert.equal(
    describeSavePastForecast('2027-11-13', TODAY, 41),
    'Saved. Past your 41-day forecast; it joins the list on Oct 3, 2027.',
  );
  // One day past the forecast joins the list tomorrow.
  assert.equal(
    describeSavePastForecast('2027-01-09', TODAY, 41),
    'Saved. Past your 41-day forecast; it joins the list on Nov 29, 2026.',
  );
});

test('with the forecast off, any future save says the row waits for its date', () => {
  assert.equal(
    describeSavePastForecast('2027-11-13', TODAY, 0),
    'Saved. Your forecast is off; it joins the list on its date, Nov 13, 2027.',
  );
  assert.equal(describeSavePastForecast(TODAY, TODAY, 0), null);
});

// ── Which rows the line counts ─────────────────────────────────

test('the line counts saved scheduled rows, soonest first, and no projected bill occurrence', () => {
  const rows = rowsForForecastNotice([
    manualFuture('m2', '2027-10-03'),
    billOccurrence('bill_7_occ_2027-03-01', '2027-03-01'),
    manualFuture('m1', '2027-06-16'),
  ], view());
  assert.deepEqual(rows.map(row => row.transaction_id), ['m1', 'm2']);
});

test('a scheduled row merged into its bank row is not counted', () => {
  const rows = rowsForForecastNotice([manualFuture('m1', '2027-06-16', { hidden_by_match: true })], view());
  assert.equal(rows.length, 0);
});

test('no line in the unreviewed queue, with unmatched-only on, or when the range stops before the forecast ends', () => {
  const hidden = [manualFuture('m1', '2027-06-16')];
  assert.equal(rowsForForecastNotice(hidden, view({ unreviewedOnly: true })).length, 0);
  assert.equal(rowsForForecastNotice(hidden, view({ unmatchedOnly: true })).length, 0);
  assert.equal(rowsForForecastNotice(hidden, view({ endDate: '2026-10-31' })).length, 0);
  assert.equal(viewShowsForecastEnd(view({ endDate: '2026-10-31' })), false);
  assert.equal(viewShowsForecastEnd(view()), true);
});

test('a range with its own later end date counts only the rows inside it', () => {
  const hidden = [manualFuture('m1', '2027-06-16'), manualFuture('m2', '2027-10-03')];
  const rows = rowsForForecastNotice(hidden, view({ endDate: '2027-07-01' }));
  assert.deepEqual(rows.map(row => row.transaction_id), ['m1']);
});

// ── How far to extend ──────────────────────────────────────────

test('the forecast extends just far enough to reach the last listed row', () => {
  const rows = [manualFuture('m1', '2027-03-01'), manualFuture('m2', '2027-06-16')];
  assert.deepEqual(plain(forecastExtensionTarget(rows, TODAY, 41, MAX_DAYS)), { days: 200, reachesDate: '2027-06-16' });
});

test('the forecast never extends past the longest one allowed', () => {
  const rows = [manualFuture('m1', '2029-06-16')];
  assert.deepEqual(
    plain(forecastExtensionTarget(rows, TODAY, 41, MAX_DAYS)),
    { days: 730, reachesDate: addDaysToIsoDate(TODAY, 730) },
  );
  // Already at the longest: nothing left to offer.
  assert.equal(forecastExtensionTarget(rows, TODAY, 730, MAX_DAYS), null);
});

test('no extension is offered without rows', () => {
  assert.equal(forecastExtensionTarget([], TODAY, 41, MAX_DAYS), null);
});

test('the way back is forgotten once the forecast setting is changed some other way', () => {
  const extension = { fromDays: 41, toDays: 200 };
  assert.deepEqual(plain(activeForecastExtension(extension, 200)), extension);
  assert.equal(activeForecastExtension(extension, 90), null);
  assert.equal(activeForecastExtension(null, 200), null);
});

// ── What the line says ─────────────────────────────────────────

test('no row past the forecast and no extension: no line', () => {
  assert.equal(describe([]), null);
});

test('one row: the line names it and its name opens it', () => {
  const notice = describe([manualFuture('m1', '2027-06-16', { merchant_name: 'Car registration' })]);
  assert.equal(
    forecastNoticeText(notice),
    'Past your 41-day forecast: Jun 16, 2027 · Car registration · $120.00 Extend forecast to Jun 16, 2027',
  );
  const nameLink = notice.description.find(segment => segment.action === 'open-row');
  assert.equal(nameLink.text, 'Car registration');
  assert.equal(nameLink.txnId, 'm1');
  assert.deepEqual(plain(notice.actions.map(segment => segment.action)), ['extend']);
});

test('several rows: the count opens the list and the line gives the dates they span', () => {
  const notice = describe([
    manualFuture('m1', '2027-06-16'), manualFuture('m2', '2027-08-01'), manualFuture('m3', '2027-10-03'),
  ]);
  assert.equal(
    forecastNoticeText(notice),
    '3 scheduled rows past your 41-day forecast, Jun 16 – Oct 3, 2027 Extend forecast to Oct 3, 2027',
  );
  const countLink = notice.description.find(segment => segment.action === 'show-list');
  assert.equal(countLink.text, '3 scheduled rows');
  assert.equal(notice.description.some(segment => segment.action === 'open-row'), false);
});

test('several rows on one day say so', () => {
  const notice = describe([manualFuture('m1', '2027-06-16'), manualFuture('m2', '2027-06-16')]);
  assert.equal(
    forecastNoticeText(notice),
    '2 scheduled rows past your 41-day forecast, all on Jun 16, 2027 Extend forecast to Jun 16, 2027',
  );
});

test('with the forecast off the line says why the rows are not listed', () => {
  const one = describe([manualFuture('m1', '2027-06-16', { merchant_name: 'Car registration' })], { horizonDays: 0 });
  assert.equal(
    forecastNoticeText(one),
    'Forecast is off, so not listed: Jun 16, 2027 · Car registration · $120.00 Extend forecast to Jun 16, 2027',
  );
  const several = describe([manualFuture('m1', '2027-06-16'), manualFuture('m2', '2027-10-03')], { horizonDays: 0 });
  assert.equal(
    forecastNoticeText(several),
    '2 scheduled rows not listed while the forecast is off, Jun 16 – Oct 3, 2027 Extend forecast to Oct 3, 2027',
  );
});

test('after extending, the line stays and offers the way back', () => {
  const notice = describe([], { horizonDays: 200, extension: { fromDays: 41, toDays: 200 } });
  assert.equal(forecastNoticeText(notice), 'Forecast extended from 41 to 200 days. Back to 41 days');
  assert.deepEqual(plain(notice.actions.map(segment => segment.action)), ['back']);
});

test('after extending from off, the way back turns the forecast off again', () => {
  const notice = describe([], { horizonDays: 200, extension: { fromDays: 0, toDays: 200 } });
  assert.equal(forecastNoticeText(notice), 'Forecast turned on for 200 days. Turn it back off');
});

test('after extending, a row still past the forecast is described and can be reached too', () => {
  const notice = describe(
    [manualFuture('m9', '2028-01-15', { merchant_name: 'Roof deposit' })],
    { horizonDays: 200, extension: { fromDays: 41, toDays: 200 } },
  );
  assert.equal(
    forecastNoticeText(notice),
    'Forecast extended from 41 to 200 days. Still past it: Jan 15, 2028 · Roof deposit · $120.00 '
      + 'Back to 41 days Extend forecast to Jan 15, 2028',
  );
  assert.deepEqual(plain(notice.actions.map(segment => segment.action)), ['back', 'extend']);
});

test('a row past the longest forecast is described without an extend link once the forecast is at its longest', () => {
  const notice = describe([manualFuture('m1', '2029-06-16')], { horizonDays: 730 });
  assert.deepEqual(plain(notice.actions), []);
  assert.equal(forecastNoticeText(notice), 'Past your 730-day forecast: Jun 16, 2029 · Payee m1 · $120.00');
});

// ── Where the list opens ───────────────────────────────────────

test('a first visit opens below the line, however few scheduled rows there are', () => {
  // No line: as before, only the nearest scheduled rows are skipped to.
  assert.equal(initialScrollRowIndex(-1, 7, false), 0);
  assert.equal(initialScrollRowIndex(5, 7, false), 0);
  assert.equal(initialScrollRowIndex(20, 7, false), 13);
  // With the line as row 0, the list starts at least one row down.
  assert.equal(initialScrollRowIndex(-1, 7, true), 1);
  assert.equal(initialScrollRowIndex(5, 7, true), 1);
  assert.equal(initialScrollRowIndex(21, 7, true), 14);
});

test('a remembered scroll position moves one row when the line comes or goes', () => {
  assert.equal(scrollTopAcrossNoticeChange(300, false, false, 44), 300);
  assert.equal(scrollTopAcrossNoticeChange(300, true, true, 44), 300);
  assert.equal(scrollTopAcrossNoticeChange(300, false, true, 44), 344);
  assert.equal(scrollTopAcrossNoticeChange(300, true, false, 44), 256);
  assert.equal(scrollTopAcrossNoticeChange(0, false, true, 44), 44);
  assert.equal(scrollTopAcrossNoticeChange(20, true, false, 44), 0);
});

// ── How the line is drawn ──────────────────────────────────────

test('the line is one table row spanning every column, with a payee name escaped', () => {
  const notice = describe([manualFuture('m"1', '2027-06-16', { merchant_name: '<b>Roof</b> & gutters' })]);
  const rowHtml = forecastNoticeRowHtml(notice, 7);
  assert.equal(rowHtml.startsWith('<tr class="forecast-notice-row"><td colspan="7">'), true);
  assert.equal((rowHtml.match(/<tr/g) || []).length, 1);
  assert.equal(rowHtml.includes('&lt;b&gt;Roof&lt;/b&gt; &amp; gutters'), true);
  assert.equal(rowHtml.includes('<b>Roof'), false);
  assert.equal(rowHtml.includes('data-forecast-txn-id="m&quot;1"'), true);
  // No transaction id on the row itself: the right-click menu and the inline
  // editors find their row by one, and this is not a transaction row.
  assert.equal(rowHtml.includes('data-txn-id'), false);
});

test('with no rows to list, the same line is drawn as a block without a table row', () => {
  const blockHtml = forecastNoticeBlockHtml(describe([manualFuture('m1', '2027-06-16')]));
  assert.equal(blockHtml.startsWith('<div class="forecast-notice-block">'), true);
  assert.equal(blockHtml.includes('<tr'), false);
  assert.equal(blockHtml.includes('Extend forecast to Jun 16, 2027'), true);
});
