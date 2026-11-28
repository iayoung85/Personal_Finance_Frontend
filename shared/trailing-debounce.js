// ============================================================
// trailing-debounce.js — Run an action once after a burst of calls
// ============================================================

/**
 * Wrap an action so a burst of calls makes one run, a set time after the
 * last call.
 *
 * @param {Function} action What to run once the burst is over.
 * @param {number} delayMs Quiet time to wait after the latest call.
 * @param {{setTimeout: Function, clearTimeout: Function}} [timers] Replaceable
 *   so a test can drive the clock; defaults to the page's own timers.
 * @returns {Function} Call it as often as needed.
 */
function createTrailingDebounce(action, delayMs, timers) {
  const clock = timers || { setTimeout: (...args) => setTimeout(...args), clearTimeout: (...args) => clearTimeout(...args) };
  let pendingTimer = null;
  return function debounced() {
    if (pendingTimer !== null) clock.clearTimeout(pendingTimer);
    pendingTimer = clock.setTimeout(function() {
      pendingTimer = null;
      action();
    }, delayMs);
  };
}
