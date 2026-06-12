import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const skipNames = new Set(['node_modules', 'dist', 'release', 'target', '.wrangler', '.git']);
const denyNames = new Set(['.env', '.dev.vars']);
const denyPatterns = [/DEVELOPER-HANDOFF/i, /(^|[\\/])(leak|review|.*review.*\.txt|.*review.*\.md)([\\/]|$)/i, /\.exe$/i, /(^|[\\/])NUL$/i];
const secretPatterns = [
  /sk-[A-Za-z0-9_-]{20,}/,
  /ghp_[A-Za-z0-9_]{20,}/,
  /cloudflare[a-z0-9_ -]*token\s*=/i,
  /secret_access_key\s*=\s*[^<\s]/i,
  /daemon_secret\s*=\s*[^<\s]/i
];

const findings = [];

async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full);
    if (skipNames.has(entry.name)) continue;
    if (denyNames.has(entry.name) || denyPatterns.some((pattern) => pattern.test(rel))) {
      findings.push(`denylisted path: ${rel}`);
      continue;
    }
    if (entry.isDirectory()) {
      await walk(full);
      continue;
    }
    const info = await stat(full);
    if (info.size > 1024 * 1024) continue;
    if (entry.name === '.env.example') continue;
    const text = await readFile(full, 'utf8').catch(() => '');
    for (const pattern of secretPatterns) {
      if (pattern.test(text)) findings.push(`secret-like pattern in ${rel}`);
    }
  }
}

await walk(root);

if (findings.length > 0) {
  console.error(findings.join('\n'));
  process.exit(1);
}

console.log('public safety audit passed');
