import { loadConfig } from './config/index.js';
import { convertToPdf } from './converter/index.js';
import { downloadOriginal } from './document-download/index.js';
import { startLocalServer } from './local-server/index.js';
import { renderPreview } from './preview-renderer/index.js';
import { uploadPreviewSet } from './r2-upload/index.js';
import { SyncClient, type ClaimedDocument } from './sync-client/index.js';
import { extractTextSummary } from './text-extract/index.js';

async function processDocument(client: SyncClient, config: Awaited<ReturnType<typeof loadConfig>>, doc: ClaimedDocument): Promise<void> {
  try {
    const originalPath = await downloadOriginal(config, client, doc);
    const pdfPath = await convertToPdf(config, originalPath, doc.id);
    const preview = await renderPreview(config, pdfPath, doc.id);
    const textSummary = await extractTextSummary(config, pdfPath, doc.id);
    const keys = await uploadPreviewSet(config, doc.id, doc.claimToken, pdfPath, preview.thumbPath, preview.pagePaths);
    await client.confirm({
      documentId: doc.id,
      claimToken: doc.claimToken,
      pageCount: preview.pageCount,
      aspectRatio: preview.aspectRatio,
      r2KeyThumb: keys.thumbKey,
      r2KeyWebPrefix: keys.webPrefix,
      r2KeyPdf: keys.pdfKey,
      blurUpBase64: preview.blurUpBase64,
      textSummary,
      tags: []
    });
    console.log(`[normaldocs] ready ${doc.id} (${preview.pageCount} pages)`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[normaldocs] failed ${doc.id}`, message);
    await client.fail(doc.id, doc.claimToken, message).catch((reportError) => console.error('[normaldocs] fail report failed', reportError));
  }
}

async function catchUp(client: SyncClient, config: Awaited<ReturnType<typeof loadConfig>>): Promise<void> {
  const docs = await client.claim(2);
  for (const doc of docs) await processDocument(client, config, doc);
}

async function main() {
  const config = await loadConfig();
  startLocalServer(config);
  const client = new SyncClient(config);
  console.log(`[normaldocs] daemon online as ${config.deviceId}`);
  let running = false;
  const wake = async () => {
    if (running) return;
    running = true;
    try {
      await catchUp(client, config);
    } finally {
      running = false;
    }
  };
  await wake();
  setInterval(() => void wake(), 30_000);
  for (;;) {
    try {
      await client.listen(() => void wake());
    } catch (error) {
      console.warn('[normaldocs] sync stream reconnecting', error instanceof Error ? error.message : error);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

void main().catch((error) => {
  console.error('[normaldocs] fatal', error);
  process.exitCode = 1;
});
