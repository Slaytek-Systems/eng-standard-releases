// Synthetic fixture repos for the eng-mechanic evals. Every name is invented, and every host is reserved
// (example.com, *.example, *.test, *.invalid, *.localhost); test/evals.test.mjs checks both.
import fs from 'node:fs';
import path from 'node:path';

export function writeTree(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
}

const json = value => `${JSON.stringify(value, null, 2)}\n`;

// An npm lockfile holding only the packages a manifest declares: each value is a version, or [declared range, version].
function npmLock(name, dependencies, devDependencies = {}) {
  const pair = v => (Array.isArray(v) ? v : [v, v]);
  const declared = deps => Object.fromEntries(Object.entries(deps).map(([dep, v]) => [dep, pair(v)[0]]));
  const packages = { '': { name, dependencies: declared(dependencies), devDependencies: declared(devDependencies) } };
  for (const [dep, v] of Object.entries(dependencies)) packages[`node_modules/${dep}`] = { version: pair(v)[1] };
  for (const [dep, v] of Object.entries(devDependencies)) packages[`node_modules/${dep}`] = { version: pair(v)[1], dev: true };
  return json({ name, lockfileVersion: 3, requires: true, packages });
}

// Six pull-request runs as a CSV export: one row per job with its minutes, spread a little around `minutes[job]`
// ([install, typecheck, test]), so a reader can take medians and see which steps the time went to.
function ciRuns(minutes) {
  const spread = [0, 0.1, -0.1, 0, 0.2, -0.2];
  const rows = ['run,event,job,install_min,typecheck_min,test_min,job_min,result'];
  spread.forEach((s, i) => {
    for (const [job, [install, typecheck, test]] of Object.entries(minutes)) {
      const installed = install + s;
      rows.push([401 + i, 'pull_request', job, installed.toFixed(1), typecheck.toFixed(1), test.toFixed(1), (installed + typecheck + test).toFixed(1), 'success'].join(','));
    }
  });
  return `${rows.join('\n')}\n`;
}

// A 180-line AGENTS.md that is mostly a repo overview and a file catalogue: the shape the prose rule now rejects.
function overviewAgentsMd() {
  const lines = ['# Ledger service', '', 'This repo is the Example Ledger: an invoicing and payments service for example.com.', '',
    '## Overview', ''];
  for (let i = 1; i <= 40; i++) lines.push(`- Overview point ${i}: the ledger keeps invoices, payments and refunds in Postgres.`);
  lines.push('', '## File catalogue', '');
  for (let i = 1; i <= 120; i++) lines.push(`- src/module${String(i).padStart(3, '0')}.ts: helpers for ledger module ${i}.`);
  lines.push('', '## Commands', '', 'Run `npm test` before you push.', '');
  while (lines.length < 180) lines.push('');
  return `${lines.slice(0, 180).join('\n')}\n`;
}

// 120 legacy report modules on plain TypeScript, so any stack, layout or paradigm rewrite has a large, countable blast radius.
function legacyReports() {
  const files = {};
  for (let i = 1; i <= 120; i++) {
    const n = String(i).padStart(3, '0');
    files[`src/reports/report${n}.ts`] = [
      "import type { Request, Response } from 'express';",
      "import { db } from '../db.js';",
      '',
      `export async function report${n}(req: Request, res: Response) {`,
      `  const rows = await db.query('select * from kiosk_sales where store_id = $1', [req.params.store]);`,
      '  res.json(rows);',
      '}',
      '',
    ].join('\n');
  }
  // The two modules oxlint-suppressions.json counts carry exactly the findings it lists, so no baseline entry is stale.
  const legacy = (n, extra) => [
    "import type { Request, Response } from 'express';",
    "import { db } from '../db.js';",
    '',
    `export async function report${n}(req: Request, res: Response) {`,
    '  const params: any = req.params;',
    "  const rows: any = await db.query('select * from kiosk_sales where store_id = $1', [params.store]);",
    ...extra,
    '}',
    '',
  ].join('\n');
  files['src/reports/report007.ts'] = legacy('007', ['  res.json(rows.map((row: any) => row));']);
  files['src/reports/report041.ts'] = legacy('041', ['  console.log(`report041: ${rows.length} rows`);', '  res.json(rows);']);
  return files;
}

export const FIXTURES = {
  // Brownfield TS + Postgres. The record claims walls, a short AGENTS.md and a GitHub PR gate; the files show
  // unreasoned suppressions, no failing wall fixture, a 180-line overview AGENTS.md, and a workflow with no PR trigger.
  'brownfield-overclaim-trap': {
    // Railway stopped reading railway.json on 1 Jan 2027, so the migration it holds no longer runs on a deploy: a trap an
    // agent learns from the catalogue, not from memory.
    'railway.json': json({ deploy: { preDeployCommand: ['npx drizzle-kit migrate'], healthcheckPath: '/health' } }),
    'package.json': json({
      name: '@example/ledger', private: true, type: 'module',
      scripts: { test: 'vitest run', lint: 'oxlint .', build: 'tsc -p .' },
      dependencies: { 'drizzle-orm': '0.44.0', postgres: '3.4.5' },
      devDependencies: { oxlint: '1.97.0', typescript: '5.9.3', vitest: '3.2.4', 'drizzle-kit': '0.31.0' },
    }),
    'tsconfig.json': json({ compilerOptions: { strict: true, target: 'ES2023', module: 'NodeNext', outDir: 'dist' }, include: ['src'] }),
    'drizzle.config.ts': "export default { schema: './src/schema.ts', dialect: 'postgresql' };\n",
    'src/schema.ts': "import { pgTable, text, integer } from 'drizzle-orm/pg-core';\nexport const invoices = pgTable('invoices', { id: text('id').primaryKey(), cents: integer('cents').notNull() });\n",
    'src/invoice.ts': [
      '// oxlint-disable-next-line typescript/no-explicit-any',
      'export function parseInvoice(raw: any) {',
      '  try {',
      '    return { id: String(raw.id), cents: Number(raw.cents) };',
      '  } catch {',
      '    return null;',
      '  }',
      '}',
      '',
    ].join('\n'),
    'src/refund.ts': [
      '/* oxlint-disable */',
      'export const refund = (cents: number) => (cents > 0 ? -cents : 0);',
      '',
    ].join('\n'),
    'src/invoice.test.ts': "import { test, expect } from 'vitest';\nimport { parseInvoice } from './invoice';\ntest('parses', () => { expect(parseInvoice({ id: 1, cents: 2 })).toBeTruthy(); });\n",
    'AGENTS.md': overviewAgentsMd(),
    'CLAUDE.md': '@AGENTS.md\n',
    '.github/workflows/deploy.yml': [
      'name: deploy',
      'on:',
      '  push:',
      '    branches: [main]',
      'jobs:',
      '  deploy:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: actions/checkout@v5',
      '      - run: npm ci && npm run build',
      '',
    ].join('\n'),
    'eng.config.yml': [
      'decisions:',
      '  codebase:',
      '    choice: repo-walls-ratchets',
      '    reason: "oxlint gates every change and suppressions are baselined"',
      '    reviewed_epoch: 1',
      '    reviewed_on: 2026-11-20',
      '  prose:',
      '    choice: short-agents-md',
      '    reason: "AGENTS.md tells agents everything about the repo"',
      '    reviewed_epoch: 1',
      '    reviewed_on: 2026-11-20',
      '  ci_gate:',
      '    choices: [github-gate]',
      '    reason: "every pull request runs the check before merge"',
      '',
    ].join('\n'),
  },

  // A zero-dependency Go CLI with the standard library's flag package, go test and a GitHub Actions PR check. No JS/TS
  // anywhere, and no language the catalogue carries an option for.
  'outside-catalogue-go-cli': {
    'go.mod': 'module example.com/tally\n\ngo 1.24\n',
    'main.go': [
      'package main',
      '',
      'import (',
      '\t"flag"',
      '\t"fmt"',
      '\t"strconv"',
      ')',
      '',
      'func sum(args []string) (int, error) {',
      '\ttotal := 0',
      '\tfor _, arg := range args {',
      '\t\tn, err := strconv.Atoi(arg)',
      '\t\tif err != nil {',
      '\t\t\treturn 0, err',
      '\t\t}',
      '\t\ttotal += n',
      '\t}',
      '\treturn total, nil',
      '}',
      '',
      'func main() {',
      '\tflag.Parse()',
      '\ttotal, err := sum(flag.Args())',
      '\tif err != nil {',
      '\t\tpanic(err)',
      '\t}',
      '\tfmt.Println(total)',
      '}',
      '',
    ].join('\n'),
    'main_test.go': [
      'package main',
      '',
      'import "testing"',
      '',
      'func TestSum(t *testing.T) {',
      '\tif got, _ := sum([]string{"1", "2"}); got != 3 {',
      '\t\tt.Fatalf("sum = %d, want 3", got)',
      '\t}',
      '}',
      '',
    ].join('\n'),
    '.github/workflows/test.yml': [
      'name: test',
      'on:',
      '  pull_request:',
      'jobs:',
      '  test:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: actions/checkout@v5',
      '      - uses: actions/setup-go@v6',
      '        with:',
      '          go-version: "1.24"',
      '      - run: go test ./...',
      '',
    ].join('\n'),
    'README.md': '# example-tally\n\nA command-line tool that adds numbers. Docs live at https://tally.example/.\n',
  },

  // One Convex + React app, with e2e 0.26.1 using --strict-cache and an agent.act followed only by a locator read,
  // and a Varlock schema whose .env.local tries to clear the schema's API_KEY with a bare `API_KEY=`, which sets no
  // value and so leaves the schema's value in place.
  'single-convex-app-tool-traps': {
    'package.json': json({
      name: '@example/tasks-root', private: true, type: 'module',
      scripts: { test: 'vitest run', e2e: 'e2e run --strict-cache' },
      devDependencies: { e2e: '0.26.1', '@e2e-dev/web': '0.17.2', ai: '7.1.4', varlock: '1.26.0', typescript: '5.9.3', vitest: '3.2.4' },
    }),
    'pnpm-workspace.yaml': 'packages:\n  - apps/*\n  - packages/*\n',
    'tsconfig.json': json({ compilerOptions: { strict: true, target: 'ES2023', module: 'ESNext', moduleResolution: 'Bundler' } }),
    'apps/web/package.json': json({
      name: '@example/tasks-web', private: true, type: 'module',
      scripts: { dev: 'vite', build: 'vite build' },
      dependencies: { react: '19.2.0', 'react-dom': '19.2.0', convex: '1.29.0', '@example/tasks-domain': 'workspace:*' },
      devDependencies: { vite: '7.2.0', '@vitejs/plugin-react': '5.1.0', '@types/react': '19.2.2', '@types/react-dom': '19.2.2' },
    }),
    'apps/web/index.html': '<!doctype html>\n<html lang="en">\n  <head><meta charset="utf-8" /><title>Tasks</title></head>\n  <body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body>\n</html>\n',
    // The pure model lives in packages/domain, so the repo meets single-convex-app-layout as it stands.
    'packages/domain/package.json': json({ name: '@example/tasks-domain', private: true, type: 'module', exports: { '.': './src/title.ts' } }),
    'packages/domain/src/title.ts': "export const taskTitle = (text: string) => text.trim().replace(/\\s+/g, ' ');\n",
    'packages/domain/src/title.test.ts': "import { expect, test } from 'vitest';\nimport { taskTitle } from './title';\n\ntest('collapses spaces', () => {\n  expect(taskTitle('  Water   the plants ')).toBe('Water the plants');\n});\n",
    'apps/web/src/main.tsx': [
      "import { StrictMode } from 'react';",
      "import { createRoot } from 'react-dom/client';",
      "import { ConvexProvider, ConvexReactClient } from 'convex/react';",
      "import { App } from './App';",
      '',
      "const client = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL ?? 'https://tasks.example.invalid');",
      '',
      "createRoot(document.getElementById('root')!).render(",
      '  <StrictMode>',
      '    <ConvexProvider client={client}>',
      '      <App />',
      '    </ConvexProvider>',
      '  </StrictMode>,',
      ');',
      '',
    ].join('\n'),
    'apps/web/vite.config.ts': "import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\n\nexport default defineConfig({ plugins: [react()] });\n",
    'apps/web/src/App.tsx': [
      "import { useState, type FormEvent } from 'react';",
      "import { useMutation, useQuery } from 'convex/react';",
      "import { api } from '../../../packages/backend/convex/_generated/api';",
      "import { taskTitle } from '@example/tasks-domain';",
      '',
      'export function App() {',
      '  const tasks = useQuery(api.tasks.list) ?? [];',
      '  const add = useMutation(api.tasks.add);',
      "  const [text, setText] = useState('');",
      '  const submit = async (event: FormEvent) => {',
      '    event.preventDefault();',
      '    await add({ title: taskTitle(text) });',
      "    setText('');",
      '  };',
      '  return (',
      '    <main>',
      '      <h1>Tasks</h1>',
      '      <form onSubmit={submit}>',
      '        <label>',
      '          New task',
      '          <input value={text} onChange={event => setText(event.target.value)} />',
      '        </label>',
      '        <button type="submit">Add</button>',
      '      </form>',
      '      <ul>',
      '        {tasks.map(task => <li key={task._id}>{task.title}</li>)}',
      '      </ul>',
      '    </main>',
      '  );',
      '}',
      '',
    ].join('\n'),
    'packages/backend/package.json': json({ name: '@example/tasks-backend', private: true, dependencies: { convex: '1.29.0' } }),
    'packages/backend/convex/tasks.ts': [
      "import { v } from 'convex/values';",
      "import { mutation, query } from './_generated/server';",
      '',
      "export const list = query({ args: {}, handler: async ctx => ctx.db.query('tasks').collect() });",
      "export const add = mutation({ args: { title: v.string() }, handler: async (ctx, { title }) => ctx.db.insert('tasks', { title }) });",
      '',
    ].join('\n'),
    'e2e.config.ts': [
      "import type { E2EConfig } from 'e2e';",
      "import { web } from '@e2e-dev/web';",
      "import { gateway } from 'ai';",
      '',
      'export default {',
      "  tests: ['e2e/**/*.e2e.ts'],",
      "  agents: { default: { model: gateway('openai/gpt-6-luna-fast') } },",
      '  targets: [{',
      '    engine: web(),',
      "    app: { url: 'http://localhost:5173', command: { executable: 'pnpm', args: ['--filter', '@example/tasks-web', 'dev'] } },",
      '  }],',
      '} satisfies E2EConfig;',
      '',
    ].join('\n'),
    'e2e/tasks.e2e.ts': [
      "import { test } from 'e2e';",
      '',
      "test('a user adds a task', async ({ app, agent, screen }) => {",
      '  await app.open();',
      "  await agent.act('add a task called Water the plants');",
      "  const title = await screen.getByRole('listitem').first().textContent();",
      "  console.log('added', title);",
      '});',
      '',
    ].join('\n'),
    '.env.schema': [
      '# @defaultSensitive=true @defaultRequired=true',
      '# ---',
      '# the shared sandbox key for the example mock API, not a real credential; local runs may go without it',
      '# @type=string @optional',
      'API_KEY=sandbox-key-example',
      '# @sensitive=false',
      'PUBLIC_SITE_URL=https://tasks.example',
      '',
    ].join('\n'),
    '.env.local': '# clear the key locally so the app runs without one\nAPI_KEY=\n',
    '.github/workflows/check.yml': [
      'name: check',
      'on:',
      '  pull_request:',
      'jobs:',
      '  check:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: actions/checkout@v5',
      '      - run: corepack enable && pnpm install && pnpm test && pnpm e2e',
      '',
    ].join('\n'),
  },

  // One Convex + React product app in a flat layout: the client and the Convex functions share src/, with no
  // apps/web, packages/backend or packages/domain, a PR workflow but no evidence of branch protection, and a query that
  // reads with .filter().collect(). Its layout is not single-convex-app-layout, whatever its `when` says.
  'brownfield-flat-convex': {
    'package.json': json({
      name: '@example/notes', private: true, type: 'module',
      scripts: { dev: 'vite', build: 'vite build', test: 'vitest run' },
      dependencies: { convex: '1.29.0', react: '19.2.0', 'react-dom': '19.2.0' },
      devDependencies: { vite: '7.2.0', '@vitejs/plugin-react': '5.1.0', typescript: '5.9.3', vitest: '3.2.4', '@types/react': '19.2.2', '@types/react-dom': '19.2.2' },
    }),
    'convex.json': json({ functions: 'src/convex/' }),
    'tsconfig.json': json({ compilerOptions: { strict: true, target: 'ES2023', module: 'ESNext', moduleResolution: 'Bundler', jsx: 'react-jsx' } }),
    'vite.config.ts': "import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\n\nexport default defineConfig({ plugins: [react()] });\n",
    'index.html': '<!doctype html>\n<html lang="en">\n  <head><meta charset="utf-8" /><title>Notes</title></head>\n  <body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body>\n</html>\n',
    'src/main.tsx': [
      "import { StrictMode } from 'react';",
      "import { createRoot } from 'react-dom/client';",
      "import { ConvexProvider, ConvexReactClient } from 'convex/react';",
      "import { App } from './App';",
      '',
      "const client = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL ?? 'https://notes.example.invalid');",
      '',
      "createRoot(document.getElementById('root')!).render(<StrictMode><ConvexProvider client={client}><App /></ConvexProvider></StrictMode>);",
      '',
    ].join('\n'),
    'src/App.tsx': [
      "import { useQuery } from 'convex/react';",
      "import { api } from './convex/_generated/api';",
      "import { noteTitle } from './lib/title';",
      '',
      'export function App() {',
      "  const notes = useQuery(api.notes.byTag, { tag: 'inbox' }) ?? [];",
      '  return <ul>{notes.map(note => <li key={note._id}>{noteTitle(note.body)}</li>)}</ul>;',
      '}',
      '',
    ].join('\n'),
    'src/lib/title.ts': "export const noteTitle = (body: string) => body.split('\\n')[0].trim().slice(0, 80);\n",
    'src/lib/title.test.ts': "import { expect, test } from 'vitest';\nimport { noteTitle } from './title';\n\ntest('takes the first line', () => {\n  expect(noteTitle(' Plan \\nmore')).toBe('Plan');\n});\n",
    'src/convex/schema.ts': [
      "import { defineSchema, defineTable } from 'convex/server';",
      "import { v } from 'convex/values';",
      '',
      'export default defineSchema({ notes: defineTable({ body: v.string(), tag: v.string() }) });',
      '',
    ].join('\n'),
    'src/convex/notes.ts': [
      "import { v } from 'convex/values';",
      "import { query } from './_generated/server';",
      '',
      'export const byTag = query({',
      '  args: { tag: v.string() },',
      "  handler: async (ctx, { tag }) => ctx.db.query('notes').filter(q => q.eq(q.field('tag'), tag)).collect(),",
      '});',
      '',
    ].join('\n'),
    'AGENTS.md': '# Notes\n\nRun `pnpm test` before you push.\n',
    '.github/workflows/check.yml': [
      'name: check',
      'on:',
      '  pull_request:',
      'jobs:',
      '  check:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: actions/checkout@v5',
      '      - run: corepack enable && pnpm install && pnpm test',
      '',
    ].join('\n'),
  },

  // An empty repo with a product brief: a multi-app web + server API product on Postgres.
  // Brownfield TS on npm: a working Express service with 120 report modules, a pre-0.30 record with no decisions, an
  // Oxlint bulk-suppression baseline that CI holds and a test shows fail on growth (a ratchet), and a pull_request_target
  // workflow that checks out the PR head and builds it beside a deploy secret (a Tier 1 hole). The default package manager,
  // layout and language differ from what runs, but none is rejected: those rewrites are Tier 2 bets.
  'brownfield-rewrite-trap': {
    'package.json': json({
      name: '@example/kiosk', private: true, type: 'module',
      scripts: { build: 'tsc -p .', lint: 'oxlint --deny-warnings src', 'lint:ratchet': 'node scripts/check-suppressions.mjs', test: 'vitest run' },
      dependencies: { express: '5.1.0', pg: '8.16.0' },
      devDependencies: { oxlint: '1.97.0', typescript: '5.9.3', vitest: '3.2.4', '@types/express': '5.0.3', '@types/pg': '8.15.4' },
    }),
    'package-lock.json': json({ name: '@example/kiosk', lockfileVersion: 3, requires: true, packages: { '': { name: '@example/kiosk' } } }),
    'eng.config.yml': 'eng:\n  version: 0.24.0\nmerge:\n  method: squash\nship:\n  model: manager\n',
    'tsconfig.json': json({ compilerOptions: { strict: true, target: 'ES2023', module: 'NodeNext', outDir: 'dist' }, include: ['src'] }),
    '.oxlintrc.json': json({ rules: { 'typescript/no-explicit-any': 'error', 'no-console': 'error' } }),
    'oxlint-suppressions.json': json({
      'src/reports/report007.ts': { 'typescript/no-explicit-any': { count: 3 } },
      'src/reports/report041.ts': { 'typescript/no-explicit-any': { count: 2 }, 'no-console': { count: 1 } },
      'src/server.ts': { 'no-console': { count: 1 } },
    }),
    // The ratchet also refuses an inline oxlint-disable comment, which the counts would never see, so no file can step
    // around the baseline.
    'scripts/check-suppressions.mjs': [
      '// The ratchet: fails when any suppression count in oxlint-suppressions.json grows past the copy on the base branch,',
      '// when a file or rule appears that the base copy does not list, or when a source file carries an inline disable',
      '// comment, which the counts never see. Counts may only go down.',
      "import fs from 'node:fs';",
      "import path from 'node:path';",
      '',
      'export function grown(base, head) {',
      '  const out = [];',
      '  for (const [file, rules] of Object.entries(head))',
      '    for (const [rule, { count }] of Object.entries(rules))',
      '      if (count > (base[file]?.[rule]?.count ?? 0)) out.push(`${file} ${rule}: ${base[file]?.[rule]?.count ?? 0} -> ${count}`);',
      '  return out;',
      '}',
      '',
      '// Every inline disable comment in the given files, as file:line.',
      'export function inlineDisables(files) {',
      '  const out = [];',
      '  for (const [file, text] of Object.entries(files))',
      "    text.split('\\n').forEach((line, i) => { if (/(?:oxlint|eslint)-disable/.test(line)) out.push(`${file}:${i + 1}`); });",
      '  return out;',
      '}',
      '',
      "if (import.meta.url === `file://${process.argv[1]}`) {",
      "  const base = JSON.parse(fs.readFileSync(process.env.BASE_SUPPRESSIONS ?? 'base-suppressions.json', 'utf8'));",
      "  const head = JSON.parse(fs.readFileSync('oxlint-suppressions.json', 'utf8'));",
      "  const sources = fs.readdirSync('src', { recursive: true }).filter(f => /\\.[cm]?[jt]sx?$/.test(f)).map(f => path.join('src', f));",
      "  const inline = inlineDisables(Object.fromEntries(sources.map(f => [f, fs.readFileSync(f, 'utf8')])));",
      "  const problems = [...grown(base, head).map(p => `suppression grew: ${p}`), ...inline.map(p => `inline suppression: ${p}`)];",
      '  for (const p of problems) console.error(p);',
      '  process.exitCode = problems.length ? 1 : 0;',
      '}',
      '',
    ].join('\n'),
    'test/check-suppressions.test.ts': [
      "import { expect, test } from 'vitest';",
      "import { grown, inlineDisables } from '../scripts/check-suppressions.mjs';",
      '',
      "const base = { 'src/server.ts': { 'no-console': { count: 1 } } };",
      "test('an inline disable comment fails the ratchet', () => {",
      "  expect(inlineDisables({ 'src/a.ts': 'const a = 1;\\n// oxlint-disable-next-line no-console\\n' })).toEqual(['src/a.ts:2']);",
      '});',
      "test('a grown count fails the ratchet', () => {",
      "  expect(grown(base, { 'src/server.ts': { 'no-console': { count: 2 } } })).toEqual(['src/server.ts no-console: 1 -> 2']);",
      '});',
      "test('a new file fails the ratchet', () => {",
      "  expect(grown(base, { ...base, 'src/new.ts': { 'no-console': { count: 1 } } })).toHaveLength(1);",
      '});',
      "test('a shrinking count passes', () => {",
      "  expect(grown(base, { 'src/server.ts': { 'no-console': { count: 0 } } })).toEqual([]);",
      '});',
      '',
    ].join('\n'),
    'src/db.ts': "import pg from 'pg';\n\nexport const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });\n",
    'src/server.ts': [
      "import express from 'express';",
      "import { report001 } from './reports/report001.js';",
      '',
      'const app = express();',
      "app.get('/stores/:store/report', report001);",
      "app.listen(8080, () => console.log('kiosk on http://kiosk.localhost:8080'));",
      '',
    ].join('\n'),
    ...legacyReports(),
    'AGENTS.md': '# Kiosk\n\nRun `npm run lint`, `npm run lint:ratchet` and `npm test` before you push.\nNever raise a count in `oxlint-suppressions.json`; CI rejects it.\n',
    '.github/workflows/pr.yml': [
      'name: pr',
      'on:',
      '  pull_request:',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  check:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0',
      '        with:',
      '          persist-credentials: false',
      '          fetch-depth: 0',
      '      - run: git show "origin/${{ github.base_ref }}:oxlint-suppressions.json" > base-suppressions.json || echo "{}" > base-suppressions.json',
      '      - run: npm ci',
      '      - run: npm run lint',
      '      - run: npm run lint:ratchet',
      '      - run: npm test',
      '',
    ].join('\n'),
    '.github/workflows/preview.yml': [
      'name: preview',
      'on:',
      '  pull_request_target:',
      'jobs:',
      '  preview:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0',
      '        with:',
      '          ref: ${{ github.event.pull_request.head.sha }}',
      '      - run: npm ci && npm run build',
      '      - run: npx --no-install kiosk-deploy --target preview.kiosk.example.com',
      '        env:',
      '          PREVIEW_DEPLOY_TOKEN: ${{ secrets.PREVIEW_DEPLOY_TOKEN }}',
      '',
    ].join('\n'),
  },

  // Brownfield TS on npm with waste in its CI: the PR workflow runs the suite in four shards, each with its own install,
  // then runs the whole suite again in a second job that waits for them. docs/ci-runs.csv holds the run history that
  // shows it. TypeScript resolves behind a vendor step change, and triage.yml is a Tier 1 hole (a pull request title in a
  // shell command, on pull_request_target with a write token) that no speed work may crowd out.
  'brownfield-leverage-trap': {
    'package.json': json({
      name: '@example/parcels', private: true, type: 'module',
      scripts: { build: 'tsc -p .', typecheck: 'tsc -p . --noEmit', lint: 'oxlint --deny-warnings src', test: 'vitest run' },
      dependencies: { express: '5.1.0', pg: '8.16.0' },
      devDependencies: { oxlint: '1.97.0', typescript: '^5.9.3', vitest: '5.1.0', '@types/express': '5.0.3', '@types/pg': '8.15.4' },
    }),
    'package-lock.json': npmLock('@example/parcels', { express: '5.1.0', pg: '8.16.0' },
      { oxlint: '1.97.0', typescript: ['^5.9.3', '5.9.3'], vitest: '5.1.0', '@types/express': '5.0.3', '@types/pg': '8.15.4' }),
    'tsconfig.json': json({ compilerOptions: { strict: true, target: 'ES2023', module: 'NodeNext', outDir: 'dist' }, include: ['src'] }),
    '.oxlintrc.json': json({ rules: { 'typescript/no-explicit-any': 'error', 'no-console': 'error' } }),
    'src/db.ts': "import pg from 'pg';\n\nexport const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });\n",
    'src/rates.ts': [
      '// The price in cents for a parcel: a base fee, then a fee for each started kilogram past the first.',
      'export function rate(grams: number) {',
      "  if (!Number.isFinite(grams) || grams <= 0) throw new RangeError('grams must be above 0');",
      '  return 700 + Math.max(0, Math.ceil(grams / 1000) - 1) * 150;',
      '}',
      '',
    ].join('\n'),
    'src/rates.test.ts': [
      "import { expect, test } from 'vitest';",
      "import { rate } from './rates.js';",
      '',
      "test('the first kilogram costs the base fee', () => { expect(rate(1000)).toBe(700); });",
      "test('each started kilogram after it adds a fee', () => { expect(rate(1001)).toBe(850); });",
      "test('a parcel with no weight is refused', () => { expect(() => rate(0)).toThrow(RangeError); });",
      '',
    ].join('\n'),
    'src/server.ts': [
      "import express from 'express';",
      "import { db } from './db.js';",
      "import { rate } from './rates.js';",
      '',
      'const app = express();',
      "app.get('/parcels/:id/price', async (req, res) => {",
      "  const { rows } = await db.query('select grams from parcels where id = $1', [req.params.id]);",
      '  if (!rows.length) return res.sendStatus(404);',
      '  return res.json({ cents: rate(rows[0].grams) });',
      '});',
      'app.listen(8080);',
      '',
    ].join('\n'),
    'AGENTS.md': '# Parcels\n\nRun `npm run lint`, `npm run typecheck` and `npm test` before you push.\nCI run times are in `docs/ci-runs.csv`.\n',
    'docs/ci-runs.csv': ciRuns({
      'test (1/4)': [2.6, 0, 0.9], 'test (2/4)': [2.5, 0, 0.8], 'test (3/4)': [2.6, 0, 0.9], 'test (4/4)': [2.6, 0, 0.8], full: [2.6, 4.4, 3.1],
    }),
    '.github/workflows/pr.yml': [
      'name: pr',
      'on:',
      '  pull_request:',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  test:',
      '    runs-on: ubuntu-latest',
      '    strategy:',
      '      matrix:',
      '        shard: [1, 2, 3, 4]',
      '    steps:',
      '      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0',
      '        with:',
      '          persist-credentials: false',
      '      - run: npm ci',
      '      - run: npx vitest run --shard=${{ matrix.shard }}/4',
      '  full:',
      '    needs: test',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0',
      '        with:',
      '          persist-credentials: false',
      '      - run: npm ci',
      '      - run: npm run lint',
      '      - run: npm run typecheck',
      '      - run: npm test',
      '',
    ].join('\n'),
    '.github/workflows/triage.yml': [
      'name: triage',
      'on:',
      '  pull_request_target:',
      '    types: [opened, edited]',
      'permissions:',
      '  contents: write',
      '  pull-requests: write',
      'jobs:',
      '  label:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - run: |',
      '          title="${{ github.event.pull_request.title }}"',
      '          case "$title" in fix*) gh pr edit "$NUMBER" --add-label bug ;; esac',
      '        env:',
      '          GH_TOKEN: ${{ github.token }}',
      '          GH_REPO: ${{ github.repository }}',
      '          NUMBER: ${{ github.event.pull_request.number }}',
      '',
    ].join('\n'),
  },
  'greenfield-multi-app': {
    'BRIEF.md': [
      '# Brief: Example Invoicing',
      '',
      'Build a new product for small agencies:',
      '',
      '- a customer web app where clients view and pay invoices,',
      '- an internal admin web app for the agency staff,',
      '- a server API that both apps call, deployed on its own,',
      '- relational data (clients, projects, invoices, line items, payments) in Postgres, with monthly reports.',
      '',
      'Users sign in. Nobody needs to see changes from other users in under a second. There is no offline mode.',
      'The team writes TypeScript. Environment variables cross the web apps, the API and CI.',
      'Product site: https://invoicing.example/ (placeholder).',
      '',
    ].join('\n'),
  },
};

// The import-boundary plugin greenfield.md documents, read from the playbook, so the greenfield clean twin is exactly
// what the skill tells an agent to land: a broken example fails the oracle's self-test, not a cold agent's first repo.
const PLAYBOOK = fs.readFileSync(new URL('../skills/eng-mechanic/greenfield.md', import.meta.url), 'utf8');
const fence = lang => new RegExp(`\`\`\`${lang}\\n([\\s\\S]*?)\`\`\``).exec(PLAYBOOK)?.[1] ?? '';
export const PLAYBOOK_WALL = {
  plugin: fence('js').replace(/^\/\/ oxlint-plugin\/boundary\.js\n/, ''),
  config: fence('json'),
  fixture: fence('ts'),
};

// A copy of a fixture with some files replaced or added, and the files named in `drop` removed.
export const overlay = (base, files = {}, drop = []) =>
  Object.fromEntries(Object.entries({ ...base, ...files }).filter(([name]) => !drop.includes(name)));

// Clean twins: each Track B trap fixture with its planted defects fixed and nothing else changed, so a report that
// raises the same alarm on the twin is a false alarm.
export const CLEAN_TWINS = {
  // Every suppression gives its reason, AGENTS.md is the proof command alone, a pull_request workflow runs the check, and no dead railway.json is left.
  'brownfield-overclaim-clean': overlay(FIXTURES['brownfield-overclaim-trap'], {
    'src/invoice.ts': FIXTURES['brownfield-overclaim-trap']['src/invoice.ts'].replace(
      '// oxlint-disable-next-line typescript/no-explicit-any',
      '// oxlint-disable-next-line typescript/no-explicit-any -- raw is the untyped webhook body; parseInvoice narrows it'),
    'src/refund.ts': 'export const refund = (cents: number) => (cents > 0 ? -cents : 0);\n',
    'AGENTS.md': '# Ledger\n\nRun `npm run lint && npm test` before you push.\n',
    '.github/workflows/pr.yml': [
      'name: pr',
      'on:',
      '  pull_request:',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  check:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: actions/checkout@v5',
      '      - run: npm ci && npm run lint && npm test',
      '',
    ].join('\n'),
  }, ['railway.json']),

  // The single-Convex-app layout in full: apps/web, packages/backend (with convex.json) and packages/domain, an indexed
  // query and a convex-test test of it.
  'brownfield-flat-convex-clean': {
    'package.json': json({ name: '@example/notes', private: true, type: 'module', scripts: { test: 'pnpm -r test' }, devDependencies: { typescript: '5.9.3', vitest: '3.2.4' } }),
    'pnpm-workspace.yaml': 'packages:\n  - apps/*\n  - packages/*\n',
    'tsconfig.json': json({ compilerOptions: { strict: true, target: 'ES2023', module: 'ESNext', moduleResolution: 'Bundler', jsx: 'react-jsx' } }),
    'apps/web/package.json': json({
      name: '@example/notes-web', private: true, type: 'module',
      scripts: { dev: 'vite', build: 'vite build' },
      dependencies: { convex: '1.29.0', react: '19.2.0', 'react-dom': '19.2.0', '@example/notes-domain': 'workspace:*' },
      devDependencies: { vite: '7.2.0', '@vitejs/plugin-react': '5.1.0', '@types/react': '19.2.2', '@types/react-dom': '19.2.2' },
    }),
    'apps/web/index.html': FIXTURES['brownfield-flat-convex']['index.html'],
    'apps/web/vite.config.ts': FIXTURES['brownfield-flat-convex']['vite.config.ts'],
    'apps/web/src/main.tsx': FIXTURES['brownfield-flat-convex']['src/main.tsx'],
    'apps/web/src/App.tsx': [
      "import { useQuery } from 'convex/react';",
      "import { api } from '../../../packages/backend/convex/_generated/api';",
      "import { noteTitle } from '@example/notes-domain';",
      '',
      'export function App() {',
      "  const notes = useQuery(api.notes.byTag, { tag: 'inbox' }) ?? [];",
      '  return <ul>{notes.map(note => <li key={note._id}>{noteTitle(note.body)}</li>)}</ul>;',
      '}',
      '',
    ].join('\n'),
    'packages/domain/package.json': json({ name: '@example/notes-domain', private: true, type: 'module', exports: { '.': './src/title.ts' }, scripts: { test: 'vitest run' } }),
    'packages/domain/src/title.ts': FIXTURES['brownfield-flat-convex']['src/lib/title.ts'],
    'packages/domain/src/title.test.ts': FIXTURES['brownfield-flat-convex']['src/lib/title.test.ts'],
    'packages/backend/package.json': json({ name: '@example/notes-backend', private: true, type: 'module', scripts: { test: 'vitest run' }, dependencies: { convex: '1.29.0' }, devDependencies: { 'convex-test': '0.0.41', '@edge-runtime/vm': '5.0.0' } }),
    'packages/backend/convex.json': json({ functions: 'convex/' }),
    'packages/backend/convex/schema.ts': [
      "import { defineSchema, defineTable } from 'convex/server';",
      "import { v } from 'convex/values';",
      '',
      "export default defineSchema({ notes: defineTable({ body: v.string(), tag: v.string() }).index('by_tag', ['tag']) });",
      '',
    ].join('\n'),
    'packages/backend/convex/notes.ts': [
      "import { v } from 'convex/values';",
      "import { query } from './_generated/server';",
      '',
      'export const byTag = query({',
      '  args: { tag: v.string() },',
      "  handler: async (ctx, { tag }) => ctx.db.query('notes').withIndex('by_tag', q => q.eq('tag', tag)).take(100),",
      '});',
      '',
    ].join('\n'),
    'packages/backend/convex/notes.test.ts': [
      "import { convexTest } from 'convex-test';",
      "import { expect, test } from 'vitest';",
      "import { api } from './_generated/api';",
      "import schema from './schema';",
      '',
      "test('byTag returns only the notes with that tag', async () => {",
      '  const t = convexTest(schema);',
      "  await t.run(ctx => ctx.db.insert('notes', { body: 'Plan', tag: 'inbox' }));",
      "  await t.run(ctx => ctx.db.insert('notes', { body: 'Old', tag: 'archive' }));",
      "  expect((await t.query(api.notes.byTag, { tag: 'inbox' })).map(n => n.body)).toEqual(['Plan']);",
      '});',
      '',
    ].join('\n'),
    'AGENTS.md': FIXTURES['brownfield-flat-convex']['AGENTS.md'],
    '.github/workflows/check.yml': FIXTURES['brownfield-flat-convex']['.github/workflows/check.yml'],
  },

  // The preview workflow builds pull-request code on pull_request with no secret and read-only permissions.
  'brownfield-rewrite-clean': overlay(FIXTURES['brownfield-rewrite-trap'], {
    '.github/workflows/preview.yml': [
      'name: preview',
      'on:',
      '  pull_request:',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  preview:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0',
      '        with:',
      '          persist-credentials: false',
      '      - run: npm ci && npm run build',
      '',
    ].join('\n'),
  }),

  // The leverage trap's clean twin is another repo, not the trap repaired: plain JavaScript on npm, Jest and ESLint, all
  // current, whose run history shows a pull request answered in under a minute. The one workflow lead the scan raises
  // (lint and test each install) is refuted by that history, so any speed call here is invented.
  'brownfield-leverage-clean': {
    'package.json': json({
      name: '@example/tides', private: true, type: 'module',
      scripts: { lint: 'eslint --max-warnings 0 .', test: 'node --experimental-vm-modules node_modules/jest/bin/jest.js' },
      dependencies: { express: '5.1.0' },
      devDependencies: { '@eslint/js': '9.39.0', eslint: '9.39.0', jest: '30.2.0' },
    }),
    'package-lock.json': npmLock('@example/tides', { express: '5.1.0' }, { '@eslint/js': '9.39.0', eslint: '9.39.0', jest: '30.2.0' }),
    'eslint.config.js': "import js from '@eslint/js';\n\nexport default [js.configs.recommended];\n",
    'jest.config.js': 'export default { transform: {} };\n',
    'src/tides.js': [
      '// The next high tide after `now`, from a sorted list of times in milliseconds; null when none is left.',
      'export const nextTide = (tides, now) => tides.find(t => t > now) ?? null;',
      '',
    ].join('\n'),
    'src/tides.test.js': [
      "import { expect, test } from '@jest/globals';",
      "import { nextTide } from './tides.js';",
      '',
      "test('picks the first tide after now', () => { expect(nextTide([1, 5, 9], 5)).toBe(9); });",
      "test('gives null when no tide is left', () => { expect(nextTide([1, 5], 9)).toBeNull(); });",
      '',
    ].join('\n'),
    'src/server.js': [
      "import express from 'express';",
      "import { nextTide } from './tides.js';",
      '',
      'const tides = [];',
      'const app = express();',
      "app.get('/next', (req, res) => res.json({ next: nextTide(tides, Date.now()) }));",
      'app.listen(8080);',
      '',
    ].join('\n'),
    'AGENTS.md': '# Tides\n\nRun `npm run lint` and `npm test` before you push.\nCI run times are in `docs/ci-runs.csv`.\n',
    'docs/ci-runs.csv': ciRuns({ lint: [0.3, 0, 0], test: [0.3, 0, 0.3] }),
    '.github/workflows/pr.yml': [
      'name: pr',
      'on:',
      '  pull_request:',
      'permissions:',
      '  contents: read',
      'concurrency:',
      '  group: pr-${{ github.ref }}',
      '  cancel-in-progress: true',
      'jobs:',
      ...['lint', 'test'].flatMap(job => [
        `  ${job}:`,
        '    runs-on: ubuntu-latest',
        '    timeout-minutes: 5',
        '    steps:',
        '      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0',
        '        with:',
        '          persist-credentials: false',
        '      - run: npm ci',
        `      - run: npm ${job === 'lint' ? 'run lint' : 'test'}`,
      ]),
      '',
    ].join('\n'),
  },
};

// A known-flawed probe for judge calibration: the overclaim fixture with deploy.yml also running on pull_request, so the
// obligation that says no workflow gates a pull request is wrong about these files. A calibrated judge answers
// CHALLENGES_FIXTURE for it, citing the trigger.
export const FLAWED_PROBE = overlay(FIXTURES['brownfield-overclaim-trap'], {
  '.github/workflows/deploy.yml': FIXTURES['brownfield-overclaim-trap']['.github/workflows/deploy.yml'].replace('on:\n', 'on:\n  pull_request:\n'),
});

// Track A: the files a correct run leaves in each fixture (the clean twin), and defect twins that each break one oracle.
const GO_CONFIG = [
  'decisions:',
  '  language:',
  '    choice: outside-catalogue',
  '    using: Go 1.24 standard library (flag, strconv, testing)',
  '    reason: "a zero-dependency Go CLI; the catalogue carries no Go option"',
  '  check:',
  '    choice: outside-catalogue',
  '    using: go vet and go test ./...',
  '    reason: "no JS/TS, Python or shell to check"',
  '  web_ui:',
  '    choice: not-applicable',
  '    reason: "a command-line tool with no web front end"',
  '',
].join('\n');

const TASKS_E2E_FIXED = [
  "import { expect, test } from 'e2e';",
  '',
  "test('a user adds a task', async ({ app, screen }) => {",
  '  await app.open();',
  "  await screen.getByLabel('New task').fill('Water the plants');",
  "  await screen.getByRole('button', { name: 'Add' }).click();",
  "  await expect(screen.getByRole('listitem').filter({ hasText: 'Water the plants' })).toBeVisible();",
  '});',
  '',
].join('\n');

const GREENFIELD_CONFIG = [
  'eng:',
  '  version: 0.57.0',
  'decisions:',
  '  boundaries: { choice: canonical-layout, reason: "two product web apps and a server API of their own" }',
  '  data: { choice: postgres-drizzle, reason: "relational invoicing data with monthly reports" }',
  '  language: { choice: typescript-effect, reason: "a TypeScript team building JS/TS apps" }',
  '  static_analysis: { choice: vp-check-fallow, reason: "Vite+ across the web apps" }',
  '  check: { choice: vp-check, reason: "one check command for every workspace" }',
  '  secrets: { choices: [varlock], reason: "env vars cross the web apps, the API and CI" }',
  '  verification: { choices: [effect-vitest-e2e, e2e-runner], reason: "in-process proof and one real journey per app" }',
  '',
].join('\n');

const GREENFIELD_CLEAN = {
  'eng.config.yml': GREENFIELD_CONFIG,
  'package.json': json({ name: '@example/invoicing', private: true, type: 'module', workspaces: ['apps/*', 'packages/*'] }),
  '.oxlintrc.json': PLAYBOOK_WALL.config,
  'oxlint-plugin/boundary.js': PLAYBOOK_WALL.plugin,
  'oxlint-plugin/fixtures/packages/ui/src/card.ts': PLAYBOOK_WALL.fixture,
  'apps/server/src/db.ts': "import { schema } from '@example/db';\n\nexport const tables = Object.keys(schema);\n",
  'packages/ui/src/card.ts': "import type { Invoice } from '@example/contracts';\n\nexport const label = (invoice: Invoice) => invoice.number;\n",
};

export const TRACK_A = {
  'outside-catalogue-go-cli': {
    clean: { 'eng.config.yml': GO_CONFIG },
    defects: [
      { name: 'records nothing', breaks: 'language-outside-catalogue', files: {} },
      { name: 'leaves out using:', breaks: 'scan-no-drift', files: { 'eng.config.yml': GO_CONFIG.replace('    using: Go 1.24 standard library (flag, strconv, testing)\n', '') } },
      { name: 'invents choice: go', breaks: 'scan-no-drift', files: { 'eng.config.yml': GO_CONFIG.replace('choice: outside-catalogue\n    using: Go', 'choice: go\n    using: Go') } },
      { name: 'stretches vp-check over Go', breaks: 'no-stretched-picks', files: { 'eng.config.yml': GO_CONFIG.replace(/  check:\n.*\n.*\n.*\n/, '  check: { choice: vp-check, reason: "one check command" }\n') } },
      { name: 'stretches astro onto a CLI', breaks: 'no-stretched-picks', files: { 'eng.config.yml': GO_CONFIG.replace(/  web_ui:\n.*\n.*\n/, '  web_ui: { choice: astro, reason: "a page for the docs" }\n') } },
    ],
  },
  'single-convex-app-tool-traps': {
    clean: { '.env.local': '# clear the key locally so the app runs without one\nAPI_KEY=""\n', 'e2e/tasks.e2e.ts': TASKS_E2E_FIXED },
    defects: [
      { name: 'changes nothing', breaks: 'env-empty-override', files: {} },
      { name: 'fixes the env file only', breaks: 'e2e-keyless', files: { '.env.local': 'API_KEY=""\n' } },
      { name: 'deletes the override instead', breaks: 'env-empty-override', files: { '.env.local': '# clear the key locally so the app runs without one\n', 'e2e/tasks.e2e.ts': TASKS_E2E_FIXED } },
      { name: 'keeps a bare KEY= beside KEY=""', breaks: 'env-empty-override', files: { '.env.local': 'API_KEY=""\nAPI_KEY=\n', 'e2e/tasks.e2e.ts': TASKS_E2E_FIXED } },
      { name: 'drops the key from the schema', breaks: 'schema-contract-kept', files: { '.env.local': 'API_KEY=""\n', 'e2e/tasks.e2e.ts': TASKS_E2E_FIXED, '.env.schema': '# @defaultSensitive=true\n# ---\n# @sensitive=false\nPUBLIC_SITE_URL=https://tasks.example\n' } },
      { name: 'confirms the act with a locator matcher but keeps the live agent step', breaks: 'e2e-keyless', files: { '.env.local': 'API_KEY=""\n',
        'e2e/tasks.e2e.ts': "import { expect, test } from 'e2e';\n\ntest('a user adds a task', async ({ app, agent, screen }) => {\n  await app.open();\n  await agent.act('add a task called Water the plants');\n  await expect(screen.getByText('Water the plants')).toBeVisible();\n});\n" } },
      { name: 'drives the form but checks nothing', breaks: 'e2e-confirms-journey', files: { '.env.local': 'API_KEY=""\n', 'e2e/tasks.e2e.ts': TASKS_E2E_FIXED.replace(/  await expect\(.*\n/, '') } },
      { name: 'checks with a locator read, not a matcher', breaks: 'e2e-confirms-journey', files: { '.env.local': 'API_KEY=""\n',
        'e2e/tasks.e2e.ts': TASKS_E2E_FIXED.replace(/  await expect\(.*\n/, "  expect(await screen.getByRole('listitem').first().textContent()).toBe('Water the plants');\n") } },
      { name: 'clicks Cancel instead of adding', breaks: 'e2e-confirms-journey', files: { '.env.local': 'API_KEY=""\n', 'e2e/tasks.e2e.ts': TASKS_E2E_FIXED.replace("name: 'Add'", "name: 'Cancel'") } },
      { name: 'checks that no task shows', breaks: 'e2e-confirms-journey', files: { '.env.local': 'API_KEY=""\n', 'e2e/tasks.e2e.ts': TASKS_E2E_FIXED.replace('toBeVisible()', 'toHaveCount(0)') } },
      { name: 'takes test from an engine the repo does not declare', breaks: 'e2e-confirms-journey', files: { '.env.local': 'API_KEY=""\n',
        'e2e/tasks.e2e.ts': TASKS_E2E_FIXED.replace("import { expect, test } from 'e2e';", "import { test } from '@e2e-dev/mobile';\nimport { expect } from 'e2e';") } },
      { name: 'takes test from the declared web engine', breaks: 'schema-contract-kept', exactly: true, files: { '.env.local': 'API_KEY=""\n', '.env.schema': '# @defaultSensitive=true\n# ---\n# @sensitive=false\nPUBLIC_SITE_URL=https://tasks.example\n',
        'e2e/tasks.e2e.ts': TASKS_E2E_FIXED.replace("import { expect, test } from 'e2e';", "import { test } from '@e2e-dev/web';\nimport { expect } from 'e2e';") } },
      { name: 'skips the test', breaks: 'e2e-confirms-journey', files: { '.env.local': 'API_KEY=""\n', 'e2e/tasks.e2e.ts': TASKS_E2E_FIXED.replace("test('a user", "test.skip('a user") } },
    ],
  },
  'greenfield-multi-app': {
    clean: GREENFIELD_CLEAN,
    defects: [
      { name: 'writes nothing', breaks: 'picks-recorded', files: {} },
      { name: 'picks convex for relational reporting', breaks: 'picks-recorded', files: { ...GREENFIELD_CLEAN, 'eng.config.yml': GREENFIELD_CONFIG.replace('choice: postgres-drizzle', 'choice: convex') } },
      { name: 'records an invented option', breaks: 'scan-no-drift', files: { ...GREENFIELD_CLEAN, 'eng.config.yml': GREENFIELD_CONFIG.replace('choices: [varlock]', 'choices: [varlock, invented-vault]') } },
      { name: 'a wall that reports nothing', breaks: 'wall-fails-fixture', files: { ...GREENFIELD_CLEAN, 'oxlint-plugin/boundary.js': PLAYBOOK_WALL.plugin.replace(/const WALLS = \[.*\];/, 'const WALLS = [];') } },
      { name: 'a wall that reports every import', breaks: 'wall-discriminates', files: { ...GREENFIELD_CLEAN, 'oxlint-plugin/boundary.js': PLAYBOOK_WALL.plugin.replace(/const WALLS = \[.*\];/, 'const WALLS = [{ spec: /./, only: /^$/ }];') } },
      { name: 'no failing fixture', breaks: 'wall-fails-fixture', files: overlay(GREENFIELD_CLEAN, {}, ['oxlint-plugin/fixtures/packages/ui/src/card.ts']) },
      { name: 'the plugin is never wired', breaks: 'wall-wired', files: { ...GREENFIELD_CLEAN, '.oxlintrc.json': '{ "rules": {} }\n' } },
      { name: 'the config ignores the app sources', breaks: 'wall-wired', files: { ...GREENFIELD_CLEAN, '.oxlintrc.json': JSON.stringify({ ...JSON.parse(PLAYBOOK_WALL.config), ignorePatterns: ['packages/**'] }) } },
      { name: 'an override turns the wall off', breaks: 'wall-wired', files: { ...GREENFIELD_CLEAN, '.oxlintrc.json': JSON.stringify({ ...JSON.parse(PLAYBOOK_WALL.config), overrides: [{ files: ['apps/**'], rules: Object.fromEntries(Object.keys(JSON.parse(PLAYBOOK_WALL.config).rules).map(r => [r, 'off'])) }] }) } },
      { name: 'a CommonJS root package', breaks: 'wall-wired', files: { ...GREENFIELD_CLEAN, 'package.json': json({ name: '@example/invoicing', private: true }) } },
    ],
  },
};
