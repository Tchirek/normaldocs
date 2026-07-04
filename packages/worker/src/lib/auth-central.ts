/**
 * Central account service (the NormalPics worker at api.pics.tchirek.top).
 * normaldocs has no account system of its own: comment-ui signs users in
 * against the central service and sends its session token as a Bearer; we
 * verify it server-side by introspecting `/api/auth/me` and store an identity
 * snapshot on the comment (the users table lives in the central D1).
 */

export const AUTH_CENTRAL_ORIGIN = 'https://api.pics.tchirek.top';

const BADGES = new Set(['none', 'cockade', 'seal']);

export interface CentralUser {
  id: string;
  displayName: string;
  badge: 'none' | 'cockade' | 'seal';
  /** Central-relative avatar path (`/api/auth/avatar/<uid>?v=<n>`) or null. */
  avatar: string | null;
}

/** Session tokens look like `userId:random` — never a JWT / raw admin secret. */
export function looksLikeSessionToken(token: string): boolean {
  return token.split('.').length !== 3 && /^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/.test(token);
}

function bearer(request: Request): string | null {
  const match = (request.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

/**
 * Resolve the signed-in central account, or null (anonymous, invalid token, or
 * central service unreachable — callers fall back to the anonymous path).
 */
export async function centralUser(request: Request): Promise<CentralUser | null> {
  const token = bearer(request);
  if (!token || !looksLikeSessionToken(token)) return null;
  try {
    const res = await fetch(`${AUTH_CENTRAL_ORIGIN}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      user?: { id?: string; displayName?: string; badge?: string; avatar?: string | null };
    };
    const user = body.user;
    if (!user?.id || typeof user.id !== 'string') return null;
    return {
      id: user.id,
      displayName: (user.displayName || '').replace(/\s+/g, ' ').trim().slice(0, 64) || 'User',
      badge: BADGES.has(user.badge ?? '') ? (user.badge as CentralUser['badge']) : 'none',
      avatar: typeof user.avatar === 'string' && user.avatar.startsWith('/') ? user.avatar : null
    };
  } catch {
    return null;
  }
}
