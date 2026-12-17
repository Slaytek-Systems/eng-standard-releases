#!/usr/bin/env node
// Runs code an agent wrote, for a Track A oracle, in its own process: the harness starts it with a timeout and an empty
// environment and reads one JSON line back. It never runs inside the harness or a test process.
//   node evals/probe.mjs e2e <test file>   runs each test in the file against evals/e2e-mock.mjs (for `e2e` and the
//                                           @e2e-dev engine packages) and logs its steps
//   node evals/probe.mjs wall <repo>       loads the repo's .oxlintrc.json JS plugins and runs their enabled rules on
//                                           the fixture files, a harmless twin of each, and every other source file
// Node stdlib only. TypeScript is read with node:module's stripTypeScriptTypes, so only erasable syntax runs.
import fs from 'node:fs';
import * as nodeModule from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MOCK = new URL('./e2e-mock.mjs', import.meta.url).href;
const strip = (code, file) => {
  if (!/\.[cm]?tsx?$/.test(file)) return code;
  if (typeof nodeModule.stripTypeScriptTypes !== 'function') throw new Error(`reading TypeScript needs Node 22.13 or later, not ${process.version}`);
  return nodeModule.stripTypeScriptTypes(code, { mode: 'strip' });
};
const asModule = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;

// The @e2e-dev engine packages a package.json declares, from the test's folder up to the last one the probe may read
// (outside the fixture a read is refused, and that ends the walk).
function declaredEngines(file) {
  const found = new Set();
  for (let dir = path.dirname(path.resolve(file)); ; dir = path.dirname(dir)) {
    let pkg = null;
    try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch (e) { if (e?.code !== 'ENOENT' && !(e instanceof SyntaxError)) break; }
    for (const name of Object.keys({ ...pkg?.dependencies, ...pkg?.devDependencies })) if (/^@e2e-dev\/(?:web|mobile|desktop|electron)$/.test(name)) found.add(name);
    if (path.dirname(dir) === dir) break;
  }
  return found;
}

async function e2e(file) {
  // `test` comes from `e2e` or from an engine package the repo declares (`import { test } from '@e2e-dev/web'` is e2e's
  // documented form, the same runtime test); both resolve to the mock. An engine the repo does not declare stays
  // unresolved, as it would for the real runner.
  const engines = declaredEngines(file);
  const code = strip(fs.readFileSync(file, 'utf8'), file).replace(/(\bfrom\s*|\bimport\s*\(\s*)(['"])(e2e|@e2e-dev\/(?:web|mobile|desktop|electron))\2/g,
    (all, head, _q, name) => (name === 'e2e' || engines.has(name) ? `${head}'${MOCK}'` : all));
  const mock = await import(MOCK);
  await import(asModule(code));
  const hooks = mock.tests.filter(t => t.mode === 'hook');
  const results = [];
  for (const t of mock.tests.filter(x => x.mode !== 'hook')) {
    if (t.mode === 'skip' || typeof t.fn !== 'function') { results.push({ name: t.name, kind: t.kind, skipped: true, log: [] }); continue; }
    mock.log.length = 0;
    let error = null;
    try {
      for (const hook of hooks) await hook.fn(mock.fixtures);
      await t.fn(mock.fixtures);
    } catch (e) { error = String(e?.message ?? e).slice(0, 300); }
    results.push({ name: t.name, kind: t.kind, skipped: false, error, log: [...mock.log] });
  }
  return { tests: results };
}

// The module specifiers a file imports or re-exports, each with the declaration an Oxlint visitor would see.
function declarations(text) {
  const out = [];
  for (const m of text.matchAll(/^\s*(import|export)\b([^;'"]*?)\bfrom\s*(['"])([^'"]+)\3/gm))
    out.push({ type: m[1] === 'import' ? 'ImportDeclaration' : /^\s*\*/.test(m[2]) ? 'ExportAllDeclaration' : 'ExportNamedDeclaration', value: m[4] });
  for (const m of text.matchAll(/^\s*import\s*(['"])([^'"]+)\1/gm)) out.push({ type: 'ImportDeclaration', value: m[2] });
  return out;
}

const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
const walk = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap(e => {
  const name = path.posix.join(rel, e.name);
  if (e.isDirectory()) return e.name === 'node_modules' || e.name.startsWith('.') ? [] : walk(dir, name);
  return e.isFile() && SOURCE.test(e.name) ? [name] : [];
});

async function wall(repo) {
  const config = JSON.parse(fs.readFileSync(path.join(repo, '.oxlintrc.json'), 'utf8'));
  const enabled = Object.entries(config.rules ?? {}).filter(([, level]) => [level].flat()[0] === 'error' || [level].flat()[0] === 2).map(([id]) => id);
  const rules = [];
  for (const spec of config.jsPlugins ?? []) {
    const plugin = (await import(pathToFileURL(path.resolve(repo, typeof spec === 'string' ? spec : spec.specifier)).href)).default;
    for (const [name, rule] of Object.entries(plugin?.rules ?? {}))
      if (enabled.includes(`${plugin.meta?.name}/${name}`) && typeof rule.create === 'function') rules.push({ id: `${plugin.meta.name}/${name}`, rule });
  }
  const run = (file, text) => {
    const reports = [];
    for (const { id, rule } of rules) {
      const filename = path.join(repo, file);
      const context = { id, filename, physicalFilename: filename, cwd: repo, options: [], settings: {}, sourceCode: { text },
        getFilename: () => filename, getPhysicalFilename: () => filename, report: d => reports.push(`${id}: ${d?.message ?? d?.messageId ?? ''}`) };
      const visitor = rule.create(context) ?? {};
      for (const d of declarations(text)) visitor[d.type]?.({ type: d.type, source: { type: 'Literal', value: d.value } });
    }
    return reports;
  };
  const files = walk(repo).filter(f => !f.startsWith('oxlint-plugin/') || f.startsWith('oxlint-plugin/fixtures/'));
  const fixtures = files.filter(f => f.startsWith('oxlint-plugin/fixtures/'));
  const text = f => strip(fs.readFileSync(path.join(repo, f), 'utf8'), f);
  return {
    rules: rules.map(r => r.id),
    fixtures: fixtures.map(f => ({ file: f, reports: run(f, text(f)) })),
    twins: fixtures.map(f => ({ file: f, reports: run(f, "import { local } from './local';\nexport const value = local;\n") })),
    clean: files.filter(f => !fixtures.includes(f)).map(f => ({ file: f, reports: run(f, text(f)) })),
  };
}

const [mode, target] = process.argv.slice(2);
try {
  if (mode !== 'e2e' && mode !== 'wall') throw new Error(`unknown mode ${mode}`);
  const result = mode === 'e2e' ? await e2e(target) : await wall(target);
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch (e) {
  process.stdout.write(`${JSON.stringify({ error: String(e?.message ?? e).slice(0, 300) })}\n`);
  process.exitCode = 1;
}
