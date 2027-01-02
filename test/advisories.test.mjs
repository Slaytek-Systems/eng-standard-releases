// The advisories: block of eng scan (0.66.0): published advisories the catalogue lists as rows, compared offline with the
// versions a repo's lockfiles resolve, and the retired area keys whose answers carry over. Every repo here is synthetic.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { CARRY_OVER, DROPPED_KEYS, scan, summary } from '../lib/scan.mjs';
import { advisoryRows, compareVersions, loadCatalogue, parseDomain } from '../lib/catalogue.mjs';
import { engIn } from './support/eng-cli.mjs';
import { memfs } from './support/memfs.mjs';
import { forAll } from './support/property.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname), ENG = path.join(ROOT, 'bin/eng.mjs');
const CATALOGUE = loadCatalogue(), ROWS = advisoryRows(CATALOGUE);
const TMP = [];
after(() => { for (const dir of TMP) fs.rmSync(dir, { recursive: true, force: true }); });
function repo(files) {
  const dir = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-advisories-'));
  TMP.push(dir);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), typeof text === 'string' ? text : JSON.stringify(text));
  }
  return dir;
}
// How a version is found is tested with one advisory per Better Auth version, so a row added later changes none of it.
const Q747 = 'GHSA-q747-mqgr-4gh7';
const ONE_ROW = { ...CATALOGUE, areas: CATALOGUE.areas.map(area => ({ ...area, options: area.options.map(option =>
  option.id === 'better-auth' ? { ...option, advisories: option.advisories.filter(row => row.id === Q747) } : option) })) };
assert.equal(ROWS.length - advisoryRows(ONE_ROW).length, 2);
const found = files => scan(repo(files), ONE_ROW).advisories;
const short = ({ affected }) => affected.map(a => `${a.where} ${a.package} ${a.version} ${a.id} ${a.fixed}`);
const npmLock = packages => ({ lockfileVersion: 3, packages: Object.fromEntries(Object.entries(packages).map(([name, entry]) =>
  [`node_modules/${name}`, typeof entry === 'string' ? { version: entry } : entry])) });
const using = (name, version, spec = `^${version}`) => ({ 'package.json': { dependencies: { [name]: spec } }, 'package-lock.json': npmLock({ [name]: version }) });
const NONE = { affected: [], could_not_tell: [] };

test('a resolved version inside a range is affected; the fixed version and one below the range are silent', () => {
  assert.deepEqual(short(found(using('better-auth', '1.7.15'))), ['. better-auth 1.7.15 GHSA-q747-mqgr-4gh7 1.7.16']);
  for (const version of ['1.7.16', '1.7.30', '0.4.11']) assert.deepEqual(found(using('better-auth', version)), NONE, version);
  // The range starts at a prerelease, so 0.4.12-beta.6 is below it and 0.4.12-beta.7 is in it.
  assert.deepEqual(found(using('better-auth', '0.4.12-beta.6')), NONE);
  assert.equal(found(using('better-auth', '0.4.12-beta.7')).affected.length, 1);
});

// 0.73.0: GHSA-965c-763c-88jm was critical, known and absent, so eng scan said nothing about 1.7.6.
test('each Better Auth advisory covers its own versions, and the fixed version of all three is silent', () => {
  const ids = version => scan(repo(using('better-auth', version)), CATALOGUE).advisories.affected.map(a => a.id).sort();
  const [EXPO, MAGIC] = ['GHSA-4wq4-2ppv-q3hg', 'GHSA-965c-763c-88jm'];
  for (const [version, expected] of [['1.7.6', [EXPO, MAGIC, Q747]], ['1.7.7', [EXPO, Q747]], ['1.7.15', [EXPO, Q747]], ['1.7.16', []], ['1.7.32', []],
    ['1.4.0-beta.18', [EXPO, MAGIC, Q747]], ['1.4.0-beta.17', [EXPO, Q747]], ['1.4.0-beta.5', [Q747]], ['1.8.0-beta.4', [EXPO, Q747]], ['1.8.0-beta.5', []]])
    assert.deepEqual(ids(version), expected, version);
});

test('a beta line has its own range: 1.8.0-beta.4 is affected and beta.5, beta.10 and 1.8.0 are not', () => {
  assert.deepEqual(short(found(using('better-auth', '1.8.0-beta.4'))), ['. better-auth 1.8.0-beta.4 GHSA-q747-mqgr-4gh7 1.8.0-beta.5']);
  for (const version of ['1.8.0-beta.5', '1.8.0-beta.10', '1.8.0']) assert.deepEqual(found(using('better-auth', version)), NONE, version);
});

test('pnpm is read from an exact packageManager: 12.9.1 is affected, 12.24.0 by a later one, 12.10.0 and 12.25.0 are fixed, 9 is below introduced', () => {
  const pnpm = packageManager => found({ 'package.json': { packageManager }, 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n" });
  assert.deepEqual(short(pnpm('pnpm@12.9.1+sha512.abc123')), ['. pnpm 12.9.1 GHSA-jg5c-8mvg-5wph 12.10.0']);
  assert.deepEqual(short(pnpm('pnpm@12.24.0')), ['. pnpm 12.24.0 GHSA-fjv5-c46m-mwj3 12.25.0']);
  for (const version of ['pnpm@12.10.0', 'pnpm@12.25.0', 'pnpm@9.15.4', 'yarn@4.6.0']) assert.deepEqual(pnpm(version), NONE, version);
  assert.deepEqual(pnpm('pnpm@12'), { affected: [], could_not_tell: [{ package: 'pnpm', where: '.', why: 'no-exact-version' }] }, 'a range is no version');
});

test('Bun is read from an exact packageManager or devEngines too: 1.4.4 warns, 1.4.5 is quiet, and a range says why it cannot tell', () => {
  const bun = (manifest, more = {}) => found({ 'package.json': manifest, 'bun.lock': '{ "packages": {} }', ...more });
  const engine = version => ({ devEngines: { packageManager: { name: 'bun', version } } });
  assert.deepEqual(short(bun({ packageManager: 'bun@1.4.4' })), ['. bun 1.4.4 GHSA-p268-p2w7-qr8x 1.4.5']);
  assert.deepEqual(short(bun(engine('1.4.4'))), ['. bun 1.4.4 GHSA-p268-p2w7-qr8x 1.4.5']);
  assert.equal(bun({ packageManager: 'bun@1.4.3+sha512.abc123' }).affected.length, 4);
  for (const manifest of [{ packageManager: 'bun@1.4.5' }, engine('1.5.0'), { packageManager: 'npm@11.0.0' }, {}]) assert.deepEqual(bun(manifest), NONE, JSON.stringify(manifest));
  for (const manifest of [{ packageManager: 'bun@1' }, { packageManager: 'bun@latest' }, engine('^1.4.0')]) assert.deepEqual(bun(manifest), { affected: [], could_not_tell: [{ package: 'bun', where: '.', why: 'no-exact-version' }] }, JSON.stringify(manifest));
  // A project in a folder that pins an older Bun than the root is its own line.
  assert.deepEqual(short(bun({ packageManager: 'bun@1.4.5' }, { 'tools/package.json': { packageManager: 'bun@1.4.4' }, 'tools/bun.lock': '{ "packages": {} }' })), ['tools bun 1.4.4 GHSA-p268-p2w7-qr8x 1.4.5']);
});

test('every lockfile format gives the version, the lockfile that says so, and an indirect install', () => {
  const source = files => found(files).affected.map(a => `${a.version} ${a.source}`);
  const pkg = { 'package.json': { dependencies: { 'better-auth': '^1.7.0' } } };
  assert.deepEqual(source({ ...pkg, 'bun.lock': '{\n  "packages": {\n    "better-auth": ["better-auth@1.7.15", "", {}, "sha512-x"],\n  }\n}\n' }), ['1.7.15 bun.lock']);
  assert.deepEqual(source({ ...pkg, 'pnpm-lock.yaml': "packages:\n\n  better-auth@1.7.15:\n    resolution: {integrity: sha512-x}\n" }), ['1.7.15 pnpm-lock.yaml']);
  assert.deepEqual(source({ ...pkg, 'yarn.lock': 'better-auth@^1.7.0:\n  version "1.7.15"\n' }), ['1.7.15 yarn.lock']);
  assert.deepEqual(source({ 'package.json': {}, 'package-lock.json': npmLock({ 'better-auth': '1.7.15' }) }), ['1.7.15 package-lock.json'], 'installed by another package');
});

test('an alias counts as the package it installs, whatever name it has', () => {
  // Another package under the advised name: neither affected nor unknown.
  assert.deepEqual(found({
    'package.json': { dependencies: { 'better-auth': 'npm:@example/fork@1.7.1' } },
    'package-lock.json': npmLock({ 'better-auth': { name: '@example/fork', version: '1.7.1' } }),
  }), NONE);
  // The advised package under another name, in each lockfile format.
  const pkg = { 'package.json': { dependencies: { 'auth-old': 'npm:better-auth@1.7.15' } } };
  const locks = {
    'package-lock.json': JSON.stringify(npmLock({ 'auth-old': { name: 'better-auth', version: '1.7.15', resolved: 'https://registry.example.com/better-auth/-/better-auth-1.7.15.tgz' } })),
    'bun.lock': '{\n  "packages": {\n    "auth-old": ["better-auth@1.7.15", "", {}, "sha512-x"],\n  }\n}\n',
    'pnpm-lock.yaml': 'packages:\n\n  better-auth@1.7.15:\n    resolution: {integrity: sha512-x}\n',
    'yarn.lock': '"auth-old@npm:better-auth@1.7.15":\n  version "1.7.15"\n  resolved "https://registry.example.com/better-auth/-/better-auth-1.7.15.tgz#x"\n',
  };
  for (const [file, text] of Object.entries(locks)) assert.deepEqual(found({ ...pkg, [file]: text }).affected.map(a => `${a.version} ${a.source}`), [`1.7.15 ${file}`]);
  const berry = '__metadata:\n  version: 8\n\n"auth-old@npm:better-auth@1.7.15":\n  version: 1.7.15\n  resolution: "better-auth@npm:1.7.15"\n';
  assert.equal(found({ ...pkg, 'yarn.lock': berry }).affected.length, 1);
  assert.equal(found({ ...pkg, 'package-lock.json': { lockfileVersion: 1, dependencies: { 'auth-old': { version: 'npm:better-auth@1.7.15' } } } }).affected.length, 1);
  assert.deepEqual(found(pkg), { affected: [], could_not_tell: [{ package: 'better-auth', where: '.' }] });
});

test('a copy from a file, git or direct tarball source could not tell, whatever version it states', () => {
  const pkg = { 'package.json': { dependencies: { 'better-auth': 'file:vendor/better-auth.tgz' } } };
  for (const files of [
    { 'package-lock.json': npmLock({ 'better-auth': { version: '1.7.15', resolved: 'file:vendor/better-auth.tgz' } }) },
    { 'package-lock.json': npmLock({ 'better-auth': { version: '1.7.15', resolved: 'git+ssh://git@git.example.com/fork.git#abc' } }) },
    { 'bun.lock': '{ "packages": {\n    "better-auth": ["better-auth@vendor/better-auth.tgz", {}],\n  } }\n' },
    { 'package-lock.json': npmLock({ 'better-auth': { version: '1.7.15', resolved: 'https://files.example.com/better-auth-1.7.15.tgz' } }) },
    { 'yarn.lock': '"better-auth@https://files.example.com/better-auth-1.7.15.tgz":\n  version "1.7.15"\n  resolved "https://files.example.com/better-auth-1.7.15.tgz#x"\n' },
    { 'pnpm-lock.yaml': 'packages:\n\n  better-auth@file:vendor/better-auth.tgz:\n    resolution: {tarball: file:vendor/better-auth.tgz}\n    version: 1.7.15\n' },
    { 'yarn.lock': '"better-auth@file:vendor/better-auth.tgz":\n  version "1.7.15"\n  resolved "file:vendor/better-auth.tgz#x"\n' },
    { 'yarn.lock': '"better-auth@file:vendor/better-auth.tgz::locator=app":\n  version: 1.7.15\n  resolution: "better-auth@file:vendor/better-auth.tgz#x::locator=app"\n' },
  ]) assert.deepEqual(found({ ...pkg, ...files }), { affected: [], could_not_tell: [{ package: 'better-auth', where: '.' }] }, JSON.stringify(files));
});

test('pnpm overrides name versions to replace, not installs', () => {
  assert.deepEqual(found({ 'package.json': { dependencies: { 'better-auth': '^1.7.0' } },
    'pnpm-lock.yaml': "lockfileVersion: '9.0'\n\noverrides:\n  better-auth@1.7.15: 1.7.16\n\npackages:\n\n  better-auth@1.7.16:\n    resolution: {integrity: sha512-x}\n" }), NONE);
});

test('a workspace member is read from the lockfile that installs it: the root one that lists it, else its own', () => {
  const lock = (version, ...importers) => `lockfileVersion: '9.0'\n\nimporters:\n\n${importers.map(dir => `  ${dir}:\n    dependencies:\n      better-auth:\n        specifier: ^1.7.0\n        version: ${version}\n\n`).join('')}packages:\n\n  better-auth@${version}:\n    resolution: {integrity: sha512-x}\n`;
  const pkg = JSON.stringify({ dependencies: { 'better-auth': '^1.7.0' } }), space = "packages:\n  - 'apps/*'\n";
  const base = { 'package.json': pkg, 'pnpm-workspace.yaml': space, 'apps/web/package.json': pkg };
  const hit = where => [`${where} better-auth 1.7.15 GHSA-q747-mqgr-4gh7 1.7.16`];
  const own = { 'apps/web/pnpm-lock.yaml': lock('1.7.15', '.') };
  assert.deepEqual(short(found({ ...base, ...own, 'pnpm-lock.yaml': lock('1.7.16', '.') })), hit('apps/web'), 'the root lockfile does not list it');
  assert.deepEqual(short(found({ ...base, ...own })), hit('apps/web'), 'the root has no lockfile');
  assert.deepEqual(found({ ...base, ...own, 'pnpm-lock.yaml': lock('1.7.16', '.', 'apps/web') }), NONE, 'a leftover lockfile is not read');
  const pnpmItself = "---\nlockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    packageManagerDependencies:\n      pnpm:\n        specifier: 12.10.0\n        version: 12.10.0\n\n---\n";
  assert.deepEqual(found({ ...base, ...own, 'pnpm-lock.yaml': pnpmItself + lock('1.7.16', '.', 'apps/web') }), NONE, 'a lockfile of two documents, pnpm itself first');
  // The root's fixed version never stands for a member it does not install.
  assert.deepEqual(found({ ...base, 'pnpm-lock.yaml': lock('1.7.16', '.') }), { affected: [], could_not_tell: [{ package: 'better-auth', where: 'apps/web' }] });
  // A workspace of its own in a folder: its shared lockfile installs its members, and an unlisted one could not tell.
  const studio = importers => found({ 'package.json': {}, 'studio/package.json': pkg, 'studio/pnpm-workspace.yaml': "packages:\n  - 'web'\n",
    'studio/pnpm-lock.yaml': lock('1.7.16', ...importers), 'studio/web/package.json': pkg, 'studio/web/pnpm-lock.yaml': lock('1.7.15', '.') });
  assert.deepEqual(studio(['.', 'web']), NONE);
  assert.deepEqual(studio(['.']), { affected: [], could_not_tell: [{ package: 'better-auth', where: 'studio/web' }] });
});

// The same rule over generated pnpm workspaces. A model says which projects the root lockfile lists, which members hold a
// lockfile of their own and the version each one resolves; the layout says only how the lockfiles are written, so the
// expected answer never reads it. studio is a workspace of its own outside the root's patterns, with projects inside it, one
// inside another. Left out, with no documented answer: a pnpm version an advisory affects in pnpm's own document, and a
// member of the root inside another member's folder.
const [AFFECTED, FIXED] = ['1.7.15', '1.7.16'];
const workspaces = {
  draw(r) {
    const version = () => r.pick([AFFECTED, FIXED]), maybe = () => r.pick([null, version()]), flag = () => r.pick([true, false]);
    return {
      root: r.int(0, 4) ? version() : null, // null: the root has no lockfile
      members: ['apps/api', 'apps/docs', 'apps/web'].slice(0, r.int(0, 3)).map(dir => ({ dir, listed: maybe(), own: maybe() })),
      studio: maybe(), // null: studio has no lockfile
      inside: ['api', 'web', 'web/kit'].slice(0, r.int(0, 3)).map(dir => ({ dir, listed: maybe(), own: maybe() })),
      layout: { pnpmDocument: flag(), crlf: flag(), reversed: flag(), quote: r.pick(['', "'", '"']) },
    };
  },
  *shrink(model) {
    const { layout } = model;
    for (const group of ['members', 'inside'])
      for (let i = 0; i < model[group].length; i++) yield { ...model, [group]: model[group].filter((_, at) => at !== i) };
    for (const [key, value] of Object.entries(layout)) if (value) yield { ...model, layout: { ...layout, [key]: key === 'quote' ? '' : false } };
    const simpler = version => ({ [AFFECTED]: [null, FIXED], [FIXED]: [null] }[version] ?? []);
    if (model.root === AFFECTED) yield { ...model, root: FIXED };
    for (const studio of simpler(model.studio)) yield { ...model, studio };
    for (const group of ['members', 'inside'])
      for (let i = 0; i < model[group].length; i++)
        for (const key of ['listed', 'own'])
          for (const version of simpler(model[group][i][key]))
            yield { ...model, [group]: model[group].map((m, at) => (at === i ? { ...m, [key]: version } : m)) };
  },
};
function pnpmLock(importers, { pnpmDocument, crlf, reversed, quote }) {
  const document = (field, name, list) => [`lockfileVersion: '9.0'`, '', 'importers:', '',
    ...(reversed ? [...list].reverse() : list).flatMap(([dir, version]) => [`  ${quote}${dir}${quote}:`, `    ${field}:`, `      ${name}:`,
      `        specifier: ^${version}`, `        version: ${version}`, '']),
    'packages:', '', ...[...new Set(list.map(([, version]) => version))].flatMap(version =>
      [`  ${quote}${name}@${version}${quote}:`, '    resolution: {integrity: sha512-x}', ''])];
  return [...(pnpmDocument ? ['---', ...document('packageManagerDependencies', 'pnpm', [['.', '12.10.0']]), '---'] : []),
    ...document('dependencies', 'better-auth', importers)].join(crlf ? '\r\n' : '\n');
}
function rendered({ root, members, studio, inside, layout }) {
  const pkg = JSON.stringify({ dependencies: { 'better-auth': '^1.7.0' } }), files = {};
  const workspace = (at, patterns, version, projects) => {
    files[`${at}/package.json`] = pkg;
    files[`${at}/pnpm-workspace.yaml`] = `packages:\n  - '${patterns}'\n`;
    if (version) files[`${at}/pnpm-lock.yaml`] = pnpmLock([['.', version], ...projects.filter(m => m.listed).map(m => [m.dir, m.listed])], layout);
    for (const { dir, own } of projects) {
      files[`${at}/${dir}/package.json`] = pkg;
      if (own) files[`${at}/${dir}/pnpm-lock.yaml`] = pnpmLock([['.', own]], layout);
    }
  };
  workspace('/r', 'apps/*', root, members);
  workspace('/r/studio', '**', studio, inside);
  return files;
}
// Each project installs from one lockfile, named by its folder, or from none. A lockfile is reported once, whichever of
// its projects brings the affected version. A project inside studio is looked at only for a lockfile of its own: one that
// studio's lockfile lists installs from there, and one inside another project with a lockfile that does not list it could
// not tell.
function expected({ root, members, studio, inside }) {
  const projects = [{ where: '.', from: root && '.', version: root }, ...members.map(({ dir, listed, own }) =>
    (root && listed ? { where: dir, from: '.', version: listed } : { where: dir, from: own && dir, version: own }))];
  if (studio) projects.push({ where: 'studio', from: 'studio', version: studio });
  for (const { dir, listed, own } of inside) {
    const where = `studio/${dir}`;
    if (studio && listed) projects.push({ where, from: 'studio', version: listed });
    else if (own) projects.push(studio || (dir === 'web/kit' && inside.some(m => m.dir === 'web' && m.own)) ? { where, from: null } : { where, from: where, version: own });
  }
  return {
    affected: [...new Set(projects.filter(p => p.version === AFFECTED).map(p => p.from))].map(where =>
      `${where} pnpm-lock.yaml better-auth ${AFFECTED} GHSA-q747-mqgr-4gh7 ${FIXED}`).sort(),
    could_not_tell: projects.filter(p => !p.from).map(p => `${p.where} better-auth`).sort(),
  };
}
test('in any pnpm workspace, each project is read from the lockfile that installs it, however pnpm lays the file out', t => {
  let runs = 0, twoDocuments = 0, listing = 0, nested = 0, unlisted = 0;
  forAll(workspaces, model => {
    runs++;
    if (model.root && model.layout.pnpmDocument) {
      twoDocuments++;
      if (model.members.some(m => m.listed)) listing++;
    }
    if (model.studio && model.inside.some(m => m.listed && m.own)) nested++;
    if (model.studio && model.inside.some(m => !m.listed && m.own)) unlisted++;
    const { affected, could_not_tell } = scan('/r', ONE_ROW, memfs(rendered(model))).advisories;
    assert.deepEqual({
      affected: affected.map(a => `${a.where} ${a.source} ${a.package} ${a.version} ${a.id} ${a.fixed}`),
      could_not_tell: could_not_tell.map(c => `${c.where} ${c.package}`),
    }, expected(model));
  }, { seed: 7, runs: 300 });
  t.diagnostic(`${runs} workspaces: ${twoDocuments} root lockfiles of two documents, ${listing} of them listing a member; ${nested} nested workspaces listing a project with a lockfile of its own, ${unlisted} not listing one`);
  assert.ok(listing >= 50, 'the two-document layout is drawn often enough to matter');
  assert.ok(nested >= 40 && unlisted >= 40, 'nested workspaces are drawn often enough to matter');
});

test('a nested project with its own lockfile is read; a workspace member and a test fixture are not', () => {
  const nested = using('better-auth', '1.7.15');
  const files = { 'package.json': {}, 'package-lock.json': npmLock({}) };
  for (const [name, text] of Object.entries(nested)) for (const at of ['tools/admin', 'test/fixtures/old', '.cache/x']) files[`${at}/${name}`] = text;
  assert.deepEqual(short(found(files)), ['tools/admin better-auth 1.7.15 GHSA-q747-mqgr-4gh7 1.7.16']);
  const member = { 'package.json': { workspaces: ['apps/*'] }, 'package-lock.json': { lockfileVersion: 3, packages: { ...npmLock({ 'better-auth': '1.7.16' }).packages, 'apps/web': {} } },
    'apps/web/package.json': nested['package.json'], 'apps/web/package-lock.json': nested['package-lock.json'] };
  assert.deepEqual(found(member), NONE, 'a member installs from the root lockfile; its leftover one is not read');
});

test('a declared package with no resolved version could not tell, never safe or vulnerable, and its spec is not printed', () => {
  const spec = 'git+https://user:synthetic-token@git.example.com/better-auth.git#v1.7.1';
  for (const files of [
    { 'package.json': { dependencies: { 'better-auth': '1.7.1' } } },
    { 'package.json': { dependencies: { 'better-auth': '1.7.1' } }, 'bun.lockb': 'binary' },
    { 'package.json': { dependencies: { 'better-auth': spec } }, 'package-lock.json': npmLock({ 'better-auth': spec }) },
  ]) {
    const result = scan(repo(files), CATALOGUE);
    assert.deepEqual(result.advisories, { affected: [], could_not_tell: [{ package: 'better-auth', where: '.' }] });
    const text = summary(result, '/synthetic');
    assert.match(text, /^advisories: 0 affected, 1 could not tell \(curated subset; run osv-scanner for full lockfile CVEs; not counted in questions\)\.\n {2}better-auth \(package\.json\): could not tell; /m);
    assert.ok(!`${text}${JSON.stringify(result)}`.includes('synthetic-token'), 'a declared spec is never printed');
  }
  // Two copies, one of them unreadable: the readable one still counts.
  assert.equal(found({ ...using('better-auth', '1.7.15', spec) }).affected.length, 1);
});

test('the block prints before the questions, --json carries the same data, and neither a question nor the exit code changes', () => {
  // The affected version runs in a real process, for its exit code; the fixed one in this process.
  const run = (version, ...args) => {
    const cwd = repo(using('better-auth', version));
    const r = version === '1.7.15' ? spawnSync(process.execPath, [ENG, 'scan', ...args], { cwd, encoding: 'utf8', timeout: 60000 }) : engIn(CATALOGUE)(cwd, 'scan', ...args);
    assert.deepEqual([r.status, r.stderr], [0, '']);
    return r.stdout;
  };
  const text = run('1.7.15'), [expo, row] = ['GHSA-4wq4-2ppv-q3hg', Q747].map(id => ROWS.find(r => r.id === id));
  assert.ok(text.includes(`\nadvisories: 2 affected (curated subset; run osv-scanner for full lockfile CVEs; not counted in questions).\n  better-auth 1.7.15 (package-lock.json): ${expo.id}, critical, fixed in 1.7.16; ${expo.condition}\n  better-auth 1.7.15 (package-lock.json): ${row.id}, high, fixed in 1.7.16; ${row.condition}\n`));
  assert.ok(text.indexOf('\nadvisories:') < text.indexOf('\nquestions:'));
  const [bad, good] = ['1.7.15', '1.7.16'].map(version => JSON.parse(run(version, '--json')));
  assert.deepEqual(bad.advisories.affected, [[expo, 'critical'], [row, 'high']].map(([from, severity]) => ({ package: 'better-auth', version: '1.7.15', where: '.', source: 'package-lock.json',
    fixed: '1.7.16', id: from.id, severity, condition: from.condition, option: from.option })));
  assert.deepEqual(good.advisories, NONE);
  assert.deepEqual(bad.questions, good.questions);
  assert.doesNotMatch(run('1.7.16'), /^advisories:/m, 'with nothing to say there is no block');
});

test('affected versions print worst first', () => {
  const result = found({ 'package.json': {}, 'package-lock.json': npmLock({ 'better-auth': '1.7.15', vite: '7.3.7' }) });
  assert.deepEqual(result.affected.map(a => a.severity), ['critical', 'high']);
});

test('several versions of one package print in one order, by lockfile then version as text, however the lockfiles list them', () => {
  const versions = ['1.7.9', '1.7.15', '1.7.10'], sorted = ['1.7.10', '1.7.15', '1.7.9'];
  for (const list of [versions, [...versions].reverse()]) {
    const result = found({ 'package.json': {},
      'yarn.lock': list.map(version => `better-auth@${version}:\n  version "${version}"\n`).join('\n'),
      'package-lock.json': npmLock(Object.fromEntries(list.map((version, i) => [`other-${i}/node_modules/better-auth`, version]))) });
    assert.deepEqual(result.affected.map(a => `${a.source} ${a.version}`), ['package-lock.json', 'yarn.lock'].flatMap(file => sorted.map(version => `${file} ${version}`)));
  }
});

test('compareVersions follows SemVer precedence and refuses anything that is not a full version', () => {
  const order = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.1', '1.2.0', '1.10.0', '2.0.0'];
  order.forEach((a, i) => order.forEach((b, j) => assert.equal(Math.sign(compareVersions(a, b)), Math.sign(i - j), `${a} vs ${b}`)));
  for (const bad of ['1.0', 'v1.0.0', '^1.0.0', '01.0.0', '1.0.0+build', '', null, 7]) assert.equal(compareVersions(bad, '1.0.0'), null, String(bad));
});

test('the loader refuses a malformed advisory row', () => {
  const row = { id: 'GHSA-2222-3333-4444', package: 'kit-example', severity: 'high', ranges: [{ introduced: '1.0.0', fixed: '1.2.0' }], condition: 'any use' };
  const load = rows => () => parseDomain({ version: 1, domain: 'stack', areas: { web_ui: { question: 'Which?', options: [
    { id: 'a', name: 'a', state: 'default', when: 'w', why: 'y', pointers: { docs: 'https://example.com/' }, advisories: rows }] } } }, 'stack');
  assert.doesNotThrow(load([row]));
  for (const [rows, message] of [
    [[], /not a non-empty list/], [[row, row], /repeats/], [[{ ...row, note: 'x' }], /note is not one of/],
    [[{ ...row, id: 'GHSA-1' }], /not a GHSA or CVE id/], [[{ ...row, package: 'Kit Example' }], /not an npm package name/],
    [[{ ...row, severity: 'moderate' }], /severity is not/], [[{ ...row, condition: 'a\nb' }], /not one line/],
    [[{ ...row, ranges: [{ introduced: '1.0.0' }] }], /not \{introduced, fixed\}/],
    [[{ ...row, ranges: [{ introduced: '1.0', fixed: '1.2.0' }] }], /two full versions/],
    [[{ ...row, ranges: [{ introduced: '1.2.0', fixed: '1.2.0' }] }], /not below fixed/],
  ]) assert.throws(load(rows), message);
});

// Release rule (0.66.0): an advisory the catalogue names is one the scan can act on. An id with no row says why here. An id
// the daily upstream watch marks reviewed is in standard/ too, so this covers those, unless the stated floor is already past its fix.
const NO_ROW = {
  'GHSA-h33g-pfhj-x3jx': 'Bloodshot, a tool installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-997x-r2vh-w8r5': 'a PyPI package, and the scan resolves npm lockfiles only',
  'GHSA-69fq-xp46-6x23': 'a Go module and GitHub Actions, reported as the rejected option trivy',
  'GHSA-g7cv-rxg3-hmpx': 'malware in about 80 exact package versions, since removed from npm; cited as a source in failure-modes.yml',
  'GHSA-v428-q8gr-cfpg': 'an editor, not a package a repo installs',
  'GHSA-48ww-rqpp-2mgm': 'Firecracker, a host binary, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-88vw-p7pp-r9v8': 'mise, a tool installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-jg86-mxm3-g2xj': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-6hgx-547f-566m': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-hx98-jqvw-jc2w': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-8f2p-m5hr-pj66': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-7v7q-6j9q-867j': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-grfh-x6xf-757m': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-g3q9-9p8c-499c': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-3fm7-8g2x-5g6g': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-cjp6-mwgm-9966': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-2vp4-jg9f-vfq2': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-xh9g-vrx9-f333': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-xwp3-m7f9-496g': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-q6xh-4cr9-gqgc': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-g7fm-gc7q-44g5': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-mq3g-3x9j-x2rh': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-fh5c-w35h-j4m2': 'Blood, a compiler installed on the machine, not a package a repo installs; the upstream watch follows its advisories',
  'GHSA-wmqp-mjqx-wrvr': 'mcp-server-git, a PyPI package, and the scan resolves npm lockfiles only; cited as an example of a leaking error path',
  'GHSA-r9w7-75q6-r884': 'cron-parser inside @convex-dev/crons, which has no fixed release to upgrade to; the upstream watch follows that package',
};
test('every GHSA id standard/ names has a row or a stated reason', () => {
  const rows = new Set(ROWS.map(row => row.id)), named = new Set();
  for (const file of fs.readdirSync(path.join(ROOT, 'standard'), { recursive: true }).filter(f => f.endsWith('.json')))
    for (const [id] of fs.readFileSync(path.join(ROOT, 'standard', file), 'utf8').matchAll(/GHSA(?:-[0-9a-z]{4}){3}/g)) named.add(id);
  assert.ok(named.size >= 10);
  assert.deepEqual([...named].filter(id => !rows.has(id) && !Object.hasOwn(NO_ROW, id)), [], 'add an advisories: row to the option, or a reason to NO_ROW');
  assert.deepEqual(Object.keys(NO_ROW).filter(id => rows.has(id) || !named.has(id)), [], 'a stale reason');
});

const decided = yaml => scan(repo({ 'eng.config.yml': `decisions:\n${yaml}` }), CATALOGUE);
const drift = result => result.questions.filter(q => q.retired).map(q => q.area);
const NA = key => `  ${key}:\n    choice: not-applicable\n    reason: "synthetic: a web app only"\n`;

test('a split key answered not-applicable carries over to every new area: no question, one quiet line', () => {
  const result = decided(NA('native_terminal'));
  assert.deepEqual(result.questions.filter(q => ['native_terminal', 'mobile', 'desktop', 'terminal_ui'].includes(q.area)), []);
  assert.deepEqual(result.carried_over, [{ key: 'native_terminal', answer: 'not-applicable', into: ['stack/mobile', 'stack/desktop', 'stack/terminal_ui'] }]);
  assert.match(summary(result, '/synthetic'), /^carried over: 1 .*\n {2}decisions\.native_terminal \(not-applicable\): still answers stack\/mobile, stack\/desktop, stack\/terminal_ui; move it there$/m);
  // A new area with a record of its own keeps it, and the old answer covers the rest.
  assert.deepEqual(decided(`${NA('native_terminal')}  desktop:\n    choice: electron\n    reason: "synthetic"\n`).carried_over[0].into, ['stack/mobile', 'stack/terminal_ui']);
});

test('a carried answer reads exactly as the same answer recorded under each new area', () => {
  const files = { 'package.json': { dependencies: { expo: '^57.0.0', electron: '^40.0.0' } } };
  const asked = yaml => scan(repo({ ...files, 'eng.config.yml': `decisions:\n${yaml}` }), CATALOGUE).questions;
  assert.deepEqual(asked(NA('native_terminal')), asked(['mobile', 'desktop', 'terminal_ui'].map(NA).join('')));
});

test('a pick, a missing reason or a half-answered new area is ambiguous and still drifts', () => {
  for (const yaml of [
    '  native_terminal:\n    choice: rune\n    reason: "synthetic"\n',
    '  native_terminal:\n    choice: outside-catalogue\n    using: "SyntheticKit"\n    reason: "synthetic"\n',
    '  native_terminal:\n    choice: not-applicable\n',
    `${NA('native_terminal')}  desktop:\n    choice: electron\n`,
  ]) {
    const result = decided(yaml);
    assert.deepEqual([drift(result), result.carried_over], [['native_terminal'], []], yaml);
  }
});

test('a renamed key carries its whole valid record; with the new key also recorded, or an unknown pick, it drifts', () => {
  const pick = (key, choice) => `  ${key}:\n    choice: ${choice}\n    reason: "synthetic"\n`;
  const at = result => result.questions.filter(q => /runners/.test(q.area)).map(q => q.kind);
  const carried = decided(pick('runners', 'self-hosted'));
  assert.deepEqual([at(carried), carried.carried_over], [[], [{ key: 'runners', answer: 'self-hosted', into: ['delivery/ci_runners'] }]]);
  assert.ok(at(decided(pick('runners', 'self-hosted') + pick('ci_runners', 'self-hosted'))).includes('drift'));
  assert.ok(at(decided(pick('runners', 'no-such-option'))).length > 0);
});

test('a folded key is quiet once its area is answered and lists every old pick, and drifts until then', () => {
  const sweep = '  garbage_collection:\n    choice: golden-principle-sweep\n    reason: "synthetic"\n';
  const codebase = ids => `  codebase:\n    choices: [${ids}]\n    reason: "synthetic"\n    reviewed_epoch: 2\n`;
  assert.deepEqual(drift(decided(sweep)), ['garbage_collection']);
  assert.deepEqual(drift(decided(sweep + codebase('repo-walls-ratchets'))), ['garbage_collection'], 'the old pick is not listed yet');
  const done = decided(sweep + NA('state_machines') + codebase('repo-walls-ratchets, golden-principle-sweep'));
  assert.deepEqual([drift(done), done.carried_over.map(c => c.key)], [[], ['garbage_collection', 'state_machines']]);
  // Each old key is judged on its own: an unfinished one drifts and does not hold back a finished one.
  const half = decided(sweep + NA('state_machines') + codebase('repo-walls-ratchets'));
  assert.deepEqual([drift(half), half.carried_over.map(c => c.key)], [['garbage_collection'], ['state_machines']]);
  // Two outside-catalogue records may name different tools, so the new one never stands for the old.
  const outside = (key, using) => `  ${key}:\n    choice: outside-catalogue\n    using: "${using}"\n    reason: "synthetic"\n`;
  assert.deepEqual(drift(decided(outside('state_machines', 'SyntheticCharts') + outside('codebase', 'SyntheticChecklist'))), ['state_machines']);
});

// Release rule (0.66.0): every area id a release has shipped is still an area, or has a carry-over entry in lib/scan.mjs
// naming the live areas its answer goes to. A new area is added here in the release that ships it.
const SHIPPED = `
  agent_sandboxes agent_surface agent_workflow ai_llm app_config auth backend billing boundaries business_logic
  check ci_gate ci_runners codebase crons data database data_shape delivery_roles desktop edge email
  environments errors feature_flags garbage_collection hosting human_review install_shape language mobile
  native_terminal notifications object_storage observability olap package_manager pre_prod_gates
  product_analytics prose queues release_cutting research_tools reversibility review_triage runners search
  secrets security state_machines supply_chain edge_and_abuse app_and_ci agent_trust static_analysis system_of_record terminal_ui test_policy tool_manager
  upstream_brain verification web_ui primitives_and_tokens interaction_and_a11y visual_verification creative_tools
`.trim().split(/\s+/);
test('a release that retires, splits or renames an area ships its carry-over map', () => {
  const live = CATALOGUE.areas.map(area => area.id);
  assert.deepEqual(live.filter(id => !SHIPPED.includes(id)), [], 'a new area: add it to SHIPPED');
  assert.deepEqual(SHIPPED.filter(id => !live.includes(id)).sort(), Object.keys(CARRY_OVER).sort(), 'a key that is gone needs an entry in RENAMED_AREAS, FOLDED_AREAS, SPLIT_AREAS or DROPPED_AREAS');
  for (const [key, into] of Object.entries(CARRY_OVER))
    assert.ok((into.length > 0) !== DROPPED_KEYS.includes(key) && into.every(id => live.includes(id)), `${key} goes to live areas, or is dropped: ${into}`);
});

// 0.69.0 dropped stack/install_shape. Every existing record there, in any shape, stays quiet: no question, one line.
test('any record under a dropped area key raises nothing and is listed to delete', () => {
  for (const [record, answer] of [
    ['    choice: one-standard-machine-tool\n    reason: "synthetic"\n', 'one-standard-machine-tool'],
    ['    choice: not-applicable\n    reason: "synthetic"\n', 'not-applicable'],
    ['    choice: outside-catalogue\n    using: "SyntheticTool"\n    reason: "synthetic"\n', 'outside-catalogue'],
    ['    choice: one-standard-machine-tool\n', 'one-standard-machine-tool'],
    ['    reviewed_epoch: 9\n', null],
  ]) {
    const result = scan(repo({ 'eng.config.yml': `decisions:\n  install_shape:\n${record}` }), CATALOGUE);
    const bare = scan(repo({ 'eng.config.yml': 'decisions: {}\n' }), CATALOGUE);
    assert.deepEqual(result.questions.map(q => [q.area, q.kind]), bare.questions.map(q => [q.area, q.kind]), record);
    assert.deepEqual(result.carried_over.map(c => [c.key, c.into]), [['install_shape', []]]);
    if (answer) assert.equal(result.carried_over[0].answer, answer);
    assert.match(summary(result, '.'), /^ {2}decisions\.install_shape.*: the standard no longer asks this; delete it$/m);
  }
  for (const text of ['one-standard-machine-tool', '[]', 'null'])
    assert.deepEqual(scan(repo({ 'eng.config.yml': `decisions:\n  install_shape: ${text}\n` }), CATALOGUE).questions.filter(q => /install_shape/.test(JSON.stringify(q))), [], text);
});
