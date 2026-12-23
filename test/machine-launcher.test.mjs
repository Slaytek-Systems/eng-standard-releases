// machine/eng and machine/eng-machine-install, the launcher and installer a machine puts on PATH (always-latest, Matt, 10
// Dec 2026: eng runs the newest installed 0.x release everywhere but the eng-standard repo itself). Each test builds a
// temp ENG_MACHINE_ROOT of fake releases and runs the real scripts with sh. gh and npm are fakes that log their calls,
// so nothing reads the network and the test can prove the launcher never installs anything.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const PKG = path.resolve(new URL('..', import.meta.url).pathname);
const LAUNCHER = path.join(PKG, 'machine/eng'), INSTALLER = path.join(PKG, 'machine/eng-machine-install');
let tmp, n = 0;
before(() => { tmp = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-launcher-')); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const write = (file, text, mode) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); if (mode) fs.chmodSync(file, mode); };
// A fake eng.mjs prints which copy ran and its arguments.
const fakeEng = (file, label) => write(file, `console.log(${JSON.stringify(label)}, process.argv.slice(2).join(' '));\n`);
const fakeRelease = (dir, label) => fakeEng(path.join(dir, 'bin/eng.mjs'), label);

// One world per test: a HOME, a machine root with the given releases, a git repo, and fake gh/npm/curl that log calls.
function world(releases = [], shell = 'sh') {
  const w = path.join(tmp, `w${n++}`), home = path.join(w, 'home'), root = path.join(w, 'root'), repo = path.join(home, 'repo');
  const bin = path.join(w, 'bin'), log = path.join(w, 'calls.log');
  for (const v of releases) fakeRelease(path.join(root, v), `release ${v}`);
  fs.mkdirSync(repo, { recursive: true });
  spawnSync('git', ['init', '-q', repo]);
  for (const tool of ['gh', 'npm', 'curl']) write(path.join(bin, tool), `#!/bin/sh\necho "${tool} $*" >> "${log}"\n`, 0o755);
  // Every existing test runs with the update notice off, so nothing here checks the network or reads a cache.
  const env = { HOME: home, ENG_MACHINE_ROOT: root, ENG_NO_UPDATE_NOTIFIER: '1', PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin` };
  const run = (args = ['--help'], cwd = repo, script = LAUNCHER, extra = {}) => {
    const r = spawnSync(shell, [script, ...args], { cwd, env: { ...env, ...extra }, encoding: 'utf8' });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');
  return { w, home, root, repo, bin, env, run, calls, config: text => write(path.join(repo, 'eng.config.yml'), text) };
}
const refused = (r, re) => {
  assert.equal(r.code, 2, r.out);
  assert.equal(r.out, '', 'nothing ran');
  assert.equal(r.err.split('\n').length, 1, `one line: ${r.err}`);
  assert.match(r.err, re);
};

const NONE = /^eng: no eng release is installed on this machine: run `eng-machine-install latest`, then run eng again$/;

for (const shell of ['sh', 'bash']) test(`the newest installed 0.x release runs, by semver (0.30.10 beats 0.30.9), for every command (${shell})`, () => {
  const t = world(['0.9.0', '0.30.9', '0.30.10', '0.16.0'], shell);
  fs.mkdirSync(path.join(t.root, '0.25.0'));                      // an empty folder is not a release
  fakeEng(path.join(t.root, '.install-0.26.0.abc/src/bin/eng.mjs'), 'half-installed');
  fakeEng(path.join(t.root, '0.27.0-rc.1/bin/eng.mjs'), 'prerelease');
  for (const args of [['scan'], ['catalogue', '--summary'], ['doctor']]) assert.equal(t.run(args).out, `release 0.30.10 ${args.join(' ')}`);
  assert.equal(t.run(['run', '--', 'printf', 'a b']).out, 'release 0.30.10 run -- printf a b', 'arguments pass through as they are');
});

// Always-latest (Matt, 10 Dec 2026): nothing in the repo selects a release. A pin, a floor, a lock or a node_modules copy
// is ignored, never refused, whatever it names or however broken it is.
test('eng.version, eng.min_version, .eng/lock.json and a node_modules copy never select or refuse a release', () => {
  const t = world(['0.30.9', '0.30.10']);
  const app = path.join(t.repo, 'packages/app');
  fakeEng(path.join(app, 'node_modules/@slayteksystems/eng-standard/bin/eng.mjs'), 'node_modules copy');
  write(path.join(app, 'node_modules/@slayteksystems/eng-standard/package.json'), JSON.stringify({ version: '0.30.9' }));
  for (const text of ['eng:\n  version: 0.30.9\n', 'eng:\n  version: 0.99.0\n', 'eng:\n  version: 1.5.0\n', 'eng:\n  min_version: 0.99.0\n', 'eng: [oops\n']) {
    t.config(text);
    for (const lock of [null, '{"package":"0.30.9"}', '{"package":"0.99.0"}', '{ not json']) {
      if (lock) write(path.join(t.repo, '.eng/lock.json'), lock);
      for (const cwd of [t.repo, app]) assert.deepEqual(t.run(['scan'], cwd), { code: 0, out: 'release 0.30.10 scan', err: '' }, `${JSON.stringify(text)} lock ${lock}`);
    }
  }
  fs.rmSync(path.join(t.repo, 'eng.config.yml'));
  fs.symlinkSync(path.join(t.w, 'missing.yml'), path.join(t.repo, 'eng.config.yml'));
  assert.equal(t.run(['doctor']).out, 'release 0.30.10 doctor', 'a dangling config symlink is not read either');
  assert.equal(t.calls(), '', 'the launcher called no gh, npm or curl');
});

// Matt, 2 Dec 2026: 1.x is withdrawn. An installed 1.x release never runs, even when it is the only one.
test('an installed 1.x release never runs; with no 0.x release, one line names eng-machine-install latest', () => {
  const t = world(['0.24.9', '0.24.10', '1.4.0', '1.5.0']);
  assert.equal(t.run(['doctor']).out, 'release 0.24.10 doctor', 'the newest 0.x runs, not 1.5.0');
  t.config('eng:\n  version: 1.5.0\n');
  assert.equal(t.run(['doctor']).out, 'release 0.24.10 doctor', 'a 1.x pin is ignored too');
  refused(world(['1.5.0']).run(['scan']), NONE);
  const empty = world();
  refused(empty.run(['scan']), NONE);
  assert.equal(empty.calls(), '', 'nothing installed');
});

test('scan and catalogue on a newest release older than 0.30.0 fail naming eng-machine-install latest', () => {
  const t = world(['0.29.4']);
  for (const command of ['scan', 'catalogue']) refused(t.run([command]), new RegExp(`^eng: the newest installed eng is 0\\.29\\.4, which has no \`${command}\`\\. Fix: eng-machine-install latest$`));
  assert.equal(t.run(['doctor']).out, 'release 0.29.4 doctor', 'any other command still runs it');
});

// Kept guard (9 Nov 2026): an eng before 0.14 has no `sync --check` and would run a full sync, writing files.
test('sync --check on a newest release with no check mode is refused; other sync calls still run it', () => {
  const t = world();
  write(path.join(t.root, '0.13.0/bin/eng.mjs'), 'console.log("release 0.13.0", process.argv.slice(2).join(" "));\n');
  refused(t.run(['sync', '--check']), /^eng: refused\. The newest installed eng is 0\.13\.0, which has no `sync --check` and would run a full sync instead\. Fix: eng-machine-install latest$/);
  assert.equal(t.run(['sync', 'literal --check text']).out, 'release 0.13.0 sync literal --check text', 'one argument that only contains --check is not the flag');
  write(path.join(t.root, '0.14.0/bin/eng.mjs'), "// knows '--check'\nconsole.log('release 0.14.0', process.argv.slice(2).join(' '));\n");
  assert.equal(t.run(['sync', '--check']).out, 'release 0.14.0 sync --check');
  write(path.join(t.root, '0.36.0/bin/eng.mjs'), "console.log('release 0.36.0', process.argv.slice(2).join(' '));\n");
  assert.equal(t.run(['sync', '--check']).out, 'release 0.36.0 sync --check', 'a release from 0.14 on answers for itself, guard or not');
});

test('an ENG_MACHINE_ROOT that starts with - or is relative, and control characters in a path, all keep working', () => {
  const t = world(['0.24.9', '0.24.10']);
  fakeRelease(path.join(t.repo, '--cache/0.24.9'), 'dash 0.24.9');
  const dash = spawnSync('sh', [LAUNCHER, 'doctor'], { cwd: t.repo, env: { ...t.env, ENG_MACHINE_ROOT: '--cache' }, encoding: 'utf8' });
  assert.equal(dash.stdout.trim(), 'dash 0.24.9 doctor', dash.stderr);
  const rel = spawnSync('sh', [LAUNCHER, 'doctor'], { cwd: t.repo, env: { ...t.env, ENG_MACHINE_ROOT: path.relative(t.repo, t.root) }, encoding: 'utf8' });
  assert.equal(rel.stdout.trim(), 'release 0.24.10 doctor', rel.stderr);
  const odd = path.join(t.home, 'odd\n'); fs.mkdirSync(odd); spawnSync('git', ['init', '-q', odd]);
  for (const shell of ['sh', 'bash']) {
    const o = spawnSync(shell, [LAUNCHER, 'lint'], { cwd: odd, env: t.env, encoding: 'utf8' });
    assert.equal(o.stdout.trim(), 'release 0.24.10 lint', `${shell}: ${o.stderr}`);
    const none = spawnSync(shell, [LAUNCHER, 'lint'], { cwd: odd, env: { ...t.env, ENG_MACHINE_ROOT: path.join(odd, 'none') }, encoding: 'utf8' });
    refused({ code: none.status, out: none.stdout.trim(), err: none.stderr.trim() }, NONE);
  }
});

// Review r1 of #289 (carried): arguments reach eng one for one, and a release path holding a tab or a newline survives.
test('arguments pass through with their boundaries, and a release path with a tab and a newline runs and is picked exactly', () => {
  const t = world();
  const odd = path.join(t.w, 'odd\troot\n'), release = path.join(odd, '0.30.1/bin/eng.mjs');
  write(release, 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  const env = { ...t.env, ENG_MACHINE_ROOT: odd };
  for (const shell of ['sh', 'bash']) {
    const r = spawnSync(shell, [LAUNCHER, 'run', 'a b', '', ' c ', '--', '*'], { cwd: t.repo, env, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(r.stdout), ['run', 'a b', '', ' c ', '--', '*'], `${shell}: ${r.stderr}`);
    const pick = spawnSync(shell, [LAUNCHER, '--launcher-pick'], { cwd: t.repo, env, encoding: 'utf8' });
    assert.equal(pick.stdout, `0.30.1\t${release}\n`, `${shell}: the path keeps its tab and newline`);
  }
});

test('node missing or refusing to start gives one launcher line', () => {
  const t = world(['0.24.10']);
  const noNode = spawnSync('/bin/sh', [LAUNCHER], { cwd: t.repo, env: { ...t.env, PATH: t.bin }, encoding: 'utf8' });
  assert.equal(noNode.status, 2);
  assert.equal(noNode.stderr.trim(), 'eng: node is not on PATH; eng-standard needs Node 18 or later');
  const opts = spawnSync('sh', [LAUNCHER, 'doctor'], { cwd: t.repo, env: { ...t.env, NODE_OPTIONS: '--no-such-flag' }, encoding: 'utf8' });
  assert.equal(opts.stderr.split('\n').filter(Boolean).every(l => !/node could not work out/.test(l)), true, 'NODE_OPTIONS does not break the lookup');
});

test('the eng-standard repo itself runs its own bin/eng.mjs from any subfolder, ahead of any release; the lookup stops at the git top level', () => {
  const t = world(['0.24.10']);
  write(path.join(t.repo, 'package.json'), '{\n  "name": "@slayteksystems/eng-standard",\n  "version": "0.30.0"\n}\n');
  fakeEng(path.join(t.repo, 'bin/eng.mjs'), 'own checkout');
  const sub = path.join(t.repo, 'test'); fs.mkdirSync(sub);
  assert.equal(t.run(['--help'], sub).out, 'own checkout --help');
  assert.equal(t.run(['-V'], sub).out, 'own checkout -V', 'the checkout is asked its version itself');
  const inner = path.join(t.repo, 'nested'); fs.mkdirSync(inner); spawnSync('git', ['init', '-q', inner]);
  assert.equal(t.run(['doctor'], inner).out, 'release 0.24.10 doctor', 'a repo inside it stops at its own top level');
});

test('eng --version through the launcher prints the newest release, even one without the flag', () => {
  const t = world(['0.24.21', '0.24.9']);
  t.config('eng:\n  version: 0.24.9\n');
  for (const flag of ['--version', '-V']) {
    assert.deepEqual(t.run([flag]), { code: 0, out: '0.24.21', err: '' }, flag);
  }
  refused(world().run(['--version']), NONE);
});

// A gh that serves the given tags (or fails after printing them), has no Release for any tag, and clones a fake
// checkout of the asked-for tag. The tags are before v0.24.6, the only ones the installer clones.
const fakeGh = (t, { tags = ['v0.23.9', 'v0.23.10', 'v0.3.0', 'v0.23.11-rc.1', 'not-a-release'], apiExit = 0 } = {}) => write(path.join(t.bin, 'gh'), `#!/bin/sh
echo "gh $*" >> "${path.join(t.w, 'calls.log')}"
case "$1" in
  api) case "$2" in *releases/tags/*) echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;; esac
       printf '%s\\n' ${tags.join(' ')}; exit ${apiExit} ;;
  repo) b=; for a; do [ "$prev" = --branch ] && b=\${a#v}; prev=$a; done
        mkdir -p "$4/bin"; printf '{"version":"%s"}' "$b" > "$4/package.json"; echo 'console.log("installed")' > "$4/bin/eng.mjs" ;;
esac
`, 0o755);

test('eng-machine-install latest picks the highest vX.Y.Z tag by semver and installs it; a second run is a no-op', () => {
  const t = world();
  fakeGh(t);
  const r = t.run(['latest'], t.repo, INSTALLER);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /eng-standard 0\.23\.10 installed at .*\/root\/0\.23\.10$/);
  assert.match(t.calls(), /gh repo clone Slaytek-Systems\/eng-standard-releases .* --branch v0\.23\.10 /);
  assert.match(t.calls(), /^npm ci --omit=dev --ignore-scripts/m);
  assert.deepEqual(fs.readdirSync(t.root).sort(), ['0.23.10', 'current'], 'no staging folder left behind; current names the release');
  assert.equal(fs.readlinkSync(path.join(t.root, 'current')), '0.23.10');
  assert.match(t.run(['0.23.10'], t.repo, INSTALLER).out, /already installed/);
  assert.match(t.run([], t.repo, INSTALLER).out, /^eng-standard 0\.23\.10 already installed/, 'no argument is latest');
  for (const bad of [['0.24'], ['^0.24.0'], ['0.24.0-rc.1']]) assert.equal(t.run(bad, t.repo, INSTALLER).code, 2, bad.join(' '));
});

test('eng-machine-install refuses a failed tag read, a broken destination, and survives a quote in its paths', () => {
  const t = world();
  fakeGh(t, { apiExit: 1 });
  const partial = t.run(['latest'], t.repo, INSTALLER);
  assert.equal(partial.code, 1);
  assert.match(partial.err, /could not read the tags .*nothing installed/);
  assert.equal(fs.existsSync(t.root), false, 'a partial tag list installs nothing');
  fakeGh(t);
  fs.mkdirSync(path.join(t.root, '0.23.10'), { recursive: true });
  const empty = t.run(['latest'], t.repo, INSTALLER);
  assert.equal(empty.code, 1);
  assert.match(empty.err, /0\.23\.10 exists but holds no bin\/eng\.mjs .*Move it aside/);
  assert.deepEqual(fs.readdirSync(path.join(t.root, '0.23.10')), [], 'nothing nested inside it');
  // A second install publishes the same release while this one runs npm ci: this one reports it, and nests nothing.
  write(path.join(t.bin, 'npm'), `#!/bin/sh\nmkdir -p "${path.join(t.root, '0.23.10', 'bin')}" && echo 'console.log(1)' > "${path.join(t.root, '0.23.10', 'bin/eng.mjs')}"\n`, 0o755);
  fs.rmdirSync(path.join(t.root, '0.23.10'));
  const race = t.run(['0.23.10'], t.repo, INSTALLER);
  assert.equal(race.code, 0, race.err);
  assert.match(race.out, /already installed at .*0\.23\.10 \(by another run/);
  assert.deepEqual(fs.readdirSync(path.join(t.root, '0.23.10')), ['bin'], 'the other run\'s release, with nothing nested in it');
  write(path.join(t.bin, 'npm'), '#!/bin/sh\n', 0o755);
  const quoted = path.join(t.w, "operator's cache");
  const r = spawnSync('sh', [INSTALLER, '0.23.9'], { cwd: t.repo, env: { ...t.env, ENG_MACHINE_ROOT: quoted }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(quoted, '0.23.9/bin/eng.mjs')));
});

// The launcher answers --launcher-pick with the release it picks (0.24.39), printing the choice and
// runs nothing, after the same refusals as any command.
test('--launcher-pick prints version<tab>eng.mjs and runs nothing; a refusal is the usual one line and exit 2', () => {
  const t = world(['0.24.9', '0.24.10']);
  t.config('eng:\n  version: 0.24.9\n');
  assert.deepEqual(t.run(['--launcher-pick']), { code: 0, out: `0.24.10\t${path.join(t.root, '0.24.10/bin/eng.mjs')}`, err: '' });
  refused(world().run(['--launcher-pick']), NONE);
  assert.equal(spawnSync('sh', [LAUNCHER, '--launcher-pick'], { cwd: PKG, env: t.env, encoding: 'utf8' }).stdout, `checkout\t${path.join(PKG, 'bin/eng.mjs')}\n`);
});

// The update notice (Matt, 7 Dec 2026): one stderr line when the cache names a newer 0.x release, and a detached 24h
// refresh of that cache. Every test here is offline: fake gh, a fake cache, and a temp HOME and ENG_MACHINE_ROOT.
const NOTIFY = { ENG_NO_UPDATE_NOTIFIER: '0' };
const cachePath = t => path.join(t.root, 'update-check.json');
const setCache = (t, value, age = 0) => write(cachePath(t), JSON.stringify({ checkedAt: Date.now() - age, ...value }));
const readCache = t => JSON.parse(fs.readFileSync(cachePath(t), 'utf8'));
// A gh for the notice: auth succeeds unless auth is 1, and `api .../tags` prints the tags. sleep proves detachment.
const fakeTags = (t, tags, { auth = 0, sleep = 0 } = {}) => write(path.join(t.bin, 'gh'), `#!/bin/sh
echo "gh $*" >> "${path.join(t.w, 'calls.log')}"
${sleep ? `sleep ${sleep}` : ''}case "$1" in auth) exit ${auth} ;; api) printf '%s\\n' ${tags.join(' ')} ;; esac
`, 0o755);

test('one stderr line when the cache names a newer release; stdout, --json output included, is untouched', () => {
  const t = world(['0.24.10']);
  setCache(t, { latest: '0.30.1' });
  const r = t.run(['doctor', '--json'], t.repo, LAUNCHER, NOTIFY);
  assert.equal(r.code, 0);
  assert.equal(r.out, 'release 0.24.10 doctor --json');
  assert.equal(r.err, 'eng: update available 0.24.10 -> 0.30.1 — run: eng-machine-install latest');
  assert.equal(t.calls(), '', 'a fresh cache reads no tags');
  assert.equal(t.run(['doctor']).err, '', 'the shared test env keeps the notice off');
});

test('a repo\'s eng.version never holds the run back, and the line never says pinned', () => {
  const t = world(['0.24.9', '0.24.10']);
  t.config('eng:\n  version: 0.24.9\n');
  setCache(t, { latest: '0.30.1' });
  const r = t.run(['doctor'], t.repo, LAUNCHER, NOTIFY);
  assert.equal(r.out, 'release 0.24.10 doctor');
  assert.equal(r.err, 'eng: update available 0.24.10 -> 0.30.1 — run: eng-machine-install latest');
});

test('no line when nothing newer is cached, and a fresh cache starts no refresh', () => {
  const t = world(['0.24.10']);
  for (const latest of ['0.24.10', '0.24.9']) {
    setCache(t, { latest });
    assert.equal(t.run(['doctor'], t.repo, LAUNCHER, NOTIFY).err, '', latest);
  }
  assert.equal(t.calls(), '', 'no tags were read');
});

test('--version, -V and --launcher-pick never notify or refresh', () => {
  const t = world(['0.24.10']);
  fakeTags(t, ['v0.30.1']);
  setCache(t, { latest: '0.30.1' }, 2 * 864e5);
  for (const args of [['--version'], ['-V'], ['--launcher-pick']]) {
    const r = t.run(args, t.repo, LAUNCHER, NOTIFY);
    assert.equal(r.err, '', args.join(' '));
    assert.doesNotMatch(r.out, /update available/);
  }
  assert.equal(t.calls(), '', 'no tags were read');
  assert.equal(readCache(t).latest, '0.30.1', 'the stale cache was left alone');
});

test('CI=true and ENG_NO_UPDATE_NOTIFIER=1 turn the notice and the refresh off', () => {
  for (const extra of [{ CI: 'true', ENG_NO_UPDATE_NOTIFIER: '0' }, { ENG_NO_UPDATE_NOTIFIER: '1' }]) {
    const t = world(['0.24.10']);
    fakeTags(t, ['v0.30.1']);
    setCache(t, { latest: '0.30.1' }, 2 * 864e5);
    const r = t.run(['doctor'], t.repo, LAUNCHER, extra);
    assert.deepEqual({ code: r.code, out: r.out, err: r.err }, { code: 0, out: 'release 0.24.10 doctor', err: '' }, JSON.stringify(extra));
    assert.equal(t.calls(), '', 'nothing checked the tags');
    assert.equal(readCache(t).latest, '0.30.1', 'the stale cache is untouched');
  }
});

test('a missing or stale cache refreshes from fake gh: newest v0.x.y, one rename, silent', () => {
  for (const age of [null, 2 * 864e5]) {
    const t = world(['0.24.10']);
    fakeTags(t, ['v0.24.9', 'v0.30.0', 'v0.30.10', 'v0.31.0-rc.1', 'v1.5.0', 'junk']);
    if (age !== null) setCache(t, { latest: '0.24.10' }, age);
    const r = t.run(['doctor'], t.repo, LAUNCHER, { ...NOTIFY, ENG_UPDATE_CHECK_FOREGROUND: '1' });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.err, '');
    assert.equal(readCache(t).latest, '0.30.10', 'prereleases, 1.x and junks tags are ignored');
    assert.ok(Date.now() - readCache(t).checkedAt < 60000);
    assert.deepEqual(fs.readdirSync(t.root).filter(f => f.startsWith('.')), [], 'no temp file left');
    assert.match(t.calls(), /^gh auth token --hostname github\.com$/m);
    assert.match(t.calls(), /^gh api repos\/Slaytek-Systems\/eng-standard-releases\/tags --paginate/m);
  }
});

test('a failed or unauthorised check prints nothing, writes nothing, and a corrupt cache is just refreshed', () => {
  const t = world(['0.24.10']);
  fakeTags(t, [], { auth: 1 });
  const r = t.run(['doctor'], t.repo, LAUNCHER, { ...NOTIFY, ENG_UPDATE_CHECK_FOREGROUND: '1' });
  assert.deepEqual({ code: r.code, out: r.out, err: r.err }, { code: 0, out: 'release 0.24.10 doctor', err: '' });
  assert.equal(fs.existsSync(cachePath(t)), false, 'nothing was written');
  write(cachePath(t), '{ not json');
  fakeTags(t, ['v0.30.1']);
  const c = t.run(['doctor'], t.repo, LAUNCHER, { ...NOTIFY, ENG_UPDATE_CHECK_FOREGROUND: '1' });
  assert.equal(c.err, '', 'a corrupt cache prints nothing');
  assert.equal(readCache(t).latest, '0.30.1', 'and is refreshed');
});

test('the refresh is detached: a slow check never delays the run', () => {
  const t = world(['0.24.10']);
  fakeTags(t, ['v0.30.1'], { sleep: 5 });
  const start = Date.now(), r = t.run(['doctor'], t.repo, LAUNCHER, NOTIFY), took = Date.now() - start;
  assert.equal(r.code, 0, r.err);
  assert.equal(r.err, '');
  assert.ok(took < 3000, `returned in ${took}ms while gh sleeps 5s`);
  assert.equal(fs.existsSync(cachePath(t)), false, 'the parent did not wait for the child');
});

test('an eng-standard checkout as new as the newest installed release prints no notice, and the chosen eng runs with its own pre-0.29 notice off', () => {
  const t = world(['0.24.10']);
  setCache(t, { latest: '0.30.1' });
  write(path.join(t.root, '0.24.10/bin/eng.mjs'), 'console.log(process.env.ENG_NO_UPDATE_CHECK);\n');
  const r = t.run(['doctor'], t.repo, LAUNCHER, NOTIFY);
  assert.deepEqual({ out: r.out, err: r.err }, { out: '1', err: 'eng: update available 0.24.10 -> 0.30.1 — run: eng-machine-install latest' });
  write(path.join(t.repo, 'package.json'), '{\n  "name": "@slayteksystems/eng-standard",\n  "version": "0.30.0"\n}\n');
  fakeEng(path.join(t.repo, 'bin/eng.mjs'), 'own checkout');
  assert.deepEqual(t.run(['scan'], t.repo, LAUNCHER, NOTIFY), { code: 0, out: 'own checkout scan', err: '' });
});

test('an eng-standard checkout older than the newest installed release still runs itself, and says so in one stderr line', () => {
  const t = world(['0.30.9', '0.30.10', '1.2.0']);
  fakeEng(path.join(t.repo, 'bin/eng.mjs'), 'own checkout');
  const checkout = version => write(path.join(t.repo, 'package.json'), JSON.stringify({ name: '@slayteksystems/eng-standard', version }));
  const line = 'eng: this eng-standard checkout is 0.30.9, older than the installed 0.30.10, so its catalogue is out of date — pull it, or run eng from outside it';
  checkout('0.30.9');
  // --version too: that number is the one a reader takes for the newest.
  for (const arg of ['scan', '--version']) assert.deepEqual(t.run([arg], t.repo, LAUNCHER, NOTIFY), { code: 0, out: `own checkout ${arg}`, err: line });
  assert.deepEqual(t.run(['--launcher-pick'], t.repo, LAUNCHER, NOTIFY), { code: 0, out: `checkout\t${path.join(fs.realpathSync(t.repo), 'bin/eng.mjs')}`, err: '' });
  for (const quiet of [{ ENG_NO_UPDATE_NOTIFIER: '1' }, { ...NOTIFY, CI: 'true' }, { ...NOTIFY, CI: '1' }]) assert.equal(t.run(['scan'], t.repo, LAUNCHER, quiet).err, '');
  for (const version of ['0.30.10', '0.31.0', undefined, 7, '0.30.9; echo x']) {
    checkout(version);
    assert.deepEqual(t.run(['scan'], t.repo, LAUNCHER, NOTIFY), { code: 0, out: 'own checkout scan', err: '' }, String(version));
  }
  assert.equal(t.calls(), '', 'the launcher called no gh, npm or curl');
});
