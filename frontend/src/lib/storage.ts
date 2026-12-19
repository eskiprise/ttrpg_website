/**
 * localStorage that never throws.
 *
 * A browser can refuse a page its storage altogether — "block all cookies" in Chrome or
 * Safari, Lockdown Mode, some in-app browsers — and then even *looking at*
 * `window.localStorage` raises a SecurityError; a full storage makes `setItem` throw too.
 * The app only keeps conveniences here (the theme, the login session, the treasurer's fee),
 * so none of it is worth a crash: a read comes back empty and a write is simply not kept,
 * and the page carries on with what it has in memory.
 */

export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // not remembered — still works
  }
}

export function removeStored(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // nothing to forget
  }
}
