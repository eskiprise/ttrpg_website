import { vi } from "vitest";

/**
 * Makes the browser refuse the page its storage, the way "block all cookies" does: not a
 * failing `setItem`, but even touching `localStorage` raises a SecurityError. Returns the
 * function that lifts the block — call it before the test ends, since the shared test
 * cleanup clears the storage too.
 */
export function blockStorage(): () => void {
  const spy = vi.spyOn(globalThis, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  });
  return () => spy.mockRestore();
}
