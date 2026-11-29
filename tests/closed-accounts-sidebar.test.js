const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = relPath => fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

// Loads the sidebar source into a sandbox and returns the named functions.
function loadSidebar(sandboxGlobals = {}) {
  const sandbox = {
    module: { exports: {} },
    console,
    URLSearchParams,
    document: { addEventListener() {} },
    window: {},
    transactions: [],
    selectedAccountMode: 'all',
    selectedAccountId: null,
    escapeHtml: text => String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'),
    ...sandboxGlobals,
  };
  vm.runInNewContext(
    `${read('shared/close-dialog-link.js')}\n${read('transactions/accounts-sidebar.js')}\nmodule.exports = {\n`
      + '  groupSidebarAccounts, _renderHiddenAccountRow, _closedAccountMenuItemsHtml, _hiddenGroupLockedReason,\n'
      + '  _isHiddenGroupLocked, _toggleHiddenAccountsView, HIDDEN_GROUP_LOCKED_REASON, CLOSED_GROUP_LOCKED_REASON,\n'
      + '  parseCloseDialogLink, closeDialogHref, CLOSE_DIALOG_LINK_ACCOUNT, CLOSE_DIALOG_LINK_BANK,\n};',
    sandbox,
  );
  return sandbox.module.exports;
}

const money = amount => `$${amount}`;
const ids = list => plain(list.map(account => account.account_id));

test('a closed account goes under Closed whether or not it is hidden', () => {
  const { groupSidebarAccounts } = loadSidebar();
  const groups = groupSidebarAccounts([
    { account_id: 'open' },
    { account_id: 'hidden', is_hidden: true },
    { account_id: 'closed', is_closed: true },
    { account_id: 'closed-hidden', is_closed: true, is_hidden: true },
  ]);
  assert.deepEqual(ids(groups.listed), ['open']);
  assert.deepEqual(ids(groups.hidden), ['hidden']);
  assert.deepEqual(ids(groups.closed), ['closed', 'closed-hidden']);
});

test('with nothing closed the hidden rows are the whole group, and no accounts group to nothing', () => {
  const { groupSidebarAccounts } = loadSidebar();
  const groups = groupSidebarAccounts([{ account_id: 'open' }, { account_id: 'hidden', is_hidden: true }]);
  assert.deepEqual(ids(groups.closed), []);
  assert.deepEqual(ids(groups.hidden), ['hidden']);
  assert.deepEqual(plain(groupSidebarAccounts(undefined)), { listed: [], hidden: [], closed: [] });
});

test('a closed row is the clickable hidden row, with no Unhide button', () => {
  const { _renderHiddenAccountRow } = loadSidebar();
  const html = _renderHiddenAccountRow({ account_id: 'c-1', custom_name: 'Old Card', is_closed: true }, money);
  assert.match(html, /^\s*<div class="sidebar-hidden-account-item"[^>]*onclick="selectAccount\('c-1', true\)"/);
  assert.match(html, /oncontextmenu="[^"]*_showAccountContextMenu\(event, 'c-1', true\)/);
  assert.doesNotMatch(html, /sidebar-unhide-btn/);
  assert.doesNotMatch(html, /sidebar-closed-hidden-tag/);
});

test('a closed row that is hidden as well says so', () => {
  const { _renderHiddenAccountRow } = loadSidebar();
  const html = _renderHiddenAccountRow(
    { account_id: 'c-2', custom_name: 'Old Savings', is_closed: true, is_hidden: true }, money);
  assert.match(html, /<span class="sidebar-closed-hidden-tag"[^>]*>hidden<\/span>/);
  assert.doesNotMatch(html, /sidebar-unhide-btn/);
});

test('the selected closed row is highlighted', () => {
  const selected = loadSidebar({ selectedAccountMode: 'single', selectedAccountId: 'c-1' });
  assert.match(
    selected._renderHiddenAccountRow({ account_id: 'c-1', custom_name: 'Old Card', is_closed: true }, money),
    /class="sidebar-hidden-account-item selected"/,
  );
});

test('the menu of a closed row offers Reopen through a link the Accounts page reads back', () => {
  const sidebar = loadSidebar();
  const html = sidebar._closedAccountMenuItemsHtml({ account_id: 'c 1&x', is_closed: true });
  const href = html.match(/href="([^"]+)"/)[1].replace(/&amp;/g, '&');
  assert.equal(href, 'accounts.html?dialog=close&account=c%201%26x');
  assert.deepEqual(plain(sidebar.parseCloseDialogLink(href.split('?')[1])), { scope: 'account', subjectId: 'c 1&x' });
  assert.match(html, /Reopen Account…/);
  assert.doesNotMatch(html, /Unhide/);
});

test('Unhide is offered in the menu only for a closed account that is hidden', () => {
  const { _closedAccountMenuItemsHtml } = loadSidebar();
  assert.match(
    _closedAccountMenuItemsHtml({ account_id: 'c-2', is_closed: true, is_hidden: true }),
    /onclick="_unhideAccount\('c-2'\)"/,
  );
});

test('a close-dialog link names a bank or an account, and anything else is not one', () => {
  const link = loadSidebar();
  assert.equal(link.closeDialogHref(link.CLOSE_DIALOG_LINK_BANK, 'bank_1'), 'accounts.html?dialog=close&bank=bank_1');
  assert.deepEqual(plain(link.parseCloseDialogLink('?dialog=close&bank=bank_1')), { scope: 'bank', subjectId: 'bank_1' });
  assert.equal(link.parseCloseDialogLink('?dialog=archive&account=a'), null);
  assert.equal(link.parseCloseDialogLink('?dialog=close'), null);
  assert.equal(link.parseCloseDialogLink(''), null);
});

test('the group is locked open while a closed account is selected, and says which kind', () => {
  const sidebar = loadSidebar();
  const closed = [{ account_id: 'c-1', is_closed: true }];
  const members = [{ account_id: 'h-1', is_hidden: true }].concat(closed);
  assert.equal(sidebar._isHiddenGroupLocked('single', 'c-1', members), true);
  assert.equal(sidebar._hiddenGroupLockedReason('c-1', closed), sidebar.CLOSED_GROUP_LOCKED_REASON);
  assert.equal(sidebar._hiddenGroupLockedReason('h-1', closed), sidebar.HIDDEN_GROUP_LOCKED_REASON);
  assert.match(sidebar.CLOSED_GROUP_LOCKED_REASON, /closed account is selected/);
});

test('the header toggle does nothing while a closed account that is not hidden is selected', () => {
  const sandboxAccounts = [{ account_id: 'c-1', is_closed: true, is_hidden: false }];
  // The sandbox has no DOM, so reaching the redraw throws. A locked toggle
  // returns before it; an unlocked one gets there.
  const locked = loadSidebar({
    accounts: sandboxAccounts, selectedAccountMode: 'single', selectedAccountId: 'c-1',
  });
  assert.doesNotThrow(() => locked._toggleHiddenAccountsView());
  const unlocked = loadSidebar({ accounts: sandboxAccounts });
  assert.throws(() => unlocked._toggleHiddenAccountsView());
});
