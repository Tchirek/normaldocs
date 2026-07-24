import { Hono } from 'hono';
import type { DocumentRow, Env, Variables } from '../types';
import {
  documentViewInfo,
  getDocument,
  serializeDocument,
  serializeDocumentRows
} from '../lib/documents';
import { purgeDeletionJob } from '../lib/maintenance';
import { enforceRateLimit } from '../lib/rate-limit';
import { searchDocuments } from '../lib/search';
import { documentViewViewerKey, viewerIdFromHeader } from '../lib/security';
import { requireDeleteToken } from './auth';

export const documentsRoute = new Hono<{ Bindings: Env; Variables: Variables }>();

function clampLimit(value: string | null): number {
  const parsed = value ? Number.parseInt(value, 10) : 36;
  if (!Number.isFinite(parsed)) return 36;
  return Math.max(1, Math.min(parsed, 72));
}

function knownR2Keys(row: DocumentRow): string[] {
  return Array.from(new Set([
    row.r2_key_original,
    row.r2_key_thumb,
    row.r2_key_pdf,
    row.preview_manifest_key,
    row.preview_kind === 'docx-html' ? `preview/${row.id}/doc.html` : null
  ].filter((key): key is string => Boolean(key))));
}

documentsRoute.get('/', async (c) => {
  const url = new URL(c.req.url);
  const limit = clampLimit(url.searchParams.get('limit'));
  const cursor = Number.parseInt(url.searchParams.get('cursor') || '0', 10);
  const offset = Number.isFinite(cursor) && cursor > 0 ? cursor : 0;
  const query = (url.searchParams.get('q') || '').trim();
  const viewerId = viewerIdFromHeader(c.req.raw);

  let rows: DocumentRow[];
  let total: number;
  if (query) {
    ({ rows, total } = await searchDocuments(c.env, query, limit, offset));
  } else {
    const [result, count] = await Promise.all([
      c.env.DB.prepare(
        `SELECT * FROM documents ORDER BY uploaded_at DESC, id DESC LIMIT ? OFFSET ?`
      ).bind(limit, offset).all<DocumentRow>(),
      c.env.DB.prepare('SELECT COUNT(*) AS total FROM documents').first<{ total: number }>()
    ]);
    rows = result.results || [];
    total = Number(count?.total || 0);
  }

  return c.json({
    items: await serializeDocumentRows(c.env, rows, viewerId),
    nextCursor: offset + rows.length < total ? offset + rows.length : null,
    total
  });
});

documentsRoute.post('/:id/view', async (c) => {
  const limited = await enforceRateLimit(c.env, c.req.raw, 'document-view', 240, 60);
  if (limited) return limited;
  const documentId = c.req.param('id');
  const viewerId = viewerIdFromHeader(c.req.raw);
  if (!viewerId) return c.json({ error: 'viewer_required' }, 401);
  const row = await getDocument(c.env, documentId);
  if (!row) return c.json({ error: 'document_not_found' }, 404);
  if (row.status !== 'ready') {
    const current = await documentViewInfo(c.env, [documentId]);
    return c.json({ ok: true, counted: false, viewCount: current.get(documentId) || 0 });
  }

  const viewerKey = await documentViewViewerKey(c.env.JWT_SECRET, documentId, viewerId);
  const insert = await c.env.DB.prepare(
    'INSERT OR IGNORE INTO document_views(document_id, viewer_key, created_at) VALUES (?, ?, ?)'
  ).bind(documentId, viewerKey, Date.now()).run();
  const count = await c.env.DB.prepare(
    'SELECT COUNT(*) AS count FROM document_views WHERE document_id = ?'
  ).bind(documentId).first<{ count: number }>();
  return c.json({
    ok: true,
    counted: Number(insert.meta.changes || 0) > 0,
    viewCount: Number(count?.count || 0)
  });
});

documentsRoute.get('/:id', async (c) => {
  const viewerId = viewerIdFromHeader(c.req.raw);
  const row = await getDocument(c.env, c.req.param('id'));
  if (!row) return c.json({ error: 'document_not_found' }, 404);
  const recs = await c.env.DB.prepare(
    `SELECT * FROM documents
     WHERE id <> ? AND status = 'ready'
     ORDER BY CASE WHEN folder_id IS NOT NULL AND folder_id = ? THEN 0 ELSE 1 END,
              ABS(uploaded_at - ?)
     LIMIT 8`
  ).bind(row.id, row.folder_id, row.uploaded_at).all<DocumentRow>();
  return c.json({
    item: await serializeDocument(c.env, row, viewerId),
    recommendations: await serializeDocumentRows(c.env, recs.results || [], viewerId)
  });
});

documentsRoute.post('/:id/retry', async (c) => {
  const limited = await enforceRateLimit(c.env, c.req.raw, 'document-retry', 10, 60 * 60);
  if (limited) return limited;
  const result = await c.env.DB.prepare(
    `UPDATE documents
     SET status = 'pending', error_message = NULL,
         claim_device_id = NULL, claim_token = NULL, claim_expires_at = NULL
     WHERE id = ? AND status = 'failed'`
  ).bind(c.req.param('id')).run();
  if (Number(result.meta.changes || 0) === 0) return c.json({ error: 'not_retryable' }, 409);
  return c.json({ ok: true });
});

documentsRoute.delete('/:id', async (c) => {
  const authError = await requireDeleteToken(c.env, c.req.raw);
  if (authError) return authError;

  const documentId = c.req.param('id');
  const row = await getDocument(c.env, documentId);
  if (!row) return c.json({ error: 'document_not_found' }, 404);
  const job = {
    document_id: documentId,
    keys_json: JSON.stringify(knownR2Keys(row))
  };
  const now = Date.now();

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO document_deletion_jobs(document_id, keys_json, created_at)
       VALUES (?, ?, ?)
       ON CONFLICT(document_id) DO UPDATE SET keys_json = excluded.keys_json`
    ).bind(documentId, job.keys_json, now),
    c.env.DB.prepare(
      'DELETE FROM document_comment_likes WHERE comment_id IN (SELECT id FROM document_comments WHERE document_id = ?)'
    ).bind(documentId),
    c.env.DB.prepare('DELETE FROM document_comments WHERE document_id = ?').bind(documentId),
    c.env.DB.prepare('DELETE FROM document_likes WHERE document_id = ?').bind(documentId),
    c.env.DB.prepare('DELETE FROM document_like_counts WHERE document_id = ?').bind(documentId),
    c.env.DB.prepare('DELETE FROM document_views WHERE document_id = ?').bind(documentId),
    c.env.DB.prepare('DELETE FROM document_view_counts WHERE document_id = ?').bind(documentId),
    c.env.DB.prepare('DELETE FROM document_fts WHERE document_id = ?').bind(documentId),
    c.env.DB.prepare('DELETE FROM print_handoffs WHERE document_id = ?').bind(documentId),
    c.env.DB.prepare('DELETE FROM documents WHERE id = ?').bind(documentId)
  ]);

  c.executionCtx.waitUntil(purgeDeletionJob(c.env, job).catch(() => undefined));
  return c.json({ ok: true, id: documentId });
});
