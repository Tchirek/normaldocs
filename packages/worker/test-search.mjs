import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('./src/lib/search.ts', import.meta.url), 'utf8');
const output = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
}).outputText;
const { searchParts, ftsPrefixQuery } = await import(
  `data:text/javascript;base64,${Buffer.from(output).toString('base64')}`
);

assert.deepEqual(searchParts('  Final_report.PDF  2026  '), ['final_report.pdf', '2026']);
assert.deepEqual(searchParts('四川 师范大学（资料）'), ['四川', '师范大学', '资料']);
assert.deepEqual(searchParts('a b c d e f g h i'), ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
assert.equal(ftsPrefixQuery(['annual', 'report']), '"annual"* AND "report"*');

console.log('search checks passed');
