import { Hono } from 'hono';
import { nanoid } from 'nanoid';
import type { DocumentRow, Env, Variables } from '../types';
import { extensionFromFilename, getDocument } from '../lib/documents';
import { randomToken, sha256Hex } from '../lib/security';
import { uploadR2ObjectTo609 } from '../lib/print609';
import { isRecord, readJsonRecord } from '../lib/validation';

export const editorRoute = new Hono<{ Bindings: Env; Variables: Variables }>();

const EDITOR_TTL_MS = 24 * 60 * 60 * 1000;
const EDITABLE_EXTS = new Set(['docx', 'xlsx', 'pptx']);

interface EditorSessionRow {
  id: string;
  document_id: string;
  token_hash: string;
  filename: string;
  mime_type: string;
  ext: string;
  current_key: string | null;
  current_mime_type: string | null;
  current_filename: string | null;
  created_at: number;
  expires_at: number;
}

editorRoute.post('/session/:documentId', async (c) => {
  const origin = await onlyOfficeOrigin(c.env);
  if (!origin) return c.json({ error: 'onlyoffice_not_configured' }, 503);
  const row = await getDocument(c.env, c.req.param('documentId'));
  if (!row) return c.json({ error: 'document_not_found' }, 404);
  if (row.status !== 'ready') return c.json({ error: 'document_not_ready' }, 409);
  const ext = extensionFromFilename(row.filename);
  if (!EDITABLE_EXTS.has(ext)) return c.json({ error: 'document_not_editable' }, 415);
  const id = nanoid(32);
  const token = randomToken(24);
  const now = Date.now();
  await c.env.DB.prepare(
    `INSERT INTO editor_sessions (id, document_id, token_hash, filename, mime_type, ext, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, row.id, await sha256Hex(token), row.filename, row.mime_type, ext, now, now + EDITOR_TTL_MS).run();
  await cleanupEditorSessions(c.env);
  const config = await onlyOfficeConfig(c.env, c.req.raw, row, { id, token, ext });
  return c.json({ sessionId: id, token, onlyOfficeOrigin: origin, config });
});

editorRoute.get('/health', async (c) => {
  const origin = await onlyOfficeOrigin(c.env);
  if (!origin) return c.json({ ok: false, configured: false, origin: null });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const response = await fetch(`${origin}/web-apps/apps/api/documents/api.js`, {
      method: 'GET',
      signal: controller.signal
    });
    return c.json({
      ok: response.ok,
      configured: true,
      origin,
      status: response.status
    });
  } catch (error) {
    return c.json({
      ok: false,
      configured: true,
      origin,
      error: error instanceof Error ? error.message : 'office_health_failed'
    });
  } finally {
    clearTimeout(timer);
  }
});

editorRoute.get('/source/:sessionId', async (c) => {
  const session = await requireSession(c.env, c.req.param('sessionId'), c.req.query('token') || '');
  if (!session) return c.json({ error: 'editor_session_not_found' }, 404);
  const document = await getDocument(c.env, session.document_id);
  if (!document) return c.json({ error: 'document_not_found' }, 404);
  const exportFormat = c.req.query('export') || '';
  const edited = c.req.query('edited') === '1';
  const key = exportFormat === 'pdf'
    ? `edit/${session.id}/export.pdf`
    : edited && session.current_key
      ? session.current_key
      : document.r2_key_original;
  const object = await c.env.R2.get(key);
  if (!object) return c.json({ error: 'editor_file_not_found' }, 404);
  const filename = exportFormat === 'pdf'
    ? session.filename.replace(/\.[^.]+$/, '.pdf')
    : edited && session.current_filename
      ? session.current_filename
      : session.filename;
  const mimeType = exportFormat === 'pdf'
    ? 'application/pdf'
    : edited && session.current_mime_type
      ? session.current_mime_type
      : session.mime_type;
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('Content-Type', mimeType);
  headers.set('Content-Length', String(object.size));
  headers.set('Cache-Control', 'private, no-store');
  headers.set('Content-Disposition', contentDisposition(filename, exportFormat ? 'attachment' : 'inline'));
  return new Response(object.body, { headers });
});

editorRoute.post('/callback/:sessionId', async (c) => {
  const session = await requireSession(c.env, c.req.param('sessionId'), c.req.query('token') || '');
  if (!session) return c.json({ error: 1 });
  const body: Record<string, unknown> = await readJsonRecord(c.req.raw).catch(() => ({}));
  const status = Number(body.status || 0);
  const url = typeof body.url === 'string' ? body.url : '';
  if ((status === 2 || status === 6) && url) {
    const response = await fetch(url);
    if (response.ok && response.body) {
      const key = `edit/${session.id}/current.${session.ext}`;
      await c.env.R2.put(key, response.body, {
        httpMetadata: { contentType: session.mime_type }
      });
      await c.env.DB.prepare(
        `UPDATE editor_sessions
         SET current_key = ?, current_mime_type = ?, current_filename = ?
         WHERE id = ?`
      ).bind(key, session.mime_type, session.filename, session.id).run();
    }
  }
  return c.json({ error: 0 });
});

editorRoute.post('/export/:sessionId', async (c) => {
  const body = await readJsonRecord(c.req.raw);
  const token = typeof body.token === 'string' ? body.token : '';
  const format = typeof body.format === 'string' ? body.format : 'pdf';
  const session = await requireSession(c.env, c.req.param('sessionId'), token);
  if (!session) return c.json({ error: 'editor_session_not_found' }, 404);
  if (format === 'original') {
    return c.json({ downloadUrl: `/api/editor/source/${session.id}?token=${encodeURIComponent(token)}&edited=1`, filename: session.current_filename || session.filename });
  }
  if (format !== 'pdf') return c.json({ error: 'unsupported_export_format' }, 400);
  const pdfKey = await ensurePdfExport(c.env, c.req.raw, session, token);
  return c.json({
    downloadUrl: `/api/editor/source/${session.id}?token=${encodeURIComponent(token)}&export=pdf`,
    filename: session.filename.replace(/\.[^.]+$/, '.pdf'),
    key: pdfKey
  });
});

editorRoute.post('/print/:sessionId', async (c) => {
  const body = await readJsonRecord(c.req.raw);
  const token = typeof body.token === 'string' ? body.token : '';
  const session = await requireSession(c.env, c.req.param('sessionId'), token);
  if (!session) return c.json({ error: 'editor_session_not_found' }, 404);
  const pdfKey = await ensurePdfExport(c.env, c.req.raw, session, token);
  const handoff = await uploadR2ObjectTo609(c.env, pdfKey, session.filename.replace(/\.[^.]+$/, '.pdf'), 'application/pdf')
    .catch((error) => error instanceof Error ? error : new Error(String(error)));
  if (handoff instanceof Error) return c.json({ error: handoff.message }, handoff.message.includes('configured') ? 503 : 502);
  return c.json({ handoffToken: handoff.handoffToken, printOrigin: handoff.printOrigin, defaultMode: 'color' });
});

async function onlyOfficeConfig(env: Env, request: Request, row: DocumentRow, session: { id: string; token: string; ext: string }) {
  const documentType = session.ext === 'xlsx' ? 'cell' : session.ext === 'pptx' ? 'slide' : 'word';
  const origin = new URL(request.url).origin;
  const config: Record<string, unknown> = {
    document: {
      fileType: session.ext,
      key: `${row.id}-${row.processed_at || row.uploaded_at}-${session.id}`,
      title: row.filename,
      url: `${origin}/api/editor/source/${session.id}?token=${encodeURIComponent(session.token)}`
    },
    documentType,
    editorConfig: {
      callbackUrl: `${origin}/api/editor/callback/${session.id}?token=${encodeURIComponent(session.token)}`,
      lang: 'zh-CN',
      mode: 'edit',
      customization: { autosave: true, forcesave: true },
      user: { id: 'normaldocs-user', name: 'NormalDocs' }
    }
  };
  const secret = await onlyOfficeJwtSecret(env);
  if (secret) config.token = await signJwt(secret, config);
  return config;
}

async function ensurePdfExport(env: Env, request: Request, session: EditorSessionRow, token: string): Promise<string> {
  const key = `edit/${session.id}/export.pdf`;
  if (await env.R2.head(key)) return key;
  const origin = await onlyOfficeOrigin(env);
  if (!origin) throw new Error('onlyoffice_not_configured');
  const sourceOrigin = new URL(request.url).origin;
  const sourceUrl = `${sourceOrigin}/api/editor/source/${session.id}?token=${encodeURIComponent(token)}&edited=1`;
  const payload: Record<string, unknown> = {
    async: false,
    filetype: session.ext,
    key: `${session.id}-pdf-${Date.now()}`,
    outputtype: 'pdf',
    title: session.filename,
    url: sourceUrl
  };
  const secret = await onlyOfficeJwtSecret(env);
  if (secret) payload.token = await signJwt(secret, payload);
  const response = await fetch(`${origin}/ConvertService.ashx`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const result: unknown = await response.json().catch(() => ({}));
  if (!response.ok || !isRecord(result) || typeof result.fileUrl !== 'string') {
    throw new Error(`onlyoffice_export_failed:${response.status}`);
  }
  const pdfResponse = await fetch(result.fileUrl);
  if (!pdfResponse.ok || !pdfResponse.body) throw new Error(`onlyoffice_pdf_download_failed:${pdfResponse.status}`);
  await env.R2.put(key, pdfResponse.body, { httpMetadata: { contentType: 'application/pdf' } });
  return key;
}

async function requireSession(env: Env, id: string, token: string): Promise<EditorSessionRow | null> {
  if (!id || !token) return null;
  const tokenHash = await sha256Hex(token);
  return env.DB.prepare(
    `SELECT * FROM editor_sessions WHERE id = ? AND token_hash = ? AND expires_at > ?`
  ).bind(id, tokenHash, Date.now()).first<EditorSessionRow>();
}

async function cleanupEditorSessions(env: Env): Promise<void> {
  const expired = await env.DB.prepare(
    `SELECT id FROM editor_sessions WHERE expires_at <= ? LIMIT 30`
  ).bind(Date.now()).all<{ id: string }>();
  for (const row of expired.results || []) {
    const prefix = `edit/${row.id}/`;
    const listed = await env.R2.list({ prefix, limit: 100 });
    await env.R2.delete(listed.objects.map((object) => object.key)).catch(() => undefined);
  }
  await env.DB.prepare(`DELETE FROM editor_sessions WHERE expires_at <= ?`).bind(Date.now()).run();
}

async function onlyOfficeOrigin(env: Env): Promise<string | null> {
  const dynamic = await env.KV.get('config:onlyoffice_origin').catch(() => null);
  if (dynamic) {
    try {
      const parsed = JSON.parse(dynamic) as { origin?: unknown };
      if (typeof parsed.origin === 'string' && parsed.origin.trim()) {
        return parsed.origin.trim().replace(/\/$/, '');
      }
    } catch {
      // Ignore a malformed dynamic entry and fall back to the static binding.
    }
  }
  return env.ONLYOFFICE_ORIGIN?.trim().replace(/\/$/, '') || null;
}

async function onlyOfficeJwtSecret(env: Env): Promise<string | null> {
  const configured = env.ONLYOFFICE_JWT_SECRET?.trim();
  if (configured) return configured;
  const daemonSecret = env.DAEMON_SECRET?.trim();
  if (!daemonSecret) return null;
  return sha256Hex(`${daemonSecret}:onlyoffice-jwt-v1`);
}

function contentDisposition(filename: string, disposition: 'inline' | 'attachment'): string {
  const fallback = filename.replace(/[^\x20-\x7e]+/g, '_').replace(/["\\]/g, '_') || 'document';
  return `${disposition}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

async function signJwt(secret: string, payload: unknown): Promise<string> {
  const header = base64Url(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = base64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${body}`)));
  return `${header}.${body}.${base64Url(signature)}`;
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
