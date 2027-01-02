// eng scan --leverage (0.68.0): workflow leads, each with a near miss that stays silent, and upgrade gains matched on what a
// project resolves of a package it declares itself. The catalogues' gain rows and every repo here are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scan, summary } from '../lib/scan.mjs';
import { advisoryRows, findOption, gainRows, loadCatalogue, optionLines, parseDomain, summaryLines, areaLines } from '../lib/catalogue.mjs';
import { main } from '../lib/cli.mjs';
import { buildSchemas, validate } from '../scripts/schemas.mjs';
import { memfs } from './support/memfs.mjs';

const REAL = loadCatalogue();
const OPTION = 'verification/verification/e2e-runner';
const row = (since = '2.0.0', over = {}) => ({ package: 'kit', since, gain: `Kit says ${since} is faster.`, source: `https://kit.example/${since}`, ...over });
// The shipped catalogue with its own gains taken out and these rows on one option.
function withGains(...rows) {
  const catalogue = structuredClone(REAL);
  for (const area of catalogue.areas) for (const option of area.options) delete option.gains;
  if (rows.length) findOption(catalogue, OPTION).option.gains = rows;
  return catalogue;
}
const NO_GAINS = withGains();
const io = files => memfs(Object.fromEntries(Object.entries(files).map(([name, text]) => [`/r/${name}`, typeof text === 'string' ? text : JSON.stringify(text)])));
const run = (files, catalogue = NO_GAINS) => scan('/r', catalogue, io(files), false, '/nohome');
const eng = (files, catalogue, ...args) => {
  const out = [], err = [];
  const code = main(['scan', ...args], { cwd: '/r', home: '/nohome', now: new Date(2026, 11, 24), catalogue, io: io(files), out: t => out.push(t), err: t => err.push(t) });
  assert.deepEqual([code, err], [0, []]);
  return out.join('\n');
};

// ---- workflow leads
const STEP = { run: 'npm test' };
const job = over => ({ 'runs-on': 'ubuntu-24.04', 'timeout-minutes': 10, steps: [STEP], ...over });
const CANCEL = { group: 'ci', 'cancel-in-progress': true };
// A PR workflow with nothing to say; each case changes one thing. JSON is YAML.
const quiet = over => ({ on: { pull_request: null }, concurrency: CANCEL, jobs: { test: job() }, ...over });
const leadsOf = (doc, files = {}) => run({ '.github/workflows/ci.yml': doc, ...files }).leverage.workflow_leads;
const kinds = (doc, files) => leadsOf(doc, files).map(({ kind, where }) => `${kind} ${where.map(w => `${w.workflow}:${w.jobs}`)}`);
const only = (doc, lead, files) => assert.deepEqual(kinds(doc, files), [lead].flat(), JSON.stringify(doc));
const silent = (doc, files) => only(doc, [], files);
const jobs = (...list) => ({ jobs: Object.fromEntries(list.map((entry, i) => ['abcdef'[i], job(entry)])) });
const runs = (...commands) => quiet(jobs(...commands.map(run => ({ steps: [{ run }] }))));

test('a bounded, cancelled PR workflow raises nothing', () => silent(quiet()));

test('shards: a literal matrix or a --shard command in a PR job', () => {
  const matrix = value => quiet(jobs({ strategy: { matrix: value } }));
  for (const value of [{ shard: [1, 2, 3] }, { shardIndex: ['1/2', '2/2'], shardTotal: [2] }, { include: [{ shard: 1 }, { shard: 2 }] }]) only(matrix(value), 'shards ci.yml:a');
  for (const command of ['npx vitest run --shard=${{ matrix.part }}/4', 'npx playwright test --shard 1/2']) only(runs(command), 'shards ci.yml:a');
  for (const value of [{ shard: '${{ fromJSON(needs.plan.outputs.shards) }}' }, { shard: ['${{ inputs.a }}', '${{ inputs.b }}'] }, { shard: [1] }, { node: [22, 24] }, '${{ fromJSON(inputs.m) }}']) silent(matrix(value));
  for (const command of ['echo --shard', 'npx vitest run --shardless', 'npx vitest run # --shard=1/2']) silent(runs(command));
  silent({ ...matrix({ shard: [1, 2] }), on: { schedule: [{ cron: '0 3 * * *' }] } });
  assert.match(leadsOf(matrix({ shard: [1, 2, 3] }))[0].seen, /3 shards/);
});

test('no-cancel: a PR workflow with a job no cancel-in-progress covers', () => {
  const bare = over => quiet({ concurrency: undefined, ...over });
  only(bare(), 'no-cancel ci.yml:test');
  only(bare({ concurrency: 'ci' }), 'no-cancel ci.yml:test');
  only(bare(jobs({ concurrency: CANCEL }, {})), 'no-cancel ci.yml:b');
  only({ ...runs('cargo build --release'), concurrency: undefined }, 'no-cancel ci.yml:a');
  silent(bare(jobs({ concurrency: CANCEL }, { concurrency: CANCEL })));
  silent(quiet({ concurrency: { group: 'x', 'cancel-in-progress': '${{ github.event_name == \'pull_request\' }}' } }));
  silent(bare({ on: { pull_request: null, merge_group: null } }));
  silent(bare({ on: { pull_request: { types: ['closed'] } } }));
  silent(bare({ on: { push: { branches: ['main'] } } }));
  silent(bare(jobs({ if: "github.event_name == 'push'" })));
  silent(bare({ name: 'Deploy preview' }));
  silent(bare(jobs({ environment: 'preview' })));
  for (const run of ['npm publish', 'npm run app:deploy', './scripts/deploy.sh', 'gh release create v1']) silent(bare(jobs({ steps: [{ run }] })));
  silent(bare({ jobs: { call: { uses: './.github/workflows/checks.yml' } } }));
});

test('double-trigger: pull_request beside a push with no filter', () => {
  only(quiet({ on: ['push', 'pull_request'] }), 'double-trigger ci.yml:test');
  only(quiet({ on: { push: null, pull_request: { branches: ['main'] } } }), 'double-trigger ci.yml:test');
  for (const filter of ['branches', 'branches-ignore', 'tags', 'tags-ignore', 'paths', 'paths-ignore']) silent(quiet({ on: { pull_request: null, push: { [filter]: ['x'] } } }));
  silent(quiet({ on: { push: null } }));
  silent(quiet({ on: { push: null, pull_request: { types: ['closed'] } } }));
  silent(quiet({ on: ['push', 'pull_request'], ...jobs({ if: "github.event_name == 'push' || github.event.pull_request.head.repo.fork" }) }));
  silent(quiet({ on: ['push', 'pull_request'], ...jobs({ if: false }, { if: false }) }));
});

test('no-timeout: jobs with no timeout-minutes in any workflow, grouped by file', () => {
  const none = { 'timeout-minutes': undefined };
  only(quiet({ on: { schedule: [{ cron: '0 3 * * *' }] }, ...jobs(none, {}, none) }), 'no-timeout ci.yml:a,c');
  silent(quiet(jobs({ 'timeout-minutes': '${{ inputs.minutes }}' })));
  silent(quiet({ jobs: { call: { uses: './.github/workflows/checks.yml' } } }));
});

test('repeated-install: two jobs of one PR workflow install the same dependencies', () => {
  for (const command of ['npm ci', 'pnpm install --frozen-lockfile', 'yarn', 'bun install', 'corepack pnpm -C . i', 'uv sync']) only(runs(command, `${command}\nnpm test`), 'repeated-install ci.yml:a,b');
  only(runs('cd web && npm ci', 'npm --prefix web ci'), 'repeated-install ci.yml:a,b');
  const setup = (uses, inputs) => ({ steps: [{ uses, with: inputs }, STEP] });
  only(quiet(jobs(setup('voidzero-dev/setup-vp@v1'), setup('voidzero-dev/setup-vp@v1', { 'run-install': true }))), 'repeated-install ci.yml:a,b');
  only(quiet(jobs(setup('pnpm/action-setup@v4', { run_install: true }), setup('pnpm/action-setup@v4', { run_install: true }))), 'repeated-install ci.yml:a,b');
  silent(quiet(jobs(setup('pnpm/action-setup@v4'), setup('pnpm/action-setup@v4'))));
  // The same jobs installing in two folders are one lead that names both; another set of jobs is its own.
  const two = 'npm ci\ncd web && npm ci';
  only(runs(two, two), 'repeated-install ci.yml:a,b');
  assert.equal(leadsOf(runs(two, two))[0].seen, '2 jobs each run npm ci and npm ci in web; separate runners may need it');
  only(runs(two, two, 'npm ci'), ['repeated-install ci.yml:a,b,c', 'repeated-install ci.yml:a,b']);
  silent(quiet(jobs(setup('voidzero-dev/setup-vp@v1', { 'run-install': false }), setup('voidzero-dev/setup-vp@v1', { 'run-install': '${{ inputs.install }}' }))));
  for (const pair of [['npm ci', 'npm test'], ['npm install -g kit', 'npm install -g kit'], ['npm install kit', 'npm install kit'], ['yarn --version', 'yarn --version'],
    ['cd web && npm ci', 'cd api && npm ci'], ['cd ${{ matrix.dir }} && npm ci', 'cd ${{ matrix.dir }} && npm ci'], ['echo npm ci', 'echo npm ci'], ['npm ci\nnpm ci', 'npm test']]) silent(runs(...pair));
  silent(quiet(jobs({ steps: [{ run: 'npm ci', 'working-directory': 'web' }] }, { steps: [{ run: 'npm ci' }] })));
});

test('two-linters: eslint and oxlint both run in one folder, directly or through package scripts', () => {
  const pkg = scripts => ({ 'package.json': { scripts } });
  only(runs('npx oxlint && npx eslint .'), 'two-linters ci.yml:a');
  only(runs('npm run lint'), 'two-linters ci.yml:a', pkg({ lint: 'oxlint && npm run lint:js', 'lint:js': 'eslint .' }));
  only(runs('pnpm lint', 'npx oxlint'), 'two-linters ci.yml:a,b', pkg({ lint: 'eslint .' }));
  silent(runs('npm run lint'), pkg({ lint: 'oxlint', 'lint:old': 'eslint .' }));
  silent(runs('npx oxlint', 'echo eslint'));
  // A script that calls itself is followed once.
  only(runs('npm run loop'), 'two-linters ci.yml:a', pkg({ loop: 'oxlint && eslint . && npm run loop' }));
  silent(runs('npx oxlint', 'cd web && npx eslint .'));
  silent({ ...runs('npx oxlint && npx eslint .'), on: { workflow_dispatch: null } });
  // Across two PR workflows it is one lead that names both.
  only(runs('npx oxlint'), 'two-linters a.yml:a,ci.yml:a', { '.github/workflows/a.yml': runs('npx eslint .') });
});

test('a disabled job or step is no evidence, and a malformed workflow raises nothing and stops nothing', () => {
  const noisy = { strategy: { matrix: { shard: [1, 2] } }, 'timeout-minutes': undefined, steps: [{ run: 'npm ci; npx oxlint; npx eslint . --shard=1/2' }] };
  silent(quiet(jobs({ ...noisy, if: false }, { ...noisy, if: '${{ false }}' }, {})));
  silent(quiet(jobs(...[1, 2].map(() => ({ steps: [{ ...noisy.steps[0], if: false }, STEP] })))));
  for (const text of ['on: [pull_request\njobs: {', '', '- 1', 'on: pull_request\njobs: 7', 'on: pull_request\njobs: {a: 1, b: {steps: 3}}', 'on: {pull_request: 5}\njobs: {a: {steps: [null, {run: 3}], strategy: 4, concurrency: [], defaults: {run: 2}}}',
    'on: pull_request\njobs: {a: {if: {toString: 1}, steps: [{run: x}]}}']) {
    const leads = leadsOf(text, { '.github/workflows/ok.yml': quiet(jobs({ 'timeout-minutes': undefined })) });
    assert.ok(leads.some(lead => lead.kind === 'no-timeout' && lead.where[0].workflow === 'ok.yml'), text);
    assert.ok(!text.startsWith('on: [') || leads.length === 1);
  }
});

// ---- gains
const npmLock = packages => ({ lockfileVersion: 3, packages: Object.fromEntries(Object.entries(packages).map(([at, entry]) => [at, typeof entry === 'string' ? { version: entry } : entry])) });
const using = (version, spec = '^1.0.0') => ({ 'package.json': { devDependencies: { kit: spec } }, 'package-lock.json': npmLock({ 'node_modules/kit': version }) });
const gainsOf = (files, ...rows) => run(files, withGains(...(rows.length ? rows : [row()]))).leverage.gains;
const text = gains => gains.map(g => `${g.package} ${g.installed.map(i => `${i.version} (${i.where})`).join(' ')}: ${g.rows.map(r => r.since).join(' ')}`);
const behind = (files, expected, ...rows) => assert.deepEqual(text(gainsOf(files, ...rows)), [expected].flat());

test('a gain matches a resolved version below since, not at it or above it, by SemVer precedence', () => {
  behind(using('1.9.9'), 'kit 1.9.9 (.): 2.0.0');
  behind(using('2.0.0-beta.1'), 'kit 2.0.0-beta.1 (.): 2.0.0');
  for (const version of ['2.0.0', '2.0.1', '2.1.0-beta.1', '10.0.0']) behind(using(version), []);
  assert.deepEqual(gainsOf(using('1.9.9')), [{ package: 'kit', installed: [{ version: '1.9.9', where: ['.'] }], rows: [{ since: '2.0.0', gain: row().gain, source: row().source, option: OPTION }] }]);
});

test('a transitive copy is not a gain, alone or beside a newer copy of the project\'s own', () => {
  behind({ 'package.json': { dependencies: { other: '^1.0.0' } }, 'package-lock.json': npmLock({ 'node_modules/kit': '1.0.0', 'node_modules/other': '1.0.0' }) }, []);
  const locks = {
    'package-lock.json': npmLock({ 'node_modules/kit': '2.0.0', 'node_modules/other/node_modules/kit': '1.0.0' }),
    'bun.lock': '{\n  "packages": {\n    "kit": ["kit@2.0.0", "", {}, "sha512-x"],\n    "other/kit": ["kit@1.0.0", "", {}, "sha512-x"],\n  }\n}\n',
    'pnpm-lock.yaml': "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    devDependencies:\n      kit:\n        specifier: ^1.0.0\n        version: 2.0.0(other@1.0.0)\n\npackages:\n\n  kit@1.0.0:\n    resolution: {integrity: sha512-x}\n\n  kit@2.0.0:\n    resolution: {integrity: sha512-x}\n",
    'yarn.lock': 'kit@^0.9.0:\n  version "1.0.0"\n\nkit@^1.0.0:\n  version "2.0.0"\n',
  };
  for (const [file, lock] of Object.entries(locks)) behind({ 'package.json': using('')['package.json'], [file]: lock }, []);
  // The other way round: the project's own copy is the old one.
  const swap = lock => JSON.parse(JSON.stringify(lock).replace(/1\.0\.0|2\.0\.0/g, v => (v === '1.0.0' ? '2.0.0' : '1.0.0')).replaceAll('^2.0.0', '^1.0.0'));
  for (const [file, lock] of Object.entries(locks)) behind({ 'package.json': using('')['package.json'], [file]: swap(lock) }, 'kit 1.0.0 (.): 2.0.0');
});

test('every lockfile format settles the version, an alias under its own key included', () => {
  const pkg = { 'package.json': { dependencies: { kit: '^1.0.0' } } }, alias = { 'package.json': { dependencies: { old: 'npm:kit@^1.0.0' } } };
  const pnpm = (key, version) => `lockfileVersion: '9.0'\r\n\r\nimporters:\r\n\r\n  .:\r\n    dependencies:\r\n      ${key}:\r\n        specifier: x\r\n        version: ${version}\r\n\r\npackages:\r\n\r\n  kit@1.0.0:\r\n    resolution: {integrity: sha512-x}\r\n`;
  for (const [base, file, lock] of [
    [pkg, 'package-lock.json', { lockfileVersion: 1, dependencies: { kit: { version: '1.0.0' } } }],
    [alias, 'package-lock.json', { lockfileVersion: 1, dependencies: { old: { version: 'npm:kit@1.0.0' } } }],
    [pkg, 'npm-shrinkwrap.json', npmLock({ 'node_modules/kit': '1.0.0' })],
    [alias, 'package-lock.json', npmLock({ 'node_modules/old': { name: 'kit', version: '1.0.0' } })],
    [pkg, 'pnpm-lock.yaml', pnpm('kit', '1.0.0')], [alias, 'pnpm-lock.yaml', pnpm('old', 'kit@1.0.0')],
    [pkg, 'pnpm-lock.yaml', "lockfileVersion: '6.0'\n\ndependencies:\n  kit:\n    specifier: ^1.0.0\n    version: 1.0.0\n\npackages:\n\n  /kit@1.0.0:\n    resolution: {integrity: sha512-x}\n"],
    [alias, 'bun.lock', '{\n  "packages": {\n    "old": ["kit@1.0.0", "", {}, "sha512-x"],\n  }\n}\n'],
    [pkg, 'yarn.lock', '__metadata:\n  version: 8\n\n"kit@npm:^1.0.0":\n  version: 1.0.0\n  resolution: "kit@npm:1.0.0"\n'],
    [alias, 'yarn.lock', '"old@npm:kit@^1.0.0":\n  version "1.0.0"\n'],
  ]) behind({ ...base, [file]: lock }, 'kit 1.0.0 (.): 2.0.0');
});

test('several projects behind on one package are one gain that lists their folders', () => {
  const pkg = name => ({ name, dependencies: { kit: '^1.0.0' } });
  const base = { 'package.json': { workspaces: ['apps/*'] }, 'apps/a/package.json': pkg('a'), 'apps/b/package.json': pkg('b'), 'apps/c/package.json': pkg('c') };
  behind({ ...base, 'package-lock.json': npmLock({ 'node_modules/kit': '1.0.0', 'apps/b/node_modules/kit': '1.5.0', 'apps/c/node_modules/kit': '2.0.0' }) }, 'kit 1.0.0 (apps/a) 1.5.0 (apps/b): 2.0.0');
  behind({ ...base, 'package-lock.json': npmLock({ 'node_modules/kit': '1.10.0', 'apps/b/node_modules/kit': '1.9.0', 'apps/c/node_modules/kit': '1.0.0' }) },
    'kit 1.0.0 (apps/c) 1.9.0 (apps/b) 1.10.0 (apps/a): 2.0.0');
  behind({ ...base, 'bun.lock': '{\n  "packages": {\n    "kit": ["kit@1.0.0", "", {}, "sha512-x"],\n    "c/kit": ["kit@2.0.0", "", {}, "sha512-x"],\n  }\n}\n' }, 'kit 1.0.0 (apps/a,apps/b): 2.0.0');
  // A project of its own with its own lockfile.
  behind({ 'package.json': {}, ...Object.fromEntries(Object.entries(using('1.0.0')).map(([name, value]) => [`tools/admin/${name}`, value])) }, 'kit 1.0.0 (tools/admin): 2.0.0');
});

test('rows above one version are one gain, counted once, oldest first; a row some folders already have says which it is for', () => {
  const rows = [row('10.0.0'), row('2.0.0'), row('1.5.0')];
  behind(using('1.0.0'), 'kit 1.0.0 (.): 1.5.0 2.0.0 10.0.0', ...rows);
  behind(using('1.5.0'), 'kit 1.5.0 (.): 2.0.0 10.0.0', ...rows);
  assert.match(eng(using('1.0.0'), withGains(...rows)), /^leverage: 0 workflow leads, 1 upgrade gains /m);
  const files = { 'package.json': { workspaces: ['apps/*'], dependencies: { kit: '^1.0.0' } }, 'apps/a/package.json': { name: 'a', dependencies: { kit: '^5.0.0' } },
    'package-lock.json': npmLock({ 'node_modules/kit': '1.0.0', 'apps/a/node_modules/kit': '5.0.0' }) };
  assert.ok(eng(files, withGains(row('10.0.0'), row('2.0.0')), '--leverage').endsWith(`
  kit 1.0.0 (.), 5.0.0 (apps/a):
    since 2.0.0 (for 1.0.0), Kit says 2.0.0 is faster. https://kit.example/2.0.0
    since 10.0.0, Kit says 10.0.0 is faster. https://kit.example/10.0.0`));
});

test('an exact packageManager version is a direct declaration for bun and pnpm', () => {
  const rows = ['bun', 'pnpm'].map(name => row('12.0.0', { package: name }));
  for (const name of ['bun', 'pnpm']) {
    for (const manifest of [{ packageManager: `${name}@11.1.0` }, { packageManager: `${name}@11.1.0+sha512.abc123` }, { devEngines: { packageManager: { name, version: '11.1.0' } } }])
      behind({ 'package.json': manifest }, `${name} 11.1.0 (.): 12.0.0`, ...rows);
    for (const manifest of [{}, { packageManager: `${name}@12.0.0` }, { packageManager: `${name}@^11.0.0` }, { packageManager: `${name}@11` }, { packageManager: name }, { packageManager: 7 }, { packageManager: `${name}@https://user:synthetic-token@files.example/x.tgz` }])
      behind({ 'package.json': manifest }, [], ...rows);
  }
  behind({ 'package.json': {}, 'tools/x/package.json': { packageManager: 'bun@11.0.0' }, 'tools/x/bun.lock': '{}' }, 'bun 11.0.0 (tools/x): 12.0.0', ...rows);
});

test('lockfiles of two package managers in one folder settle nothing, for the folder or its members', () => {
  const pnpm = version => `lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    devDependencies:\n      kit:\n        specifier: ^2.0.0\n        version: ${version}\n`;
  behind({ ...using('1.0.0'), 'pnpm-lock.yaml': pnpm('2.1.0') }, []);
  behind({ ...using('1.0.0'), 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n" }, []);
  behind({ 'package.json': { workspaces: ['a'] }, 'a/package.json': { devDependencies: { kit: '^1.0.0' } }, 'package-lock.json': npmLock({ 'node_modules/kit': '1.0.0' }), 'yarn.lock': '' }, []);
  // Both of npm's own files are one manager, and an exact packageManager needs no lockfile.
  behind({ ...using('1.0.0'), 'npm-shrinkwrap.json': using('1.0.0')['package-lock.json'] }, 'kit 1.0.0 (.): 2.0.0');
  behind({ 'package.json': { packageManager: 'kit@1.0.0' }, 'package-lock.json': npmLock({}), 'yarn.lock': '' }, 'kit 1.0.0 (.): 2.0.0');
});

test('an unknown version, a file or git source or an unreadable lockfile prints nothing, and no spec is ever printed', () => {
  const spec = 'git+https://user:synthetic-token@git.example.com/kit.git#v1.0.0';
  for (const files of [
    { 'package.json': using('')['package.json'] }, { ...using(''), 'package-lock.json': '{ broken' }, { 'package.json': using('')['package.json'], 'bun.lockb': 'binary' },
    using({ version: '1.0.0', resolved: spec }, spec), using({ version: '1.0.0', resolved: 'file:vendor/kit.tgz' }, 'file:vendor/kit.tgz'), using({ link: true, resolved: 'kit' }, 'workspace:*'),
    // The registry copy is another package's; the project's own comes from git.
    { ...using('1.0.0', spec), 'package-lock.json': npmLock({ 'node_modules/kit': { version: '1.0.0', resolved: spec }, 'node_modules/other/node_modules/kit': '1.0.0' }) },
  ]) {
    behind(files, []);
    const out = eng(files, withGains(row()), '--leverage') + eng(files, withGains(row()), '--leverage', '--json');
    assert.ok(!out.includes('synthetic-token'));
    assert.doesNotMatch(out, /^ {2}kit/m);
  }
});

test('gain packages never add or change an advisory line, and advisories stay first with leads after the pointers', () => {
  const advised = advisoryRows(REAL).filter(entry => entry.package === 'better-auth').map(entry => entry.id);
  const files = { 'package.json': { dependencies: { 'better-auth': '^1.7.0', kit: '1.0.0' } }, 'package-lock.json': npmLock({ 'node_modules/better-auth': '1.7.15' }),
    '.github/workflows/ci.yml': quiet(jobs({ 'timeout-minutes': undefined })) };
  const plain = run(files), gained = run(files, withGains(row(), row('9.0.0', { package: 'better-auth' })));
  assert.ok(plain.advisories.affected.length && plain.advisories.affected.every(entry => advised.includes(entry.id)));
  assert.deepEqual(gained.advisories, plain.advisories);
  const block = result => /\nadvisories:[\s\S]*?\n\n/.exec(summary(result, '/r', true))[0];
  assert.equal(block(gained), block(plain));
  const out = summary(gained, '/r', true);
  const at = ['\nadvisories:', '\nquestions:', '\npointers:', '\nleverage:', '\nworkflow leads:', '\nupgrade gains'].map(mark => out.indexOf(mark));
  assert.ok(at[0] > 0 && at.every((n, i) => i === 0 || n > at[i - 1]), String(at));
});

// ---- the report
const NOISY = { ...using('1.0.0'), '.github/workflows/ci.yml': quiet(jobs({ 'timeout-minutes': undefined })) };
const LINE = 'leverage: 1 workflow leads, 1 upgrade gains (run eng scan --leverage)';
test('without the flag a repo with leads gains one line and a repo with none gains nothing; --json is unchanged', () => {
  const noisy = eng(NOISY, withGains(row()));
  assert.equal(noisy.split(LINE).length, 2);
  assert.equal(noisy.replace(`\n\n${LINE}`, ''), summary({ ...run(NOISY, withGains(row())), leverage: undefined }, '/r'));
  assert.ok(noisy.indexOf(LINE) > noisy.indexOf('\npointers:'));
  const still = { ...using('2.0.0'), '.github/workflows/ci.yml': quiet() };
  assert.doesNotMatch(eng(still, withGains(row())), /leverage/);
  assert.equal(eng(NOISY, withGains(row()), '--json'), eng(NOISY, NO_GAINS, '--json'));
  assert.ok(!('leverage' in JSON.parse(eng(NOISY, withGains(row()), '--json'))));
  assert.deepEqual(run(NOISY, withGains(row())).questions, run(NOISY).questions);
});

test('--leverage ends the report with the leads, framed as leads, and --json gains one key', () => {
  const out = eng(NOISY, withGains(row()), '--leverage'), plain = eng(NOISY, withGains(row()));
  assert.ok(out.endsWith(`
leverage: 1 workflow leads, 1 upgrade gains. Leads to check against CI run history, never changes to make automatically.
workflow leads:
  no-timeout ci.yml (a): no timeout-minutes, so GitHub's default of 360 minutes applies
upgrade gains (upgrade to the latest stable release, not to the since version):
  kit 1.0.0 (.): since 2.0.0, Kit says 2.0.0 is faster. https://kit.example/2.0.0`));
  assert.equal(out.slice(0, out.indexOf('\n\nleverage:')), plain.replace(`\n\n${LINE}`, ''), 'the rest of the report is the same');
  const { leverage, ...rest } = JSON.parse(eng(NOISY, withGains(row()), '--leverage', '--json'));
  assert.deepEqual(rest, JSON.parse(eng(NOISY, withGains(row()), '--json')));
  assert.deepEqual([leverage.workflow_leads.map(l => l.kind), leverage.gains.map(g => g.package)], [['no-timeout'], ['kit']]);
  assert.match(eng({ 'package.json': {} }, NO_GAINS, '--leverage'), /\nleverage: 0 workflow leads, 0 upgrade gains\. [^\n]+$/);
});

test('the gains heading sends an agent to the latest stable release, not to since, and only when a gain prints', () => {
  const advice = /^upgrade gains \(upgrade to the latest stable release, not to the since version\):$/m;
  assert.match(eng(NOISY, withGains(row()), '--leverage'), advice);
  assert.doesNotMatch(eng(NOISY, NO_GAINS, '--leverage'), advice);
});

test('a job id holding a control character is escaped', () => {
  const out = eng({ '.github/workflows/ci.yml': quiet({ jobs: { 'a\u001b[31m\nadvisories: x': job({ 'timeout-minutes': undefined }) } }) }, NO_GAINS, '--leverage');
  assert.ok(out.includes('a\\x1b[31m\\x0aadvisories: x') && !out.includes('\u001b'));
});

// ---- the rows
const load = (rows, over = {}) => () => parseDomain({ version: 1, domain: 'stack', areas: { web_ui: { question: 'Which?', options: [
  { id: 'a', name: 'a', state: 'default', when: 'w', why: 'y', pointers: { docs: 'https://example.com/' }, gains: rows, ...over }] } } }, 'stack');
test('the loader and the schema refuse a malformed gains row', () => {
  const schema = JSON.parse(buildSchemas(REAL)['standard-area.schema.json']);
  const errors = (rows, over = {}) => validate(schema, { version: 1, domain: 'stack', area: 'web_ui', question: 'Which?', options: [
    { id: 'a', name: 'a', state: 'default', when: 'w', why: 'y', signal: { source: 's' }, pointers: { docs: 'https://example.com/' }, recheck_when: 'r', gains: rows, ...over }] });
  for (const state of ['default', 'proven']) { assert.doesNotThrow(load([row(), row('3.0.0')], { state })); assert.deepEqual(errors([row(), row('3.0.0')], { state }), []); }
  assert.doesNotThrow(load([row('2.0.0', { gain: 'é'.repeat(160) })]));
  for (const [rows, message] of [
    [[], /not a non-empty list/], [['x'], /is not a map/], [[row('2.0.0', { note: 'x' })], /note is not one of/], [[{ ...row(), source: undefined }], /source is not an https URL/],
    [[row('2.0')], /not a full version/], [[row(2)], /not a full version/], [[row('^2.0.0')], /not a full version/], [[row('2.0.0', { package: 'Kit X' })], /not an npm package name/],
    [[row('2.0.0', { gain: 'a\nb' })], /not one line/], [[row('2.0.0', { gain: 'x'.repeat(161) })], /at most 160/], [[row('2.0.0', { source: 'http://kit.example/' })], /not an https URL/],
  ]) {
    assert.throws(load(rows), message);
    assert.notDeepEqual(errors(JSON.parse(JSON.stringify(rows))), [], String(message));
  }
  assert.throws(load([row(), row('2.0.0', { gain: 'other' })]), /repeats kit 2\.0\.0/);
  for (const over of [{ state: 'experimental' }, { state: 'rejected', migrate_when: 'now' }]) {
    assert.throws(load([row()], over), /only a default or proven option/);
    assert.notDeepEqual(errors([row()], over), []);
  }
});

test('gainRows names the option, the drill-down prints the row, and --summary and --areas do not', () => {
  const catalogue = withGains(row());
  assert.deepEqual(gainRows(catalogue), [{ ...row(), option: OPTION }]);
  const { area, option } = findOption(catalogue, OPTION);
  assert.ok(optionLines(area, option).includes('  gain: kit since 2.0.0: Kit says 2.0.0 is faster. https://kit.example/2.0.0'));
  for (const lines of [summaryLines, areaLines]) assert.deepEqual(lines(catalogue.areas), lines(NO_GAINS.areas));
});
