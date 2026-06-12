import { Hono } from 'hono';
import { nanoid } from 'nanoid';
import type { Env, Variables } from '../types';
import { getDocument } from '../lib/documents';
import { presignedGet } from '../lib/r2';

export const printRoute = new Hono<{ Bindings: Env; Variables: Variables }>();

printRoute.post('/handoff', async (c) => {
  const documentId = c.req.query('documentId') || '';
  const row = await getDocument(c.env, documentId);
  if (!row) return c.json({ error: 'document_not_found' }, 404);
  if (row.status !== 'ready') return c.json({ error: 'document_not_ready' }, 409);
  const tokenId = nanoid(32);
  const expiresAt = Date.now() + 5 * 60 * 1000;
  await c.env.DB.prepare(
    `INSERT INTO print_handoffs(token_id, document_id, expires_at) VALUES (?, ?, ?)`
  ).bind(tokenId, row.id, expiresAt).run();
  const sourceKey = row.r2_key_pdf || row.r2_key_original;
  return c.json({
    token: tokenId,
    expiresAt,
    printOrigin: c.env.PRINT_609_BASE_URL || 'https://pr1nt.tchirek.top',
    defaultMode: 'color',
    document: {
      id: row.id,
      filename: row.r2_key_pdf ? row.filename.replace(/\.[^.]+$/, '.pdf') : row.filename,
      mimeType: row.r2_key_pdf ? 'application/pdf' : row.mime_type,
      sizeBytes: row.size_bytes,
      sourceUrl: await presignedGet(c.env, sourceKey, 300)
    }
  });
});
