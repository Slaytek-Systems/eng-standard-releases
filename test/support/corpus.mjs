// The adversarial corpus of test/silence-guard.test.mjs: repo shapes that once made eng scan drop a warning or raise a
// false one, or that a review found could. Every package, repo and advisory is invented. The lockfiles in test/corpus/
// were written by the package managers themselves (npm 11.19.1, pnpm 9.15.9, Bun 1.4.5, Yarn 4.19.0, 24 Dec 2026) for one
// small workspace, then given invented package names, a reserved host and placeholder checksums.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('../corpus', import.meta.url).pathname);
// In the workspace apps/web installs kit 4.1.4, which the advisory affects, and apps/docs installs a fork under kit's name.
export const captured = name => Object.fromEntries(fs.readdirSync(path.join(ROOT, name), { recursive: true })
  .filter(file => fs.statSync(path.join(ROOT, name, file)).isFile()).sort().map(file => [file, fs.readFileSync(path.join(ROOT, name, file), 'utf8')]));
const without = (files, ...names) => Object.fromEntries(Object.entries(files).filter(([file]) => !names.includes(file)));

// One project that declares kit, and lockfiles that give it one version.
const pkg = (spec = '^4.0.0', over = {}) => ({ name: 'solo', dependencies: { kit: spec }, ...over });
const npm = (version, over = {}) => ({ lockfileVersion: 3, packages: { '': { name: 'solo' }, 'node_modules/kit': { version, resolved: `https://registry.example.com/kit/-/kit-${version}.tgz`, ...over } } });
const pnpm = (version, { dir = '.', spec = '^4.0.0', name = 'kit' } = {}) => `lockfileVersion: '9.0'\n\nimporters:\n\n  ${dir}:\n    dependencies:\n      kit:\n        specifier: '${spec}'\n        version: ${
  name === 'kit' ? version : `'${name}@${version}'`}\n\npackages:\n\n  '${name}@${version}':\n    resolution: {integrity: sha512-synthetic}\n\nsnapshots:\n\n  '${name}@${version}': {}\n`;
const bun = version => `{\n  "lockfileVersion": 1,\n  "packages": {\n    "kit": ["kit@${version}", "", {}, "sha512-synthetic"],\n  }\n}\n`;
const yarn = version => `kit@^4.0.0:\n  version "${version}"\n  resolved "https://registry.example.com/kit/-/kit-${version}.tgz"\n`;
// kit reached only through another package: nothing declares it, so a lockfile is the only file that can name it.
const OUTER = { name: 'solo', dependencies: { outer: '^1.0.0' } };
const through = version => { const lock = npm(version); return { ...lock, packages: { ...lock.packages, 'node_modules/outer': { version: '1.0.0', dependencies: { kit: '^4.0.0' } } } }; };
const OWN_LOCK = { 'package.json': { name: 'acme', workspaces: ['apps/*'] }, 'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n", 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n",
  'apps/one/package.json': OUTER, 'apps/one/pnpm-lock.yaml': "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n      outer:\n        specifier: ^1.0.0\n        version: 1.0.0\n\npackages:\n\n  kit@4.1.4:\n    resolution: {integrity: sha512-synthetic}\n\n  outer@1.0.0:\n    resolution: {integrity: sha512-synthetic}\n" };
const FORK = { spec: 'catalog:', name: '@example/fork' };
// On this branch, with gitBranchLockfile, pnpm installs from pnpm-lock.update-kit.yaml.
const ON_BRANCH = { '.git/HEAD': 'ref: refs/heads/update-kit\n' };
// pnpm's files as a repo leaves them behind: the catalog puts a fork under kit's name, and the old lockfile agrees.
const LEFTOVER = { 'package.json': pkg('catalog:'), 'pnpm-workspace.yaml': "catalog:\n  kit: 'npm:@example/fork@2.0.20'\n", 'pnpm-lock.yaml': pnpm('2.0.20', FORK) };
const leftover = (files = {}, manifest = {}) => ({ ...LEFTOVER, 'package.json': pkg('catalog:', manifest), ...files });

const steps = { 'runs-on': 'ubuntu-24.04', 'timeout-minutes': 10, steps: [{ run: 'npm test' }] };
const workflow = over => ({ on: ['push', 'pull_request'], concurrency: { group: 'ci', 'cancel-in-progress': true }, jobs: { test: steps }, ...over });

// { name, files, installs, expect }. installs is the truth about kit: 'affected' (an affected version is what the repo
// installs), 'unknown' (the files cannot settle it) or 'safe'. expect is what eng scan prints: affected as
// "<where> <version> <source>", could_not_tell as "<where>", leads as "<kind> <workflow>:<jobs>" and gains as versions.
// An empty list is left out. gap: why a repo that is not safe prints nothing today; the guard fails once it prints again.
export const CORPUS = [
  // ---- what each package manager writes
  { name: 'npm workspace', files: captured('npm'), installs: 'affected', expect: { affected: ['. 4.1.4 package-lock.json'], gains: ['4.1.4'] } },
  { name: 'pnpm workspace', files: captured('pnpm'), installs: 'affected', expect: { affected: ['. 4.1.4 pnpm-lock.yaml'], gains: ['4.1.4'] } },
  { name: 'pnpm workspace with catalogs', files: captured('pnpm-catalog'), installs: 'affected', expect: { affected: ['. 4.1.4 pnpm-lock.yaml'], gains: ['4.1.4'] } },
  { name: 'Bun workspace with catalogs in package.json', files: captured('bun-catalog'), installs: 'affected', expect: { affected: ['. 4.1.4 bun.lock'], gains: ['4.1.4'] } },
  { name: 'Yarn workspace with catalogs in .yarnrc.yml', files: captured('yarn-catalog'), installs: 'affected', expect: { affected: ['. 4.1.4 yarn.lock'] } },
  { name: 'one project, fixed version', files: { 'package.json': pkg(), 'package-lock.json': npm('4.1.5') }, installs: 'safe', expect: {} },

  // ---- moving between package managers
  { name: 'moved to Bun, npm lockfile left behind', files: { 'package.json': pkg(), 'bun.lock': bun('4.1.4'), 'package-lock.json': npm('4.1.5') }, installs: 'affected', expect: { affected: ['. 4.1.4 bun.lock'] } },
  { name: 'moved to pnpm, the old npm lockfile is the affected one', files: { 'package.json': pkg(), 'pnpm-lock.yaml': pnpm('4.1.5'), 'package-lock.json': npm('4.1.4') }, installs: 'unknown', expect: { affected: ['. 4.1.4 package-lock.json'] } },
  { name: 'moved to Yarn, pnpm lockfile left behind', files: { 'package.json': pkg(), 'yarn.lock': yarn('4.1.4'), 'pnpm-lock.yaml': pnpm('4.1.5') }, installs: 'affected', expect: { affected: ['. 4.1.4 yarn.lock'] } },
  { name: 'moving to Bun: declared, no Bun lockfile yet', files: leftover({}, { packageManager: 'bun@1.4.5' }), installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'moving to Bun: declared in devEngines only', files: leftover({}, { devEngines: { packageManager: { name: 'bun', version: '1.4.5' } } }), installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'moving to Bun: only a catalog in package.json says so', files: leftover({}, { workspaces: { packages: [], catalog: { kit: '4.1.4' } } }), installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'moved to Bun with a binary lockfile', files: leftover({ 'bun.lockb': 'binary' }), installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'moving to Yarn: only .yarnrc.yml says so', files: leftover({ '.yarnrc.yml': 'catalog:\n  kit: 4.1.4\n' }), installs: 'unknown', expect: { could_not_tell: ['.'] } },

  // ---- the Bun a repo pins, which no lockfile installs (here installs is the truth about bun)
  { name: 'Bun pinned at an affected version', files: { 'package.json': { name: 'solo', packageManager: 'bun@1.4.4' }, 'bun.lock': bun('4.1.5') }, installs: 'affected', expect: { affected: ['. 1.4.4 package.json packageManager'] } },
  { name: 'Bun pinned at an affected version in devEngines', files: { 'package.json': { name: 'solo', devEngines: { packageManager: { name: 'bun', version: '1.4.4' } } }, 'bun.lock': bun('4.1.5') }, installs: 'affected', expect: { affected: ['. 1.4.4 package.json devEngines.packageManager'] } },
  { name: 'Bun pinned at the fixed version', files: { 'package.json': { name: 'solo', packageManager: 'bun@1.4.5' }, 'bun.lock': bun('4.1.5') }, installs: 'safe', expect: {} },
  { name: 'Bun pinned by a range', files: { 'package.json': { name: 'solo', packageManager: 'bun@1' }, 'bun.lock': bun('4.1.5') }, installs: 'unknown', expect: { could_not_tell: ['.'] } },

  // ---- pnpm settings that change which lockfile counts
  // What pnpm 9.15.9, 10.34.10, 11.29.1 and 12.30.1 do with each, run on 24 Dec 2026 (8.15.9 as well for which file is
  // written). Up to pnpm 10 .npmrc sets all of these, and npm's package-lock=false turns pnpm's lockfile off too; from 11
  // only pnpm-workspace.yaml does. On a detached HEAD 9 and 10 install from pnpm-lock.yaml, 11 and 12 from the branch
  // lockfile. So a repo that sets one is never settled by its pnpm-lock.yaml, whichever pnpm runs.
  { name: 'pnpm branch lockfile, catalog alias in the main one', files: leftover({ ...ON_BRANCH, 'pnpm-workspace.yaml': `${LEFTOVER['pnpm-workspace.yaml']}gitBranchLockfile: true\n`, 'pnpm-lock.update-kit.yaml': pnpm('4.1.4', { spec: 'catalog:' }) }), installs: 'affected', expect: { could_not_tell: ['.'] } },
  { name: 'pnpm lockfileDir, catalog alias in the old root lockfile', files: leftover({ 'pnpm-workspace.yaml': `${LEFTOVER['pnpm-workspace.yaml']}lockfileDir: .locks\n`, '.locks/pnpm-lock.yaml': pnpm('4.1.4', { spec: 'catalog:', dir: '..' }) }), installs: 'affected', expect: { could_not_tell: ['.'] } },
  { name: 'pnpm lockfile=false, catalog alias in the old root lockfile', files: leftover({ '.npmrc': 'lockfile=false\n' }), installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'pnpm branch lockfile, fixed version in the main one', files: { ...ON_BRANCH, 'package.json': pkg(), 'pnpm-workspace.yaml': 'gitBranchLockfile: true\n', 'pnpm-lock.yaml': pnpm('4.1.5'), 'pnpm-lock.update-kit.yaml': pnpm('4.1.4') }, installs: 'affected', expect: { could_not_tell: ['.'] } },
  { name: 'pnpm branch lockfile, set in .npmrc', files: { ...ON_BRANCH, 'package.json': pkg(), '.npmrc': 'git-branch-lockfile=true\n', 'pnpm-lock.yaml': pnpm('4.1.5'), 'pnpm-lock.update-kit.yaml': pnpm('4.1.4') }, installs: 'affected', expect: { could_not_tell: ['.'] } },
  { name: 'pnpm branch lockfiles on, none written yet', files: { ...ON_BRANCH, 'package.json': pkg(), 'pnpm-workspace.yaml': 'gitBranchLockfile: true\n', 'pnpm-lock.yaml': pnpm('4.1.5') }, installs: 'safe', expect: {} },
  { name: 'pnpm lockfileDir, fixed version in the old root lockfile', files: { 'package.json': pkg(), 'pnpm-workspace.yaml': 'lockfileDir: .locks\n', 'pnpm-lock.yaml': pnpm('4.1.5'), '.locks/pnpm-lock.yaml': pnpm('4.1.4', { dir: '..' }) }, installs: 'affected', expect: { could_not_tell: ['.'] } },
  { name: 'pnpm lockfile-dir in .npmrc, fixed version in the old root lockfile', files: { 'package.json': pkg(), '.npmrc': '; shared\nlockfile-dir = "../locks"\n', 'pnpm-lock.yaml': pnpm('4.1.5') }, installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'pnpm lockfileDir that names the root itself', files: { 'package.json': pkg(), 'pnpm-workspace.yaml': 'lockfileDir: ./\n', '.npmrc': 'lockfile-dir=.\n', 'pnpm-lock.yaml': pnpm('4.1.5') }, installs: 'safe', expect: {} },
  { name: 'pnpm lockfile=false, fixed version in the old root lockfile', files: { 'package.json': pkg(), '.npmrc': 'lockfile=false\n', 'pnpm-lock.yaml': pnpm('4.1.5') }, installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'pnpm lockfile: false in pnpm-workspace.yaml', files: { 'package.json': pkg(), 'pnpm-workspace.yaml': 'lockfile: false\n', 'pnpm-lock.yaml': pnpm('4.1.5') }, installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'pnpm lockfile options in pnpm-workspace.yaml, which leave it on', files: { 'package.json': pkg(), 'pnpm-workspace.yaml': 'lockfile:\n  includeResolutionSettings: true\n', '.npmrc': 'lockfile=true\npackage-lock=false\n', 'pnpm-lock.yaml': pnpm('4.1.5') }, installs: 'safe', expect: {} },
  { name: 'npm\'s package-lock=false turns pnpm\'s lockfile off', files: { 'package.json': pkg(), '.npmrc': 'package-lock=false\n', 'pnpm-lock.yaml': pnpm('4.1.5') }, installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'pnpm lockfile=false, affected version in the old root lockfile', files: { 'package.json': pkg(), '.npmrc': 'lockfile=false\n', 'pnpm-lock.yaml': pnpm('4.1.4') }, installs: 'unknown', expect: { affected: ['. 4.1.4 pnpm-lock.yaml'], could_not_tell: ['.'] } },
  { name: 'pnpm workspace with lockfile=false', files: { ...captured('pnpm'), '.npmrc': 'lockfile=false\n' }, installs: 'unknown', expect: { affected: ['. 4.1.4 pnpm-lock.yaml'], could_not_tell: ['apps/web'] } },
  { name: 'pnpm lockfile=false at the root, over a member\'s own lockfile', files: { 'package.json': { name: 'acme' }, '.npmrc': 'shared-workspace-lockfile=false\nlockfile=false\n', 'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n", 'apps/api/package.json': pkg(), 'apps/api/pnpm-lock.yaml': pnpm('4.1.5') }, installs: 'unknown', expect: { could_not_tell: ['apps/api'] } },

  // ---- lockfiles in more than one folder
  { name: 'leftover lockfile in a workspace member', files: { ...captured('pnpm'), 'apps/docs/package-lock.json': npm('4.1.4'), 'apps/web/pnpm-lock.yaml': pnpm('4.1.5') }, installs: 'affected', expect: { affected: ['. 4.1.4 pnpm-lock.yaml'], gains: ['4.1.4'] } },
  { name: 'pnpm shared-workspace-lockfile=false: the member installs from its own lockfile', files: { 'package.json': { name: 'acme' }, '.npmrc': 'shared-workspace-lockfile=false\n', 'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n", 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n", 'apps/api/package.json': pkg(), 'apps/api/pnpm-lock.yaml': pnpm('4.1.4') }, installs: 'affected', expect: { affected: ['apps/api 4.1.4 pnpm-lock.yaml'], gains: ['4.1.4'] } },
  { name: 'a pnpm member no lockfile lists', files: { ...captured('pnpm'), 'apps/api/package.json': pkg() }, installs: 'affected', expect: { affected: ['. 4.1.4 pnpm-lock.yaml'], could_not_tell: ['apps/api'], gains: ['4.1.4'] } },
  { name: 'a standalone project in a folder', files: { 'package.json': { name: 'acme' }, 'tools/admin/package.json': pkg(), 'tools/admin/package-lock.json': npm('4.1.4') }, installs: 'affected', expect: { affected: ['tools/admin 4.1.4 package-lock.json'], gains: ['4.1.4'] } },

  // ---- copies no registry version describes, and lockfiles that do not parse
  { name: 'a tarball URL that states a fixed version', files: { 'package.json': pkg('https://git.example.com/kit.tgz'), 'package-lock.json': npm('4.1.5', { resolved: 'https://git.example.com/kit.tgz' }) }, installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'a git source', files: { 'package.json': pkg('github:example/kit'), 'package-lock.json': npm('4.1.5', { resolved: 'git+ssh://git@git.example.com/example/kit.git#0a1b2c3' }) }, installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'a file source', files: { 'package.json': pkg('file:vendor/kit.tgz'), 'package-lock.json': npm('4.1.5', { resolved: 'file:vendor/kit.tgz' }) }, installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'no lockfile', files: { 'package.json': pkg() }, installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'an npm lockfile with merge conflict markers', files: { 'package.json': pkg(), 'package-lock.json': `<<<<<<< ours\n${JSON.stringify(npm('4.1.4'))}\n=======\n${JSON.stringify(npm('4.1.5'))}\n>>>>>>> theirs\n` }, installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'an empty pnpm lockfile', files: { 'package.json': pkg(), 'pnpm-lock.yaml': '' }, installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'a broken pnpm-workspace.yaml beside a good lockfile', files: { 'package.json': pkg(), 'pnpm-workspace.yaml': 'packages: [\n  "', 'pnpm-lock.yaml': pnpm('4.1.4') }, installs: 'affected', expect: { affected: ['. 4.1.4 pnpm-lock.yaml'], gains: ['4.1.4'] } },

  // ---- a lockfile that is there but says nothing, beside one that does (found by a port of eng to another language)
  // What npm 11.19.1 does, run on 24 Dec 2026: an npm-shrinkwrap.json that holds {} or only the root package, or does not
  // parse, still replaces package-lock.json, so npm resolves afresh; a blank one does not. What package-lock.json lists is
  // then no answer, but its affected versions are still shown.
  { name: 'npm, kit only through another package', files: { 'package.json': OUTER, 'package-lock.json': through('4.1.4') }, installs: 'affected', expect: { affected: ['. 4.1.4 package-lock.json'] } },
  { name: 'an empty npm-shrinkwrap.json over an affected package-lock.json', files: { 'package.json': OUTER, 'npm-shrinkwrap.json': '{}', 'package-lock.json': through('4.1.4') }, installs: 'unknown', expect: { affected: ['. 4.1.4 package-lock.json'] } },
  { name: 'an npm-shrinkwrap.json with only the root package over an affected package-lock.json', files: { 'package.json': OUTER, 'npm-shrinkwrap.json': { lockfileVersion: 3, packages: { '': { name: 'solo' } } }, 'package-lock.json': through('4.1.4') }, installs: 'unknown', expect: { affected: ['. 4.1.4 package-lock.json'] } },
  { name: 'an empty npm-shrinkwrap.json over a fixed package-lock.json', files: { 'package.json': pkg(), 'npm-shrinkwrap.json': '{}', 'package-lock.json': npm('4.1.5') }, installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'a broken npm-shrinkwrap.json over a fixed package-lock.json', files: { 'package.json': pkg(), 'npm-shrinkwrap.json': '{ broken', 'package-lock.json': npm('4.1.5') }, installs: 'unknown', expect: { could_not_tell: ['.'] } },
  { name: 'a blank npm-shrinkwrap.json, which npm passes over', files: { 'package.json': pkg(), 'npm-shrinkwrap.json': '', 'package-lock.json': npm('4.1.5') }, installs: 'safe', expect: {} },
  { name: 'a full npm-shrinkwrap.json over an old package-lock.json', files: { 'package.json': pkg(), 'npm-shrinkwrap.json': npm('4.1.5'), 'package-lock.json': npm('4.1.4') }, installs: 'safe', expect: {} },
  { name: 'a pnpm member with its own lockfile, kit only through another package', files: OWN_LOCK, installs: 'affected', expect: { affected: ['apps/one 4.1.4 pnpm-lock.yaml'] } },
  { name: 'an empty yarn.lock at the root of that workspace', files: { ...OWN_LOCK, 'yarn.lock': '' }, installs: 'affected', expect: { affected: ['apps/one 4.1.4 pnpm-lock.yaml'] } },
  { name: 'a root npm lockfile that does not list the member', files: { ...OWN_LOCK, 'package-lock.json': npm('4.1.5') }, installs: 'affected', expect: { affected: ['apps/one 4.1.4 pnpm-lock.yaml'] } },
  { name: 'a binary Bun lockfile over a member\'s old lockfile with a fixed version', files: { 'package.json': { name: 'acme', workspaces: ['apps/*'] }, 'bun.lockb': 'binary', 'apps/one/package.json': pkg(), 'apps/one/package-lock.json': npm('4.1.5') }, installs: 'unknown', expect: { could_not_tell: ['apps/one'] } },
  { name: 'a root npm lockfile that lists the member, whose own lockfile is a leftover', files: { 'package.json': { name: 'acme', workspaces: ['apps/*'] }, 'package-lock.json': { lockfileVersion: 3, packages: { ...npm('4.1.5').packages, 'apps/one': { name: 'one' } } }, 'apps/one/package.json': pkg(), 'apps/one/package-lock.json': npm('4.1.4') }, installs: 'safe', expect: {} },
  { name: 'a folder named null with a fixed version, beside a project with no lockfile', files: { 'package.json': { name: 'acme' }, 'web/package.json': pkg(), 'null/package.json': pkg(), 'null/package-lock.json': npm('4.1.5') }, installs: 'unknown', expect: { could_not_tell: ['web'] } },

  // ---- workflows
  { name: 'a workflow that starts twice', files: { '.github/workflows/ci.yml': workflow() }, installs: 'safe', expect: { leads: ['double-trigger ci.yml:test'] } },
  { name: 'a workflow paused with if: false on every job', files: { '.github/workflows/ci.yml': workflow({ jobs: { test: { ...steps, if: false }, lint: { ...steps, if: false } } }) }, installs: 'safe', expect: {} },
  { name: 'one job paused, one live', files: { '.github/workflows/ci.yml': workflow({ jobs: { test: steps, lint: { ...steps, if: false } } }) }, installs: 'safe', expect: { leads: ['double-trigger ci.yml:test'] } },
  { name: 'a broken workflow beside a good one', files: { '.github/workflows/bad.yml': 'on: [push\njobs:\n  test: {', '.github/workflows/ci.yml': workflow() }, installs: 'safe', expect: { leads: ['double-trigger ci.yml:test'] } },
];

// Files another tool or an old setup leaves at a repo's root. None says a repo is safe, so adding one never takes its last
// warning away.
export const MESS = { '.yarnrc.yml': 'nodeLinker: node-modules\n', '.yarnrc': '', 'bunfig.toml': '', '.npmrc': 'lockfile=false\n', 'bun.lockb': 'binary', 'pnpm-lock.other.yaml': pnpm('4.1.5'),
  'package-lock.json': '{ broken', 'npm-shrinkwrap.json': '{}', 'yarn.lock': '', 'pnpm-lock.yaml': '', 'pnpm-workspace.yaml': 'packages: [\n  "', '.github/workflows/bad.yml': 'on: [push\n' };

// pnpm's lockfile settings, for the epoch shifts a version settles (settled_by): the files each needs in the project's
// folder or at the root above it, and whether pnpm may then pass over the pnpm-lock.yaml there. What each pnpm does with
// them is under "pnpm settings" above. Such a lockfile can be stale, so it never settles a shift on its own; what the
// project declares is still a floor under all of them: with lockfile off pnpm resolves the spec afresh, and the lockfile
// in lockfileDir or of the branch has to satisfy it too.
export const PNPM_LOCK_SETTINGS = [
  { name: 'none', files: {}, passes_over: false },
  { name: 'lockfile: false', files: { 'pnpm-workspace.yaml': 'lockfile: false\n' }, passes_over: true },
  { name: 'lockfile=false in .npmrc', files: { '.npmrc': 'lockfile=false\n' }, passes_over: true },
  { name: 'npm\'s package-lock=false', files: { '.npmrc': 'package-lock=false\n' }, passes_over: true },
  { name: 'lockfileDir', files: { 'pnpm-workspace.yaml': 'lockfileDir: .locks\n' }, passes_over: true },
  { name: 'lockfile-dir in .npmrc', files: { '.npmrc': 'lockfile-dir=../locks\n' }, passes_over: true },
  { name: 'lockfileDir that names the folder itself', files: { 'pnpm-workspace.yaml': 'lockfileDir: ./\n' }, passes_over: false },
  { name: 'gitBranchLockfile with a branch lockfile', files: { 'pnpm-workspace.yaml': 'gitBranchLockfile: true\n', 'pnpm-lock.update-kit.yaml': '' }, passes_over: true },
  { name: 'git-branch-lockfile in .npmrc with a branch lockfile', files: { '.npmrc': 'git-branch-lockfile=true\n', 'pnpm-lock.update-kit.yaml': '' }, passes_over: true },
  { name: 'gitBranchLockfile, no branch lockfile yet', files: { 'pnpm-workspace.yaml': 'gitBranchLockfile: true\n' }, passes_over: false },
];
