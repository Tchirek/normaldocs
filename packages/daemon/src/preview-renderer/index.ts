import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { DaemonConfig } from '../config/index.js';
import { tool } from '../config/index.js';
import { runCommand } from '../config/process.js';

export interface PreviewResult {
  pageCount: number;
  aspectRatio: number;
  thumbPath: string;
  pagePaths: string[];
  blurUpBase64: string;
}

export async function renderPreview(config: DaemonConfig, pdfPath: string, documentId: string): Promise<PreviewResult> {
  const workDir = path.join(config.dataDir, 'work', documentId, 'preview');
  await rm(workDir, { recursive: true, force: true });
  await mkdir(workDir, { recursive: true });
  const info = await runCommand(tool(config, 'pdfinfo'), [pdfPath], 30_000);
  const pageCount = Number(info.stdout.match(/^Pages:\s+(\d+)/m)?.[1] || 1);
  const prefix = path.join(workDir, 'page');
  await runCommand(tool(config, 'pdftoppm'), ['-r', '144', '-webp', pdfPath, prefix], 180_000);
  const pagePaths = (await readdir(workDir))
    .filter((file) => file.toLowerCase().endsWith('.webp'))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((file) => path.join(workDir, file));
  if (pagePaths.length === 0) throw new Error('preview_pages_missing');

  const first = pagePaths[0]!;
  const metadata = await sharp(first).metadata();
  const aspectRatio = metadata.width && metadata.height ? metadata.width / metadata.height : 210 / 297;
  const thumbPath = path.join(workDir, 'thumb.webp');
  await sharp(first).resize({ width: 900, withoutEnlargement: true }).webp({ quality: 82 }).toFile(thumbPath);
  const blur = await sharp(first).resize({ width: 20, height: 20, fit: 'inside' }).webp({ quality: 28 }).toBuffer();
  return {
    pageCount: pageCount || pagePaths.length,
    aspectRatio,
    thumbPath,
    pagePaths,
    blurUpBase64: `data:image/webp;base64,${blur.toString('base64')}`
  };
}
