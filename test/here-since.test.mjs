// eng catalogue --traps --here and eng scan --since: one cuts a repo's trap list to what its files install and counts
// the cut, the other prints only what changed since a saved scan. Neither may hide a thing it cannot rule out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../lib/cli.mjs';
import { compareVersions, loadCatalogue, parseDomain } from '../lib/catalogue.mjs';
import { memfs } from './support/memfs.mjs';

const CATALOGUE = loadCatalogue();
const disk = files => memfs({ '/repo': { dir: true }, ...Object.fromEntries(Object.entries(files).map(([name, text]) => [`/repo/${name}`, typeof text === 'string' ? text : JSON.stringify(text)])) });
function eng(files, ...argv) {
  const out = [], err = [];
  const code = main(argv, { cwd: '/repo', home: '/home/none', now: new Date(2027, 0, 2), io: disk(files), out: text => out.push(text), err: text => err.push(text) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const ok = (files, ...argv) => { const r = eng(files, ...argv); assert.equal(r.code, 0, r.err); return r.out; };
const npm = versions => ({ 'package.json': { dependencies: Object.fromEntries(Object.keys(versions).map(name => [name, '*'])) },
  'package-lock.json': { lockfileVersion: 3, packages: Object.fromEntries(Object.entries(versions).map(([name, version]) => [`node_modules/${name}`, { version }])) } });
const here = (files, ...targets) => JSON.parse(ok(files, 'catalogue', ...targets, '--traps', '--here', '--json'));
const AUTH = 'stack/auth/better-auth', PNPM = 'stack/package_manager/pnpm-viteplus';
const optionAt = target => { const [, area, id] = target.split('/'); return CATALOGUE.areas.find(a => a.id === area).options.find(o => o.id === id); };

test('--here drops an advisory and its trap once the fix is installed, keeps them on an affected version, and counts the cut', () => {
  const old = here(npm({ 'better-auth': '1.7.6' }), AUTH).options[0], fixed = here(npm({ 'better-auth': '1.7.32' }), AUTH);
  const about = (entry, id) => [entry.traps.some(text => text.includes(id)), entry.advisories.some(row => row.id === id)];
  assert.deepEqual(about(old, 'GHSA-965c-763c-88jm'), [true, true]);
  assert.deepEqual(about(fixed.options[0], 'GHSA-965c-763c-88jm'), [false, false]);
  assert.deepEqual(fixed.options[0].advisories, []);
  const full = optionAt(AUTH);
  assert.equal(fixed.left_out.advisories, full.advisories.length);
  assert.equal(fixed.left_out.traps, full.how.traps.length - fixed.options[0].traps.length);
  assert.match(ok(npm({ 'better-auth': '1.7.32' }), 'catalogue', AUTH, '--traps', '--here'), /\nleft out by --here: \d+ advisories and \d+ traps about a package or version this repo's files do not install\. .*drop --here to see all\.$/);
  // A trap with no applies entry always prints, and so does one whose clean-up outlives the upgrade.
  const named = (full.how.applies ?? []).map(entry => entry.trap);
  for (const text of full.how.traps.filter(t => !named.some(words => t.includes(words)))) assert.ok(fixed.options[0].traps.includes(text));
  const kept = fixed.options[0].traps;
  assert.ok(kept.some(text => text.includes('clear every saved number whose `phoneNumberVerified` is not true')));
  assert.ok(!kept.some(text => text.includes('GHSA-q747-mqgr-4gh7')));
  // An expo app keeps the trap that tells it to rotate its secret, whatever version it runs now.
  assert.ok(here(npm({ 'better-auth': '1.7.32', '@better-auth/expo': '1.7.32' }), AUTH).options[0].traps.some(text => text.includes('rotate the application secret')));
});

test('--here drops a Node.js or Bun trap only when every version the files state rules it out', () => {
  const NODE = 'stack/language/typescript-effect', BUN = 'stack/package_manager/bun';
  const node = files => here({ 'package.json': {}, ...files }, NODE).options[0].traps.some(text => text.includes('CVE-2026-143945'));
  const engines = range => ({ 'package.json': { engines: { node: range } } });
  const ci = line => ({ '.github/workflows/ci.yml': `on: push\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/setup-node@v6\n        with:\n          ${line}\n` });
  for (const range of ['>=24.8.0 <25', '^22.23.4 || ^24.22.1', '24', '24.x', '~24.1', '>=26.15.1 <27', '<26', '<=25']) assert.equal(node(engines(range)), false, range);
  for (const range of ['>=22.18.0', '26', '^26.1.0', '>=20', '*', 'lts/*', '22 - 26', '>24', '<=26', '^22 || >=24', '26.15.1-rc.1', '']) assert.equal(node(engines(range)), true, range);
  assert.equal(node({}), true);
  const pinned = engines('^24.1.0');
  for (const [files, kept] of [[{ '.nvmrc': 'v24.1.0\n' }, false], [{ '.nvmrc': 'lts/*' }, true], [{ '.node-version': '26.1.0' }, true], [{ '.tool-versions': 'nodejs 24.1.0 26.2.0\n' }, true], [{ '.tool-versions': 'nodejs 24.1.0 # ok\n' }, false],
    [{ 'mise.toml': '[tools]\nnode = "24"\n' }, false], [{ 'mise.toml': '[tools]\nnode = ["24", "26"]\n' }, true], [{ 'api/Dockerfile': 'FROM --platform=linux/amd64 node:24-slim AS base\nFROM base\n' }, false],
    [{ 'api/Dockerfile': 'FROM docker.io/library/node:26.3-alpine\n' }, true], [{ 'api/Dockerfile': 'FROM node@sha256:abc\n' }, true], [{ 'api/Dockerfile': 'FROM node:${V}\n' }, true], [{ 'api/package.json': { engines: { node: '>=18' } } }, true],
    [ci("node-version: '24' # LTS"), false], [ci('node-version: ${{ matrix.node }}'), true], [ci('node-version: [24, 26]'), true], [ci('node-version-file: .nvmrc'), false]]) assert.equal(node({ ...pinned, ...files }), kept, JSON.stringify(files));
  const bun = (version, files = {}) => here({ 'package.json': { packageManager: `bun@${version}` }, 'bun.lock': '{ "packages": {} }', ...files }, BUN).options[0];
  const old = bun('1.4.3'), now = bun('1.4.5');
  assert.equal(old.advisories.length, optionAt(BUN).advisories.length);
  assert.deepEqual(now.advisories, []);
  assert.deepEqual([old, now].map(entry => entry.traps.some(text => text.startsWith('Never run Bun older'))), [true, false]);
  assert.ok(now.traps.some(text => text.startsWith('Upgrading Bun does not fix a program it already built')));
  assert.ok(bun('1.4.5', { Dockerfile: 'FROM oven/bun:1.4.3-slim AS bun\n' }).advisories.length);
  assert.ok(bun('1.4.5', ci('bun-version: latest')).advisories.length);
  assert.ok(bun('1.4.5', { '.bun-version': '1.4.2' }).advisories.length);
  assert.deepEqual([bun('^1.5.0').advisories.length, bun('1').advisories.length > 0], [0, true]);
});

test('in a subfolder, the version the git root states counts too', () => {
  const out = [], files = { '/r/.git': { dir: true }, '/r/.git/HEAD': 'ref: refs/heads/main\n', '/r/.nvmrc': '26.1.0', '/r/app/package.json': JSON.stringify({ engines: { node: '^24.1.0' } }) };
  const run = io => { out.length = 0; assert.equal(main(['catalogue', 'stack/language/typescript-effect', '--traps', '--here'], { cwd: '/r/app', home: '/home/none', now: new Date(2027, 0, 2), io, out: text => out.push(text), err: text => out.push(text) }), 0, out.join()); return out.join('\n').includes('CVE-2026-143945'); };
  assert.equal(run(memfs(files)), true);
  assert.equal(run(memfs({ ...files, '/r/.nvmrc': '24.1.0' })), false);
});

test('--here keeps a trap about another tool only where the repo has that tool', () => {
  const has = (files, words) => here(files, AUTH).options[0].traps.some(text => text.includes(words));
  assert.equal(has(npm({ 'better-auth': '1.7.32', 'drizzle-orm': '0.45.0' }), 'Drizzle relations v1'), true);
  assert.equal(has(npm({ 'better-auth': '1.7.32' }), 'Drizzle relations v1'), false);
  assert.equal(has(npm({ 'better-auth': '1.7.32', convex: '1.48.0' }), 'On Convex'), true);
});

test('--here keeps whatever it cannot rule out: no lockfile, a binary one, a declared package with no version, a package manager with none stated', () => {
  const full = optionAt(AUTH), whole = files => { const doc = here(files, AUTH); assert.deepEqual([doc.options[0].traps, doc.options[0].advisories], [full.how.traps, full.advisories]); };
  whole({});
  whole({ 'package.json': { dependencies: { 'better-auth': '^1.7.32' } } });
  whole({ 'package.json': { dependencies: { 'better-auth': '^1.7.32' } }, 'bun.lockb': 'binary' });
  const unread = here({ ...npm({ vite: '8.3.7' }), 'package.json': { dependencies: { vite: '*', 'better-auth': '^1.7.32' } } }, AUTH).options[0];
  assert.deepEqual(unread.advisories, full.advisories.filter(row => row.package === 'better-auth'));
  const lock = "lockfileVersion: '9.0'\n\npackages:\n\n  'vite@8.3.7':\n    resolution: {integrity: sha512-x}\n";
  const ids = files => here(files, PNPM).options[0].advisories.filter(row => row.package === 'pnpm').length;
  assert.equal(ids({ 'package.json': {}, 'pnpm-lock.yaml': lock }), optionAt(PNPM).advisories.filter(row => row.package === 'pnpm').length);
  assert.equal(ids({ 'package.json': { packageManager: 'pnpm@12.31.0' }, 'pnpm-lock.yaml': lock }), 0);
  const BUN = 'stack/package_manager/bun';
  assert.equal(here({ 'package.json': {}, 'bun.lock': '{ "packages": {} }' }, BUN).options[0].advisories.length, optionAt(BUN).advisories.length);
});

test('--here names an option for another stack, says when an option has nothing left, and never changes plain --traps', () => {
  const bun = { 'package.json': { packageManager: 'bun@1.5.0' }, 'bun.lock': '{\n  "packages": {}\n}' };
  const doc = here(bun, 'security/supply_chain/pnpm-supply-chain-defaults', 'security/supply_chain/bun-supply-chain-defaults');
  assert.deepEqual(doc.options.map(entry => entry.id), ['bun-supply-chain-defaults']);
  assert.deepEqual(doc.left_out.options, ['security/supply_chain/pnpm-supply-chain-defaults']);
  assert.deepEqual(here({ 'pyproject.toml': '[project]\nname = "x"\n' }, AUTH).left_out.options, [AUTH].filter(() => optionAt(AUTH).applies_to));
  assert.match(ok(bun, 'catalogue', 'stack/language/typescript-effect', '--traps', '--here'), /\nleft out by --here: nothing\.$/);
  const clean = npm({ 'better-auth': '1.7.32' });
  assert.equal(ok(clean, 'catalogue', AUTH, '--traps'), ok({}, 'catalogue', AUTH, '--traps'));
  for (const argv of [['catalogue', AUTH, '--here'], ['catalogue', AUTH, '--guide', '--here'], ['catalogue', '--here'], ['catalogue', '--traps'], ['catalogue', '--guide', '--here']]) assert.equal(eng({}, ...argv).code, 2, argv.join(' '));
  assert.match(ok(clean, 'catalogue', AUTH, '--guide', '--traps', '--here'), /^eng catalogue --guide --traps --here: 1 options\.$/m);
});

test('applies: every advisory a tied trap names is in its rows or is about a package the trap is tied to, and an unclear entry fails to load', () => {
  for (const area of CATALOGUE.areas) for (const option of area.options) for (const entry of option.how?.applies ?? []) {
    const text = option.how.traps.find(trap => trap.includes(entry.trap)), named = text.match(/GHSA(?:-[a-z0-9]{4}){3}/g) ?? [];
    for (const id of named) assert.ok(entry.to.some(row => row.advisory === id || (row.package && !row.fixed)), `${option.id}: ${id}`);
  }
  const load = (applies, advisories) => () => parseDomain({ version: 1, domain: 'stack', areas: { a: { question: 'Which?', options: [{ id: 'x', name: 'X', state: 'default', when: 'Always.', why: 'So.',
    how: { contract: 'Wire it.', traps: ['One is here.', 'Two is here.'], applies, verified_on: '2027-01-02' }, ...(advisories ? { advisories } : {}), signal: { source: 's' }, pointers: { docs: 'https://example.com/' }, recheck_when: 'Later.' }] } } }, 'stack');
  const to = [{ package: 'x' }];
  load([{ trap: 'One', to }])();
  load([{ trap: 'One', to: [{ package: 'x', introduced: '1.0.0', fixed: '1.2.0' }] }])();
  for (const [applies, why] of [[[], /non-empty list/], [[{ trap: 'here', to }], /exactly one trap/], [[{ trap: 'Three', to }], /exactly one trap/], [[{ trap: 'One', to }, { trap: 'One is', to }], /second time/],
    [[{ trap: 'One', to: [] }], /non-empty list/], [[{ trap: 'One', to: [{ advisory: 'GHSA-965c-763c-88jm' }] }], /not in this option's advisories/], [[{ trap: 'One', to: [{ package: 'x', introduced: '1.0.0' }] }], /is not \{advisory\}/],
    [[{ trap: 'One', to: [{ package: 'x', introduced: '2.0.0', fixed: '1.0.0' }] }], /not below fixed/], [[{ trap: 'One', to: [{ package: 'x', fixed: '1.0' }] }], /full versions/]]) assert.throws(load(applies), why);
  assert.equal(compareVersions('1.8.0-beta.13', '1.8.0-beta.14') < 0, true);
});

test('a Bun repo is offered Bun supply-chain settings and not pnpm\'s, a pnpm repo the reverse, and npm or no manager still sees the pnpm default', () => {
  const offered = files => JSON.parse(ok(files, 'scan', '--json')).questions.find(q => q.area === 'supply_chain').options.map(option => option.id).filter(id => /^(?:bun|pnpm)-/.test(id));
  const pkg = { dependencies: { react: '19.0.0' } };
  assert.deepEqual(offered({ 'package.json': pkg, 'bun.lock': '{}' }), ['bun-supply-chain-defaults']);
  assert.deepEqual(offered({ 'package.json': { ...pkg, packageManager: 'bun@1.5.0' } }), ['bun-supply-chain-defaults']);
  assert.deepEqual(offered({ 'package.json': pkg, 'pnpm-lock.yaml': '' }), ['pnpm-supply-chain-defaults']);
  assert.deepEqual(offered({ 'package.json': pkg, 'package-lock.json': {} }), ['pnpm-supply-chain-defaults']);
  assert.deepEqual(offered({ 'package.json': pkg }), ['pnpm-supply-chain-defaults', 'bun-supply-chain-defaults']);
  // All three settings name the option, whichever audit tool runs beside them; two of the three do not, nor does a record.
  const ci = run => ({ '.github/workflows/ci.yml': JSON.stringify({ on: 'push', jobs: { t: { 'runs-on': 'ubuntu-latest', steps: [{ run }] } } }) });
  const set = { 'package.json': { ...pkg, trustedDependencies: [] }, 'bun.lock': '{}', 'bunfig.toml': '[install]\nminimumReleaseAge = 259200 # 3 days\n', ...ci('bun install --frozen-lockfile && osv-scanner scan -r .') };
  const detected = files => JSON.parse(ok(files, 'scan', '--json')).questions.find(q => q.area === 'supply_chain')?.detected?.options ?? [];
  assert.deepEqual(detected(set).sort(), ['bun-supply-chain-defaults', 'osv-scanner']);
  for (const run of ['bun ci', 'bash scripts/with-tools.sh bun install --frozen-lockfile']) assert.ok(detected({ ...set, ...ci(run) }).includes('bun-supply-chain-defaults'), run);
  for (const less of [{ 'package.json': pkg }, { 'bunfig.toml': '[install]\n# minimumReleaseAge = 1\n' }, { 'bunfig.toml': '[test]\nminimumReleaseAge = 1\n' }, ci('bun install'), ci('echo bun ci'), ci('bash -c "true" bun ci')]) assert.ok(!detected({ ...set, ...less }).includes('bun-supply-chain-defaults'), JSON.stringify(less));
  const recorded = { ...set, 'eng.config.yml': JSON.stringify({ decisions: { supply_chain: { choices: ['osv-scanner'], reason: 'synthetic' } } }) };
  assert.ok(!JSON.parse(ok(recorded, 'scan', '--json')).questions.some(q => q.area === 'supply_chain'));
  assert.deepEqual(offered({ 'package.json': pkg, 'bun.lock': '{}', 'pnpm-lock.yaml': '' }), ['pnpm-supply-chain-defaults', 'bun-supply-chain-defaults']);
  const text = ok({ 'package.json': pkg, 'bun.lock': '{}' }, 'scan', '--context');
  assert.match(text, /proven: bun-supply-chain-defaults/);
  assert.doesNotMatch(text, /pnpm-supply-chain-defaults/);
});

test('eng scan --since prints what was added, changed and removed since a saved --context --json, and nothing for the same repo', () => {
  const before = npm({ 'better-auth': '1.7.6' }), saved = ok(before, 'scan', '--context', '--json');
  const same = ok({ ...before, 'old.json': saved }, 'scan', '--since', 'old.json');
  assert.match(same, /^since old\.json: 0 changes\.$/m);
  const after = { ...npm({ 'better-auth': '1.7.32' }), 'eng.config.yml': JSON.stringify({ decisions: { language: { choice: 'typescript-effect', reason: 'synthetic' } } }), 'old.json': saved };
  const text = ok(after, 'scan', '--since', 'old.json');
  assert.match(text, /^ {2}- better-auth 1\.7\.6 \(package-lock\.json\): GHSA-965c-763c-88jm, critical, fixed in 1\.7\.7$/m);
  assert.match(text, /^ {2}- undecided stack\/language: /m);
  assert.match(text, /^ {2}~ repo: .*\n {4}was: repo: /m);
  const doc = JSON.parse(ok(after, 'scan', '--since', 'old.json', '--json'));
  assert.deepEqual(new Set(doc.changes.map(c => c.change)), new Set(['removed', 'changed', 'added'].filter(kind => doc.changes.some(c => c.change === kind))));
  assert.match(text, new RegExp(`^since old\\.json: ${doc.changes.length} changes\\.$`, 'm'));
  // The reverse trip mirrors it: what went comes back.
  const back = JSON.parse(ok({ ...before, 'old.json': ok(after, 'scan', '--context', '--json') }, 'scan', '--since', 'old.json', '--json'));
  const flip = { added: 'removed', removed: 'added', changed: 'changed' }, sorted = list => list.map(([a, b]) => `${a} ${b}`).sort();
  assert.deepEqual(sorted(back.changes.map(c => [flip[c.change], c.change === 'changed' ? c.was : c.text])), sorted(doc.changes.map(c => [c.change, c.text])));
});

test('--since ignores the calendar and the commit, names another folder or release, and refuses a file it cannot compare', () => {
  const files = npm({ 'better-auth': '1.7.32' }), saved = JSON.parse(ok(files, 'scan', '--context', '--json'));
  const old = { ...saved, eng: '0.1.0', repo: ['eng scan: /elsewhere', ...saved.repo.slice(1)] };
  const text = ok({ ...files, 'old.json': old }, 'scan', '--since', 'old.json');
  assert.match(text, /^since old\.json: 0 changes\.$/m);
  assert.match(text, /^note: the file was saved from another folder \(eng scan: \/elsewhere\)\.$/m);
  assert.match(text, /^note: the file is from eng 0\.1\.0 and this is /m);
  const due = days => ({ ...saved, recheck_due: [{ domain: 'stack', area: 'crons', choice: 'x', state: 'experimental', reviewed_on: '2026-01-01', days }], repo: [...saved.repo, `git: branch main at ${'a'.repeat(12)}; matches origin/main`] });
  assert.equal(JSON.parse(ok({ ...files, 'old.json': due(200) }, 'scan', '--since', 'old.json', '--json')).changes.length, 2);
  for (const bad of ['not json', '[]', '{"version":1}', { version: 2, repo: [], questions: [] }, { version: 1, repo: [], questions: [null] }]) {
    const r = eng({ ...files, 'old.json': bad }, 'scan', '--since', 'old.json');
    assert.deepEqual([r.code, r.out], [2, ''], r.err);
    assert.match(r.err, /--since old\.json: .*eng scan --context --json > <file>/);
  }
  for (const argv of [['--since'], ['--since', '--json'], ['--since', 'none.json'], ['--since', 'old.json', '--rethink'], ['--since', 'old.json', '--leverage'], ['--since', 'old.json', '--all-pointers']])
    assert.equal(eng({ ...files, 'old.json': saved }, 'scan', ...argv).code, 2, argv.join(' '));
});
