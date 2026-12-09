/**
 * The mechanical part of the code rules of docs/ENGINEERING.md § 3, checked over the sources of the
 * packages and the client: file and function sizes, type escapes, stray logging, and exported
 * values that no other file uses. `npm run check:code` (the CI runs it); exits 1 on a finding.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_FILE_LINES = 600;
const MAX_FUNCTION_LINES = 80;

/** The checked sources: what ships (git pathspecs, whose `*` crosses directories). The language files are data, one long literal each. */
const SOURCES = ['packages/*/src/*', 'apps/web/src/*'];
const isData = (file: string) => /\/i18n\/[a-z]{2}\.ts$/.test(file);
/** Every file that may use an export: sources, tests, scripts and the edge functions. */
const USERS = [...SOURCES, 'packages/*/test/*', 'packages/*/scripts/*', 'apps/web/test/*', 'apps/web/scripts/*', 'apps/web/*.ts', 'scripts/*', 'supabase/functions/*'];
/** A package's public surface: its exports are used from outside the repository's word index. */
const isEntry = (file: string) => /\/src\/(index|server)\.ts$|\.d\.ts$/.test(file);

const tracked = (patterns: string[]) =>
  execFileSync('git', ['ls-files', ...patterns], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter((f) => /\.(ts|cjs|mjs)$/.test(f));

const read = (file: string) => readFileSync(resolve(root, file), 'utf8');
const sources = tracked(SOURCES).filter((f) => !isData(f));
const findings: string[] = [];
const report = (file: string, line: number, what: string) => findings.push(`${file}:${line} ${what}`);

/** The files that mention each identifier, for the export check. */
function wordIndex(files: string[]): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>();
  for (const file of files) {
    for (const word of new Set(read(file).match(/[A-Za-z_$][\w$]*/g) ?? [])) {
      const users = index.get(word) ?? new Set<string>();
      users.add(file);
      index.set(word, users);
    }
  }
  return index;
}

/** The name a function is known by, for the report. */
function nameOf(node: ts.FunctionLikeDeclaration): string {
  if (node.name) return node.name.getText();
  if (ts.isConstructorDeclaration(node)) return 'constructor';
  const parent = node.parent;
  return ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) ? parent.name.getText() : '(anonymous)';
}

function checkNode(file: string, src: ts.SourceFile, node: ts.Node): void {
  const line = (n: ts.Node) => src.getLineAndCharacterOfPosition(n.getStart()).line + 1;
  if (ts.isFunctionLike(node) && 'body' in node && node.body) {
    const length = src.getLineAndCharacterOfPosition(node.body.getEnd()).line - src.getLineAndCharacterOfPosition(node.body.getStart()).line + 1;
    if (length > MAX_FUNCTION_LINES) report(file, line(node), `function ${nameOf(node as ts.FunctionLikeDeclaration)} is ${length} lines long (limit ${MAX_FUNCTION_LINES}): split it by responsibility`);
  }
  if (node.kind === ts.SyntaxKind.AnyKeyword) report(file, line(node), 'type `any`');
  if (ts.isAsExpression(node) && ts.isAsExpression(node.expression) && node.expression.type.kind === ts.SyntaxKind.UnknownKeyword) report(file, line(node), '`as unknown as` cast');
  if (ts.isCallExpression(node) && /^console\.(log|debug|info)$/.test(node.expression.getText())) report(file, line(node), `${node.expression.getText()} left in the code`);
  ts.forEachChild(node, (child) => checkNode(file, src, child));
}

/** Exported functions, classes and constants (not types: an exported signature may name them) used by no other file. */
function checkExports(file: string, src: ts.SourceFile, users: Map<string, Set<string>>): void {
  if (isEntry(file)) return;
  for (const statement of src.statements) {
    if (!ts.canHaveModifiers(statement) || !ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    const names = ts.isVariableStatement(statement)
      ? statement.declarationList.declarations.map((d) => d.name.getText())
      : (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name
        ? [statement.name.getText()]
        : [];
    for (const name of names) {
      const elsewhere = [...(users.get(name) ?? [])].some((user) => user !== file);
      if (!elsewhere) report(file, src.getLineAndCharacterOfPosition(statement.getStart()).line + 1, `export ${name} has no user outside its file: drop the export, or the code if nothing uses it`);
    }
  }
}

const users = wordIndex(tracked(USERS));
for (const file of sources) {
  const text = read(file);
  const lines = text.split('\n').length - 1;
  if (lines > MAX_FILE_LINES) report(file, 1, `file is ${lines} lines long (limit ${MAX_FILE_LINES}): split it by responsibility`);
  for (const [i, lineText] of text.split('\n').entries()) if (/@ts-(ignore|expect-error|nocheck)/.test(lineText)) report(file, i + 1, 'TypeScript check switched off');
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true);
  checkNode(file, src, src);
  checkExports(file, src, users);
}

for (const finding of findings.sort()) console.error(finding);
console.error(findings.length ? `check:code: ${findings.length} finding(s) in ${sources.length} files` : `check:code: ${sources.length} files clean`);
process.exit(findings.length ? 1 : 0);
