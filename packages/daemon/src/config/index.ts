import { readFileSync } from 'node:fs';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import dotenv from 'dotenv';
import { runCommand } from './process.js';

export interface DaemonConfig {
  workerOrigin: string;
  daemonSecret: string;
  deviceId: string;
  dataDir: string;
  libreOfficeBin: string;
  localPort: number;
}

function env(name: string, fallback?: string): string {
  const value = process.env[name] || fallback;
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function findWorkspaceRoot(start: string): string {
  let current = path.resolve(start);
  for (;;) {
    const candidate = path.join(current, 'package.json');
    try {
      const text = readFileSync(candidate, 'utf8');
      if (text.includes('"workspaces"') && text.includes('packages/daemon')) return current;
    } catch {
      // Keep walking.
    }
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(start);
    current = parent;
  }
}

function loadEnvFiles(): string {
  const workspaceRoot = findWorkspaceRoot(process.cwd());
  for (const envPath of [path.join(workspaceRoot, '.env'), path.join(process.cwd(), '.env')]) {
    dotenv.config({ path: envPath });
  }
  return workspaceRoot;
}

const workspaceRoot = loadEnvFiles();

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function commandPath(command: string): Promise<string | null> {
  const finder = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const result = await runCommand(finder, [command], 5_000);
    return result.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || null;
  } catch {
    return null;
  }
}

async function resolveLibreOffice(configured: string): Promise<string> {
  if (configured && configured !== 'soffice' && await exists(configured)) return configured;
  const vendor = vendorLibreOfficeBin();
  if (vendor && await exists(vendor)) return vendor;
  const fromPath = await commandPath(configured || 'soffice');
  if (fromPath) return fromPath;
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
        'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe'
      ]
    : ['/usr/bin/soffice', '/usr/local/bin/soffice'];
  for (const candidate of candidates) {
    if (await exists(candidate)) return candidate;
  }
  return configured || 'soffice';
}

function vendorLibreOfficeBin(): string | null {
  if (process.platform !== 'win32') return null;
  return path.resolve(workspaceRoot, 'packages', 'daemon', 'vendor', 'libreoffice', 'win', 'LibreOfficePortable', 'App', 'libreoffice', 'program', 'soffice.exe');
}

async function resolveDeviceId(dataDir: string): Promise<string> {
  const configured = process.env.NORMALDOCS_DEVICE_ID || process.env.NORMALDOCS_DAEMON_DEVICE_ID;
  if (configured && configured.trim()) return configured.trim();
  const deviceFile = path.join(dataDir, 'device-id');
  try {
    const existing = (await readFile(deviceFile, 'utf8')).trim();
    if (/^[A-Za-z0-9_.:-]{6,120}$/.test(existing)) return existing;
  } catch {
    // First launch on this machine.
  }
  const created = `normaldocs-${crypto.randomUUID()}`;
  await writeFile(deviceFile, `${created}\n`, 'utf8');
  return created;
}

export async function loadConfig(): Promise<DaemonConfig> {
  const dataDir = path.resolve(env('NORMALDOCS_DATA_DIR', path.join(workspaceRoot, '.normaldocs-data')));
  await mkdir(dataDir, { recursive: true });
  await mkdir(path.join(dataDir, 'downloads'), { recursive: true });
  await mkdir(path.join(dataDir, 'work'), { recursive: true });
  const libreOfficeBin = await resolveLibreOffice(env('LIBREOFFICE_BIN', 'soffice'));
  return {
    workerOrigin: env('NORMALDOCS_WORKER_ORIGIN', 'https://api.docs.tchirek.top').replace(/\/+$/, ''),
    daemonSecret: env('NORMALDOCS_DAEMON_SECRET'),
    deviceId: await resolveDeviceId(dataDir),
    dataDir,
    libreOfficeBin,
    localPort: Number(process.env.NORMALDOCS_LOCAL_PORT || 8792)
  };
}
