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
      + '  groupSidebarAccounts, hiddenGroupHeaderCount, _renderHiddenAccountRow, _closedAccountMenuItemsHtml, _hiddenGroupLockedReason,\n'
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

// ── The Hidden Accounts header ──────────────────────────────

const headerOf = (sidebar, accountList) => plain(sidebar.hiddenGroupHeaderCount(sidebar.groupSidebarAccounts(accountList)));

test('the header counts the hidden accounts only', () => {
  const sidebar = loadSidebar();
  assert.deepEqual(headerOf(sidebar, [
    { account_id: 'open' }, { account_id: 'h-1', is_hidden: true }, { account_id: 'h-2', is_hidden: true },
  ]), { shown: true, hiddenCount: 2, closedCount: 0 });
});

test('closed accounts do not add to the header count, hidden as well or not', () => {
  const sidebar = loadSidebar();
  assert.deepEqual(headerOf(sidebar, [
    { account_id: 'h-1', is_hidden: true },
    { account_id: 'c-1', is_closed: true },
    { account_id: 'c-2', is_closed: true, is_hidden: true },
  ]), { shown: true, hiddenCount: 1, closedCount: 2 });
});

test('with every hidden account closed, the header reads 0 and still shows, so Closed is one click away', () => {
  const sidebar = loadSidebar();
  assert.deepEqual(headerOf(sidebar, [
    { account_id: 'open' }, { account_id: 'c-1', is_closed: true, is_hidden: true },
  ]), { shown: true, hiddenCount: 0, closedCount: 1 });
});

test('with nothing hidden or closed, there is no header', () => {
  const sidebar = loadSidebar();
  assert.deepEqual(headerOf(sidebar, [{ account_id: 'open' }]), { shown: false, hiddenCount: 0, closedCount: 0 });
});

test('a closed row is the clickable hidden row, with no Unhide button', () => {
  const { _renderHiddenAccountRow } = loadSidebar();
  const html = _renderHiddenAccountRow({ account_id: 'c-1', custom_name: 'Old Card', is_closed: true }, money);
  assert.match(html, /^\s*<div class="sidebar-hidden-account-item"[^>]*onclick="selectAccount\('c-1', true\)"/);
  assert.match(html, /oncontextmenu="[^"]*_showAccountContextMenu\(event, 'c-1', true\)/);
  assert.doesNotMatch(html, /sidebar-unhide-btn/);
  assert.doesNotMatch(html, /sidebar-closed-hidden-tag/);
});

test('a hidden or closed row writes the account name as text, not markup', () => {
  const { _renderHiddenAccountRow } = loadSidebar();
  const name = 'Card <img src=x onerror=alert(1)> "quoted"';
  [{ is_hidden: true }, { is_closed: true }].forEach(state => {
    const html = _renderHiddenAccountRow({ account_id: 'h-1', custom_name: name, ...state }, money);
    assert.doesNotMatch(html, /<img/);
    assert.match(html, /title="Card &lt;img src=x onerror=alert\(1\)> &quot;quoted&quot;"/);
    assert.match(html, />Card &lt;img src=x onerror=alert\(1\)> &quot;quoted&quot;<\/span>/);
  });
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

test('a closed row still offers Rename, Reset to Default Name and Hide, which the API allows', () => {
  const { _closedAccountMenuItemsHtml } = loadSidebar();
  const html = _closedAccountMenuItemsHtml({ account_id: 'c-1', custom_name: 'Old Card', is_closed: true });
  assert.match(html, /onclick="_ctxRenameAccount\('c-1'\)"[^>]*>✏ Rename Account</);
  assert.match(html, /onclick="_ctxClearCustomName\('c-1'\)"[^>]*>↩ Reset to Default Name</);
  assert.match(html, /onclick="_hideAccount\('c-1'\)"[^>]*>🙈 Hide Account</);
  assert.doesNotMatch(html, /Unhide/);
});

test('a closed row with no custom name offers no reset, and one that is hidden offers Unhide instead of Hide', () => {
  const { _closedAccountMenuItemsHtml } = loadSidebar();
  const html = _closedAccountMenuItemsHtml({ account_id: 'c-2', is_closed: true, is_hidden: true });
  assert.match(html, /Rename Account/);
  assert.doesNotMatch(html, /Reset to Default Name/);
  assert.doesNotMatch(html, /_hideAccount/);
});

test('a closed investment row shows Add Trending Transaction disabled with the closed reason', () => {
  const { _closedAccountMenuItemsHtml } = loadSidebar();
  const html = _closedAccountMenuItemsHtml({ account_id: 'c-3', account_category: 'investment', is_closed: true });
  const trending = html.match(/<div[^>]*>📈 Add Trending Transaction<\/div>/);
  assert.ok(trending, 'Add Trending Transaction is shown');
  assert.match(trending[0], /aria-disabled="true"/);
  assert.match(trending[0], /title="This account is closed\. Reopen it to change amounts, dates or rows\."/);
  assert.doesNotMatch(trending[0], /onclick/);
});

test('a closed account that is not an investment account has no trending item', () => {
  const { _closedAccountMenuItemsHtml } = loadSidebar();
  assert.doesNotMatch(_closedAccountMenuItemsHtml({ account_id: 'c-1', is_closed: true }), /Trending/);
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
