import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { DaemonConfig } from '../config/index.js';

export interface ProcessingAsset {
  key: string;
  path: string;
  contentType: string;
}
export async function uploadProcessingAsset(
  config: DaemonConfig,
  documentId: string,
  claimToken: string,
  asset: ProcessingAsset
): Promise<string> {
  const file = await stat(asset.path);
  const url = new URL(`${config.workerOrigin}/api/sync/object/${encodeURIComponent(documentId)}`);
  url.searchParams.set('claimToken', claimToken);
  url.searchParams.set('key', asset.key);
  const body = Readable.toWeb(createReadStream(asset.path));
  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${config.daemonSecret}`,
      'Content-Type': asset.contentType,
      'Content-Length': String(file.size)
    },
    body,
    duplex: 'half'
  } as RequestInit & { duplex: 'half' });
  if (!response.ok) {
    const message = await response.text().catch(() => '');
    throw new Error(`processing_upload_failed:${response.status}:${message.slice(0, 240)}`);
  }
  return asset.key;
}

export async function uploadProcessingAssets(
  config: DaemonConfig,
  documentId: string,
  claimToken: string,
  assets: ProcessingAsset[]
): Promise<void> {
  for (const asset of assets) {
    await uploadProcessingAsset(config, documentId, claimToken, asset);
  }
}
