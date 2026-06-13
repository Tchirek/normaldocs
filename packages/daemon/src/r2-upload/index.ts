import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { DaemonConfig } from '../config/index.js';

async function uploadFile(
  config: DaemonConfig,
  documentId: string,
  claimToken: string,
  key: string,
  filePath: string,
  contentType: string
): Promise<string> {
  const data = await readFile(filePath);
  const url = new URL(`${config.workerOrigin}/api/sync/object/${encodeURIComponent(documentId)}`);
  url.searchParams.set('claimToken', claimToken);
  url.searchParams.set('key', key);
  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${config.daemonSecret}`,
      'Content-Type': contentType,
      'Content-Length': String(data.byteLength)
    },
    body: new Blob([data], { type: contentType })
  });
  if (!response.ok) {
    const message = await response.text().catch(() => '');
    throw new Error(`processing_upload_failed:${response.status}:${message.slice(0, 240)}`);
  }
  return key;
}

export async function uploadPreviewSet(
  config: DaemonConfig,
  documentId: string,
  claimToken: string,
  pdfPath: string,
  thumbPath: string,
  pagePaths: string[]
) {
  const thumbKey = `thumb/${documentId}.webp`;
  const webPrefix = `web/${documentId}`;
  await uploadFile(config, documentId, claimToken, thumbKey, thumbPath, 'image/webp');
  for (const [index, pagePath] of pagePaths.entries()) {
    await uploadFile(config, documentId, claimToken, `${webPrefix}/page-${index + 1}.webp`, pagePath, 'image/webp');
  }
  const pdfKey = `pdf/${documentId}.pdf`;
  await uploadFile(config, documentId, claimToken, pdfKey, pdfPath, 'application/pdf');
  return { thumbKey, webPrefix, pdfKey };
}

export function keyBasename(key: string): string {
  return path.basename(key);
}
