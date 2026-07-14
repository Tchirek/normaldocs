import { createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import type { DaemonConfig } from '../config/index.js';
import type { ClaimedDocument, SyncClient } from '../sync-client/index.js';

export async function downloadOriginal(config: DaemonConfig, client: SyncClient, doc: ClaimedDocument): Promise<string> {
  const target = path.join(config.dataDir, 'downloads', `${doc.id}-${doc.filename}`);
  const part = `${target}.part`;
  await rm(part, { force: true });
  const response = await fetch(client.downloadUrl(doc.id, doc.claimToken), {
    headers: { Authorization: `Bearer ${config.daemonSecret}` },
    redirect: 'follow'
  });
  if (!response.ok || !response.body) throw new Error(`download_failed:${response.status}`);
  try {
    await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), createWriteStream(part));
    await rename(part, target);
    return target;
  } catch (error) {
    await rm(part, { force: true });
    throw error;
  }
}
