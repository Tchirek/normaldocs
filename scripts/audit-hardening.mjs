import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const findings = [];
const patterns = [
  { pattern: new RegExp('PRAGMA\\s+table_info', 'i'), message: 'runtime schema introspection' },
  { pattern: new RegExp('ALTER\\s+TABLE', 'i'), message: 'runtime DDL' },
  { pattern: new RegExp('as\\s+unknown\\s+as', 'g'), message: 'double assertion' },
  { pattern: new RegExp('includes\\([^)]*origin|startsWith\\([^)]*origin', 'i'), message: 'loose origin matching' }
];

async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.wrangler'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full);
      continue;
    }
    if (!/\.(ts|tsx|js|mjs|sql|toml|json)$/.test(entry.name)) continue;
    if (path.relative(root, full) === path.join('scripts', 'audit-hardening.mjs')) continue;
    const relative = path.relative(root, full);
    const text = await readFile(full, 'utf8').catch(() => '');
    for (const check of patterns) {
      if (check.message === 'runtime DDL' && relative.startsWith(path.join('packages', 'worker', 'migrations'))) continue;
      if (check.pattern.test(text)) findings.push(`${path.relative(root, full)}: ${check.message}`);
    }
  }
}

await walk(root);

const previewSource = await readFile(path.join(root, 'packages/frontend/src/features/lightbox/DocumentPreview.tsx'), 'utf8');
const previewStyles = await readFile(path.join(root, 'packages/frontend/src/style.css'), 'utf8');
if (!previewSource.includes('pdf-preview-snapshot')) findings.push('document preview: warm first-page snapshot missing');
if (!previewStyles.includes('.pdf-preview-shell.is-ready .paper-page.page-enter')) findings.push('document preview: page animation is not gated on reveal');
if (previewStyles.includes('.pdf-page-loading') || previewStyles.includes('.sheet-loading')) findings.push('document preview: redundant loading state restored');

if (findings.length > 0) {
  console.error(findings.join('\n'));
  process.exit(1);
}

console.log('hardening audit passed');
