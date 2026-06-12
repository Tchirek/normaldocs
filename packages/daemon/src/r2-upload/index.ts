import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { DaemonConfig } from '../config/index.js';

function client(config: DaemonConfig): S3Client {
  return new S3Client({
    region: 'auto',
    endpoint: `https://${config.r2AccountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: config.r2AccessKeyId,
      secretAccessKey: config.r2SecretAccessKey
    }
  });
}

export async function uploadFile(config: DaemonConfig, key: string, filePath: string, contentType: string): Promise<string> {
  const size = await stat(filePath);
  await client(config).send(new PutObjectCommand({
    Bucket: config.r2BucketName,
    Key: key,
    Body: createReadStream(filePath),
    ContentLength: size.size,
    ContentType: contentType
  }));
  return key;
}

export async function uploadPreviewSet(config: DaemonConfig, documentId: string, pdfPath: string, thumbPath: string, pagePaths: string[]) {
  const thumbKey = `thumb/${documentId}.webp`;
  const webPrefix = `web/${documentId}`;
  await uploadFile(config, thumbKey, thumbPath, 'image/webp');
  await Promise.all(pagePaths.map((pagePath, index) => uploadFile(config, `${webPrefix}/page-${index + 1}.webp`, pagePath, 'image/webp')));
  const pdfKey = `pdf/${documentId}.pdf`;
  await uploadFile(config, pdfKey, pdfPath, 'application/pdf');
  return { thumbKey, webPrefix, pdfKey };
}

export function keyBasename(key: string): string {
  return path.basename(key);
}
