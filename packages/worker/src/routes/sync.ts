import { Hono } from 'hono';
import type { DocumentRow, Env, PreviewKind, Variables } from '../types';
import { normalizeTags } from '../lib/documents';
import { randomToken, requireDaemon } from '../lib/security';
import { numberField, readJsonRecord, stringArrayField, stringField } from '../lib/validation';

export const syncRoute = new Hono<{ Bindings: Env; Variables: Variables }>();

const LEASE_MS = 10 * 60 * 1000;

function processingObjectLimit(documentId: string, key: string): number | null {
  if (key === `thumb/${documentId}.webp`) return 12 * 1024 * 1024;
  if (key === `pdf/${documentId}.pdf`) return 120 * 1024 * 1024;
  if (key === `preview/${documentId}/manifest.json`) return 2 * 1024 * 1024;
  if (key === `preview/${documentId}/doc.html`) return 12 * 1024 * 1024;
  const sheetPrefix = `preview/${documentId}/sheet-`;
  if (key.startsWith(sheetPrefix) && key.endsWith('.json')) {
    const sheetNumber = key.slice(sheetPrefix.length, -'.json'.length);
    if (/^[1-9]\d{0,3}$/.test(sheetNumber)) return 12 * 1024 * 1024;
  }
  return null;
}

function processingContentType(key: string): string | null {
  if (key.endsWith('.webp')) return 'image/webp';
  if (key.endsWith('.pdf')) return 'application/pdf';
  if (key.endsWith('.json')) return 'application/json; charset=utf-8';
  if (key.endsWith('.html')) return 'text/html; charset=utf-8';
  return null;
}

function previewKindField(value: string): PreviewKind | null {
  return value === 'pdf' || value === 'docx-html' || value === 'xlsx-table'
    || value === 'pptx-pdf' || value === 'office-pdf'
    ? value
    : null;
}

syncRoute.post('/claim', async (c) => {
  const unauthorized = await requireDaemon(c.req.raw, c.env.DAEMON_SECRET);
  if (unauthorized) return unauthorized;
  const body = await readJsonRecord(c.req.raw);
  const deviceId = stringField(body, 'deviceId', 2, 120);
  const now = Date.now();
  const candidates = await c.env.DB.prepare(
    `SELECT * FROM documents
     WHERE status = 'pending'
        OR (status = 'processing' AND claim_expires_at < ?)
     ORDER BY uploaded_at ASC LIMIT 1`
  ).bind(now).all<DocumentRow>();

  const items: Array<Record<string, unknown>> = [];
  for (const row of candidates.results || []) {
    const claimToken = randomToken(24);
    const result = await c.env.DB.prepare(
      `UPDATE documents
       SET status = 'processing', claim_device_id = ?, claim_token = ?,
           claim_expires_at = ?, error_message = NULL
       WHERE id = ? AND (
         status = 'pending' OR (status = 'processing' AND claim_expires_at < ?)
       )`
    ).bind(deviceId, claimToken, now + LEASE_MS, row.id, now).run();
    if (Number(result.meta.changes || 0) > 0) {
      items.push({
        id: row.id,
        filename: row.filename,
        mimeType: row.mime_type,
        sizeBytes: row.size_bytes,
        r2KeyOriginal: row.r2_key_original,
        claimToken,
        leaseExpiresAt: now + LEASE_MS
      });
    }
  }
  return c.json({ items });
});

syncRoute.post('/renew', async (c) => {
  const unauthorized = await requireDaemon(c.req.raw, c.env.DAEMON_SECRET);
  if (unauthorized) return unauthorized;
  const body = await readJsonRecord(c.req.raw);
  const documentId = stringField(body, 'documentId', 6, 80);
  const deviceId = stringField(body, 'deviceId', 2, 120);
  const claimToken = stringField(body, 'claimToken', 10, 200);
  const now = Date.now();
  const expiresAt = now + LEASE_MS;
  const result = await c.env.DB.prepare(
    `UPDATE documents SET claim_expires_at = ?
     WHERE id = ? AND status = 'processing'
       AND claim_device_id = ? AND claim_token = ? AND claim_expires_at > ?`
  ).bind(expiresAt, documentId, deviceId, claimToken, now).run();
  if (Number(result.meta.changes || 0) === 0) return c.json({ error: 'claim_not_current' }, 409);
  return c.json({ ok: true, expiresAt });
});

syncRoute.post('/repair-previews', async (c) => {
  const unauthorized = await requireDaemon(c.req.raw, c.env.DAEMON_SECRET);
  if (unauthorized) return unauthorized;
  const rows = await c.env.DB.prepare(
    `SELECT * FROM documents WHERE status = 'ready' ORDER BY uploaded_at ASC LIMIT 120`
  ).all<DocumentRow>();
  const repairIds: string[] = [];

  for (const row of rows.results || []) {
    const metadataComplete = Boolean(
      row.preview_kind && row.preview_manifest_key && row.preview_count
      && row.aspect_ratio && row.r2_key_thumb
    );
    const requiredKeys = [
      row.r2_key_thumb,
      row.preview_manifest_key,
      row.preview_kind === 'docx-html' ? `preview/${row.id}/doc.html` : null,
      row.preview_kind === 'xlsx-table' ? `preview/${row.id}/sheet-1.json` : null,
      row.preview_kind === 'office-pdf' || row.preview_kind === 'pptx-pdf' ? row.r2_key_pdf : null
    ].filter((key): key is string => Boolean(key));
    const objects = metadataComplete
      ? await Promise.all(requiredKeys.map((key) => c.env.R2.head(key).catch(() => null)))
      : [];
    if (!metadataComplete || requiredKeys.length !== objects.length || objects.some((object) => !object)) {
      repairIds.push(row.id);
    }
  }

  for (const id of repairIds) {
    await c.env.DB.prepare(
      `UPDATE documents
       SET status = 'pending', error_message = NULL,
           claim_device_id = NULL, claim_token = NULL, claim_expires_at = NULL,
           preview_kind = NULL, preview_manifest_key = NULL, preview_count = NULL,
           r2_key_thumb = NULL, r2_key_web_prefix = NULL, r2_key_pdf = NULL,
           blur_up_base64 = NULL, processed_at = NULL
       WHERE id = ? AND status = 'ready'`
    ).bind(id).run();
  }
  return c.json({ ok: true, repaired: repairIds.length, ids: repairIds });
});

syncRoute.get('/download/:id', async (c) => {
  const unauthorized = await requireDaemon(c.req.raw, c.env.DAEMON_SECRET);
  if (unauthorized) return unauthorized;
  const row = await c.env.DB.prepare(
    `SELECT * FROM documents WHERE id = ? AND claim_token = ? AND claim_expires_at > ?`
  ).bind(c.req.param('id'), c.req.query('claimToken') || '', Date.now()).first<DocumentRow>();
  if (!row) return c.json({ error: 'claim_not_found' }, 404);
  const object = await c.env.R2.get(row.r2_key_original);
  if (!object) return c.json({ error: 'object_not_found' }, 404);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('ETag', object.httpEtag);
  headers.set('Content-Length', String(object.size));
  headers.set('Content-Type', row.mime_type);
  headers.set('Cache-Control', 'private, max-age=60');
  return new Response(object.body, { headers });
});

syncRoute.put('/object/:id', async (c) => {
  const unauthorized = await requireDaemon(c.req.raw, c.env.DAEMON_SECRET);
  if (unauthorized) return unauthorized;
  const id = c.req.param('id');
  const claimToken = c.req.query('claimToken') || '';
  const key = (c.req.query('key') || '').trim();
  const maxBytes = processingObjectLimit(id, key);
  const contentType = processingContentType(key);
  if (!claimToken || !maxBytes || !contentType) return c.json({ error: 'invalid_processing_object' }, 400);
  const expectedLength = c.req.header('Content-Length') ? Number(c.req.header('Content-Length')) : null;
  if (expectedLength !== null && (!Number.isFinite(expectedLength) || expectedLength <= 0 || expectedLength > maxBytes)) {
    return c.json({ error: 'object_too_large' }, 413);
  }
  const claim = await c.env.DB.prepare(
    `SELECT id FROM documents WHERE id = ? AND claim_token = ? AND claim_expires_at > ?`
  ).bind(id, claimToken, Date.now()).first<{ id: string }>();
  if (!claim) return c.json({ error: 'claim_not_found' }, 404);
  if (!c.req.raw.body) return c.json({ error: 'body_required' }, 400);

  await c.env.R2.put(key, c.req.raw.body, { httpMetadata: { contentType } });
  const object = await c.env.R2.head(key);
  if (!object || object.size <= 0 || object.size > maxBytes
      || (expectedLength !== null && object.size !== expectedLength)) {
    if (object) await c.env.R2.delete(key);
    return c.json({ error: 'invalid_uploaded_object_size', actualSize: object?.size || 0 }, 413);
  }
  return c.json({ ok: true, key, sizeBytes: object.size });
});

syncRoute.post('/confirm', async (c) => {
  const unauthorized = await requireDaemon(c.req.raw, c.env.DAEMON_SECRET);
  if (unauthorized) return unauthorized;
  const body = await readJsonRecord(c.req.raw);
  const documentId = stringField(body, 'documentId', 6, 80);
  const deviceId = stringField(body, 'deviceId', 2, 120);
  const claimToken = stringField(body, 'claimToken', 10, 200);
  const previewKind = previewKindField(stringField(body, 'previewKind', 2, 40));
  if (!previewKind) return c.json({ error: 'invalid_preview_kind' }, 400);
  const previewCount = Math.trunc(numberField(body, 'previewCount', 1, 10_000));
  const pageCount = typeof body.pageCount === 'number' || typeof body.pageCount === 'string'
    ? Math.trunc(numberField(body, 'pageCount', 1, 10_000))
    : previewCount;
  const aspectRatio = numberField(body, 'aspectRatio', 0.05, 20);
  const thumbKey = stringField(body, 'thumbKey', 1, 400);
  const manifestKey = stringField(body, 'previewManifestKey', 1, 400);
  const pdfKey = typeof body.r2KeyPdf === 'string' && body.r2KeyPdf.length > 0
    ? body.r2KeyPdf.slice(0, 400)
    : null;
  if (thumbKey !== `thumb/${documentId}.webp`
      || manifestKey !== `preview/${documentId}/manifest.json`
      || (pdfKey && pdfKey !== `pdf/${documentId}.pdf`)
      || ((previewKind === 'office-pdf' || previewKind === 'pptx-pdf') && !pdfKey)) {
    return c.json({ error: 'invalid_preview_keys' }, 400);
  }
  const requiredObjects = await Promise.all(
    [thumbKey, manifestKey, pdfKey].filter((key): key is string => Boolean(key))
      .map((key) => c.env.R2.head(key))
  );
  if (requiredObjects.some((object) => !object)) return c.json({ error: 'preview_object_missing' }, 409);

  const blurUpBase64 = stringField(body, 'blurUpBase64', 1, 2800);
  const textSummary = typeof body.textSummary === 'string' ? body.textSummary.slice(0, 20_000) : '';
  const folderId = typeof body.folderId === 'string' ? body.folderId.slice(0, 80) : null;
  const tags = normalizeTags(stringArrayField(body, 'tags'));
  const now = Date.now();
  const result = await c.env.DB.prepare(
    `UPDATE documents
     SET status = 'ready', page_count = ?, preview_kind = ?, preview_manifest_key = ?,
         preview_count = ?, aspect_ratio = ?, r2_key_thumb = ?, r2_key_web_prefix = NULL,
         r2_key_pdf = ?, blur_up_base64 = ?, text_summary = ?, folder_id = ?, tags = ?,
         processed_at = ?, error_message = NULL,
         claim_device_id = NULL, claim_token = NULL, claim_expires_at = NULL
     WHERE id = ? AND claim_device_id = ? AND claim_token = ? AND claim_expires_at > ?`
  ).bind(
    pageCount,
    previewKind,
    manifestKey,
    previewCount,
    aspectRatio,
    thumbKey,
    pdfKey,
    blurUpBase64,
    textSummary,
    folderId,
    tags,
    now,
    documentId,
    deviceId,
    claimToken,
    now
  ).run();
  if (Number(result.meta.changes || 0) === 0) return c.json({ error: 'claim_not_current' }, 409);

  const doc = await c.env.DB.prepare('SELECT filename FROM documents WHERE id = ?')
    .bind(documentId).first<{ filename: string }>();
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM document_fts WHERE document_id = ?').bind(documentId),
    c.env.DB.prepare(
      'INSERT INTO document_fts(document_id, filename, text_summary, tags) VALUES (?, ?, ?, ?)'
    ).bind(documentId, doc?.filename || '', textSummary, tags || '')
  ]);
  return c.json({ ok: true });
});

syncRoute.post('/fail', async (c) => {
  const unauthorized = await requireDaemon(c.req.raw, c.env.DAEMON_SECRET);
  if (unauthorized) return unauthorized;
  const body = await readJsonRecord(c.req.raw);
  const documentId = stringField(body, 'documentId', 6, 80);
  const deviceId = stringField(body, 'deviceId', 2, 120);
  const claimToken = stringField(body, 'claimToken', 10, 200);
  const message = stringField(body, 'message', 1, 500);
  const result = await c.env.DB.prepare(
    `UPDATE documents
     SET status = 'failed', error_message = ?,
         claim_device_id = NULL, claim_token = NULL, claim_expires_at = NULL
     WHERE id = ? AND claim_device_id = ? AND claim_token = ? AND claim_expires_at > ?`
  ).bind(message, documentId, deviceId, claimToken, Date.now()).run();
  if (Number(result.meta.changes || 0) === 0) return c.json({ error: 'claim_not_current' }, 409);
  return c.json({ ok: true });
});
