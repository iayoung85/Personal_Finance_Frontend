const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(relPaths, exportsList, sandboxGlobals = {}) {
  const source = relPaths
    .map(relPath => fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8'))
    .join('\n');
  const sandbox = { module: { exports: {} }, console, ...sandboxGlobals };
  vm.runInNewContext(`${source}\nmodule.exports = { ${exportsList} };`, sandbox);
  return { api: sandbox.module.exports, sandbox };
}

const plain = value => JSON.parse(JSON.stringify(value));

const split = load(
  ['transactions/split-transactions.js'],
  'buildSplitSaveRequest, splitSaveErrorMessage, _splitAmountInputText',
  {},
);

const bankParent = (extra = {}) => ({
  transaction_id: 'p1', source: 'plaid', status: 'cleared', amount: -120,
  plaid_amount: -100, amount_modified: true, is_split: true, ...extra,
});

// ── Save request ───────────────────────────────────────────────

test('an existing split saves as one PUT with the parent amount and piece ids', () => {
  const pieces = [
    { transaction_id: 'p1_split_0', amount: -70, category: 'Food' },
    { amount: -50, category: 'Fun' },
  ];
  const request = split.api.buildSplitSaveRequest(true, 'p1', -120, pieces);
  assert.equal(request.method, 'PUT');
  assert.equal(request.path, '/api/transactions/split/p1');
  assert.deepEqual(plain(request.body), { amount: -120, splits: pieces });
  assert.equal('transaction_id' in request.body.splits[1], false);
});

test('a new split is still one POST without a parent amount', () => {
  const pieces = [{ amount: -60, category: 'A' }, { amount: -40, category: 'B' }];
  const request = split.api.buildSplitSaveRequest(false, 'p1', -100, pieces);
  assert.equal(request.method, 'POST');
  assert.equal(request.path, '/api/transactions/split');
  assert.deepEqual(plain(request.body), { transaction_id: 'p1', splits: pieces });
});

test('the refusal text is the API message, else the fallback', () => {
  assert.equal(split.api.splitSaveErrorMessage({ error: 'The splits add up to X' }, 'fb'), 'The splits add up to X');
  assert.equal(split.api.splitSaveErrorMessage(null, 'fb'), 'fb');
});

// ── Bank amount ────────────────────────────────────────────────

test('Use bank amount applies only to a modified bank parent', () => {
  assert.equal(bankRule.api._canUseBankAmount(bankParent()), true);
  assert.equal(bankRule.api._canUseBankAmount(bankParent({ status: 'pending' })), true);
  assert.equal(bankRule.api._canUseBankAmount(bankParent({ status: 'converted' })), true);
  assert.equal(bankRule.api._canUseBankAmount(bankParent({ amount_modified: false })), false);
  assert.equal(bankRule.api._canUseBankAmount(bankParent({ source: 'manual', status: 'future' })), false);
  assert.equal(bankRule.api._canUseBankAmount(bankParent({ plaid_amount: null })), false);
  assert.equal(bankRule.api._canUseBankAmount(null), false);
});

test('the modal fills amounts in as signed text', () => {
  assert.equal(split.api._splitAmountInputText(-100), '-100.00');
  assert.equal(split.api._splitAmountInputText(2573.1), '+2573.10');
  assert.equal(split.api._splitAmountInputText(0), '0.00');
});

// ── Modal state after a failed save ────────────────────────────

function modalHarness(fetchResult, options = {}) {
  const {
    parentAmountText = '-120.00',
    storedAmount = -100,
    isEditing = true,
    focusedPiece = null,
    pieces = [
      ['p1_split_0', '-70', 'Food'],
      ['', '-50', 'Fun'],
    ],
  } = options;
  const els = {
    'split-orig-amount': { value: parentAmountText },
    'split-submit-btn': { textContent: 'Update', disabled: false },
    'split-modal': { classList: { add() {}, remove() {} } },
    'split-sum': { textContent: '' },
    'split-remaining': {
      textContent: '',
      title: '',
      classes: new Set(),
      classList: {
        toggle(name, on) { const set = els['split-remaining'].classes; if (on) set.add(name); else set.delete(name); },
      },
    },
    'split-validation-error': {
      textContent: '',
      classList: {
        hidden: true,
        add(name) { if (name === 'hidden') this.hidden = true; },
        remove(name) { if (name === 'hidden') this.hidden = false; },
        toggle() {},
      },
    },
  };
  const rows = pieces.map(([id, amount, category, description = '', memo = '']) => {
    const fields = {
      '.split-amount-input': { value: amount },
      '.split-category-autocomplete': { value: category },
      '.split-description-input': { value: description },
      '.split-memo-input': { value: memo },
    };
    return { dataset: { pieceId: id }, querySelector: sel => fields[sel] };
  });
  const calls = { status: [], closed: 0, fetches: [] };
  const summaryBox = {
    classes: new Set(),
    classList: { toggle(name, on) { if (on) summaryBox.classes.add(name); else summaryBox.classes.delete(name); } },
  };
  els.summaryBox = summaryBox;
  const sandbox = {
    document: {
      getElementById: id => els[id] || { textContent: '', classList: { toggle() {}, add() {}, remove() {} } },
      querySelectorAll: sel => (sel === '.split-row' ? rows : []),
      querySelector: sel => (sel === '.split-rows-validation' ? summaryBox : null),
      activeElement: focusedPiece === null ? null : rows[focusedPiece].querySelector('.split-amount-input'),
    },
    BACKEND_URL: '',
    authenticatedFetch: async (url, opts) => { calls.fetches.push({ url, opts }); return fetchResult; },
    showStatus: (msg, kind) => calls.status.push([msg, kind]),
    hiddenCategoryEntry: () => ({ notice: '' }),
    hiddenCategories: [],
    _resolveAutocompleteCategory: () => ({}),
    applyRowChangesFromResponse: async () => null,
    renderTransactionTable: () => {},
    selectedAccountMode: 'all',
    selectedAccountId: null,
    currentSplitTransaction: { transaction_id: 'p1', amount: storedAmount, account_id: 'a1' },
    isEditingSplit: isEditing,
    splitRows: [],
  };
  const { api, sandbox: ctx } = load(
    ['transactions/split-transactions.js'],
    'handleSplitSubmit, updateSplitValidation',
    sandbox,
  );
  return { api, ctx, els, calls };
}

test('a failed PUT keeps the modal open and shows the API error', async () => {
  const h = modalHarness({
    ok: false,
    json: async () => ({ error: 'The splits add up to -110 but the transaction amount is -120' }),
  });
  await h.api.handleSplitSubmit();
  assert.equal(h.calls.fetches.length, 1);
  assert.equal(h.calls.fetches[0].opts.method, 'PUT');
  const sent = JSON.parse(h.calls.fetches[0].opts.body);
  assert.equal(sent.amount, -120);
  assert.equal(sent.splits[0].transaction_id, 'p1_split_0');
  assert.equal('transaction_id' in sent.splits[1], false);
  assert.match(h.calls.status[0][0], /splits add up/);
  assert.notEqual(h.ctx.currentSplitTransaction, null);
  assert.equal(h.els['split-submit-btn'].textContent, 'Update');
  // The toast sits behind the modal overlay, so the refusal is on the modal too.
  assert.match(h.els['split-validation-error'].textContent, /splits add up/);
  assert.equal(h.els['split-validation-error'].classList.hidden, false);
});

test('Remaining leaves out the piece being typed and holds still while it is typed', () => {
  const parent = { parentAmountText: '-146.59', storedAmount: -146.59 };
  const typing = amount => {
    const h = modalHarness(null, { ...parent, focusedPiece: 1, pieces: [['p1_split_0', '-100', 'Shopping'], ['p1_split_1', amount, 'Dining']] });
    h.api.updateSplitValidation();
    return h;
  };
  for (const partial of ['-4', '-46', '-46.5']) {
    const h = typing(partial);
    assert.equal(h.els['split-remaining'].textContent, '-$46.59');
    assert.ok(h.els['split-remaining'].classes.has('unbalanced'));
    assert.equal(h.els['split-submit-btn'].disabled, true);
    assert.equal(h.els.summaryBox.classes.has('ready'), false);
  }
  const done = typing('-46.59');
  assert.equal(done.els['split-remaining'].textContent, '-$46.59');
  assert.match(done.els['split-remaining'].title, /this piece needs/);
  // The whole split balances, so it turns green and Update is on.
  assert.ok(done.els['split-remaining'].classes.has('balanced'));
  assert.equal(done.els['split-submit-btn'].disabled, false);
  // The summary box goes green with Update.
  assert.ok(done.els.summaryBox.classes.has('ready'));
});

test('with no piece being typed, Remaining counts every piece', () => {
  const h = modalHarness(null, {
    parentAmountText: '-146.59', storedAmount: -146.59,
    pieces: [['p1_split_0', '-100', 'Shopping'], ['p1_split_1', '-40', 'Dining']],
  });
  h.api.updateSplitValidation();
  assert.equal(h.els['split-remaining'].textContent, '-$6.59');
  assert.equal(h.els['split-remaining'].title, '');
});

test('a new piece with no category yet reads the same while typed', () => {
  const h = modalHarness(null, {
    parentAmountText: '-146.59', storedAmount: -146.59, isEditing: false, focusedPiece: 1,
    pieces: [['', '-100', 'Shopping'], ['', '-46', '']],
  });
  h.api.updateSplitValidation();
  assert.equal(h.els['split-remaining'].textContent, '-$46.59');
});

const okSave = { ok: true, json: async () => ({ message: 'ok' }) };
const sentBody = h => JSON.parse(h.calls.fetches[0].opts.body);

test('an edit save sends blank description and memo for a cleared stored piece', async () => {
  const h = modalHarness(okSave, {
    parentAmountText: '-100.00',
    pieces: [
      ['p1_split_0', '-70', 'Food', '', ''],
      ['p1_split_1', '-20', 'Fun', 'Kept text', 'kept memo'],
      ['', '-10', 'Gift', '', ''],
    ],
  });
  await h.api.handleSplitSubmit();
  const [cleared, kept, added] = sentBody(h).splits;
  assert.equal(cleared.description, '');
  assert.equal(cleared.user_memo, '');
  assert.equal(kept.description, 'Kept text');
  assert.equal(kept.user_memo, 'kept memo');
  // A new piece still leaves blank keys out.
  assert.equal('description' in added, false);
  assert.equal('user_memo' in added, false);
});

test('a new split leaves blank description and memo out', async () => {
  const h = modalHarness(okSave, {
    parentAmountText: '-100.00',
    isEditing: false,
    pieces: [['', '-60', 'A'], ['', '-40', 'B']],
  });
  await h.api.handleSplitSubmit();
  const body = sentBody(h);
  assert.equal(h.calls.fetches[0].opts.method, 'POST');
  for (const piece of body.splits) {
    assert.equal('description' in piece, false);
    assert.equal('user_memo' in piece, false);
  }
});

test('the bank amount prefill keeps its sign when the stored sign was flipped', async () => {
  // The bank says +50; the user flipped the stored amount to -50.
  const prefill = split.api._splitAmountInputText(50);
  const h = modalHarness(okSave, {
    parentAmountText: prefill,
    storedAmount: -50,
    pieces: [
      ['p1_split_0', split.api._splitAmountInputText(30), 'Pay'],
      ['p1_split_1', split.api._splitAmountInputText(20), 'Bonus'],
    ],
  });
  await h.api.handleSplitSubmit();
  const body = sentBody(h);
  assert.equal(body.amount, 50);
  assert.deepEqual(body.splits.map(piece => piece.amount), [30, 20]);
});

test('a piece opposite its parent keeps its sign through a save', async () => {
  const h = modalHarness(okSave, {
    parentAmountText: split.api._splitAmountInputText(-100),
    storedAmount: -100,
    pieces: [
      ['p1_split_0', split.api._splitAmountInputText(-110), 'Shopping'],
      ['p1_split_1', split.api._splitAmountInputText(10), 'Refund'],
    ],
  });
  await h.api.handleSplitSubmit();
  const body = sentBody(h);
  assert.deepEqual(body.splits.map(piece => piece.amount), [-110, 10]);
  assert.equal(h.calls.status.some(([, kind]) => kind === 'error'), false);
});

// ── Badge on pieces ────────────────────────────────────────────

const bankRule = load(
  ['transactions/transaction-types.js', 'transactions/context-menu.js'],
  '_canUseBankAmount',
  { accounts: [], visibleTransactions: [] },
);

// The page's own escapeHtml, which escapes the quotes a hover may carry.
const { escapeHtml } = load(['transactions/utils.js'], 'escapeHtml').api;

const badge = load(
  ['transactions/row-renderers.js'],
  '_splitPieceModifiedBadge',
  { escapeHtml, _fmtCurrency: n => `$${Math.abs(n).toFixed(2)}` },
);

test('pieces of a modified parent show the badge with the bank amount', () => {
  const html = badge.api._splitPieceModifiedBadge(bankParent());
  assert.match(html, /Modified/);
  assert.match(html, /\$100\.00/);
  assert.equal(badge.api._splitPieceModifiedBadge(bankParent({ amount_modified: false })), '');
});

test('the piece badge hover names Reset amount to Plaid, not the whole-transaction reset', () => {
  const html = badge.api._splitPieceModifiedBadge(bankParent());
  const title = html.match(/title="([^"]*)"/)[1].replace(/&quot;/g, '"');
  assert.match(title, /Reset amount to Plaid…/);
  assert.match(title, /\$100\.00/);
  assert.doesNotMatch(title, /Reset transaction/);
});

// ── Menu item ──────────────────────────────────────────────────

const menu = load(
  ['transactions/transaction-types.js', 'transactions/context-menu.js'],
  '_buildMenuItems',
  { accounts: [], visibleTransactions: [], hiddenCategories: [] },
);

const pieceMenu = parent => menu.api._buildMenuItems({
  txnId: parent.transaction_id, isSplit: true, isSplitChild: true,
  parentTransaction: parent, localTransaction: { transaction_id: 'p1_split_0' }, relatedData: parent,
}).map(item => item.action);

test('a piece menu offers Use bank amount only for a modified bank parent', () => {
  assert.ok(plain(pieceMenu(bankParent())).includes('use-bank-amount'));
  assert.ok(!plain(pieceMenu(bankParent({ amount_modified: false }))).includes('use-bank-amount'));
  assert.ok(!plain(pieceMenu(bankParent({ source: 'manual', status: 'missing' }))).includes('use-bank-amount'));
});

// ── After a hand match ─────────────────────────────────────────

test('a hand match that left pieces off opens the editor; approving does not', () => {
  const opened = [];
  const res = load(
    ['transactions/resolution.js'],
    'splitRepairTargetId, _openSplitRepairAfterMatch',
    { modifySplitModal: id => opened.push(id) },
  );
  res.api._openSplitRepairAfterMatch({ matched: true, transaction_id: 'bank1', splits_need_repair: true });
  assert.deepEqual(opened, ['bank1']);
  res.api._openSplitRepairAfterMatch({ matched: true, target_plaid_transaction_id: 'bank2', splits_need_repair: true });
  assert.deepEqual(opened, ['bank1', 'bank2']);
  res.api._openSplitRepairAfterMatch({ matched: true, transaction_id: 'bank3' });
  assert.deepEqual(opened, ['bank1', 'bank2']);
});

test('the hand-match question warns when a split row will be left off', () => {
  const res = load(['transactions/resolution.js'], 'matchConfirmMessage', {});
  const bank = { description: 'Fee', amount: -2.95, date: '2026-12-03' };
  const splitRow = {
    description: 'Energy', amount: -146.59, date: '2026-12-15', is_split: true,
    splits: [{ amount: -100 }, { amount: -46.59 }],
  };

  const splitMessage = res.api.matchConfirmMessage(splitRow, bank);
  assert.match(splitMessage, /bank's amount, -\$2\.95, replaces -\$146\.59/);
  assert.match(splitMessage, /pieces add up to -\$146\.59/);
  assert.match(splitMessage, /cannot be undone/);

  const unsplitMessage = res.api.matchConfirmMessage({ ...splitRow, is_split: false, splits: [] }, bank);
  assert.match(unsplitMessage, /replaces -\$146\.59/);
  assert.doesNotMatch(unsplitMessage, /split/);

  const sameAmount = res.api.matchConfirmMessage(splitRow, { ...bank, amount: -146.59 });
  assert.equal(sameAmount, 'Match "Energy" (-$146.59, 2026-12-15) to "Fee" (-$146.59, 2026-12-03)?');
});

test('only the two hand-match paths call the repair opener', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'transactions/resolution.js'), 'utf8');
  const callSites = source.match(/^\s+_openSplitRepairAfterMatch\(result\);/gm) || [];
  assert.equal(callSites.length, 2);
  // The approve flow reads no splits_need_repair, so it has no way to open the editor.
  const approveBody = source.slice(source.indexOf('async function approve'), source.indexOf('async function approve') + 3000);
  assert.equal(/_openSplitRepairAfterMatch|modifySplitModal/.test(approveBody), false);
});
