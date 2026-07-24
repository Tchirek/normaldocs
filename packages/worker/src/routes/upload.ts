import { Hono } from 'hono';
import { nanoid } from 'nanoid';
import type { Env, Variables } from '../types';
import { ALLOWED_EXTS, extensionFromFilename, MAX_UPLOAD_BYTES, normalizeUploadMime, safeFilename } from '../lib/documents';
import { presignedPut } from '../lib/r2';
import { enforceRateLimit } from '../lib/rate-limit';
import { randomToken } from '../lib/security';
import { numberField, readJsonRecord, stringField } from '../lib/validation';

export const uploadRoute = new Hono<{ Bindings: Env; Variables: Variables }>();

async function markUploadReady(env: Env, documentId: string, uploadToken: string): Promise<void> {
  await env.DB.prepare(
    `UPDATE documents
     SET status = CASE WHEN status = 'uploading' THEN 'pending' ELSE status END,
         error_message = NULL,
         claim_device_id = NULL,
         claim_token = NULL,
         claim_expires_at = NULL
     WHERE id = ?`
  ).bind(documentId).run();
  await env.KV.delete(`upload-session:${documentId}:${uploadToken}`);
}

async function requireUploadSession(env: Env, request: Request, documentId: string): Promise<string | null> {
  const token = request.headers.get('X-Upload-Token')?.trim() || '';
  if (!token || !await env.KV.get(`upload-session:${documentId}:${token}`)) return null;
  return token;
}

uploadRoute.post('/sign', async (c) => {
  const limited = await enforceRateLimit(c.env, c.req.raw, 'upload-sign', 30, 60 * 60);
  if (limited) return limited;
  const body = await readJsonRecord(c.req.raw);
  const rawFilename = stringField(body, 'filename', 1, 220);
  const declaredMime = stringField(body, 'mimeType', 0, 160);
  const sizeBytes = numberField(body, 'sizeBytes', 1, MAX_UPLOAD_BYTES);
  const filename = safeFilename(rawFilename);
  const ext = extensionFromFilename(filename);

  if (!ALLOWED_EXTS.has(ext)) return c.json({ error: 'unsupported_extension' }, 400);
  const mimeType = normalizeUploadMime(ext, declaredMime);
  if (!mimeType) return c.json({ error: 'unsupported_mime' }, 400);

  const id = nanoid(18);
  const uploadedAt = Date.now();
  const r2Key = `orig/${id}/${filename}`;
  const uploadToken = randomToken(24);
  const uploadUrl = await presignedPut(c.env, r2Key, mimeType, 600);
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO documents(
        id, filename, ext, mime_type, size_bytes, status, r2_key_original, uploaded_at
      ) VALUES (?, ?, ?, ?, ?, 'uploading', ?, ?)`
    ).bind(id, filename, ext, mimeType, Math.trunc(sizeBytes), r2Key, uploadedAt),
    c.env.DB.prepare(
      'INSERT INTO document_fts(document_id, filename, text_summary, tags) VALUES (?, ?, ?, ?)'
    ).bind(id, filename, '', '')
  ]);
  await c.env.KV.put(`upload-session:${id}:${uploadToken}`, '1', { expirationTtl: 15 * 60 });

  return c.json({ documentId: id, uploadUrl, uploadToken, r2Key, mimeType, expiresIn: 600 });
});

uploadRoute.post('/notify', async (c) => {
  const body = await readJsonRecord(c.req.raw);
  const documentId = stringField(body, 'documentId', 6, 80);
  const uploadToken = await requireUploadSession(c.env, c.req.raw, documentId);
  if (!uploadToken) return c.json({ error: 'upload_session_unauthorized' }, 401);
  const row = await c.env.DB.prepare(
    `SELECT id, size_bytes, status, r2_key_original FROM documents WHERE id = ?`
  ).bind(documentId).first<{ id: string; size_bytes: number; status: string; r2_key_original: string }>();
  if (!row) return c.json({ error: 'document_not_found' }, 404);

  const object = await c.env.R2.head(row.r2_key_original);
  if (!object) {
    await c.env.DB.prepare(
      `UPDATE documents
       SET status = 'failed',
           error_message = 'upload object was not found in R2'
       WHERE id = ? AND status = 'uploading'`
    ).bind(documentId).run();
    return c.json({ error: 'object_not_found' }, 409);
  }
  if (object.size <= 0 || object.size > MAX_UPLOAD_BYTES || object.size !== row.size_bytes) {
    await c.env.R2.delete(row.r2_key_original);
    await c.env.DB.prepare(
      `UPDATE documents SET status = 'failed', error_message = ? WHERE id = ? AND status = 'uploading'`
    ).bind('uploaded object size did not match the signed request', documentId).run();
    return c.json({
      error: object.size > MAX_UPLOAD_BYTES ? 'invalid_object_size' : 'size_mismatch',
      actualSize: object.size
    }, object.size > MAX_UPLOAD_BYTES ? 413 : 409);
  }

  await markUploadReady(c.env, documentId, uploadToken);
  return c.json({ ok: true, documentId });
});

uploadRoute.post('/fail', async (c) => {
  const body = await readJsonRecord(c.req.raw);
  const documentId = stringField(body, 'documentId', 6, 80);
  const uploadToken = await requireUploadSession(c.env, c.req.raw, documentId);
  if (!uploadToken) return c.json({ error: 'upload_session_unauthorized' }, 401);
  const message = typeof body.message === 'string' ? body.message.slice(0, 500) : 'upload failed before R2 confirmation';
  const result = await c.env.DB.prepare(
    `UPDATE documents
     SET status = 'failed',
         error_message = ?
     WHERE id = ? AND status = 'uploading'`
  ).bind(message, documentId).run();
  await c.env.KV.delete(`upload-session:${documentId}:${uploadToken}`);
  return c.json({ ok: true, documentId, changed: result.meta.changes || 0 });
});

uploadRoute.put('/direct/:id', async (c) => {
  const limited = await enforceRateLimit(c.env, c.req.raw, 'upload-direct', 30, 60 * 60);
  if (limited) return limited;
  const documentId = c.req.param('id');
  const uploadToken = await requireUploadSession(c.env, c.req.raw, documentId);
  if (!uploadToken) return c.json({ error: 'upload_session_unauthorized' }, 401);
  const row = await c.env.DB.prepare(
    `SELECT id, mime_type, size_bytes, status, r2_key_original FROM documents WHERE id = ?`
  ).bind(documentId).first<{ id: string; mime_type: string; size_bytes: number; status: string; r2_key_original: string }>();
  if (!row) return c.json({ error: 'document_not_found' }, 404);
  if (row.status !== 'uploading') return c.json({ error: 'invalid_upload_state' }, 409);

  const contentLength = Number(c.req.header('content-length') || '0');
  if (Number.isFinite(contentLength) && contentLength > 0 && contentLength !== row.size_bytes) {
    return c.json({ error: 'size_mismatch', expectedSize: row.size_bytes, actualSize: contentLength }, 409);
  }
  if (!c.req.raw.body) return c.json({ error: 'body_required' }, 400);

  await c.env.R2.put(row.r2_key_original, c.req.raw.body, {
    httpMetadata: { contentType: row.mime_type }
  });
  const object = await c.env.R2.head(row.r2_key_original);
  if (!object || object.size !== row.size_bytes || object.size > MAX_UPLOAD_BYTES) {
    if (object) await c.env.R2.delete(row.r2_key_original);
    await c.env.DB.prepare(
      `UPDATE documents SET status = 'failed', error_message = ? WHERE id = ? AND status = 'uploading'`
    ).bind('direct upload body size did not match the signed request', documentId).run();
    return c.json({ error: 'size_mismatch', actualSize: object?.size || 0 }, 409);
  }
  await markUploadReady(c.env, documentId, uploadToken);
  return c.json({ ok: true, documentId });
});
