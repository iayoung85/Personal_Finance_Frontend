// ============================================================
// transactions/split-transactions.js — Split Transaction UI
// Modal for creating / modifying / deleting split transactions.
// NOTE: currentSplitTransaction, splitRows, isEditingSplit are
// declared in state.js so they're shared across modules.
// ============================================================

/**
 * Parse a split amount string, applying the parent transaction's sign
 * convention when the user omits an explicit +/- prefix.
 *
 * Rules:
 *   - Explicit "+" or "-" prefix: use that sign with the parsed magnitude.
 *   - No sign prefix: inherit the parent transaction's sign.
 *     (parent negative → entered value becomes negative, parent positive → positive)
 *   - Returns NaN for unparseable input.
 */
function _parseSplitAmount(rawValue, parentAmount) {
  const trimmed = (rawValue || '').trim().replace(/[$,]/g, '');
  if (!trimmed) return NaN;

  const hasExplicitSign = trimmed.startsWith('+') || trimmed.startsWith('-');
  const magnitude = parseFloat(trimmed.replace(/^[+-]/, ''));
  if (isNaN(magnitude)) return NaN;

  if (hasExplicitSign) {
    // User explicitly chose the sign
    return trimmed.startsWith('-') ? -magnitude : magnitude;
  }

  // No sign given — inherit the parent's direction
  return parentAmount < 0 ? -magnitude : magnitude;
}

/**
 * The categories a split piece may keep even when hidden: its own, and the
 * category of the transaction being split, which a first split's blank
 * pieces would otherwise be refused.
 * @param {string} parentCategory The split transaction's category as its row shows it.
 * @param {string} pieceCategory The piece's category when the modal opened.
 * @returns {string[]}
 */
function splitPieceHeldCategories(parentCategory, pieceCategory) {
  return [pieceCategory, parentCategory].filter(Boolean);
}

/** The transaction's category as its row shows it: the user's, else Plaid's mapped name. */
function _splitParentCategory(txn) {
  if (!txn) return '';
  if (txn.user_category) return txn.user_category;
  if (!txn.personal_finance_category) return '';
  const displayNames = getCategoryDisplayNames(txn.personal_finance_category);
  return buildCategoryString(displayNames.primary, displayNames.trimmed);
}

function _splitRowHeldCategories(row) {
  return splitPieceHeldCategories(
    _splitParentCategory(currentSplitTransaction),
    row ? row.dataset.heldCategory : ''
  );
}

/**
 * An amount the modal fills in itself, as input text: always signed ("+" or
 * "-"), two decimals. An unsigned value is read with a reference amount's
 * sign, so a prefill without its sign would flip whenever it differs from
 * that reference: a bank amount opposite the stored one, or a piece opposite
 * its parent.
 * @param {number} amount Ledger-signed amount.
 * @returns {string}
 */
function _splitAmountInputText(amount) {
  const value = Number(amount);
  const magnitude = Math.abs(value).toFixed(2);
  if (Number(magnitude) === 0) return magnitude;
  return value < 0 ? `-${magnitude}` : `+${magnitude}`;
}

/**
 * The request that saves the modal. A new split is one POST; an existing one
 * is one PUT carrying the parent amount and every piece, so the API checks
 * the whole set and a failure leaves what was stored.
 * @param {boolean} isEditing Whether the parent already has pieces.
 * @param {string} parentId The parent's transaction_id.
 * @param {number} parentAmount The parent amount as entered (ledger sign).
 * @param {Array<Object>} pieces Pieces in the API's shape; stored ones carry `transaction_id`.
 * @returns {{method: string, path: string, body: Object}}
 */
function buildSplitSaveRequest(isEditing, parentId, parentAmount, pieces) {
  if (isEditing) {
    return {
      method: 'PUT',
      path: `/api/transactions/split/${encodeURIComponent(parentId)}`,
      body: { amount: parentAmount, splits: pieces },
    };
  }
  return {
    method: 'POST',
    path: '/api/transactions/split',
    body: { transaction_id: parentId, splits: pieces },
  };
}

/**
 * The sentence shown when a save is refused.
 * @param {Object|null} errorBody Parsed JSON body of the failed response.
 * @param {string} fallback Used when the body has no message.
 * @returns {string}
 */
function splitSaveErrorMessage(errorBody, fallback) {
  return (errorBody && (errorBody.error || errorBody.message)) || fallback;
}

/** The parent amount as typed, read against the stored sign; NaN when unusable. */
function _splitEnteredParentAmount() {
  const input = document.getElementById('split-orig-amount');
  if (!input || !currentSplitTransaction) return NaN;
  return _parseSplitAmount(input.value, currentSplitTransaction.amount);
}

// Open split modal for creating a new split
function openSplitModal(txn) {
  currentSplitTransaction = txn;
  isEditingSplit = false;
  splitRows = [];
  
  // Populate original transaction data
  const dateStr = formatDate(txn.date);
  
  document.getElementById('split-modal-title').textContent = 'Create Split Transaction';
  // A save leaves its in-progress label on the button; each opening resets it.
  document.getElementById('split-submit-btn').textContent = 'Create';
  document.getElementById('split-orig-date').textContent = dateStr;
  document.getElementById('split-orig-description').textContent = txn.description || txn.name || '';
  document.getElementById('split-orig-account').textContent = txn.bank_account || '';
  // A new split cannot change the parent's amount; the input only shows it.
  const createAmountInput = document.getElementById('split-orig-amount');
  createAmountInput.value = _splitAmountInputText(txn.amount);
  createAmountInput.disabled = true;
  
  // Initialize with 2 empty split rows
  document.getElementById('split-rows').innerHTML = '';
  addSplitRow();
  addSplitRow();
  
  // Show modal
  document.getElementById('split-modal').classList.remove('hidden');
  
  // Initialize validation display
  updateSplitValidation();
}

/**
 * Open the split modal on a parent that already has pieces.
 * @param {string} parentTransactionId
 * @param {{parentAmount?: number}} [options] `parentAmount` starts the parent
 *   amount input at that value instead of the stored one, so the pieces show
 *   what is left to rebalance.
 */
async function modifySplitModal(parentTransactionId, options) {
  try {
    // Get split data from backend using the parent's unified transaction_id
    const response = await authenticatedFetch(
      `${BACKEND_URL}/api/transactions/split/${parentTransactionId}`
    );
    
    if (!response.ok) {
      throw new Error('Failed to fetch split data');
    }
    
    const data = await response.json();
    const splits = data.splits || [];
    
    if (splits.length === 0) {
      showStatus('No splits found', 'error');
      return;
    }
    
    // Find parent transaction directly by unified transaction_id
    const parentTxn = transactions.find(t => t.transaction_id === parentTransactionId);
    
    if (!parentTxn) {
      showStatus('Parent transaction not found', 'error');
      return;
    }
    
    currentSplitTransaction = parentTxn;
    isEditingSplit = true;
    splitRows = [];
    
    // Populate original transaction data
    const dateStr = formatDate(parentTxn.date);
    
    document.getElementById('split-modal-title').textContent = 'Modify Split Transaction';
    document.getElementById('split-submit-btn').textContent = 'Update';
    document.getElementById('split-orig-date').textContent = dateStr;
    document.getElementById('split-orig-description').textContent = parentTxn.description || parentTxn.name || '';
    document.getElementById('split-orig-account').textContent = parentTxn.bank_account || '';
    const startAmount = options && Number.isFinite(options.parentAmount)
      ? options.parentAmount
      : parentTxn.amount;
    const editAmountInput = document.getElementById('split-orig-amount');
    editAmountInput.value = _splitAmountInputText(startAmount);
    editAmountInput.disabled = false;
    
    // Populate split rows with existing data
    document.getElementById('split-rows').innerHTML = '';
    splits.forEach(split => {
      addSplitRow(
        _splitAmountInputText(split.amount),
        split.user_category || split.personal_finance_category?.detailed || '',
        split.user_memo || '',
        split.description || '',
        split.transaction_id || ''
      );
    });
    
    // Show modal
    document.getElementById('split-modal').classList.remove('hidden');
    updateSplitValidation();
    
  } catch (error) {
    showStatus(`Error loading split data: ${error.message}`, 'error');
  }
}

// Add a split row to the modal
function addSplitRow(amount = '', category = '', memo = '', description = '', pieceId = '') {
  const splitRowsContainer = document.getElementById('split-rows');
  const rowIndex = splitRows.length;
  
  const rowDiv = document.createElement('div');
  rowDiv.className = 'split-row';
  rowDiv.id = `split-row-${rowIndex}`;
  // A hidden category already on the piece stays acceptable when the modal is
  // reopened to edit the split.
  rowDiv.dataset.heldCategory = category || '';
  // A stored piece keeps its id so the save updates it in place.
  rowDiv.dataset.pieceId = pieceId || '';
  
  rowDiv.innerHTML = `
    <div>
      <div class="split-row-label">Amount</div>
      <input type="text" inputmode="decimal" value="${amount}" placeholder="0.00" class="split-amount-input" 
             onchange="updateSplitValidation()" oninput="updateSplitValidation()"
             onfocus="updateSplitValidation()" onblur="updateSplitValidation()">
    </div>
    <div>
      <div class="split-row-label">Description (Optional)</div>
      <input type="text" value="${escapeHtml(description)}" placeholder="Inherits parent" class="split-description-input" maxlength="500">
    </div>
    <div>
      <div class="split-row-label">Category</div>
      <div class="split-category-autocomplete-wrap" data-split-row-id="${rowIndex}">
        <input type="text" value="${escapeHtml(category)}" placeholder="Type category..." 
               class="split-category-autocomplete" data-split-row-id="${rowIndex}"
               onchange="updateSplitValidation()" oninput="updateSplitValidation()">
        <div class="split-category-ac-list" data-split-row-id="${rowIndex}"></div>
      </div>
    </div>
    <div>
      <div class="split-row-label">Memo (Optional)</div>
      <input type="text" value="${escapeHtml(memo)}" placeholder="Enter memo..." class="split-memo-input" maxlength="256">
    </div>
    <button type="button" class="split-row-remove" onclick="removeSplitRow(${rowIndex})" title="Remove this split">−</button>
  `;
  
  splitRowsContainer.appendChild(rowDiv);
  splitRows.push({ rowIndex, element: rowDiv });
  
  // Attach autocomplete event handlers to the new row
  attachSplitCategoryAutocomplete(rowIndex);
}

// Attach autocomplete event handlers to split category input
function attachSplitCategoryAutocomplete(rowIndex) {
  const input = document.querySelector(`.split-category-autocomplete[data-split-row-id="${rowIndex}"]`);
  if (!input) return;
  
  // Input event for showing autocomplete
  input.addEventListener('input', function() {
    showSplitCategoryAutocomplete(this, rowIndex);
  });
  
  // Focus event - select all
  input.addEventListener('focus', function() {
    selectAllOnFocus(this);
  });
  
  // Keyboard navigation (Arrow keys, Enter, Tab accept, Escape close)
  input.addEventListener('keydown', function(e) {
    const list = document.querySelector(`.split-category-ac-list[data-split-row-id="${rowIndex}"]`);
    const items = list.querySelectorAll('.split-category-ac-item');
    let activeIndex = Array.from(items).findIndex(item => item.classList.contains('active'));

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = Math.min(activeIndex + 1, items.length - 1);
      items.forEach(item => item.classList.remove('active'));
      if (items[next]) items[next].classList.add('active');
      items[next]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = Math.max(activeIndex - 1, 0);
      items.forEach(item => item.classList.remove('active'));
      if (items[prev]) items[prev].classList.add('active');
      items[prev]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Tab') {
      // If dropdown has suggestions, accept the highlighted (or first) suggestion.
      // Otherwise, if the current input resolves to a valid category, move focus to the memo input.
      const active = Array.from(items).find(item => item.classList.contains('active'));
      const first = active || items[0];

      if (first) {
        e.preventDefault();
        this.value = first.dataset.value;
        list.innerHTML = '';
        list.style.display = 'none';
        updateSplitValidation();
      } else {
        const currentValue = (this.value || '').trim();
        if (currentValue) {
          const resolved = _resolveAutocompleteCategory(currentValue, _splitRowHeldCategories(this.closest('.split-row')));
          if (!resolved.error) {
            e.preventDefault();
            const memoInput = this.closest('.split-row')?.querySelector('.split-memo-input');
            if (memoInput) memoInput.focus();
          }
          // if invalid, allow default Tab behavior (move focus)
        }
        // if empty, allow default Tab behavior
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const active = Array.from(items).find(item => item.classList.contains('active'));
      const first = active || items[0];
      if (first) {
        this.value = first.dataset.value;
        list.innerHTML = '';
        list.style.display = 'none';
        updateSplitValidation();
      }
    } else if (e.key === 'Escape') {
      list.innerHTML = '';
      list.style.display = 'none';
    }
  });
  
  // Blur event - hide list
  input.addEventListener('blur', function() {
    const list = document.querySelector(`.split-category-ac-list[data-split-row-id="${rowIndex}"]`);
    setTimeout(() => {
      list.innerHTML = '';
      list.style.display = 'none';
    }, 200);
  });
}

// Show autocomplete suggestions for split category
function showSplitCategoryAutocomplete(input, rowIndex) {
  const list = document.querySelector(`.split-category-ac-list[data-split-row-id="${rowIndex}"]`);
  const query = (input.value || '').toLowerCase().trim();
  
  if (!query) {
    list.innerHTML = '';
    list.style.display = 'none';
    return;
  }
  
  // Smart filtering
  let matches;
  if (query.includes(':')) {
    const [qPrimary, qDetailed] = query.split(':').map(s => s.trim());
    matches = (availableCategories || []).filter(cat => {
      const lower = cat.toLowerCase();
      const parts = lower.split(':').map(s => s.trim());
      const primaryMatch = !qPrimary || (parts[0] || '').includes(qPrimary);
      const detailedMatch = !qDetailed || (parts[1] || '').includes(qDetailed);
      return primaryMatch && detailedMatch;
    });
  } else {
    matches = (availableCategories || []).filter(cat =>
      cat.toLowerCase().includes(query)
    );
  }
  
  const maxShow = 10;
  const shown = matches.slice(0, maxShow);
  
  if (shown.length === 0) {
    list.innerHTML = '<div style="padding: 8px; color: #999; font-size: 13px;">No matching categories</div>';
    list.style.display = 'block';
    return;
  }
  
  // Build list HTML
  const html = shown.map((cat, i) => {
    const highlighted = highlightCategoryMatch(cat, query);
    return `<div class="split-category-ac-item${i === 0 ? ' active' : ''}" data-value="${escapeHtml(cat)}">${highlighted}</div>`;
  }).join('');
  
  const extra = matches.length > maxShow
    ? `<div style="padding: 8px; color: #999; font-size: 12px;">${matches.length - maxShow} more…</div>` : '';
  
  list.innerHTML = html + extra;
  list.style.display = 'block';
}

// Highlight matching portions
function highlightCategoryMatch(text, query) {
  if (!query) return escapeHtml(text);
  const escaped = escapeHtml(text);
  const regex = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
  return escaped.replace(regex, '<strong>$1</strong>');
}

// Remove a split row
function removeSplitRow(rowIndex) {
  const rowElement = document.getElementById(`split-row-${rowIndex}`);
  if (rowElement) {
    rowElement.remove();
    splitRows = splitRows.filter(r => r.rowIndex !== rowIndex);
    updateSplitValidation();
  }
}

// Update split validation display
function updateSplitValidation() {
  if (!currentSplitTransaction) return;
  
  const enteredParentAmount = _splitEnteredParentAmount();
  const parentAmountValid = Number.isFinite(enteredParentAmount);
  const originalAmount = parentAmountValid ? enteredParentAmount : currentSplitTransaction.amount;
  let splitSum = 0;
  let validCount = 0;
  let hiddenNotice = '';
  // The piece whose amount is being typed: Remaining leaves it out, so it
  // reads as what that piece needs and holds still while it is typed.
  let typedPieceAmount = 0;
  let isTypingPiece = false;
  
  // Get all split rows with values
  const rowElements = document.querySelectorAll('.split-row');
  rowElements.forEach(row => {
    const amountInput = row.querySelector('.split-amount-input');
    const categoryInput = row.querySelector('.split-category-autocomplete');
    const isTypedPiece = Boolean(amountInput) && amountInput === document.activeElement;
    if (isTypedPiece) isTypingPiece = true;

    if (categoryInput && !hiddenNotice) {
      hiddenNotice = hiddenCategoryEntry(
        categoryInput.value, hiddenCategories, _splitRowHeldCategories(row)
      ).notice;
    }
    
    if (amountInput && amountInput.value && categoryInput && categoryInput.value) {
      const amount = _parseSplitAmount(amountInput.value, originalAmount);
      if (!isNaN(amount)) {
        splitSum += amount;
        validCount++;
        if (isTypedPiece) typedPieceAmount = amount;
      }
    }
  });
  
  const currencyCode = currentSplitTransaction.iso_currency_code || 'USD';
  const currencyFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: currencyCode });

  // Update sum display
  const sumFormatted = currencyFormatter.format(splitSum);
  const remaining = originalAmount - splitSum;
  const remainingFormatted = currencyFormatter.format(remaining);
  const shownRemaining = remaining + typedPieceAmount;
  
  // Update the sign-convention hint so users know what bare numbers mean
  const hintElement = document.getElementById('split-sign-hint');
  if (hintElement) {
    const direction = originalAmount < 0 ? 'debit (−)' : 'credit (+)';
    hintElement.textContent = `Amounts without a sign are treated as ${direction}. Use + or − to override.`;
  }
  
  document.getElementById('split-sum').textContent = sumFormatted;
  const remainingElement = document.getElementById('split-remaining');
  remainingElement.textContent = currencyFormatter.format(shownRemaining);
  remainingElement.title = isTypingPiece
    ? 'What this piece needs for the split to balance'
    : '';
  // The color follows the whole split, typed piece included, so it turns
  // green the moment the typed amount balances it.
  const isBalanced = Math.abs(remaining) < 0.01;
  remainingElement.classList.toggle('balanced', isBalanced);
  remainingElement.classList.toggle('unbalanced', !isBalanced);
  
  // Update validation error
  const errorDiv = document.getElementById('split-validation-error');
  let errorMsg = '';
  
  if (hiddenNotice) {
    errorMsg = hiddenNotice;
  } else if (!parentAmountValid) {
    errorMsg = 'Enter the transaction amount.';
  } else if (validCount < 2) {
    errorMsg = 'Need at least 2 splits with both amount and category.';
  } else if (!isBalanced) {
    errorMsg = `Split amounts don't balance. Difference: ${remainingFormatted}`;
  }
  
  if (errorMsg) {
    errorDiv.textContent = errorMsg;
    errorDiv.classList.remove('hidden');
  } else {
    errorDiv.classList.add('hidden');
  }
  
  // Update submit button state
  const submitBtn = document.getElementById('split-submit-btn');
  submitBtn.disabled = Boolean(hiddenNotice) || !parentAmountValid || validCount < 2 || !isBalanced;

  // The summary box is amber until the split can be saved, then soft green.
  const summaryBox = document.querySelector('.split-rows-validation');
  if (summaryBox) summaryBox.classList.toggle('ready', !submitBtn.disabled);
}

// Close split modal
function closeSplitModal() {
  document.getElementById('split-modal').classList.add('hidden');
  currentSplitTransaction = null;
  splitRows = [];
  isEditingSplit = false;
}

/**
 * Apply a saved split's response: the listed rows, the accounts it rebuilt
 * and the balance column, the way the other amount edits do.
 * @param {Object|null} data Parsed success response.
 * @param {string|null} accountId The parent's account.
 */
async function _applySplitSaveResponse(data, accountId) {
  await applyRowChangesFromResponse(data, accountId ? [accountId] : null, { siteSettlesLedger: true });
  if (selectedAccountMode === 'single' && selectedAccountId && selectedAccountId === accountId) {
    if (data && data.affected_balance_history) {
      _patchBalanceHistoryCache(accountId, data.affected_balance_history);
    } else {
      await fetchBalanceHistory(accountId);
    }
  }
}

// Handle split creation/modification submission
async function handleSplitSubmit() {
  if (!currentSplitTransaction) return;
  
  const wasEditing = isEditingSplit;
  try {
    const parentAmount = _splitEnteredParentAmount();
    if (!Number.isFinite(parentAmount)) {
      showStatus('Enter the transaction amount', 'error');
      return;
    }

    // Gather split data
    const splits = [];
    document.querySelectorAll('.split-row').forEach(row => {
      const amountInput = row.querySelector('.split-amount-input');
      const descriptionInput = row.querySelector('.split-description-input');
      const categoryInput = row.querySelector('.split-category-autocomplete');
      const memoInput = row.querySelector('.split-memo-input');
      
      if (amountInput && amountInput.value && categoryInput && categoryInput.value) {
        const split = {
          amount: _parseSplitAmount(amountInput.value, parentAmount),
          category: categoryInput.value,
        };
        const description = descriptionInput ? descriptionInput.value.trim() : '';
        const memo = memoInput ? memoInput.value : '';
        if (wasEditing && row.dataset.pieceId) {
          // The update keeps any stored value whose key is left out, so a
          // stored piece sends both, blank included, or clearing one is lost.
          split.transaction_id = row.dataset.pieceId;
          split.description = description;
          split.user_memo = memo;
        } else {
          if (description) split.description = description;
          if (memo) split.user_memo = memo;
        }
        splits.push(split);
      }
    });
    
    if (splits.length < 2) {
      showStatus('Please add at least 2 splits', 'error');
      return;
    }
    
    const submitBtn = document.getElementById('split-submit-btn');
    submitBtn.disabled = true;
    submitBtn.textContent = wasEditing ? 'Updating...' : 'Creating...';
    
    // Read now: closing the modal below forgets which row was being split.
    const splitAccountId = currentSplitTransaction.account_id;

    const request = buildSplitSaveRequest(
      wasEditing, currentSplitTransaction.transaction_id, parentAmount, splits
    );
    const response = await authenticatedFetch(
      `${BACKEND_URL}${request.path}`,
      {
        method: request.method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request.body)
      }
    );
    
    if (!response.ok) {
      const errorBody = await response.json().catch(() => null);
      throw new Error(splitSaveErrorMessage(errorBody, wasEditing ? 'Failed to update split' : 'Failed to create split'));
    }
    
    const saveData = await response.json().catch(() => null);
    closeSplitModal();
    showStatus(wasEditing ? 'Split updated successfully' : 'Split created successfully', 'success');

    await _applySplitSaveResponse(saveData, splitAccountId);
    renderTransactionTable();
    
  } catch (error) {
    // The modal stays open with the entries as typed; only the button resets.
    showStatus(`Error: ${error.message}`, 'error');
    const submitBtn = document.getElementById('split-submit-btn');
    submitBtn.textContent = wasEditing ? 'Update' : 'Create';
    updateSplitValidation();
    // The page's status toast sits behind the modal overlay, so the refusal
    // is shown on the modal's own error line until the next edit re-validates.
    const errorDiv = document.getElementById('split-validation-error');
    if (errorDiv) {
      errorDiv.textContent = error.message;
      errorDiv.classList.remove('hidden');
    }
  }
}

// Helper function to delete splits
async function deleteSplitHelper(splitTransactionId) {
  const response = await authenticatedFetch(
    `${BACKEND_URL}/api/transactions/split/${splitTransactionId}`,
    { method: 'DELETE' }
  );
  
  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.error || 'Failed to delete split');
  }
  return response.json().catch(() => null);
}

/**
 * The question asked before a split is cleared. The button sits beside the
 * edit button, so one stray click must not be enough to lose the pieces.
 *
 * @param {Object|undefined} splitTxn - The split's parent row as the page holds it.
 * @returns {string} The confirmation sentence.
 */
function _clearSplitsConfirmText(splitTxn) {
  const pieceCount = splitTxn && Array.isArray(splitTxn.splits) ? splitTxn.splits.length : 0;
  const shownName = splitTxn ? (splitTxn.description || splitTxn.name || '') : '';
  const pieces = pieceCount > 0 ? `the ${pieceCount} splits` : 'the splits';
  const onRow = shownName ? ` on "${shownName}"` : '';
  return `Clear ${pieces}${onRow}? It goes back to one transaction, and the pieces' categories and memos are removed.`;
}

// Clear a split after the user confirms: the pieces go and the row shows as one transaction again.
async function handleDeleteSplit(splitTransactionId) {
  var splitTxn = transactions.find(function(findTxn) { return findTxn.transaction_id === splitTransactionId; });
  if (!confirm(_clearSplitsConfirmText(splitTxn))) return;
  try {
    var splitAccountId = splitTxn ? splitTxn.account_id : null;
    const deleteData = await deleteSplitHelper(splitTransactionId);
    showStatus('Splits cleared', 'success');
    await applyRowChangesFromResponse(deleteData, splitAccountId ? [splitAccountId] : null);
    renderTransactionTable();
  } catch (error) {
    showStatus(`Error: ${error.message}`, 'error');
  }
}
