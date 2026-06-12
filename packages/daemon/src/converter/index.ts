import { mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { DaemonConfig } from '../config/index.js';
import { runCommand } from '../config/process.js';

export async function convertToPdf(config: DaemonConfig, inputPath: string, documentId: string): Promise<string> {
  if (inputPath.toLowerCase().endsWith('.pdf')) return inputPath;
  const outputDir = path.join(config.dataDir, 'work', documentId, 'pdf');
  await mkdir(outputDir, { recursive: true });
  await runCommand(config.libreOfficeBin, [
    '--headless',
    '--nologo',
    '--nofirststartwizard',
    '--convert-to',
    'pdf',
    '--outdir',
    outputDir,
    inputPath
  ], 180_000);
  const files = await readdir(outputDir);
  const pdf = files.find((file) => file.toLowerCase().endsWith('.pdf'));
  if (!pdf) throw new Error('pdf_conversion_output_missing');
  return path.join(outputDir, pdf);
}
