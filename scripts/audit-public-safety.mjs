import { readdir, readFile, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const root = process.cwd();
const execFileAsync = promisify(execFile);
const skipNames = new Set(['node_modules', 'dist', 'release', 'target', '.wrangler', '.git']);
const denyNames = new Set(['.env', '.dev.vars']);
const publicMarkdown = new Set([
  'CONTRIBUTING.md',
  'README.md',
  'SECURITY.md',
  'docs/ARCHITECTURE.md',
  'packages/daemon/vendor/libreoffice/README.md'
]);
const denyPatterns = [
  /DEVELOPER-HANDOFF/i,
  /(^|[\\/])(leak|review|.*review.*\.txt|.*review.*\.md)([\\/]|$)/i,
  /(^|[\\/])packages[\\/]daemon[\\/]private([\\/]|$)/i,
  /(^|[\\/])normaldocs-daemon\.config\.json$/i,
  /wrangler\.production\.toml$/i,
  /\.exe$/i,
  /(^|[\\/])NUL$/i
];
const secretPatterns = [
  /sk-[A-Za-z0-9_-]{20,}/,
  /ghp_[A-Za-z0-9_]{20,}/,
  /cloudflare[a-z0-9_ -]*token\s*=/i,
  /secret_access_key\s*=\s*[^<\s]/i,
  /daemon_secret\s*=\s*[^<\s]/i
];

function inspectText(rel, text) {
  for (const pattern of secretPatterns) {
    if (pattern.test(text)) findings.push(`secret-like pattern in ${rel}`);
  }
  if (/wrangler(?:\.production)?\.toml$/i.test(rel)) {
    const identifiers = text.match(/\b(?:database_id|id)\s*=\s*"([a-f0-9]{32})"/gi) || [];
    for (const identifier of identifiers) {
      const value = identifier.match(/[a-f0-9]{32}/i)?.[0] || '';
      if (value && !/^0+$/.test(value)) findings.push(`live Cloudflare identifier in ${rel}`);
    }
  }
}

const findings = [];

function inspectPath(rel) {
  const normalized = rel.replaceAll('\\', '/');
  if (/\.mdx?$/i.test(normalized) && !publicMarkdown.has(normalized)) {
    findings.push(`unapproved markdown: ${rel}`);
  }
  if (/\.txt$/i.test(normalized)) findings.push(`unapproved text file: ${rel}`);
}

async function trackedFiles() {
  try {
    const { stdout } = await execFileAsync('git', ['ls-files'], { cwd: root });
    return stdout.split(/\r?\n/).filter(Boolean);
  } catch {
    return null;
  }
}

async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full);
    if (skipNames.has(entry.name)) continue;
    if (denyNames.has(entry.name) || denyPatterns.some((pattern) => pattern.test(rel))) {
      findings.push(`denylisted path: ${rel}`);
      continue;
    }
    inspectPath(rel);
    if (entry.isDirectory()) {
      await walk(full);
      continue;
    }
    const info = await stat(full);
    if (info.size > 1024 * 1024) continue;
    if (entry.name === '.env.example') continue;
    const text = await readFile(full, 'utf8').catch(() => '');
    inspectText(rel, text);
  }
}

const tracked = await trackedFiles();
if (tracked) {
  for (const rel of tracked) {
    const full = path.join(root, rel);
    const entry = { name: path.basename(rel) };
    if (skipNames.has(entry.name)) continue;
    if (denyNames.has(entry.name) || denyPatterns.some((pattern) => pattern.test(rel))) {
      findings.push(`denylisted path: ${rel}`);
      continue;
    }
    inspectPath(rel);
    const info = await stat(full).catch(() => null);
    if (!info || info.size > 1024 * 1024 || entry.name === '.env.example') continue;
    const text = await readFile(full, 'utf8').catch(() => '');
    inspectText(rel, text);
  }
} else {
  await walk(root);
}

if (findings.length > 0) {
  console.error(findings.join('\n'));
  process.exit(1);
}

console.log('public safety audit passed');
