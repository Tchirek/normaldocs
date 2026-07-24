import { rm } from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from './config/index.js';
import { downloadOriginal } from './document-download/index.js';
import { generatePreview } from './preview-generator/index.js';
import { uploadProcessingAssets, type ProcessingAsset } from './r2-upload/index.js';
import { SyncClient, type ClaimedDocument } from './sync-client/index.js';

type Config = Awaited<ReturnType<typeof loadConfig>>;

async function processDocument(client: SyncClient, config: Config, doc: ClaimedDocument): Promise<void> {
  let originalPath: string | null = null;
  let renewing = false;
  let leaseLost = false;
  const renewTimer = setInterval(() => {
    if (renewing || leaseLost) return;
    renewing = true;
    void client.renew(doc.id, doc.claimToken)
      .catch((error) => {
        if (error instanceof Error && error.message.includes('renew_failed:409')) leaseLost = true;
        console.warn(`[normaldocs] lease renewal failed ${doc.id}`, error instanceof Error ? error.message : error);
      })
      .finally(() => {
        renewing = false;
      });
  }, 60_000);

  try {
    originalPath = await downloadOriginal(config, client, doc);
    const preview = await generatePreview(config, originalPath, doc.id);
    const keys = previewKeys(doc.id, preview);
    await uploadProcessingAssets(config, doc.id, doc.claimToken, assetsForPreview(preview, keys));
    if (leaseLost) throw new Error('claim_lost_during_processing');
    await client.confirm({
      documentId: doc.id,
      claimToken: doc.claimToken,
      previewKind: preview.kind,
      previewManifestKey: keys.manifestKey,
      previewCount: preview.previewCount,
      pageCount: preview.previewCount,
      aspectRatio: preview.aspectRatio,
      thumbKey: keys.thumbKey,
      r2KeyPdf: keys.pdfKey,
      blurUpBase64: preview.blurUpBase64,
      textSummary: preview.textSummary,
      tags: []
    });
    console.log(`[normaldocs] ready ${doc.id} (${preview.kind}, ${preview.previewCount})`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[normaldocs] failed ${doc.id}`, message);
    if (!leaseLost) {
      await client.fail(doc.id, doc.claimToken, message)
        .catch((reportError) => console.error('[normaldocs] fail report failed', reportError));
    }
  } finally {
    clearInterval(renewTimer);
    await Promise.all([
      originalPath ? rm(originalPath, { force: true }) : Promise.resolve(),
      rm(path.join(config.dataDir, 'work', doc.id), { recursive: true, force: true })
    ]).catch((error) => console.warn('[normaldocs] cleanup failed', error));
  }
}

function previewKeys(documentId: string, preview: Awaited<ReturnType<typeof generatePreview>>) {
  return {
    thumbKey: `thumb/${documentId}.webp`,
    manifestKey: `preview/${documentId}/manifest.json`,
    htmlKey: preview.htmlPath ? `preview/${documentId}/doc.html` : null,
    sheetKeys: preview.sheetPaths.map((_, index) => `preview/${documentId}/sheet-${index + 1}.json`),
    pdfKey: preview.pdfPath && preview.kind !== 'pdf' ? `pdf/${documentId}.pdf` : null
  };
}

function assetsForPreview(
  preview: Awaited<ReturnType<typeof generatePreview>>,
  keys: ReturnType<typeof previewKeys>
): ProcessingAsset[] {
  const assets: ProcessingAsset[] = [
    { key: keys.thumbKey, path: preview.thumbPath, contentType: 'image/webp' },
    { key: keys.manifestKey, path: preview.manifestPath, contentType: 'application/json; charset=utf-8' }
  ];
  if (preview.htmlPath && keys.htmlKey) {
    assets.push({ key: keys.htmlKey, path: preview.htmlPath, contentType: 'text/html; charset=utf-8' });
  }
  for (const [index, sheetPath] of preview.sheetPaths.entries()) {
    assets.push({ key: keys.sheetKeys[index]!, path: sheetPath, contentType: 'application/json; charset=utf-8' });
  }
  if (preview.pdfPath && keys.pdfKey) {
    assets.push({ key: keys.pdfKey, path: preview.pdfPath, contentType: 'application/pdf' });
  }
  return assets;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function main() {
  const config = await loadConfig();
  const client = new SyncClient(config);
  console.log(`[normaldocs] daemon online as ${config.deviceId}`);
  let retryDelay = 2_000;

  for (;;) {
    try {
      const [doc] = await client.claim();
      retryDelay = 2_000;
      if (!doc) {
        await delay(8_000);
        continue;
      }
      await processDocument(client, config, doc);
    } catch (error) {
      console.warn('[normaldocs] polling failed', error instanceof Error ? error.message : error);
      await delay(retryDelay);
      retryDelay = Math.min(30_000, retryDelay * 2);
    }
  }
}

void main().catch((error) => {
  console.error('[normaldocs] fatal', error);
  process.exitCode = 1;
});
