import 'dotenv/config';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

export interface DaemonConfig {
  workerOrigin: string;
  daemonSecret: string;
  deviceId: string;
  dataDir: string;
  libreOfficeBin: string;
  popplerBinDir: string;
  r2AccountId: string;
  r2BucketName: string;
  r2AccessKeyId: string;
  r2SecretAccessKey: string;
  localPort: number;
}

function env(name: string, fallback?: string): string {
  const value = process.env[name] || fallback;
  if (!value) throw new Error(`${name} is required`);
  return value;
}

export async function loadConfig(): Promise<DaemonConfig> {
  const dataDir = path.resolve(env('NORMALDOCS_DATA_DIR', path.join(process.cwd(), '.normaldocs-data')));
  await mkdir(dataDir, { recursive: true });
  await mkdir(path.join(dataDir, 'downloads'), { recursive: true });
  await mkdir(path.join(dataDir, 'work'), { recursive: true });
  return {
    workerOrigin: env('NORMALDOCS_WORKER_ORIGIN', 'https://api.docs.tchirek.top').replace(/\/+$/, ''),
    daemonSecret: env('NORMALDOCS_DAEMON_SECRET'),
    deviceId: env('NORMALDOCS_DEVICE_ID', `normaldocs-${crypto.randomUUID()}`),
    dataDir,
    libreOfficeBin: env('LIBREOFFICE_BIN', 'soffice'),
    popplerBinDir: env('POPPLER_BIN_DIR', ''),
    r2AccountId: env('NORMALDOCS_R2_ACCOUNT_ID'),
    r2BucketName: env('NORMALDOCS_R2_BUCKET_NAME', 'normaldocs'),
    r2AccessKeyId: env('NORMALDOCS_R2_ACCESS_KEY_ID'),
    r2SecretAccessKey: env('NORMALDOCS_R2_SECRET_ACCESS_KEY'),
    localPort: Number(process.env.NORMALDOCS_LOCAL_PORT || 8792)
  };
}

export function tool(config: DaemonConfig, executable: string): string {
  return config.popplerBinDir ? path.join(config.popplerBinDir, executable) : executable;
}
