import type { DocumentRow, Env } from '../types';

const UPLOAD_SESSION_TTL_MS = 15 * 60 * 1000;

interface DeletionJob {
  document_id: string;
  keys_json: string;
}

async function listKeys(bucket: R2Bucket, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, cursor, limit: 1000 });
    keys.push(...page.objects.map((object) => object.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys;
}

export async function purgeDeletionJob(env: Env, job: DeletionJob): Promise<void> {
  const storedKeys = (() => {
    try {
      const parsed: unknown = JSON.parse(job.keys_json);
      return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string') : [];
    } catch {
      return [];
    }
  })();
  try {
    const discovered = await Promise.all([
      listKeys(env.R2, `orig/${job.document_id}/`),
      listKeys(env.R2, `thumb/${job.document_id}`),
      listKeys(env.R2, `pdf/${job.document_id}`),
      listKeys(env.R2, `preview/${job.document_id}/`),
      listKeys(env.R2, `web/${job.document_id}/`)
    ]);
    const keys = Array.from(new Set([...storedKeys, ...discovered.flat()]));
    for (let index = 0; index < keys.length; index += 1000) {
      await env.R2.delete(keys.slice(index, index + 1000));
    }
    await env.DB.prepare('DELETE FROM document_deletion_jobs WHERE document_id = ?')
      .bind(job.document_id).run();
  } catch (error) {
    await env.DB.prepare(
      `UPDATE document_deletion_jobs
       SET attempts = attempts + 1, last_error = ? WHERE document_id = ?`
    ).bind(String(error).slice(0, 500), job.document_id).run();
    throw error;
  }
}

async function reconcileUploads(env: Env): Promise<void> {
  const now = Date.now();
  const rows = await env.DB.prepare(
    `SELECT * FROM documents
     WHERE status = 'uploading' AND uploaded_at < ?
     ORDER BY uploaded_at ASC LIMIT 25`
  ).bind(now - 2_000).all<DocumentRow>();

  for (const row of rows.results || []) {
    const object = await env.R2.head(row.r2_key_original);
    if (object?.size === row.size_bytes) {
      await env.DB.prepare(
        `UPDATE documents SET status = 'pending', error_message = NULL
         WHERE id = ? AND status = 'uploading'`
      ).bind(row.id).run();
      continue;
    }
    if (row.uploaded_at >= now - UPLOAD_SESSION_TTL_MS) continue;
    if (object) await env.R2.delete(row.r2_key_original);
    await env.DB.prepare(
      `UPDATE documents SET status = 'failed', error_message = ?
       WHERE id = ? AND status = 'uploading'`
    ).bind('upload session expired before R2 confirmation', row.id).run();
  }
}

export async function runMaintenance(env: Env): Promise<void> {
  await reconcileUploads(env);
  const jobs = await env.DB.prepare(
    `SELECT document_id, keys_json FROM document_deletion_jobs
     ORDER BY created_at ASC LIMIT 10`
  ).all<DeletionJob>();
  for (const job of jobs.results || []) {
    await purgeDeletionJob(env, job).catch(() => undefined);
  }
  await env.DB.prepare('DELETE FROM rate_limits WHERE expires_at < ?').bind(Date.now()).run();
}
