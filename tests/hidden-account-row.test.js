const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Loads the sidebar source into a sandbox and returns the named functions.
function loadSidebar(sandboxGlobals = {}) {
  const source = fs.readFileSync(
    path.join(__dirname, '..', 'transactions/accounts-sidebar.js'), 'utf8');
  const sandbox = {
    module: { exports: {} },
    console,
    document: { addEventListener() {} },
    window: {},
    transactions: [],
    selectedAccountMode: 'all',
    selectedAccountId: null,
    // The page's escaper, from transactions/utils.js.
    escapeHtml: text => String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
    ...sandboxGlobals,
  };
  vm.runInNewContext(
    `${source}\nmodule.exports = {\n      _isHiddenGroupOpen, _isHiddenGroupLocked, _hiddenGroupMarkerHtml,\n      _toggleHiddenAccountsView, _renderHiddenAccountRow, HIDDEN_GROUP_LOCKED_REASON,\n    };`,
    sandbox,
  );
  return sandbox.module.exports;
}

const hiddenAccounts = [{ account_id: 'h-1' }, { account_id: 'h-2' }];
const money = amount => `$${amount}`;

test('the group follows the manual toggle when no hidden account is selected', () => {
  const { _isHiddenGroupOpen } = loadSidebar();
  assert.equal(_isHiddenGroupOpen(false, 'all', null, hiddenAccounts), false);
  assert.equal(_isHiddenGroupOpen(true, 'all', null, hiddenAccounts), true);
  // A visible account is selected: the group stays as toggled.
  assert.equal(_isHiddenGroupOpen(false, 'single', 'visible-1', hiddenAccounts), false);
  assert.equal(_isHiddenGroupOpen(true, 'single', 'visible-1', hiddenAccounts), true);
});

test('the group is open whenever the selected account is hidden', () => {
  const { _isHiddenGroupOpen } = loadSidebar();
  assert.equal(_isHiddenGroupOpen(false, 'single', 'h-2', hiddenAccounts), true);
  assert.equal(_isHiddenGroupOpen(true, 'single', 'h-2', hiddenAccounts), true);
  // A stale id left over from all-accounts mode does not open it.
  assert.equal(_isHiddenGroupOpen(false, 'all', 'h-2', hiddenAccounts), false);
});

test('a hidden row selects its account and Unhide stops that click', () => {
  const { _renderHiddenAccountRow } = loadSidebar();
  const html = _renderHiddenAccountRow(
    { account_id: 'h-1', custom_name: 'Old Savings', current_balance: 1200 },
    money,
  );
  assert.match(html, /^\s*<div class="sidebar-hidden-account-item"[^>]*onclick="selectAccount\('h-1', true\)"/);
  assert.match(html, /oncontextmenu="[^"]*_showAccountContextMenu\(event, 'h-1', true\)/);
  assert.match(html, /<button class="sidebar-unhide-btn"[^>]*onclick="event\.stopPropagation\(\); _unhideAccount\('h-1'\)"/);
  assert.match(html, /\$1200/);
});

test('only the selected hidden row carries the selected class', () => {
  const selected = loadSidebar({ selectedAccountMode: 'single', selectedAccountId: 'h-1' });
  assert.match(
    selected._renderHiddenAccountRow({ account_id: 'h-1', custom_name: 'A' }, money),
    /class="sidebar-hidden-account-item selected"/,
  );
  assert.doesNotMatch(
    selected._renderHiddenAccountRow({ account_id: 'h-2', custom_name: 'B' }, money),
    /selected/,
  );
  const allMode = loadSidebar({ selectedAccountMode: 'all', selectedAccountId: 'h-1' });
  assert.doesNotMatch(
    allMode._renderHiddenAccountRow({ account_id: 'h-1', custom_name: 'A' }, money),
    /selected/,
  );
});

test('the group is locked only while a hidden account is selected', () => {
  const { _isHiddenGroupLocked } = loadSidebar();
  assert.equal(_isHiddenGroupLocked('single', 'h-1', hiddenAccounts), true);
  assert.equal(_isHiddenGroupLocked('single', 'visible-1', hiddenAccounts), false);
  assert.equal(_isHiddenGroupLocked('all', null, hiddenAccounts), false);
  assert.equal(_isHiddenGroupLocked('all', 'h-1', hiddenAccounts), false);
});

test('a locked group shows the no-go sign in place of the arrow', () => {
  const { _hiddenGroupMarkerHtml, HIDDEN_GROUP_LOCKED_REASON } = loadSidebar();
  assert.match(_hiddenGroupMarkerHtml(true, true), /sidebar-hidden-toggle-locked[^>]*>🚫</);
  assert.equal(_hiddenGroupMarkerHtml(true, false), '▾');
  assert.equal(_hiddenGroupMarkerHtml(false, false), '▸');
  assert.match(HIDDEN_GROUP_LOCKED_REASON, /hidden account is selected/);
});

test('the header toggle does nothing while the group is locked', () => {
  const sandboxAccounts = [{ account_id: 'h-1', is_hidden: true }];
  // The sandbox has no DOM, so reaching the redraw throws. A locked toggle
  // returns before it; an unlocked one gets there.
  const locked = loadSidebar({
    accounts: sandboxAccounts, selectedAccountMode: 'single', selectedAccountId: 'h-1',
  });
  assert.doesNotThrow(() => locked._toggleHiddenAccountsView());
  const unlocked = loadSidebar({ accounts: sandboxAccounts });
  assert.throws(() => unlocked._toggleHiddenAccountsView());
});
