import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('./src/lib/byte-range.ts', import.meta.url), 'utf8');
const output = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
}).outputText;
const { parseByteRange } = await import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`);

assert.deepEqual(parseByteRange('bytes=0-99', 1000), { start: 0, end: 99, length: 100 });
assert.deepEqual(parseByteRange('bytes=900-', 1000), { start: 900, end: 999, length: 100 });
assert.deepEqual(parseByteRange('bytes=-100', 1000), { start: 900, end: 999, length: 100 });
for (const value of ['bytes=-', 'bytes=1000-', 'bytes=4-3', 'bytes=0-1,3-4']) {
  assert.equal(parseByteRange(value, 1000), null, value);
}

console.log('byte-range checks passed');
