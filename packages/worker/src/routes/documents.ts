import { Hono } from 'hono';
import type { DocumentRow, Env, Variables } from '../types';
import { documentLikeInfo, getDocument, parseTags, serializeDocument } from '../lib/documents';
import { emitRuntimeEvent } from '../lib/runtime';
import { viewerIdFromHeader } from '../lib/security';

export const documentsRoute = new Hono<{ Bindings: Env; Variables: Variables }>();

function clampLimit(value: string | null): number {
  const parsed = value ? Number.parseInt(value, 10) : 36;
  if (!Number.isFinite(parsed)) return 36;
  return Math.max(1, Math.min(parsed, 72));
}

async function serializeRows(env: Env, rows: DocumentRow[], viewerId: string | null) {
  const likeMap = await documentLikeInfo(env, rows.map((row) => row.id), viewerId);
  return rows.map((row) => {
    const like = likeMap.get(row.id) || { count: 0, likedByMe: false };
    return {
      id: row.id,
      filename: row.filename,
      mimeType: row.mime_type,
      sizeBytes: row.size_bytes,
      status: row.status,
      aspectRatio: row.aspect_ratio,
      pageCount: row.page_count,
      blurUpBase64: row.blur_up_base64,
      thumbUrl: row.r2_key_thumb ? `/api/preview/${row.id}/thumb` : null,
      webPages: row.r2_key_web_prefix && row.page_count
        ? Array.from({ length: row.page_count }, (_, index) => `/api/preview/${row.id}/page/${index + 1}`)
        : [],
      downloadUrl: `/api/download/${row.id}`,
      tags: parseTags(row.tags),
      folderId: row.folder_id,
      commentCount: row.comment_count || 0,
      likeCount: like.count,
      likedByMe: like.likedByMe,
      uploadedAt: row.uploaded_at,
      processedAt: row.processed_at,
      errorMessage: row.error_message
    };
  });
}

documentsRoute.get('/', async (c) => {
  const url = new URL(c.req.url);
  const limit = clampLimit(url.searchParams.get('limit'));
  const cursor = Number.parseInt(url.searchParams.get('cursor') || '0', 10);
  const offset = Number.isFinite(cursor) && cursor > 0 ? cursor : 0;
  const q = (url.searchParams.get('q') || '').trim();
  const viewerId = viewerIdFromHeader(c.req.raw);

  let rows: DocumentRow[] = [];
  if (q) {
    const parts = q.replace(/["*]/g, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 6);
    const ftsQuery = parts.map((part) => `${part}*`).join(' ') || q;
    const result = await c.env.DB.prepare(
      `SELECT d.* FROM document_fts f
       JOIN documents d ON d.id = f.document_id
       WHERE document_fts MATCH ?
       ORDER BY rank
       LIMIT ? OFFSET ?`
    ).bind(ftsQuery, limit, offset).all<DocumentRow>();
    rows = result.results || [];
  } else {
    const result = await c.env.DB.prepare(
      `SELECT * FROM documents
       ORDER BY uploaded_at DESC, id DESC
       LIMIT ? OFFSET ?`
    ).bind(limit, offset).all<DocumentRow>();
    rows = result.results || [];
  }

  return c.json({
    items: await serializeRows(c.env, rows, viewerId),
    nextCursor: rows.length === limit ? offset + rows.length : null
  });
});

documentsRoute.get('/:id', async (c) => {
  const viewerId = viewerIdFromHeader(c.req.raw);
  const row = await getDocument(c.env, c.req.param('id'));
  if (!row) return c.json({ error: 'document_not_found' }, 404);
  const recs = await c.env.DB.prepare(
    `SELECT * FROM documents
     WHERE id <> ? AND status = 'ready'
     ORDER BY
       CASE WHEN folder_id IS NOT NULL AND folder_id = ? THEN 0 ELSE 1 END,
       ABS(uploaded_at - ?)
     LIMIT 8`
  ).bind(row.id, row.folder_id, row.uploaded_at).all<DocumentRow>();
  return c.json({
    item: await serializeDocument(c.env, row, viewerId),
    recommendations: await serializeRows(c.env, recs.results || [], viewerId)
  });
});

documentsRoute.post('/:id/retry', async (c) => {
  const documentId = c.req.param('id');
  const result = await c.env.DB.prepare(
    `UPDATE documents
     SET status = 'pending',
         error_message = NULL,
         claim_device_id = NULL,
         claim_token = NULL,
         claim_expires_at = NULL
     WHERE id = ? AND status = 'failed'`
  ).bind(documentId).run();
  if ((result.meta.changes || 0) === 0) return c.json({ error: 'not_retryable' }, 409);
  await emitRuntimeEvent(c.env, 'document:pending', { documentId });
  return c.json({ ok: true });
});
