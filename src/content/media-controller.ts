/**
 * Lightweight content-side helper for Data Saver visibility.
 * Actual network-level blocking is performed by declarativeNetRequest in the background worker.
 */
const DATA_SAVER_ATTR = 'data-agr-data-saver';

export function setContentDataSaverIndicator(enabled: boolean): void {
  if (!document.documentElement) return;
  if (enabled) {
    document.documentElement.setAttribute(DATA_SAVER_ATTR, '1');
  } else {
    document.documentElement.removeAttribute(DATA_SAVER_ATTR);
  }
}
