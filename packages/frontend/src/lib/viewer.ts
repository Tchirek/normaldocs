const KEY = 'normaldocs.viewerId.v1';
const VIEWER_ID_PATTERN = /^[A-Za-z0-9_-]{16,96}$/;
let memoryViewerId = '';

function clearLegacyViewerId(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Storage may be unavailable; session memory still works.
  }
}

export function peekSessionViewerId(): string {
  clearLegacyViewerId();
  try {
    const existing = sessionStorage.getItem(KEY) || '';
    if (VIEWER_ID_PATTERN.test(existing)) {
      memoryViewerId = existing;
      return existing;
    }
    if (existing) sessionStorage.removeItem(KEY);
  } catch {
    // Fall back to memory for this page session.
  }
  return VIEWER_ID_PATTERN.test(memoryViewerId) ? memoryViewerId : '';
}

export function requireSessionViewerId(): string {
  const existing = peekSessionViewerId();
  if (existing) return existing;
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const id = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  memoryViewerId = id;
  try {
    sessionStorage.setItem(KEY, id);
  } catch {
    // Memory keeps the identity for the current page when storage is blocked.
  }
  return id;
}
