export const DEFAULT_AUTH_CENTRAL_ORIGIN = 'https://api.pics.example.com';

const BADGES = new Set(['none', 'cockade', 'seal']);

export interface CentralUser {
  id: string;
  displayName: string;
  badge: 'none' | 'cockade' | 'seal';
  avatar: string | null;
}

export type CentralAuth =
  | { state: 'anonymous' }
  | { state: 'authenticated'; user: CentralUser }
  | { state: 'invalid' }
  | { state: 'unavailable' };

export function looksLikeSessionToken(token: string): boolean {
  return token.split('.').length !== 3 && /^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/.test(token);
}

function bearer(request: Request): string | null {
  const match = (request.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export async function resolveCentralAuth(
  request: Request,
  origin = DEFAULT_AUTH_CENTRAL_ORIGIN
): Promise<CentralAuth> {
  const token = bearer(request);
  if (!token) return { state: 'anonymous' };
  if (!looksLikeSessionToken(token)) return { state: 'invalid' };

  try {
    const response = await fetch(`${origin.replace(/\/+$/, '')}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5_000)
    });
    if (response.status === 401 || response.status === 403) return { state: 'invalid' };
    if (!response.ok) return { state: 'unavailable' };
    const body = (await response.json()) as {
      user?: { id?: string; displayName?: string; badge?: string; avatar?: string | null };
    };
    const user = body.user;
    if (!user?.id || typeof user.id !== 'string') return { state: 'unavailable' };
    return {
      state: 'authenticated',
      user: {
        id: user.id,
        displayName: (user.displayName || '').replace(/\s+/g, ' ').trim().slice(0, 64) || 'User',
        badge: BADGES.has(user.badge ?? '') ? (user.badge as CentralUser['badge']) : 'none',
        avatar: typeof user.avatar === 'string' && user.avatar.startsWith('/') ? user.avatar : null
      }
    };
  } catch {
    return { state: 'unavailable' };
  }
}
