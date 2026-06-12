import { Hono } from 'hono';
import type { Env, Variables } from '../types';
import { getDocument } from '../lib/documents';
import { presignedGet } from '../lib/r2';

export const downloadRoute = new Hono<{ Bindings: Env; Variables: Variables }>();

downloadRoute.get('/:id', async (c) => {
  const row = await getDocument(c.env, c.req.param('id'));
  if (!row) return c.json({ error: 'document_not_found' }, 404);
  return c.redirect(await presignedGet(c.env, row.r2_key_original, 300), 302);
});

export const previewRoute = new Hono<{ Bindings: Env; Variables: Variables }>();

previewRoute.get('/:id/thumb', async (c) => {
  const row = await getDocument(c.env, c.req.param('id'));
  if (!row?.r2_key_thumb) return c.json({ error: 'preview_not_ready' }, 404);
  return c.redirect(await presignedGet(c.env, row.r2_key_thumb, 300), 302);
});

previewRoute.get('/:id/page/:page', async (c) => {
  const row = await getDocument(c.env, c.req.param('id'));
  if (!row?.r2_key_web_prefix) return c.json({ error: 'preview_not_ready' }, 404);
  const page = Number.parseInt(c.req.param('page'), 10);
  if (!Number.isInteger(page) || page < 1 || (row.page_count !== null && page > row.page_count)) {
    return c.json({ error: 'invalid_page' }, 400);
  }
  return c.redirect(await presignedGet(c.env, `${row.r2_key_web_prefix}/page-${page}.webp`, 300), 302);
});

previewRoute.get('/:id/pdf', async (c) => {
  const row = await getDocument(c.env, c.req.param('id'));
  if (!row?.r2_key_pdf) return c.json({ error: 'pdf_not_ready' }, 404);
  return c.redirect(await presignedGet(c.env, row.r2_key_pdf, 300), 302);
});
