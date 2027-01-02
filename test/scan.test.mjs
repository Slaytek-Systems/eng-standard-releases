// eng scan reads deterministic facts from the working directory, raises questions against the five domain graphs, and
// lists live pointers. eng catalogue prints those graphs. Every fixture is synthetic, with invented names and reserved
// hosts. These tests also prove both commands read only: every byte of a fresh fixture copy is the same before and after,
// and the scanner opens no source file.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { collectFacts, questions, scan, machinePstack, nearestConfig, PSTACK_SKILLS, internals, versionSettled } from '../lib/scan.mjs';
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
import { loadCatalogue, parseDomain, optionLines, listedOptionLines, areaLines, summaryLines, findOptions, STATE_ORDER, SUMMARY_HIDDEN } from '../lib/catalogue.mjs';
import { engIn } from './support/eng-cli.mjs';
import { memfs } from './support/memfs.mjs';
import { FIXTURES as EVAL_FIXTURES, CLEAN_TWINS } from '../evals/fixtures.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const ENG = path.join(ROOT, 'bin/eng.mjs');
// Scanned from a copy: inside the checkout a fixture is a subfolder of this repo, and takes its trunk and skills.
const FIXTURES = path.join(fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-fixtures-')), 'fixtures');
fs.cpSync(path.join(ROOT, 'test/fixtures'), FIXTURES, { recursive: true, verbatimSymlinks: true });
const BUN = path.join(FIXTURES, 'bun-convex');
const PNPM = path.join(FIXTURES, 'pnpm-monorepo');
const CATALOGUE = loadCatalogue();
const EMPTY_STORAGE_CATALOGUE = {
  ...CATALOGUE,
  areas: CATALOGUE.areas.map(area => area.id === 'object_storage' ? { ...area, options: [] } : area),
};
const TMP = [path.dirname(FIXTURES)];
after(() => { for (const dir of TMP) fs.rmSync(dir, { recursive: true, force: true }); });
// Every scan here runs against an empty HOME, in process and in each spawned eng, so the harness skills installed on the
// machine running the tests never change a result.
const EMPTY_HOME = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-home-'));
TMP.push(EMPTY_HOME);
process.env.HOME = EMPTY_HOME;

const eng = engIn(CATALOGUE);
// A real eng process, for what only one can show: each command and catalogue mode once, a usage error, HOME, no writes.
const engProcess = (cwd, ...args) => spawnSync(process.execPath, [ENG, ...args], { cwd, encoding: 'utf8', timeout: 60000 });

function scratch(files = {}) {
  const dir = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-scan-'));
  TMP.push(dir);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}
const FS_WRITE = /(?:[.{,]\s*)(?:writeFile|write|appendFile|mkdir|mkdtemp|rm|rmdir|unlink|rename|copyFile|cp|symlink|link|chmod|chown|truncate|utimes|open|createWriteStream)(?:Sync)?\b/;
const json = value => `${JSON.stringify(value, null, 2)}\n`;
const find = (raised, area, kind) => raised.find(q => q.area === area && q.kind === kind);

function hashDir(dir) {
  const hash = crypto.createHash('sha256');
  const walk = d => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(d, entry.name), rel = path.relative(dir, file);
      if (entry.isDirectory()) { hash.update(`D ${rel}\n`); walk(file); }
      else hash.update(`F ${rel} ${crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')}\n`);
    }
  };
  walk(dir);
  return hash.digest('hex');
}

test('facts on a bun + convex fixture', () => {
  const facts = collectFacts(BUN);
  assert.equal(facts.repo.has_eng_config, false);
  assert.equal(facts.repo.eng_version_pin, null);
  assert.deepEqual(facts.repo.workspace, { workspaces: [], pnpm_workspace: false, apps_dir: false, packages_dir: false, monorepo: false, members: [] });
  assert.deepEqual(facts.stack.package_manager, { declared: 'bun@1.2.0', lockfile: 'bun.lock', lockfile_tool: 'bun', lockfiles: ['bun.lock'], id: 'bun' });
  assert.deepEqual(facts.stack.runtimes, { node: '>=22', bun: 'lockfile', rust: false, go: false });
  assert.deepEqual(facts.repo.layout, { dirs: [], convex_functions: ['convex/'], convex_unresolved: [] }, 'a bare convex/ folder holds the functions');
  assert.deepEqual(facts.stack.dependencies, ['convex', 'effect']);
  assert.deepEqual(facts.stack.dev_dependencies, ['typescript', 'vitest']);
  assert.deepEqual(facts.stack.infra, ['convex/']);
  assert.deepEqual(facts.stack.scripts, ['test', 'typecheck']);
  assert.equal(facts.verification.tsconfig_strict, true);
  assert.deepEqual(facts.verification.static_tools, ['typescript']);
  assert.deepEqual(facts.verification.test_configs, ['bun-test'], 'a `bun test` script is a test setup with no config file');
  assert.deepEqual(facts.verification.e2e_configs, []);
  assert.deepEqual(facts.verification.tla_files, []);
  assert.equal(facts.verification.agents_md_lines, 8);
  assert.equal(facts.verification.claude_md, true);
  assert.equal(facts.verification.skills_dir, false);
  assert.deepEqual(facts.delivery.workflows, [{ file: 'ci.yml', runs_on: ['ubuntu-latest'], on: ['pull_request', 'push'], tags: false }]);
  assert.equal(facts.delivery.buildkite, false);
  assert.deepEqual(facts.delivery.release_tooling, []);
  assert.deepEqual(facts.delivery.record, { decisions: {}, old_shape: [], baseline_pass: false });
});

test('CLAUDE.md counts as present as a regular file, or as a symlink to a regular file beside it', () => {
  const regular = scratch({ 'CLAUDE.md': '@AGENTS.md\n' });
  assert.equal(collectFacts(regular).verification.claude_md, true);
  const linked = scratch({ 'AGENTS.md': '# relay\n' });
  fs.symlinkSync('AGENTS.md', path.join(linked, 'CLAUDE.md'));
  assert.equal(collectFacts(linked).verification.claude_md, true, 'CLAUDE.md -> AGENTS.md is present');
  const outside = scratch({ 'AGENTS.md': '# outside\n' });
  const escaped = scratch({ 'AGENTS.md': '# relay\n' });
  fs.symlinkSync(path.join(outside, 'AGENTS.md'), path.join(escaped, 'CLAUDE.md'));
  assert.equal(collectFacts(escaped).verification.claude_md, false, 'a link that leaves the repo is not present');
  const broken = scratch();
  fs.symlinkSync('missing.md', path.join(broken, 'CLAUDE.md'));
  assert.equal(collectFacts(broken).verification.claude_md, false, 'a broken link is not present');
  const pathed = scratch({ 'AGENTS.md': '# relay\n' });
  fs.symlinkSync('generated/../AGENTS.md', path.join(pathed, 'CLAUDE.md'));
  assert.equal(collectFacts(pathed).verification.claude_md, false, 'a target with a path in it is not followed');
  const chained = scratch({ 'AGENTS.md': '# relay\n' });
  fs.symlinkSync('AGENTS.md', path.join(chained, 'RELAY.md'));
  fs.symlinkSync('RELAY.md', path.join(chained, 'CLAUDE.md'));
  assert.equal(collectFacts(chained).verification.claude_md, false, 'a link to a link is not followed');
});

test('facts on a pnpm monorepo fixture', () => {
  const facts = collectFacts(PNPM);
  assert.deepEqual(facts.repo.workspace, { workspaces: ['apps/*', 'packages/*'], pnpm_workspace: true, apps_dir: true, packages_dir: true, monorepo: true, members: ['apps/web', 'packages/domain'] });
  assert.deepEqual(facts.stack.package_manager, { declared: 'pnpm@12.0.0', lockfile: 'pnpm-lock.yaml', lockfile_tool: 'pnpm', lockfiles: ['pnpm-lock.yaml'], id: 'pnpm' });
  assert.ok(facts.stack.infra.includes('drizzle.config.ts'));
  assert.ok(facts.stack.infra.includes('railway.toml'));
  assert.ok(facts.stack.infra.includes('.changeset/'));
  assert.deepEqual(facts.verification.static_tools, ['fallow', 'typescript', 'vp-check']);
  assert.deepEqual(facts.verification.test_configs, ['vitest.config.ts']);
  assert.deepEqual(facts.verification.e2e_configs, ['playwright.config.ts']);
  assert.deepEqual(facts.verification.tla_files, ['spec/merge.tla']);
  assert.equal(facts.verification.agents_md_lines, 6);
  assert.deepEqual(facts.delivery.workflows, [{ file: 'ci.yml', runs_on: ['self-hosted', 'eng-standard'], on: ['pull_request', 'push'], tags: false }]);
  assert.deepEqual(facts.delivery.release_tooling, ['changesets']);
});

test('a monorepo reads one-level members into dependencies, tsconfig, configs, infra, skill folders and workflow triggers', () => {
  const dir = scratch({
    'package.json': json({
      name: 'mono-fixture', packageManager: 'pnpm@12.0.0', workspaces: ['apps/*', 'ignored/**'],
      dependencies: { lodash: '^4.17.0' }, devDependencies: { typescript: '^5.6.0' },
    }),
    'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n  - 'tools/solo'\n  - '!apps/legacy'\n",
    'tsconfig.json': json({ compilerOptions: { strict: true } }),
    'e2e.smoke.config.ts': 'export default {};\n',
    'tools/e2e/README.md': '# end-to-end checks\n',
    'skills/eng-mechanic/SKILL.md': '# skill\n',
    '.claude/skills/review/SKILL.md': '# skill\n',
    '.github/workflows/ci.yml': 'on:\n  push:\n  pull_request:\njobs:\n  test:\n    runs-on: ubuntu-latest\n',
    'eng.config.yml': 'stack:\n  defaults:\n    datastore: knox\n',
    'apps/web/package.json': json({ name: '@mono/web', dependencies: { convex: '^1.0.0' }, devDependencies: { vitest: '^2.0.0' } }),
    'apps/web/tsconfig.json': json({ compilerOptions: { strict: true } }),
    'apps/web/vitest.config.ts': 'export default {};\n',
    'apps/web/playwright.config.ts': 'export default {};\n',
    'apps/web/vercel.json': '{}\n',
    'packages/domain/package.json': json({ name: '@mono/domain', dependencies: { '@mono/web': 'workspace:*', 'drizzle-orm': '^1.0.0' } }),
    'packages/domain/tsconfig.json': json({ compilerOptions: { strict: false } }),
    'packages/domain/convex/schema.ts': 'export {};\n',
    'tools/solo/package.json': json({ name: '@mono/solo' }),
  });
  const facts = collectFacts(dir);
  assert.deepEqual(facts.repo.workspace.members, ['apps/web', 'packages/domain', 'tools/solo']);
  assert.deepEqual(facts.stack.dependencies, ['convex', 'drizzle-orm', 'lodash'], 'member names are not dependencies');
  assert.deepEqual(facts.stack.dev_dependencies, ['typescript', 'vitest']);
  assert.equal(facts.verification.tsconfig_strict, false, 'one stated false wins');
  assert.deepEqual(facts.verification.test_configs, ['apps/web/vitest.config.ts']);
  assert.deepEqual(facts.verification.e2e_configs, ['apps/web/playwright.config.ts', 'e2e.smoke.config.ts', 'tools/e2e/']);
  assert.ok(facts.stack.infra.includes('apps/web/vercel.json'));
  assert.ok(facts.stack.infra.includes('packages/domain/convex/'));
  assert.equal(facts.verification.skills_dir, true);
  assert.deepEqual(facts.verification.skill_dirs, ['skills/', '.claude/skills/']);
  assert.equal(facts.delivery.pr_gate, true);
  assert.deepEqual(facts.delivery.workflows[0].on, ['pull_request', 'push']);
  const legacy = find(questions(CATALOGUE, facts), 'record', 'drift');
  assert.equal(legacy.domain, 'legacy');
  assert.match(legacy.note, /remove stack\.defaults\.datastore or map it to a current area/);
});

test('tsconfig strictness reads tsconfig.base.json when the root tsconfig is unknown or absent, then folds member files', () => {
  const strict = files => collectFacts(scratch(files)).verification.tsconfig_strict;
  const mono = { 'package.json': json({ name: 'm', workspaces: ['packages/*'] }), 'packages/domain/package.json': json({ name: '@m/domain' }) };
  assert.equal(strict({ ...mono, 'tsconfig.base.json': json({ compilerOptions: { strict: true } }),
    'packages/domain/tsconfig.json': json({ compilerOptions: { strict: true } }) }), true);
  assert.equal(strict({ ...mono, 'tsconfig.json': json({ extends: './base.json' }),
    'tsconfig.base.json': json({ compilerOptions: { strict: false } }) }), false);
  assert.equal(strict({ ...mono, 'tsconfig.json': json({ extends: './base.json' }),
    'tsconfig.base.json': json({ extends: './next.json' }) }), null, 'no file states strict');
});

test('a repo without workspaces reads tsconfig, tests and e2e from its top-level runtime folders, one level, crossing no symlink', () => {
  const dir = scratch({
    'package.json': json({ name: 'relay-app' }),
    'web/tsconfig.json': json({ compilerOptions: { strict: true } }),
    'app/tsconfig.app.json': json({ compilerOptions: { strict: true } }),
    'convex/tsconfig.json': json({ compilerOptions: { strict: true } }),
    'server/tsconfig.json': json({ compilerOptions: { strict: true } }),
    'api/tsconfig.json': json({ compilerOptions: { strict: true } }),
    'web/playwright.config.ts': 'export default {};\n',
    'server/vitest.config.ts': 'export default {};\n',
    'app/nested/tsconfig.json': json({ compilerOptions: { strict: false } }),
    'app/nested/vitest.config.ts': 'export default {};\n',
  });
  const facts = collectFacts(dir);
  assert.equal(facts.repo.workspace.monorepo, false);
  assert.equal(facts.verification.tsconfig_strict, true, 'the folder tsconfig*.json files state strict; a nested folder is not read');
  assert.deepEqual(facts.verification.test_configs, ['server/vitest.config.ts']);
  assert.deepEqual(facts.verification.e2e_configs, ['web/playwright.config.ts']);
  const mixed = scratch({ 'package.json': json({ name: 'relay-app' }),
    'web/tsconfig.json': json({ compilerOptions: { strict: true } }),
    'server/tsconfig.json': json({ compilerOptions: { strict: false } }) });
  assert.equal(collectFacts(mixed).verification.tsconfig_strict, false, 'a stated false in one folder wins');
  const solution = scratch({ 'package.json': json({ name: 'relay-app' }),
    'web/tsconfig.json': json({ files: [], references: [{ path: './tsconfig.app.json' }] }),
    'web/tsconfig.app.json': json({ compilerOptions: { strict: true } }),
    'app/cypress.config.ts': 'export default {};\n', 'app/jest.config.ts': 'export default {};\n' });
  const solutionFacts = collectFacts(solution);
  assert.equal(solutionFacts.verification.tsconfig_strict, true, 'a folder tsconfig with no strict setting does not count as false');
  assert.deepEqual(solutionFacts.verification.e2e_configs, [], 'runtime folders are read for Playwright configs only');
  assert.deepEqual(solutionFacts.verification.test_configs, [], 'runtime folders are read for Vitest configs only');

  const outside = scratch({ 'web/tsconfig.json': json({ compilerOptions: { strict: false } }), 'web/playwright.config.ts': 'export default {};\n' });
  const linked = scratch({ 'package.json': json({ name: 'relay-app' }) });
  fs.symlinkSync(path.join(outside, 'web'), path.join(linked, 'web'));
  const linkedFacts = collectFacts(linked);
  assert.equal(linkedFacts.verification.tsconfig_strict, null, 'a symlinked web folder is not crossed');
  assert.deepEqual(linkedFacts.verification.e2e_configs, []);
});

test('a .pi/skills folder counts as a skill directory', () => {
  const dir = scratch({ '.pi/skills/review/SKILL.md': '# review\n' });
  assert.deepEqual(collectFacts(dir).verification.skill_dirs, ['.pi/skills/']);
});

// Always-latest (Matt, 10 Dec 2026): eng.version is informational, never a runtime pin. A missing one is no drift; the
// JSON field keeps its name for existing consumers. 0.63.0 says outright that the pin selects nothing and can be
// dropped, and calls one 10 or more minor releases behind stale, never a question.
test('eng.version is informational and droppable, stale 10 or more minors behind, and absent with no drift when missing', () => {
  const [major, minor] = VERSION.split('.').map(Number);
  const near = `${major}.${minor - 3}.0`, far = `${major}.${minor - 10}.2`;
  const nearDir = scratch({ 'eng.config.yml': `eng:\n  version: ${near}\n` });
  assert.equal(collectFacts(nearDir).repo.eng_version_pin, near);
  assert.equal(collectFacts(nearDir).repo.eng_version_behind, 3);
  assert.match(eng(nearDir, 'scan').stdout, new RegExp(`^repo: eng\\.config\\.yml yes \\(eng\\.version ${near.replace(/\./g, '\\.')}, informational: eng runs on latest, so the pin selects nothing and can be dropped\\);`, 'm'));
  const set = scratch({ 'eng.config.yml': `eng:\n  version: ${far}\n` });
  assert.equal(collectFacts(set).repo.eng_version_behind, 10);
  const text = eng(set, 'scan').stdout;
  assert.match(text, new RegExp(`^repo: eng\\.config\\.yml yes \\(eng\\.version ${far.replace(/\./g, '\\.')} is stale, 10 minor releases behind eng ${VERSION.replace(/\./g, '\\.')}: drop it; eng is a machine tool kept on latest, never pinned per repo\\);`, 'm'));
  assert.match(text, /^questions: \d+ \(\d+ undecided, 0 migrate, 0 drift\)/m, 'staleness is never drift');
  const stale = JSON.parse(eng(set, 'scan', '--json').stdout);
  assert.deepEqual(stale.questions.filter(q => q.domain === 'record' || /eng\.version/.test(q.note ?? '')), [], 'staleness is never a question');
  assert.equal(collectFacts(scratch({ 'eng.config.yml': 'eng:\n  version: next\n' })).repo.eng_version_behind, null, 'not a release version');
  assert.match(eng(scratch({ 'eng.config.yml': 'eng:\n  version: -1.0.0\n' }), 'scan').stdout, /eng\.version -1\.0\.0, informational/);
  const none = scratch({ 'eng.config.yml': 'decisions: {}\n' });
  const plain = eng(none, 'scan');
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stdout, /^repo: eng\.config\.yml yes; workspace single$/m);
  assert.doesNotMatch(plain.stdout, /eng\.version|\bpin\b/);
  assert.deepEqual(JSON.parse(eng(none, 'scan', '--json').stdout).facts.repo.eng_version_pin, null);
});

test('a workflow_dispatch-only repo has no PR gate, and the summary prints each workflow trigger', () => {
  const dir = scratch({
    '.github/workflows/manual.yml': 'on: workflow_dispatch\njobs:\n  test:\n    runs-on: ubuntu-latest\n',
    '.github/workflows/release.yml': 'on: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n',
  });
  const facts = collectFacts(dir);
  assert.equal(facts.delivery.pr_gate, false);
  assert.deepEqual(facts.delivery.workflows, [
    { file: 'manual.yml', runs_on: ['ubuntu-latest'], on: ['workflow_dispatch'], tags: false },
    { file: 'release.yml', runs_on: ['ubuntu-latest'], on: ['push'], tags: false },
  ]);
  const text = eng(dir, 'scan').stdout;
  assert.match(text, /manual\.yml \[ubuntu-latest\] on workflow_dispatch/);
  assert.match(text, /PR gate no/);
});

test('pointers are compact by default and --all-pointers restores the whole catalogue', () => {
  const fresh = scratch();
  const compact = eng(fresh, 'scan', '--json');
  assert.equal(compact.status, 0, compact.stderr);
  const doc = JSON.parse(compact.stdout);
  assert.deepEqual(doc.pointers, [], 'no detected, recorded or migrate option points anywhere');
  // 18 KB since 0.37.0: the stack/secrets checklist adds one undecided question with 14 option ids to every fresh repo.
  // 19 KB since 0.56.0: the Python, uv, local CI runner and Slack options add their ids to six undecided questions.
  assert.ok(Buffer.byteLength(compact.stdout) < 19 * 1024, `default --json is ${Buffer.byteLength(compact.stdout)} bytes`);
  const all = eng(fresh, 'scan', '--json', '--all-pointers');
  assert.equal(all.status, 0, all.stderr);
  assert.ok(JSON.parse(all.stdout).pointers.length > 0);
  assert.ok(Buffer.byteLength(all.stdout) > Buffer.byteLength(compact.stdout));
  assert.match(eng(fresh, 'scan').stdout, /pointers: 0\./);
  assert.match(eng(fresh, 'scan', '--all-pointers').stdout, /pointers: [1-9]\d*\./);
  assert.match(eng(fresh, 'scan', '--help').stdout, /--all-pointers/);
  const migrated = scan(scratch(NPM_REPO), NPM_REJECTED);
  assert.ok(migrated.questions.some(q => q.kind === 'migrate'));
  const pmIds = NPM_REJECTED.areas.find(area => area.id === 'package_manager').options.map(option => option.id);
  assert.ok(pmIds.includes('pnpm-viteplus'), 'the migrate area has an option the repo neither detects nor records');
  assert.deepEqual(migrated.pointers.map(p => `${p.area}/${p.option}`), pmIds.map(id => `package_manager/${id}`),
    'default: exactly the migrate area\'s options, nothing else');
  const everyNamed = scan(scratch(NPM_REPO), NPM_REJECTED, undefined, true);
  const expected = NPM_REJECTED.areas
    .filter(area => everyNamed.questions.some(q => q.area === area.id))
    .flatMap(area => area.options.map(option => `${area.id}/${option.id}`))
    // An npm repo is offered pnpm's settings, the default, and not Bun's.
    .filter(id => id !== 'supply_chain/bun-supply-chain-defaults');
  assert.deepEqual(everyNamed.pointers.map(p => `${p.area}/${p.option}`), expected,
    '--all-pointers: exactly every option of every area a question names');
});

test('member resolution normalises paths, takes nested <dir>/* prefixes, and crosses no symlinked folder', () => {
  const outside = scratch({ 'web/package.json': json({ name: 'outside-web', dependencies: { convex: '1.0.0' } }),
    'skills/x.md': '', 'e2e/run.sh': '' });
  const dir = scratch({
    'package.json': json({ name: 'relay-root', workspaces: ['modules/plugins/*', 'apps/./web', 'apps/web', 'linked/*', 'via/web', './!archive/*'] }),
    '!archive/retired/package.json': json({ name: '@relay/retired', dependencies: { retired: '1.0.0' } }),
    'modules/plugins/alpha/package.json': json({ name: '@relay/alpha', dependencies: { yaml: '2.0.0' } }),
    'apps/web/package.json': json({ name: '@relay/web' }),
    'e2e.smoke.chrome.config.ts': '',
  });
  fs.symlinkSync(outside, path.join(dir, 'linked'));
  fs.symlinkSync(outside, path.join(dir, 'via'));
  fs.symlinkSync(outside, path.join(dir, '.agents'));
  fs.symlinkSync(outside, path.join(dir, 'tools'));
  const facts = collectFacts(dir);
  assert.deepEqual(facts.repo.workspace.members, ['apps/web', 'modules/plugins/alpha']);
  assert.ok(facts.stack.dependencies.includes('yaml'));
  assert.ok(!facts.stack.dependencies.includes('convex'), 'nothing read through a symlinked folder');
  assert.ok(!facts.stack.dependencies.includes('retired'), 'a negation stays ignored after normalising');
  assert.deepEqual(facts.verification.skill_dirs, []);
  assert.deepEqual(facts.verification.e2e_configs, ['e2e.smoke.chrome.config.ts']);
});

test('a member tsconfig that states no strict never overrides the root', () => {
  const dir = scratch({
    'package.json': json({ name: 'relay-root', workspaces: ['packages/*'] }),
    'tsconfig.json': json({ compilerOptions: { strict: true } }),
    'packages/core/package.json': json({ name: '@relay/core' }),
    'packages/core/tsconfig.json': json({ compilerOptions: { target: 'es2022' } }),
  });
  assert.equal(collectFacts(dir).verification.tsconfig_strict, true);
});

test('an area with no recorded choice is an undecided question, with the area text and option states', () => {
  const raised = questions(CATALOGUE, collectFacts(scratch()));
  const q = find(raised, 'language', 'undecided');
  assert.ok(q, 'language is undecided');
  assert.equal(q.domain, 'stack');
  assert.equal(q.question, 'Which language should this repo use?');
  assert.deepEqual(q.recorded, null);
  assert.deepEqual(q.options.find(o => o.id === 'typescript-effect'), { id: 'typescript-effect', state: 'default' });
  const withoutStorageOptions = questions(EMPTY_STORAGE_CATALOGUE, collectFacts(scratch()));
  assert.equal(find(withoutStorageOptions, 'object_storage', 'undecided'), undefined, 'an area with no options asks nothing');
});

// No option today's graph rejects or migrates has a signal a file states unambiguously, so the migrate path runs on a copy
// of the graph where npm is rejected. The repo's lockfile is the unambiguous signal.
const NPM_REJECTED = structuredClone(CATALOGUE);
NPM_REJECTED.areas.find(area => area.id === 'package_manager').options.find(option => option.id === 'npm').state = 'rejected';
const NPM_REPO = { 'package.json': json({ name: 'relay-fixture', packageManager: 'npm@10.0.0' }), 'package-lock.json': '{}\n' };

test('a detected rejected option is a migrate question', () => {
  const q = find(questions(NPM_REJECTED, collectFacts(scratch(NPM_REPO))), 'package_manager', 'migrate');
  assert.ok(q, 'package_manager migrates');
  assert.equal(q.domain, 'stack');
  assert.match(q.note, /files show npm: the standard rejects this option/);
  assert.ok(q.options.some(option => option.id === 'npm' && option.state === 'rejected'));
});

test('trivy named by a workflow step\'s uses: is a security migrate question; a run: script is not read', () => {
  const workflow = steps => `on: pull_request\njobs:\n  scan:\n    runs-on: ubuntu-latest\n    steps:\n${steps}`;
  for (const uses of ['aquasecurity/trivy-action@0.35.0', 'AquaSecurity/setup-trivy@v0.2.6', 'docker://aquasec/trivy:0.70.0',
    'docker://ghcr.io/aquasecurity/trivy@sha256:0000000000000000000000000000000000000000000000000000000000000000',
    'docker://public.ecr.aws/aquasecurity/trivy']) {
    const facts = collectFacts(scratch({ '.github/workflows/scan.yml': workflow(`      - uses: ${uses}\n`) }));
    assert.deepEqual(facts.verification.security_tools, ['.github/workflows/scan.yml: trivy'], uses);
    assert.match(find(questions(CATALOGUE, facts), 'supply_chain', 'migrate').note, /files show trivy: the standard rejects this option/);
  }
  const quiet = collectFacts(scratch({ '.github/workflows/scan.yml': workflow(['      - run: trivy fs .', '      - run: echo trivy',
    '      - uses: example-org/scan-action@v1', '      - uses: docker://registry.example.test/trivy:1',
    '      - uses: docker://AQUASEC/trivy:1', '      - uses: DOCKER://aquasec/trivy:1', ''].join('\n')) }));
  assert.deepEqual(quiet.verification.security_tools, [], 'scripts, other actions and other images are not read as trivy');
});

test('a recorded choice with a reason silences migrate; drift still fires', () => {
  const reasoned = scratch({ ...NPM_REPO, 'eng.config.yml': 'decisions:\n  package_manager:\n    choice: pnpm-viteplus\n    reason: "moving"\n' });
  const raised = questions(NPM_REJECTED, collectFacts(reasoned)).filter(q => q.area === 'package_manager');
  assert.deepEqual(raised.map(q => q.kind), ['drift']);
  const npm = scratch({ ...NPM_REPO, 'eng.config.yml': 'decisions:\n  package_manager:\n    choice: npm\n    reason: "legacy"\n' });
  assert.deepEqual(questions(CATALOGUE, collectFacts(npm)).filter(q => q.area === 'package_manager'), []);
});

test('an n8n dependency and a reasoned business_logic decision raise nothing for business_logic', () => {
  const dir = scratch({
    'package.json': json({ name: 'relay-fixture', devDependencies: { n8n: '^1.0.0', '@close/api': '^1.0.0' } }),
    'eng.config.yml': 'decisions:\n  business_logic:\n    choice: versioned-domain-code\n    reason: "n8n only runs the local test harness"\n',
  });
  const result = scan(dir, CATALOGUE);
  assert.deepEqual(result.questions.filter(q => q.area === 'business_logic'), []);
  assert.deepEqual(result.pointers.filter(p => p.area === 'business_logic').map(p => p.option), ['versioned-domain-code']);
});

test('a dependency or an ORM config states no business logic, data or database choice', () => {
  const dir = scratch({
    'package.json': json({ name: 'sqlite-fixture', dependencies: { n8n: '^1.0.0', 'drizzle-orm': '^1.0.0', pg: '^8.0.0' } }),
    'drizzle.config.ts': "export default { dialect: 'sqlite' };\n",
    'eng.config.yml': 'decisions:\n  data:\n    choice: zero\n    reason: "local-first"\n  database:\n    choice: postgres\n    reason: "shared"\n',
  });
  const raised = questions(CATALOGUE, collectFacts(dir));
  assert.equal(raised.find(q => q.kind === 'migrate'), undefined);
  assert.equal(raised.find(q => q.kind === 'drift'), undefined);
  assert.ok(find(raised, 'business_logic', 'undecided'), 'business_logic is still undecided, not a verdict');
});

test('a recorded choice the files disagree with is a drift question', () => {
  const dir = scratch({
    'eng.config.yml': 'decisions:\n  package_manager:\n    choice: pnpm-viteplus\n    reason: "one lockfile"\n',
    'package.json': json({ name: 'drift-fixture', packageManager: 'npm@10.0.0' }),
    'package-lock.json': '{}\n',
  });
  const q = find(questions(CATALOGUE, collectFacts(dir)), 'package_manager', 'drift');
  assert.ok(q, 'package_manager drifts');
  assert.equal(q.recorded.choice, 'pnpm-viteplus');
  assert.match(q.note, /disagrees with the files: npm/);
});

test('two lockfiles without packageManager, or a runs-on expression, state no choice and raise no drift', () => {
  const dir = scratch({
    'eng.config.yml': 'decisions:\n  package_manager:\n    choice: npm\n    reason: "migrating"\n  ci_runners:\n    choice: self-hosted\n    reason: "own box"\n',
    'package.json': json({ name: 'two-locks' }),
    'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
    'package-lock.json': '{}\n',
    '.github/workflows/ci.yml': "jobs:\n  test:\n    runs-on: ${{ github.repository_owner == 'example' && 'self-hosted' || 'ubuntu-latest' }}\n",
  });
  const facts = collectFacts(dir);
  assert.equal(facts.stack.package_manager.id, null);
  assert.deepEqual(facts.stack.package_manager.lockfiles, ['pnpm-lock.yaml', 'package-lock.json']);
  const raised = questions(CATALOGUE, facts);
  assert.equal(find(raised, 'package_manager', 'drift'), undefined);
  assert.equal(find(raised, 'ci_runners', 'drift'), undefined);
});

test('a recorded choice the standard rejects is a drift question even with no file signal', () => {
  const dir = scratch({
    'eng.config.yml': 'decisions:\n  business_logic:\n    choice: n8n-business-logic\n    reason: "legacy relay"\n',
  });
  const q = find(questions(CATALOGUE, collectFacts(dir)), 'business_logic', 'drift');
  assert.ok(q, 'a rejected recorded choice drifts');
  assert.match(q.note, /n8n-business-logic is rejected by the standard/);
});

test('the silence rule: a recorded choice with a reason stays silent unless drift fires', () => {
  const dir = scratch({
    'eng.config.yml': 'decisions:\n  package_manager:\n    choice: pnpm-viteplus\n    reason: "one lockfile"\n',
    'package.json': json({ name: 'silent-fixture', packageManager: 'pnpm@12.0.0' }),
    'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
  });
  const raised = questions(CATALOGUE, collectFacts(dir));
  assert.equal(raised.find(q => q.area === 'package_manager'), undefined, 'the recorded area is silent');
  assert.ok(find(raised, 'language', 'undecided'), 'other areas still ask');
});

test('a recorded choice with no reason is not silent', () => {
  const dir = scratch({
    'eng.config.yml': 'decisions:\n  hosting:\n    choice: railway\n    reason: ""\n',
  });
  const q = find(questions(CATALOGUE, collectFacts(dir)), 'hosting', 'undecided');
  assert.ok(q, 'no reason still asks');
  assert.match(q.note, /has no reason/);
});

test('an old 0.x record gets one grouped drift question naming its keys and current ids', () => {
  const dir = scratch({
    'eng.config.yml': 'stack:\n  defaults:\n    package_manager:\n      tool: pnpm\n    hosting: railway\n    runners: self-hosted\n',
  });
  const raised = questions(CATALOGUE, collectFacts(dir));
  const old = raised.filter(q => q.note?.startsWith('old 0.x record shape'));
  assert.deepEqual(old.map(q => [q.domain, q.area, q.kind]), [['legacy', 'record', 'drift']]);
  assert.ok(!raised.some(q => ['package_manager', 'hosting', 'ci_runners'].includes(q.area)), 'legacy areas are not also undecided');
  assert.match(old[0].note, /move stack\.defaults\.package_manager to decisions\.package_manager, choice pnpm-viteplus \(was pnpm\)/);
  assert.match(old[0].note, /move stack\.defaults\.hosting to decisions\.hosting, choice railway/);
  assert.match(old[0].note, /move stack\.defaults\.runners to decisions\.ci_runners, choice self-hosted/);
  const used = scan(dir, CATALOGUE, fs, true).pointers.filter(p => p.area === 'ci_runners');
  assert.ok(used.length > 0, 'the old runners key lists the ci_runners pointers with --all-pointers');
});

test('an old 0.x record key with no current area gets a retire hint, not a move', () => {
  const dir = scratch({
    'eng.config.yml': 'stack:\n  defaults:\n    datastore: knox\n    runners: self-hosted\n',
  });
  const raised = questions(CATALOGUE, collectFacts(dir));
  const retired = find(raised, 'record', 'drift');
  assert.ok(retired, 'the unknown old key asks');
  assert.equal(retired.domain, 'legacy');
  assert.match(retired.note, /remove stack\.defaults\.datastore or map it to a current area/);
  assert.deepEqual(retired.options, []);
  assert.match(retired.note, /move stack\.defaults\.runners to decisions\.ci_runners/);
});

test('a legacy 0.x record groups top-level keys and stack defaults in both outputs', () => {
  const record = 'renovation:\n  schedule: weekly\ngates:\n  - review\nhygiene: {}\nmerge:\n  squash: true\nverification:\n  commands: [check]\nstack:\n  defaults:\n    language: typescript-effect\n';
  const dir = scratch({ 'eng.config.yml': record });
  const facts = collectFacts(dir);
  assert.deepEqual(facts.delivery.record.old_shape, [
    { key: 'language', tool: 'typescript-effect' },
    { key: 'renovation', tool: null, legacy: true }, { key: 'gates', tool: null, legacy: true },
    { key: 'hygiene', tool: null, legacy: true }, { key: 'merge', tool: null, legacy: true },
    { key: 'verification', tool: null, legacy: true },
  ]);
  const old = JSON.parse(eng(dir, 'scan', '--json').stdout).questions.filter(q => q.domain === 'legacy');
  assert.deepEqual(old.map(q => [q.area, q.kind, q.options]), [['record', 'drift', []]]);
  assert.match(old[0].note, /top-level keys renovation, gates, hygiene, merge, verification/);
  assert.match(old[0].note, /move stack\.defaults\.language to decisions\.language, choice typescript-effect/);
  assert.equal(eng(dir, 'scan').stdout.match(/^  legacy\/record:/gm)?.length, 1);
  const empty = scratch({ 'eng.config.yml': `${record}decisions: {}\n` });
  assert.equal(questions(CATALOGUE, collectFacts(empty)).filter(q => q.domain === 'legacy').length, 1, 'an empty decisions map is no record');
  const recorded = scratch({ 'eng.config.yml': `${record}decisions:\n  language:\n    choice: typescript-effect\n    reason: "typed end to end"\n` });
  const remaining = collectFacts(recorded).delivery.record.old_shape;
  assert.deepEqual(remaining, [{ key: 'language', tool: 'typescript-effect' }],
    'one recorded decision silences only the top-level keys');
});

test('a recorded pre-0.32 reversibility id drifts and names the merged reversibility-classes option', () => {
  const dir = scratch({ 'eng.config.yml': 'decisions:\n  reversibility:\n    choice: class-b-human-call\n    reason: "set before 0.32.0"\n' });
  const q = find(questions(CATALOGUE, collectFacts(dir)), 'reversibility', 'drift');
  assert.ok(q, 'reversibility drifts');
  assert.match(q.note, /recorded class-b-human-call is not in standard\/delivery\/reversibility\.json; the 0\.x id class-b-human-call is now reversibility-classes/);
});

test('a decisions key that is not an area, or a 0.x option id, is a drift question naming it', () => {
  const dir = scratch({
    'eng.config.yml': 'decisions:\n  runners:\n    choice: self-hosted\n    reason: "own boxes"\n  vibes:\n    choice: good\n    reason: "x"\n'
      + '  ci_runners:\n    choice: self-hosted\n    reason: "own boxes"\n  release_cutting:\n    choice: changesets\n    reason: "semver"\n',
  });
  const raised = questions(CATALOGUE, collectFacts(dir));
  // The old runners key drifts beside a ci_runners record; alone, its valid record carries over (test/advisories.test.mjs).
  assert.match(find(raised, 'runners', 'drift').note, /decisions\.runners is not an area in standard\/<domain>\/<area>\.json; the 0\.x area runners is now ci_runners/);
  const vibes = find(raised, 'vibes', 'drift');
  assert.match(vibes.note, /decisions\.vibes is not an area/);
  assert.equal(vibes.domain, null);
  assert.match(find(raised, 'release_cutting', 'drift').note, /the 0\.x id changesets is now changesets-semver/);
});

test('workspace, tsconfig strictness and release tooling report only what the files state', () => {
  const pnpm = collectFacts(scratch({ 'package.json': json({ name: 'w' }), 'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n" }));
  assert.equal(pnpm.repo.workspace.monorepo, true);
  const strict = files => collectFacts(scratch({ 'tsconfig.json': json(files) })).verification.tsconfig_strict;
  assert.equal(strict({ extends: './base.json' }), null);
  assert.equal(strict({ extends: './base.json', compilerOptions: { strict: false } }), false);
  assert.equal(strict({ extends: './base.json', compilerOptions: { strict: true } }), true);
  assert.equal(strict({ compilerOptions: {} }), false);
  const release = files => collectFacts(scratch(files)).delivery.release_tooling;
  assert.deepEqual(release({ 'release-please-config.json': '{}\n' }), ['release-please']);
  assert.deepEqual(release({ 'package.json': json({ devDependencies: { 'release-please': '^16.0.0' } }) }), ['release-please']);
  assert.deepEqual(release({ '.releaserc.json': '{}\n' }), ['semantic-release']);
  assert.deepEqual(release({ 'package.json': json({ devDependencies: { 'semantic-release': '^24.0.0' } }) }), ['semantic-release']);
});

test('eng scan --json prints exactly its documented keys, and the human report has their blocks', () => {
  const r = engProcess(BUN, 'scan', '--json');
  assert.equal(r.status, 0, r.stderr);
  const doc = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(doc).sort(), ['advisories', 'carried_over', 'experimental', 'facts', 'machine', 'nearest_config', 'outside_catalogue', 'pointers', 'questions', 'recheck_due', 'superseded']);
  assert.deepEqual(doc.recheck_due, [], 'no record states reviewed_on, so nothing ages');
  assert.deepEqual(Object.keys(doc.machine), ['pstack']);
  assert.deepEqual(Object.keys(doc.facts).sort(), ['delivery', 'repo', 'stack', 'verification']);
  assert.ok(Array.isArray(doc.questions) && doc.questions.length > 0);
  assert.ok(Array.isArray(doc.pointers) && doc.pointers.length > 0);
  for (const q of doc.questions) {
    const optional = ['detected', 'multi', 'matched'].filter(key => Object.hasOwn(q, key));
    assert.equal(Object.hasOwn(q, 'matched'), q.kind === 'undecided', `${q.area}: only an undecided question says matched`);
    assert.deepEqual(Object.keys(q).sort(), ['area', 'domain', 'kind', 'note', 'options', 'question', 'recorded', ...optional].sort());
    assert.equal(q.multi === true, ['secrets', 'codebase', 'verification', 'supply_chain', 'edge_and_abuse', 'app_and_ci', 'agent_trust', 'ci_gate'].includes(q.area), `${q.area}: only a checklist area says multi`);
    assert.ok(['undecided', 'migrate', 'drift'].includes(q.kind), 'the fixture records no pick a shift wakes, so nothing revisits');
  }
  const human = engProcess(BUN, 'scan');
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /^eng scan: /);
  assert.match(human.stdout, /^questions: \d+ \(/m);
  assert.match(human.stdout, /^undecided(?::|, files already show an option \(\d+\): confirm in the code, then record)$/m);
  assert.match(human.stdout, /^pointers: \d+\.$/m);
});

test('Vite+ inline tests and lint come from the vite-plus package or a vp script, never a near miss', () => {
  const dep = scratch({ 'package.json': json({ name: 'viteplus-fixture', devDependencies: { 'vite-plus': '^1.0.0' } }) });
  const depFacts = collectFacts(dep);
  assert.deepEqual(depFacts.verification.test_configs, ['vp-test']);
  assert.ok(depFacts.verification.static_tools.includes('vp-check'));
  assert.match(eng(dep, 'scan').stdout, /static vp-check; test configs: vp-test/);

  const scripts = scratch({
    'package.json': json({ name: 'scripts-fixture', workspaces: ['apps/*'], scripts: { test: 'vp test --run' } }),
    'apps/web/package.json': json({ name: '@scripts/web', scripts: { check: 'vp check && echo ok', nope: 7 } }),
  });
  const scriptFacts = collectFacts(scripts);
  assert.deepEqual(scriptFacts.verification.test_configs, ['vp-test']);
  assert.ok(scriptFacts.verification.static_tools.includes('vp-check'), 'a member script counts too');

  const miss = scratch({ 'package.json': json({ name: 'near-miss', scripts: { test: 'myvp testing', check: 'npx vp-testing' } }) });
  const missFacts = collectFacts(miss);
  assert.deepEqual(missFacts.verification.test_configs, []);
  assert.deepEqual(missFacts.verification.static_tools, []);
  assert.match(eng(miss, 'scan').stdout, /test configs: none/);
});

test('a Convex data choice answers the database area, but a reasonless database choice still asks', () => {
  const blank = questions(CATALOGUE, collectFacts(scratch()));
  assert.ok(find(blank, 'database', 'undecided'), 'database is undecided with no record');
  const copied = scratch({ 'eng.config.yml': 'decisions:\n  data:\n    choice: convex\n    reason: "live multi-user updates"\n' });
  assert.equal(find(questions(CATALOGUE, collectFacts(copied)), 'database', 'undecided'), undefined);
  const reasonless = scratch({
    'eng.config.yml': 'decisions:\n  data:\n    choice: convex\n    reason: "live"\n  database:\n    choice: postgres\n    reason: ""\n',
  });
  const q = find(questions(CATALOGUE, collectFacts(reasonless)), 'database', 'undecided');
  assert.ok(q, 'a recorded database choice with no reason still asks');
  assert.match(q.note, /has no reason/);
});

// 0.69.0: release_cutting is optional, so only files that show a release wake it, whatever package.json says.
test('release_cutting is asked only when the files show a release, and then names them', () => {
  const asked = files => find(questions(CATALOGUE, collectFacts(scratch(files))), 'release_cutting', 'undecided');
  const workflow = (name, on) => ({ [`.github/workflows/${name}`]: `on:\n  push:\n    ${on}\njobs: {}\n` });
  for (const files of [{},
    { 'package.json': json({ name: 'relay' }) }, { 'package.json': json({ name: 'relay', private: true }) },
    { 'package.json': json({ name: 'relay', bin: { relay: 'cli.mjs' }, exports: { '.': './index.js' } }) },
    { 'pyproject.toml': '[project]\nname = "relay-job"\n' }, { 'Cargo.toml': '[package]\nname = "relay"\n\n[[bin]]\nname = "relay"\n' },
    workflow('ci.yml', 'branches: [main]')])
    assert.equal(asked(files), undefined, `${Object.keys(files)}: nothing shows a release`);
  for (const [files, options, shown] of [
    [workflow('release.yml', 'tags: ["v*"]'), [], ['.github/workflows/release.yml']],
    [workflow('ship.yml', 'tags: ["v*"]'), [], ['.github/workflows/ship.yml']],
    [workflow('publish.yml', 'branches: [main]'), [], ['.github/workflows/publish.yml']],
    [{ 'release-please-config.json': '{}\n' }, [], ['release-please']],
    [{ 'package.json': json({ name: 'relay', private: true, devDependencies: { 'semantic-release': '^24.0.0' } }) }, [], ['semantic-release']],
    [{ '.changeset/config.json': '{}\n' }, ['changesets-semver'], ['changesets']],
  ]) assert.deepEqual(asked(files)?.detected, { options, files: shown }, Object.keys(files).join());
  // The default names no tool, so a repo that tags with any tool records it in silence; Changesets is its own option.
  const record = { 'eng.config.yml': 'decisions:\n  release_cutting:\n    choice: semver-tags-on-judgment\n    reason: "synthetic"\n' };
  const raised = files => questions(CATALOGUE, collectFacts(scratch({ ...files, ...record }))).filter(q => q.area === 'release_cutting');
  assert.deepEqual(raised({ ...workflow('release.yml', 'tags: ["v*"]'), 'release-please-config.json': '{}\n' }), []);
  assert.match(raised({ '.changeset/config.json': '{}\n' })[0].note, /disagrees with the files: changesets-semver/);
  // A Changesets record made while it was the default stays a settled record, listed as a trial.
  const kept = scan(scratch({ '.changeset/config.json': '{}\n', 'eng.config.yml': 'decisions:\n  release_cutting:\n    choice: changesets-semver\n    reason: "synthetic"\n' }), CATALOGUE);
  assert.deepEqual(kept.questions.filter(q => q.area === 'release_cutting'), []);
  assert.ok(kept.experimental.some(e => e.choice === 'changesets-semver'));
});

test('a reasoned not-applicable decision silences a known area, even one with no options; no reason asks', () => {
  const record = (area, reason) => `decisions:\n  ${area}:\n    choice: not-applicable\n    reason: ${JSON.stringify(reason)}\n`;
  const empty = scan(scratch({ 'eng.config.yml': record('object_storage', 'no files or buckets') }), EMPTY_STORAGE_CATALOGUE);
  assert.equal(empty.questions.find(q => q.area === 'object_storage'), undefined, 'a known area with no options is silent');
  assert.deepEqual(empty.experimental, []);

  const web = scratch({ 'eng.config.yml': record('web_ui', 'no browser surface') });
  assert.equal(questions(CATALOGUE, collectFacts(web)).find(q => q.area === 'web_ui'), undefined);

  const blank = scratch({ 'eng.config.yml': record('web_ui', '   ') });
  const blankQuestion = find(questions(CATALOGUE, collectFacts(blank)), 'web_ui', 'undecided');
  assert.ok(blankQuestion, 'a blank reason still asks');
  assert.match(blankQuestion.note, /not-applicable has no reason/);

  const emptyNoReason = scratch({ 'eng.config.yml': 'decisions:\n  object_storage:\n    choice: not-applicable\n' });
  const emptyRaised = questions(EMPTY_STORAGE_CATALOGUE, collectFacts(emptyNoReason));
  assert.ok(find(emptyRaised, 'object_storage', 'undecided'), 'an empty known area asks when the reason is missing');
  assert.equal(find(emptyRaised, 'object_storage', 'drift'), undefined, 'not-applicable is a known choice, not drift');
});

test('a not-applicable decision contradicted by the files drifts and names the evidence', () => {
  const web = scratch({
    'package.json': json({ name: 'astro-fixture', dependencies: { astro: '^5.0.0' } }),
    'eng.config.yml': 'decisions:\n  web_ui:\n    choice: not-applicable\n    reason: "no browser surface"\n',
  });
  const webDrift = find(questions(CATALOGUE, collectFacts(web)), 'web_ui', 'drift');
  assert.ok(webDrift, 'Astro in the manifest is web_ui evidence');
  assert.match(webDrift.note, /recorded not-applicable disagrees with the files: astro/);

  const data = scratch({
    'package.json': json({ name: 'convex-fixture', dependencies: { convex: '^1.0.0' } }),
    'eng.config.yml': 'decisions:\n  data:\n    choice: not-applicable\n    reason: "no stored data"\n',
  });
  const dataDrift = find(questions(CATALOGUE, collectFacts(data)), 'data', 'drift');
  assert.ok(dataDrift, 'an existing detection contradicts not-applicable');
  assert.match(dataDrift.note, /disagrees with the files: convex/);

  const release = scratch({
    '.github/workflows/publish-worker.yml': 'on: workflow_dispatch\njobs: {}\n',
    'eng.config.yml': 'decisions:\n  release_cutting:\n    choice: not-applicable\n    reason: "no releases"\n',
  });
  const releaseDrift = find(questions(CATALOGUE, collectFacts(release)), 'release_cutting', 'drift');
  assert.match(releaseDrift?.note, /disagrees with the files: \.github\/workflows\/publish-worker\.yml/);
});

test('Cloudflare markers reopen an opted-out edge area without inferring Alchemy', () => {
  const record = choice => `decisions:\n  edge:\n    choice: ${choice}\n    reason: "synthetic edge fixture"\n`;
  for (const file of ['cloudflare.config.ts', 'wrangler.toml', 'wrangler.jsonc', 'wrangler.worker.json', 'functions/.keep']) {
    const dir = scratch({ [file]: '', 'eng.config.yml': record('not-applicable') });
    const result = scan(dir, CATALOGUE);
    assert.ok(find(result.questions, 'edge', 'drift')?.note.includes(file.replace('/.keep', '/')), file);
    assert.ok(!result.pointers.some(pointer => pointer.area === 'edge'), 'a platform marker alone does not name an option');
  }
  const multiple = scratch({
    'cloudflare.config.ts': '',
    'wrangler.toml': '',
    'functions/.keep': '',
    'eng.config.yml': record('not-applicable'),
  });
  const report = JSON.parse(eng(multiple, 'scan', '--json').stdout);
  assert.deepEqual(report.facts.stack.infra, ['cloudflare.config.ts', 'functions/', 'wrangler.toml']);
  assert.match(find(report.questions, 'edge', 'drift').note, /cloudflare\.config\.ts, wrangler\.toml, functions\//);
  fs.writeFileSync(path.join(multiple, 'eng.config.yml'), record('cloudflare-workers-alchemy'));
  assert.equal(find(scan(multiple, CATALOGUE).questions, 'edge', 'drift'), undefined);
});

// 0.65.0 split native_terminal; its folders and packages now wake mobile, desktop or terminal_ui as file hints only.
test('mobile, desktop and terminal UI markers wake their area as hints, never rebut an opt-out or select a stack', () => {
  const deps = [['mobile', 'expo'], ['mobile', 'nitro-ui-renderer'], ['mobile', 'nitro-ui-cli'], ['mobile', 'nitro-ui-core'],
    ['desktop', 'electron'], ['desktop', 'tauri'], ['desktop', '@tauri-apps/cli'], ['desktop', '@tauri-apps/api'],
    ['terminal_ui', '@opentui/core'], ['terminal_ui', '@opentui/react'], ['terminal_ui', '@opentui/solid']];
  for (const [area, file, contents, evidence] of [
    ['mobile', 'apps/mobile/.keep', '', 'apps/mobile/'],
    ['mobile', 'apps/mobile-nitro/.keep', '', 'apps/mobile-nitro/'],
    ['desktop', 'src-tauri/.keep', '', 'src-tauri/'],
    ...deps.map(([at, dep]) => [at, 'package.json', json({ devDependencies: { [dep]: '1.0.0' } }), dep]),
  ]) {
    const woke = scan(scratch({ [file]: contents }), CATALOGUE).questions.filter(q => ['mobile', 'desktop', 'terminal_ui'].includes(q.area));
    assert.deepEqual(woke.map(q => [q.area, q.kind, q.detected]), [[area, 'undecided', { options: [], files: [evidence] }]], evidence);
    const record = `decisions:\n  ${area}:\n    choice: not-applicable\n    reason: "synthetic: no such surface"\n`;
    const result = scan(scratch({ [file]: contents, 'eng.config.yml': record }), CATALOGUE);
    assert.deepEqual(result.questions.filter(q => q.area === area), [], `${evidence} never rebuts not-applicable`);
    assert.ok(!result.pointers.some(pointer => pointer.area === area));
  }
});

test('auth and billing dependencies name their option, reopen an opt-out and flag a contradicting record', () => {
  const record = (area, choice) => `decisions:\n  ${area}:\n    choice: ${choice}\n    reason: "synthetic fixture"\n`;
  const manifest = deps => json({ name: 'billing-fixture', private: true, dependencies: deps });
  for (const [area, files, option] of [
    ['auth', { 'package.json': manifest({ '@convex-dev/auth': '2.1.0' }) }, 'convex-auth'],
    ['auth', { 'package.json': manifest({ 'better-auth': '1.7.30' }) }, 'better-auth'],
    ['auth', { 'package.json': manifest({ '@convex-dev/better-auth': '1.0.0' }) }, 'better-auth'],
    ['auth', { 'package.json': manifest({ '@clerk/nextjs': '7.12.2' }) }, 'clerk'],
    ['auth', { 'package.json': manifest({ '@workos-inc/authkit-react': '1.0.0' }) }, 'workos-authkit'],
    ['auth', { 'package.json': manifest({ '@convex-dev/workos-authkit': '1.0.0' }) }, 'workos-authkit'],
    ['auth', { 'package.json': manifest({ '@workos-inc/authkit-nextjs': '1.0.0' }) }, 'workos-authkit'],
    ['billing', { 'package.json': manifest({ 'autumn-js': '1.6.109' }) }, 'autumn'],
    ['billing', { 'autumn.config.ts': '' }, 'autumn'],
    ['billing', { 'package.json': manifest({ '@polar-sh/sdk': '1.0.0' }) }, 'polar-mor'],
  ]) {
    const where = `${area} ${Object.keys(files)[0]} -> ${option}`;
    const optedOut = scan(scratch({ ...files, 'eng.config.yml': record(area, 'not-applicable') }), CATALOGUE);
    assert.ok(find(optedOut.questions, area, 'drift'), `${where}: reopens not-applicable`);
    const matching = scan(scratch({ ...files, 'eng.config.yml': record(area, option) }), CATALOGUE);
    assert.equal(find(matching.questions, area, 'drift'), undefined, `${where}: a matching record is silent`);
    assert.ok(matching.pointers.some(pointer => pointer.area === area && pointer.option === option), `${where}: points at the option`);
    const other = area === 'auth' ? (option === 'clerk' ? 'better-auth' : 'clerk') : 'stripe-billing-entitlements';
    const contradicted = find(scan(scratch({ ...files, 'eng.config.yml': record(area, other) }), CATALOGUE).questions, area, 'drift');
    assert.match(contradicted?.note ?? '', new RegExp(`recorded ${other} disagrees with the files: ${option}`), `${where}: drift`);
  }
  // The generic WorkOS SDK serves audit logs and directory sync too, so it does not name AuthKit.
  assert.equal(find(scan(scratch({ 'package.json': manifest({ '@workos-inc/node': '8.0.0' }), 'eng.config.yml': record('auth', 'clerk') }), CATALOGUE).questions, 'auth', 'drift'), undefined);
  // Autumn bills over Stripe, so a stripe dependency beside a recorded autumn is not drift, but it still reopens an opt-out.
  const stripe = { 'package.json': manifest({ stripe: '20.0.0' }) };
  assert.equal(find(scan(scratch({ ...stripe, 'eng.config.yml': record('billing', 'autumn') }), CATALOGUE).questions, 'billing', 'drift'), undefined);
  assert.match(find(scan(scratch({ ...stripe, 'eng.config.yml': record('billing', 'not-applicable') }), CATALOGUE).questions, 'billing', 'drift')?.note ?? '',
    /disagrees with the files: stripe/);
  assert.equal(find(scan(scratch({ 'eng.config.yml': record('billing', 'not-applicable') }), CATALOGUE).questions, 'billing', 'drift'), undefined);
});

// The e2e package name belonged to an unrelated package before the runner took it, so the bare dependency names nothing;
// a scoped @e2e-dev/* package, or e2e beside its config or its .e2e/ run folder, names the runner.
test('the e2e runner is detected from @e2e-dev/* or e2e with its config or run folder, never from a bare e2e dependency', () => {
  const manifest = (deps, extra = {}) => json({ name: 'e2e-fixture', private: true, devDependencies: deps, ...extra });
  const runner = files => collectFacts(scratch(files)).verification.e2e_runner;
  assert.deepEqual(runner({ 'package.json': manifest({ e2e: '0.26.1' }) }), [], 'a bare e2e dependency proves nothing');
  assert.deepEqual(runner({ 'e2e.config.ts': '', '.e2e/cache/run.json': '{}' }), [], 'config and run folder without the package');
  assert.deepEqual(runner({ 'package.json': manifest({ '@e2e-dev/web': '0.26.1' }) }), ['@e2e-dev/web']);
  assert.deepEqual(runner({ 'package.json': manifest({ e2e: '0.26.1' }), 'e2e.config.ts': '' }), ['e2e', 'e2e.config.ts']);
  assert.deepEqual(runner({ 'package.json': manifest({ e2e: '0.26.1' }), '.e2e/cache/run.json': '{}' }), ['.e2e/', 'e2e']);
  assert.deepEqual(runner({ 'package.json': manifest({ e2e: '0.26.1' }), 'playwright.config.ts': '' }), [],
    'another runner\'s config does not pair with e2e');
  assert.deepEqual(runner({
    'package.json': json({ name: 'e2e-mono', private: true, workspaces: ['apps/*'] }),
    'apps/web/package.json': manifest({ e2e: '0.26.1' }),
    'apps/web/.e2e/cache/run.json': '{}',
  }), ['apps/web/.e2e/', 'e2e'], 'a member\'s run folder counts');
  const mono = (extra = {}) => ({ 'package.json': json({ name: 'e2e-mono', private: true, workspaces: ['apps/*'], ...extra }) });
  assert.deepEqual(runner({ ...mono(), 'apps/old/package.json': manifest({ e2e: '0.0.8' }), 'apps/web/package.json': manifest({}),
    'apps/web/e2e.config.ts': '' }), [], 'a dependency in one member never pairs with a config in another');
  assert.deepEqual(runner({ ...mono({ devDependencies: { e2e: '0.26.1' } }), 'apps/web/package.json': manifest({}),
    'apps/web/e2e.config.ts': '' }), ['apps/web/e2e.config.ts', 'e2e'], 'a member sees the root dependency');
  assert.deepEqual(runner({ ...mono({ devDependencies: { e2e: 'npm:e2e@0.26.1' } }), 'apps/e2e/package.json': json({ name: 'e2e', version: '1.0.0' }),
    'e2e.config.ts': '' }), ['e2e', 'e2e.config.ts'], 'an npm: alias is the registry package even beside a member named e2e');
  for (const spec of ['workspace:*', '^1.0.0'])
    assert.deepEqual(runner({ ...mono({ devDependencies: { e2e: spec } }), 'apps/e2e/package.json': json({ name: 'e2e', version: '1.0.0' }),
      'e2e.config.ts': '' }), [], `${spec} resolves to the local member named e2e`);
  assert.deepEqual(runner({ 'package.json': manifest({ e2e: 'file:../e2e' }), 'e2e.config.ts': '' }), [], 'a file: spec is local');
  assert.deepEqual(runner({ 'package.json': manifest({ e2e: '../synthetic-helper' }), 'e2e.config.ts': '' }), [], 'a bare path is local');
  assert.deepEqual(runner({ 'package.json': manifest({ e2e: 'synthetic-helper.tgz' }), 'e2e.config.ts': '' }), [], 'a tarball is local');
  assert.deepEqual(runner({ 'package.json': manifest({ e2e: '~0.26.1' }), 'e2e.config.ts': '' }), ['e2e', 'e2e.config.ts'], 'a tilde range is the registry');
  assert.deepEqual(runner({ 'package.json': manifest({ e2e: '~/synthetic-helper' }), 'e2e.config.ts': '' }), [], 'a home path is local');
  assert.deepEqual(runner({ ...mono({ workspaces: ['verification/*'], devDependencies: { e2e: '0.26.1' } }),
    'verification/browser/package.json': manifest({ e2e: 'workspace:*' }), 'verification/browser/e2e.config.ts': '' }), [],
    'a member-owned verification folder is the member\'s evidence, not the root\'s');
  assert.deepEqual(runner({ ...mono({ workspaces: ['verification'], devDependencies: { e2e: '0.26.1' } }),
    'verification/package.json': manifest({ e2e: '0.26.1' }), 'verification/browser/e2e.config.ts': '' }),
    ['e2e', 'verification/browser/e2e.config.ts'], 'a folder inside a member is searched with that member\'s dependency');
  assert.deepEqual(runner({ ...mono({ workspaces: ['verification'] }),
    'verification/package.json': manifest({ e2e: 'file:../synthetic-helper' }), 'verification/browser/e2e.config.ts': '' }), [],
    'and that member\'s local spec rules it out');
  assert.deepEqual(runner({ 'package.json': manifest({ e2e: 'example/e2e' }), 'e2e.config.ts': '' }), [], 'a git shorthand is not the registry package');
  assert.deepEqual(runner({ ...mono({ devDependencies: { e2e: 'npm:chalk@5.6.2' } }), 'apps/e2e/package.json': json({ name: 'e2e', version: '1.0.0' }),
    'e2e.config.ts': '' }), [], 'an npm: alias to another package is not the runner');
  assert.deepEqual(runner({ ...mono({ devDependencies: { e2e: '0.26.1' } }),
    'apps/web/package.json': manifest({ e2e: 'file:../../synthetic-helper' }), 'apps/web/e2e.config.ts': '' }), [],
    'a member\'s own e2e declaration wins over the root\'s');
  assert.deepEqual(runner({ ...mono(), 'apps/web/package.json': manifest({ '@e2e-dev/web': 'workspace:*' }),
    'apps/e2e-web/package.json': json({ name: '@e2e-dev/web', version: '0.0.0' }) }), [], 'a local @e2e-dev/* member is not the runner');
  assert.deepEqual(runner({ ...mono(), 'apps/web/package.json': manifest({ '@e2e-dev/web': '^0.26.1' }),
    'apps/e2e-web/package.json': json({ name: '@e2e-dev/web', version: '0.0.0' }) }), [], 'nor is a plain range that resolves to it');
  assert.deepEqual(runner({ 'package.json': manifest({ '@e2e-dev/web': 'npm:@e2e-dev/web@0.26.1' }) }), ['@e2e-dev/web']);
  assert.deepEqual(runner({ 'package.json': manifest({ e2e: '0.0.8' }), 'e2e.legacy.config.ts.bak': '', 'e2e.config.json': '' }), [],
    'only a runnable config extension counts');
  assert.deepEqual(runner({ 'package.json': manifest({ e2e: '0.26.1' }), 'e2e.smoke.config.mts': '' }), ['e2e', 'e2e.smoke.config.mts']);
  assert.deepEqual(runner({ 'package.json': manifest({ e2e: '0.26.1' }), 'verification/browser/.e2e/cache/run.json': '{}' }),
    ['e2e', 'verification/browser/.e2e/'], 'the root package owns its verification folders');
  assert.deepEqual(runner({ 'package.json': manifest({ e2e: '0.26.1' }), 'web/e2e.config.ts': '' }), ['e2e', 'web/e2e.config.ts'],
    'and its top-level runtime folders');

  const record = choices => `decisions:\n  verification:\n    choices: [${choices}]\n    reason: "synthetic fixture"\n`;
  const files = { 'package.json': manifest({ e2e: '0.26.1' }), 'e2e.config.ts': '' };
  const both = scan(scratch({ ...files, 'eng.config.yml': record('effect-vitest-e2e, e2e-runner') }), CATALOGUE);
  assert.equal(find(both.questions, 'verification', 'drift'), undefined, 'a checklist records both lanes');
  assert.ok(both.pointers.some(pointer => pointer.area === 'verification' && pointer.option === 'e2e-runner'));
  assert.equal(find(scan(scratch({ ...files, 'eng.config.yml': record('effect-vitest-e2e') }), CATALOGUE).questions, 'verification', 'drift')?.note,
    'the files show e2e-runner, which choices does not list');
  const bare = scan(scratch({ 'package.json': manifest({ e2e: '0.26.1' }), 'eng.config.yml': record('effect-vitest-e2e') }), CATALOGUE);
  assert.equal(find(bare.questions, 'verification', 'drift'), undefined, 'a bare e2e dependency raises no drift');
  // A record written before the area became a checklist keeps its single choice.
  const legacy = 'decisions:\n  verification:\n    choice: effect-vitest-e2e\n    reason: "synthetic fixture"\n';
  assert.equal(find(scan(scratch({ 'package.json': manifest({ e2e: '0.26.1' }), 'eng.config.yml': legacy }), CATALOGUE).questions, 'verification', 'drift'),
    undefined, 'a legacy choice stays silent beside a bare e2e dependency');
  assert.equal(find(scan(scratch({ ...files, 'eng.config.yml': legacy }), CATALOGUE).questions, 'verification', 'drift')?.note,
    'the files show e2e-runner, which choices does not list');
});

test('Namespace runner labels name namespace, never github-hosted', () => {
  for (const label of ['namespace-profile-default', 'nscloud-ubuntu-22.04-amd64-4x8', 'nscloud-macos-sequoia-arm64-6x14']) {
    const dir = scratch({ '.github/workflows/ci.yml': `on: push\njobs:\n  test:\n    runs-on: ${label}\n` });
    const used = scan(dir, CATALOGUE).pointers.filter(pointer => pointer.area === 'ci_runners').map(pointer => pointer.option);
    assert.deepEqual(used, ['namespace'], label);
  }
});

test('Python manifests and pytest configs report as facts, separately from JS dependencies', () => {
  const dir = scratch({
    // A multiline array with an extras bracket before pytest, and a commented-out pytest line: neither ends the array
    // early nor becomes a dependency.
    'pyproject.toml': '[project]\nname = "relay-job"\n'
      + 'dependencies = [\n  "requests[socks]",\n  "pydantic",\n]\n\n'
      + '[project.optional-dependencies]\n'
      + 'dev = [\n  # "pytest>=8",\n  "ruff",\n]\n\n'
      + '[tool.pytest.ini_options]\naddopts = "-q"\n',
    'requirements.txt': '# runtime\nPyYAML==6.0\n-r extra.txt\n',
  });
  const facts = collectFacts(dir);
  assert.equal(facts.stack.python.declared, true);
  assert.equal(facts.stack.python.pyproject, true);
  assert.deepEqual(facts.stack.python.dependencies, ['pydantic', 'pyyaml', 'requests', 'ruff']);
  assert.equal(facts.stack.python.runtime_dependencies, null, 'a -r include leaves the runtime dependencies unknown');
  const noInclude = scratch({ 'pyproject.toml': fs.readFileSync(path.join(dir, 'pyproject.toml'), 'utf8') });
  assert.deepEqual(collectFacts(noInclude).stack.python.runtime_dependencies, ['pydantic', 'requests'], 'the dev extra is not runtime');
  assert.deepEqual(facts.stack.dependencies, [], 'Python names stay out of the JS dependency list');
  assert.deepEqual(facts.verification.test_configs, ['pyproject.toml [tool.pytest.ini_options]']);
  const text = eng(dir, 'scan').stdout;
  assert.doesNotMatch(text, /dependencies 0;/);
  assert.doesNotMatch(text, /test configs: none/);
  assert.match(text, /dependencies 4 \(4 python\)/);
});

test('pytest.ini, a pytest dependency and [tool.pytest] each count as a test setup, and no Python files stays quiet', () => {
  const ini = scratch({ 'pytest.ini': '[pytest]\n', 'requirements.txt': 'requests\n# pytest>=8\n' });
  const iniFacts = collectFacts(ini);
  assert.deepEqual(iniFacts.verification.test_configs, ['pytest.ini'], 'a commented-out pytest line is not a dependency');
  assert.deepEqual(iniFacts.stack.python.dependencies, ['requests']);
  assert.equal(iniFacts.stack.python.pyproject, false);

  const dependency = scratch({ 'requirements.txt': 'Pytest>=8\n' });
  assert.deepEqual(collectFacts(dependency).verification.test_configs, ['pytest']);

  const modern = scratch({ 'pyproject.toml': '[tool.pytest]\nminversion = "8.0"\n' });
  assert.deepEqual(collectFacts(modern).verification.test_configs, ['pyproject.toml [tool.pytest]']);

  const empty = collectFacts(scratch());
  assert.deepEqual(empty.stack.python, { present: false, declared: false, pyproject: false, dependencies: [], runtime_dependencies: [],
    uv_lock: false, sources: [], scripts: [] });
  assert.deepEqual(empty.verification.test_configs, []);
});

// 0.63.0: Python with no manifest. .py files by name, test suites by file name, and a PEP 723 block's dependencies.
test('Python shows from .py files, test_*.py suites and PEP 723 script blocks, with no pyproject.toml or uv.lock', () => {
  const plain = collectFacts(scratch({ 'tools/sync.py': 'print(1)\n', 'tests/test_sync.py': 'import unittest\n' }));
  assert.equal(plain.stack.python.present, true);
  assert.equal(plain.stack.python.declared, false);
  assert.deepEqual(plain.stack.python.sources, ['tests/*.py', 'tools/*.py']);
  assert.deepEqual(plain.verification.test_configs, ['tests/test_*.py']);
  // .py files with no manifest show Python but name no option: detection reads the manifests, as in v0.62.1.
  assert.ok(!questions(CATALOGUE, plain).some(q => q.area === 'language' && q.detected?.options.includes('python-stdlib')));
  assert.match(eng(scratch({ 'tools/sync.py': 'print(1)\n' }), 'scan').stdout, /; python yes \(tools\/\*\.py, no manifest\);/);

  const block = '#!/usr/bin/env -S uv run --script\n# /// script\n# requires-python = ">=3.13"\n# dependencies = [\n#   "httpx>=0.28",\n#   "rich",\n# ]\n# ///\nimport httpx\n';
  const scripted = collectFacts(scratch({ 'scripts/fetch.py': block }));
  assert.equal(scripted.stack.python.declared, true, 'a PEP 723 block declares Python');
  assert.deepEqual(scripted.stack.python.scripts, ['scripts/fetch.py']);
  assert.deepEqual(scripted.stack.python.dependencies, ['httpx', 'rich']);
  assert.deepEqual(scripted.stack.python.runtime_dependencies, ['httpx', 'rich']);
  const unclosed = collectFacts(scratch({ 'scripts/x.py': '# /// script\n# dependencies = ["httpx"]\nimport httpx\n' }));
  assert.deepEqual(unclosed.stack.python.scripts, [], 'a block with no closing line is no block');
  // Hidden, build and virtualenv folders are not the repo's own Python.
  const skipped = collectFacts(scratch({ '.venv/lib.py': '', 'node_modules/x/y.py': '', 'venv/z.py': '', 'dist/a.py': '' }));
  assert.equal(skipped.stack.python.present, false);
  // A JS repo keeps its JS shape with a stray helper script beside it.
  const js = collectFacts(scratch({ 'package.json': json({ name: 'web', dependencies: { astro: '5.0.0' } }), 'scripts/gen.py': 'print(1)\n' }));
  assert.equal(js.stack.python.present, true);
  assert.equal(find(questions(CATALOGUE, js), 'errors', 'undecided') !== undefined, true, 'JS-only areas stay asked');
});

test('tsconfig strict reports unknown extends for a string or an array, without changing the boolean aggregation', () => {
  const facts = files => collectFacts(scratch({ 'package.json': json({ name: 'ts-fixture' }), ...files }));
  const dir = scratch({
    'package.json': json({ name: 'ts-fixture' }),
    'tsconfig.json': json({ extends: './base.json', compilerOptions: { target: 'es2022' } }),
  });
  const root = collectFacts(dir);
  assert.equal(root.verification.tsconfig_strict, null);
  assert.deepEqual(root.verification.tsconfig_extends, ['./base.json']);
  assert.match(eng(dir, 'scan').stdout, /tsconfig strict unknown \(extends \.\/base\.json\)/);

  const array = facts({ 'tsconfig.json': json({ extends: ['./base.json', './next.json'] }) });
  assert.equal(array.verification.tsconfig_strict, null);
  assert.deepEqual(array.verification.tsconfig_extends, ['./base.json', './next.json']);

  const stated = facts({ 'tsconfig.json': json({ extends: ['./base.json'], compilerOptions: { strict: true } }) });
  assert.equal(stated.verification.tsconfig_strict, true);
  assert.deepEqual(stated.verification.tsconfig_extends, []);

  const fallback = facts({ 'tsconfig.json': json({ extends: './base.json' }), 'tsconfig.base.json': json({ extends: './next.json' }) });
  assert.equal(fallback.verification.tsconfig_strict, null);
  assert.deepEqual(fallback.verification.tsconfig_extends, ['./base.json', './next.json']);

  const named = scratch({
    'tsconfig.json': json({ extends: './tsconfig.base.json' }),
    'tsconfig.base.json': json({ compilerOptions: { strict: false } }),
  });
  assert.equal(collectFacts(named).verification.tsconfig_strict, false, 'the aggregate still reports the stated base setting');
  assert.match(eng(named, 'scan').stdout, /tsconfig strict false;/);
});

test('the plain scan reports skill dirs, not a bare skills/ yes or no', () => {
  const dir = scratch({ '.agents/skills/review/SKILL.md': '# review\n' });
  const text = eng(dir, 'scan').stdout;
  assert.doesNotMatch(text, /skills\/ (?:yes|no)/);
  assert.match(text, /skill dirs \.agents\/skills\//);
  const { verification } = JSON.parse(eng(dir, 'scan', '--json').stdout).facts;
  assert.deepEqual(verification.skill_dirs, ['.agents/skills/']);
  assert.equal(verification.skills_dir, true, 'the boolean follows any recognized skills directory');
  assert.equal(JSON.parse(eng(scratch(), 'scan', '--json').stdout).facts.verification.skills_dir, false);
});

test('a recorded experimental choice is reported as an experimental entry, never a question', () => {
  const config = choice => `decisions:\n  data:\n    choice: ${choice}\n    reason: "measured here"\n`;
  const watched = scan(scratch({ 'eng.config.yml': config('zero') }), CATALOGUE);
  assert.deepEqual(watched.experimental, [{
    domain: 'stack', area: 'data', choice: 'zero', source: 'recorded', note: 'recorded zero is experimental, not a default',
  }]);
  assert.equal(watched.questions.filter(q => q.area === 'data').length, 0);
  const settled = scan(scratch({ 'eng.config.yml': config('postgres-drizzle') }), CATALOGUE);
  assert.equal(watched.questions.length, settled.questions.length, 'the experimental entry adds no question');
  assert.deepEqual(settled.experimental, [], 'a default pick is in no block');
  const human = eng(scratch({ 'eng.config.yml': config('zero') }), 'scan').stdout;
  assert.match(human, /^experimental: 1\.$/m);
  assert.match(human, /^ {2}stack\/data\/zero: recorded zero is experimental, not a default$/m);
  assert.ok(human.indexOf('experimental: 1.') > human.indexOf('questions:'), 'after the questions block');
  assert.ok(human.indexOf('experimental: 1.') < human.indexOf('pointers:'), 'before the pointers block');
});

// 0.60.0: a superseded option is a cold archive, never a migrate question. A record of one lists it in the superseded
// block naming what superseded it; so does one the files show in an area with no reasoned record, beside its undecided
// question. A proven pick is settled: it is in no block and raises nothing.
test('a superseded option is listed in its own block, recorded or detected, and never raises migrate; a proven pick is silent', () => {
  const lock = { 'package.json': JSON.stringify({ name: 'superseded-fixture' }), 'package-lock.json': '{}' };
  const detected = scan(scratch(lock), CATALOGUE);
  assert.deepEqual(detected.superseded, [{ domain: 'stack', area: 'package_manager', choice: 'npm', source: 'detected',
    note: 'files show npm, is superseded by pnpm-viteplus' }]);
  assert.deepEqual(detected.questions.filter(q => q.area === 'package_manager').map(q => q.kind), ['undecided'], 'never migrate');
  const recorded = scan(scratch({ ...lock, 'eng.config.yml': 'decisions:\n  package_manager:\n    choice: npm\n    reason: "synthetic: ships on npm"\n' }), CATALOGUE);
  assert.deepEqual(recorded.superseded, [{ domain: 'stack', area: 'package_manager', choice: 'npm', source: 'recorded',
    note: 'recorded npm is superseded by pnpm-viteplus' }], 'recorded once, not also as detected');
  assert.deepEqual(recorded.questions.filter(q => q.area === 'package_manager'), [], 'a reasoned superseded pick raises nothing');
  const human = eng(scratch(lock), 'scan').stdout;
  assert.match(human, /^superseded: 1\.\n {2}stack\/package_manager\/npm: files show npm, is superseded by pnpm-viteplus$/m);
  const proven = scan(scratch({ 'eng.config.yml': 'decisions:\n  auth:\n    choice: clerk\n    reason: "synthetic: hosted sign-in"\n' }), CATALOGUE);
  assert.deepEqual([proven.experimental, proven.superseded, proven.questions.filter(q => q.area === 'auth')], [[], [], []]);
});

// 0.55.0: --summary is tiered; 0.60.0: a full line per default option, one short line per area naming its proven
// options, and nothing for experimental, superseded or rejected ones, which its last line says. --summary --all keeps the
// one-line-per-option view. Hard Law #3: the default stays under 20 KB however the catalogue grows.
test('eng catalogue --summary prints default options in full and names proven ones; --all prints every option', () => {
  const tiered = engProcess(BUN, 'catalogue', '--summary');
  assert.equal(tiered.status, 0, tiered.stderr);
  const lines = tiered.stdout.replace(/\n$/, '').split('\n');
  const options = CATALOGUE.areas.reduce((n, area) => n + area.options.length, 0);
  assert.equal(lines[0], `eng catalogue: ${options} options in ${CATALOGUE.areas.length} areas.`);
  const defaults = CATALOGUE.areas.flatMap(area => area.options.filter(o => o.state === 'default'));
  assert.equal(lines.filter(l => / \[default\](?: \[optional\])? — /.test(l)).length, defaults.length, 'one full line per default option');
  assert.doesNotMatch(tiered.stdout, / \[(?:proven|experimental|superseded|rejected)\]/, 'no full line for any other option');
  assert.match(tiered.stdout, /^stack\/language\/typescript-effect \[default\] — /m);
  assert.ok(lines.includes('  stack/crons [optional] proven: cloudflare-workers-crons'), 'proven options by id');
  assert.ok(lines.some(l => l.startsWith('delivery/product_analytics/posthog-first-party-proxy [default] [optional] — ')), 'a former no-default area now prints its defaults');
  assert.deepEqual(lines.filter(l => l.includes('(no default yet)')), [
    '  security/edge_and_abuse [optional] (no default yet)',
    '  security/agent_trust [optional] (no default yet) proven: agent-trust-boundary',
    '  design/creative_tools [optional] (no default yet)',
  ], 'only these three areas have no default');
  for (const hidden of ['zero', 'tanstack-db', 'blood', 'npm', 'trivy', 'lago'])
    assert.doesNotMatch(tiered.stdout, new RegExp(`(?:/|: |, )${hidden}(?=[ ,]|$)`, 'm'), `${hidden} stays off the first hop`);
  assert.equal(lines.at(-1), 'experimental, superseded and rejected options are left out: eng catalogue <domain>/<area>, --find <query> or --summary --all lists them.');
  for (const domain of ['stack', 'verification', 'delivery', 'security', 'design']) assert.match(tiered.stdout, new RegExp(`^${domain}:$`, 'm'));
  assert.ok(Buffer.byteLength(tiered.stdout) < 20 * 1024, `--summary is ${Buffer.byteLength(tiered.stdout)} bytes`);
  const all = eng(BUN, 'catalogue', '--summary', '--all');
  assert.equal(all.status, 0, all.stderr);
  const empty = CATALOGUE.areas.filter(area => !area.options.length).length;
  assert.equal(all.stdout.replace(/\n$/, '').split('\n').length, options + 1 + 5 + empty, 'one line per option, a header, five domain lines and each empty area');
  assert.match(all.stdout, /^stack\/crons\/cloudflare-workers-crons \[proven\] \[optional\] — /m);
  assert.match(all.stdout, /^stack\/data\/zero \[experimental\] — /m);
  const area = eng(BUN, 'catalogue', 'language', '--summary');
  assert.match(area.stdout, /^eng catalogue: 4 options in 1 areas\./);
  assert.match(area.stdout, /^stack\/language\/typescript-effect \[default\] — /m);
  const both = eng(BUN, 'catalogue', '--summary', '--json');
  assert.equal(both.status, 2);
  assert.equal(both.stderr.replace(/\n$/, '').split('\n').length, 1, 'one line');
});

test('eng catalogue --areas prints one line per area with its counts, narrows by target, and --json is the area list', () => {
  const text = engProcess(BUN, 'catalogue', '--areas');
  assert.equal(text.status, 0, text.stderr);
  const options = CATALOGUE.areas.reduce((n, area) => n + area.options.length, 0);
  const lines = text.stdout.replace(/\n$/, '').split('\n');
  assert.equal(lines[0], `eng catalogue: ${CATALOGUE.areas.length} areas, ${options} options.`);
  assert.equal(lines.length, 1 + 5 + CATALOGUE.areas.length, 'a header, five domain lines and one line per area');
  const data = CATALOGUE.areas.find(area => area.id === 'data');
  const counts = STATE_ORDER.map(state => [state, data.options.filter(o => o.state === state).length]).filter(([, n]) => n);
  assert.ok(lines.includes(`  stack/data — ${data.question} (${counts.map(([state, n]) => `${n} ${state}`).join(', ')})`));
  assert.doesNotMatch(text.stdout, / 0 (?:default|proven|experimental|superseded|rejected)/, 'zero counts are left out');
  assert.ok(Buffer.byteLength(text.stdout) < 20 * 1024, `--areas is ${Buffer.byteLength(text.stdout)} bytes`);
  const narrow = eng(BUN, 'catalogue', 'verification', 'stack/data', '--areas').stdout;
  assert.match(narrow, /^stack:\n {2}stack\/data — /m);
  assert.doesNotMatch(narrow, /^delivery:$/m);
  const doc = JSON.parse(eng(BUN, 'catalogue', 'stack/data', '--areas', '--json').stdout);
  assert.deepEqual(doc, { version: 1, areas: [{ domain: 'stack', area: 'data', question: data.question, optional: false, multi: false, epoch: data.epoch,
    counts: Object.fromEntries(STATE_ORDER.map(state => [state, data.options.filter(o => o.state === state).length])) }] });
});

test('eng catalogue --find matches every word of the query, narrows by target, and prints none as exit 0', () => {
  const found = engProcess(BUN, 'catalogue', '--find', 'Convex  QUEUES');
  assert.equal(found.status, 0, found.stderr);
  assert.match(found.stdout, /^eng catalogue: \d+ options match "Convex {2}QUEUES"\.$/m);
  assert.match(found.stdout, /^stack\/queues\/convex-workflow-workpool \[default\] — /m);
  assert.doesNotMatch(found.stdout, /^stack\/data\//m, 'every word must match');
  const doc = JSON.parse(eng(BUN, 'catalogue', 'stack', '--find', 'postgres', '--json').stdout);
  assert.deepEqual(Object.keys(doc), ['version', 'query', 'matches']);
  assert.equal(doc.query, 'postgres');
  assert.ok(doc.matches.some(m => m.area === 'data' && m.id === 'postgres-drizzle'));
  assert.ok(doc.matches.every(m => m.domain === 'stack'), 'a target narrows the search');
  assert.deepEqual(Object.keys(doc.matches[0]), ['domain', 'area', 'id', 'state', 'when']);
  const none = eng(BUN, 'catalogue', '--find', 'no-such-thing-anywhere');
  assert.equal(none.status, 0, none.stderr);
  assert.equal(none.stdout, 'eng catalogue: no option matches "no-such-thing-anywhere".\n');
});

// The modes are exclusive: one picks at most one of --areas, --find, --summary, --failures and an option lookup.
test('eng catalogue refuses mixed modes, --json with --summary, --all without it, and a missing --find query, each as one line', () => {
  for (const args of [['--areas', '--find', 'x'], ['--areas', '--summary'], ['--find', 'x', '--summary'], ['--areas', '--failures'],
    ['--find', 'x', '--failures'], ['stack/data/convex', '--areas'], ['stack/data/convex', '--find', 'x'], ['--summary', '--json'],
    ['--all'], ['--areas', '--all'], ['--find', 'x', '--all'], ['--failures', '--all'], ['stack/data/convex', '--all'], ['--find'],
    ['--find', ''], ['--find', '   '], ['--find', '--json'], ['--failures', 'stack'], ['--nope']]) {
    const bad = eng(BUN, 'catalogue', ...args);
    assert.equal(bad.status, 2, args.join(' '));
    assert.equal(bad.stdout, '', args.join(' '));
    assert.equal(bad.stderr.replace(/\n$/, '').split('\n').length, 1, `${args.join(' ')}: one line`);
  }
  const mixed = engProcess(BUN, 'catalogue', '--areas', '--find', 'x');
  assert.deepEqual([mixed.status, mixed.stdout], [2, '']);
  assert.match(mixed.stderr, /^eng: [^\n]*--areas and --find are exclusive[^\n]*\n$/);
  for (const args of [['--areas', '--json'], ['--find', 'x', '--json'], ['--failures', '--json'], ['stack/data/convex', '--json'], ['stack', '--json'], ['--summary', '--all']])
    assert.equal(eng(BUN, 'catalogue', ...args).status, 0, args.join(' '));
});

// An optional area is workload-scoped. Proven on a synthetic catalogue, so the views are pinned on their own.
test('an optional area is marked in --areas, --summary, --summary --all and the listing, and --find reads every field', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eng-optional-'));
  const opt = (id, state, when, extra = {}) => ({ id, name: id, state, when, pointers: { docs: `https://${id}.example` }, ...extra });
  const graphs = {
    stack: { version: 1, domain: 'stack', areas: {
      olap: { question: 'Where do analytical queries run?', optional: true, options: [
        opt('columnar-db', 'experimental', 'Billions of rows of time-series events.', { why: 'A columnar engine scans fast.' }),
        opt('lake-sql', 'experimental', 'Ad hoc SQL over files.')] },
      data: { question: 'Where does data live?', options: [opt('serverless-sql', 'default', 'A relational app.', { name: 'Branching SQL' }),
        opt('replica-sql', 'proven', 'A read-heavy app.'), opt('sync-store', 'experimental', 'Offline sync.'),
        opt('flat-files', 'superseded', 'Files on disk.', { superseded_by: ['serverless-sql'] }), opt('edge-kv', 'rejected', 'Never.')] },
      flags: { question: 'Which flags?', optional: false, options: [] } } },
    verification: { version: 1, domain: 'verification', areas: { checks: { question: 'Which checks?', options: [opt('lint', 'default', 'Always.'), opt('types', 'proven', 'Typed code.')] } } },
    delivery: { version: 1, domain: 'delivery', areas: { ship: { question: 'How to ship?', optional: true, options: [opt('tagged', 'default', 'Releases.')] } } },
    security: { version: 1, domain: 'security', areas: {} },
    design: { version: 1, domain: 'design', areas: {} },
  };
  const files = {};
  for (const [domain, graph] of Object.entries(graphs)) fs.writeFileSync(files[domain] = path.join(dir, `${domain}.yml`), JSON.stringify(graph));
  const catalogue = loadCatalogue(files);
  assert.deepEqual(catalogue.areas.map(area => [area.id, area.optional]), [['olap', true], ['data', false], ['flags', false], ['checks', false], ['ship', true]]);
  assert.deepEqual(areaLines(catalogue.areas), ['eng catalogue: 5 areas, 10 options.', 'stack:',
    '  stack/olap — Where do analytical queries run? (2 experimental) [optional] (no default yet)',
    '  stack/data — Where does data live? (1 default, 1 proven, 1 experimental, 1 superseded, 1 rejected)',
    '  stack/flags — Which flags? (no options)',
    'verification:', '  verification/checks — Which checks? (1 default, 1 proven)',
    'delivery:', '  delivery/ship — How to ship? (1 default) [optional]']);
  assert.deepEqual(summaryLines(catalogue.areas), ['eng catalogue: 10 options in 5 areas.', 'stack:',
    '  stack/olap [optional] (no default yet)',
    'stack/data/serverless-sql [default] — A relational app.', '  stack/data proven: replica-sql',
    'stack/flags (no options)',
    'verification:', 'verification/checks/lint [default] — Always.', '  verification/checks proven: types',
    'delivery:', 'delivery/ship/tagged [default] [optional] — Releases.', SUMMARY_HIDDEN]);
  assert.deepEqual(summaryLines(catalogue.areas, true).slice(2, 4), ['stack/olap/columnar-db [experimental] [optional] — Billions of rows of time-series events.',
    'stack/olap/lake-sql [experimental] [optional] — Ad hoc SQL over files.']);
  assert.equal(summaryLines(catalogue.areas, true).at(-1), 'delivery/ship/tagged [default] [optional] — Releases.', '--all has no hidden line');
  const ids = query => findOptions(catalogue.areas, query).map(m => `${m.domain}/${m.area}/${m.id}`);
  assert.deepEqual(ids('time-series'), ['stack/olap/columnar-db'], 'when');
  assert.deepEqual(ids('COLUMNAR engine'), ['stack/olap/columnar-db'], 'id and why, any case');
  assert.deepEqual(ids('analytical'), ['stack/olap/columnar-db', 'stack/olap/lake-sql'], 'the area question');
  assert.deepEqual(ids('branching'), ['stack/data/serverless-sql'], 'the name');
  assert.deepEqual(ids('delivery releases'), ['delivery/ship/tagged'], 'the domain with another field');
  assert.deepEqual(ids('olap never'), [], 'every word must match one option');
  assert.deepEqual(findOptions(catalogue.areas, 'offline')[0], { domain: 'stack', area: 'data', id: 'sync-store', state: 'experimental', when: 'Offline sync.' });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scan prunes hidden and generated directories before reading them during the TLA+ walk', () => {
  const skipped = ['.git', '.claude', '.tmp', '.svelte-kit', '.next', 'node_modules', 'tmp', '_trash', 'dist', 'build', 'target', 'coverage'];
  const dir = scratch({
    'protocols/lease.tla': '',
    'infra/model/retry.tla': '',
    '.agents/skills/fixture/model/claim.tla': '',
    '.agents/cache/stale.tla': '',
    '.claude/worktrees/scratch/spec/copy.tla': '',
    ...Object.fromEntries(skipped.map(name => [`protocols/${name}/nested/old.tla`, ''])),
  });
  const visited = [];
  const io = { ...fs, readdirSync(file, options) {
    if (options?.withFileTypes) visited.push(path.relative(dir, file));
    return fs.readdirSync(file, options);
  } };
  assert.deepEqual(collectFacts(dir, io).verification.tla_files,
    ['.agents/skills/fixture/model/claim.tla', 'infra/model/retry.tla', 'protocols/lease.tla']);
  assert.ok(!visited.some(file => file.startsWith('.claude') || file.startsWith('.agents/cache')));
  assert.ok(skipped.every(name => !visited.some(file => file.startsWith(`protocols/${name}`))));
});

test('scan groups whole-folder and per-entry skill mirrors, then flags an independent Cursor skill', () => {
  const dir = scratch({
    '.agents/skills/fixture/SKILL.md': '# Fixture',
    '.cursor/skills/.keep': '',
    '.claude/.keep': '',
  });
  fs.symlinkSync('../.agents/skills', path.join(dir, '.claude/skills'));
  fs.symlinkSync('../../.agents/skills/fixture', path.join(dir, '.cursor/skills/fixture'));
  const facts = collectFacts(dir).verification;
  assert.deepEqual(facts.skill_dirs, ['.agents/skills/', '.claude/skills/', '.cursor/skills/']);
  assert.equal(facts.skill_dirs_fragmented, false);
  assert.doesNotMatch(eng(dir, 'scan').stdout, /\(fragmented\)/);

  fs.mkdirSync(path.join(dir, '.cursor/skills/independent'));
  fs.writeFileSync(path.join(dir, '.cursor/skills/independent/SKILL.md'), '# Independent');
  assert.equal(collectFacts(dir).verification.skill_dirs_fragmented, true);
  assert.match(eng(dir, 'scan').stdout, /\.cursor\/skills\/ \(2\) \(fragmented\)/);
});

test('scan counts the skills in each skill dir: real folders and in-repo links with a SKILL.md, none outside the repo', () => {
  const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`.agents/skills/skill-${i}/SKILL.md`, `# ${i}`]));
  const single = scratch({ ...many, '.agents/skills/no-skill/notes.md': 'not a skill', '.agents/skills/README.md': 'a file' });
  assert.deepEqual(collectFacts(single).verification.skill_dir_counts, { '.agents/skills/': 12 }, 'one dir alone is counted too');
  assert.match(eng(single, 'scan').stdout, /skill dirs \.agents\/skills\/ \(12\)$/m);

  const linked = scratch({ '.agents/skills/a/SKILL.md': '# a', '.agents/skills/b/SKILL.md': '# b', '.claude/.keep': '', '.cursor/skills/own/SKILL.md': '# own' });
  fs.symlinkSync('../.agents/skills', path.join(linked, '.claude/skills'));
  fs.symlinkSync('../../.agents/skills/a', path.join(linked, '.cursor/skills/a'));
  fs.symlinkSync('../../missing', path.join(linked, '.cursor/skills/dangling'));
  assert.deepEqual(collectFacts(linked).verification.skill_dir_counts, { '.agents/skills/': 2, '.claude/skills/': 2, '.cursor/skills/': 2 },
    'a mirrored dir counts its target; a skill link counts; a dangling link does not');

  const chain = scratch({ '.agents/skills/a/SKILL.md': '# a', '.agents/skills/b/SKILL.md': '# b', '.claude/.keep': '', '.cursor/.keep': '' });
  fs.symlinkSync('../.agents/skills', path.join(chain, '.claude/skills'));
  fs.symlinkSync('../.claude/skills', path.join(chain, '.cursor/skills'));
  assert.deepEqual(collectFacts(chain).verification.skill_dir_counts, { '.agents/skills/': 2, '.claude/skills/': 2, '.cursor/skills/': 2 },
    'a link to a link that stays in the repo is counted, never called outside');
  assert.doesNotMatch(eng(chain, 'scan').stdout, /not counted/);

  const empty = scratch({ '.agents/skills/.keep': '' });
  assert.deepEqual(collectFacts(empty).verification.skill_dir_counts, { '.agents/skills/': 0 });
  assert.match(eng(empty, 'scan').stdout, /skill dirs \.agents\/skills\/ \(0\)$/m);
  assert.deepEqual(collectFacts(scratch()).verification.skill_dir_counts, {});
  assert.match(eng(scratch(), 'scan').stdout, /skill dirs none$/m);

  const shared = scratch({ 'fixture/SKILL.md': '# Fixture' });
  const outside = scratch({ '.claude/.keep': '' });
  fs.symlinkSync(shared, path.join(outside, '.claude/skills'));
  assert.deepEqual(collectFacts(outside).verification.skill_dir_counts, { '.claude/skills/': null });
  assert.match(eng(outside, 'scan').stdout, /skill dirs \.claude\/skills\/ \(not counted\)$/m);
});

test('counting skills walks links with lstat and readlink only, and probes nothing outside the repo', () => {
  const shared = scratch({ 'fixture/SKILL.md': '# Fixture' });
  const dir = scratch({ '.agents/skills/own/SKILL.md': '# own' });
  fs.symlinkSync(path.join(shared, 'fixture'), path.join(dir, '.agents/skills/shared'));
  fs.symlinkSync('../../../outside-link', path.join(dir, '.agents/skills/up'));
  const touched = [];
  const spy = name => (file, ...rest) => { touched.push([name, String(file)]); return fs[name](file, ...rest); };
  const recorder = { ...fs, statSync: spy('statSync'), lstatSync: spy('lstatSync'), readlinkSync: spy('readlinkSync'), realpathSync: spy('realpathSync'), readFileSync: spy('readFileSync'), readdirSync: spy('readdirSync') };
  const result = scan(dir, CATALOGUE, recorder);
  assert.deepEqual(result.facts.verification.skill_dir_counts, { '.agents/skills/': 1 }, 'a skill linked outside the repo is not counted');
  // The scan may look up the tree for a parent eng.config.yml, so the check names the two places the links lead:
  // neither the shared skill nor the escape's destination is touched, by any call.
  const escape = path.join(path.dirname(dir), 'outside-link');
  const outside = [fs.realpathSync(shared), shared, escape].map(p => path.resolve(p));
  assert.deepEqual(touched.filter(([, file]) => outside.some(p => path.resolve(file) === p || path.resolve(file).startsWith(p + path.sep))), [], 'nothing outside the repo was looked at');
  // The escaping links themselves are inspected only with lstat and readlink, which never follow a link, and nothing
  // beneath them is touched by any call, since a path through the link reaches outside.
  const links = ['shared', 'up'].map(name => path.join(dir, '.agents/skills', name));
  // Raw paths, not resolved ones: `<link>/.` resolves to the link but a call on it follows the link, and resolving
  // `<link>/../x` drops the hop through the link that the kernel takes. So a path is walked the way the kernel walks
  // it, part by part: `..` after an ordinary directory steps back up, and any part at all after a link, even an empty
  // one or `.`, follows the link. A path that ends on the link, however spelled, names the link itself.
  const walk = file => {
    const parts = file.split('/');
    let at = parts[0];
    for (const part of parts.slice(1)) {
      if (links.includes(at)) return 'through';
      if (part === '' || part === '.') continue;
      at = part === '..' ? path.dirname(at) : `${at}/${part}`;
    }
    return links.includes(at) ? 'at' : null;
  };
  const throughLink = file => walk(file) === 'through';
  assert.deepEqual(touched.filter(([name, file]) => walk(file) === 'at' && !['lstatSync', 'readlinkSync'].includes(name)), [],
    'no stat, realpath, readdir or read follows a link that leaves the repo, however it is spelled');
  assert.deepEqual(touched.filter(([, file]) => throughLink(file)), [],
    'no path through a link that leaves the repo is probed, however it is spelled');
  // The check itself catches the spellings that resolve away: a trailing dot or slash, a doubled slash, a `..` after
  // the link, and a `..` through an ordinary directory before it; the link itself and a `..` before it are not through.
  for (const spelled of [`${links[0]}/.`, `${links[0]}/`, `${dir}/.agents//skills/shared/../SKILL.md`, `${links[0]}/SKILL.md`,
    `${dir}/.agents/plain/../skills/shared/SKILL.md`, `${dir}/.agents/skills/./plain/../shared/x`])
    assert.ok(throughLink(spelled), spelled);
  for (const spelled of [links[0], `${dir}/.agents/skills/shared-not/x`, `${dir}/.agents/skills/plain/../x`])
    assert.ok(!throughLink(spelled), spelled);
  // Spellings that end on the link name the link, so only lstat and readlink may take them.
  for (const spelled of [links[0], `${dir}/.agents//skills/shared`, `${dir}/.agents/plain/../skills/./shared`])
    assert.equal(walk(spelled), 'at', spelled);
  assert.ok(touched.some(([name, file]) => name === 'readlinkSync' && path.resolve(file) === links[0]), 'the count did look at the link');
});

test('scan reports shared external skills without traversing them', () => {
  const shared = scratch({ 'fixture/SKILL.md': '# Fixture' });
  const dir = scratch({ '.claude/.keep': '', '.cursor/.keep': '' });
  for (const harness of ['.claude', '.cursor']) fs.symlinkSync(shared, path.join(dir, harness, 'skills'));
  const visited = [];
  const io = { ...fs, readdirSync(file, options) {
    visited.push(file);
    return fs.readdirSync(file, options);
  } };
  const mirrored = collectFacts(dir, io).verification;
  assert.deepEqual(mirrored.skill_dirs, ['.claude/skills/', '.cursor/skills/']);
  assert.equal(mirrored.skill_dirs_fragmented, false);
  fs.mkdirSync(path.join(dir, 'skills/local'), { recursive: true });
  assert.equal(collectFacts(dir, io).verification.skill_dirs_fragmented, true);
  assert.ok(!visited.some(file => file.startsWith(shared)), 'external skill contents are not listed');
});

test('scan locates named and inline test configs, verification E2E, infra and Node pins', () => {
  const dir = scratch({
    'vitest.mcp.config.ts': '',
    'vite.config.ts': "import { defineConfig } from 'vitest/config';\n",
    'web/vite.config.ts': "import { defineConfig } from 'vite';\n",
    'verification/vitest.config.ts': '',
    'verification/e2e.config.ts': '',
    'verification/browser/e2e.config.ts': '',
    'verification/mcp/vitest.config.mts': '',
    'verification/mcp/deep/vitest.config.ts': '',
    'railpack.json': '{}',
    'convex.json': '{}',
    'docker-compose.worker.yml': '',
    'infra/.keep': '',
    '.node-version': '22.12.0\n',
    '.nvmrc': '20\n',
  });
  const { facts } = JSON.parse(eng(dir, 'scan', '--json').stdout);
  assert.deepEqual(facts.verification.test_configs, [
    'verification/mcp/vitest.config.mts', 'verification/vitest.config.ts', 'vite.config.ts', 'vitest.mcp.config.ts',
  ]);
  assert.deepEqual(facts.verification.e2e_configs, ['verification/browser/e2e.config.ts', 'verification/e2e.config.ts']);
  assert.deepEqual(facts.stack.infra, ['convex.json', 'docker-compose.worker.yml', 'infra/', 'railpack.json']);
  assert.equal(facts.stack.runtimes.node, '22.12.0');
  assert.equal(collectFacts(scratch({ '.nvmrc': '20\n' })).stack.runtimes.node, '20');
  assert.equal(collectFacts(scratch({ 'package.json': json({ engines: { node: '>=20' } }), '.node-version': '22' })).stack.runtimes.node, '>=20');
});

test('scan shows AGENTS.md UTF-8 byte size even when it is one line', () => {
  const dir = scratch({ 'AGENTS.md': 'é'.repeat(11700) });
  const raw = eng(dir, 'scan', '--json');
  assert.equal(raw.status, 0, raw.stderr);
  assert.equal(JSON.parse(raw.stdout).facts.verification.agents_md_bytes, 23400);
  assert.match(eng(dir, 'scan').stdout, /AGENTS\.md 1 lines \(23\.4 KB\)/);
  assert.equal(collectFacts(scratch()).verification.agents_md_bytes, null);
});

test('eng catalogue merges multiple selections in plain, summary and JSON views', () => {
  const targets = ['stack/data', 'auth', 'verification/errors', 'stack/auth'];
  const raw = eng(BUN, 'catalogue', ...targets, '--json');
  assert.equal(raw.status, 0, raw.stderr);
  const { domains } = JSON.parse(raw.stdout);
  assert.deepEqual(Object.keys(domains), ['stack', 'verification']);
  assert.deepEqual(Object.keys(domains.stack.areas).sort(), ['auth', 'data']);
  assert.deepEqual(Object.keys(domains.verification.areas), ['errors']);
  const mixed = eng(BUN, 'catalogue', 'delivery', 'verification/verification', '--json');
  assert.deepEqual(Object.keys(JSON.parse(mixed.stdout).domains.verification.areas), ['verification']);
  assert.deepEqual(JSON.parse(mixed.stdout).domains.delivery, CATALOGUE.domains.delivery);
  const plain = eng(BUN, 'catalogue', ...targets).stdout;
  assert.equal((plain.match(/^  auth: /gm) ?? []).length, 1);
  assert.match(plain, /^  data: /m);
  assert.match(plain, /^  errors: /m);
  assert.match(eng(BUN, 'catalogue', ...targets, '--summary').stdout, /options in 3 areas\./);
  const invalid = eng(BUN, 'catalogue', 'stack/data', 'stack/errors', 'auth');
  assert.equal(invalid.status, 2);
  assert.equal(invalid.stdout, '');
  assert.match(invalid.stderr, /unknown domain or area "stack\/errors"/);
});

test('eng catalogue prints all, one domain or one area, and refuses an unknown one', () => {
  const all = JSON.parse(eng(BUN, 'catalogue', '--json').stdout);
  assert.deepEqual(Object.keys(all.domains), ['stack', 'verification', 'delivery', 'security', 'design']);
  assert.ok(Object.keys(all.domains.stack.areas).includes('package_manager'));
  const domain = JSON.parse(eng(BUN, 'catalogue', 'verification', '--json').stdout);
  assert.deepEqual(Object.keys(domain.domains), ['verification']);
  const area = JSON.parse(eng(BUN, 'catalogue', 'language', '--json').stdout);
  assert.deepEqual(Object.keys(area.domains), ['stack']);
  assert.deepEqual(Object.keys(area.domains.stack.areas), ['language']);
  assert.match(eng(BUN, 'catalogue', 'stack').stdout, /^stack:$/m);
  const language = CATALOGUE.domains.stack.areas.language.options.find(option => option.id === 'typescript-effect');
  for (const target of ['language', 'stack/language', 'stack'])
    assert.ok(eng(BUN, 'catalogue', target).stdout.includes(`      why: ${language.why}`), `${target} prints each option's why`);
  assert.doesNotMatch(eng(BUN, 'catalogue', 'language', '--summary').stdout, /why:/, '--summary stays compact');
  const bad = eng(BUN, 'catalogue', 'vibes');
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /^eng: unknown domain or area "vibes"\./);
});

test('eng catalogue takes domain/area, the form eng scan prints, and refuses a wrong pairing', () => {
  const pair = JSON.parse(eng(BUN, 'catalogue', 'stack/data', '--json').stdout);
  assert.deepEqual(pair, JSON.parse(eng(BUN, 'catalogue', 'data', '--json').stdout));
  assert.equal(eng(BUN, 'catalogue', 'stack/language').stdout, eng(BUN, 'catalogue', 'language').stdout);
  assert.match(eng(BUN, 'catalogue', 'stack/language', '--summary').stdout, /^eng catalogue: 4 options in 1 areas\./);
  const collide = JSON.parse(eng(BUN, 'catalogue', 'verification/verification', '--json').stdout);
  assert.deepEqual(Object.keys(collide.domains.verification.areas), ['verification'], 'domain/area keeps the area');
  assert.match(eng(BUN, 'catalogue', 'verification/verification', '--summary').stdout, /^eng catalogue: \d+ options in 1 areas\./);
  assert.equal(eng(BUN, 'catalogue', 'verification/verification').stdout.split('\n').filter(l => /^  \w+: /.test(l)).length, 1);
  for (const target of ['delivery/data', 'stack/vibes', 'vibes/data', 'stack/']) {
    const bad = eng(BUN, 'catalogue', target);
    assert.equal(bad.status, 2, target);
    assert.match(bad.stderr, /^eng: unknown domain or area /, target);
  }
});

// 0.38.0: one option by its full id, the form --summary prints, so an agent looks a single tool up instead of guessing.
test('eng catalogue <domain>/<area>/<option> prints that one option, in text and --json, and refuses what is not one', () => {
  const text = engProcess(BUN, 'catalogue', 'verification/verification/e2e-runner');
  assert.equal(text.status, 0, text.stderr);
  const lines = text.stdout.trimEnd().split('\n');
  assert.equal(lines[0], 'eng catalogue: verification/verification/e2e-runner [default].');
  const keys = lines.slice(1).map(l => /^ {2,4}([a-z_]+):(?: |$)/.exec(l)?.[1]);
  assert.deepEqual(keys, ['name', 'area', 'when', 'why', 'how', 'guide', 'contract', 'trap', 'trap', 'trap', 'verified_on',
    'docs', 'llms_txt', 'skill', 'tooling', 'muse', 'recheck_when']);
  assert.doesNotMatch(text.stdout, /effect-vitest-e2e \[/, 'no other option is printed');
  const doc = JSON.parse(eng(BUN, 'catalogue', 'stack/secrets/varlock', '--json').stdout);
  assert.deepEqual(Object.keys(doc), ['version', 'domain', 'area', 'option']);
  assert.equal(doc.option.id, 'varlock');
  assert.equal(doc.option.state, 'default');
  assert.deepEqual(Object.keys(doc.option.how), ['guide', 'contract', 'traps', 'verified_on'], '--json keeps how intact');
  assert.doesNotMatch(eng(BUN, 'catalogue', 'stack/web_ui/astro').stdout, /^ {2}how:/m, 'an option with no how prints none');
  // Several ids in one call: each option's own text, in the order asked, and one list in --json.
  const ids = ['stack/secrets/varlock', 'stack/data/convex'], many = eng(BUN, 'catalogue', ...ids, ids[0]);
  assert.equal(many.stdout.trimEnd(), ids.map(id => eng(BUN, 'catalogue', id).stdout.trimEnd()).join('\n\n'));
  assert.deepEqual(JSON.parse(eng(BUN, 'catalogue', ...ids, '--json').stdout).options,
    ids.map(id => { const { domain, area, option } = JSON.parse(eng(BUN, 'catalogue', id, '--json').stdout); return { domain, area, option }; }));
  for (const [args, message] of [
    [['stack/data/no-such'], /^eng: unknown option "stack\/data\/no-such"\. stack\/data options: .*\bconvex\b/],
    [['stack/nope/convex'], /^eng: unknown domain or area "stack\/nope\/convex"/],
    [['stack/data/convex/extra'], /^eng: unknown /],
    [['stack/data/convex', 'stack'], /an option lookup takes only full <domain>\/<area>\/<option> ids/],
    [['stack/data/convex', 'stack/data/no-such'], /^eng: unknown option "stack\/data\/no-such"/],
    [['stack/data/convex', '--summary'], /--summary and an option lookup are exclusive/],
  ]) {
    const bad = eng(BUN, 'catalogue', ...args);
    assert.equal(bad.status, 2, args.join(' '));
    assert.match(bad.stderr, message, args.join(' '));
  }
});

// 0.39.0: how is a structured object, checked on load. The one-option view prints all of it after why; an area listing
// prints only the contract, so listings stay compact. Proven on a synthetic option so the shape is pinned on its own.
test('an option how is checked on load, printed in full in the one-option view and as its contract in a listing', () => {
  const how = { guide: 'run widget guide', contract: 'Wire it one way.', traps: ['It breaks the other way.', 'And a second.'],
    verified_on: '2026-12-11' };
  const option = { id: 'widget', name: 'Widget', state: 'default', when: 'a synthetic pick', why: 'It is invented.',
    how, pointers: { docs: 'https://widget.example' }, recheck_when: 'never' };
  const domain = h => ({ version: 1, domain: 'stack', areas: { gadget: { question: 'Which gadget?', options: [{ ...option, how: h }] } } });
  assert.doesNotThrow(() => parseDomain(domain(how), 'stack'));
  assert.doesNotThrow(() => parseDomain(domain(undefined), 'stack'), 'how is optional');
  const { guide, ...noGuide } = how;
  assert.ok(guide);
  assert.doesNotThrow(() => parseDomain(domain(noGuide), 'stack'), 'guide is optional');
  const at = /stack\.areas\.gadget\.options\[0\]\.how/;
  for (const [bad, why] of [
    ['Wire it one way.', /how is not a map of guide, contract, traps and verified_on/],
    [{ ...how, steps: ['a'] }, /how\.steps is not guide, contract, traps, applies or verified_on/],
    [{ ...how, contract: ' ' }, /how\.contract is not one line of text/],
    [{ ...how, traps: [] }, /how\.traps is not a non-empty list of text/],
    [{ ...how, traps: ['ok', ''] }, /how\.traps is not a non-empty list of text/],
    [{ ...how, verified_on: '2026-02-30' }, /how\.verified_on is not a YYYY-MM-DD date/],
    [{ ...how, verified_on: undefined }, /how\.verified_on is not a YYYY-MM-DD date/],
    [{ ...how, guide: 3 }, /how\.guide is not one line of text/],
    [{ ...how, contract: 'Two\nlines.' }, /how\.contract is not one line of text/],
    [{ ...how, traps: ['ok', 'two\nlines'] }, /how\.traps is not a non-empty list of text/],
    [{ ...how, guide: 'two\rlines' }, /how\.guide is not one line of text/],
    [{ ...how, contract: 'two\u2028lines' }, /how\.contract is not one line of text/],
    [{ ...how, guide: 'read https://widget.example/llms.txt' }, /how holds a web link; links belong in pointers/],
    [{ ...how, traps: ['see http://127.0.0.1:0'] }, /how holds a web link/],
  ]) {
    assert.throws(() => parseDomain(domain(bad), 'stack'), at);
    assert.throws(() => parseDomain(domain(bad), 'stack'), why);
  }
  const area = { domain: 'stack', id: 'gadget', question: 'Which gadget?', multi: false };
  assert.deepEqual(optionLines(area, option), ['eng catalogue: stack/gadget/widget [default].', '  name: Widget',
    '  area: Which gadget?', '  when: a synthetic pick', '  why: It is invented.', '  how:', '    guide: run widget guide',
    '    contract: Wire it one way.', '    trap: It breaks the other way.', '    trap: And a second.', '    verified_on: 2026-12-11',
    '  docs: https://widget.example', '  recheck_when: never']);
  assert.ok(!optionLines(area, { ...option, how: noGuide }).some(l => l.includes('guide:')), 'no guide, no guide line');
  assert.deepEqual(listedOptionLines(option), ['    widget [default] when: a synthetic pick', '      why: It is invented.',
    '      how: Wire it one way.', '      pointers: docs https://widget.example']);
  const { how: _, ...bare } = option;
  assert.ok(!optionLines(area, bare).some(l => l.startsWith('  how:')) && !listedOptionLines(bare).some(l => l.includes('how:')));
});

// A fresh copy per test, hashed before the first CLI run, so no run can change what the next one sees.
for (const fixture of [BUN, PNPM]) {
  test(`scan and catalogue are read-only on a fresh copy of ${path.basename(fixture)}`, () => {
    const dir = scratch();
    fs.cpSync(fixture, dir, { recursive: true });
    const before = hashDir(dir);
    for (const args of [['scan', '--json'], ['scan'], ['catalogue', '--json'], ['catalogue', 'stack']]) {
      const r = engProcess(dir, ...args);
      assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
    }
    assert.equal(hashDir(dir), before);
  });
}

test('the scanner opens no source file: every read goes through the reader and is a manifest, lock, config or CI file', () => {
  const dir = scratch({
    'package.json': json({ name: 'sentinel-fixture', packageManager: 'pnpm@12.0.0' }),
    'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    'tsconfig.json': json({ compilerOptions: { strict: true } }),
    'eng.config.yml': 'eng:\n  version: 0.30.0\n',
    'AGENTS.md': '# sentinel\n',
    'CLAUDE.md': '@AGENTS.md\n',
    '.github/workflows/ci.yml': 'jobs:\n  test:\n    runs-on: ubuntu-latest\n',
    'src/index.ts': 'export const SENTINEL = "source-sentinel-7f3a";\n',
  });
  const opened = [];
  const recorder = { ...fs, readFileSync: (file, ...rest) => { opened.push(path.relative(dir, file)); return fs.readFileSync(file, ...rest); } };
  const result = scan(dir, CATALOGUE, recorder);
  assert.deepEqual(opened.sort(), ['.github/workflows/ci.yml', 'AGENTS.md', 'eng.config.yml', 'package.json', 'pnpm-lock.yaml', 'tsconfig.json'], 'the lockfile once, however many packages the advisories name');
  assert.doesNotMatch(JSON.stringify(result), /source-sentinel-7f3a/);
});

test('a CLAUDE.md link out of the repo is never looked at outside it, and an old key named like a built-in is plain', () => {
  const outside = scratch({ 'AGENTS.md': '# outside\n' });
  const dir = scratch({ 'eng.config.yml': 'stack:\n  defaults:\n    constructor: knox\n' });
  fs.symlinkSync(path.join(outside, 'AGENTS.md'), path.join(dir, 'CLAUDE.md'));
  // stat and realpath follow a link to its target, so on the link they would look outside: only lstat and readlink
  // may touch it.
  const touched = [];
  const spy = name => (file, ...rest) => { touched.push([name, String(file)]); return fs[name](file, ...rest); };
  const recorder = { ...fs, statSync: spy('statSync'), lstatSync: spy('lstatSync'), readlinkSync: spy('readlinkSync'), realpathSync: spy('realpathSync'), readFileSync: spy('readFileSync') };
  const result = scan(dir, CATALOGUE, recorder);
  assert.equal(result.facts.verification.claude_md, false);
  // The machine check's stats of PStack's skill names under HOME go through the same reader (0.56.2) and follow nothing
  // in the repo.
  assert.deepEqual(touched.filter(([name, file]) => (name === 'statSync' || name === 'realpathSync') && !file.startsWith(`${EMPTY_HOME}${path.sep}`)),
    [], 'nothing followed the link');
  assert.ok(!touched.some(([, file]) => file.startsWith(outside)), 'nothing outside the repo was touched');
  assert.deepEqual(touched.filter(([, file]) => path.resolve(file).startsWith(fs.realpathSync(outside))), [], 'nothing outside the repo was looked at');
  assert.match(find(result.questions, 'record', 'drift').note, /remove stack\.defaults\.constructor or map it to a current area/);
});

test('lib/scan.mjs and lib/catalogue.mjs import no process, network or fs write API; bin/eng.mjs no process or network', () => {
  for (const file of ['lib/scan.mjs', 'lib/catalogue.mjs', 'bin/eng.mjs']) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.doesNotMatch(text, /child_process|node:net|node:https?|['"](net|https?)['"]/, file);
    if (file === 'bin/eng.mjs') continue;
    assert.doesNotMatch(text, FS_WRITE, file);
  }
});

test('the fs write guard catches a write API imported or called', () => {
  for (const text of ["import { writeFileSync } from 'node:fs';", "import { readFileSync, appendFile } from 'node:fs';",
    'fs.writeFileSync(file, text);', 'io.mkdirSync(dir);', 'await fsp.rm(dir);', 'fs.createWriteStream(file);'])
    assert.match(text, FS_WRITE, text);
  for (const text of ['io.readFileSync(file);', 'io.readdirSync(dir);', 'io.statSync(file);'])
    assert.doesNotMatch(text, FS_WRITE, text);
});

test('one in-process scan of the larger fixture, catalogue loading included, stays under 500ms', () => {
  const started = performance.now();
  scan(PNPM);
  const ms = performance.now() - started;
  console.log(`eng scan ${path.basename(PNPM)} with catalogue load: ${ms.toFixed(1)}ms`);
  assert.ok(ms < 500, `scan took ${ms.toFixed(1)}ms`);
});

test('a checklist area records choices: every valid id is silent, listed in its block and pointed at', () => {
  assert.deepEqual(CATALOGUE.areas.filter(area => area.multi).map(area => `${area.domain}/${area.id}`),
    ['stack/agent_surface', 'stack/secrets', 'verification/codebase', 'verification/verification', 'delivery/ci_gate', 'security/supply_chain', 'security/edge_and_abuse', 'security/app_and_ci', 'security/agent_trust',
      'design/primitives_and_tokens', 'design/interaction_and_a11y', 'design/visual_verification', 'design/creative_tools'], 'the checklist areas are marked multi: true');
  const config = [
    'decisions:',
    '  supply_chain:',
    '    choices: [pnpm-supply-chain-defaults, install-firewall]',
    '    reason: "synthetic: pnpm defaults and a firewall trial"',
    '  ci_gate:',
    '    choices: [github-gate, sha-pinned-zizmor, merge-queue]',
    '    reason: "synthetic: protected branch, pinned actions and a merge queue"',
    '    reviewed_epoch: 2',
    '',
  ].join('\n');
  const dir = scratch({ 'eng.config.yml': config });
  const result = scan(dir, CATALOGUE);
  assert.deepEqual(result.questions.filter(q => ['supply_chain', 'ci_gate'].includes(q.area)), [], 'a reasoned checklist is silent');
  // 0.48.0 demoted merge-queue (delivery/ci_gate epoch 2): a record not reviewed since wakes.
  const unstamped = scan(scratch({ 'eng.config.yml': config.replace('    reviewed_epoch: 2\n', '') }), CATALOGUE);
  assert.deepEqual(unstamped.questions.filter(q => q.area === 'ci_gate').map(q => [q.kind, q.epoch]), [['revisit', { current: 2, reviewed: 1 }]]);
  const withoutQueue = scan(scratch({ 'eng.config.yml': config.replace('    reviewed_epoch: 2\n', '').replace(', merge-queue]', ']') }), CATALOGUE);
  assert.deepEqual(withoutQueue.questions.filter(q => q.area === 'ci_gate'), [], 'the shift wakes only merge-queue');
  assert.deepEqual(result.facts.delivery.record.decisions.supply_chain, {
    choice: null, reason: 'synthetic: pnpm defaults and a firewall trial',
    choices: ['pnpm-supply-chain-defaults', 'install-firewall'],
  });
  // merge-queue is proven, so settled; install-firewall is experimental, so it is listed.
  assert.deepEqual(result.experimental, [{
    domain: 'security', area: 'supply_chain', choice: 'install-firewall', source: 'recorded', note: 'recorded install-firewall is experimental, not a default',
  }]);
  assert.deepEqual(result.superseded, []);
  const pointed = result.pointers.filter(p => ['supply_chain', 'ci_gate'].includes(p.area)).map(p => `${p.area}/${p.option}`);
  assert.deepEqual(pointed.sort(), ['ci_gate/github-gate', 'ci_gate/merge-queue', 'ci_gate/sha-pinned-zizmor',
    'supply_chain/install-firewall', 'supply_chain/pnpm-supply-chain-defaults']);

  // The single-choice forms still work on a checklist area.
  const single = scan(scratch({ 'eng.config.yml': 'decisions:\n  supply_chain:\n    choice: osv-scanner\n    reason: "synthetic"\n  ci_gate:\n    choice: not-applicable\n    reason: "synthetic: no merge gate yet"\n' }), CATALOGUE);
  assert.deepEqual(single.questions.filter(q => ['supply_chain', 'ci_gate'].includes(q.area)), []);

  // A list with no reason still asks, naming every id.
  const unreasoned = scan(scratch({ 'eng.config.yml': 'decisions:\n  ci_gate:\n    choices: [github-gate, merge-queue]\n' }), CATALOGUE);
  assert.equal(find(unreasoned.questions, 'ci_gate', 'undecided').note, 'recorded github-gate, merge-queue has no reason');
  assert.deepEqual(find(unreasoned.questions, 'ci_gate', 'undecided').recorded,
    { choice: null, choices: ['github-gate', 'merge-queue'], reason: null });

  const human = eng(dir, 'scan').stdout;
  assert.match(human, /^experimental: 1\.\n {2}security\/supply_chain\/install-firewall: recorded install-firewall is experimental, not a default$/m);
  assert.doesNotMatch(human, /^superseded:/m);
});

test('choices is drift on a single-select area, and every bad checklist record is drift that names the fix', () => {
  const drift = (area, body) => {
    const raised = questions(CATALOGUE, collectFacts(scratch({ 'eng.config.yml': `decisions:\n  ${area}:\n${body}    reason: "synthetic"\n` })));
    const found = raised.filter(q => q.area === area);
    assert.deepEqual(found.map(q => q.kind), ['drift'], `${area}: ${body.trim()} raises only drift`);
    return found[0].note;
  };
  assert.equal(drift('hosting', '    choices: [railway]\n'),
    'decisions.hosting.choices is for checklist areas, but stack/hosting takes one option: record choice: <id>');
  assert.equal(drift('app_and_ci', '    choices: [secrets-history-scan, no-such-scan]\n'),
    'recorded no-such-scan is not in standard/security/app_and_ci.json');
  assert.equal(drift('app_and_ci', '    choices: []\n'), 'decisions.app_and_ci.choices is not a list of option ids');
  assert.equal(drift('app_and_ci', '    choices: secrets-history-scan\n'), 'decisions.app_and_ci.choices is not a list of option ids');
  assert.equal(drift('app_and_ci', '    choices: [secrets-history-scan, 3]\n'), 'decisions.app_and_ci.choices is not a list of option ids');
  assert.equal(drift('app_and_ci', '    choices: [not-applicable]\n'),
    'decisions.app_and_ci.choices lists not-applicable: record choice: not-applicable on its own');
  assert.equal(drift('ci_gate', '    choices: [github-gate, github-gate]\n'), 'decisions.ci_gate.choices repeats github-gate');
  assert.equal(drift('ci_gate', '    choice: github-gate\n    choices: [merge-queue]\n'),
    'decisions.ci_gate records both choice and choices: keep one');
  for (const stated of ['null', '7'])
    assert.equal(drift('ci_gate', `    choice: ${stated}\n    choices: [github-gate]\n`),
      'decisions.ci_gate records both choice and choices: keep one', `choice: ${stated} beside a list is still both keys`);

  // A self-referencing YAML alias is drift in both reports, never a crash in --json.
  const alias = scratch({ 'eng.config.yml': 'decisions:\n  app_and_ci:\n    choices: &p [*p]\n    reason: "synthetic"\n' });
  const aliasJson = eng(alias, 'scan', '--json');
  assert.equal(aliasJson.status, 0, aliasJson.stderr);
  assert.equal(find(JSON.parse(aliasJson.stdout).questions, 'app_and_ci', 'drift').note, 'decisions.app_and_ci.choices is not a list of option ids');
  assert.match(eng(alias, 'scan').stdout, /security\/app_and_ci: .*decisions\.app_and_ci\.choices is not a list of option ids/);

  // A blank reason is no evidence: the checklist stays asked.
  const blank = questions(CATALOGUE, collectFacts(scratch({ 'eng.config.yml': 'decisions:\n  ci_gate:\n    choices: [github-gate]\n    reason: "  "\n' })));
  assert.equal(find(blank, 'ci_gate', 'undecided').note, 'recorded github-gate has no reason');
  const bad = scan(scratch({ 'eng.config.yml': 'decisions:\n  data:\n    choices: [zero]\n    reason: "synthetic"\n' }), CATALOGUE);
  assert.deepEqual(bad.experimental, [], 'a malformed record lists nothing in the experimental block');

  // A rejected id in a checklist is drift, found by reading the graph rather than naming a fixed option.
  const catalogue = {
    ...CATALOGUE,
    areas: CATALOGUE.areas.map(area => area.id === 'app_and_ci'
      ? { ...area, options: [...area.options, { id: 'retired-scan', state: 'rejected', when: 'x', pointers: { docs: 'https://example.com' } }] }
      : area),
  };
  const raised = questions(catalogue, collectFacts(scratch({ 'eng.config.yml': 'decisions:\n  app_and_ci:\n    choices: [secrets-history-scan, retired-scan]\n    reason: "synthetic"\n' })));
  assert.equal(find(raised, 'app_and_ci', 'drift').note, 'recorded retired-scan is rejected by the standard');
});

test('a recorded superseded option is never a question and prints in its own superseded block', () => {
  const config = 'decisions:\n  test_policy:\n    choice: full-coverage-floor\n    reason: "synthetic: a coverage floor paired with mutation testing"\n';
  const result = scan(scratch({ 'eng.config.yml': config }), CATALOGUE);
  assert.equal(result.questions.filter(q => q.area === 'test_policy').length, 0, 'a reasoned superseded pick stays silent');
  assert.deepEqual(result.superseded, [{
    domain: 'verification', area: 'test_policy', choice: 'full-coverage-floor', source: 'recorded',
    note: 'recorded full-coverage-floor is superseded by keep-bar-test-delta',
  }]);
  assert.deepEqual(result.experimental, []);
  const human = eng(scratch({ 'eng.config.yml': config }), 'scan').stdout;
  assert.match(human, /^superseded: 1\.$/m);
  assert.match(human, /^ {2}verification\/test_policy\/full-coverage-floor: recorded full-coverage-floor is superseded by keep-bar-test-delta$/m);
  assert.ok(human.indexOf('superseded: 1.') > human.indexOf('questions:'), 'after the questions block');
  assert.ok(human.indexOf('superseded: 1.') < human.indexOf('pointers:'), 'before the pointers block');
  assert.doesNotMatch(eng(scratch(), 'scan').stdout, /^(?:superseded|experimental):/m, 'no block when nothing is recorded or detected');
});

test('an undecided question carries what the scan already detected, inline and in JSON', () => {
  const dir = scratch({
    '.github/workflows/pr.yml': 'on: pull_request\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps: []\n',
    'functions/api/hello.ts': '',
  });
  const raised = JSON.parse(eng(dir, 'scan', '--json').stdout).questions;
  assert.deepEqual(find(raised, 'ci_runners', 'undecided').detected, { options: ['github-hosted'], files: [] });
  assert.deepEqual(find(raised, 'edge', 'undecided').detected, { options: [], files: ['functions/'] });
  assert.equal(Object.hasOwn(find(raised, 'hosting', 'undecided'), 'detected'), false, 'nothing detected, no field');
  const human = eng(dir, 'scan').stdout;
  assert.match(human, /^ {2}delivery\/ci_runners: .*\(no decision recorded; detected: github-hosted\)$/m);
  assert.match(human, /^ {2}stack\/edge: .*\(no decision recorded; files: functions\/\)$/m);
  assert.match(human, /^ {2}stack\/hosting: .*\(no decision recorded\)$/m);
});

test('a scan below the config, inside its git checkout, names the nearest eng.config.yml', () => {
  const repo = scratch({ '.git/HEAD': 'ref: refs/heads/main\n', 'eng.config.yml': 'eng: { version: 0.35.0 }\n', 'src/app/index.ts': '' });
  const sub = path.join(repo, 'src/app');
  const doc = JSON.parse(eng(sub, 'scan', '--json').stdout);
  assert.equal(doc.nearest_config, path.join('..', '..', 'eng.config.yml'));
  assert.equal(doc.facts.repo.has_eng_config, false, 'the facts still describe the folder scanned');
  const lines = eng(sub, 'scan').stdout.split('\n');
  assert.equal(lines[1], `note: no eng.config.yml here; the nearest is ${path.join('..', '..', 'eng.config.yml')}. Run eng scan from ${path.join('..', '..')} to scan that repo.`);
  assert.equal(JSON.parse(eng(repo, 'scan', '--json').stdout).nearest_config, null, 'the repo root has its own config');

  // The git root bounds the walk: a config above it belongs to another repo, and with no checkout nothing is named.
  const outer = scratch({ 'eng.config.yml': 'eng: { version: 0.35.0 }\n', 'inner/.git': 'gitdir: /nowhere.invalid\n', 'inner/src/x.ts': '' });
  assert.equal(JSON.parse(eng(path.join(outer, 'inner/src'), 'scan', '--json').stdout).nearest_config, null);
  // 0.59.1: the no-checkout case owns its scratch root. A stray .git above the host's temp folder would bound the walk
  // there and name this config, so the walk reads through a filesystem that hides every .git outside the scratch root.
  const loose = scratch({ 'eng.config.yml': 'eng: { version: 0.35.0 }\n', 'src/x.ts': '' });
  const owned = { ...fs, lstatSync(file, ...rest) {
    const rel = path.relative(loose, file);
    if (path.basename(file) === '.git' && (rel.startsWith('..') || path.isAbsolute(rel)))
      throw Object.assign(new Error(`ENOENT: ${file}`), { code: 'ENOENT' });
    return fs.lstatSync(file, ...rest);
  } };
  assert.equal(nearestConfig(path.join(loose, 'src'), owned), null);
  // The fence hides only what lies outside: a .git inside the scratch root still bounds the walk and names the config.
  fs.mkdirSync(path.join(loose, '.git'));
  assert.equal(nearestConfig(path.join(loose, 'src'), owned), path.join('..', 'eng.config.yml'));
});

// A home folder with PStack's skills in the given harness roots: <home>/<root>/<skill>/SKILL.md.
function home(layout = {}) {
  const dir = scratch();
  for (const [root, skills] of Object.entries(layout))
    for (const skill of skills) {
      fs.mkdirSync(path.join(dir, root, skill), { recursive: true });
      fs.writeFileSync(path.join(dir, root, skill, 'SKILL.md'), `---\nname: ${skill}\n---\n`);
    }
  return dir;
}

test('the machine PStack check stats the four harness skill roots under HOME and reports names and labels only', () => {
  assert.deepEqual(machinePstack(home()), { all_found: false, found: [], missing: PSTACK_SKILLS, roots: [] });
  const split = home({ '.codex/skills': PSTACK_SKILLS.slice(0, 4), '.cursor/skills': PSTACK_SKILLS.slice(4) });
  assert.deepEqual(machinePstack(split), { all_found: true, found: PSTACK_SKILLS, missing: [], roots: ['~/.codex/skills', '~/.cursor/skills'] });
  const partial = home({ '.claude/skills': ['poteto-mode', 'poteto-help'], '.config/skills': PSTACK_SKILLS });
  assert.deepEqual(machinePstack(partial), { all_found: false, found: ['poteto-mode', 'poteto-help'],
    missing: PSTACK_SKILLS.slice(2), roots: ['~/.claude/skills'] }, 'only the four harness roots count');
  // A skill folder linked in from elsewhere counts; a folder with no SKILL.md, or a broken link, does not.
  const linked = home({ '.agents/skills': ['poteto-mode'] });
  const store = home({ 'store': ['poteto-help'] });
  fs.symlinkSync(path.join(store, 'store/poteto-help'), path.join(linked, '.agents/skills/poteto-help'));
  fs.mkdirSync(path.join(linked, '.agents/skills/create-verification-skill'));
  fs.symlinkSync(path.join(store, 'missing'), path.join(linked, '.agents/skills/maintain-verification-skill'));
  assert.deepEqual(machinePstack(linked).found, ['poteto-mode', 'poteto-help']);

  // Through the CLI, HOME picks the machine; the repo's questions are the same on both machines.
  const repo = scratch({ 'package.json': json({ name: 'pstack-fixture' }) });
  const run = (homeDir, ...args) => {
    process.env.HOME = homeDir;
    try { return args.includes('--json') ? engProcess(repo, 'scan', ...args) : eng(repo, 'scan', ...args); } finally { process.env.HOME = EMPTY_HOME; }
  };
  const installed = run(split, '--json'), missing = run(home(), '--json');
  assert.equal(installed.status, 0, installed.stderr);
  assert.equal(JSON.parse(installed.stdout).machine.pstack.all_found, true);
  assert.equal(JSON.parse(missing.stdout).machine.pstack.all_found, false);
  assert.deepEqual(JSON.parse(installed.stdout).questions, JSON.parse(missing.stdout).questions, 'the machine never raises a question');
  assert.ok(!installed.stdout.includes(split) && !installed.stdout.includes(fs.realpathSync(split)), 'no host path in --json');
  assert.match(run(split).stdout, /^pstack: 6\/6 core skills in user skill folders \(~\/\.codex\/skills, ~\/\.cursor\/skills\); repo verify skills none; formal verify skills none; scheduled verification none$/m);
  assert.match(run(partial).stdout, /^pstack: 2\/6 core skills in user skill folders \(~\/\.claude\/skills; missing create-verification-skill, maintain-verification-skill, create-formal-verification-skill, maintain-formal-verification-skill; plugin installs not checked\);/m);
  assert.match(run(home()).stdout, /^pstack: 0\/6 core skills in user skill folders \(missing poteto-mode, .*; plugin installs not checked\);/m);
});

test('scan finds repo verify, formal verify and vendored PStack skills in every skill dir, without following a link out', () => {
  const skill = name => ({ [`${name}/SKILL.md`]: `---\nname: ${path.basename(name)}\n---\n` });
  const outside = scratch(skill('verify-elsewhere'));
  const dir = scratch({
    ...skill('skills/verify-cli'), ...skill('.agents/skills/formal-verify-queue'), ...skill('.claude/skills/billing-formal-verification'),
    ...skill('.cursor/skills/verify-web'), ...skill('.cursor/skills/verification-api'), ...skill('.cursor/skills/lint-helper'),
    ...skill('.agents/skills/create-verification-skill'), ...skill('.cursor/skills/formal-state-verification'),
    '.cursor/skills/verify-empty/notes.md': '',
    '.github/workflows/clock.yml': 'on:\n  schedule:\n    - cron: "0 1 * * *"\n# This workflow does no verification.\njobs:\n  clock:\n    runs-on: ubuntu-latest\n    steps:\n      - run: date\n',
    '.github/workflows/nightly.yml': 'on:\n  schedule:\n    - cron: "0 6 * * 1"\njobs:\n  verify:\n    runs-on: ubuntu-latest\n    steps:\n      - run: agent run verify-web then maintain-verification-skill\n',
    '.github/workflows/build.yml': 'on:\n  schedule:\n    - cron: "0 3 * * *"\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps: []\n',
    '.github/workflows/pr.yml': 'on: pull_request\njobs:\n  verification:\n    runs-on: ubuntu-latest\n    steps: []\n',
  });
  // A link to the folder itself, a broken link, a link out of the repo and a mirror of a listed skill dir.
  fs.symlinkSync('.', path.join(dir, '.cursor/skills/verify-loop'));
  fs.symlinkSync(path.join(dir, 'nowhere'), path.join(dir, '.cursor/skills/verify-broken'));
  fs.symlinkSync(path.join(outside, 'verify-elsewhere'), path.join(dir, '.cursor/skills/verify-elsewhere'));
  // A sibling link lands on a real folder and counts; a link to a link is not followed.
  fs.symlinkSync('formal-verify-queue', path.join(dir, '.agents/skills/formal-verify-alias'));
  fs.symlinkSync('verify-loop', path.join(dir, '.cursor/skills/verify-chain'));
  fs.mkdirSync(path.join(dir, '.codex'));
  fs.symlinkSync(path.join(dir, '.agents/skills'), path.join(dir, '.codex/skills'));
  // A whole skill folder linked out of the repo is never listed, resolved or probed.
  fs.mkdirSync(path.join(dir, '.pi'));
  fs.symlinkSync(outside, path.join(dir, '.pi/skills'));
  const touched = [];
  const spy = name => (file, ...rest) => { touched.push([name, String(file)]); return fs[name](file, ...rest); };
  const io = { ...fs, readdirSync: spy('readdirSync'), lstatSync: spy('lstatSync'), statSync: spy('statSync'),
    readlinkSync: spy('readlinkSync'), readFileSync: spy('readFileSync') };
  const facts = collectFacts(dir, io).verification;
  assert.deepEqual(facts.repo_verify_skills, ['skills/verify-cli/', '.cursor/skills/verification-api/', '.cursor/skills/verify-web/']);
  assert.deepEqual(facts.repo_formal_verify_skills, ['.agents/skills/formal-verify-alias/', '.agents/skills/formal-verify-queue/',
    '.claude/skills/billing-formal-verification/'], 'formal-state-verification is neither kind');
  assert.deepEqual(facts.repo_pstack_skills, ['.agents/skills/create-verification-skill/']);
  assert.deepEqual(facts.scheduled_verification, ['nightly.yml'], 'scheduled and naming verification; a PR job does not count');
  const out = [outside, fs.realpathSync(outside)];
  assert.deepEqual(touched.filter(([, file]) => out.some(root => path.resolve(file).startsWith(root))), [], 'nothing outside was probed');
  assert.deepEqual(touched.filter(([name]) => name === 'statSync'), [], 'no link is followed by stat');

  const undecided = find(scan(dir, CATALOGUE).questions, 'agent_workflow', 'undecided');
  assert.deepEqual(undecided.detected, { options: ['pstack-verification-loop'], files: [
    'skills/verify-cli/', '.cursor/skills/verification-api/', '.cursor/skills/verify-web/', '.agents/skills/formal-verify-alias/',
    '.agents/skills/formal-verify-queue/', '.claude/skills/billing-formal-verification/', '.github/workflows/nightly.yml'] });
  const human = eng(dir, 'scan').stdout;
  assert.match(human, /^pstack: 0\/6 core skills in user skill folders \([^)]*\); vendored \.agents\/skills\/create-verification-skill\/; repo verify skills skills\/verify-cli\/, \.cursor\/skills\/verification-api\/, \.cursor\/skills\/verify-web\/; formal verify skills \.agents\/skills\/formal-verify-alias\/, \.agents\/skills\/formal-verify-queue\/, \.claude\/skills\/billing-formal-verification\/; scheduled verification nightly\.yml \(other scheduled workflows: build\.yml, clock\.yml\)$/m);
  assert.match(human, /^ {2}verification\/agent_workflow: .*\(no decision recorded; detected: pstack-verification-loop; files: skills\/verify-cli\//m);

  // not-applicable with a reason is drift while the repo ships verify skills, and silent once it ships none.
  const record = 'decisions:\n  agent_workflow:\n    choice: not-applicable\n    reason: "synthetic: no coding agents work here"\n';
  const shipping = scratch({ ...skill('.cursor/skills/verify-web'), 'eng.config.yml': record });
  assert.equal(find(scan(shipping, CATALOGUE).questions, 'agent_workflow', 'drift').note,
    'recorded not-applicable disagrees with the files: .cursor/skills/verify-web/');
  assert.deepEqual(scan(scratch({ 'eng.config.yml': record }), CATALOGUE).questions.filter(q => q.area === 'agent_workflow'), []);
  const adopted = 'decisions:\n  agent_workflow:\n    choice: pstack-verification-loop\n    reason: "synthetic: agents build this repo"\n';
  assert.deepEqual(scan(scratch({ ...skill('.cursor/skills/verify-web'), 'eng.config.yml': adopted }), CATALOGUE).questions
    .filter(q => q.area === 'agent_workflow'), [], 'a reasoned adoption with verify skills is silent');
});

test('workflows are read only from a real .github/workflows folder, never through a linked .github', () => {
  const outside = scratch({ 'workflows/nightly.yml': 'on:\n  schedule:\n    - cron: "0 6 * * 1"\njobs:\n  verify:\n    runs-on: ubuntu-latest\n    steps:\n      - run: agent run verify-web\n' });
  const dir = scratch({ 'eng.config.yml': 'decisions:\n  agent_workflow:\n    choice: not-applicable\n    reason: "synthetic: no coding agents work here"\n' });
  fs.symlinkSync(outside, path.join(dir, '.github'));
  const result = scan(dir, CATALOGUE);
  assert.deepEqual(result.facts.delivery.workflows, []);
  assert.deepEqual(result.facts.verification.scheduled_verification, []);
  assert.deepEqual(result.questions.filter(q => q.area === 'agent_workflow'), [], 'outside YAML raises no drift');
});

// Review round 2 regressions: a dangling `..` hop, a verify command at the start of a later run line, and a linked file
// outside the repo that is not a skill.
test('a dangling link adds no skill, a later run line still counts, and a linked outside file fragments nothing', () => {
  const dir = scratch({ 'skills/local/SKILL.md': '# Local\n' });
  fs.symlinkSync('absent/../local', path.join(dir, 'skills/verify-missing'));
  assert.equal(fs.existsSync(path.join(dir, 'skills/verify-missing')), false, 'the kernel cannot resolve it');
  assert.deepEqual(collectFacts(dir).verification.repo_verify_skills, []);
  fs.symlinkSync('local', path.join(dir, 'skills/verify-local'));
  assert.deepEqual(collectFacts(dir).verification.repo_verify_skills, ['skills/verify-local/'], 'a sibling hop still counts');

  const daily = scratch({ '.github/workflows/daily.yml': 'on:\n  schedule:\n    - cron: "0 1 * * *"\njobs:\n  daily:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n          date\n          verify-cli\n' });
  assert.deepEqual(collectFacts(daily).verification.scheduled_verification, ['daily.yml']);

  const outside = scratch({ 'notes.md': '# Notes\n' });
  const mirrors = scratch({ '.agents/skills/common/SKILL.md': '# Common\n', '.cursor/skills/.keep': '' });
  fs.symlinkSync('../../.agents/skills/common', path.join(mirrors, '.cursor/skills/common'));
  assert.equal(collectFacts(mirrors).verification.skill_dirs_fragmented, false, 'the mirror shares one owner');
  fs.symlinkSync(path.join(outside, 'notes.md'), path.join(mirrors, '.cursor/skills/notes.md'));
  assert.equal(collectFacts(mirrors).verification.skill_dirs_fragmented, false, 'a linked file owns nothing');
});

// Review round 3: a `..` after a child of a linked folder is never probed through that link.
test('a link hop checks each parent folder before probing a child behind it', () => {
  const repo = '/repo.invalid';
  const probed = [];
  const entry = (name, type) => ({ name, isDirectory: () => type === 'dir', isFile: () => type === 'file', isSymbolicLink: () => type === 'link' });
  const io = {
    lstatSync(file) {
      const relative = path.relative(repo, file);
      probed.push(relative);
      if (relative === 'skills') return entry('skills', 'dir');
      if (relative === 'skills/verify-alias') return entry('verify-alias', 'link');
      if (relative === 'skills/mirror') return entry('mirror', 'link');
      throw Object.assign(new Error('absent'), { code: 'ENOENT' });
    },
    readlinkSync: () => 'mirror/child/../local',
    readdirSync: (file, options) => file === path.join(repo, 'skills') ? (options?.withFileTypes ? [entry('verify-alias', 'link')] : ['verify-alias']) : [],
  };
  assert.deepEqual(collectFacts(repo, io).verification.repo_verify_skills, []);
  assert.deepEqual(probed.filter(relative => relative.startsWith('skills/mirror/')), [], 'nothing behind the linked folder is probed');
});

test('frameworks outside the catalogue show on the undecided question, never block, and rebut not-applicable', () => {
  const dir = scratch({
    'package.json': json({ name: 'outside-fixture', dependencies: { next: '15.0.0', '@remix-run/node': '2.0.0', hono: '4.0.0' } }),
    'requirements.txt': 'Django==5.1\nfastapi>=0.110\n',
    'Gemfile': 'source "https://rubygems.example"\ngem "rails", "~> 8.0"\n',
  });
  const r = eng(dir, 'scan', '--json');
  assert.equal(r.status, 0, r.stderr);
  const raised = JSON.parse(r.stdout).questions;
  assert.deepEqual(find(raised, 'web_ui', 'undecided').detected, { options: [], files: [], outside_catalogue: ['next', 'remix'] });
  assert.deepEqual(find(raised, 'backend', 'undecided').detected.outside_catalogue, ['hono', 'django', 'fastapi', 'rails']);
  assert.equal(raised.filter(q => q.kind !== 'undecided').length, 0, 'an outside framework raises no migrate or drift of its own');
  const human = eng(dir, 'scan').stdout;
  assert.match(human, /^ {2}stack\/web_ui: .*\(no decision recorded; detected: next \(outside catalogue\), remix \(outside catalogue\)\)$/m);
  assert.match(human, /^ {2}stack\/backend: .*detected: hono \(outside catalogue\), django \(outside catalogue\), fastapi \(outside catalogue\), rails \(outside catalogue\)\)$/m);
  assert.deepEqual(collectFacts(dir).stack.gems, ['rails']);

  const declined = scratch({ 'package.json': json({ dependencies: { next: '15.0.0' } }),
    'eng.config.yml': 'decisions:\n  web_ui:\n    choice: not-applicable\n    reason: "synthetic: no UI"\n' });
  assert.equal(find(scan(declined, CATALOGUE).questions, 'web_ui', 'drift').note,
    'recorded not-applicable disagrees with the files: next (outside catalogue)');
  const reasoned = scratch({ 'package.json': json({ dependencies: { next: '15.0.0' } }),
    'eng.config.yml': 'decisions:\n  web_ui:\n    choice: react-vite-tanstack\n    reason: "synthetic: moving off next"\n    reviewed_epoch: 2\n' });
  assert.deepEqual(scan(reasoned, CATALOGUE).questions.filter(q => q.area === 'web_ui'), [], 'a reasoned record stays silent');
});

test('the human report ends with a mechanic: pointer while questions remain, and --json never carries it', () => {
  const MECHANIC = path.join(ROOT, 'skills/eng-mechanic/SKILL.md');
  const open = scratch({ 'package.json': json({ name: 'footer-fixture' }) });
  const lines = eng(open, 'scan').stdout.trimEnd().split('\n');
  assert.equal(lines.at(-1), `mechanic: read ${MECHANIC} before answering these questions.`);
  assert.ok(fs.statSync(MECHANIC).isFile(), 'the pointer names a file the package ships');
  const doc = eng(open, 'scan', '--json');
  assert.equal(doc.status, 0, doc.stderr);
  assert.ok(JSON.parse(doc.stdout).questions.length > 0, 'the JSON run has questions too');
  assert.ok(!doc.stdout.includes(MECHANIC) && !doc.stdout.includes('mechanic:'), 'no footer and no host path in --json');

  // Every area recorded not-applicable with a reason, in an empty repo: questions: 0, and no footer.
  const record = CATALOGUE.areas.map(area => `  ${area.id}:\n    choice: not-applicable\n    reason: "synthetic: nothing here"\n`).join('');
  const closed = scratch({ 'eng.config.yml': `decisions:\n${record}` });
  const human = eng(closed, 'scan').stdout;
  assert.match(human, /^questions: 0 \(/m);
  assert.doesNotMatch(human, /^mechanic:/m);
});

test('outside-catalogue detection skips a Remix utility package and a Ruby block comment, and reads a multiline gem call', () => {
  const fetchOnly = scratch({ 'package.json': json({ dependencies: { '@remix-run/web-fetch': '4.0.0' } }),
    'eng.config.yml': 'decisions:\n  web_ui:\n    choice: not-applicable\n    reason: "synthetic: a CLI"\n' });
  assert.deepEqual(scan(fetchOnly, CATALOGUE).questions.filter(q => q.area === 'web_ui'), [], 'a fetch polyfill is not Remix');
  const remix = scratch({ 'package.json': json({ dependencies: { '@remix-run/react': '2.0.0' } }) });
  assert.deepEqual(find(scan(remix, CATALOGUE).questions, 'web_ui', 'undecided').detected.outside_catalogue, ['remix']);
  const gemfile = text => collectFacts(scratch({ Gemfile: text })).stack.gems;
  assert.deepEqual(gemfile('=begin\ngem "rails"\n=end\ngem "puma"\n'), ['puma'], 'a block comment declares nothing');
  assert.deepEqual(gemfile('# gem "rails"\ngem(\n  "rails",\n  "~> 8.0"\n)\n'), ['rails'], 'a multiline call counts, a comment line does not');
  assert.deepEqual(gemfile('=begin\ngem "rails"\n=end-note\ngem "sidekiq"\n=end\ngem "puma"\n'), ['puma'], '=end-note does not end a block comment');
  assert.deepEqual(gemfile('x = <<~TEXT\n=begin-note\nTEXT\ngem "rails"\n=end\n'), ['rails'], '=begin-note does not start a block comment');
  assert.deepEqual(gemfile('gem( # the web framework\n  "rails"\n)\n'), ['rails'], 'a comment before the first argument is skipped');
  assert.deepEqual(gemfile('=begin\f\ngem "rails"\n=end\ngem "puma"\n'), ['puma'], 'a form feed after =begin still opens a block comment');
  assert.deepEqual(gemfile('=begin\ngem "rails"\n=end\v\ngem "puma"\n'), ['puma'], 'a vertical tab after =end still closes it');
  assert.deepEqual(gemfile('name = "puma"\ngem( # example: "rails"\n  name\n)\n'), [], 'a quoted name inside a comment is not the argument');
});

// Matt, 10 Dec 2026: an area the repo runs with tools the catalogue does not carry records choice: outside-catalogue,
// with what it uses and why. It is never drift against what the files show, only against its own shape, and it is
// listed in its own block so it never becomes silent debt.
test('choice: outside-catalogue with using and reason is silent against detections and listed in its own block', () => {
  const dir = scratch({
    'package.json': JSON.stringify({ name: 'demo', private: true, devDependencies: { fallow: '1.0.0', oxlint: '1.0.0', typescript: '6.0.0' } }),
    '.github/workflows/release.yml': 'on:\n  push:\n    tags: ["v*"]\njobs: {}\n',
    'eng.config.yml': [
      'decisions:',
      '  static_analysis:',
      '    choice: outside-catalogue',
      '    using: "direct oxlint + oxfmt + fallow + tsc 7"',
      '    reason: "no Vite+ yet; reconsider when the app moves to Vite+"',
      // 0.56.0 raised static_analysis and verification to epoch 2, waking outside-catalogue: a stamp at 2 keeps them silent.
      '    reviewed_epoch: 2',
      '    reviewed_on: "2026-12-16"',
      '  release_cutting:',
      '    choice: outside-catalogue',
      '    using: "a tag-triggered release.yml"',
      '    reason: "Rust crates; no Changesets"',
      '  verification:',
      '    choice: outside-catalogue',
      '    using: "hand-run smoke scripts"',
      '    reason: "no PStack loop yet"',
      '    reviewed_epoch: 2',
      '    reviewed_on: "2026-12-16"',
      '',
    ].join('\n'),
  });
  const facts = collectFacts(dir);
  assert.ok(facts.verification.static_tools.includes('fallow'), 'the fixture does detect a catalogue tool in the area');
  const result = scan(dir);
  for (const area of ['static_analysis', 'release_cutting', 'verification'])
    assert.equal(result.questions.filter(q => q.area === area).length, 0, `${area}: no question`);
  const byArea = [...result.outside_catalogue].sort((x, y) => x.area.localeCompare(y.area));
  assert.deepEqual(byArea, [
    { domain: 'delivery', area: 'release_cutting', using: 'a tag-triggered release.yml', reason: 'Rust crates; no Changesets' },
    { domain: 'verification', area: 'static_analysis', using: 'direct oxlint + oxfmt + fallow + tsc 7', reason: 'no Vite+ yet; reconsider when the app moves to Vite+' },
    { domain: 'verification', area: 'verification', using: 'hand-run smoke scripts', reason: 'no PStack loop yet' },
  ]);
  const text = eng(dir, 'scan').stdout;
  assert.match(text, /^outside-catalogue: 3\.$/m);
  assert.match(text, /^ {2}verification\/static_analysis: using direct oxlint \+ oxfmt \+ fallow \+ tsc 7 \(no Vite\+ yet; reconsider when the app moves to Vite\+\)$/m);
  const doc = JSON.parse(eng(dir, 'scan', '--json').stdout);
  assert.deepEqual(doc.outside_catalogue, result.outside_catalogue);
  assert.equal(doc.facts.delivery.record.decisions.static_analysis.using, 'direct oxlint + oxfmt + fallow + tsc 7', 'the record keeps using');
  assert.equal(JSON.parse(eng(scratch(), 'scan', '--json').stdout).outside_catalogue.length, 0, 'empty when nothing is recorded');
});

test('choice: outside-catalogue is drift without using or reason, inside choices, or beside choices', () => {
  const record = body => scratch({ 'eng.config.yml': `decisions:\n${body}` });
  const drift = (dir, area) => scan(dir).questions.filter(q => q.area === area);
  const cases = [
    ['  static_analysis:\n    choice: outside-catalogue\n    reason: "why"\n', /recorded outside-catalogue needs using: using: what the repo runs here; reason: why it stays outside the catalogue/],
    ['  static_analysis:\n    choice: outside-catalogue\n    using: "oxlint"\n    reason: "  "\n', /recorded outside-catalogue needs reason:/],
    ['  static_analysis:\n    choice: outside-catalogue\n', /recorded outside-catalogue needs using and reason:/],
    ['  static_analysis:\n    choice: outside-catalogue\n    using: 7\n    reason: "why"\n', /needs using:/],
    ['  app_and_ci:\n    choices: [outside-catalogue]\n    using: "x"\n    reason: "y"\n', /decisions\.app_and_ci\.choices lists outside-catalogue: record choice: outside-catalogue on its own/],
    ['  app_and_ci:\n    choice: outside-catalogue\n    choices: [install-firewall]\n    using: "x"\n    reason: "y"\n', /records both choice and choices: keep one/],
  ];
  for (const [body, note] of cases) {
    const dir = record(body), area = /^ {2}(\w+):/.exec(body)[1];
    const raised = drift(dir, area);
    assert.equal(raised.length, 1, body);
    assert.equal(raised[0].kind, 'drift', body);
    assert.match(raised[0].note, note, body);
    assert.deepEqual(scan(dir).outside_catalogue, [], `${body}: a malformed record is not listed`);
  }
});

test('a model-check skill folder is a repo formal verify skill', () => {
  const skill = name => ({ [`${name}/SKILL.md`]: `---\nname: ${path.basename(name)}\n---\n` });
  const dir = scratch({ ...skill('.agents/skills/model-check-record-moves'), ...skill('.agents/skills/model-check'), ...skill('.agents/skills/model-checker-notes') });
  assert.deepEqual(collectFacts(dir).verification.repo_formal_verify_skills, ['.agents/skills/model-check/', '.agents/skills/model-check-record-moves/']);
  assert.match(eng(dir, 'scan').stdout, /formal verify skills \.agents\/skills\/model-check\/, \.agents\/skills\/model-check-record-moves\//);
});

test('a verify-<topic>-formal skill folder is a repo formal verify skill, not a plain verify skill', () => {
  const skill = at => ({ [`${at}/SKILL.md`]: '# skill\n' });
  const dir = scratch({ ...skill('.agents/skills/verify-ledger-formal'), ...skill('.agents/skills/verify-web'), ...skill('.agents/skills/verify-formal') });
  const facts = collectFacts(dir).verification;
  assert.deepEqual(facts.repo_formal_verify_skills, ['.agents/skills/verify-ledger-formal/']);
  assert.deepEqual(facts.repo_verify_skills, ['.agents/skills/verify-formal/', '.agents/skills/verify-web/'], 'verify-formal names no topic, so it stays a plain verify skill');
});

test('a convex.json or convex/ folder, at the root or in a workspace member, detects stack/data: convex', () => {
  const dataDetected = files => find(questions(CATALOGUE, collectFacts(scratch(files))), 'data', 'undecided').detected?.options ?? [];
  assert.deepEqual(dataDetected({ 'package.json': json({ name: 'r' }), 'convex.json': '{"functions": "src/convex/"}\n',
    'src/convex/schema.ts': 'export {};\n' }), ['convex'], 'root convex.json with functions under src/convex/');
  const member = files => dataDetected({ 'package.json': json({ name: 'm', workspaces: ['packages/*'] }),
    'packages/backend/package.json': json({ name: '@m/backend' }), ...files });
  assert.deepEqual(member({ 'packages/backend/convex.json': '{}\n' }), ['convex'], 'a member convex.json alone');
  assert.deepEqual(member({ 'packages/backend/convex/schema.ts': 'export {};\n' }), ['convex'], 'a member convex/ folder alone');
  assert.deepEqual(dataDetected({ 'package.json': json({ name: 'n' }), 'notconvex.json': '{}\n', 'convex.jsonc': '{}\n' }), [], 'only convex.json itself');
});

// Review r1 of #290: a release_cutting record that states only choices is a record, though nothing shows a release.
test('a release_cutting choices list with no release in the files still gets its drift', () => {
  const dir = scratch({
    'package.json': JSON.stringify({ name: 'demo', private: true }),
    'eng.config.yml': 'decisions:\n  release_cutting:\n    choices: [outside-catalogue]\n    using: "x"\n    reason: "y"\n',
  });
  const text = eng(dir, 'scan').stdout;
  assert.match(text, /delivery\/release_cutting: .*decisions\.release_cutting\.choices is for checklist areas/);
});

// 0.54.0: brownfield preflight facts. Every git layout below is synthetic: plain files, no git command, no network.
const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40);
test('eng scan reads HEAD against origin trunk from ref files, and warns when they differ', () => {
  const ahead = scratch({ '.git/HEAD': 'ref: refs/heads/feature/kiosk\n', '.git/refs/heads/feature/kiosk': `${A}\n`,
    '.git/refs/remotes/origin/main': `${B}\n` });
  assert.deepEqual(collectFacts(ahead).repo.git,
    { branch: 'feature/kiosk', detached: false, head: A, trunk: 'origin/main', trunk_head: B, matches_trunk: false });
  assert.match(eng(ahead, 'scan').stdout,
    /^git: branch feature\/kiosk at aaaaaaaaaaaa; warning: HEAD differs from origin\/main at bbbbbbbbbbbb \(as of the last fetch\): verify against trunk/m);
  // packed-refs, and origin/HEAD naming master over main.
  const packed = scratch({ '.git/HEAD': 'ref: refs/heads/master\n',
    '.git/packed-refs': `# pack-refs with: peeled fully-peeled sorted\n${C} refs/heads/master\n${A} refs/remotes/origin/main\n${C} refs/remotes/origin/master\n`,
    '.git/refs/remotes/origin/HEAD': 'ref: refs/remotes/origin/master\n' });
  assert.deepEqual(collectFacts(packed).repo.git,
    { branch: 'master', detached: false, head: C, trunk: 'origin/master', trunk_head: C, matches_trunk: true });
  assert.match(eng(packed, 'scan').stdout, /^git: branch master at cccccccccccc; matches origin\/master as of the last fetch$/m);
  // Detached, with no remote ref at all.
  const lone = scratch({ '.git/HEAD': `${A}\n` });
  assert.deepEqual(collectFacts(lone).repo.git,
    { branch: null, detached: true, head: A, trunk: null, trunk_head: null, matches_trunk: null });
  assert.match(eng(lone, 'scan').stdout, /^git: detached HEAD at aaaaaaaaaaaa; no origin\/main or origin\/master ref, so trunk is unchecked$/m);
  // No .git: nothing, and the report has no git line.
  const none = scratch({ 'package.json': json({ name: 'no-git-fixture' }) });
  assert.equal(collectFacts(none).repo.git, null);
  assert.doesNotMatch(eng(none, 'scan').stdout, /^git:/m);
});

test('a linked worktree reads HEAD from its gitdir and the refs from the common folder', () => {
  const main = scratch({ '.git/refs/heads/topic': `${A}\n`, '.git/refs/remotes/origin/main': `${B}\n`,
    '.git/worktrees/topic/HEAD': 'ref: refs/heads/topic\n', '.git/worktrees/topic/commondir': '../..\n' });
  const tree = scratch({ '.git': `gitdir: ${path.join(main, '.git/worktrees/topic')}\n` });
  // Without the back-pointer git writes in the worktree's folder, the pointer is not trusted.
  assert.equal(collectFacts(tree).repo.git, null);
  fs.writeFileSync(path.join(main, '.git/worktrees/topic/gitdir'), `${path.join(tree, '.git')}\n`);
  assert.deepEqual(collectFacts(tree).repo.git,
    { branch: 'topic', detached: false, head: A, trunk: 'origin/main', trunk_head: B, matches_trunk: false });
  // A relative gitdir resolves from the worktree root.
  const sibling = path.join(path.dirname(main), `${path.basename(main)}-wt`);
  fs.mkdirSync(sibling);
  TMP.push(sibling);
  fs.writeFileSync(path.join(sibling, '.git'), `gitdir: ../${path.basename(main)}/.git/worktrees/topic\n`);
  assert.equal(collectFacts(sibling).repo.git, null, 'the back-pointer names the other checkout');
  fs.writeFileSync(path.join(main, '.git/worktrees/topic/gitdir'), `${path.join(sibling, '.git')}\n`);
  assert.equal(collectFacts(sibling).repo.git.head, A);
  // Review round 2: a linked worktree folder under worktrees/ is not followed, even with both pointers in place.
  const decoy = scratch({ 'HEAD': `${C}\n`, 'commondir': `${path.join(main, '.git')}\n` });
  fs.symlinkSync(decoy, path.join(main, '.git/worktrees/decoy'));
  const viaLink = scratch({ '.git': `gitdir: ${path.join(main, '.git/worktrees/decoy')}\n` });
  fs.writeFileSync(path.join(decoy, 'gitdir'), `${path.join(viaLink, '.git')}\n`);
  const opened = [];
  const spy = { ...fs, readFileSync: (file, ...rest) => { opened.push(String(file)); return fs.readFileSync(file, ...rest); } };
  assert.equal(collectFacts(viaLink, spy).repo.git, null);
  assert.deepEqual(opened.filter(file => file.includes('decoy') || file.startsWith(decoy)), [], 'nothing under the linked folder is opened');
  // A link higher up the path is refused the same way: the worktree folder reached through a linked parent.
  const alias = `${main}-alias`;
  fs.symlinkSync(main, alias);
  TMP.push(alias);
  const viaParent = scratch({ '.git': `gitdir: ${path.join(alias, '.git/worktrees/topic')}\n` });
  opened.length = 0;
  assert.equal(collectFacts(viaParent, spy).repo.git, null);
  assert.deepEqual(opened.filter(file => file.startsWith(alias)), [], 'nothing is read through the linked parent');
  // A pointer outside a worktrees/ folder (a submodule, or anywhere else) reads as no checkout.
  const elsewhere = scratch({ 'meta/HEAD': `${A}\n`, 'meta/commondir': '..\n' });
  const pointed = scratch({ '.git': `gitdir: ${path.join(elsewhere, 'meta')}\n` });
  fs.writeFileSync(path.join(elsewhere, 'meta/gitdir'), `${path.join(pointed, '.git')}\n`);
  assert.equal(collectFacts(pointed).repo.git, null);
  // A .git file with no gitdir line is no checkout.
  assert.equal(collectFacts(scratch({ '.git': 'not a pointer\n' })).repo.git, null);
  // Review round 4: two failed lookups are no match. The back-pointer names a missing path and the checkout's .git
  // vanishes after it is read, so both real paths are unknown.
  fs.writeFileSync(path.join(main, '.git/worktrees/topic/gitdir'), `${path.join(main, 'gone/.git')}\n`);
  const vanished = { ...fs, realpathSync: (file, ...rest) => {
    if (String(file) === path.join(tree, '.git')) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return fs.realpathSync(file, ...rest);
  } };
  assert.equal(collectFacts(tree, vanished).repo.git, null);
});

test('a linked .git folder or a linked refs folder is never followed', () => {
  const real = scratch({ '.git/HEAD': `${A}\n`, '.git/refs/remotes/origin/main': `${B}\n` });
  const linked = scratch({});
  fs.symlinkSync(path.join(real, '.git'), path.join(linked, '.git'));
  assert.equal(collectFacts(linked).repo.git, null);
  const refs = scratch({ '.git/HEAD': `${A}\n` });
  fs.mkdirSync(path.join(refs, '.git/refs'), { recursive: true });
  fs.symlinkSync(path.join(real, '.git/refs/remotes'), path.join(refs, '.git/refs/remotes'));
  assert.equal(collectFacts(refs).repo.git.trunk, null, 'the remote refs behind a linked folder are not read');
});

test('a ref name that climbs out of the git folder is never opened', () => {
  const dir = scratch({ '.git/HEAD': 'ref: refs/heads/../../../outside\n', 'outside': `${A}\n`,
    '.git/refs/remotes/origin/HEAD': 'ref: refs/remotes/origin/../../../../outside\n', '.git/refs/remotes/origin/main': `${B}\n` });
  assert.deepEqual(collectFacts(dir).repo.git,
    { branch: null, detached: false, head: null, trunk: 'origin/main', trunk_head: B, matches_trunk: null });
  const reads = [];
  const io = { ...fs, readFileSync: (file, ...rest) => { reads.push(String(file)); return fs.readFileSync(file, ...rest); } };
  collectFacts(dir, io);
  assert.ok(!reads.some(file => file === path.join(dir, 'outside')), 'the climbing ref is not read');
});

test('eng scan lists ratchet baselines in the root and in members', () => {
  const dir = scratch({ 'package.json': json({ name: 'ratchet-fixture', workspaces: ['packages/*'] }),
    'oxlint-suppressions.json': '{}\n', 'packages/api/package.json': json({ name: 'api' }),
    'packages/api/eslint-suppressions.json': '{}\n', 'packages/api/.basedpyright/baseline.json': '{}\n',
    'packages/api/.betterer.results.bak': '', 'suppressions.json': '{}\n' });
  assert.deepEqual(collectFacts(dir).verification.ratchet_files,
    ['oxlint-suppressions.json', 'packages/api/eslint-suppressions.json', 'packages/api/.basedpyright/baseline.json']);
  assert.match(eng(dir, 'scan').stdout,
    /; ratchet baselines oxlint-suppressions\.json, packages\/api\/eslint-suppressions\.json, packages\/api\/\.basedpyright\/baseline\.json$/m);
  const plain = scratch({ 'package.json': json({ name: 'plain-fixture' }) });
  assert.deepEqual(collectFacts(plain).verification.ratchet_files, []);
  assert.doesNotMatch(eng(plain, 'scan').stdout, /ratchet baselines/);
});

test('a first scan groups undecided areas the files already answer, and a pre-0.30 record gets a baseline-pass note', () => {
  const files = { 'package.json': json({ name: 'baseline-fixture', packageManager: 'pnpm@10.0.0' }), 'pnpm-lock.yaml': '' };
  const old = scratch({ ...files, 'eng.config.yml': 'ship:\n  model: manager\nmerge:\n  squash: true\nstack:\n  defaults:\n    language: typescript-effect\n' });
  const doc = JSON.parse(eng(old, 'scan', '--json').stdout);
  assert.equal(doc.facts.delivery.record.baseline_pass, true);
  assert.match(doc.questions.find(q => q.domain === 'legacy').note, /top-level keys merge, ship are no longer read/);
  const undecided = doc.questions.filter(q => q.kind === 'undecided');
  assert.deepEqual(undecided.filter(q => q.matched).map(q => q.area), ['package_manager']);
  assert.ok(undecided.filter(q => !q.matched).length > 10);
  const human = eng(old, 'scan').stdout;
  assert.match(human, /^baseline pass: this record has the pre-0\.30 shape and no decisions\. .*Tier 1 safety floor.*Tier 2/m);
  const matchedHeader = human.indexOf('undecided, files already show an option (1): confirm in the code, then record\n  stack/package_manager:');
  const rest = human.indexOf(`undecided, nothing detected (${undecided.length - 1}):`);
  assert.ok(matchedHeader > 0 && rest > matchedHeader, 'the matched block prints first');
  assert.doesNotMatch(human, /^undecided:$/m);
  // A recorded decision ends the baseline pass, and nothing matched keeps the old single block.
  const settled = scratch({ ...files, 'eng.config.yml': 'merge:\n  squash: true\ndecisions:\n  package_manager:\n    choice: pnpm-viteplus\n    reason: "synthetic"\n' });
  assert.equal(collectFacts(settled).delivery.record.baseline_pass, false);
  const settledHuman = eng(settled, 'scan').stdout;
  assert.doesNotMatch(settledHuman, /^baseline pass:/m);
  assert.match(settledHuman, /^undecided:$/m);
});

// stack/olap is optional: workload-scoped, so scan raises it only when the files show one of its options or the record
// names it. Once matched or recorded, every normal rule applies unchanged.
test('an optional area stays silent in a plain repo, in the questions, the report and --all-pointers', () => {
  for (const dir of [BUN, PNPM, scratch()]) {
    const doc = JSON.parse(eng(dir, 'scan', '--json', '--all-pointers').stdout);
    assert.equal(doc.questions.filter(q => q.area === 'olap').length, 0, `${dir}: no stack/olap question`);
    assert.equal(doc.pointers.filter(p => p.area === 'olap').length, 0, `${dir}: no OLAP pointer with --all-pointers`);
    assert.doesNotMatch(eng(dir, 'scan').stdout, /olap/i, `${dir}: no olap line in the report`);
    assert.doesNotMatch(eng(dir, 'scan', '--all-pointers').stdout, /olap/i);
  }
  assert.ok(CATALOGUE.areas.find(area => area.id === 'olap').optional, 'stack/olap is optional in the catalogue');
});

test('a ClickHouse or DuckDB client in the files raises stack/olap as a matched undecided question', () => {
  const cases = [
    [{ 'package.json': json({ name: 'olap-fixture', dependencies: { '@clickhouse/client': '^1.0.0' } }) }, 'clickhouse'],
    [{ 'package.json': json({ name: 'olap-fixture', devDependencies: { '@duckdb/node-api': '^1.0.0' } }) }, 'duckdb-motherduck'],
    [{ 'requirements.txt': 'duckdb==1.1.0\n' }, 'duckdb-motherduck'],
    [{ 'pyproject.toml': '[project]\nname = "olap-fixture"\ndependencies = ["duckdb>=1.1"]\n' }, 'duckdb-motherduck'],
    [{ 'pyproject.toml': '[project]\nname = "olap-fixture"\ndependencies = ["clickhouse-connect>=0.8"]\n' }, 'clickhouse'],
    // pip reads a project name in its PEP 503 normal form, so these spellings name the same clients.
    [{ 'requirements.txt': 'Clickhouse_Connect==0.8.0\n' }, 'clickhouse'],
    [{ 'pyproject.toml': '[tool.poetry.dependencies]\npython = "^3.12"\n"clickhouse.driver" = "^0.2"\n' }, 'clickhouse'],
    [{ 'pyproject.toml': "[tool.poetry.group.dev.dependencies]\n'Clickhouse_Connect' = \"^0.8\"\n" }, 'clickhouse'],
    [{ 'requirements.txt': 'DuckDB>=1.1\n' }, 'duckdb-motherduck'],
  ];
  for (const [files, option] of cases) {
    const dir = scratch(files);
    const doc = JSON.parse(eng(dir, 'scan', '--json').stdout);
    const asked = doc.questions.filter(q => q.area === 'olap');
    assert.equal(asked.length, 1, `${Object.keys(files)[0]}: one stack/olap question`);
    assert.equal(asked[0].kind, 'undecided');
    assert.equal(asked[0].matched, true);
    assert.deepEqual(asked[0].detected, { options: [option], files: [] });
    assert.deepEqual(doc.pointers.filter(p => p.area === 'olap').map(p => p.option), [option], 'the detected option lists its pointers');
    const human = eng(dir, 'scan').stdout;
    const matched = human.slice(human.indexOf('undecided, files already show an option'), human.indexOf('undecided, nothing detected'));
    assert.match(matched, new RegExp(`^ {2}stack/olap: .*\\(no decision recorded; detected: ${option}\\)$`, 'm'), 'listed in the matched group');
  }
});

test('@planetscale/database is the Vitess/MySQL driver and never detects stack/database: planetscale-postgres', () => {
  const dir = scratch({ 'package.json': json({ name: 'mysql-fixture', dependencies: { '@planetscale/database': '^1.0.0' } }) });
  const doc = JSON.parse(eng(dir, 'scan', '--json').stdout);
  const database = doc.questions.find(q => q.area === 'database');
  assert.ok(!database?.detected?.options.includes('planetscale-postgres'));
  assert.equal(doc.pointers.filter(p => p.option === 'planetscale-postgres').length, 0);
});

test('a recorded optional area follows every normal rule: an experimental pick, its missing reason and its drift', () => {
  // A reasoned experimental pick with no edge files: in the experimental block and --rethink, never a question.
  const picked = scratch({ 'eng.config.yml': 'decisions:\n  edge:\n    choice: voidzero-void\n    reason: "synthetic: an edge trial"\n' });
  const doc = JSON.parse(eng(picked, 'scan', '--json', '--rethink').stdout);
  assert.equal(doc.questions.filter(q => q.area === 'edge').length, 0);
  assert.deepEqual(doc.experimental, [{ domain: 'stack', area: 'edge', choice: 'voidzero-void', source: 'recorded', note: 'recorded voidzero-void is experimental, not a default' }]);
  assert.deepEqual(doc.rethink.standing.map(e => `${e.area}/${e.choice}`), ['edge/voidzero-void']);
  assert.deepEqual(doc.pointers.map(p => `${p.area}/${p.option}`), ['edge/voidzero-void'], 'a recorded pick keeps its pointers');
  assert.match(eng(picked, 'scan').stdout, /^ {2}stack\/edge\/voidzero-void: recorded voidzero-void is experimental, not a default$/m);
  // A reasoned proven pick in an optional area is settled: no block, no question, and --rethink files it as settled.
  const proven = JSON.parse(eng(scratch({ 'eng.config.yml': 'decisions:\n  olap:\n    choice: timescaledb\n    reason: "synthetic: time-series rollups"\n' }), 'scan', '--json', '--rethink').stdout);
  assert.deepEqual([proven.experimental, proven.questions.filter(q => q.area === 'olap'), proven.rethink.settled.map(e => e.choice)], [[], [], ['timescaledb']]);
  // No reason: the same undecided question any area's unreasoned record raises.
  const ask = (area, choice) => {
    const dir = scratch({ 'eng.config.yml': `decisions:\n  ${area}:\n    choice: ${choice}\n` });
    return JSON.parse(eng(dir, 'scan', '--json').stdout).questions.filter(q => q.area === area);
  };
  const [olap] = ask('olap', 'clickhouse'), [data] = ask('data', 'convex');
  assert.equal(olap.kind, data.kind);
  assert.equal(olap.matched, false);
  assert.equal(olap.note, 'recorded clickhouse has no reason');
  assert.equal(data.note, 'recorded convex has no reason');
  // A record with no choice, or one the files contradict, still surfaces.
  const bare = scratch({ 'eng.config.yml': 'decisions:\n  olap:\n    reason: "synthetic"\n' });
  assert.equal(JSON.parse(eng(bare, 'scan', '--json').stdout).questions.filter(q => q.area === 'olap').length, 1, 'a malformed record is never silent');
  const contradicted = scratch({
    'eng.config.yml': 'decisions:\n  olap:\n    choice: timescaledb\n    reason: "synthetic"\n',
    'package.json': json({ name: 'olap-fixture', dependencies: { duckdb: '^1.0.0' } }),
  });
  const drift = JSON.parse(eng(contradicted, 'scan', '--json').stdout).questions.filter(q => q.area === 'olap');
  assert.deepEqual(drift.map(q => [q.kind, q.note]), [['drift', 'recorded timescaledb disagrees with the files: duckdb-motherduck']]);
});

// 0.56.0: a Python CLI, automation or operations repo names the stdlib language option, uv and the local CI conductor,
// and its web and app areas stay quiet until the files or the record raise them.
test('a non-web Python repo matches python-stdlib, uv and local-webhook-dag, and stays quiet on web and app areas', () => {
  const WEB = ['web_ui', 'data', 'database', 'backend', 'hosting', 'auth', 'email'];
  const asked = dir => questions(CATALOGUE, collectFacts(dir));
  const byArea = (list, id) => list.find(q => q.area === id);
  const ops = scratch({
    'pyproject.toml': '[project]\nname = "host-tools"\nrequires-python = ">=3.12"\ndependencies = []\n\n'
      + '[dependency-groups]\ndev = ["ruff", "ty", "shellcheck-py", "pytest", "hypothesis"]\n',
    'uv.lock': 'version = 1\n',
    '.ci/checks.json': '{"checks": []}\n',
    'tools/report.py': 'import json\n',
  });
  const facts = collectFacts(ops);
  assert.deepEqual(facts.stack.python.runtime_dependencies, []);
  assert.equal(facts.stack.python.uv_lock, true);
  assert.ok(facts.stack.infra.includes('.ci/checks.json'));
  const list = asked(ops);
  for (const id of WEB) assert.equal(byArea(list, id), undefined, `${id} stays quiet`);
  assert.deepEqual(byArea(list, 'language').detected.options, ['python-stdlib']);
  assert.equal(byArea(list, 'language').matched, true);
  assert.deepEqual(byArea(list, 'package_manager').detected.options, ['uv']);
  // 0.56.1: with nothing recorded, the check graph names the conductor, and the dev tools name the static and proof picks.
  assert.deepEqual(byArea(list, 'ci_runners').detected, { options: ['local-webhook-dag'], files: [] });
  assert.deepEqual(byArea(list, 'static_analysis').detected.options, ['ruff-ty-shellcheck']);
  assert.deepEqual(byArea(list, 'verification').detected.options, ['pytest-hypothesis']);

  // Review r2: a check graph run by hand never rebuts a recorded not-applicable.
  const manual = asked(scratch({
    '.ci/checks.json': '{}\n',
    'eng.config.yml': 'decisions:\n  ci_runners:\n    choice: not-applicable\n    reason: "checks run by hand from the graph; no CI service"\n',
  }));
  assert.equal(byArea(manual, 'ci_runners'), undefined, 'no drift on not-applicable');
  // Review r2: Flask only in an included requirements file still keeps the web questions.
  const includedFlask = asked(scratch({ 'requirements.txt': '-r requirements/base.txt\n', 'requirements/base.txt': 'flask\n' }));
  // data and backend hold JS options alone, so a Python repo is never asked them until its files show one.
  for (const id of WEB) assert.equal(Boolean(byArea(includedFlask, id)), !['data', 'backend'].includes(id), `${id} when the dependencies are unknown`);

  // Review r1: a check graph read by a reusable workflow never contradicts a recorded runner.
  const reusable = asked(scratch({
    '.ci/checks.json': '{}\n',
    '.github/workflows/ci.yml': 'on: pull_request\njobs:\n  ci:\n    uses: example/ci/.github/workflows/run.yml@v1\n',
    'eng.config.yml': 'decisions:\n  ci_runners:\n    choice: github-hosted\n    reason: "the reusable workflow runs on GitHub-hosted runners"\n',
  }));
  assert.equal(byArea(reusable, 'ci_runners'), undefined, 'no drift from the file name alone');
  // Review r1: uv.lock beside a JS toolchain is tooling, so a recorded npm stays quiet.
  const npmTools = asked(scratch({
    'package.json': '{"packageManager": "npm@11.0.0", "scripts": {"test": "node --test"}}',
    'pyproject.toml': '[tool.ruff]\nline-length = 120\n',
    'uv.lock': 'version = 1\n',
    'eng.config.yml': 'decisions:\n  package_manager:\n    choice: npm\n    reason: "npm runs the scripts; uv only pins Python lint tools"\n',
  }));
  assert.equal(byArea(npmTools, 'package_manager'), undefined, 'no drift against uv');
  assert.ok(byArea(npmTools, 'web_ui'), 'a repo with JS scripts keeps its web questions');
  // Review r1: a dependency-free Node service with a tooling-only pyproject keeps its web questions.
  const node = asked(scratch({ 'pyproject.toml': '[tool.ruff]\n', '.nvmrc': '24\n' }));
  for (const id of WEB) assert.ok(byArea(node, id), `${id} is asked of a repo pinning Node`);
  // Review r1: an included requirements file may hold runtime dependencies, so stdlib-only is not claimed.
  const include = asked(scratch({ 'requirements.txt': '-r requirements/base.txt\n', 'requirements/base.txt': 'requests\n' }));
  assert.equal(byArea(include, 'language').detected, undefined);

  // A runtime dependency is not stdlib-only, but the repo is still not a web app.
  const withDeps = asked(scratch({ 'pyproject.toml': '[project]\nname = "x"\ndependencies = ["requests"]\n' }));
  assert.equal(byArea(withDeps, 'language').detected, undefined);
  assert.equal(byArea(withDeps, 'web_ui'), undefined);

  // A Python web framework, a JS manifest dependency or a record brings the areas back.
  const fastapi = asked(scratch({ 'pyproject.toml': '[project]\nname = "x"\ndependencies = ["fastapi"]\n' }));
  for (const id of WEB) assert.equal(Boolean(byArea(fastapi, id)), id !== 'data', `${id} of a FastAPI repo`);
  const flask = asked(scratch({ 'requirements.txt': 'Flask==3.1\n' }));
  for (const id of WEB) assert.equal(Boolean(byArea(flask, id)), !['data', 'backend'].includes(id), `${id} of a Flask repo`);
  const polyglot = asked(scratch({ 'pyproject.toml': '[project]\nname = "x"\n', 'package.json': '{"dependencies": {"react": "19.0.0"}}' }));
  assert.ok(byArea(polyglot, 'web_ui'), 'a repo with JS dependencies keeps its web questions');
  assert.equal(byArea(polyglot, 'language').detected, undefined, 'and names no Python language option');
  const recorded = asked(scratch({
    'pyproject.toml': '[project]\nname = "x"\n',
    'eng.config.yml': 'decisions:\n  web_ui:\n    choice: astro\n',
  }));
  assert.ok(byArea(recorded, 'web_ui'), 'a record without a reason is still asked');

  // A JS repo keeps every web question and never names uv without a uv.lock.
  const js = asked(scratch({ 'package.json': '{"dependencies": {"react": "19.0.0"}}', 'pnpm-lock.yaml': '' }));
  for (const id of WEB) assert.ok(byArea(js, id), `${id} is asked of a JS repo`);
  assert.ok(!(byArea(js, 'package_manager')?.detected?.options ?? []).includes('uv'));
});

// 0.56.1: an audit of a Python ops repo found uv detected but `package manager none` in the facts, the conductor's check
// graph naming nothing, and no Python static tool, proof pick or ty baseline seen.
test('a Python-only repo: uv is its package manager fact, and Ruff, ty, pytest, Hypothesis and the conductor are seen', () => {
  const asked = dir => questions(CATALOGUE, collectFacts(dir));
  const byArea = (list, id) => list.find(q => q.area === id);
  const detected = (list, id) => byArea(list, id)?.detected?.options ?? [];
  const pyproject = extra => `[project]\nname = "host-tools"\ndependencies = []\n${extra}`;

  // uv.lock fills the package manager fact and the report line only where nothing JS does.
  const uv = scratch({ 'pyproject.toml': pyproject(''), 'uv.lock': 'version = 1\n' });
  assert.deepEqual(collectFacts(uv).stack.package_manager,
    { declared: null, lockfile: 'uv.lock', lockfile_tool: 'uv', lockfiles: ['uv.lock'], id: 'uv' });
  assert.match(eng(uv, 'scan').stdout, /^stack: package manager uv \(uv\.lock\);/m);
  for (const files of [
    { 'package.json': '{"scripts": {"lint": "eslint ."}}' },
    { 'package-lock.json': '{}' },
    { '.nvmrc': '24\n' },
    { 'package.json': '{"packageManager": "pnpm@10.0.0"}' },
  ]) {
    const dir = scratch({ 'pyproject.toml': pyproject(''), 'uv.lock': 'version = 1\n', ...files });
    const pm = collectFacts(dir).stack.package_manager;
    assert.notEqual(pm.id, 'uv', `${Object.keys(files)[0]}: uv.lock beside JS is tooling`);
    assert.ok(!pm.lockfiles.includes('uv.lock'));
    assert.ok(!detected(asked(dir), 'package_manager').includes('uv'));
  }

  // Ruff, ty and ShellCheck by table, config file or dependency; a ty baseline by its configured path.
  const tools = scratch({
    'pyproject.toml': pyproject('\n[tool.ruff.lint]\nselect = ["E"]\n\n[tool.ty.environment]\nroot = [".", "scripts"]\n\n[tool.ty]\nbaseline = "./ci/ty.json"\n'),
    'ci/ty.json': '{}\n',
    '.shellcheckrc': 'disable=SC2086\n',
  });
  const facts = collectFacts(tools);
  assert.deepEqual(facts.verification.static_tools, ['ruff', 'shellcheck', 'ty']);
  assert.deepEqual(facts.verification.ratchet_files, ['ci/ty.json']);
  assert.deepEqual(detected(asked(tools), 'static_analysis'), ['ruff-ty-shellcheck']);
  const files = scratch({ 'pyproject.toml': pyproject('\n[dependency-groups]\ndev = ["Ruff"]\n'), 'ty.toml': 'baseline = "ty-baseline.json"\n', 'ty-baseline.json': '{}\n' });
  assert.deepEqual(collectFacts(files).verification.static_tools, ['ruff', 'ty']);
  assert.deepEqual(collectFacts(files).verification.ratchet_files, ['ty-baseline.json'], 'listed once');
  // A baseline path that leaves the repo, or names no file, is not read as one.
  for (const path of ['../outside.json', '/etc/ty.json', 'missing.json']) {
    const dir = scratch({ 'pyproject.toml': pyproject(`\n[tool.ty]\nbaseline = "${path}"\n`) });
    assert.deepEqual(collectFacts(dir).verification.ratchet_files, [], path);
  }
  // Ruff alone, Ruff and ty with no ShellCheck, or all three beside a JS toolchain, names no static option.
  assert.deepEqual(detected(asked(scratch({ 'pyproject.toml': pyproject('\n[tool.ruff]\n') })), 'static_analysis'), []);
  assert.deepEqual(detected(asked(scratch({ 'pyproject.toml': pyproject('\n[tool.ruff]\n\n[tool.ty]\n') })), 'static_analysis'), [], 'review r1: partial');
  assert.deepEqual(collectFacts(scratch({ shellcheckrc: 'disable=SC2086\n' })).verification.static_tools, ['shellcheck'], 'the undotted rc file');
  const polyglot = scratch({ 'pyproject.toml': pyproject('\n[tool.ruff]\n\n[tool.ty]\n'), '.shellcheckrc': '',
    'package.json': '{"devDependencies": {"eslint": "9.0.0"}, "scripts": {"lint": "eslint ."}}' });
  assert.deepEqual(detected(asked(polyglot), 'static_analysis'), ['taste-engines']);

  // Review r1: a JS project in a runtime folder or workspace member is a JS toolchain, so uv.lock is tooling there and
  // the Python picks name nothing, and existing records stay clear of drift.
  const nested = {
    'pyproject.toml': pyproject('\n[dependency-groups]\ndev = ["ruff", "ty", "shellcheck-py", "pytest", "hypothesis"]\n'),
    'uv.lock': 'version = 1\n',
    'web/package.json': '{"name": "web", "devDependencies": {"vitest": "4.0.0"}}',
    'web/package-lock.json': '{}',
  };
  const nestedFacts = collectFacts(scratch(nested));
  assert.deepEqual(nestedFacts.stack.js_dirs, ['web']);
  assert.equal(nestedFacts.stack.package_manager.id, null);
  const nestedList = asked(scratch({ ...nested, 'eng.config.yml': 'decisions:\n'
    + '  static_analysis:\n    choice: taste-engines\n    reason: "synthetic"\n'
    + '  verification:\n    choices: [e2e-runner]\n    reason: "synthetic"\n' }));
  for (const area of ['static_analysis', 'verification', 'package_manager'])
    assert.ok(!nestedList.some(q => q.area === area && q.kind === 'drift'), `${area}: no drift beside a nested JS project`);
  // Review r1: a header-like line inside a multiline TOML string is not a table, and a recorded not-applicable stands.
  const template = scratch({
    'pyproject.toml': pyproject('\n[tool.example]\ntemplate = """\n[tool.ruff]\n[tool.ty]\nbaseline = "ty-baseline.json"\n"""\n'),
    '.shellcheckrc': '', 'ty-baseline.json': '{}',
    'eng.config.yml': 'decisions:\n  static_analysis:\n    choice: not-applicable\n    reason: "synthetic: templates only"\n',
  });
  assert.deepEqual(collectFacts(template).verification.static_tools, ['shellcheck']);
  assert.ok(!asked(template).some(q => q.area === 'static_analysis'), 'no drift on not-applicable');
  // Review r2: an escaped `\"""` stays inside the string, and a `"""` in a comment opens nothing, so real tables stand.
  const escaped = scratch({
    'pyproject.toml': pyproject('\n[tool.example]\ntemplate = """\nExample: \\"""\n[tool.ruff]\n[tool.ty]\n"""\n'),
    '.shellcheckrc': '',
    'eng.config.yml': 'decisions:\n  static_analysis:\n    choice: not-applicable\n    reason: "synthetic: templates only"\n',
  });
  assert.deepEqual(collectFacts(escaped).verification.static_tools, ['shellcheck']);
  assert.ok(!asked(escaped).some(q => q.area === 'static_analysis'), 'no drift from an escaped delimiter');
  const commented = scratch({
    'pyproject.toml': pyproject('\n# docs: write """ for multiline\n[tool.ruff]\nkey = "a # b"\nline = \'it""" is\'\n\n[tool.ty]\nbaseline = "ty.json" # """\n'),
    'ty.json': '{}',
  });
  assert.deepEqual(collectFacts(commented).verification.static_tools, ['ruff', 'ty']);
  assert.deepEqual(collectFacts(commented).verification.ratchet_files, ['ty.json']);
  // A multiline string may end with up to two extra quotes, and a literal one takes no escapes.
  const quotes = scratch({ 'pyproject.toml': pyproject('\n[tool.example]\na = """x""""\nb = \'\'\'c:\\\'\'\'\n\n[tool.ruff]\n') });
  assert.deepEqual(collectFacts(quotes).verification.static_tools, ['ruff']);
  // Review r1: as in ty, ty.toml wins over pyproject.toml whole, even when it sets no baseline.
  const both = { 'pyproject.toml': pyproject('\n[tool.ty]\nbaseline = "from-pyproject.json"\n'), 'from-pyproject.json': '{}', 'from-ty.json': '{}' };
  assert.deepEqual(collectFacts(scratch({ ...both, 'ty.toml': 'baseline = "from-ty.json"\n' })).verification.ratchet_files, ['from-ty.json']);
  assert.deepEqual(collectFacts(scratch({ ...both, 'ty.toml': '[rules]\n' })).verification.ratchet_files, []);

  // pytest with Hypothesis names the proof pick; pytest alone does not.
  const proof = scratch({ 'pyproject.toml': pyproject('\n[dependency-groups]\ndev = ["pytest", "hypothesis"]\n') });
  assert.deepEqual(detected(asked(proof), 'verification'), ['pytest-hypothesis']);
  assert.deepEqual(detected(asked(scratch({ 'pyproject.toml': pyproject('\n[dependency-groups]\ndev = ["pytest"]\n') })), 'verification'), []);

  // The check graph names the conductor only while ci_runners records nothing, under its current or its 0.x key.
  const graph = { 'pyproject.toml': pyproject(''), '.ci/checks.json': '{}\n' };
  assert.deepEqual(detected(asked(scratch(graph)), 'ci_runners'), ['local-webhook-dag']);
  for (const record of [
    'decisions:\n  ci_runners:\n    choice: self-hosted\n    reason: "synthetic"\n',
    'decisions:\n  ci_runners:\n    choice: not-applicable\n    reason: "synthetic: checks run by hand"\n',
    'decisions:\n  runners:\n    choice: github-hosted\n    reason: "synthetic"\n',
  ]) {
    const list = asked(scratch({ ...graph, 'eng.config.yml': record }));
    assert.ok(!detected(list, 'ci_runners').includes('local-webhook-dag'), record);
    assert.ok(!list.some(q => q.area === 'ci_runners' && q.kind === 'drift' && /local-webhook-dag/.test(q.note)), record);
  }
  // Review r1: a pre-0.30 stack.defaults runner record hides it too, in the questions and the pointers.
  const legacy = scratch({ ...graph, 'eng.config.yml': 'stack:\n  defaults:\n    runners: github-hosted\n' });
  assert.ok(!detected(asked(legacy), 'ci_runners').includes('local-webhook-dag'));
  const doc = JSON.parse(eng(legacy, 'scan', '--json').stdout);
  assert.ok(!doc.pointers.some(p => p.option === 'local-webhook-dag'), 'no conductor pointer under a legacy record');
  assert.ok(JSON.parse(eng(scratch(graph), 'scan', '--json').stdout).pointers.some(p => p.option === 'local-webhook-dag'),
    'and one when nothing is recorded');
});

// 0.59.0: shift-left checks. A recorded option whose contract the files contradict drifts with no model in the loop, and
// the clean twin of each eval fixture raises nothing.
const inRepo = (files, decisions) => memfs({
  ...Object.fromEntries(Object.entries(files).map(([file, text]) => [`/r/${file}`, text])),
  ...(decisions ? { '/r/eng.config.yml': JSON.stringify({ decisions }) } : {}),
});
const asked = (files, decisions, area) => questions(CATALOGUE, collectFacts('/r', inRepo(files, decisions))).filter(q => q.area === area);
const reasoned = choice => ({ choice, reason: 'synthetic' });

test('a recorded single-convex-app-layout drifts on the flat eval fixture and stays silent on its clean twin', () => {
  const flat = EVAL_FIXTURES['brownfield-flat-convex'], clean = CLEAN_TWINS['brownfield-flat-convex-clean'];
  assert.deepEqual(collectFacts('/r', inRepo(flat)).repo.layout, { dirs: ['src/'], convex_functions: ['src/convex/'], convex_unresolved: [] });
  assert.deepEqual(collectFacts('/r', inRepo(clean)).repo.layout,
    { dirs: ['apps/', 'apps/web/', 'packages/', 'packages/backend/', 'packages/domain/'], convex_functions: ['packages/backend/convex/'], convex_unresolved: [] });
  const [drift] = asked(flat, { boundaries: reasoned('single-convex-app-layout') }, 'boundaries');
  assert.equal(drift.kind, 'drift');
  assert.equal(drift.note, 'recorded single-convex-app-layout disagrees with the layout: no apps/web/, no packages/backend/, no packages/domain/, Convex functions in src/convex/, outside packages/backend/');
  assert.deepEqual(asked(clean, { boundaries: reasoned('single-convex-app-layout') }, 'boundaries'), []);
  // canonical-layout needs apps/ and packages/, which the clean twin has and the flat app lacks.
  assert.equal(asked(flat, { boundaries: reasoned('canonical-layout') }, 'boundaries')[0].note, 'recorded canonical-layout disagrees with the layout: no apps/, no packages/');
  assert.deepEqual(asked(clean, { boundaries: reasoned('canonical-layout') }, 'boundaries'), []);
});

test('a convex.json functions path resolves against its own folder; a missing or malformed one means convex/', () => {
  const functions = files => collectFacts('/r', inRepo(files)).repo.layout.convex_functions;
  assert.deepEqual(functions({ 'convex.json': '{"functions": "./src/convex"}' }), ['src/convex/']);
  assert.deepEqual(functions({ 'convex.json': 'not json', 'convex/schema.ts': '' }), ['convex/']);
  assert.deepEqual(functions({ 'packages/backend/convex.json': '{}' }), ['packages/backend/convex/']);
  assert.deepEqual(functions({ 'packages/backend/convex/schema.ts': '' }), ['packages/backend/convex/']);
  assert.deepEqual(functions({ 'convex.json': '{"functions": "packages/backend/convex/"}' }), ['packages/backend/convex/']);
  assert.deepEqual(functions({ 'src/index.ts': '' }), []);
  // An empty functions path is the config's own folder, as Convex reads it.
  assert.deepEqual(functions({ 'packages/backend/convex.json': '{"functions": ""}', 'packages/backend/crons.ts': '' }), ['packages/backend/']);
});

// Review r1 of 0.59.0: the layout follows a link inside the repo to where the functions live, keeps a configured path
// verbatim as Convex does, and a recorded layout drifts on both.
test('a recorded single-convex-app-layout drifts when its functions folder is a link out of packages/backend/ or a look-alike path', () => {
  const layout = { 'apps/web/src/main.tsx': '', 'packages/domain/src/index.ts': '', 'apps/web/functions/notes.ts': '' };
  const record = { boundaries: reasoned('single-convex-app-layout') };
  const linked = { ...layout, 'packages/backend/convex': { link: '../../apps/web/functions' } };
  assert.deepEqual(collectFacts('/r', inRepo(linked)).repo.layout.convex_functions, ['apps/web/functions/']);
  assert.match(asked(linked, record, 'boundaries')[0].note, /Convex functions in apps\/web\/functions\/, outside packages\/backend\//);
  const spaced = { ...layout, 'packages/backend/src/a.ts': '', 'convex.json': '{"functions": "packages/backend "}' };
  assert.match(asked(spaced, record, 'boundaries')[0].note, /Convex functions in packages\/backend \/, outside packages\/backend\//);
  const escaping = { ...layout, 'packages/backend/convex': { link: '/elsewhere/convex' } };
  assert.match(asked(escaping, record, 'boundaries')[0].note, /Convex functions behind packages\/backend\/convex\/, a link eng scan does not follow/);
  // Review r2: a linked convex.json is not followed either, so it cannot settle the layout.
  const linkedConfig = { ...layout, 'packages/backend/src/a.ts': '', 'shared/convex.json': '{"functions": "../apps/web/functions"}',
    'packages/backend/convex.json': { link: '../../shared/convex.json' } };
  assert.match(asked(linkedConfig, record, 'boundaries')[0].note, /Convex functions behind packages\/backend\/convex\.json, a link eng scan does not follow/);
  const real = { ...layout, 'packages/backend/convex/notes.ts': '' };
  assert.deepEqual(asked(real, record, 'boundaries'), []);
});

test('a recorded short-agents-md drifts once AGENTS.md is over its 200-line ceiling, and the catalogue states that ceiling', () => {
  const agents = n => ({ 'AGENTS.md': Array.from({ length: n }, (_, i) => `- trap ${i}`).join('\n') + '\n' });
  const epoch = CATALOGUE.areas.find(area => area.id === 'prose').epoch;
  const record = { prose: { ...reasoned('short-agents-md'), reviewed_epoch: epoch, reviewed_on: '2026-12-01' } };
  assert.deepEqual(asked(agents(200), record, 'prose'), []);
  const [drift] = asked(agents(201), record, 'prose');
  assert.equal(drift.note, 'recorded short-agents-md, but AGENTS.md is 201 lines, over its 200-line ceiling');
  assert.deepEqual(asked(agents(201), undefined, 'prose').map(q => q.kind), ['undecided'], 'an unrecorded area is asked, not drifted');
  const prose = CATALOGUE.areas.find(area => area.id === 'prose').options.find(option => option.id === 'short-agents-md');
  assert.match(prose.how.contract, /under 200 lines/);
});

test('a Python, Rust or Go repo with no JS toolchain hears nothing about the JS/TS-only areas until it records one', () => {
  const quiet = ['boundaries', 'data_shape', 'errors'];
  const areasAsked = (files, decisions) => new Set(questions(CATALOGUE, collectFacts('/r', inRepo(files, decisions))).map(q => q.area));
  for (const files of [{ 'pyproject.toml': '[project]\nname = "ops"\ndependencies = []\n' }, { 'Cargo.toml': '[package]\nname = "x"\n' }, { 'go.mod': 'module example.com/x\n' }]) {
    const seen = areasAsked(files);
    for (const area of quiet) assert.ok(!seen.has(area), `${Object.keys(files)[0]}: ${area} is silent`);
    assert.ok(areasAsked(files, { errors: { choice: 'effect-tagged-errors' } }).has('errors'), 'a record without a reason is asked');
  }
  for (const files of [{}, { 'package.json': '{"name": "web"}', 'pnpm-lock.yaml': '' }, { 'go.mod': 'module x\n', 'package.json': '{"scripts": {"dev": "vite"}}' },
    { 'go.mod': 'module example.com/x\n', 'tsconfig.json': '{}', 'src/index.ts': '' }]) {
    const seen = areasAsked(files);
    for (const area of quiet) assert.ok(seen.has(area), `${JSON.stringify(Object.keys(files))}: ${area} is asked`);
  }
});

test('each workload area made optional in 0.59.0 wakes on its own files or packages', () => {
  const OPTIONAL_0590 = ['billing', 'edge', 'object_storage', 'queues', 'crons', 'product_analytics', 'app_config', 'tool_manager'];
  for (const id of OPTIONAL_0590) assert.equal(CATALOGUE.areas.find(area => area.id === id).optional, true, `${id}: optional`);
  const empty = new Set(questions(CATALOGUE, collectFacts('/r', inRepo({ 'package.json': '{"name": "web"}' }))).map(q => q.area));
  for (const id of OPTIONAL_0590) assert.ok(!empty.has(id), `${id}: silent with no evidence`);
  const deps = names => ({ 'package.json': JSON.stringify({ dependencies: Object.fromEntries(names.map(name => [name, '1.0.0'])) }) });
  const wakes = [
    ['crons', { 'convex/crons.ts': 'export default 1;\n' }, 'convex-scheduler'],
    ['crons', { 'systemd/user/backup.timer': '[Timer]\nOnCalendar=daily\n' }, 'systemd-user-timers'],
    // A timer outside systemd/user/ may be a system unit, so it wakes the area without naming the option.
    ['crons', { 'systemd/backup.timer': '[Timer]\nOnCalendar=daily\n' }, null],
    // Convex crons live in the functions folder convex.json names.
    ['crons', { 'convex.json': '{"functions": "./packages/backend/functions/"}', 'packages/backend/functions/crons.ts': '' }, 'convex-scheduler'],
    ['crons', { 'packages/backend/convex.json': '{"functions": ""}', 'packages/backend/crons.ts': '' }, 'convex-scheduler'],
    ['queues', deps(['@convex-dev/workpool']), 'convex-workflow-workpool'],
    ['product_analytics', deps(['posthog-js']), null],
    ['object_storage', deps(['@aws-sdk/client-s3']), null],
    ['billing', deps(['stripe']), null],
  ];
  for (const [area, files, option] of wakes) {
    const [question] = asked(files, undefined, area);
    assert.equal(question?.kind, 'undecided', `${area} wakes on ${Object.keys(files)}`);
    assert.deepEqual(question.detected?.options ?? [], option ? [option] : [], `${area}: ${Object.keys(files)}`);
  }
  assert.deepEqual(asked({}, { tool_manager: reasoned('thorn') }, 'tool_manager'), [], 'a reasoned experimental pick is listed, never asked');
});

// 0.59.1: dogfooding 0.59.0 on a repo that records local-webhook-dag, keeps .ci/checks.json and has a manual
// self-hosted probe workflow raised false drift: the check graph named the conductor only while nothing was recorded.
// It now also names it under a local-webhook-dag record, and still never under any other record, not-applicable included.
test('delivery/ci_runners: the check graph and a self-hosted workflow, against each record', () => {
  const graph = { '.ci/checks.json': '{}\n' };
  const probe = { '.github/workflows/routing-probe.yml': 'on: workflow_dispatch\njobs:\n  probe:\n    runs-on: [self-hosted, linux]\n    steps:\n      - run: echo probe\n' };
  const record = choice => ({ ci_runners: { choice, reason: 'synthetic' } });
  // [files, record, the drift note or null]
  const table = [
    [{ ...graph, ...probe }, record('local-webhook-dag'), null],
    [graph, record('local-webhook-dag'), null],
    [probe, record('local-webhook-dag'), 'recorded local-webhook-dag disagrees with the files: self-hosted'],
    [{ ...graph, ...probe }, record('self-hosted'), null],
    [{ ...graph, ...probe }, record('github-hosted'), 'recorded github-hosted disagrees with the files: self-hosted'],
    [graph, record('github-hosted'), null],
    [graph, record('not-applicable'), null],
    [{ ...graph, ...probe }, record('not-applicable'), 'recorded not-applicable disagrees with the files: self-hosted'],
  ];
  for (const [files, decisions, note] of table) {
    const list = asked(files, decisions, 'ci_runners');
    const row = `${Object.keys(files).join(' + ')} under ${decisions.ci_runners.choice}`;
    assert.deepEqual(list.filter(q => q.kind === 'drift').map(q => q.note), note ? [note] : [], row);
  }
  // With nothing recorded, the question shows both.
  assert.deepEqual(asked({ ...graph, ...probe }, null, 'ci_runners').map(q => [q.kind, q.detected?.options]),
    [['undecided', ['local-webhook-dag', 'self-hosted']]]);
});

// 0.60.0 folded verification/state_machines and verification/garbage_collection into verification/codebase and moved
// coderabbit-cli from verification/human_review to delivery/review_triage. A repo whose eng.config.yml still records any
// of them scans to the end, exit 0, in both reports and --rethink: each stale record is one drift question that names
// where its area or option went, and the rest of the record is read as before.
test('a record under a folded area, or of a moved option, is drift naming where it went, never a crash', () => {
  const config = [
    'decisions:',
    '  state_machines:',
    '    choice: not-applicable',
    '    reason: "synthetic: no explicit state machines"',
    '  garbage_collection:',
    '    choice: golden-principle-sweep',
    '    reason: "synthetic: a weekly sweep"',
    '    reviewed_epoch: 1',
    '  human_review:',
    '    choice: coderabbit-cli',
    '    reason: "synthetic: a second reader on local diffs"',
    '  codebase:',
    '    choice: repo-walls-ratchets',
    '    reason: "synthetic: walls and ratchets"',
    '    reviewed_epoch: 2',
    '',
  ].join('\n');
  const dir = scratch({ 'eng.config.yml': config });
  for (const args of [['scan'], ['scan', '--json'], ['scan', '--rethink'], ['scan', '--json', '--rethink'], ['scan', '--all-pointers']]) {
    const r = eng(dir, ...args);
    assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
    assert.equal(r.stderr, '', args.join(' '));
  }
  const doc = JSON.parse(eng(dir, 'scan', '--json').stdout);
  const about = area => doc.questions.filter(q => q.area === area).map(q => [q.domain, q.kind, q.note]);
  // 0.63.0: unfinished retired keys raise one drift together; a finished one is carried over (0.66.0), and an area
  // already recorded is never sent back to be answered.
  assert.deepEqual(about('garbage_collection'), [['verification', 'drift',
    'decisions.garbage_collection is not an area in standard/<domain>/<area>.json: 0.60.0 folded it into verification/codebase, a checklist whose options now include its old ones; decisions.codebase is already recorded: list golden-principle-sweep (from decisions.garbage_collection) in decisions.codebase.choices, beside any pick it already holds (one list, replacing a choice: there), keeping each reason, delete decisions.garbage_collection']]);
  const folded = doc.questions.find(q => q.area === 'garbage_collection');
  assert.deepEqual(folded.retired, ['garbage_collection']);
  assert.equal(folded.folded_into, 'verification/codebase');
  assert.deepEqual(folded.options.map(o => o.id), CATALOGUE.areas.find(a => a.id === 'codebase').options.map(o => o.id), 'the drift lists the area it folded into');
  assert.ok(!folded.note.includes('not-applicable'), 'the finished key is not in the drift');
  const ask = yaml => questions(CATALOGUE, collectFacts(scratch({ 'eng.config.yml': yaml }))).filter(q => q.retired);
  const alone = ask('decisions:\n  state_machines:\n    choice: not-applicable\n    reason: "synthetic"\n');
  assert.equal(alone.length, 1);
  assert.equal(alone[0].note, 'decisions.state_machines is not an area in standard/<domain>/<area>.json: 0.60.0 folded it into verification/codebase, a checklist whose options now include its old ones, and it holds none of them: delete decisions.state_machines, then answer decisions.codebase, which is still undecided');
  const answered = ask('decisions:\n  state_machines:\n    choice: not-applicable\n    reason: "synthetic"\n  garbage_collection:\n    choice: not-applicable\n    reason: "synthetic"\n  codebase:\n    choice: not-applicable\n    reason: "synthetic"\n');
  assert.deepEqual(answered, [], 'the area is answered and nothing is left to move: carried over, no drift (0.66.0)');
  const unreasoned = ask('decisions:\n  state_machines:\n    choice: not-applicable\n    reason: "synthetic"\n  codebase:\n    choice: repo-walls-ratchets\n');
  assert.match(unreasoned[0].note, /then answer decisions\.codebase, which is still undecided$/, 'a record with no reason is still undecided');
  assert.deepEqual(about('human_review'), [['verification', 'drift',
    'recorded coderabbit-cli is not in standard/verification/human_review.json; 0.60.0 moved coderabbit-cli to delivery/review_triage: record it under decisions.review_triage instead']]);
  assert.deepEqual(about('codebase'), [], 'the area it folded into reads as before');
  const human = eng(dir, 'scan').stdout;
  assert.match(human, /^ {2}verification\/garbage_collection: .*0\.60\.0 folded it into verification\/codebase/m);
  assert.match(human, /^ {2}verification\/human_review: .*0\.60\.0 moved coderabbit-cli to delivery\/review_triage/m);
  // The same record moved where the notes say raises nothing about these areas.
  const moved = scan(scratch({ 'eng.config.yml': 'decisions:\n  codebase:\n    choice: repo-walls-ratchets\n    reason: "synthetic"\n    reviewed_epoch: 2\n  human_review:\n    choice: human-review-lightest\n    reason: "synthetic"\n  review_triage:\n    choice: review-triage\n    reason: "synthetic"\n' }), CATALOGUE);
  assert.deepEqual(moved.questions.filter(q => ['codebase', 'human_review', 'review_triage', 'state_machines', 'garbage_collection'].includes(q.area)), []);
  // Review round 1: codebase is a checklist, so the three picks the old areas held side by side stay one record, and
  // --all-pointers names the options the folded-key drift points at.
  const merged = scan(scratch({ 'eng.config.yml': 'decisions:\n  codebase:\n    choices: [repo-walls-ratchets, step-function, golden-principle-sweep]\n    reason: "synthetic: walls, one state machine and a weekly sweep"\n    reviewed_epoch: 2\n' }), CATALOGUE);
  assert.deepEqual(merged.questions.filter(q => q.area === 'codebase'), []);
  const all = JSON.parse(eng(dir, 'scan', '--json', '--all-pointers').stdout).pointers.filter(p => p.area === 'codebase').map(p => p.option);
  assert.ok(all.includes('golden-principle-sweep') && all.includes('step-function'), `folded-key drift names its options' pointers: ${all}`);
});

// Review round 1: a malformed record is drift, and a superseded option the files show still lands in the superseded block.
test('a malformed record does not hide a superseded option the files show', () => {
  const dir = scratch({ 'package.json': JSON.stringify({ name: 'synthetic' }), 'package-lock.json': '{}\n',
    'eng.config.yml': 'decisions:\n  package_manager:\n    choices: [npm]\n' });
  const r = scan(dir, CATALOGUE);
  assert.deepEqual(r.questions.filter(q => q.area === 'package_manager').map(q => q.kind), ['drift']);
  assert.deepEqual(r.superseded.map(e => `${e.area}/${e.choice} ${e.source}`), ['package_manager/npm detected']);
  assert.match(r.superseded[0].note, /superseded by pnpm-viteplus/);
  // Review round 2: a reason does not make a malformed record one that answers the area.
  const reasoned = scan(scratch({ 'package.json': JSON.stringify({ name: 'synthetic' }), 'package-lock.json': '{}\n',
    'eng.config.yml': 'decisions:\n  package_manager:\n    choices: [npm]\n    reason: "synthetic: kept on npm"\n' }), CATALOGUE);
  assert.deepEqual(reasoned.questions.filter(q => q.area === 'package_manager').map(q => q.kind), ['drift']);
  assert.deepEqual(reasoned.superseded.map(e => `${e.area}/${e.choice} ${e.source}`), ['package_manager/npm detected']);
});

// 0.62.0: five optional frontier areas wake on their own packages. The AI SDK (`ai`) is the peer of the Convex Agent and
// the base of other picks, so it wakes stack/ai_llm without naming an option, and a recorded convex-agent beside it
// stays settled; LangChain is a framework outside the catalogue. tanstack-ai and psychoscript left stack/backend.
test('the 0.62.0 frontier areas wake on their packages, and a backend record of a moved option names its new area', () => {
  const pkg = deps => ({ 'package.json': json({ name: 'synthetic-app', dependencies: deps }) });
  const detected = (files, area, decisions) => asked(files, decisions, area).map(q => [q.kind, q.detected?.options ?? [], q.detected?.files ?? []]);
  assert.deepEqual(detected(pkg({ '@convex-dev/agent': '0.7.14', ai: '7.1.15' }), 'ai_llm'), [['undecided', ['convex-agent'], ['ai']]]);
  assert.deepEqual(asked(pkg({ '@convex-dev/agent': '0.7.14', ai: '7.1.15' }), { ai_llm: reasoned('convex-agent') }, 'ai_llm'), [],
    'the AI SDK beside the Agent does not contradict the record');
  assert.deepEqual(detected(pkg({ ai: '7.1.15' }), 'ai_llm'), [['undecided', [], ['ai']]], 'the AI SDK alone names no option');
  const langchain = asked(pkg({ langchain: '1.6.13' }), null, 'ai_llm');
  assert.equal(langchain.length, 1, 'LangChain wakes the area');
  assert.match(JSON.stringify(langchain[0]), /"langchain"/, 'as a framework outside the catalogue');
  assert.deepEqual(detected(pkg({ '@tanstack/ai-isolate-node': '1.1.0' }), 'agent_sandboxes'), [['undecided', ['tanstack-ai-isolate'], []]]);
  assert.deepEqual(detected(pkg({ '@tanstack/ai': '1.15.0' }), 'agent_sandboxes'), [], 'TanStack AI itself is a model-call pick');
  assert.deepEqual(detected(pkg({ meilisearch: '0.64.2' }), 'search'), [['undecided', ['typesense-meilisearch'], []]]);
  assert.deepEqual(detected(pkg({ '@openfeature/server-sdk': '1.23.0' }), 'feature_flags'), [['undecided', ['flags-sdk'], []]]);
  assert.deepEqual(detected(pkg({ 'posthog-js': '1.467.2' }), 'feature_flags'), [], 'analytics alone does not show flags');
  assert.deepEqual(detected(pkg({ '@modelcontextprotocol/server': '2.6.0' }), 'agent_surface'), [['undecided', [], ['@modelcontextprotocol/server']]]);
  for (const client of ['@modelcontextprotocol/sdk', '@modelcontextprotocol/client', '@tanstack/intent'])
    assert.deepEqual(asked(pkg({ [client]: '1.0.0' }), { agent_surface: { choice: 'not-applicable', reason: 'synthetic: no agent surface' } }, 'agent_surface'), [],
      `${client} alone may be a client or a skill reader, so it does not contradict not-applicable`);
  // `agents` and `flags` once named unrelated packages (a user-agent library, a flag parser), so the bare names need a
  // corroborating package before they name an option.
  const notApplicable = { choice: 'not-applicable', reason: 'synthetic: none here' };
  assert.deepEqual(asked(pkg({ agents: '0.0.2' }), { ai_llm: notApplicable }, 'ai_llm'), [], 'the old agents package alone is silent');
  assert.deepEqual(asked(pkg({ flags: '0.2.2' }), { feature_flags: notApplicable }, 'feature_flags'), [], 'the old flags package alone is silent');
  assert.deepEqual(detected(pkg({ agents: '0.37.1', wrangler: '4.0.0' }), 'ai_llm'), [['undecided', ['cloudflare-agents-sdk'], []]]);
  assert.deepEqual(detected(pkg({ flags: '4.7.0', next: '16.0.0' }), 'feature_flags'), [['undecided', ['flags-sdk'], []]]);
  // In a workspace, the corroborating package must sit in the same manifest or the root one: a legacy copy in a CLI
  // member is not corroborated by an app member beside it.
  const split = (name, legacy, other) => ({
    'package.json': json({ name: 'synthetic-monorepo', private: true, workspaces: ['apps/*'] }),
    'apps/cli/package.json': json({ name: 'synthetic-cli', dependencies: { [name]: legacy } }),
    'apps/web/package.json': json({ name: 'synthetic-web', dependencies: other }),
  });
  assert.deepEqual(asked(split('flags', '0.2.2', { next: '16.0.0' }), { feature_flags: notApplicable }, 'feature_flags'), [],
    'a legacy flags in one member and Next.js in another stay silent');
  assert.deepEqual(asked(split('agents', '0.0.2', { wrangler: '4.0.0' }), { ai_llm: notApplicable }, 'ai_llm'), [],
    'a legacy agents in one member and wrangler in another stay silent');
  assert.deepEqual(detected({ ...split('flags', '4.7.0', {}), 'apps/cli/package.json': json({ name: 'synthetic-cli', dependencies: { flags: '4.7.0', next: '16.0.0' } }) }, 'feature_flags'),
    [['undecided', ['flags-sdk'], []]], 'flags beside Next.js in one member names the option');
  const local = {
    'package.json': json({ name: 'synthetic-monorepo', private: true, workspaces: ['apps/*', 'packages/*'] }),
    'packages/flags/package.json': json({ name: 'flags', version: '0.0.0' }),
    'apps/web/package.json': json({ name: 'synthetic-web', dependencies: { flags: 'workspace:*', next: '16.0.0' } }),
  };
  assert.deepEqual(asked(local, { feature_flags: reasoned('db-backed-flags') }, 'feature_flags'), [],
    'a workspace package named flags is local code, not the Flags SDK');
  const aliased = { ...local, 'packages/flags/package.json': json({ name: 'local-flags', version: '0.0.0' }),
    'apps/web/package.json': json({ name: 'synthetic-web', dependencies: { flags: 'workspace:local-flags@*', next: '16.0.0' } }) };
  assert.deepEqual(asked(aliased, { feature_flags: reasoned('db-backed-flags') }, 'feature_flags'), [],
    'a workspace alias named flags is local code too');
  const selfAlias = { ...local, 'packages/flags/package.json': json({ name: 'flags', version: '4.7.0' }),
    'apps/web/package.json': json({ name: 'synthetic-web', dependencies: { flags: 'npm:flags@4.7.0', next: '16.0.0' } }) };
  assert.deepEqual(asked(selfAlias, { feature_flags: reasoned('db-backed-flags') }, 'feature_flags'), [],
    'an npm: alias to a name a member carries may link to the member, so it is local code too');
  for (const area of ['ai_llm', 'agent_sandboxes', 'agent_surface', 'search', 'feature_flags'])
    assert.deepEqual(asked(pkg({ react: '19.0.0' }), null, area), [], `${area} stays silent without evidence`);
  for (const [id, where] of [['tanstack-ai', 'stack/ai_llm'], ['psychoscript', 'stack/agent_sandboxes']]) {
    const [drift] = asked({}, { backend: reasoned(id) }, 'backend');
    assert.equal(drift.kind, 'drift');
    assert.equal(drift.note, `recorded ${id} is not in standard/stack/backend.json; 0.62.0 moved ${id} to ${where}: record it under decisions.${where.split('/')[1]} instead`);
  }
});

// 0.63.0: the detector blind spots a fleet audit found, each on a synthetic repo.
const detectedIn = (files, area) => {
  const raised = questions(CATALOGUE, collectFacts(scratch(files)));
  return raised.find(q => q.area === area && q.kind === 'undecided')?.detected ?? null;
};
const recordedDrift = (files, area, record) =>
  find(questions(CATALOGUE, collectFacts(scratch({ ...files, 'eng.config.yml': `decisions:\n  ${area}:\n    choice: ${record}\n    reason: "synthetic"\n` }))), area, 'drift');

test('web UI: SvelteKit and a svelte.config.* only show the area applies; React on Vite names no option', () => {
  const kit = detectedIn({ 'package.json': json({ name: 'w', devDependencies: { '@sveltejs/kit': '3.0.0', svelte: '5.0.0' } }) }, 'web_ui');
  assert.deepEqual([kit.options, kit.files], [[], ['@sveltejs/kit']]);
  // A svelte.config.* alone may be plain Svelte on Vite: the area applies, no option is named.
  const plain = detectedIn({ 'svelte.config.js': 'export default {}\n' }, 'web_ui');
  assert.deepEqual([plain.options, plain.files], [[], ['svelte.config.js']]);
  // A runtime folder (web/) with its own package.json feeds no pooled detection, as on main.
  assert.deepEqual(detectedIn({ 'package.json': json({ name: 'root' }), 'web/package.json': json({ name: 'web', dependencies: { '@sveltejs/kit': '3.0.0' } }) }, 'web_ui')?.options ?? [], []);
  // React and Vite name no option: a root Storybook or a preview beside another UI is common.
  const react = { react: '19.0.0' }, vite = { vite: '8.0.0' };
  assert.deepEqual(detectedIn({ 'package.json': json({ name: 'r', dependencies: react, devDependencies: vite }) }, 'web_ui')?.options ?? [], []);
});

test('data: Drizzle only shows the data area; it names no option and contradicts no record', () => {
  const pg = { 'package.json': json({ name: 'd', dependencies: { 'drizzle-orm': '1.0.0-rc.1', postgres: '3.4.0' } }), 'drizzle.config.ts': "export default { dialect: 'postgresql' };\n" };
  const shown = detectedIn(pg, 'data');
  assert.deepEqual([shown.options, shown.files], [[], ['drizzle-orm', 'drizzle.config.ts']]);
  assert.equal(recordedDrift(pg, 'data', 'convex'), undefined, 'a Convex record beside Drizzle is no drift');
  assert.equal(recordedDrift(pg, 'data', 'postgres-drizzle'), undefined);
});

test('object storage: R2 through @convex-dev/r2 or a Wrangler binding, or an S3 client, only wakes the area', () => {
  const r2 = { 'package.json': json({ name: 's', dependencies: { '@convex-dev/r2': '0.8.0', convex: '1.52.0' } }) };
  assert.deepEqual(detectedIn(r2, 'object_storage'), { options: [], files: ['@convex-dev/r2'] });
  assert.equal(recordedDrift(r2, 'object_storage', 'convex-file-storage'), undefined);
  const bound = { 'wrangler.jsonc': '{\n  "r2_buckets": [{ "binding": "FILES", "bucket_name": "files" }]\n}\n' };
  assert.deepEqual(detectedIn(bound, 'object_storage'), { options: [], files: ['wrangler.jsonc (r2_buckets)'] });
  assert.equal(detectedIn({ 'wrangler.toml': 'name = "w"\n# no buckets\n' }, 'object_storage'), null, 'an optional area stays silent with no binding');
  // aws4fetch signs any AWS call (SES, SQS), so it alone is no storage evidence.
  assert.equal(detectedIn({ 'package.json': json({ name: 's', dependencies: { aws4fetch: '1.0.0' } }) }, 'object_storage'), null);
  for (const client of ['@aws-sdk/client-s3', 'minio']) {
    const files = { 'package.json': json({ name: 's', dependencies: { [client]: '1.0.0' } }) };
    assert.deepEqual(detectedIn(files, 'object_storage'), { options: [], files: [client] }, client);
    assert.equal(recordedDrift(files, 'object_storage', 'railway-buckets'), undefined, `${client} may talk to any S3 store`);
  }
});

test('tests and e2e: bun test and node --test scripts, and e2e configs in nested verification/ and runtime folders', () => {
  const tests = files => collectFacts(scratch(files)).verification.test_configs;
  assert.deepEqual(tests({ 'package.json': json({ name: 't', scripts: { test: 'bun test --coverage' } }) }), ['bun-test']);
  assert.deepEqual(tests({ 'package.json': json({ name: 't', scripts: { test: 'node --experimental-strip-types --test test/' } }) }), ['node-test']);
  assert.deepEqual(tests({ '.github/workflows/ci.yml': 'on: pull_request\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node --test\n' }), ['node-test']);
  assert.deepEqual(tests({ 'package.json': json({ name: 't', scripts: { test: 'npm test', b: 'bunx test-thing', n: 'node test.js' } }) }), [], 'neither runner');
  const e2e = files => collectFacts(scratch(files)).verification.e2e_configs;
  assert.deepEqual(e2e({ 'verification/e2e.config.ts': '', 'verification/journeys/e2e.config.ts': '' }),
    ['verification/e2e.config.ts', 'verification/journeys/e2e.config.ts']);
  assert.deepEqual(e2e({ 'web/package.json': json({ name: 'web' }), 'web/e2e.config.ts': '', 'apps/site/package.json': json({ name: 's' }),
    'apps/site/verification/e2e.config.ts': '' }), ['apps/site/verification/e2e.config.ts', 'web/e2e.config.ts']);
});

test('release and PR gate: a GitHub Release workflow is named, and a repo with no PR workflow names its other gates', () => {
  const wf = (file, text) => ({ [`.github/workflows/${file}`]: text });
  const facts = files => collectFacts(scratch(files)).delivery;
  const tagged = 'on:\n  push:\n    tags: ["v*"]\njobs:\n  r:\n    runs-on: ubuntu-latest\n    steps:\n      - run: make\n';
  assert.deepEqual(facts(wf('release.yml', tagged)).release_workflows, ['release.yml']);
  assert.deepEqual(facts(wf('validate.yml', tagged)).release_workflows, [], 'a tag-triggered check run cuts no release');
  assert.deepEqual(facts(wf('ship.yml', 'on: workflow_dispatch\njobs:\n  r:\n    runs-on: ubuntu-latest\n    steps:\n      - run: gh release create "$TAG" dist/*\n')).release_workflows, ['ship.yml']);
  assert.deepEqual(facts(wf('cd.yml', 'on: push\njobs:\n  r:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: softprops/action-gh-release@v3\n')).release_workflows, ['cd.yml']);
  assert.match(eng(scratch(wf('release.yml', tagged)), 'scan').stdout, /; release release\.yml \(GitHub Release workflow\);/);

  const gate = files => eng(scratch(files), 'scan').stdout.match(/; PR gate (.*?); \.buildkite/)[1];
  assert.equal(gate({}), 'none found');
  assert.equal(gate(wf('ci.yml', 'on: pull_request\njobs: {}\n')), 'yes');
  assert.equal(gate({ '.ci/checks.json': '{}\n', '.githooks/pre-push': '#!/bin/sh\nexit 0\n' }), 'no GitHub Actions PR workflow (other gates: .ci/checks.json, .githooks/pre-push)');
  // A hook config (lefthook.yml, .pre-commit-config.yaml) is never opened, so a pre-push stage in it is not seen.
  assert.equal(gate({ 'lefthook.yml': 'pre-push:\n  commands:\n    t:\n      run: make check\n' }), 'none found');
  assert.equal(gate({ 'scripts/post-status.sh': '#!/bin/sh\ngh api "repos/$REPO/statuses/$SHA" -f state=success\n' }), 'no GitHub Actions PR workflow (other gates: scripts/post-status.sh (commit status))');
  assert.equal(gate({ '.buildkite/pipeline.yml': 'steps: []\n' }), 'no GitHub Actions PR workflow (other gates: .buildkite/)');
  assert.equal(gate({ 'lefthook.yml': 'pre-commit:\n  commands: {}\n' }), 'none found', 'a pre-commit hook gates no push');
});

test('configured is not wired: a static tool no package script runs is labelled, and stays evidence', () => {
  const fallowrc = { '.fallowrc.json': '{}\n', 'package.json': json({ name: 'f', scripts: { check: 'tsc --noEmit' } }) };
  const facts = collectFacts(scratch(fallowrc));
  assert.deepEqual([facts.verification.static_tools.includes('fallow'), facts.verification.static_unwired], [true, ['fallow']]);
  assert.deepEqual(detectedIn(fallowrc, 'static_analysis')?.options ?? [], ['vp-check-fallow'], 'the label is display only');
  assert.match(eng(scratch(fallowrc), 'scan').stdout, /static fallow \(config only, not run by a package script\);/);
  const wiredBy = extra => collectFacts(scratch({ ...fallowrc, ...extra })).verification.static_unwired;
  assert.deepEqual(wiredBy({ 'package.json': json({ name: 'f', scripts: { dead: 'fallow check' } }) }), []);
  assert.deepEqual(wiredBy({ 'package.json': json({ name: 'f', scripts: { dead: 'bunx fallow' } }) }), []);
  assert.deepEqual(wiredBy({ '.github/workflows/ci.yml': 'on: pull_request\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx fallow --ci\n' }), ['fallow'], 'a workflow step is not read');
  assert.deepEqual(wiredBy({ 'scripts/readme.md': 'see .fallowrc.json and @fallow/config\n' }), ['fallow'], 'a mention that is not a command');
  const eslint = { 'eslint.config.js': 'export default []\n' };
  assert.deepEqual(collectFacts(scratch(eslint)).verification.static_unwired, ['eslint']);
  assert.deepEqual(collectFacts(scratch({ ...eslint, 'package.json': json({ name: 'e', scripts: { lint: 'next lint' } }) })).verification.static_unwired, []);
  assert.deepEqual(collectFacts(scratch({ ...eslint, 'package.json': json({ name: 'e', 'lint-staged': { '*.ts': 'eslint --fix' } }) })).verification.static_unwired, []);
  // Only fallow, ESLint and Biome are judged; a type checker or formatter keeps its old reading.
  assert.deepEqual(collectFacts(scratch({ 'tsconfig.json': '{}', '.oxlintrc.json': '{}' })).verification.static_unwired, []);
});

test("a foreign eng.config.yml (another tool's file) reads as no record and says so", () => {
  const dir = scratch({ 'eng.config.yml': '# a module switch file\nrepo: example\nfeedback:\n  enabled: false\n' });
  const facts = collectFacts(dir);
  assert.deepEqual(facts.repo.foreign_config, ['repo', 'feedback']);
  assert.deepEqual(facts.delivery.record, { decisions: {}, old_shape: [], baseline_pass: false });
  const text = eng(dir, 'scan').stdout;
  assert.match(text, /^repo: eng\.config\.yml foreign \(top-level keys repo, feedback: another tool's file, not an eng-standard record, so eng scan reads no decisions from it\);/m);
  assert.doesNotMatch(text, /baseline pass|pre-0\.30/);
  // Any eng-standard key, in any release, keeps it a record; an empty file is a record with nothing in it.
  for (const yaml of ['decisions: {}\n', 'eng:\n  version: 0.60.0\n', 'gates:\n  ci: true\n', 'project:\n  name: x\n', 'shape: docs\n', '{}\n', ''])
    assert.equal(collectFacts(scratch({ 'eng.config.yml': yaml })).repo.foreign_config, null, JSON.stringify(yaml));
});

test('shape: a recorded non-app shape quiets the app areas it has no use for, an invalid one is drift, and none is inferred', () => {
  const areasAsked = files => new Set(questions(CATALOGUE, collectFacts(scratch(files))).filter(q => q.kind === 'undecided').map(q => q.area));
  const shaped = shape => areasAsked({ 'eng.config.yml': `shape: ${shape}\n` });
  const app = shaped('app');
  for (const area of ['backend', 'data', 'database', 'auth', 'email', 'system_of_record', 'business_logic']) {
    assert.ok(app.has(area), `app asks ${area}`);
    for (const shape of ['static-site', 'docs', 'library-plugin', 'cli-ops']) assert.ok(!shaped(shape).has(area), `${shape} quiets ${area}`);
  }
  assert.ok(!shaped('library-plugin').has('hosting') && shaped('static-site').has('hosting'), 'a static site still picks a host');
  assert.ok(!shaped('docs').has('errors') && shaped('cli-ops').has('errors'));
  // Quiet is silence until evidence: a recorded or detected area is still asked, drifts and points.
  const evidence = areasAsked({ 'eng.config.yml': 'shape: static-site\n', 'package.json': json({ name: 's', dependencies: { '@convex-dev/auth': '0.0.90' } }) });
  assert.ok(evidence.has('auth'), 'a detected option wakes a quiet area');
  const recorded = questions(CATALOGUE, collectFacts(scratch({ 'eng.config.yml': 'shape: docs\ndecisions:\n  auth:\n    choice: clerk\n' })));
  assert.ok(find(recorded, 'auth', 'undecided'), 'a record with no reason is still asked');
  // An invalid shape is one drift, read as app.
  const invalid = questions(CATALOGUE, collectFacts(scratch({ 'eng.config.yml': 'shape: microservice\n' })));
  assert.equal(find(invalid, 'shape', 'drift').note, 'shape: microservice is not one of app, static-site, cli-ops, library-plugin, docs; eng scan reads it as app until it is fixed');
  assert.ok(find(invalid, 'backend', 'undecided'));
  assert.equal(find(questions(CATALOGUE, collectFacts(scratch({ 'eng.config.yml': 'shape: [docs]\n' }))), 'shape', 'drift').note.startsWith('shape: (a list) is not one of'), true);
  // Never inferred: an Astro site reads as app, asked every question, until shape: static-site is recorded.
  const astro = { 'package.json': json({ name: 'site', dependencies: { astro: '6.0.0' } }) };
  assert.deepEqual(collectFacts(scratch(astro)).repo.shape, { value: 'app', source: 'default' });
  assert.ok(areasAsked(astro).has('backend'));
  assert.match(eng(scratch(astro), 'scan').stdout, /^repo: eng\.config\.yml no; workspace single$/m);
  assert.deepEqual(collectFacts(scratch({ 'eng.config.yml': 'shape: app\n', 'package.json': json({ name: 'site', dependencies: { astro: '6.0.0' } }) })).repo.shape,
    { value: 'app', source: 'recorded' });
});

test('the undecided block says "no option matched (file hints)" when an unmatched area shows file hints, and a legacy eng gate is named', () => {
  const hinted = eng(scratch({ 'package.json': json({ name: 'h', dependencies: { stripe: '20.0.0', astro: '6.0.0' } }) }), 'scan').stdout;
  assert.match(hinted, /^undecided, no option matched \(file hints\) \(\d+\):$/m);
  assert.doesNotMatch(hinted, /nothing detected/);
  const bare = eng(scratch({ 'package.json': json({ name: 'b', dependencies: { convex: '1.52.0' } }), 'eng.config.yml': 'shape: app\n' }), 'scan').stdout;
  assert.match(bare, /^undecided, nothing detected \(\d+\):$/m);

  const legacy = scratch({ 'package.json': json({ name: 'l', scripts: { gate: 'bunx eng gate --strict' } }),
    '.github/workflows/ci.yml': 'on: pull_request\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx eng gate\n' });
  assert.deepEqual(collectFacts(legacy).repo.legacy_eng, ['package.json scripts: eng gate', '.github/workflows/ci.yml: eng gate']);
  assert.match(eng(legacy, 'scan').stdout, /^eng: package\.json scripts: eng gate, \.github\/workflows\/ci\.yml: eng gate: eng is a machine tool kept on latest, with no gate command; remove each and run the repo's own check$/m);
  assert.deepEqual(collectFacts(scratch({ 'package.json': json({ name: 'l', scripts: { s: 'eng scan', e: 'echo eng gate' } }) })).repo.legacy_eng, []);
  // 0.69.0: eng as a repo dependency is named the same way, in the root or a member, and raises no question.
  const depends = scratch({ 'package.json': json({ name: 'l', workspaces: ['apps/*'] }),
    'apps/web/package.json': json({ name: 'web', devDependencies: { '@slayteksystems/eng-standard': '0.60.0' } }) });
  assert.deepEqual(collectFacts(depends).repo.legacy_eng, ['package.json: @slayteksystems/eng-standard dependency']);
  assert.deepEqual(scan(depends, CATALOGUE).questions.map(q => q.area), scan(scratch({ 'package.json': json({ name: 'l', workspaces: ['apps/*'] }), 'apps/web/package.json': json({ name: 'web' }) }), CATALOGUE).questions.map(q => q.area));
});

// 0.63.0 review: each new read stays inside its files, reads commands rather than mentions, pairs evidence per project,
// and keeps a revisit awake on partial evidence.
test('0.63.0 boundaries: hidden or non-script files are never read, and a dotted Wrangler name costs linear time', () => {
  const dir = scratch({ 'scripts/.local.py': '# /// script\n# dependencies = ["requests"]\n# ///\n', 'scripts/creds': 'fallow\n',
    'bin/notes.txt': 'fallow\n', '.fallowrc.json': '{}\n' });
  const facts = collectFacts(dir);
  assert.deepEqual([facts.stack.python.scripts, facts.stack.python.sources, facts.stack.python.present], [[], [], false]);
  assert.deepEqual(facts.verification.static_unwired, ['fallow'], 'a file that is no script format is never read');
  const start = performance.now();
  collectFacts(scratch({ [`wrangler${'.a'.repeat(60)}.bak`]: 'r2_buckets\n', [`wrangler${'.a'.repeat(60)}`]: '' }));
  assert.ok(performance.now() - start < 2000, 'no backtracking on a dotted Wrangler name');
});

test('0.63.0 commands, not mentions: wiring, built-in test runners, commit statuses and pre-push hooks', () => {
  const fallow = { '.fallowrc.json': '{}\n' };
  const unwired = files => collectFacts(scratch({ ...fallow, ...files })).verification.static_unwired;
  assert.deepEqual(unwired({ 'package.json': json({ name: 'a', scripts: { a: 'echo fallow' } }) }), ['fallow']);
  assert.deepEqual(unwired({ 'scripts/check.sh': '# fallow later\necho fallow\n' }), ['fallow']);
  assert.deepEqual(unwired({ 'scripts/check.mjs': "console.log('run fallow later')\n" }), ['fallow'], 'a message that mentions it is not the command');
  assert.deepEqual(unwired({ '.ci/checks.json': '{"checks": [{"name": "fallow", "run": "echo skipped"}]}\n' }), ['fallow'], 'a name field is not a command');
  assert.deepEqual(unwired({ 'package.json': json({ name: 'a', 'lint-staged': { '*.ts': ['fallow --fix'] } }) }), []);
  const tests = scripts => collectFacts(scratch({ 'package.json': json({ name: 't', scripts }) })).verification.test_configs;
  assert.deepEqual(tests({ a: 'echo bun test', b: 'node diagnostics.mjs --test' }), []);
  assert.deepEqual(tests({ a: 'CI=1 bun test', b: 'node --test-concurrency=1 --test test/' }), ['bun-test', 'node-test']);
  const gates = files => collectFacts(scratch(files)).delivery.other_gates;
  assert.deepEqual(gates({ 'scripts/README.md': 'posts a commit status\n', 'scripts/read.sh': 'gh api repos/o/r/commits/$SHA/statuses\n' }), []);
  assert.deepEqual(gates({ 'scripts/post.sh': 'gh api -X POST "repos/o/r/statuses/$SHA" -f state=success\n' }), ['scripts/post.sh (commit status)']);
  assert.deepEqual(gates({ 'scripts/post.mjs': 'await octokit.rest.repos.createCommitStatus({ state })\n' }), ['scripts/post.mjs (commit status)']);
  for (const [file, text] of [['lefthook.yml', 'pre-push:\n  commands:\n    t:\n      run: npm test\n'],
    ['.pre-commit-config.yaml', 'repos:\n  - repo: local\n    hooks:\n      - id: t\n        stages: [pre-push]\n']]) assert.deepEqual(gates({ [file]: text }), [], file);
});

test('0.63.0 per project: R2 bindings, Drizzle on Postgres, Convex versions, release and e2e ownership', () => {
  const infra = files => collectFacts(scratch(files)).stack.infra;
  assert.deepEqual(infra({ 'wrangler.toml': 'name = "x"\n# [[r2_buckets]]\n# binding = "B"\n' }), ['wrangler.toml']);
  assert.deepEqual(infra({ 'wrangler.jsonc': '{\n  // "r2_buckets": [{ "binding": "B" }]\n  "name": "x"\n}\n' }), ['wrangler.jsonc']);
  assert.deepEqual(infra({ 'wrangler.toml': 'r2_buckets = []\n' }), ['wrangler.toml'], 'an empty list binds nothing');
  assert.deepEqual(infra({ 'wrangler.toml': '[[env.staging.r2_buckets]]\nbinding = "B"\n' }), ['wrangler.toml', 'wrangler.toml (r2_buckets)']);
  assert.deepEqual(infra({ 'wrangler.json': '{ "r2_buckets": [ { "binding": "B" } ] }\n' }), ['wrangler.json', 'wrangler.json (r2_buckets)']);
  const app = deps => json({ name: 'a', dependencies: deps });

  const versions = files => collectFacts(scratch(files)).stack.versions.convex;
  const v1 = { lockfileVersion: 1, dependencies: { convex: { version: '1.50.0' }, helper: { version: '1.0.0', dependencies: { convex: { version: '1.30.0' } } } } };
  assert.deepEqual(versions({ 'package.json': app({ convex: '^1.22.0' }), 'package-lock.json': json(v1) }).resolved, ['1.30.0', '1.50.0'], 'a nested v1 copy');
  const split = { 'package.json': app({ convex: '1.50.0' }), 'apps/x/package.json': app({ convex: '^1.22.0' }) };
  assert.deepEqual(versions(split).projects.map(p => [p.where, p.declared, p.resolved]), [['.', ['1.50.0'], []], ['apps/x', ['^1.22.0'], []]]);
  const data = { 'eng.config.yml': JSON.stringify({ decisions: { data: { choice: 'convex', reason: 'live', reviewed_epoch: 1 } } }) };
  const kinds = files => questions(CATALOGUE, collectFacts(scratch({ ...files, ...data }))).filter(q => q.area === 'data').map(q => q.kind);
  assert.deepEqual(kinds(split), ['revisit'], 'one project below the version keeps it awake');
  assert.deepEqual(kinds({ ...split, 'apps/x/package-lock.json': json({ lockfileVersion: 3, packages: { 'node_modules/convex': { version: '1.49.0' } } }) }), [],
    'its own lockfile settles it');

  const release = collectFacts(scratch({ 'package.json': json({ name: 'p', private: true }),
    '.github/workflows/ship.yml': 'on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: gh release create "v1"\n' }));
  assert.ok(questions(CATALOGUE, release).some(q => q.area === 'release_cutting'), 'a GitHub Release workflow keeps release_cutting asked');
  const e2e = collectFacts(scratch({ 'apps/web/package.json': json({ name: 'web', devDependencies: { e2e: '^1.0.0' } }), 'apps/web/e2e.config.ts': 'export default {}\n' }));
  assert.deepEqual(e2e.verification.e2e_runner, [], 'the e2e runner reads the root, the workspace members and the runtime folders, as in v0.62.1');
});

test('0.63.0 Python layouts and the file-hints header', () => {
  const facts = collectFacts(scratch({ 'src/demo/core.py': 'x = 1\n', 'tests/unit/test_core.py': 'def test(): pass\n', 'tests/unit/.hidden_test.py': '' }));
  assert.deepEqual([facts.stack.python.sources, facts.verification.test_configs, facts.stack.python.present],
    [['src/**/*.py', 'tests/**/*.py'], ['tests/unit/test_*.py'], true]);
  const outside = { choice: 'outside-catalogue', using: 'Python 3.14', reason: 'a Python CLI', reviewed_epoch: 1, reviewed_on: '2026-12-01' };
  const woken = questions(CATALOGUE, collectFacts(scratch({ 'src/demo/core.py': 'x = 1\n',
    'eng.config.yml': JSON.stringify({ decisions: { language: outside } }) }))).filter(q => q.area === 'language').map(q => q.kind);
  assert.deepEqual(woken, ['revisit']);
  const deep = collectFacts(scratch({ 'a/b/c/d/deep.py': 'x = 1\n' }));
  assert.deepEqual(deep.stack.python.sources, [], 'past the depth bound');
  const text = eng(scratch({ 'package.json': json({ name: 'n', dependencies: { next: '15' } }) }), 'scan').stdout;
  assert.match(text, /^undecided, no option matched \(file hints\) \(\d+\):$/m);
  assert.doesNotMatch(text, /^undecided:$/m);
});

test('0.63.0 review round 2: workspace-only lockfile sharing, process calls, live comments, Node options, structured R2, active dialect, e2e owners', () => {
  const data = { 'eng.config.yml': JSON.stringify({ decisions: { data: { choice: 'convex', reason: 'live', reviewed_epoch: 1 } } }) };
  const layoutOnly = collectFacts(scratch({ ...data, 'package.json': json({ name: 'r', workspaces: ['packages/*'], dependencies: { convex: '^1.22.0' } }),
    'packages/a/package.json': json({ name: 'a' }), 'apps/web/package.json': json({ name: 'web', dependencies: { convex: '1.30.0' } }),
    'package-lock.json': json({ lockfileVersion: 3, packages: { 'node_modules/convex': { version: '1.50.0' } } }) }));
  assert.deepEqual(layoutOnly.stack.versions.convex.projects.map(p => [p.where, p.resolved]), [['.', ['1.50.0']], ['apps/web', []]],
    'a folder the workspace does not declare never borrows the root lockfile');
  assert.deepEqual(questions(CATALOGUE, layoutOnly).filter(q => q.area === 'data').map(q => q.kind), ['revisit']);

  const unwired = files => collectFacts(scratch({ '.fallowrc.json': '{}\n', ...files })).verification.static_unwired;
  assert.deepEqual(unwired({ 'scripts/a.mjs': 'console.log("fallow")\n' }), ['fallow'], 'a logged string runs nothing');
  assert.deepEqual(unwired({ 'mise.toml': 'run = "echo hello" # "fallow check"\n' }), ['fallow'], 'a TOML comment runs nothing');
  assert.deepEqual(unwired({ 'scripts/a.mjs': '// spawnSync("fallow")\n' }), ['fallow'], 'a commented call runs nothing');

  const gates = files => collectFacts(scratch(files)).delivery.other_gates;
  assert.deepEqual(gates({ 'scripts/s.mjs': '// await octokit.rest.repos.createCommitStatus({ state })\n' }), []);
  assert.deepEqual(gates({ 'scripts/s.py': '# repo.get_commit(sha).create_status(state="success")\n' }), []);
  assert.deepEqual(gates({ 'scripts/s.mjs': "await octokit.request('POST /repos/{owner}/{repo}/statuses/{sha}', {})\n" }), ['scripts/s.mjs (commit status)']);

  const tests = script => collectFacts(scratch({ 'package.json': json({ name: 't', scripts: { a: script } }) })).verification.test_configs;
  assert.deepEqual(tests('node --import ./setup.mjs --test'), ['node-test'], 'an option value is consumed');
  assert.deepEqual(tests('node -r ./setup.cjs --test test/'), ['node-test']);
  assert.deepEqual(tests('node -- --test'), [], 'options end at --');
  assert.deepEqual(tests('node -e "x" --test'), [], 'code on the command line runs no tests');

  const infra = files => collectFacts(scratch(files)).stack.infra;
  assert.deepEqual(infra({ 'wrangler.toml': '[vars]\nNOTE = """\n[[r2_buckets]]\nbinding = "B"\n"""\n' }), ['wrangler.toml'], 'a multiline string binds nothing');
  assert.deepEqual(infra({ 'wrangler.toml': '[[r2_buckets]]\nbucket_name = "b"\n' }), ['wrangler.toml'], 'a binding needs a name');
  assert.deepEqual(infra({ 'wrangler.toml': 'r2_buckets = [ { binding = "B", bucket_name = "b" } ] # note\n' }), ['wrangler.toml', 'wrangler.toml (r2_buckets)']);
  assert.deepEqual(infra({ 'wrangler.jsonc': '{\n  // staging\n  "env": { "s": { "r2_buckets": [ { "binding": "B", }, ], }, },\n}\n' }),
    ['wrangler.jsonc', 'wrangler.jsonc (r2_buckets)']);
  assert.deepEqual(infra({ 'wrangler.json': '{ "vars": { "NOTE": "r2_buckets: [{ binding }]" } }\n' }), ['wrangler.json']);


  const e2e = files => collectFacts(scratch(files)).verification.e2e_runner;
  const rootE2e = { 'package.json': json({ name: 'r', devDependencies: { e2e: '^1.0.0' } }) };
  assert.deepEqual(e2e({ ...rootE2e, 'e2e.config.ts': '', 'apps/demo/package.json': json({ name: 'e2e' }) }), ['e2e', 'e2e.config.ts'],
    'an own project named e2e is no workspace package');
  assert.deepEqual(e2e({ ...rootE2e, 'apps/web/package.json': json({ name: 'web' }), 'apps/web/e2e.config.ts': '' }), [],
    'an own project with no e2e dependency inherits nothing');
});

test('0.63.0 review round 3: exclusions, optional deps, layout-only owners, call boundaries, printed endpoints, [vars], dialect values, help runs, stdin, linear lexing', () => {
  const data = { 'eng.config.yml': JSON.stringify({ decisions: { data: { choice: 'convex', reason: 'live', reviewed_epoch: 1 } } }) };
  const kinds = files => questions(CATALOGUE, collectFacts(scratch({ ...data, ...files }))).filter(q => q.area === 'data').map(q => q.kind);
  const lock = json({ lockfileVersion: 3, packages: { 'node_modules/convex': { version: '1.50.0' } } });
  assert.deepEqual(kinds({ 'package.json': json({ name: 'r', dependencies: { convex: '^1.22.0' } }), 'package-lock.json': lock,
    'pnpm-workspace.yaml': "packages: ['apps/*', '!apps/standalone']\n", 'apps/x/package.json': json({ name: 'x' }),
    'apps/standalone/package.json': json({ name: 's', dependencies: { convex: '1.47.0' } }) }), ['revisit'], 'an excluded folder keeps its own evidence');
  assert.deepEqual(kinds({ 'package.json': json({ name: 'r', dependencies: { convex: '1.50.0' } }),
    'apps/a/package.json': json({ name: 'a', optionalDependencies: { convex: '1.47.0' } }) }), ['revisit'], 'an optional dependency counts');

  assert.deepEqual(collectFacts(scratch({ 'package.json': json({ name: 'r', workspaces: ['packages/*'], devDependencies: { e2e: '^1.0.0' } }),
    'packages/p/package.json': json({ name: 'p' }), 'apps/demo/package.json': json({ name: 'demo' }), 'apps/demo/e2e.config.ts': '' })).verification.e2e_runner, ['apps/demo/e2e.config.ts', 'e2e'],
  'the e2e runner pairs a member by layout with the root dependency, as in v0.62.1');

  const unwired = files => collectFacts(scratch({ '.fallowrc.json': '{}\n', ...files })).verification.static_unwired;
  assert.deepEqual(unwired({ 'scripts/a.mjs': 'console.log("spawnSync(\\"fallow\\")")\n' }), ['fallow'], 'a call spelled inside a string runs nothing');
  assert.deepEqual(unwired({ 'scripts/a.mjs': 'spawnSync("echo", ["heading; fallow check"])\n' }), ['fallow'], 'one argument stays one word');
  assert.deepEqual(unwired({ 'mise.toml': '[tasks.a]\ndescription = """\nrun = "fallow check"\n"""\nrun = "echo hi"\n' }), ['fallow'], 'a description is text');

  const gates = files => collectFacts(scratch(files)).delivery.other_gates;
  assert.deepEqual(gates({ 'scripts/a.sh': "echo 'POST /repos/example/demo/statuses/sha'\n" }), [], 'printing the endpoint posts nothing');
  assert.deepEqual(gates({ 'scripts/a.mjs': 'log("createCommitStatus(x)")\n' }), []);
  assert.deepEqual(gates({ 'scripts/a.sh': 'curl -X POST -d @body https://api.example.test/repos/o/r/statuses/$SHA\n' }), ['scripts/a.sh (commit status)']);

  const infra = files => collectFacts(scratch(files)).stack.infra;
  assert.deepEqual(infra({ 'wrangler.toml': "[vars]\nr2_buckets = \"binding = 'BUCKET'\"\n" }), ['wrangler.toml'], 'a [vars] string is no binding');
  assert.deepEqual(infra({ 'wrangler.toml': 'r2_buckets = [ { note = "binding = \'x\'" } ]\n' }), ['wrangler.toml'], 'binding text inside a string');
  assert.deepEqual(infra({ 'wrangler.toml': '[env.staging]\nr2_buckets = [ { binding = "B" } ]\n' }), ['wrangler.toml', 'wrangler.toml (r2_buckets)']);


  assert.deepEqual(collectFacts(scratch({ '.github/workflows/x.yml': 'on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: gh release create --help\n' }))
    .delivery.release_workflows, [], 'a help run creates no release');
  assert.deepEqual(collectFacts(scratch({ 'package.json': json({ name: 't', scripts: { a: 'node - --test < setup.mjs' } }) })).verification.test_configs, []);

  const start = performance.now();
  collectFacts(scratch({ 'scripts/a.mjs': '"/*" '.repeat(20000), 'wrangler.toml': '[[r2_buckets]]\n'.repeat(5000) }));
  assert.ok(performance.now() - start < 2000, 'each lexer and table walk is one forward pass');
});

test('0.63.0 review round 4: glob exclusions, aliases, call-bounded reads, unknown arguments, regex literals, task levels, quoted headers, override dialects, here-documents, GET requests', () => {
  const data = { 'eng.config.yml': JSON.stringify({ decisions: { data: { choice: 'convex', reason: 'live', reviewed_epoch: 1 } } }) };
  const kinds = files => questions(CATALOGUE, collectFacts(scratch({ ...data, ...files }))).filter(q => q.area === 'data').map(q => q.kind);
  const lock = json({ lockfileVersion: 3, packages: { 'node_modules/convex': { version: '1.50.0' } } });
  const legacy = { 'pnpm-workspace.yaml': "packages: ['apps/*', '!apps/*-legacy']\n", 'apps/x/package.json': json({ name: 'x' }) };
  assert.deepEqual(kinds({ ...legacy, 'package.json': json({ name: 'r', dependencies: { convex: '1.50.0' } }), 'package-lock.json': lock,
    'apps/web-legacy/package.json': json({ name: 'l', dependencies: { convex: '1.47.0' } }) }), ['revisit'], 'a glob exclusion keeps its own evidence');
  assert.deepEqual(collectFacts(scratch({ ...legacy, 'package.json': json({ name: 'r', devDependencies: { e2e: '1' } }),
    'apps/web-legacy/package.json': json({ name: 'l' }), 'apps/web-legacy/e2e.config.ts': '' })).verification.e2e_runner, ['apps/web-legacy/e2e.config.ts', 'e2e'], 'as in v0.62.1');
  assert.deepEqual(kinds({ 'package.json': json({ name: 'r', dependencies: { convex: 'npm:@example/convex-fork@2.0.0' } }),
    'package-lock.json': json({ lockfileVersion: 3, packages: { 'node_modules/convex': { name: '@example/convex-fork', version: '2.0.0' } } }) }),
  ['revisit'], 'an alias installs another package');

  const unwired = files => collectFacts(scratch({ '.fallowrc.json': '{}\n', ...files })).verification.static_unwired;
  for (const [file, text] of [['scripts/a.mjs', 'Bun.spawn([printer, "fallow"])\n'], ['scripts/a.mjs', 'execSync("fallow" + "-report")\n'],
    ['scripts/a.mjs', 'const sample = /spawnSync("fallow")/\n'], ['mise.toml', '[tasks.hello.env]\nrun = "fallow check"\n'],
    ['scripts/a.sh', "cat <<'EOF'\nfallow check\nEOF\n"]]) assert.deepEqual(unwired({ [file]: text }), ['fallow'], text);

  const infra = toml => collectFacts(scratch({ 'wrangler.toml': toml })).stack.infra;
  assert.deepEqual(infra('["vars"]\nr2_buckets = [ { binding = "B" } ]\n'), ['wrangler.toml'], 'a quoted [vars] header');
  assert.deepEqual(infra('[[ "r2_buckets" ]]\nbinding = "B"\n'), ['wrangler.toml', 'wrangler.toml (r2_buckets)']);

  assert.deepEqual(collectFacts(scratch({ '.github/workflows/x.yml':
    "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n          cat <<'EOF'\n          gh release create v1.0.0\n          EOF\n" }))
    .delivery.release_workflows, [], 'a here-document is data');

  const gates = files => collectFacts(scratch(files)).delivery.other_gates;
  assert.deepEqual(gates({ 'scripts/a.sh': 'curl -G -d state=x https://api.example.test/repos/o/r/statuses/s\n' }), [], 'curl -G is a GET');
  assert.deepEqual(gates({ 'scripts/a.mjs': 'await fetch("https://api.example.test/repos/o/r/statuses/s");\nconst o = { method: "POST" };\n' }), []);
  assert.deepEqual(gates({ 'scripts/a.mjs': 'await fetch("https://api.example.test/repos/o/r/statuses/s", { method: "POST" });\n' }), ['scripts/a.mjs (commit status)']);

  const start = performance.now();
  collectFacts(scratch({ 'scripts/a.sh': `echo ${'repos/'.repeat(30000)}\n`, 'scripts/a.mjs': '(/'.repeat(40000) }));
  assert.ok(performance.now() - start < 2000, 'endpoint and regex scans stay linear');
});

test('0.63.0 review round 5: Berry resolutions, recursive and unreadable workspace patterns, here-document words, quoted dialect keys, React Native, bounded matching, status routes', () => {
  const data = { 'eng.config.yml': JSON.stringify({ decisions: { data: { choice: 'convex', reason: 'live', reviewed_epoch: 1 } } }) };
  const kinds = files => questions(CATALOGUE, collectFacts(scratch({ ...data, ...files }))).filter(q => q.area === 'data').map(q => q.kind);
  const berry = version => `__metadata:\n  version: 8\n\n"convex@npm:^1.48.0":\n  version: ${version}\n  resolution: "convex@npm:${version}"\n`;
  assert.deepEqual(kinds({ 'package.json': json({ name: 'r', dependencies: { convex: '^1.48.0' } }), 'yarn.lock': berry('1.47.0') }), ['revisit'], 'Berry npm: is convex');
  assert.deepEqual(kinds({ 'package.json': json({ name: 'r', dependencies: { convex: '^1.22.0' } }), 'yarn.lock': berry('1.50.0') }), []);
  const pnpmLock = version => `lockfileVersion: '9.0'\npackages:\n  convex@${version}:\n    resolution: {integrity: x}\n`;
  const web = { 'package.json': json({ name: 'r' }), 'apps/web/package.json': json({ name: 'w', dependencies: { convex: '^1.48.0' } }) };
  assert.deepEqual(kinds({ ...web, 'pnpm-workspace.yaml': "packages: ['apps/**']\n", 'pnpm-lock.yaml': pnpmLock('1.47.0') }), ['revisit'], 'apps/** is a member');
  assert.deepEqual(kinds({ ...web, 'pnpm-workspace.yaml': "packages: ['apps/{web,api}']\n", 'pnpm-lock.yaml': pnpmLock('1.47.0') }), ['revisit'],
    'unknown membership needs both the lock and the spec');

  assert.deepEqual(collectFacts(scratch({ '.github/workflows/x.yml':
    "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n          cat > s.sh <<'RELEASE-SCRIPT'\n          gh release create v1.0.0\n          RELEASE-SCRIPT\n" }))
    .delivery.release_workflows, []);
  const unwired = files => collectFacts(scratch({ '.fallowrc.json': '{}\n', ...files })).verification.static_unwired;
  assert.deepEqual(unwired({ 'mise.toml': "[tasks.gen]\nrun = '''\ncat > s.sh <<'SCRIPT'\nfallow check\nSCRIPT\n'''\n" }), ['fallow']);
  assert.deepEqual(unwired({ 'scripts/a.mjs': `execSync("fallow"${' '.repeat(80)}+ suffix)\n` }), ['fallow'], 'padding fails closed');

  assert.deepEqual(collectFacts(scratch({ 'scripts/a.sh': 'gh api repos/example/demo/deployments/123/statuses -f state=success\n' })).delivery.other_gates, []);

  const start = performance.now();
  collectFacts(scratch({ 'pnpm-workspace.yaml': "packages: ['apps/*', '!apps/*-*-*-*-legacy']\n",
    ...Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`apps/${'a-'.repeat(100)}${i}/package.json`, '{}\n'])) }));
  assert.ok(performance.now() - start < 3000, 'glob matching never backtracks');
});

test('0.63.0: an arithmetic shift is no here-document', () => {
  const unwired = text => collectFacts(scratch({ '.fallowrc.json': '{}\n', 'scripts/a.sh': text })).verification.static_unwired;
  assert.deepEqual(unwired('echo $((1+1)); cat <<EOF\nfallow check\nEOF\n'), ['fallow']);
});

test('0.63.0 review round 6: the installing manager decides membership, literal glob prefixes, exact here-document terminators', () => {
  const data = { 'eng.config.yml': JSON.stringify({ decisions: { data: { choice: 'convex', reason: 'live', reviewed_epoch: 1 } } }) };
  const kinds = files => questions(CATALOGUE, collectFacts(scratch({ ...data, ...files }))).filter(q => q.area === 'data').map(q => q.kind);
  const pnpmLock = version => `lockfileVersion: '9.0'\npackages:\n  convex@${version}:\n    resolution: {integrity: x}\n`;
  assert.deepEqual(kinds({ 'package.json': json({ name: 'r', workspaces: ['apps/**'] }), 'pnpm-workspace.yaml': "packages: ['apps/web']\n",
    'pnpm-lock.yaml': pnpmLock('1.50.0'), 'apps/web/package.json': json({ name: 'w', dependencies: { convex: '^1.22.0' } }),
    'apps/demo/package.json': json({ name: 'd', dependencies: { convex: '1.47.0' } }) }), ['revisit'], 'pnpm ignores package.json workspaces');
  assert.deepEqual(kinds({ 'package.json': json({ name: 'r' }), 'pnpm-workspace.yaml': "packages: ['packages/{web,api}']\n",
    'pnpm-lock.yaml': pnpmLock('1.40.0'), 'packages/web/package.json': json({ name: 'w' }),
    'apps/demo/package.json': json({ name: 'd', dependencies: { convex: '1.48.0' } }) }), [], 'a literal prefix rules a folder out');
  assert.deepEqual(collectFacts(scratch({ '.github/workflows/x.yml': "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n"
    + "          cat > t.sh <<'EOF'\n          run() {\n            cat <<'EOF'\n            EOF\n            gh release create v1\n          }\n          EOF\n" }))
    .delivery.release_workflows, [], 'an indented terminator does not close a << here-document');
});

test('0.63.0 review round 7: the lockfile owner picks the workspace rules, and an arithmetic shift leaves a later here-document', () => {
  const data = { 'eng.config.yml': JSON.stringify({ decisions: { data: { choice: 'convex', reason: 'live', reviewed_epoch: 1 } } }) };
  const kinds = files => questions(CATALOGUE, collectFacts(scratch({ ...data, ...files }))).filter(q => q.area === 'data').map(q => q.kind);
  const demo = { 'pnpm-workspace.yaml': "packages: ['apps/*']\n", 'apps/demo/package.json': json({ name: 'd', dependencies: { convex: '1.47.0' } }) };
  assert.deepEqual(kinds({ ...demo, 'package.json': json({ name: 'r', workspaces: ['packages/*'], dependencies: { convex: '1.50.0' } }),
    'package-lock.json': json({ lockfileVersion: 3, packages: { 'node_modules/convex': { version: '1.50.0' } } }) }), ['revisit'],
  'npm owns the lock, so a leftover pnpm file names no member');
  assert.deepEqual(kinds({ ...demo, 'package.json': json({ name: 'r', workspaces: ['packages/*'] }) }), ['revisit'], 'no lockfile: the rules must agree');
  assert.deepEqual(collectFacts(scratch({ '.github/workflows/x.yml': "on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n"
    + "          n=$((1 << 2)); cat > release.sh <<'SCRIPT'\n          gh release create v1\n          SCRIPT\n" })).delivery.release_workflows, []);
});

test('0.63.0 review round 8: here-document openers only in shell code, uncertain Drizzle owners both ways, shrinkwrap first', () => {
  const unwired = text => collectFacts(scratch({ '.fallowrc.json': '{}\n', 'scripts/a.sh': text })).verification.static_unwired;
  assert.deepEqual(unwired('n=$((1<<2)); cat > r.sh <<SCRIPT\nfallow check\nSCRIPT\n'), ['fallow']);
  const data = { 'eng.config.yml': JSON.stringify({ decisions: { data: { choice: 'convex', reason: 'live', reviewed_epoch: 1 } } }) };
  const lock = version => json({ lockfileVersion: 3, packages: { 'node_modules/convex': { version } } });
  assert.deepEqual(questions(CATALOGUE, collectFacts(scratch({ ...data, 'package.json': json({ name: 'r', dependencies: { convex: '^1.22.0' } }),
    'npm-shrinkwrap.json': lock('1.47.0'), 'package-lock.json': lock('1.50.0') }))).filter(q => q.area === 'data').map(q => q.kind), ['revisit']);
});

test('0.63.0 review round 9: a project shrinkwrap is its own lockfile, and a quoted command substitution opens here-documents', () => {
  const data = { 'eng.config.yml': JSON.stringify({ decisions: { data: { choice: 'convex', reason: 'live', reviewed_epoch: 1 } } }) };
  const lock = version => json({ lockfileVersion: 3, packages: { 'node_modules/convex': { version } } });
  assert.deepEqual(questions(CATALOGUE, collectFacts(scratch({ ...data, 'package.json': json({ name: 'r', workspaces: ['apps/*'], dependencies: { convex: '1.50.0' } }),
    'npm-shrinkwrap.json': lock('1.50.0'), 'apps/api/package.json': json({ name: 'a', dependencies: { convex: '^1.22.0' } }),
    'apps/api/npm-shrinkwrap.json': lock('1.47.0') }))).filter(q => q.area === 'data').map(q => q.kind), [], 'a declared member installs from the root lockfile');
  const unwired = text => collectFacts(scratch({ '.fallowrc.json': '{}\n', 'scripts/a.sh': text })).verification.static_unwired;
  assert.deepEqual(unwired('example="$(cat <<\'EXAMPLE\'\nfallow check\nEXAMPLE\n)"\n'), ['fallow']);
});

test('0.63.0 review round 10: secret-named scripts unread, whole shell scripts, Python quieting needs a manifest, Changesets publish inputs, aws4fetch, backticks', () => {
  assert.deepEqual(collectFacts(scratch({ 'scripts/credentials.sh': 'gh api -X POST repos/o/r/statuses/s -f state=x\n' })).delivery.other_gates, [],
    'a secret-named script is never opened');
  const unwired = files => collectFacts(scratch({ '.fallowrc.json': '{}\n', ...files })).verification.static_unwired;
  assert.deepEqual(unwired({ 'scripts/a.sh': 'printf "usage:\n  fallow check\n"\n' }), ['fallow'], 'a multiline quoted argument');
  assert.deepEqual(unwired({ 'scripts/a.sh': 'printf "usage: \\\n  x" \\\n  fallow\n' }), ['fallow'], 'a continued argument');
  assert.deepEqual(unwired({ 'scripts/a.sh': 'x=`cat <<EOF\nfallow check\nEOF\n`\n' }), ['fallow'], 'a backtick here-document');
  const asked = files => questions(CATALOGUE, collectFacts(scratch(files))).map(q => q.area).filter(area => ['email', 'hosting'].includes(area)).sort();
  assert.deepEqual(asked({ 'go.mod': 'module example.test/x\n', 'main.go': 'package main\n', 'tools/gen.py': 'print(1)\n' }), ['email', 'hosting']);
  assert.deepEqual(asked({ 'manage.py': 'import django\n', 'requirements/base.txt': 'django\n' }), ['email', 'hosting']);
  const release = steps => collectFacts(scratch({ '.github/workflows/version.yml':
    `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: changesets/action@v1\n${steps}` })).delivery.release_workflows;
  assert.deepEqual(release(''), [], 'a version PR only');
  assert.deepEqual(release('        with:\n          publish: npm run release\n          createGithubReleases: false\n'), []);
  assert.deepEqual(release('        with:\n          publish: npm run release\n'), ['version.yml']);
  assert.ok(!collectFacts(scratch({ 'package.json': json({ name: 'w', dependencies: { aws4fetch: '1' } }) })).stack.infra.length, 'aws4fetch signs any AWS call');
});

test('0.63.0 review round 11: camelCase secret names, case patterns, Make continuations, unread Python manifests, disabled and recased Changesets', () => {
  assert.deepEqual(collectFacts(scratch({ 'scripts/loadSecrets.sh': 'gh api -X POST repos/o/r/statuses/s -f state=x\n' })).delivery.other_gates, []);
  assert.deepEqual(collectFacts(scratch({ 'tools/exportCredentials.py': '# /// script\n# dependencies = ["httpx"]\n# ///\n' })).stack.python.scripts, []);
  const eslint = script => collectFacts(scratch({ 'eslint.config.js': 'export default [];\n', 'scripts/a.sh': script })).verification.static_unwired;
  assert.deepEqual(eslint('msg="$(case "$1" in\n  lint) echo "For the legacy project; eslint ." ;;\n  *) echo ok ;;\nesac)"\necho "$msg"\n'), ['eslint'],
    'a case arm in a substitution');
  assert.deepEqual(collectFacts(scratch({ '.fallowrc.json': '{}\n', 'Makefile': 'help:\n\t@printf "%s\\n" \\\n\t  fallow\n' })).verification.static_unwired, ['fallow']);
  const asked = files => questions(CATALOGUE, collectFacts(scratch(files))).map(q => q.area).filter(area => ['email', 'hosting'].includes(area)).sort();
  assert.deepEqual(asked({ 'pyproject.toml': '[tool.ruff]\nline-length = 100\n', 'Pipfile': '[packages]\nfastapi = "*"\n', 'app.py': 'import fastapi\n' }), ['email', 'hosting']);
  assert.deepEqual(asked({ 'pyproject.toml': '[project]\nname = "w"\ndependencies = []\n[tool.uv.workspace]\nmembers = ["api"]\n' }), ['email', 'hosting']);
  const release = steps => collectFacts(scratch({ '.github/workflows/r.yml':
    `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: changesets/action@v1\n${steps}` })).delivery.release_workflows;
  assert.deepEqual(release('        if: ${{ false }}\n        with:\n          publish: npm run release\n'), []);
  assert.deepEqual(release('        with:\n          publish: npm run release\n          createGitHubReleases: false\n'), []);
});

test('0.63.0 review round 12: acronym secret names, one shell lexer for here-documents, recipe bodies, disabled run steps, quoted keywords', () => {
  assert.deepEqual(collectFacts(scratch({ 'scripts/loadAPIKeys.sh': 'gh api -X POST repos/o/r/statuses/s -f state=x\n' })).delivery.other_gates, []);
  assert.deepEqual(collectFacts(scratch({ 'tools/exportAWSCredentials.py': '# /// script\n# dependencies = ["httpx"]\n# ///\n' })).stack.python.scripts, []);
  const release = yaml => collectFacts(scratch({ '.github/workflows/ci.yml': yaml })).delivery.release_workflows;
  const run = script => `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n${script.split('\n').map(line => `          ${line}`).join('\n')}\n`;
  assert.deepEqual(release(run(`msg="$(case "$1" in\n  docs) cat <<'EOF'\ngh release create v1\nEOF\n  ;;\nesac)"\necho "$msg"`)), [], 'a here-document in a case arm');
  assert.deepEqual(release('on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - if: false\n        run: gh release create v1\n'), []);
  assert.deepEqual(release('on: push\njobs:\n  a:\n    if: ${{ false }}\n    runs-on: ubuntu-latest\n    steps:\n      - run: gh release create v1\n'), []);
  const eslint = files => collectFacts(scratch({ 'eslint.config.js': 'export default [];\n', ...files })).verification.static_unwired;
  assert.deepEqual(eslint({ 'Makefile': ".ONESHELL:\nDESCRIPTION := Don't run this command here\nhelp:\n\tcat <<-'EOF'\n\tUse: eslint .\n\tEOF\n" }), ['eslint']);
  assert.deepEqual(eslint({ 'scripts/a.sh': 'x="$(case "$1" in\n  "esac" | help) echo "a; eslint ." ;;\nesac)"\n' }), ['eslint'], 'a quoted esac is a pattern');
  const fallow = script => collectFacts(scratch({ '.fallowrc.json': '{}\n', 'scripts/a.sh': script })).verification.static_unwired;
  assert.deepEqual(fallow('cat > s.sh <<-EOF\n\tfallow check\n\tEOF\n'), ['fallow']);
});

test('0.63.0 review round 13: blank recipe lines, define blocks, a here-document before ;;, here-strings', () => {
  const eslint = files => collectFacts(scratch({ 'eslint.config.js': 'export default [];\n', ...files })).verification.static_unwired;
  assert.deepEqual(eslint({ 'Makefile': ".ONESHELL:\nhelp:\n\tcat <<'EOF'\n\tUsage:\n\t\n\t  eslint .\n\tEOF\n" }), ['eslint']);
  assert.deepEqual(eslint({ 'justfile': "help:\n    #!/usr/bin/env bash\n    cat <<'EOF'\n    Usage:\n\n    eslint .\n    EOF\n" }), ['eslint']);
  assert.deepEqual(eslint({ 'Makefile': "define PRINT_HELP\ncat <<'EOF'\nUse: eslint .\nEOF\nendef\nhelp:\n\t@echo \"$$PRINT_HELP\"\n" }), ['eslint']);
  const release = script => collectFacts(scratch({ '.github/workflows/ci.yml': `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n${
    script.split('\n').map(line => `          ${line}`).join('\n')}\n` })).delivery.release_workflows;
  assert.deepEqual(release(`case "$1" in\n  help) cat <<'EOF';;\n1) gh release create v1\nEOF\n  *) echo ok ;;\nesac`), []);
  assert.deepEqual(release('grep key <<< "$values"\ngh release create v1'), ['ci.yml'], 'a here-string opens no here-document');
});

test('0.63.0 narrowed: wiring from package scripts and lint-staged only, no shape inference, root lockfile for members, Release Please PR mode, Drizzle needs a Postgres config', () => {
  const unwired = files => collectFacts(scratch({ '.fallowrc.json': '{}\n', ...files })).verification.static_unwired;
  // Never read for wiring: a workflow step, a check runner, a hook, a task runner or a script.
  for (const [file, text] of [['.github/workflows/ci.yml', 'on: pull_request\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx fallow\n'],
    ['Makefile', 'lint:\n\t@fallow check\n'], ['justfile', 'lint:\n    fallow check\n'], ['mise.toml', '[tasks.lint]\nrun = "fallow check"\n'],
    ['lefthook.yml', 'pre-commit:\n  commands:\n    lint:\n      run: npx fallow\n'], ['.husky/pre-push', 'npx fallow check\n'], ['.ci/checks.json', '{"checks": [{"run": "fallow check"}]}\n'],
    ['scripts/check.sh', 'fallow check\n'], ['scripts/check.mjs', "spawnSync('fallow', ['check'])\n"]]) assert.deepEqual(unwired({ [file]: text }), ['fallow'], file);
  assert.deepEqual(unwired({ 'package.json': json({ name: 'a', scripts: { lint: 'fallow check' } }) }), []);
  assert.deepEqual(unwired({ 'package.json': json({ name: 'a', 'lint-staged': { '*.ts': 'fallow' } }) }), []);
  // The shape is never inferred.
  assert.deepEqual(collectFacts(scratch({ 'package.json': json({ name: 's', dependencies: { astro: '^5.0.0' } }) })).repo.shape, { value: 'app', source: 'default' });
  // A declared member installs from the root lockfile; a leftover lockfile in its folder does not settle the revisit.
  const lock = version => json({ lockfileVersion: 3, packages: { '': { name: 'r' }, 'node_modules/convex': { version } } });
  const data = { 'eng.config.yml': 'decisions:\n  data:\n    choice: convex\n    decided: 2026-01-01\n    reason: realtime sync\n' };
  assert.deepEqual(questions(CATALOGUE, collectFacts(scratch({ ...data, 'package.json': json({ name: 'r', workspaces: ['apps/*'] }), 'package-lock.json': lock('1.47.0'),
    'apps/web/package.json': json({ name: 'w', dependencies: { convex: '^1.47.0' } }), 'apps/web/package-lock.json': lock('1.50.0') })))
    .filter(q => q.area === 'data').map(q => q.kind), ['revisit']);
  // Release Please in PR-only mode creates no release.
  const please = skip => collectFacts(scratch({ '.github/workflows/version.yml': `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: googleapis/release-please-action@v4\n        with:\n          skip-github-release: ${skip}\n` })).delivery.release_workflows;
  assert.deepEqual([please(true), please(false)], [[], ['version.yml']]);
  // Drizzle with a Postgres driver but its config elsewhere (passed by --config) is a file hint, never drift.
  const nested = { 'package.json': json({ name: 'd', dependencies: { 'drizzle-orm': '1.0.0', pg: '8.0.0', convex: '1.52.0' } }), 'db/drizzle.config.ts': "export default { dialect: 'sqlite' };\n" };
  assert.equal(recordedDrift(nested, 'data', 'convex'), undefined);
});

test('0.63.0 final: a workspace member never inherits another project\'s Drizzle config', () => {
  const files = { 'package.json': json({ name: 'r', private: true, workspaces: ['apps/*'] }), 'package-lock.json': '{}\n',
    'drizzle.config.ts': "export default { dialect: 'postgresql' };\n",
    'apps/web/package.json': json({ name: 'web', dependencies: { 'drizzle-orm': '1.0.0', pg: '8.0.0', convex: '1.52.0' } }),
    'apps/web/db/drizzle.config.ts': "export default { dialect: 'sqlite' };\n" };
  assert.equal(recordedDrift(files, 'data', 'convex'), undefined);
});

test('0.63.0: a project of its own outside the workspace feeds no detection, as on main', () => {
  const files = { 'eng.config.yml': 'decisions:\n  data:\n    choice: postgres-drizzle\n    decided: 2026-01-01\n    reason: relational reporting\n',
    'package.json': json({ name: 'app', dependencies: { 'drizzle-orm': '1.0.0', pg: '8.0.0' } }),
    'apps/preview/package.json': json({ name: 'preview', dependencies: { convex: '1.52.0' } }), 'apps/preview/package-lock.json': '{}\n' };
  assert.equal(questions(CATALOGUE, collectFacts(scratch(files))).filter(q => q.area === 'data' && q.kind === 'drift').length, 0);
});

// 0.63.0 invariant: the rows that name an option, and so can raise drift, are exactly those of v0.62.1, and each source
// they read is built as v0.62.1 built it. A signal new in 0.63.0 shows in the facts and wakes its area, never more.
test('0.63.0 invariant: option-naming detectors stay as in v0.62.1, and no new signal drifts a record', () => {
  const pinned = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'option-detectors-v0.62.1.json'), 'utf8'));
  // 0.73.1's two named rows read sources that are empty once their area is recorded, so they cannot drift a record.
  const UNDECIDED_ONLY = ['osv', 'mcp_oauth'];
  const rows = internals.DETECTORS.filter(([, option, source]) => option && !UNDECIDED_ONLY.includes(source)).map(([area, option, source, matchers]) => [area, option, source, matchers.map(String)]);
  // 0.70.0 split the security area; its one pinned row (trivy) moved to supply_chain.
  assert.deepEqual(rows, pinned.map(([area, ...row]) => [area === 'security' ? 'supply_chain' : area, ...row]));
  const quiet = (files, area, record) => assert.equal(recordedDrift(files, area, record), undefined, `${area}: ${record}`);
  for (const record of ['install-firewall', 'cargo-deny']) quiet({ 'package.json': json({ name: 'w' }), '.github/workflows/ci.yml':
    'on: push\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: osv-scanner scan -r .\n' }, 'supply_chain', record);
  quiet({ 'package.json': json({ name: 'w', dependencies: { '@modelcontextprotocol/server': '2.0.0', '@better-auth/mcp': '1.0.0' } }) }, 'agent_surface', 'cli-json-skills');
  // A project with a lockfile of its own, beside records its packages disagree with.
  for (const [area, record] of [['auth', 'clerk'], ['data', 'postgres-drizzle']]) quiet({ 'package.json': json({ name: 'w' }),
    'packages/engine/package.json': json({ name: 'engine', dependencies: { 'better-auth': '1.7.32', convex: '1.50.0' } }), 'packages/engine/bun.lock': '{}' }, area, record);
  // SvelteKit, beside a React on Vite record.
  quiet({ 'package.json': json({ name: 'w', dependencies: { '@sveltejs/kit': '3.0.0', react: '19.0.0' } }) }, 'web_ui', 'react-vite-tanstack');
  // An R2 bucket binding and the Convex R2 component, beside a Railway buckets record.
  quiet({ 'package.json': json({ name: 'w', dependencies: { '@convex-dev/r2': '1.0.0' } }),
    'wrangler.toml': 'name = "w"\n[[r2_buckets]]\nbinding = "FILES"\nbucket_name = "files"\n' }, 'object_storage', 'railway-buckets');
  // A PEP 723 script's dependency, beside a ClickHouse record.
  quiet({ 'pyproject.toml': '[project]\nname = "p"\n',
    'scripts/load.py': '# /// script\n# dependencies = ["duckdb"]\n# ///\nimport duckdb\n' }, 'olap', 'clickhouse');
  // A project of its own (web/) with its own hosting file, beside a Railway record.
  quiet({ 'package.json': json({ name: 'r' }), 'web/package.json': json({ name: 'web' }), 'web/vercel.json': '{}\n' },
    'hosting', 'railway');
  // ESLint with config but no script that runs it stays evidence, beside fallow.
  quiet({ 'package.json': json({ name: 'r', devDependencies: { eslint: '10.0.0', fallow: '1.0.0' } }), 'eslint.config.js': 'export default [];\n' },
    'static_analysis', 'taste-engines');
  // A web/verification/ e2e config is a test config only; the e2e runner reads the root's verification/ as before.
  const e2e = collectFacts(scratch({ 'package.json': json({ name: 'r', devDependencies: { e2e: '1.0.0' } }),
    'web/package.json': json({ name: 'web' }), 'web/verification/e2e.config.ts': 'export default {};\n' }));
  assert.deepEqual(e2e.verification.e2e_runner, []);
  // Secrets markers read every workflow command, a disabled step's too, as before.
  const secrets = collectFacts(scratch({ '.github/workflows/ci.yml':
    'on: [pull_request]\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - if: false\n        run: op run --environment env-1 -- npm test\n' }));
  assert.ok(secrets.stack.secrets.includes('.github/workflows/ci.yml: op run --environment'), secrets.stack.secrets.join(', '));
  // A here-document body is read for secrets as 0.62.1 read it.
  const heredoc = collectFacts(scratch({ '.github/workflows/deploy.yml': 'on: [push]\njobs:\n  d:\n    runs-on: ubuntu-latest\n    steps:\n'
    + "      - run: |\n          cat > deploy.sh <<'SH'\n          op run --environment staging -- npm run deploy\n          SH\n          sh deploy.sh\n" }));
  assert.ok(heredoc.stack.secrets.includes('.github/workflows/deploy.yml: op run --environment'), heredoc.stack.secrets.join(', '));
  // A new hint wakes an undecided area but never rebuts a recorded not-applicable.
  const notApplicable = (files, area) => assert.equal(find(questions(CATALOGUE, collectFacts(scratch({ ...files,
    'eng.config.yml': `decisions:\n  ${area}:\n    choice: not-applicable\n    reason: "synthetic"\n` }))), area, 'drift'), undefined, area);
  notApplicable({ 'package.json': json({ name: 'w', dependencies: { '@sveltejs/kit': '3.0.0' } }), 'svelte.config.js': 'export default {}\n' }, 'web_ui');
  notApplicable({ 'wrangler.toml': '[[r2_buckets]]\nbinding = "B"\n', 'package.json': json({ name: 'w', dependencies: { minio: '8.0.0' } }) }, 'object_storage');
  notApplicable({ 'package.json': json({ name: 'w', dependencies: { 'drizzle-orm': '1.0.0' } }), 'drizzle.config.ts': 'export default {};\n' }, 'data');
  notApplicable({ 'package.json': json({ name: 'w', private: true }), '.github/workflows/ship.yml':
    'on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: gh release create "v1"\n' }, 'release_cutting');
  const kit = find(questions(CATALOGUE, collectFacts(scratch({ 'package.json': json({ name: 'w', dependencies: { '@sveltejs/kit': '3.0.0' } }) }))), 'web_ui', 'undecided');
  assert.deepEqual(kit.detected, { options: [], files: ['@sveltejs/kit'] });
  // A Wrangler or Vite config whose name speaks of secrets is never opened.
  const hidden = collectFacts(scratch({ 'wrangler.secrets.toml': '[[r2_buckets]]\nbinding = "B"\n',
    'vite.config.secrets.ts': "import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: {} });\n" }));
  assert.ok(!hidden.stack.infra.some(entry => entry.endsWith('(r2_buckets)')), hidden.stack.infra.join(', '));
  assert.ok(!hidden.verification.test_configs.includes('vite.config.secrets.ts'), hidden.verification.test_configs.join(', '));
  // Declared specs and resolved versions are read for settling but never printed: a spec may be a URL, a path or a
  // tarball, and carry a token.
  for (const convex of ['https://packages.example.com/convex-1.50.0.tgz?token=canary-0630', '1.50.0-canary-0630.tgz', '../canary-0630']) {
    const printed = JSON.stringify(scan(scratch({ 'package.json': json({ name: 'w', dependencies: { convex } }),
      'bun.lock': `{\n  "packages": {\n    "convex": ["convex@${convex}"]\n  }\n}\n` }), CATALOGUE));
    assert.ok(!printed.includes('canary-0630'), convex);
  }
  const read = collectFacts(scratch({ 'package.json': json({ name: 'w', dependencies: { convex: '^1.50.0' } }) })).stack.versions.convex;
  assert.deepEqual([JSON.parse(JSON.stringify(read)), read.declared], [{ projects: [{ where: '.' }] }, ['^1.50.0']]);
  // Facts reloaded from JSON have no specs to settle on: the shift stays awake, and nothing throws.
  assert.equal(versionSettled({ convex: {} }, 'convex', '1.48.0'), false);
  assert.equal(versionSettled({ convex: { resolved: [{ toString: null }], declared: [null] } }, 'convex', '1.48.0'), false);
  const reloaded = JSON.parse(JSON.stringify(collectFacts(scratch({ 'package.json': json({ name: 'w', dependencies: { convex: '^1.50.0' } }),
    'eng.config.yml': 'decisions:\n  data:\n    choice: convex\n    reason: live\n' }))));
  assert.ok(Array.isArray(questions(CATALOGUE, reloaded)));
});

// 0.64.0: stack/agent_surface became a checklist. A record of the old one-pick option is a superseded pick with the
// split spelled out and a revisit from the shift, never drift; the MCP auth and SDK packages wake the area as hints only.
test('0.64.0 agent surface: the old pick migrates without drift, and the MCP packages are hints', () => {
  const pkg = deps => ({ 'package.json': json({ name: 'synthetic-app', dependencies: deps }) });
  const config = record => ({ 'eng.config.yml': `decisions:\n  agent_surface:\n${record}` });
  const old = scan(scratch({ ...pkg({ '@modelcontextprotocol/server': '2.6.0' }), ...config('    choice: cli-json-codemode-mcp\n    reason: "synthetic: cli and mcp"\n') }), CATALOGUE);
  assert.deepEqual(old.superseded, [{ domain: 'stack', area: 'agent_surface', choice: 'cli-json-codemode-mcp', source: 'recorded',
    note: 'recorded cli-json-codemode-mcp is superseded by cli-json-skills, mcp-server-stateless-oauth' }]);
  assert.deepEqual(old.questions.filter(q => q.area === 'agent_surface').map(q => q.kind), ['revisit']);
  const both = scan(scratch({ ...pkg({ '@modelcontextprotocol/server': '2.6.0' }),
    ...config('    choices: [cli-json-skills, mcp-server-stateless-oauth]\n    reason: "synthetic: cli and mcp"\n') }), CATALOGUE);
  assert.deepEqual(both.questions.filter(q => q.area === 'agent_surface'), [], 'the split record is quiet');
  for (const name of ['@modelcontextprotocol/sdk', '@better-auth/mcp', '@better-auth/cimd', '@cloudflare/workers-oauth-provider']) {
    const woke = scan(scratch(pkg({ [name]: '1.0.0' })), CATALOGUE).questions.filter(q => q.area === 'agent_surface');
    assert.deepEqual(woke.map(q => [q.kind, q.detected]), [['undecided', { options: [], files: [name] }]], name);
    const quiet = scan(scratch({ ...pkg({ [name]: '1.0.0' }), ...config('    choice: not-applicable\n    reason: "synthetic: a client only"\n') }), CATALOGUE);
    assert.deepEqual(quiet.questions.filter(q => q.area === 'agent_surface'), [], `${name} never rebuts not-applicable`);
  }
  const printed = JSON.stringify(scan(scratch(pkg({ '@better-auth/mcp': 'https://packages.example.com/mcp-9.9.9-canary.tgz' })), CATALOGUE));
  assert.ok(!printed.includes('canary'), 'a spec is never printed');
});

// 0.65.0 split stack/native_terminal into stack/mobile, stack/desktop and stack/terminal_ui. A record under the old key
// is one drift that names the pick each old option became, never a crash, and the new optional areas stay silent.
test('0.65.0 split: a native_terminal record is drift naming its picks in mobile, desktop and terminal_ui', () => {
  const ask = (record, allPointers = false) => scan(scratch({ 'eng.config.yml': `decisions:\n${record}` }), CATALOGUE, undefined, allPointers);
  const about = result => result.questions.filter(q => ['native_terminal', 'mobile', 'desktop', 'terminal_ui'].includes(q.area));
  const head = 'decisions.native_terminal is not an area in standard/<domain>/<area>.json: 0.65.0 split it into stack/mobile, stack/desktop and stack/terminal_ui';
  const bundled = ask('  native_terminal:\n    choice: electron-expo-effect-cli-opentui\n    reason: "synthetic"\n');
  assert.deepEqual(about(bundled).map(q => [q.domain, q.area, q.kind, q.note]), [['stack', 'native_terminal', 'drift',
    `${head}: record decisions.mobile: expo-react-native, decisions.desktop: electron and decisions.terminal_ui: opentui-effect-cli (from electron-expo-effect-cli-opentui) for each surface the repo has, keeping its reason, and not-applicable for a surface it lacks, then delete decisions.native_terminal`]]);
  const [split] = about(bundled);
  assert.deepEqual([split.retired, split.split_into], [['native_terminal'], ['stack/mobile', 'stack/desktop', 'stack/terminal_ui']]);
  assert.deepEqual(split.options.map(o => o.id), ['mobile', 'desktop', 'terminal_ui'].flatMap(id => CATALOGUE.areas.find(a => a.id === id).options.map(o => o.id)));
  assert.deepEqual(bundled.pointers, [], 'a drift names no pointers by default');
  const all = ask('  native_terminal:\n    choice: rune\n    reason: "synthetic"\n', true).pointers.map(p => `${p.area}/${p.option}`);
  for (const at of ['mobile/nitro-ui', 'desktop/rune', 'terminal_ui/opentui-effect-cli']) assert.ok(all.includes(at), `--all-pointers names ${at}`);
  assert.match(about(ask('  native_terminal:\n    choice: rune\n    reason: "synthetic"\n'))[0].note, /: record decisions\.desktop: rune \(from rune\) for each surface/);
  assert.match(about(ask('  native_terminal:\n    choice: effect-ui-native-opentui\n    reason: "synthetic"\n'))[0].note,
    /: record decisions\.mobile: effect-ui-native and decisions\.terminal_ui: effect-ui-opentui \(from effect-ui-native-opentui\)/);
  const optedOut = ask('  native_terminal:\n    choice: not-applicable\n    reason: "synthetic"\n  desktop:\n    choice: electron\n    reason: "synthetic"\n');
  assert.deepEqual(about(optedOut), [], 'not-applicable carries over to the areas with no record of their own (0.66.0)');
  assert.match(about(ask('  native_terminal:\n    choice: outside-catalogue\n    using: "SyntheticKit"\n    reason: "synthetic"\n'))[0].note,
    /: record choice: outside-catalogue with its using and reason under whichever of decisions\.mobile, decisions\.desktop and decisions\.terminal_ui it covers/);
  for (const malformed of ['  native_terminal: "electron"\n', '  native_terminal:\n    choice: no-such-option\n', '  native_terminal:\n    choices: [rune, 7]\n'])
    assert.equal(about(ask(malformed))[0].kind, 'drift', `never a crash: ${JSON.stringify(malformed)}`);
  assert.match(about(ask('  native_terminal: "electron"\n'))[0].note, /: answer decisions\.mobile, decisions\.desktop and decisions\.terminal_ui, or record not-applicable/);
  const human = eng(scratch({ 'eng.config.yml': 'decisions:\n  native_terminal:\n    choice: rune\n    reason: "synthetic"\n' }), 'scan').stdout;
  assert.match(human, /^ {2}stack\/native_terminal: Which mobile, desktop and terminal UI stacks should this repo use\? .*0\.65\.0 split it into/m);
});
