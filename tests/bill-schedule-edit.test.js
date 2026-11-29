const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const box = { module: { exports: {} }, console, formatCurrency: () => '', getAppConfig: () => ({}), document: { addEventListener() {} } };
vm.runInNewContext(
  `${fs.readFileSync(path.join(__dirname, '..', 'date-helpers.js'), 'utf8')}\n`
    + `${fs.readFileSync(path.join(__dirname, '..', 'shared/plaid-category-picker.js'), 'utf8')}\n`
    + `${fs.readFileSync(path.join(__dirname, '..', 'bills/modal.js'), 'utf8')}\n`
    + 'module.exports = { _synthesizeStartDate, _bmShouldSendStartDate, _bmEarlierMonthDay, _bmScheduleChanges, _buildBillUpdatePayload, _bmUpcomingPreviewDates, _bmResolveMonthDay, _bmSixMonthsFromNow, '
    + '_bmGenerateDescription, _bmPreviewDatesHtml, _bmRenderWeekly, _bmSkipThirdControlState, _bmSyncSkipThirdControl, '
    + 'setEditData(bill) { _billModalEditData = bill; } };',
  box,
  { filename: 'modal.js' },
);
const m = box.module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));
const isoDates = (preview) => [...preview].map(entry => entry.date);

test('twice-monthly synthesis in a month already past uses the earlier day', () => {
  const form = { frequency: 'twice_monthly', start_date: '2026-07-01', day_of_month: 25, second_day_of_month: 10 };
  assert.equal(m._synthesizeStartDate(form, '2026-10-20'), '2026-07-10');
  assert.equal(m._bmEarlierMonthDay(-1, 5), 5);
  assert.equal(m._bmEarlierMonthDay(-1, null), -1);
});

test('monthly synthesis keeps the picked day', () => {
  const form = { frequency: 'monthly', start_date: '2026-07-01', day_of_month: 25 };
  assert.equal(m._synthesizeStartDate(form), '2026-07-25');
});

test('untouched start month is not sent', () => {
  assert.equal(m._bmShouldSendStartDate({
    frequency: 'monthly', storedStart: '2026-07-25', rawFormStart: '2026-07-01',
    synthesizedStart: '2026-07-25', dayFieldsChanged: false,
  }), false);
});

test('twice-monthly with unchanged fields is not sent even if synthesis differs', () => {
  assert.equal(m._bmShouldSendStartDate({
    frequency: 'twice_monthly', storedStart: '2026-07-25', rawFormStart: '2026-07-01',
    synthesizedStart: '2026-07-10', dayFieldsChanged: false,
  }), false);
});

test('changed start month is sent', () => {
  assert.equal(m._bmShouldSendStartDate({
    frequency: 'monthly', storedStart: '2026-07-25', rawFormStart: '2026-09-01',
    synthesizedStart: '2026-09-25', dayFieldsChanged: false,
  }), true);
});

test('changed day with a different synthesized start is sent', () => {
  assert.equal(m._bmShouldSendStartDate({
    frequency: 'monthly', storedStart: '2026-07-25', rawFormStart: '2026-07-01',
    synthesizedStart: '2026-07-10', dayFieldsChanged: true,
  }), true);
});

test('full-date frequencies compare the whole date', () => {
  const base = { frequency: 'weekly', storedStart: '2026-07-14', synthesizedStart: '', dayFieldsChanged: false };
  assert.equal(m._bmShouldSendStartDate({ ...base, rawFormStart: '2026-07-14' }), false);
  assert.equal(m._bmShouldSendStartDate({ ...base, rawFormStart: '2026-07-21' }), true);
});

const storedBill = {
  frequency: 'monthly', interval: 1, start_date: '2026-07-25', second_date: null,
  day_of_month: 25, second_day_of_month: null, day_of_week: null,
  end_type: 'never', end_date: null, max_occurrences: null,
};
const untouchedForm = { ...storedBill, start_date: '2026-07-01', amount: 5 };

test('schedule field changes always carry the synthesized start', () => {
  const form = { ...untouchedForm, day_of_month: 10, interval: 2 };
  const changes = m._bmScheduleChanges(form, storedBill);
  assert.deepEqual(JSON.parse(JSON.stringify(changes)),
    { interval: 2, day_of_month: 10, start_date: '2026-07-10' });
});

test('a change to which dates the bill falls on carries start_date; an untouched form carries nothing', () => {
  const weekly = { ...storedBill, frequency: 'weekly', start_date: '2026-07-14', day_of_week: 1, day_of_month: null };
  const same = { ...weekly };
  assert.deepEqual(JSON.parse(JSON.stringify(m._bmScheduleChanges(same, weekly))), {});
  for (const change of [{ interval: 2 }, { day_of_week: 3 }, { second_date: '2026-07-20' }]) {
    const out = m._bmScheduleChanges({ ...same, ...change }, weekly);
    assert.equal(out.start_date, '2026-07-14', JSON.stringify(change));
  }
});

test('changing only the end conditions keeps the stored start', () => {
  const form = { ...untouchedForm, end_type: 'on_date', end_date: '2027-01-01' };
  const changes = JSON.parse(JSON.stringify(m._bmScheduleChanges(form, storedBill)));
  assert.deepEqual(changes, { end_type: 'on_date', end_date: '2027-01-01' });
});

const TODAY = '2026-10-20';
const twiceMonthlyBill = {
  frequency: 'twice_monthly', interval: 1, start_date: '2026-10-15', second_date: null,
  day_of_month: 15, second_day_of_month: -1, day_of_week: null,
  end_type: 'never', end_date: null, max_occurrences: null,
};
const twiceMonthlyForm = { ...twiceMonthlyBill, start_date: '2026-10-01' };

test('last day resolves to the end of its own month', () => {
  assert.equal(m._bmResolveMonthDay(2026, 1, -1).getDate(), 28);
  assert.equal(m._bmResolveMonthDay(2026, 8, -1).getDate(), 30);
  assert.equal(m._bmResolveMonthDay(2026, 8, 31).getDate(), 30);
  assert.equal(m._bmResolveMonthDay(2026, 9, -1).getMonth(), 9);
});

test('twice-monthly synthesis in the current month picks the day still ahead', () => {
  const form = { ...twiceMonthlyForm, day_of_month: 16 };
  assert.equal(m._synthesizeStartDate(form, TODAY), '2026-10-31');
  assert.equal(m._synthesizeStartDate({ ...form, day_of_month: 25 }, TODAY), '2026-10-25');
  assert.equal(m._synthesizeStartDate({ ...form, day_of_month: 1, second_day_of_month: 15 }, TODAY), '2026-10-01');
});

test('moving a 15th-and-last bill to the 16th starts on the 31st, and the preview agrees', () => {
  const form = { ...twiceMonthlyForm, day_of_month: 16 };
  const changes = m._bmScheduleChanges(form, twiceMonthlyBill, TODAY);
  assert.equal(changes.start_date, '2026-10-31');
  assert.deepEqual(isoDates(m._bmUpcomingPreviewDates(form, twiceMonthlyBill, TODAY, 5)),
    ['2026-10-31', '2026-11-16', '2026-11-30', '2026-12-16', '2026-12-31']);
});

test('a plain edit previews from today on, not from the stored start', () => {
  const dates = m._bmUpcomingPreviewDates(twiceMonthlyForm, twiceMonthlyBill, TODAY, 3);
  assert.deepEqual(isoDates(dates), ['2026-10-31', '2026-11-15', '2026-11-30']);
});

test('dates before today still count toward an occurrence limit', () => {
  const weeklyBill = {
    ...storedBill, frequency: 'weekly', start_date: '2026-10-06', day_of_week: 1, day_of_month: null,
    end_type: 'after_occurrences', max_occurrences: 4,
  };
  const dates = m._bmUpcomingPreviewDates({ ...weeklyBill }, weeklyBill, TODAY, 10);
  assert.deepEqual(isoDates(dates), ['2026-10-20', '2026-10-27']);
});

test('six months from a month-end date stays in the target month', () => {
  assert.equal(m._bmSixMonthsFromNow(new Date(2026, 7, 31)), '2027-02-28');
  assert.equal(m._bmSixMonthsFromNow(new Date(2027, 7, 31)), '2028-02-29');
  assert.equal(m._bmSixMonthsFromNow(new Date(2026, 11, 31)), '2027-06-30');
  assert.equal(m._bmSixMonthsFromNow(new Date(2026, 2, 15)), '2026-09-15');
});

// ── Skip the 3rd occurrence in a month ──────────────────────────

const PAYDAY_TODAY = '2026-12-20';
const fridayBill = {
  frequency: 'weekly', interval: 2, start_date: '2026-04-10', second_date: null,
  day_of_month: null, second_day_of_month: null, day_of_week: 4,
  end_type: 'never', end_date: null, max_occurrences: null,
  amount: 208.33, skip_third_in_month: false,
};
const skippingForm = { ...fridayBill, skip_third_in_month: true };
// 'x' marks a skipped date, so one list shows both the dates and their order.
const marked = (preview) => [...preview].map(entry => (entry.skipped ? `${entry.date} x` : entry.date));

test('the Friday series lists the third January date as skipped, on top of the payments asked for', () => {
  assert.deepEqual(marked(m._bmUpcomingPreviewDates(skippingForm, fridayBill, PAYDAY_TODAY, 4)),
    ['2027-01-01', '2027-01-15', '2027-01-29 x', '2027-02-12', '2027-02-26']);
  const long = m._bmUpcomingPreviewDates(skippingForm, fridayBill, PAYDAY_TODAY, 16);
  assert.equal([...long].filter(entry => !entry.skipped).length, 16);
  assert.deepEqual([...long].filter(entry => entry.skipped).map(entry => entry.date), ['2027-01-29', '2027-07-30']);
});

test('the flag off, and any other schedule, lists every date', () => {
  assert.deepEqual(marked(m._bmUpcomingPreviewDates(fridayBill, fridayBill, PAYDAY_TODAY, 4)),
    ['2027-01-01', '2027-01-15', '2027-01-29', '2027-02-12']);
  for (const interval of [1, 4]) {
    const form = { ...skippingForm, interval, start_date: '2027-01-01' };
    const preview = [...m._bmUpcomingPreviewDates(form, null, PAYDAY_TODAY, 8)];
    assert.equal(preview.some(entry => entry.skipped), false, `interval ${interval}`);
    assert.ok(preview.some(entry => entry.date === '2027-01-29'), `interval ${interval}`);
  }
});

test('a new bill starting on a third date of the calendar month has that date skipped', () => {
  const form = { ...skippingForm, start_date: '2027-01-29' };
  assert.deepEqual(marked(m._bmUpcomingPreviewDates(form, null, PAYDAY_TODAY, 2)),
    ['2027-01-29 x', '2027-02-12', '2027-02-26']);
});

test('a skipped date already past, or before the start, is not listed; one falling today is', () => {
  assert.deepEqual(marked(m._bmUpcomingPreviewDates(skippingForm, fridayBill, '2027-01-30', 1)), ['2027-02-12']);
  assert.deepEqual(marked(m._bmUpcomingPreviewDates(skippingForm, fridayBill, '2027-01-29', 1)),
    ['2027-01-29 x', '2027-02-12']);
});

test('a skipped date uses none of an occurrence limit and is not shown after the last payment', () => {
  const limited = { ...skippingForm, start_date: '2027-01-01', end_type: 'after_occurrences' };
  assert.deepEqual(marked(m._bmUpcomingPreviewDates({ ...limited, max_occurrences: 3 }, null, PAYDAY_TODAY, 10)),
    ['2027-01-01', '2027-01-15', '2027-01-29 x', '2027-02-12']);
  assert.deepEqual(marked(m._bmUpcomingPreviewDates({ ...limited, max_occurrences: 2 }, null, PAYDAY_TODAY, 10)),
    ['2027-01-01', '2027-01-15']);
  // A skipped date already past counted for nothing either.
  assert.deepEqual(marked(m._bmUpcomingPreviewDates(
    { ...limited, max_occurrences: 4 }, { ...limited, max_occurrences: 4 }, '2027-02-01', 10)),
    ['2027-02-12', '2027-02-26']);
});

test('the preview strikes a skipped date through, says so, and does not number it', () => {
  const html = m._bmPreviewDatesHtml([
    { date: '2027-01-15', skipped: false }, { date: '2027-01-29', skipped: true }, { date: '2027-02-12', skipped: false },
  ], '+$5.00');
  assert.match(html, /#1 — 2027-01-15/);
  assert.match(html, /<s>2027-01-29<\/s><\/span>\s*<span class="date-amount">Skipped</);
  assert.match(html, /#2 — 2027-02-12/);
  assert.equal(html.match(/\+\$5\.00/g).length, 2);
});

test('the preview sentence names the skip only when the schedule skips', () => {
  assert.match(m._bmGenerateDescription(skippingForm), /Every 2 weeks on Friday, skipping the 3rd in a month, starting 2026-04-10$/);
  assert.match(m._bmGenerateDescription(fridayBill), /Every 2 weeks on Friday starting 2026-04-10$/);
  assert.doesNotMatch(m._bmGenerateDescription({ ...skippingForm, interval: 3 }), /skipping/);
});

test('ticking or unticking the box alone sends only the flag', () => {
  m.setEditData(fridayBill);
  assert.deepEqual(plain(m._buildBillUpdatePayload('bill_1', skippingForm, 208.33, null)), { skip_third_in_month: true });
  m.setEditData(skippingForm);
  assert.deepEqual(plain(m._buildBillUpdatePayload('bill_1', fridayBill, 208.33, null)), { skip_third_in_month: false });
  assert.deepEqual(plain(m._buildBillUpdatePayload('bill_1', skippingForm, 208.33, null)), {});
});

test('moving a skipping bill off every 2 weeks sends the flag as false', () => {
  m.setEditData(skippingForm);
  assert.deepEqual(plain(m._buildBillUpdatePayload('bill_1', { ...skippingForm, interval: 3 }, 208.33, null)),
    { interval: 3, start_date: '2026-04-10', skip_third_in_month: false });
});

test('a stored bill without the flag opens unticked and an untouched save sends nothing', () => {
  const { skip_third_in_month: _dropped, ...olderBill } = fridayBill;
  assert.doesNotMatch(m._bmRenderWeekly(olderBill, PAYDAY_TODAY), /\schecked/);
  assert.doesNotMatch(m._bmRenderWeekly(null, PAYDAY_TODAY), /\schecked/);
  assert.match(m._bmRenderWeekly(skippingForm, PAYDAY_TODAY), /id="bill-skip-third"[^>]*\schecked>/);
  m.setEditData(olderBill);
  assert.deepEqual(plain(m._buildBillUpdatePayload('bill_1', fridayBill, 208.33, null)), {});
});

test('the box is greyed out, off and explained unless the interval is 2', () => {
  for (const interval of [1, 3]) {
    assert.deepEqual(plain(m._bmSkipThirdControlState(interval, true)),
      { disabled: true, checked: false, note: 'Only for a bill that repeats every 2 weeks' });
  }
  assert.deepEqual([m._bmSkipThirdControlState(2, true)].map(state => [state.disabled, state.checked]), [[false, true]]);
  assert.deepEqual([m._bmSkipThirdControlState(2, false)].map(state => [state.disabled, state.checked]), [[false, false]]);
});

test('the box follows the interval field and gives the choice back when it returns to 2', () => {
  const checkbox = { checked: true, disabled: false, dataset: {} };
  const interval = { value: '2' };
  const note = { textContent: '' };
  const label = { classList: { toggle(_name, on) { label.muted = on; } } };
  const elements = {
    'bill-skip-third': checkbox, 'bill-interval': interval,
    'bill-skip-third-note': note, 'bill-skip-third-label': label,
  };
  box.document.getElementById = (id) => elements[id] || null;
  const syncAt = (value) => {
    interval.value = value;
    m._bmSyncSkipThirdControl();
    return [checkbox.disabled, checkbox.checked, label.muted];
  };
  assert.deepEqual(syncAt('2'), [false, true, false]);
  assert.deepEqual(syncAt('3'), [true, false, true]);
  assert.match(note.textContent, /every 2 weeks/);
  assert.deepEqual(syncAt(''), [true, false, true]);
  assert.deepEqual(syncAt('2'), [false, true, false]);
  checkbox.checked = false;
  assert.deepEqual(syncAt('2'), [false, false, false]);
  syncAt('1');
  assert.deepEqual(syncAt('2'), [false, false, false]);
  delete box.document.getElementById;
});
