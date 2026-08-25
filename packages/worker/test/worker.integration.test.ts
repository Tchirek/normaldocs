import { env } from 'cloudflare:workers';
import {
  applyD1Migrations,
  createExecutionContext,
  createScheduledController,
  type D1Migration,
  waitOnExecutionContext
} from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/types';

type TestEnv = Env & { TEST_MIGRATIONS: D1Migration[] };

const testEnv = env as TestEnv;

beforeAll(async () => {
  await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
});

async function request(pathname: string, init?: RequestInit): Promise<Response> {
  const context = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://docs.example.com${pathname}`, init),
    testEnv,
    context
  );
  await waitOnExecutionContext(context);
  return response;
}

async function insertDocument(
  id: string,
  status: 'uploading' | 'pending',
  uploadedAt = Date.now(),
  sizeBytes = 4
): Promise<string> {
  const key = `orig/${id}/source.txt`;
  await testEnv.DB.prepare(
    `INSERT INTO documents(
       id, filename, ext, mime_type, size_bytes, status, r2_key_original, uploaded_at
     ) VALUES (?, ?, 'txt', 'text/plain', ?, ?, ?, ?)`
  ).bind(id, `${id}.txt`, sizeBytes, status, key, uploadedAt).run();
  return key;
}

describe('worker state transitions', () => {
  it('serves document and comment reads without a viewer header', async () => {
    const documentId = 'anonymous-read-0001';
    await insertDocument(documentId, 'pending');

    const list = await request('/api/documents');
    expect(list.status).toBe(200);
    const listBody = await list.json() as { items: Array<{ id: string; likedByMe: boolean }> };
    expect(listBody.items).toContainEqual(expect.objectContaining({ id: documentId, likedByMe: false }));

    const detail = await request(`/api/documents/${documentId}`);
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({ item: { id: documentId, likedByMe: false } });

    const comments = await request(`/api/comment?documentId=${documentId}`);
    expect(comments.status).toBe(200);
    expect(await comments.json()).toMatchObject({ items: [], commentedByMe: false });

    await testEnv.DB.prepare('DELETE FROM documents WHERE id = ?').bind(documentId).run();
  });

  it('keeps document likes and view deduplication scoped to one viewer session', async () => {
    const documentId = 'session-state-0001';
    const viewerId = 'session-viewer-000001';
    await insertDocument(documentId, 'pending');
    await testEnv.DB.prepare("UPDATE documents SET status = 'ready' WHERE id = ?").bind(documentId).run();

    const like = await request(`/api/likes/${documentId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Viewer-Id': viewerId },
      body: JSON.stringify({ liked: true })
    });
    expect(like.status).toBe(200);

    const firstView = await request(`/api/documents/${documentId}/view`, {
      method: 'POST',
      headers: { 'X-Viewer-Id': viewerId }
    });
    expect(await firstView.json()).toMatchObject({ counted: true, viewCount: 1 });
    const repeatedView = await request(`/api/documents/${documentId}/view`, {
      method: 'POST',
      headers: { 'X-Viewer-Id': viewerId }
    });
    expect(await repeatedView.json()).toMatchObject({ counted: false, viewCount: 1 });

    const sameSession = await request(`/api/documents/${documentId}`, {
      headers: { 'X-Viewer-Id': viewerId }
    });
    expect(await sameSession.json()).toMatchObject({ item: { likedByMe: true, viewCount: 1 } });
    const freshSession = await request(`/api/documents/${documentId}`);
    expect(await freshSession.json()).toMatchObject({ item: { likedByMe: false, viewCount: 1 } });

    await testEnv.DB.prepare('DELETE FROM document_likes WHERE document_id = ?').bind(documentId).run();
    await testEnv.DB.prepare('DELETE FROM document_views WHERE document_id = ?').bind(documentId).run();
    await testEnv.DB.prepare('DELETE FROM documents WHERE id = ?').bind(documentId).run();
  });

  it('returns the atomic rate-limit count under concurrency', async () => {
    const responses = await Promise.all(Array.from({ length: 12 }, () => request(
      '/api/documents/missing-rate-limit/retry',
      { method: 'POST', headers: { 'X-Viewer-Id': 'test-viewer-000001' } }
    )));

    expect(responses.filter((response) => response.status === 409)).toHaveLength(10);
    expect(responses.filter((response) => response.status === 429)).toHaveLength(2);
    const row = await testEnv.DB.prepare(
      "SELECT count FROM rate_limits WHERE key LIKE 'document-retry:%'"
    ).first<{ count: number }>();
    expect(row?.count).toBe(12);
  });

  it('allows only one daemon to claim and renew a document lease', async () => {
    const documentId = 'claim-doc-000001';
    await insertDocument(documentId, 'pending');
    const claims = await Promise.all(Array.from({ length: 6 }, (_, index) => request(
      '/api/sync/claim',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-daemon-secret',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ deviceId: `daemon-${index}` })
      }
    ).then(async (response) => ({ response, body: await response.json() as { items: Array<{
      id: string;
      claimToken: string;
    }> } }))));

    expect(claims.every(({ response }) => response.status === 200)).toBe(true);
    const winners = claims.filter(({ body }) => body.items.length === 1);
    expect(winners).toHaveLength(1);
    const winner = winners[0];
    const deviceId = `daemon-${claims.indexOf(winner)}`;
    const claimToken = winner.body.items[0].claimToken;

    const rejected = await request('/api/sync/renew', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-daemon-secret',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ documentId, deviceId, claimToken: `${claimToken}-wrong` })
    });
    expect(rejected.status).toBe(409);

    const renewed = await request('/api/sync/renew', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-daemon-secret',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ documentId, deviceId, claimToken })
    });
    expect(renewed.status).toBe(200);
  });

  it('reconciles interrupted uploads and completes deletion jobs', async () => {
    const validId = 'upload-valid-0001';
    const expiredId = 'upload-expired-01';
    const now = Date.now();
    const validKey = await insertDocument(validId, 'uploading', now - 5_000);
    await insertDocument(expiredId, 'uploading', now - 16 * 60 * 1_000);
    await testEnv.R2.put(validKey, 'good');

    const deletedId = 'delete-job-000001';
    const storedKey = `orig/${deletedId}/source.txt`;
    const discoveredKey = `preview/${deletedId}/page-1.webp`;
    await Promise.all([
      testEnv.R2.put(storedKey, 'source'),
      testEnv.R2.put(discoveredKey, 'preview')
    ]);
    await testEnv.DB.prepare(
      `INSERT INTO document_deletion_jobs(document_id, keys_json, created_at)
       VALUES (?, ?, ?)`
    ).bind(deletedId, JSON.stringify([storedKey]), now).run();

    const context = createExecutionContext();
    worker.scheduled(
      createScheduledController({ scheduledTime: now, cron: '*/10 * * * *' }),
      testEnv,
      context
    );
    await waitOnExecutionContext(context);

    const rows = await testEnv.DB.prepare(
      'SELECT id, status FROM documents WHERE id IN (?, ?) ORDER BY id'
    ).bind(validId, expiredId).all<{ id: string; status: string }>();
    expect(rows.results).toEqual([
      { id: expiredId, status: 'failed' },
      { id: validId, status: 'pending' }
    ]);
    expect(await testEnv.R2.head(storedKey)).toBeNull();
    expect(await testEnv.R2.head(discoveredKey)).toBeNull();
    expect(await testEnv.DB.prepare(
      'SELECT document_id FROM document_deletion_jobs WHERE document_id = ?'
    ).bind(deletedId).first()).toBeNull();
  });
});
