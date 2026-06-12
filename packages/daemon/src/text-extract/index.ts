import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import type { DaemonConfig } from '../config/index.js';
import { tool } from '../config/index.js';
import { runCommand } from '../config/process.js';

export async function extractTextSummary(config: DaemonConfig, pdfPath: string, documentId: string): Promise<string> {
  const out = path.join(config.dataDir, 'work', documentId, 'summary.txt');
  await rm(out, { force: true });
  try {
    await runCommand(tool(config, 'pdftotext'), ['-l', '5', '-layout', pdfPath, out], 60_000);
    const text = await readFile(out, 'utf8');
    return text.replace(/\s+/g, ' ').trim().slice(0, 20_000);
  } catch {
    return '';
  }
}
