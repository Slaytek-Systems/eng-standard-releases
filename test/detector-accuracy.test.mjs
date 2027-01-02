// 0.73.1: what the detectors got wrong in six repos that used eng daily. Each case failed on 0.73.0. Every repo here is
// synthetic and in memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCatalogue } from '../lib/catalogue.mjs';
import { scan, summary } from '../lib/scan.mjs';
import { memfs } from './support/memfs.mjs';

const CATALOGUE = loadCatalogue();
const json = value => JSON.stringify(value);
const pkg = extra => json({ name: 'synthetic', ...extra });
const run = (files, at = '') => scan(`/r${at}`, CATALOGUE, memfs({ '/r': { dir: true },
  ...Object.fromEntries(Object.entries(files).map(([name, entry]) => [`/r/${name}`, entry])) }));
const asked = (files, area) => run(files).questions.find(q => q.area === area);
const workflow = (steps, on = 'pull_request') => json({ on, jobs: { t: { 'runs-on': 'ubuntu-latest', steps } } });
const SHA = 'a'.repeat(40);
const GIT = { '.git': { dir: true }, '.git/HEAD': 'ref: refs/heads/main\n', '.git/refs/heads/main': SHA, '.git/refs/remotes/origin/main': SHA };

test('TypeScript 7 under an alias beside 6 raises no upgrade lead; 6 alone still does', () => {
  const entry = version => ({ version, resolved: `https://registry.npmjs.org/typescript/-/typescript-${version}.tgz` });
  const gains = extra => run({ 'package.json': pkg({ devDependencies: { typescript: '^6.0.3', ...(extra ? { '@typescript/native': 'npm:typescript@7.0.2' } : {}) } }),
    'package-lock.json': json({ lockfileVersion: 3, packages: { 'node_modules/typescript': entry('6.0.3'),
      ...(extra ? { 'node_modules/@typescript/native': { name: 'typescript', ...entry('7.0.2') } } : {}) } }) }).leverage.gains.map(gain => gain.package);
  assert.deepEqual([gains(false), gains(true)], [['typescript'], []]);
});

test('ai in devDependencies alone wakes nothing; in dependencies it does', () => {
  assert.equal(asked({ 'package.json': pkg({ devDependencies: { ai: '7.0.0' } }) }, 'ai_llm'), undefined);
  assert.deepEqual(asked({ 'package.json': pkg({ dependencies: { ai: '7.0.0' } }) }, 'ai_llm').detected.files, ['ai']);
});

test('a static tool behind a program of the repo reads as run, and its test file, a mention or another tool does not', () => {
  const unwired = lint => run({ 'package.json': pkg({ scripts: { lint }, devDependencies: { fallow: '4.2.0' } }) }).facts.verification.static_unwired;
  for (const script of ['node scripts/fallow-ratchet.mjs', 'bun scripts/check.ts fallow', './scripts/fallow.sh', 'CI=1 node scripts/fallow-ratchet.mjs --base main'])
    assert.deepEqual(unwired(script), [], script);
  for (const script of ['node --test scripts/fallow-ratchet.test.mjs', 'echo fallow', 'echo scripts/fallow.sh', 'node scripts/check.mjs', 'node scripts/fallowed.mjs'])
    assert.deepEqual(unwired(script), ['fallow'], script);
});

test('a skill linked into a second folder is listed once, and a model inside a dot skill folder is found', () => {
  const facts = run({ '.codex/skills/verify-shop/SKILL.md': '# x\n', '.codex/skills/verify-shop/model/Shop.tla': '', '.claude/skills': { dir: true },
    '.claude/skills/verify-shop': { link: '../../.codex/skills/verify-shop' } }).facts.verification;
  assert.deepEqual([facts.repo_verify_skills, facts.tla_files], [['.codex/skills/verify-shop/'], ['.codex/skills/verify-shop/model/Shop.tla']]);
});

test('osv-scanner in a workflow shows its option while the area is undecided, by action or by command', () => {
  for (const step of [{ uses: `google/osv-scanner-action/osv-scanner-action@${SHA}` }, { run: 'osv-scanner scan -r .' }, { run: './bin/osv-scanner --lockfile=bun.lock' },
    { run: 'dir=$(mktemp -d)\nchmod +x "$dir/osv-scanner"\nbash scripts/osv-gate.sh "$dir/osv-scanner"\n' }])
    assert.deepEqual(asked({ 'package.json': pkg(), '.github/workflows/ci.yml': workflow([step]) }, 'supply_chain').detected.options, ['osv-scanner'], json(step));
  for (const step of [{ run: 'echo osv-scanner' }, { run: 'chmod +x "$dir/osv-scanner"' }, { if: false, run: 'osv-scanner scan -r .' }])
    assert.equal(asked({ 'package.json': pkg(), '.github/workflows/ci.yml': workflow([step]) }, 'supply_chain').detected ?? null, null, json(step));
});

test('an MCP server beside an OAuth package shows the remote server option; either alone stays a file hint', () => {
  const options = (...names) => asked({ 'package.json': pkg({ dependencies: Object.fromEntries(names.map(name => [name, '1.0.0'])) }) }, 'agent_surface').detected.options;
  assert.deepEqual(options('@modelcontextprotocol/server', '@better-auth/mcp'), ['mcp-server-stateless-oauth']);
  assert.deepEqual([options('@modelcontextprotocol/server'), options('@better-auth/mcp')], [[], []]);
});

test('Azure Functions and a Microsoft sign-in library wake the public edge area', () => {
  for (const name of ['@azure/functions', '@azure/msal-browser', '@azure/msal-react'])
    assert.deepEqual(asked({ 'package.json': pkg({ dependencies: { [name]: '4.0.0' } }) }, 'edge_and_abuse').detected.files, [name]);
  assert.equal(asked({ 'package.json': pkg({ dependencies: { '@azure/storage-blob': '12.0.0' } }) }, 'edge_and_abuse'), undefined);
});

test('a project with its own lockfile wakes an undecided area as a hint naming its folder, and a fixture never does', () => {
  const nested = dir => ({ 'package.json': pkg(), [`${dir}/package.json`]: pkg({ dependencies: { 'better-auth': '1.7.32' }, devDependencies: { ai: '7.0.0' } }), [`${dir}/bun.lock`]: '{}' });
  assert.deepEqual(asked(nested('packages/engine'), 'auth').detected, { options: [], files: ['packages/engine: better-auth'] });
  assert.equal(asked(nested('packages/engine'), 'ai_llm'), undefined, 'a devDependency alone, as at the root');
  assert.equal(asked(nested('tests/fixtures/app'), 'auth').detected ?? null, null);
});

test('a scheduled workflow that names no verification is listed beside "none"', () => {
  const view = files => summary(run(files), '/r');
  assert.match(view({ '.github/workflows/drift.yml': workflow([{ run: 'date' }], { schedule: [{ cron: '0 2 * * *' }] }) }), /; scheduled verification none \(other scheduled workflows: drift\.yml\)$/m);
  assert.match(view({ '.github/workflows/ci.yml': workflow([{ run: 'date' }]) }), /; scheduled verification none$/m);
});

test('a subfolder scan takes the trunk, workflows and skills from the git root, says so, and a folder with its own keeps its own', () => {
  const repo = { ...GIT, '.agents/skills/verify-shop/SKILL.md': '# x\n', '.github/workflows/ci.yml': workflow([{ run: 'bun test' }]), 'v2/package.json': pkg() };
  const sub = run(repo, '/v2'), { repo: at, delivery, verification } = sub.facts;
  assert.deepEqual([at.git.trunk, at.git_root, at.from_git_root, delivery.workflows.map(w => w.file), delivery.pr_gate, verification.repo_verify_skills],
    ['origin/main', '..', ['workflows', 'skill folders'], ['ci.yml'], true, ['.agents/skills/verify-shop/']]);
  assert.deepEqual(verification.test_configs, [], 'a root command names no test runner of the subfolder');
  assert.match(summary(sub, '/r/v2'), /^subfolder: trunk, workflows, skill folders read from the git root at \.\.; everything else is this folder alone$/m);
  const root = run(repo);
  assert.ok(!('git_root' in root.facts.repo) && !summary(root, '/r').includes('subfolder:'));
  const own = run({ ...repo, 'v2/skills/verify-two/SKILL.md': '# x\n', 'v2/.github/workflows/two.yml': workflow([]) }, '/v2').facts;
  assert.deepEqual([own.repo.from_git_root, own.delivery.workflows.map(w => w.file), own.verification.repo_verify_skills], [[], ['two.yml'], ['skills/verify-two/']]);
});

test('a subfolder with its own eng.config.yml takes only the trunk, so its record cannot drift on the repo; a stray .git is no repo', () => {
  const files = { ...GIT, '.github/workflows/ci.yml': json({ on: 'push', jobs: { t: { 'runs-on': 'blacksmith-4vcpu-ubuntu-2404', steps: [] } } }), 'v2/package.json': pkg(),
    'v2/eng.config.yml': json({ decisions: { ci_runners: { choice: 'github-hosted', reason: 'synthetic' } } }) };
  const sub = run(files, '/v2');
  assert.deepEqual([sub.facts.repo.git.trunk, sub.facts.repo.from_git_root, sub.questions.filter(q => q.kind === 'drift')], ['origin/main', [], []]);
  const stray = run({ '.git': { dir: true }, '.github/workflows/ci.yml': workflow([]), 'v2/package.json': pkg() }, '/v2').facts;
  assert.deepEqual([stray.repo.git, stray.repo.git_root, stray.delivery.workflows], [null, undefined, []]);
});
