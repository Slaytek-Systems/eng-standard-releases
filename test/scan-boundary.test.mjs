// eng scan's boundary, checked on an in-memory repo through an audited reader: every call is a read, every file it
// opens is a manifest, config, lockfile, workflow, check-runner file, script, AGENTS.md or git ref, no .env file is ever
// opened (not even one in scripts/), and outside the repo it
// only stats PStack's skill names under HOME. Then the metamorphic laws: changes that carry no decision (source files,
// READMEs, how JSON and YAML are written, directory order, HOME, the clock, dangling or escaping links) leave the facts
// and questions alone, --all-pointers only widens the pointers and --rethink only adds its block.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import YAML from 'yaml';
import { scan, summary, PSTACK_SKILLS } from '../lib/scan.mjs';
import { loadCatalogue } from '../lib/catalogue.mjs';
import { memfs, audited } from './support/memfs.mjs';
import { FIXTURE, ROOT, HOME, ENV_CANARIES } from './support/fixture-repo.mjs';

const TODAY = '2026-12-17';
const CATALOGUE = loadCatalogue();
const run = (spec, { io = memfs(spec), home = HOME, today = TODAY, allPointers = false, rethink = false } = {}) =>
  scan(ROOT, CATALOGUE, io, allPointers, home, today, rethink);
const decisionOf = r => ({ facts: r.facts, questions: r.questions });

const READABLE_NAMES = new Set(['package.json', 'pnpm-workspace.yaml', 'eng.config.yml', 'pyproject.toml', 'requirements.txt',
  'setup.cfg', 'tox.ini', 'ty.toml', '.nvmrc', '.node-version', 'Gemfile', 'Cargo.toml', 'AGENTS.md', '.sops.yaml', '.sops.yml', 'convex.json']);
// 0.63.0 adds, each read as text for one fact: the root lockfiles (a declared package's resolved version), Wrangler
// configs (an R2 binding), the scripts in scripts/ and bin/ (a commit status posted), and Python files in the root,
// scripts/, bin/ and tools/ (a PEP 723 block). A hook config (lefthook, pre-commit) is never opened.
const LOCKFILE_NAMES = new Set(['package-lock.json', 'bun.lock', 'pnpm-lock.yaml', 'yarn.lock']);
// In scripts/ and bin/ only a script format (shell, JS/TS, Python, Ruby) whose name is not hidden; a .py file only when
// its name is not hidden, at the root or in scripts/, bin/ or tools/ (a PEP 723 header). Lockfiles at the root or in a
// project folder of their own. A script, Wrangler or Vite config whose name speaks of secrets is never opened.
const SECRET = /(?:^|[-_.])(?:secrets?|credentials?|creds|tokens?|passw(?:or)?ds?|keys?|env|dotenv)(?:[-_.]|$)/i;
const secretish = rel => SECRET.test(path.posix.basename(rel).replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z])([A-Z][a-z])/g, '$1-$2'));
const readable = rel => !((/^(?:scripts|bin|tools)\//.test(rel) || /^(?:wrangler|vite\.config)\./.test(path.posix.basename(rel)))
  && secretish(rel)) && readable0(rel);
const readable0 = rel => READABLE_NAMES.has(path.posix.basename(rel)) || /^tsconfig[^/]*\.json$/.test(path.posix.basename(rel))
  || /^vite\.config\.[^/]+$/.test(path.posix.basename(rel)) || /^\.github\/workflows\/[^/]+$/.test(rel) || /^\.git(?:\/|$)/.test(rel)
  || LOCKFILE_NAMES.has(path.posix.basename(rel))
  || /^(?:[^/]+\/)*wrangler(?:\.[^./]+)*\.(?:toml|jsonc?)$/.test(rel)
  || /^(?:scripts|bin)\/[^./][^/]*\.(?:sh|bash|zsh|[cm]?js|[cm]?ts|py|rb)$/.test(rel) || /^(?:(?:scripts|bin|tools)\/)?[^./][^/]*\.py$/.test(rel);
const HOME_STATS = new Set(PSTACK_SKILLS.flatMap(skill => ['.codex/skills', '.claude/skills', '.agents/skills', '.cursor/skills']
  .map(root => path.posix.join(HOME, root, skill, 'SKILL.md'))));

const LINKS = {
  [`${ROOT}/docs/away`]: { link: '../../../elsewhere/secret' },
  [`${ROOT}/notes`]: { link: '/etc' },
  [`${ROOT}/src/loop`]: { link: 'loop' },
  [`${ROOT}/skills/outside`]: { link: '/etc' },
  [`${ROOT}/apps/web/.env`]: { link: '../../.env' },
  '/etc/passwd': 'root:x:0:0:canary-etc-value\n',
  '/elsewhere/secret/SKILL.md': 'canary-elsewhere-value\n',
};

test('scan only reads: allowlisted files in the repo, PStack skill stats under HOME, never a .env file or a write', () => {
  const { io, log } = audited(memfs({ ...FIXTURE, ...LINKS }));
  const result = run(null, { io, rethink: true, allPointers: true });
  assert.ok(log.length > 0);
  for (const [method, p] of log) {
    if (p.startsWith(`${HOME}/`)) {
      assert.equal(method, 'statSync', `${method} ${p}`);
      assert.ok(HOME_STATS.has(p), `HOME read outside the PStack skill names: ${p}`);
      continue;
    }
    assert.ok(p === ROOT || p.startsWith(`${ROOT}/`), `read outside the repo: ${method} ${p}`);
    const rel = path.posix.relative(ROOT, p);
    if (method !== 'readFileSync') continue;
    assert.doesNotMatch(path.posix.basename(rel), /^\.env/, `opened ${p}`);
    assert.ok(readable(rel), `read a file outside the allowlist: ${p}`);
  }
  const opened = log.filter(([method]) => method === 'readFileSync').map(([, p]) => p);
  assert.ok(opened.includes(`${ROOT}/eng.config.yml`) && opened.includes(`${ROOT}/.github/workflows/release.yml`));
  assert.ok(!opened.some(p => /\/\.env/.test(p)), 'an env file was opened');
  const text = JSON.stringify(result);
  for (const canary of [...ENV_CANARIES, 'canary-etc-value', 'canary-elsewhere-value']) assert.ok(!text.includes(canary), canary);
  // The env files are named, never read: names prove they exist, contents stay on disk.
  assert.ok(result.facts.stack.env_files.includes('.env'));
});

test('.npmrc is opened only for pnpm\'s lockfile settings, beside a pnpm-lock.yaml, and nothing in it is printed', () => {
  const rc = '//registry.example.com/:_authToken=canary-npm-token\n_auth = "canary-npm-auth"\nlockfile-dir=canary-npm-dir\n';
  const scanned = files => {
    const { io, log } = audited(memfs(Object.fromEntries(Object.entries(files).map(([name, text]) => [`${ROOT}/${name}`, text]))));
    const result = run(null, { io });
    return { text: JSON.stringify(result) + summary(result, ROOT), opened: log.filter(([method, p]) => method === 'readFileSync' && p.endsWith('.npmrc')).map(([, p]) => path.posix.relative(ROOT, p)) };
  };
  const manifest = '{"name":"solo","dependencies":{"vite":"^7.0.0"}}', lock = "lockfileVersion: '9.0'\n";
  const beside = scanned({ 'package.json': manifest, '.npmrc': rc, 'pnpm-lock.yaml': lock, 'apps/web/.npmrc': rc });
  assert.deepEqual(beside.opened, ['.npmrc'], 'read once, and not in a folder with no pnpm lockfile');
  assert.ok(!beside.text.includes('canary-'), 'no .npmrc value reaches the output');
  assert.deepEqual(scanned({ 'package.json': manifest, '.npmrc': rc, 'package-lock.json': '{}' }).opened, []);
});

test('a convex.json functions path that leaves the repo, directly or through a link, is named and never probed', () => {
  const spec = { ...FIXTURE,
    [`${ROOT}/convex.json`]: '{"functions": "../../outside/convex/"}',
    [`${ROOT}/packages/backend/convex.json`]: '{"functions": "fns/"}',
    [`${ROOT}/packages/backend/fns`]: { link: '/etc' },
    '/etc/crons.ts': 'canary-etc-crons\n', '/outside/convex/crons.ts': 'canary-outside-crons\n' };
  const { io, log } = audited(memfs(spec));
  const result = run(null, { io });
  for (const [method, p] of log) {
    if (p.startsWith(`${HOME}/`)) continue;
    assert.ok(p === ROOT || p.startsWith(`${ROOT}/`), `read outside the repo: ${method} ${p}`);
    if (p.startsWith(`${ROOT}/packages/backend/fns/`)) assert.fail(`probed through a link that leaves the repo: ${method} ${p}`);
  }
  assert.deepEqual(result.facts.repo.layout.convex_functions, ['../../outside/convex/']);
  assert.deepEqual(result.facts.repo.layout.convex_unresolved, ['packages/backend/fns/']);
  assert.ok(!JSON.stringify(result).includes('canary-'), 'no outside file was read');
});

test('the audited reader refuses every write, so a scan that wrote would fail loudly', () => {
  const { io } = audited(memfs(FIXTURE));
  for (const method of ['writeFileSync', 'appendFileSync', 'mkdirSync', 'rmSync', 'unlinkSync', 'renameSync', 'openSync', 'symlinkSync', 'copyFileSync'])
    assert.throws(() => io[method], /only reads are allowed/, method);
  assert.throws(() => { io.readFileSync = () => ''; }, /tried to set/);
});

// The folders the extra files sit in: a layout folder is a fact (verification/boundaries), so each base holds them empty
// and only the files inside are new.
const FOLDERS = { [`${ROOT}/src/deep/nested`]: { dir: true }, [`${ROOT}/apps/web/src`]: { dir: true }, [`${ROOT}/docs`]: { dir: true } };

test('source files and READMEs change no fact or question', () => {
  const base = decisionOf(run({ ...FIXTURE, ...FOLDERS }));
  const extra = {
    [`${ROOT}/src/index.ts`]: 'import Stripe from "stripe"; export const x = 1;\n',
    [`${ROOT}/src/deep/nested/a.ts`]: 'export const varlock = "varlock run";\n',
    [`${ROOT}/apps/web/src/page.ts`]: 'export default 1\n',
    [`${ROOT}/README.md`]: '# App\n\nUses Convex, Next and Trivy.\n',
    [`${ROOT}/docs/README.md`]: '# Docs\n',
    [`${ROOT}/apps/web/README.md`]: '# Web\n',
  };
  assert.deepEqual(decisionOf(run({ ...FIXTURE, ...extra })), base);
});

test('re-serialised JSON and YAML change no fact or question', () => {
  const base = decisionOf(run(FIXTURE));
  const reverseKeys = value => Array.isArray(value) ? value.map(reverseKeys) : value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reverseKeys(v)])) : value;
  const spec = { ...FIXTURE };
  for (const [p, text] of Object.entries(FIXTURE)) {
    if (typeof text !== 'string') continue;
    if (p.endsWith('.json')) spec[p] = `${JSON.stringify(reverseKeys(JSON.parse(text)), null, 4)}\n`;
    else if (/\.ya?ml$/.test(p) && !p.endsWith('pnpm-lock.yaml'))
      spec[p] = YAML.stringify(YAML.parse(text), { defaultStringType: 'QUOTE_DOUBLE', defaultKeyType: 'PLAIN', collectionStyle: 'flow' });
  }
  assert.notDeepEqual(spec, FIXTURE);
  assert.deepEqual(decisionOf(run(spec)), base);
});

test('directory listing order changes no fact or question', () => {
  const base = decisionOf(run(FIXTURE));
  const fs = memfs(FIXTURE);
  const reversed = { ...fs, readdirSync: (p, options) => fs.readdirSync(p, options).reverse() };
  assert.deepEqual(decisionOf(run(null, { io: reversed })), base);
});

test('HOME and the clock reach only machine, recheck_due and rethink, never a fact, question or pointer', () => {
  const base = run(FIXTURE);
  for (const home of ['/home/other', '/nonexistent', '', HOME]) {
    const other = run(FIXTURE, { home });
    assert.deepEqual({ ...other, machine: null }, { ...base, machine: null }, home);
  }
  assert.notDeepEqual(run(FIXTURE, { home: '/home/other' }).machine, base.machine);
  for (const today of [null, '2020-01-01', '2025-01-01', '2025-07-03', '2025-07-04', TODAY, '2099-06-30', 'not-a-day']) {
    const other = run(FIXTURE, { today, rethink: true });
    assert.deepEqual(decisionOf(other), decisionOf(base), String(today));
    assert.deepEqual(other.pointers, base.pointers);
  }
  assert.equal(run(FIXTURE, { today: '2025-07-02' }).recheck_due.length, 0);
  assert.equal(run(FIXTURE, { today: '2025-07-03' }).recheck_due.length, 1);
});

test('dangling, looping and escaping links change no fact or question and are never followed out of the repo', () => {
  const base = decisionOf(run({ ...FIXTURE, ...FOLDERS }));
  assert.deepEqual(decisionOf(run({ ...FIXTURE, ...FOLDERS, ...LINKS })), base);
});

test('--all-pointers only widens the pointers; --rethink only adds its block', () => {
  const plain = run(FIXTURE);
  const wide = run(FIXTURE, { allPointers: true });
  const key = p => `${p.domain}/${p.area}/${p.option}`;
  const narrow = new Set(plain.pointers.map(key));
  assert.ok(wide.pointers.length > plain.pointers.length);
  for (const k of narrow) assert.ok(wide.pointers.some(p => key(p) === k), k);
  assert.deepEqual({ ...wide, pointers: null }, { ...plain, pointers: null });
  const rethought = run(FIXTURE, { rethink: true });
  const { rethink, ...rest } = rethought;
  assert.ok(rethink && typeof rethink === 'object');
  assert.deepEqual(rest, plain);
});
