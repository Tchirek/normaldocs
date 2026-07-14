import { Hono } from 'hono';
import { nanoid } from 'nanoid';
import type { Env, Variables } from '../types';
import {
  looksLikeSessionToken,
  resolveCentralAuth,
  type CentralAuth,
  type CentralUser
} from '../lib/auth-central';
import { enforceRateLimit } from '../lib/rate-limit';
import { commentLikeViewerKey, viewerIdFromHeader } from '../lib/security';
import { osFromUserAgent } from '../lib/ua';
import { booleanField, optionalStringField, readJsonRecord, stringField } from '../lib/validation';
import { requireDeleteToken } from './auth';

const BADGE_KINDS = ['none', 'cockade', 'seal'] as const;

interface CommentRow {
  id: string;
  document_id: string;
  root_id: string;
  parent_id: string | null;
  nickname: string;
  content: string;
  html: string;
  user_id: string | null;
  author_display: string | null;
  author_badge: string | null;
  author_avatar: string | null;
  edit_count?: number;
  os_label?: string | null;
  created_at: number;
  like_count: number;
}

function serializeComment(row: CommentRow, likedByMe: boolean, sessionUserId: string | null) {
  const verified = Boolean(row.user_id);
  return {
    id: row.id,
    imageId: row.document_id,
    documentId: row.document_id,
    rootId: row.root_id,
    parentId: row.parent_id,
    nickname: verified && row.author_display ? row.author_display : row.nickname,
    content: row.content,
    html: row.html,
    createdAt: row.created_at,
    likeCount: Number(row.like_count || 0),
    likedByMe,
    verified,
    authorId: verified ? row.user_id : null,
    osLabel: row.os_label || null,
    authorBadge: verified && BADGE_KINDS.includes(row.author_badge as (typeof BADGE_KINDS)[number])
      ? row.author_badge
      : null,
    authorAvatar: verified && row.author_avatar ? row.author_avatar : null,
    ownedByMe: Boolean(row.user_id && sessionUserId && row.user_id === sessionUserId),
    editable: Boolean(
      row.user_id && sessionUserId && row.user_id === sessionUserId && Number(row.edit_count || 0) < 1
    )
  };
}

export const commentsRoute = new Hono<{ Bindings: Env; Variables: Variables }>();

function contextIdFromUrl(url: URL): string {
  return url.searchParams.get('documentId') || url.searchParams.get('imageId') || '';
}

function safeHtml(markdown: string): string {
  const escaped = markdown
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
  return escaped.split(/\n{2,}/).map((block) => `<p>${block.replace(/\n/g, '<br>')}</p>`).join('');
}

function authFailure(auth: CentralAuth): Response | null {
  if (auth.state === 'invalid') return Response.json({ error: 'account_session_invalid' }, { status: 401 });
  if (auth.state === 'unavailable') return Response.json({ error: 'account_service_unavailable' }, { status: 503 });
  return null;
}

function authenticatedUser(auth: CentralAuth): CentralUser | null {
  return auth.state === 'authenticated' ? auth.user : null;
}

async function refreshCount(env: Env, documentId: string): Promise<number> {
  await env.DB.prepare(
    `UPDATE documents
     SET comment_count = (
       SELECT COUNT(*) FROM document_comments
       WHERE document_id = ? AND status = 'visible'
     ) WHERE id = ?`
  ).bind(documentId, documentId).run();
  const row = await env.DB.prepare('SELECT comment_count FROM documents WHERE id = ?')
    .bind(documentId).first<{ comment_count: number }>();
  return Number(row?.comment_count || 0);
}

commentsRoute.get('/', async (c) => {
  const documentId = contextIdFromUrl(new URL(c.req.url));
  if (!documentId) return c.json({ error: 'documentId_required' }, 400);
  const auth = await resolveCentralAuth(c.req.raw, c.env.AUTH_CENTRAL_ORIGIN);
  const failure = authFailure(auth);
  if (failure) return failure;
  const account = authenticatedUser(auth);
  const viewerId = viewerIdFromHeader(c.req.raw);
  const rows = await c.env.DB.prepare(
    `SELECT c.*, COUNT(l.viewer_key) AS like_count
     FROM document_comments c
     LEFT JOIN document_comment_likes l ON l.comment_id = c.id
     WHERE c.document_id = ? AND c.status = 'visible'
     GROUP BY c.id
     ORDER BY like_count DESC, c.created_at DESC`
  ).bind(documentId).all<CommentRow>();
  const comments = rows.results || [];
  const liked = new Set<string>();
  if (viewerId && comments.length > 0) {
    const keys = await Promise.all(comments.map((row) => commentLikeViewerKey(c.env.JWT_SECRET, row.id, viewerId)));
    const placeholders = keys.map(() => '?').join(',');
    const likedRows = await c.env.DB.prepare(
      `SELECT comment_id FROM document_comment_likes WHERE viewer_key IN (${placeholders})`
    ).bind(...keys).all<{ comment_id: string }>();
    for (const row of likedRows.results || []) liked.add(row.comment_id);
  }
  return c.json({
    items: comments.map((row) => serializeComment(row, liked.has(row.id), account?.id || null)),
    commentedByMe: Boolean(account && comments.some((row) => row.user_id === account.id))
  });
});

commentsRoute.post('/', async (c) => {
  const limited = await enforceRateLimit(c.env, c.req.raw, 'comment-create', 20, 10 * 60);
  if (limited) return limited;
  const auth = await resolveCentralAuth(c.req.raw, c.env.AUTH_CENTRAL_ORIGIN);
  const failure = authFailure(auth);
  if (failure) return failure;
  const account = authenticatedUser(auth);
  const body = await readJsonRecord(c.req.raw);
  const documentId = optionalStringField(body, 'documentId', 80) || optionalStringField(body, 'imageId', 80);
  if (!documentId) return c.json({ error: 'documentId_required' }, 400);
  const content = stringField(body, 'content', 1, 2000);
  const nickname = account
    ? account.displayName
    : (optionalStringField(body, 'nickname', 32) || 'Anonymous').replace(/\s+/g, ' ').trim() || 'Anonymous';
  const parentId = optionalStringField(body, 'parentId', 80);
  const documentRow = await c.env.DB.prepare('SELECT id FROM documents WHERE id = ?')
    .bind(documentId).first<{ id: string }>();
  if (!documentRow) return c.json({ error: 'document_not_found' }, 404);

  let rootId = '';
  if (parentId) {
    const parent = await c.env.DB.prepare(
      `SELECT id, root_id FROM document_comments
       WHERE id = ? AND document_id = ? AND status = 'visible'`
    ).bind(parentId, documentId).first<{ id: string; root_id: string }>();
    if (!parent) return c.json({ error: 'invalid_parent' }, 400);
    rootId = parent.root_id || parent.id;
  }

  const id = nanoid(18);
  rootId ||= id;
  const osLabel = body.discloseOs === true ? osFromUserAgent(c.req.header('User-Agent') || '') : null;
  await c.env.DB.prepare(
    `INSERT INTO document_comments(
       id, document_id, root_id, parent_id, nickname, content, html,
       user_id, author_display, author_badge, author_avatar, os_label, created_at, status
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'visible')`
  ).bind(
    id,
    documentId,
    rootId,
    parentId,
    nickname,
    content,
    safeHtml(content),
    account?.id || null,
    account?.displayName || null,
    account?.badge || null,
    account?.avatar || null,
    osLabel,
    Date.now()
  ).run();
  return c.json({ ok: true, id, commentCount: await refreshCount(c.env, documentId) });
});

commentsRoute.put('/:id/content', async (c) => {
  const limited = await enforceRateLimit(c.env, c.req.raw, 'comment-edit', 30, 10 * 60);
  if (limited) return limited;
  const auth = await resolveCentralAuth(c.req.raw, c.env.AUTH_CENTRAL_ORIGIN);
  const failure = authFailure(auth);
  if (failure) return failure;
  const account = authenticatedUser(auth);
  if (!account) return c.json({ error: 'unauthorized' }, 401);
  const id = c.req.param('id');
  const body = await readJsonRecord(c.req.raw);
  const content = stringField(body, 'content', 1, 2000);
  const result = await c.env.DB.prepare(
    `UPDATE document_comments
     SET content = ?, html = ?, edit_count = edit_count + 1,
         author_display = ?, author_badge = ?, author_avatar = ?
     WHERE id = ? AND user_id = ? AND status = 'visible' AND edit_count < 1`
  ).bind(
    content,
    safeHtml(content),
    account.displayName,
    account.badge,
    account.avatar,
    id,
    account.id
  ).run();
  if (Number(result.meta.changes || 0) === 0) {
    const row = await c.env.DB.prepare(
      'SELECT user_id, edit_count FROM document_comments WHERE id = ? AND status = ?'
    ).bind(id, 'visible').first<{ user_id: string | null; edit_count: number }>();
    if (!row) return c.json({ error: 'comment_not_found' }, 404);
    if (row.user_id !== account.id) return c.json({ error: 'forbidden' }, 403);
    return c.json({ error: 'edit_limit' }, 409);
  }

  const updated = await c.env.DB.prepare(
    `SELECT c.*, COUNT(l.viewer_key) AS like_count
     FROM document_comments c
     LEFT JOIN document_comment_likes l ON l.comment_id = c.id
     WHERE c.id = ? GROUP BY c.id`
  ).bind(id).first<CommentRow>();
  if (!updated) return c.json({ error: 'comment_changed_concurrently' }, 409);
  return c.json(serializeComment(updated, false, account.id));
});

commentsRoute.put('/:id', async (c) => {
  const limited = await enforceRateLimit(c.env, c.req.raw, 'comment-like', 120, 60);
  if (limited) return limited;
  const viewerId = viewerIdFromHeader(c.req.raw);
  if (!viewerId) return c.json({ error: 'viewer_required' }, 401);
  const id = c.req.param('id');
  const body = await readJsonRecord(c.req.raw);
  const liked = booleanField(body, 'liked');
  const row = await c.env.DB.prepare(
    'SELECT id FROM document_comments WHERE id = ? AND status = ?'
  ).bind(id, 'visible').first<{ id: string }>();
  if (!row) return c.json({ error: 'comment_not_found' }, 404);
  const viewerKey = await commentLikeViewerKey(c.env.JWT_SECRET, id, viewerId);
  if (liked) {
    await c.env.DB.prepare(
      'INSERT OR IGNORE INTO document_comment_likes(comment_id, viewer_key, created_at) VALUES (?, ?, ?)'
    ).bind(id, viewerKey, Date.now()).run();
  } else {
    await c.env.DB.prepare(
      'DELETE FROM document_comment_likes WHERE comment_id = ? AND viewer_key = ?'
    ).bind(id, viewerKey).run();
  }
  const count = await c.env.DB.prepare(
    'SELECT COUNT(*) AS count FROM document_comment_likes WHERE comment_id = ?'
  ).bind(id).first<{ count: number }>();
  return c.json({ ok: true, likedByMe: liked, likeCount: Number(count?.count || 0) });
});

commentsRoute.delete('/:id', async (c) => {
  const limited = await enforceRateLimit(c.env, c.req.raw, 'comment-delete', 30, 10 * 60);
  if (limited) return limited;
  const id = c.req.param('id');
  const row = await c.env.DB.prepare(
    'SELECT document_id, user_id FROM document_comments WHERE id = ? AND status = ?'
  ).bind(id, 'visible').first<{ document_id: string; user_id: string | null }>();
  if (!row) return c.json({ error: 'comment_not_found' }, 404);

  const bearer = c.req.header('authorization')?.replace(/^Bearer\s+/i, '').trim() || '';
  let isOwner = false;
  if (looksLikeSessionToken(bearer)) {
    const auth = await resolveCentralAuth(c.req.raw, c.env.AUTH_CENTRAL_ORIGIN);
    const failure = authFailure(auth);
    if (failure) return failure;
    const account = authenticatedUser(auth);
    isOwner = Boolean(account && row.user_id === account.id);
    if (!isOwner) return c.json({ error: 'forbidden' }, 403);
  } else {
    const authError = await requireDeleteToken(c.env, c.req.raw);
    if (authError) return authError;
  }

  await c.env.DB.prepare(
    `UPDATE document_comments SET status = 'deleted'
     WHERE document_id = ? AND (id = ? OR root_id = ?)`
  ).bind(row.document_id, id, id).run();
  await c.env.DB.prepare(
    `DELETE FROM document_comment_likes
     WHERE comment_id IN (
       SELECT id FROM document_comments
       WHERE document_id = ? AND status = 'deleted' AND (id = ? OR root_id = ?)
     )`
  ).bind(row.document_id, id, id).run();
  return c.json({ ok: true, commentCount: await refreshCount(c.env, row.document_id) });
});
