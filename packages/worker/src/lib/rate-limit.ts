import type { Env } from '../types';
import { hmacHex, viewerIdFromHeader } from './security';

function retryAfterSeconds(expiresAt: number): number {
  return Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
}

export async function enforceRateLimit(
  env: Env,
  request: Request,
  scope: string,
  limit: number,
  windowSeconds: number
): Promise<Response | null> {
  const ip = request.headers.get('CF-Connecting-IP')?.trim();
  const viewer = viewerIdFromHeader(request);
  const userAgent = request.headers.get('User-Agent')?.slice(0, 120) || 'unknown';
  const subject = ip ? `ip:${ip}` : viewer ? `viewer:${viewer}` : `local:${userAgent}`;
  const key = `${scope}:${await hmacHex(env.JWT_SECRET, subject)}`;
  const now = Date.now();
  const expiresAt = now + windowSeconds * 1000;

  await env.DB.prepare(
    `INSERT INTO rate_limits(key, count, expires_at) VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN expires_at <= ? THEN 1 ELSE count + 1 END,
       expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END`
  ).bind(key, expiresAt, now, now).run();
  const row = await env.DB.prepare(
    'SELECT count, expires_at FROM rate_limits WHERE key = ?'
  ).bind(key).first<{ count: number; expires_at: number }>();

  if (!row || row.count <= limit) return null;
  const retryAfter = retryAfterSeconds(row.expires_at);
  return Response.json(
    { error: 'rate_limited', retryAfter },
    { status: 429, headers: { 'Retry-After': String(retryAfter) } }
  );
}
