// machine/eng-machine-install and machine/install.sh install a release from its GitHub Release asset (Eng Manager
// decision, 28 Nov 2026, PR R2): through gh when gh is logged in, else with a token
// against the REST API, else the same API without credentials (a public repo), checked against the .sha256 before
// unpacking. A fake gh and a fake API on 127.0.0.1 serve real
// tarballs, so nothing reads the network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const PKG = path.resolve(new URL('..', import.meta.url).pathname);
const INSTALLER = path.join(PKG, 'machine/eng-machine-install'), BOOT = path.join(PKG, 'machine/install.sh');
const REPO = 'Slaytek-Systems/eng-standard-releases', TOKEN = 'ghp_faketoken0123456789abcdef';
let tmp, n = 0, server, api;
const hits = [], worlds = [];
const PROC = fs.existsSync('/proc/self/cmdline');

const write = (file, text, mode) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); if (mode) fs.chmodSync(file, mode); };
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// A world: a HOME, a machine root, a fixture folder of Releases (rel/vX.Y.Z/<asset>), a log, and fake gh and npm.
function world({ tags = ['v0.24.6', 'v0.24.10', 'v0.24.9', 'v0.3.0', 'v0.25.0-rc.1'], ghAuth = 0 } = {}) {
  const i = n++, w = path.join(tmp, `w${i}`), bin = path.join(w, 'bin'), rel = path.join(w, 'rel'), log = path.join(w, 'calls.log');
  fs.mkdirSync(path.join(w, 'home'), { recursive: true }); fs.mkdirSync(rel);
  worlds[i] = w;
  // What the fake gh answers: gh.json holds the tags (the fake API reads them there too), and one file each the login
  // exit code, the tags a line each, and the assets in a failed state, `<name><tab><state>`.
  const gh = ({ states = {} } = {}) => {
    write(path.join(w, 'gh.json'), JSON.stringify({ tags }));
    write(path.join(w, 'gh/auth'), String(ghAuth));
    write(path.join(w, 'gh/tags'), tags.map(tag => `${tag}\n`).join(''));
    write(path.join(w, 'gh/states'), Object.entries(states).map(entry => `${entry.join('\t')}\n`).join(''));
  };
  gh();
  // The fake gh answers the five calls the scripts make and logs each one. Plain sh, as the installer calls it up to four
  // times an install.
  write(path.join(bin, 'gh'), `#!/bin/sh
set -eu
rel="${rel}"
printf 'gh %s\\n' "$*" >> "${log}"
case "$1 \${2:-}" in
  "auth "*) exit "$(cat "${w}/gh/auth")" ;;
  "api "*)
    for p in "$@"; do case $p in repos/*) break ;; esac; done
    case $p in
      */tags) exec cat "${w}/gh/tags" ;;
      */releases/tags/v*)
        dir="$rel/\${p##*/}"; i=100
        [ -d "$dir" ] || { echo 'gh: Not Found (HTTP 404)' >&2; exit 1; }
        for f in "$dir"/*; do
          [ -e "$f" ] || continue
          name=\${f##*/}; state=$(awk -F '\\t' -v n="$name" '$1 == n { print $2 }' "${w}/gh/states")
          printf '%s\\t%s\\t%s\\n' "$name" "$i" "\${state:-uploaded}"; i=$((i + 1))
        done; exit 0 ;;
      */contents/machine/*) p=\${p#*/contents/}; exec cat "${PKG}/\${p%%\\?*}" ;;
    esac ;;
  "release download")
    tag=$3; shift 3; names=
    while [ $# -gt 0 ]; do case $1 in -p) names="$names $2"; shift 2 ;; -D) into=$2; shift 2 ;; *) shift ;; esac; done
    mkdir -p "$into"; for name in $names; do cp "$rel/$tag/$name" "$into/$name"; done; exit 0 ;;
  "repo clone")
    into=$4; while [ "$1" != --branch ]; do shift; done
    mkdir -p "$into/bin"; printf '{"version":"%s"}' "\${2#v}" > "$into/package.json"
    echo 'console.log("cloned")' > "$into/bin/eng.mjs"; exit 0 ;;
esac
exit 9
`, 0o755);
  write(path.join(bin, 'npm'), `#!/bin/sh\necho "npm $* in $(basename "$PWD")" >> "${log}"\n`, 0o755);
  const env = { HOME: path.join(w, 'home'), ENG_MACHINE_ROOT: path.join(w, 'root'), ENG_GITHUB_API_URL: `${api}/w${i}`, PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin` };
  // Async, so the fake API in this process can answer while the script runs.
  // onErr sees the stderr so far on each chunk: a test acts at a line the script prints, never after a delay.
  const run = (args, { script = INSTALLER, extra = {}, cwd = w, onErr } = {}) => new Promise(resolve => {
    const c = spawn('sh', [script, ...args], { cwd, env: { ...env, ...extra } });
    let out = '', err = '';
    c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; onErr?.(err); });
    c.on('close', code => resolve({ code, out: out.trim(), err: err.trim() }));
  });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');
  return { w, api: `${api}/w${i}`, bin, rel, root: env.ENG_MACHINE_ROOT, run, calls, gh };
}

// A Release for vX.Y.Z as R1's release-publish makes it: git-archive layout, and the sha256sum -c record beside it.
function release(t, v, { version = v, badSum = false, only, noBin = false, launcher = false, skill = false, machine = false } = {}) {
  const stage = path.join(t.w, `stage-${v}`), dir = path.join(t.rel, `v${v}`), name = `eng-standard-${v}.tar.gz`;
  write(path.join(stage, `eng-standard-${v}`, 'package.json'), JSON.stringify({ name: '@slayteksystems/eng-standard', version }));
  if (!noBin) write(path.join(stage, `eng-standard-${v}`, 'bin/eng.mjs'), `console.log("release ${v}")`);
  if (launcher) write(path.join(stage, `eng-standard-${v}`, 'machine/eng'), fs.readFileSync(path.join(PKG, 'machine/eng')));
  if (skill) write(path.join(stage, `eng-standard-${v}`, 'skills/eng-mechanic/SKILL.md'), `# mechanic ${v}\n`);
  // The launcher and installer as a release ships them, each marked with its release, for install.sh without credentials.
  if (machine) for (const f of ['eng', 'eng-machine-install'])
    write(path.join(stage, `eng-standard-${v}`, 'machine', f), `${fs.readFileSync(path.join(PKG, 'machine', f), 'utf8')}# from release ${v}\n`, 0o755);
  fs.mkdirSync(dir, { recursive: true });
  assert.equal(spawnSync('tar', ['-czf', path.join(dir, name), '-C', stage, `eng-standard-${v}`]).status, 0);
  write(path.join(dir, `${name}.sha256`), `${badSum ? '0'.repeat(64) : sha(path.join(dir, name))}  ${name}\n`);
  if (only) for (const f of fs.readdirSync(dir)) if (f !== only) fs.rmSync(path.join(dir, f));
}

// The fake REST API: a wrong token gets 401 on every /repos call, and no token gets 404, as GitHub answers for a private
// repo, unless the world is public (a file named public in it). Assets redirect to storage, which must get no token.
before(async () => {
  tmp = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-install-'));
  server = http.createServer((req, res) => { try { handle(req, res); } catch (e) { res.writeHead(500); res.end(String(e)); } });
  const handle = (req, res) => {
    const u = new URL(req.url, 'http://x');
    hits.push({ path: u.pathname.replace(/^\/w\d+/, '') + u.search, auth: req.headers.authorization ?? null, accept: req.headers.accept });
    const send = (code, body, headers = {}) => { res.writeHead(code, headers); res.end(body); };
    if (u.pathname.startsWith('/storage/')) return send(200, fs.readFileSync(Buffer.from(u.pathname.slice('/storage/'.length), 'base64url').toString()));
    if (u.pathname.startsWith('/browser/')) return send(404, 'never use the browser URL');
    // Each world has its own prefix, /w<n>, so tests can share one server.
    const [, i, p] = /^\/w(\d+)(\/.*)$/.exec(u.pathname) ?? [];
    if (!p) return send(404, '{"message":"Not Found"}');
    const w = worlds[i], rel = path.join(w, 'rel'), anonymous = req.headers.authorization === undefined;
    if (anonymous && !fs.existsSync(path.join(w, 'public'))) return send(404, '{"message":"Not Found"}');
    if (!anonymous && req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, JSON.stringify({ message: `Bad credentials ${req.headers.authorization}` }));
    let m;
    if (p === `/repos/${REPO}`) return send(200, JSON.stringify({ full_name: REPO }));
    if (p === `/repos/${REPO}/tags`) {
      const page = u.searchParams.get('page') ?? '1', names = JSON.parse(fs.readFileSync(path.join(w, 'gh.json'), 'utf8')).tags;
      const link = page === '1' ? { Link: `<${api}/w${i}/repos/${REPO}/tags?per_page=100&page=2>; rel="next"` } : {};
      return send(200, JSON.stringify((page === '1' ? names.slice(0, 2) : names.slice(2)).map(name => ({ name }))), link);
    }
    if ((m = new RegExp(`^/repos/${REPO}/releases/tags/(v[^/]+)$`).exec(p))) {
      const dir = path.join(rel, m[1]);
      if (!fs.existsSync(dir)) return send(404, '{"message":"Not Found"}');
      return send(200, JSON.stringify({ assets: fs.readdirSync(dir).map(name => ({ name, id: Buffer.from(path.join(dir, name)).toString('base64url'), state: 'uploaded', browser_download_url: `${api}/browser/${name}` })) }));
    }
    if ((m = new RegExp(`^/repos/${REPO}/releases/assets/(.+)$`).exec(p))) {
      if (req.headers.accept !== 'application/octet-stream') return send(415, 'wrong accept');
      return send(302, '', { Location: `/storage/${m[1]}` });
    }
    if ((m = new RegExp(`^/repos/${REPO}/contents/(machine/[^/]+)$`).exec(p)) && u.searchParams.get('ref') === 'main') return send(200, fs.readFileSync(path.join(PKG, m[1])));
    send(404, '{"message":"Not Found"}');
  };
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  api = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const tokenEnv = (t, token = { GH_TOKEN: TOKEN }) => ({ ...token });
const leaks = r => assert.ok(!(r.out + r.err).includes(TOKEN), `the token was printed: ${r.out} ${r.err}`);
const nothingInstalled = (t, v) => {
  assert.equal(fs.existsSync(path.join(t.root, v)), false, `${v} not installed`);
  assert.deepEqual(fs.existsSync(t.root) ? fs.readdirSync(t.root).filter(f => f.startsWith('.install-')) : [], [], 'no staging folder left');
};

test('gh route: X.Y.Z installs from the Release asset, checked and unpacked, with no clone; a second run calls nothing', async () => {
  const t = world();
  release(t, '0.24.10');
  const r = await t.run(['v0.24.10']);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.err, '');
  assert.match(r.out, /^eng-standard 0\.24\.10 installed at .*\/root\/0\.24\.10$/);
  assert.match(t.calls(), /^gh release download v0\.24\.10 -R Slaytek-Systems\/eng-standard-releases -p eng-standard-0\.24\.10\.tar\.gz -p eng-standard-0\.24\.10\.tar\.gz\.sha256 -D /m);
  assert.doesNotMatch(t.calls(), /repo clone/);
  assert.match(t.calls(), /^npm ci --omit=dev --ignore-scripts .* in eng-standard-0\.24\.10$/m, 'npm ci runs in the unpacked release');
  assert.equal(JSON.parse(fs.readFileSync(path.join(t.root, '0.24.10/package.json'), 'utf8')).version, '0.24.10');
  assert.deepEqual(fs.readdirSync(t.root).sort(), ['0.24.10', 'current'], 'no staging folder or temp link left behind');
  fs.rmSync(path.join(t.w, 'calls.log'));
  const again = await t.run(['0.24.10']);
  assert.match(again.out, /^eng-standard 0\.24\.10 already installed at /);
  assert.equal(t.calls(), '', 'an installed release needs no gh and no network');
});

test('gh route: latest is the highest vX.Y.Z tag by semver, installed from its asset', async () => {
  const t = world();
  release(t, '0.24.10');
  const r = await t.run(['latest']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /eng-standard 0\.24\.10 installed at /);
  assert.match(t.calls(), /^gh api repos\/Slaytek-Systems\/eng-standard-releases\/tags --paginate/m);
});

// Always-latest (Matt, 10 Dec 2026): latest leaves one release in the cache, and the refreshed launcher runs it whatever
// the repo's eng.version says.
test('latest refreshes a stock sibling, prunes every other 0.x release, and the launcher runs it despite a pin', async () => {
  const t = world({ tags: ['v0.30.0', 'v0.34.0', 'v0.34.1'] });
  const old = '#!/bin/sh\n# eng launcher: old fixture\necho "release 0.30.0"\n';
  const launcher = path.join(t.bin, 'eng'), installer = path.join(t.bin, 'eng-machine-install');
  const repo = path.join(t.w, 'home/repo'), cache = path.join(t.root, 'update-check.json');
  write(launcher, old, 0o755);
  write(installer, fs.readFileSync(INSTALLER), 0o755);
  write(path.join(repo, 'eng.config.yml'), 'eng:\n  version: "0.30.0"\n');
  for (const v of ['0.30.0', '0.29.10', '0.34.0']) write(path.join(t.root, v, 'bin/eng.mjs'), `console.log("release ${v}");`);
  write(path.join(t.root, '1.5.0/bin/eng.mjs'), 'console.log("withdrawn");');      // not 0.x: never pruned
  write(path.join(t.root, '.install-0.33.0.abc/x'), '');                            // another run's staging: left alone
  write(path.join(t.w, 'elsewhere/0.31.0/bin/eng.mjs'), 'console.log("elsewhere");');
  fs.symlinkSync(path.join(t.w, 'elsewhere/0.31.0'), path.join(t.root, '0.31.0'));   // a symlink: left alone, target kept
  write(path.join(t.root, '0.32.0'), 'a file, not a release');
  write(cache, JSON.stringify({ checkedAt: 0, latest: '0.30.0' }));
  release(t, '0.34.1', { launcher: true });
  release(t, '0.34.0', { launcher: true });

  const installed = await t.run(['latest'], { script: installer });
  assert.equal(installed.code, 0, installed.err);
  assert.match(installed.out, /^eng-machine-install: removed 3 older releases from .*\neng-standard 0\.34\.1 installed at /);
  assert.deepEqual(fs.readdirSync(t.root).sort(), ['.install-0.33.0.abc', '0.31.0', '0.32.0', '0.34.1', '1.5.0', 'current', 'update-check.json']);
  assert.ok(fs.existsSync(path.join(t.w, 'elsewhere/0.31.0/bin/eng.mjs')), 'a symlinked folder\'s target is never touched');
  assert.match(fs.readFileSync(launcher, 'utf8'), /^# eng-launcher-installed: 0\.34\.1$/m);
  assert.equal(fs.statSync(launcher).mode & 0o777, 0o755);
  assert.ok(!fs.readdirSync(t.bin).some(name => name.startsWith('.eng.')));
  fs.rmSync(path.join(t.root, '0.31.0'));

  const ran = await t.run(['scan'], { script: launcher, cwd: repo, extra: { ENG_UPDATE_CHECK_FOREGROUND: '1' } });
  assert.deepEqual({ code: ran.code, out: ran.out, err: ran.err }, { code: 0, out: 'release 0.34.1', err: '' }, 'the pin to 0.30.0 is ignored');
  assert.equal(JSON.parse(fs.readFileSync(cache, 'utf8')).latest, '0.34.1');
  fs.writeFileSync(cache, JSON.stringify({ checkedAt: Date.now(), latest: '0.34.2' }));
  assert.equal((await t.run(['scan'], { script: launcher, cwd: repo })).err, 'eng: update available 0.34.1 -> 0.34.2 — run: eng-machine-install latest');

  const current = fs.statSync(launcher).ino;
  const exact = await t.run(['0.34.0'], { script: installer });
  assert.equal(exact.code, 0, exact.err);
  assert.doesNotMatch(exact.out, /removed/, 'an exact version prunes nothing');
  assert.ok(fs.existsSync(path.join(t.root, '0.34.1/bin/eng.mjs')) && fs.existsSync(path.join(t.root, '0.34.0/bin/eng.mjs')));
  assert.equal(fs.statSync(launcher).ino, current, 'installing an older release leaves the launcher alone');
  assert.equal((await t.run(['scan'], { script: launcher, cwd: repo })).out, 'release 0.34.1', 'the newest still runs');
  const otherStore = await t.run(['0.34.0'], { script: installer, extra: { ENG_MACHINE_ROOT: path.join(t.w, 'other-store') } });
  assert.equal(otherStore.code, 0, otherStore.err);
  assert.equal(fs.statSync(launcher).ino, current, 'the installed launcher version also guards a different store');
  const again = await t.run([], { script: installer });
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /^eng-machine-install: removed 1 older release from .*\neng-standard 0\.34\.1 already installed/, 'no argument is latest, and it prunes when already current');
  assert.equal(fs.statSync(launcher).ino, current, 'already current is a no-op for the launcher');
  assert.ok(fs.existsSync(path.join(t.w, 'other-store/0.34.0/bin/eng.mjs')), 'another store is never pruned');
  write(launcher, old, 0o755);
  assert.equal((await t.run(['0.34.1'], { script: installer })).code, 0);
  assert.match(fs.readFileSync(launcher, 'utf8'), /^# eng-launcher-installed: 0\.34\.1$/m, 'retry repairs the launcher from the installed release');
});

// Review r1 of #289: prune works on the physical root, never removes the kept release or a newer one, and keeps a
// release a running process still uses.
test('latest prunes only older real folders in the physical root: never through a symlinked path, the kept release, a newer one, or one in use', async () => {
  const t = world({ tags: ['v0.34.1'], ghAuth: 1 });        // the token route
  release(t, '0.34.1');
  const real = path.join(t.w, 'real'), cache = path.join(real, 'cache'), lexical = path.join(t.w, 'x/cache');
  fs.mkdirSync(path.join(real, 'deep'), { recursive: true }); fs.mkdirSync(path.join(t.w, 'x'));
  fs.symlinkSync(path.join(real, 'deep'), path.join(t.w, 'x/alias'));
  const root = `${t.w}/x/alias/../cache`;   // physically real/cache, lexically x/cache (path.join would normalise it)
  for (const v of ['0.30.0', '0.33.0', '0.35.0']) write(path.join(cache, v, 'bin/eng.mjs'), `console.log("${v}")`);
  write(path.join(lexical, '0.30.0/bin/eng.mjs'), 'console.log("decoy")');
  // The running eng was started through the cache alias, so its argument names the release by another path.
  const busy = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', `${root}/0.33.0/bin/eng.mjs`], { stdio: 'ignore' });
  try {
    const r = await t.run(['latest'], { extra: { ENG_MACHINE_ROOT: root, GH_TOKEN: TOKEN } });
    assert.equal(r.code, 0, r.err);
    if (!PROC) assert.match(r.out, /removed 2 older releases from .*real\/cache/, 'no /proc: nothing is known to be in use');
    else {
      assert.match(r.out, /removed 1 older release from .*real\/cache\n.*kept 0\.33\.0, still in use; an eng-machine-install latest after every eng using it exits removes it/);
      assert.deepEqual(fs.readdirSync(cache).sort(), ['0.33.0', '0.34.1', '0.35.0', 'current'], '0.30.0 went; the running 0.33.0 and the newer 0.35.0 stay');
    }
  } finally { busy.kill(); }
  assert.ok(fs.existsSync(path.join(lexical, '0.30.0/bin/eng.mjs')), 'nothing outside the physical root is touched');
  // Review r1 of #305: current lives in the physical root and names the newest installed release, 0.35.0, never the
  // 0.34.1 the tags chose, so the prune can never remove its target; the lexical decoy gets no link.
  assert.equal(fs.readlinkSync(path.join(cache, 'current')), '0.35.0');
  assert.deepEqual(fs.readdirSync(lexical), ['0.30.0'], 'no current, lock or temp link in the lexical decoy');
  if (busy.exitCode === null && busy.signalCode === null) await new Promise(r => busy.once('exit', r));
  const pick = await t.run(['--launcher-pick'], { script: path.join(PKG, 'machine/eng'), extra: { ENG_MACHINE_ROOT: root } });
  assert.equal(pick.out.split('\t')[0], '0.35.0', 'the launcher reads the same physical root, so it runs what current names');
  write(path.join(cache, '0.32.0/bin/eng.mjs'), 'console.log("0.32.0")');
  // Run from inside an idle older release: the check's own arguments never count as that release in use.
  const after = await t.run(['latest'], { cwd: path.join(cache, '0.32.0'), extra: { ENG_MACHINE_ROOT: root, GH_TOKEN: TOKEN } });
  assert.equal(after.code, 0, after.err);
  assert.match(after.out, PROC ? /removed 2 older releases/ : /removed 1 older release/, 'a latest after it exits removes it, and the idle folder it runs from');
  assert.doesNotMatch(after.out, /still in use/);
  assert.deepEqual(fs.readdirSync(cache).sort(), ['0.34.1', '0.35.0', 'current'], 'the newer 0.35.0 always stays; no lock or temp link left');
  assert.equal(fs.readlinkSync(path.join(cache, 'current')), '0.35.0');

  const linked = world({ tags: ['v0.23.9'] });
  write(path.join(linked.root, '0.23.8/bin/eng.mjs'), 'console.log("0.23.8")');
  fs.symlinkSync(path.join(linked.root, '0.23.8'), path.join(linked.root, '0.23.9'));
  const l = await linked.run(['latest']);
  assert.equal(l.code, 0, l.err);
  assert.doesNotMatch(l.out, /removed/, 'a symlinked kept release prunes nothing');
  assert.ok(fs.existsSync(path.join(linked.root, '0.23.8/bin/eng.mjs')), 'its target survives');
});

// 0.49.0: $root/current is a relative symlink to the newest installed 0.x release, so a skill a user links through it
// survives the prune. The installer never writes in an agent harness folder: the user's own link here is the only one.
test('current points at the newest installed release: latest moves it before the prune, an older exact install never does, and a rerun repairs it', async () => {
  const t = world({ tags: ['v0.34.0', 'v0.34.1'] });
  release(t, '0.34.0', { skill: true }); release(t, '0.34.1', { skill: true });
  const link = path.join(t.root, 'current'), home = path.join(t.w, 'home');
  const fresh = await t.run(['0.34.0']);
  assert.equal(fresh.code, 0, fresh.err);
  assert.equal(fs.readlinkSync(link), '0.34.0', 'a relative link to the release folder');
  const mine = path.join(home, '.agents/skills/eng-mechanic');                 // the user's own link, through current
  fs.mkdirSync(path.dirname(mine), { recursive: true });
  fs.symlinkSync(path.join(t.root, 'current/skills/eng-mechanic'), mine);
  assert.equal(fs.readFileSync(path.join(mine, 'SKILL.md'), 'utf8'), '# mechanic 0.34.0\n');

  const latest = await t.run(['latest']);
  assert.equal(latest.code, 0, latest.err);
  assert.match(latest.out, /removed 1 older release/);
  assert.equal(fs.readlinkSync(link), '0.34.1');
  assert.equal(fs.existsSync(path.join(t.root, '0.34.0')), false, '0.34.0 is pruned');
  assert.equal(fs.readFileSync(path.join(mine, 'SKILL.md'), 'utf8'), '# mechanic 0.34.1\n', 'the skill link still resolves, now to 0.34.1');

  const older = await t.run(['0.34.0']);
  assert.equal(older.code, 0, older.err);
  assert.ok(fs.existsSync(path.join(t.root, '0.34.0/bin/eng.mjs')));
  assert.equal(fs.readlinkSync(link), '0.34.1', 'an older exact install never moves current back');
  const olderAgain = await t.run(['0.34.0']);
  assert.match(olderAgain.out, /already installed/);
  assert.equal(fs.readlinkSync(link), '0.34.1', 'nor does an older one already installed');

  fs.unlinkSync(link);                                                            // a machine from before 0.49.0
  const repaired = await t.run(['latest']);
  assert.equal(repaired.code, 0, repaired.err);
  assert.match(repaired.out, /eng-standard 0\.34\.1 already installed/);
  assert.equal(fs.readlinkSync(link), '0.34.1', 'already installed creates a missing current');
  fs.unlinkSync(link); fs.symlinkSync('0.30.0', link);                            // dangling, from an old layout
  assert.equal((await t.run(['0.34.1'])).code, 0);
  assert.equal(fs.readlinkSync(link), '0.34.1', 'a stale symlink is replaced');

  assert.deepEqual(fs.readdirSync(t.root).filter(f => f.startsWith('.current.')), [], 'no temp link left');
  assert.deepEqual(fs.readdirSync(home), ['.agents'], 'nothing written in HOME');
  assert.deepEqual(fs.readdirSync(path.join(home, '.agents/skills')), ['eng-mechanic'], 'only the user\'s own link in the harness folder');
});

test('a file or folder at current is never replaced: the install says so and fails', async () => {
  for (const kind of ['file', 'folder']) {
    const t = world({ tags: ['v0.34.1'] });
    release(t, '0.34.1');
    const link = path.join(t.root, 'current');
    if (kind === 'file') write(link, 'mine\n'); else write(path.join(link, 'keep'), 'mine\n');
    const r = await t.run(['latest']);
    assert.equal(r.code, 1, kind);
    assert.equal(r.err, `eng-machine-install: eng-standard 0.34.1 is installed, but ${link} is a file or folder, not a symlink, so it was left as it is. Move it aside, then run eng-machine-install 0.34.1 again`);
    assert.ok(fs.existsSync(path.join(t.root, '0.34.1/bin/eng.mjs')), 'the release itself is installed');
    assert.equal(fs.readFileSync(kind === 'file' ? link : path.join(link, 'keep'), 'utf8'), 'mine\n', `the ${kind} is untouched`);
    assert.deepEqual(fs.readdirSync(t.root).filter(f => f.startsWith('.current.')), [], 'no temp link left');
    const again = await t.run(['0.34.1']);
    assert.equal(again.code, 1, 'already installed checks it too');
    fs.rmSync(link, { recursive: true });
    assert.equal((await t.run(['0.34.1'])).code, 0, 'once it is moved aside, a rerun creates current');
    assert.equal(fs.readlinkSync(link), '0.34.1');
  }
});

// Review r1 of #305: Matt's rule holds whatever path names the folder. A --bin or a cache inside an agent harness
// folder, directly or through a symlink, is refused before anything is written.
test('install.sh and eng-machine-install refuse a target inside an agent harness folder, however it is named', async () => {
  const t = world({ tags: ['v0.34.1'] });
  release(t, '0.34.1');
  const home = path.join(t.w, 'home');
  const bin = await t.run(['--bin', path.join(home, '.claude/bin'), '0.34.1'], { script: BOOT });
  assert.equal(bin.code, 1);
  assert.equal(bin.err, `install.sh: refusing to install into ${home}/.claude/bin: it is inside ~/.claude, an agent harness folder, and eng never writes there; pick another --bin`);
  const cache = await t.run(['latest'], { extra: { ENG_MACHINE_ROOT: path.join(home, '.agents/cache') } });
  assert.equal(cache.code, 1);
  assert.match(cache.err, /^eng-machine-install: refusing to install into .*\/home\/\.agents\/cache: it is inside ~\/\.agents, an agent harness folder/);
  // The default cache, linked into ~/.codex, and a spelling with a symlink and `..` that lands in ~/.config/opencode.
  fs.mkdirSync(path.join(home, '.codex/store'), { recursive: true }); fs.mkdirSync(path.join(home, '.local/lib'), { recursive: true });
  fs.symlinkSync(path.join(home, '.codex/store'), path.join(home, '.local/lib/eng-standard'));
  const linked = await t.run(['latest'], { extra: { ENG_MACHINE_ROOT: '' } });
  assert.equal(linked.code, 1);
  assert.match(linked.err, /it is inside ~\/\.codex, an agent harness folder/);
  fs.mkdirSync(path.join(home, '.config/opencode/deep'), { recursive: true });
  fs.symlinkSync(path.join(home, '.config/opencode/deep'), path.join(t.w, 'alias'));
  const dotted = await t.run(['latest'], { extra: { ENG_MACHINE_ROOT: `${t.w}/alias/../cache` } });
  assert.equal(dotted.code, 1);
  assert.match(dotted.err, /it is inside ~\/\.config\/opencode, an agent harness folder/);
  // A `..` after a folder that does not exist: mkdir folds it and then follows the link, so it is refused unchecked
  // neither way. Nor a symlink that points nowhere, whose target mkdir would make.
  fs.symlinkSync(path.join(home, '.claude/made'), path.join(t.w, 'dangling'));
  const nowhere = `${t.w}/nowhere/../alias/cache`, dangling = `${t.w}/dangling/cache`;
  for (const [out, why] of [[nowhere, 'a \\.\\. after a folder that does not exist'], [dangling, `${t.w}/dangling is a symlink to a folder that does not exist`]]) {
    const root = await t.run(['latest'], { extra: { ENG_MACHINE_ROOT: out } });
    assert.equal(root.code, 1, out);
    assert.match(root.err, new RegExp(`^refusing ${out.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: ${why}; name the folder without it\\neng-machine-install: could not check `), root.err);
    const bin = await t.run(['--bin', out, '0.34.1'], { script: BOOT });
    assert.equal(bin.code, 1, out);
    assert.match(bin.err, new RegExp(`: ${why}; name the folder without it\\ninstall\\.sh: could not check `), bin.err);
  }
  assert.equal(fs.existsSync(path.join(t.w, 'nowhere')), false);
  for (const d of ['.claude', '.agents']) assert.equal(fs.existsSync(path.join(home, d)), false, `nothing created in ~/${d}`);
  assert.deepEqual(fs.readdirSync(path.join(home, '.codex/store')), [], 'nothing written through the link');
  assert.deepEqual(fs.readdirSync(path.join(home, '.config/opencode')), ['deep'], 'nothing written beside the link target');
  assert.doesNotMatch(t.calls(), /release download|npm ci/, 'refused before any download');
});

// Review r5 of #307: a harness folder is found from the physical HOME part by part, and a harness link that points
// nowhere guards where it points without blocking an unrelated install.
test('the harness guard: a HOME spelled with a symlink and .., and a harness link that points nowhere yet', async () => {
  const t = world({ tags: ['v0.34.1'] });
  release(t, '0.34.1');
  // HOME is hlink/../home, and hlink points into elsewhere/deep: the kernel's HOME is elsewhere/home, not w/home.
  fs.mkdirSync(path.join(t.w, 'elsewhere/deep'), { recursive: true }); fs.mkdirSync(path.join(t.w, 'elsewhere/home'));
  fs.symlinkSync(path.join(t.w, 'elsewhere/deep'), path.join(t.w, 'hlink'));
  fs.mkdirSync(path.join(t.w, 'dots'));
  fs.symlinkSync(path.join(t.w, 'dots'), path.join(t.w, 'elsewhere/home/.claude'));
  const home = `${t.w}/hlink/../home`;
  for (const [args, script] of [[['--bin', path.join(t.w, 'dots/bin'), '0.34.1'], BOOT], [['0.34.1'], INSTALLER]]) {
    const r = await t.run(args, { script, extra: { HOME: home, ENG_MACHINE_ROOT: path.join(t.w, 'dots/cache') } });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /it is inside ~\/\.claude, an agent harness folder/);
  }
  assert.deepEqual(fs.readdirSync(path.join(t.w, 'dots')), [], 'nothing written where ~/.claude leads');
  // ~/.codex links to a folder that does not exist yet: an unrelated install goes ahead; one where it leads is refused.
  const plain = path.join(t.w, 'home');
  fs.symlinkSync(path.join(t.w, 'not-yet'), path.join(plain, '.codex'));
  const fine = await t.run(['--bin', path.join(t.w, 'tools'), '0.34.1'], { script: BOOT, extra: { ENG_MACHINE_ROOT: path.join(t.w, 'cache') } });
  assert.equal(fine.code, 0, fine.err);
  assert.match(fine.out, /eng-standard 0\.34\.1 installed at /);
  for (const [args, script] of [[['--bin', path.join(t.w, 'not-yet/bin'), '0.34.1'], BOOT], [['0.34.1'], INSTALLER]]) {
    const r = await t.run(args, { script, extra: { ENG_MACHINE_ROOT: path.join(t.w, 'not-yet/cache') } });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /it is inside ~\/\.codex, an agent harness folder/);
  }
  assert.equal(fs.existsSync(path.join(t.w, 'not-yet')), false, 'nothing made where ~/.codex leads');
  // Review r6: a dangling link whose target goes through a symlink and then `..`. ~/.agents points at hop/../made, and
  // hop leads into far/deep, so the kernel lands in far/made, not the made beside hop.
  fs.mkdirSync(path.join(t.w, 'far/deep'), { recursive: true });
  fs.symlinkSync(path.join(t.w, 'far/deep'), path.join(t.w, 'hop'));
  fs.symlinkSync(`${t.w}/hop/../made`, path.join(plain, '.agents'));
  const lands = await t.run(['--bin', path.join(t.w, 'far/made/bin'), '0.34.1'], { script: BOOT, extra: { ENG_MACHINE_ROOT: path.join(t.w, 'cache') } });
  assert.equal(lands.code, 1, lands.err);
  assert.match(lands.err, /it is inside ~\/\.agents, an agent harness folder/);
  assert.equal(fs.existsSync(path.join(t.w, 'far/made')), false, 'nothing made where ~/.agents leads');
  const beside = await t.run(['--bin', path.join(t.w, 'made/bin'), '0.34.1'], { script: BOOT, extra: { ENG_MACHINE_ROOT: path.join(t.w, 'cache') } });
  assert.equal(beside.code, 0, `the made beside hop is not where ~/.agents leads: ${beside.err}`);
  // Review r7: a stale harness link whose target goes through a regular file (lstat throws ENOTDIR there) neither
  // blocks an unrelated install nor stops guarding where it leads once folded: file/child/../../made is made.
  write(path.join(t.w, 'file'), 'not a folder\n');
  fs.symlinkSync(`${t.w}/file/child/../../made2`, path.join(plain, '.cursor'));
  for (const [args, script] of [[['--bin', path.join(t.w, 'tools3'), '0.34.1'], BOOT], [['0.34.1'], INSTALLER]]) {
    const r = await t.run(args, { script, extra: { ENG_MACHINE_ROOT: path.join(t.w, 'cache3') } });
    assert.equal(r.code, 0, r.err);
  }
  const stale = await t.run(['--bin', path.join(t.w, 'made2/bin'), '0.34.1'], { script: BOOT, extra: { ENG_MACHINE_ROOT: path.join(t.w, 'cache') } });
  assert.equal(stale.code, 1, stale.err);
  assert.match(stale.err, /it is inside ~\/\.cursor, an agent harness folder/);
  assert.equal(fs.existsSync(path.join(t.w, 'made2')), false, 'nothing made where ~/.cursor leads');
  // Review r8: only ENOTDIR counts as missing. A harness link through a folder that cannot be read (EACCES) is never
  // assumed safe: the check stops, and nothing is installed. (Root reads any folder, so this case needs a plain user.)
  if (process.getuid?.() !== 0) {
    fs.unlinkSync(path.join(plain, '.cursor'));
    fs.mkdirSync(path.join(t.w, 'locked/inner'), { recursive: true });
    fs.symlinkSync(`${t.w}/locked/inner/x`, path.join(plain, '.cursor'));
    fs.chmodSync(path.join(t.w, 'locked'), 0o000);
    try {
      for (const [args, script] of [[['--bin', path.join(t.w, 'tools4'), '0.34.1'], BOOT], [['0.34.1'], INSTALLER]]) {
        const r = await t.run(args, { script, extra: { ENG_MACHINE_ROOT: path.join(t.w, 'cache4') } });
        assert.equal(r.code, 1, r.err);
        assert.match(r.err, /EACCES[\s\S]*could not check /);
      }
      assert.equal(fs.existsSync(path.join(t.w, 'tools4')) || fs.existsSync(path.join(t.w, 'cache4')), false, 'nothing written');
    } finally { fs.chmodSync(path.join(t.w, 'locked'), 0o755); }
  }
});

// Review r2 of #305: a harness folder that is itself a link still counts; install.sh checks the cache before it writes;
// and a launcher reached through a harness folder is never refreshed.
test('the harness guard follows a linked harness folder, checks the cache from install.sh, and skips a launcher inside one', async () => {
  const t = world({ tags: ['v0.34.0'] });
  release(t, '0.34.0', { launcher: true });
  const home = path.join(t.w, 'home'), dots = path.join(t.w, 'dotfiles/claude');
  fs.mkdirSync(dots, { recursive: true });
  fs.symlinkSync(dots, path.join(home, '.claude'));
  for (const bin of [path.join(home, '.claude/bin'), path.join(dots, 'bin')]) {
    const r = await t.run(['--bin', bin, '0.34.0'], { script: BOOT });
    assert.equal(r.code, 1, bin);
    assert.match(r.err, /it is inside ~\/\.claude, an agent harness folder/, bin);
  }
  const tools = path.join(t.w, 'tools');
  const cache = await t.run(['--bin', tools, '0.34.0'], { script: BOOT, extra: { ENG_MACHINE_ROOT: path.join(home, '.agents/cache') } });
  assert.equal(cache.code, 1);
  assert.match(cache.err, /^install\.sh: refusing to install into .*\.agents\/cache: it is inside ~\/\.agents/);
  assert.equal(fs.existsSync(tools), false, 'refused before writing --bin');
  assert.deepEqual(fs.readdirSync(dots), [], 'nothing written in the linked harness folder');
  // ~/.local/bin linked into ~/.codex: the default cache is fine, but the stock launcher there is left alone.
  const old = '#!/bin/sh\n# eng launcher: old fixture\n';
  write(path.join(home, '.codex/bin/eng'), old, 0o755);
  fs.mkdirSync(path.join(home, '.local'), { recursive: true });
  fs.symlinkSync(path.join(home, '.codex/bin'), path.join(home, '.local/bin'));
  const r = await t.run(['latest'], { extra: { ENG_MACHINE_ROOT: '' } });
  assert.equal(r.code, 0, r.err);
  assert.equal(fs.readFileSync(path.join(home, '.codex/bin/eng'), 'utf8'), old, 'never refreshed inside ~/.codex');
  assert.deepEqual(fs.readdirSync(path.join(home, '.codex/bin')), ['eng'], 'no staging file there either');
});

test('the prune keeps the folder current resolves to, even behind a newer alias', async () => {
  const t = world({ tags: ['v0.34.1'] });
  release(t, '0.34.1');
  write(path.join(t.root, '0.30.0/bin/eng.mjs'), 'console.log("0.30.0")');
  fs.symlinkSync('0.30.0', path.join(t.root, '0.35.0'));          // a newer name for an older real folder
  const r = await t.run(['latest']);
  assert.equal(r.code, 0, r.err);
  assert.equal(fs.readlinkSync(path.join(t.root, 'current')), '0.35.0', 'the newest installed name');
  assert.ok(fs.existsSync(path.join(t.root, 'current/bin/eng.mjs')), 'current still resolves: 0.30.0 was kept');
  // Review r3 of #305: current's target nested inside an older folder keeps that folder too.
  const n = world({ tags: ['v0.34.1'] });
  release(n, '0.34.1');
  write(path.join(n.root, '0.30.0/copied-release/bin/eng.mjs'), 'console.log("copy")');
  write(path.join(n.root, '0.31.0/bin/eng.mjs'), 'console.log("0.31.0")');
  fs.symlinkSync('0.30.0/copied-release', path.join(n.root, '0.35.0'));
  const nested = await n.run(['latest']);
  assert.equal(nested.code, 0, nested.err);
  assert.equal(fs.readlinkSync(path.join(n.root, 'current')), '0.35.0');
  assert.ok(fs.existsSync(path.join(n.root, 'current/bin/eng.mjs')), 'current still resolves: the folder holding its target was kept');
  assert.equal(fs.existsSync(path.join(n.root, '0.31.0')), false, 'an unrelated older release is still pruned');
});

test('an install publishes under the lock, and an install already in place is re-checked once it holds it', async () => {
  const t = world({ tags: ['v0.34.0'] });
  release(t, '0.34.0');
  const lock = path.join(t.root, '.install.lock'), dest = path.join(t.root, '0.34.0');
  write(path.join(lock, 'pid'), '1\n');
  const waiting = `eng-machine-install: waiting for another eng-machine-install (pid 1), which holds ${fs.realpathSync(t.root)}/.install.lock`;
  // At the waiting line the installer has downloaded, checked and staged the release and is blocked on the lock.
  const once = act => { let done = false; return err => { if (!done && err.includes(waiting)) { done = true; act(); } }; };
  let seen;
  const fresh = await t.run(['0.34.0'], { onErr: once(() => {
    seen = fs.existsSync(dest);
    fs.rmSync(lock, { recursive: true, force: true });
  }) });
  assert.equal(fresh.code, 0, fresh.err);
  assert.equal(fresh.err, waiting);
  assert.equal(seen, false, 'not published while another install held the lock');
  assert.ok(fs.existsSync(path.join(dest, 'bin/eng.mjs')));
  write(path.join(lock, 'pid'), '1\n');
  const again = await t.run(['0.34.0'], { onErr: once(() => {
    fs.rmSync(dest, { recursive: true, force: true });                          // a latest prunes it meanwhile
    fs.rmSync(lock, { recursive: true, force: true });
  }) });
  assert.equal(again.code, 1);
  assert.equal(again.err, `${waiting}\neng-machine-install: eng-standard 0.34.0 was removed by another eng-machine-install latest while this one waited; run eng-machine-install 0.34.0 again`);
  assert.equal(fs.existsSync(lock), false, 'its own lock is released on failure');
});

test('when another install publishes first, this one keeps that release and says so', async () => {
  const t = world({ tags: ['v0.34.0'] });
  release(t, '0.34.0');
  const lock = path.join(t.root, '.install.lock'), dest = path.join(t.root, '0.34.0');
  write(path.join(lock, 'pid'), '1\n');
  let done = false;
  const r = await t.run(['0.34.0'], { onErr: err => {
    if (done || !err.includes('waiting for another')) return;
    done = true;
    write(path.join(dest, 'bin/eng.mjs'), 'theirs');
    fs.rmSync(lock, { recursive: true, force: true });
  } });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, `eng-standard 0.34.0 already installed at ${dest} (by another run)`);
  assert.equal(fs.readFileSync(path.join(dest, 'bin/eng.mjs'), 'utf8'), 'theirs');
  assert.deepEqual(fs.readdirSync(t.root).sort(), ['0.34.0', 'current'], 'no staging folder left, nothing nested');
  assert.deepEqual(fs.readdirSync(dest), ['bin']);
});

test('a step that fails after the publish is named, and the steps after it do not run', async () => {
  const t = world({ tags: ['v0.34.0'] }), bin = path.join(t.w, 'tools');
  release(t, '0.34.0', { launcher: true });
  const old = path.join(t.root, '0.33.0'), script = path.join(bin, 'eng-machine-install'), stock = fs.readFileSync(path.join(PKG, 'machine/eng'), 'utf8');
  write(path.join(old, 'bin/eng.mjs'), 'old');
  write(script, fs.readFileSync(INSTALLER, 'utf8'));
  write(path.join(bin, 'eng'), stock);
  const eng = () => fs.readFileSync(path.join(bin, 'eng'), 'utf8');
  // A folder where the update's temp link, or the old release's own files, cannot be removed: only root could.
  const locked = async (dir, args) => { fs.chmodSync(dir, 0o555); try { return await t.run(args, { script }); } finally { fs.chmodSync(dir, 0o755); } };
  if (process.getuid?.() === 0) return;
  const prune = await locked(path.join(old, 'bin'), ['latest']);
  assert.equal(prune.code, 1);
  assert.match(prune.err, /eng-machine-install: eng-standard 0\.34\.0 is installed, but could not remove the older releases from \S+; retry this install$/);
  assert.equal(fs.readlinkSync(path.join(t.root, 'current')), '0.34.0', 'current moved before the prune');
  assert.equal(eng(), stock, 'the launcher step did not run');
  const launcher = await locked(bin, ['latest']);
  assert.equal(launcher.code, 1);
  assert.match(launcher.err, /eng-machine-install: eng-standard 0\.34\.0 is installed, but could not refresh the eng launcher; retry this install$/);
  assert.equal(fs.existsSync(old), false, 'the prune ran before the launcher');
  const retry = await t.run(['latest'], { script });
  assert.equal(retry.code, 0, retry.err);
  assert.match(eng(), /\n# eng-launcher-installed: 0\.34\.0\n$/);
});

test('an install starts Node once per stage that needs it: five times, and twice when the release is already there', async () => {
  const t = world({ tags: ['v0.34.0'] }), starts = path.join(t.w, 'node.log');
  release(t, '0.34.0');
  write(path.join(t.bin, 'node'), `#!/bin/sh\necho start >> "${starts}"\nexec "${process.execPath}" "$@"\n`, 0o755);
  const count = async () => {
    fs.rmSync(starts, { force: true });
    const r = await t.run(['latest']);
    assert.equal(r.code, 0, r.err);
    return fs.readFileSync(starts, 'utf8').trim().split('\n').length;
  };
  assert.deepEqual([await count(), await count()], [5, 2]);
});

test('a second install waits for the lock another holds, then updates current and prunes', async () => {
  const t = world({ tags: ['v0.34.1'] });
  release(t, '0.34.1');
  const lock = path.join(t.root, '.install.lock');
  write(path.join(lock, 'pid'), '1\n');
  let held;
  const r = await t.run(['latest'], { onErr: err => {
    if (held === undefined && err.includes('waiting for another eng-machine-install (pid 1)')) { held = fs.existsSync(lock); fs.rmSync(lock, { recursive: true, force: true }); }
  } });
  assert.equal(r.code, 0, r.err);
  assert.equal(held, true, 'it waited while the other lock was there');
  assert.equal(fs.readlinkSync(path.join(t.root, 'current')), '0.34.1');
  assert.deepEqual(fs.readdirSync(t.root).sort(), ['0.34.1', 'current'], 'its own lock is released');
});

test('install.sh takes a relative --bin that starts with -', async () => {
  const t = world({ tags: ['v0.34.1'] });
  release(t, '0.34.1');
  const r = await t.run(['--bin', '-tools', '0.34.1'], { script: BOOT });
  assert.equal(r.code, 0, r.err);
  for (const f of ['eng', 'eng-machine-install']) assert.ok(fs.existsSync(path.join(t.w, '-tools', f)), f);
});

// Review r1 of #289 (carried): a relative root that starts with - is a folder, not an option.
test('a fresh install into a relative root that starts with - works', async () => {
  const t = world({ tags: ['v0.34.1'] });
  release(t, '0.34.1');
  const r = await t.run(['latest'], { extra: { ENG_MACHINE_ROOT: "-cache ' space" } });
  assert.equal(r.code, 0, r.err);
  assert.ok(fs.existsSync(path.join(t.w, "-cache ' space/0.34.1/bin/eng.mjs")));
});

test('the installer refreshes the default bin only for the default release store', async () => {
  const t = world({ tags: ['v0.34.0'] }), old = '#!/bin/sh\n# eng launcher: old fixture\n';
  const launcher = path.join(t.w, 'home/.local/bin/eng');
  write(launcher, old, 0o755);
  const checkoutHash = sha(path.join(PKG, 'machine/eng'));
  release(t, '0.34.0', { launcher: true });
  const isolated = await t.run(['latest']);
  assert.equal(isolated.code, 0, isolated.err);
  assert.equal(fs.readFileSync(launcher, 'utf8'), old);
  const installed = await t.run(['latest'], { extra: { ENG_MACHINE_ROOT: '' } });
  assert.equal(installed.code, 0, installed.err);
  assert.match(fs.readFileSync(launcher, 'utf8'), /^# eng-launcher-installed: 0\.34\.0$/m);
  assert.equal(sha(path.join(PKG, 'machine/eng')), checkoutHash, 'never replace the checkout sibling');
});

test('the installer leaves unrelated commands and symlinked launchers alone', async () => {
  const t = world({ tags: ['v0.34.0'] });
  const launcher = path.join(t.bin, 'eng'), installer = path.join(t.bin, 'eng-machine-install');
  const custom = '#!/bin/sh\necho "custom command"\n';
  write(launcher, custom, 0o755);
  write(installer, fs.readFileSync(INSTALLER), 0o755);
  release(t, '0.34.0', { launcher: true });
  assert.equal((await t.run(['latest'], { script: installer })).code, 0);
  assert.equal(fs.readFileSync(launcher, 'utf8'), custom);
  const target = path.join(t.w, 'linked-eng');
  write(target, '#!/bin/sh\n# eng launcher: old fixture\n', 0o755);
  fs.renameSync(launcher, path.join(t.bin, 'custom-eng'));
  fs.symlinkSync(target, launcher);
  assert.equal((await t.run(['0.34.0'], { script: installer })).code, 0);
  assert.equal(fs.readlinkSync(launcher), target);
  assert.match(fs.readFileSync(target, 'utf8'), /old fixture/);
});

// Matt's decision (2 Dec 2026): the 1.x line is withdrawn, and its tags stay on the
// repo. `latest` means the newest v0.x.y release, and an exact 1.x install is refused with one line naming the decision.
test('latest is the newest v0.x.y tag: 1.x tags on the repo are ignored, and an exact 1.x install is refused', async () => {
  const t = world({ tags: ['v0.26.0', 'v0.26.1', 'v1.4.0', 'v1.5.0'] });
  release(t, '0.26.1');
  const r = await t.run(['latest']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^eng-standard 0\.26\.1 installed at .*\/root\/0\.26\.1$/);
  assert.doesNotMatch(t.calls(), /v1\.(4|5)\.0/, 'no 1.x tag is read, downloaded or installed');
  assert.deepEqual(fs.readdirSync(t.root).sort(), ['0.26.1', 'current']);
  release(t, '1.5.0');
  fs.writeFileSync(path.join(t.w, 'calls.log'), '');
  for (const v of ['1.5.0', 'v1.5.0', '2.0.0']) {
    const exact = await t.run([v]);
    assert.equal(exact.code, 1);
    assert.equal(exact.out, '');
    assert.equal(exact.err, `eng-machine-install: ${v.replace(/^v/, '')} is withdrawn: the 1.x line is withdrawn (Matt's decision, 2 Dec 2026); pin a 0.x release`);
  }
  assert.equal(t.calls(), '', 'nothing is read for a withdrawn version');
  assert.deepEqual(fs.readdirSync(t.root).sort(), ['0.26.1', 'current']);
});

test('token route: with gh not logged in, GH_TOKEN or GITHUB_TOKEN reads the API; the asset endpoint, never the browser URL', async () => {
  for (const token of [{ GH_TOKEN: TOKEN }, { GITHUB_TOKEN: TOKEN }]) {
    const t = world({ ghAuth: 1 });
    release(t, '0.24.10');
    hits.length = 0;
    const r = await t.run(['latest'], { extra: tokenEnv(t, token) });
    assert.equal(r.code, 0, r.err);
    leaks(r);
    assert.match(r.out, /^eng-standard 0\.24\.10 installed at .*\/root\/0\.24\.10$/);
    assert.ok(hits.some(h => h.path.includes('page=2')), 'every tag page is read');
    const api = hits.filter(h => h.path.startsWith('/repos/'));
    assert.ok(api.every(h => h.auth === `Bearer ${TOKEN}`), 'each API call carries the token');
    assert.equal(hits.filter(h => h.path.includes('/releases/assets/')).length, 2);
    assert.ok(hits.filter(h => h.path.includes('/releases/assets/')).every(h => h.accept === 'application/octet-stream'));
    const storage = hits.filter(h => h.path.startsWith('/storage/'));
    assert.equal(storage.length, 2);
    assert.ok(storage.every(h => h.auth === null), 'the redirect to storage carries no token');
    assert.equal(hits.filter(h => h.path.startsWith('/browser/')).length, 0, 'browser_download_url is never used');
    assert.doesNotMatch(t.calls(), /gh (api|release|repo)/, 'gh, not logged in, is asked nothing else');
  }
});

test('a checksum that does not match refuses before unpacking, on both routes, and installs nothing', async () => {
  for (const ghAuth of [0, 1]) {
    const t = world({ ghAuth });
    release(t, '0.24.10', { badSum: true });
    const r = await t.run(['0.24.10'], { extra: ghAuth ? tokenEnv(t) : {} });
    assert.equal(r.code, 1);
    leaks(r);
    assert.equal(r.err.split('\n').length, 1, r.err);
    assert.match(r.err, /^eng-machine-install: eng-standard-0\.24\.10\.tar\.gz \(sha256 [0-9a-f]{64}\) does not match eng-standard-0\.24\.10\.tar\.gz\.sha256 on the v0\.24\.10 Release; nothing installed$/);
    assert.doesNotMatch(t.calls(), /npm ci/);
    nothingInstalled(t, '0.24.10');
  }
});

test('a tarball whose package.json names another version is refused', async () => {
  const t = world();
  release(t, '0.24.10', { version: '0.24.9' });
  const r = await t.run(['0.24.10']);
  assert.equal(r.code, 1);
  assert.match(r.err, /tag v0\.24\.10 holds version 0\.24\.9; refusing/);
  nothingInstalled(t, '0.24.10');
});

test('a tag with no Release asset: gh clones the tag with one line saying so; a token without gh fails with one line', async () => {
  const t = world();
  const r = await t.run(['0.24.5']);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.err, 'eng-machine-install: v0.24.5 has no Release asset (tags before v0.24.6 have none); cloning the tag through gh instead');
  assert.match(t.calls(), /^gh repo clone Slaytek-Systems\/eng-standard-releases .* --branch v0\.24\.5 /m);
  assert.match(r.out, /eng-standard 0\.24\.5 installed at /);
  // A Release with neither asset (v0.9.0 and older) is the same as none.
  fs.mkdirSync(path.join(t.rel, 'v0.9.0'));
  assert.match((await t.run(['0.9.0'])).err, /v0\.9\.0 has no Release asset .*cloning the tag through gh instead$/);
  const tok = world({ ghAuth: 1 });
  const f = await tok.run(['0.24.5'], { extra: tokenEnv(tok) });
  assert.equal(f.code, 1);
  leaks(f);
  assert.equal(f.err, 'eng-machine-install: v0.24.5 has no Release asset (tags before v0.24.6 have none), and cloning the tag needs gh logged in; nothing installed');
  nothingInstalled(tok, '0.24.5');
});

test('a checksummed tarball with no bin/eng.mjs is never published, so a retry is not blocked', async () => {
  const t = world();
  release(t, '0.24.10', { noBin: true });
  const r = await t.run(['0.24.10']);
  assert.equal(r.code, 1);
  assert.equal(r.err, 'eng-machine-install: v0.24.10 has no regular file bin/eng.mjs; nothing installed');
  assert.doesNotMatch(t.calls(), /npm ci/);
  nothingInstalled(t, '0.24.10');
  release(t, '0.24.10');
  assert.equal((await t.run(['0.24.10'])).code, 0, 'a fixed Release installs on the next run');
});

test('from v0.24.6 on, a missing Release or asset fails with a retry line, never a clone; latest never falls back', async () => {
  for (const ghAuth of [0, 1]) {
    const t = world({ ghAuth });
    for (const v of ['0.24.6', '0.24.10']) {
      const r = await t.run([v], { extra: ghAuth ? tokenEnv(t) : {} });
      assert.equal(r.code, 1);
      leaks(r);
      assert.equal(r.err, `eng-machine-install: the Release for v${v} has no asset yet (eng-standard-${v}.tar.gz and eng-standard-${v}.tar.gz.sha256 are uploaded just after the tag); retry shortly. Nothing installed`);
      nothingInstalled(t, v);
    }
    // latest is the newest tag, v0.24.10, whose Release is not up yet; v0.24.9 has one, and is not installed instead.
    release(t, '0.24.9');
    const r = await t.run(['latest'], { extra: ghAuth ? tokenEnv(t) : {} });
    assert.equal(r.code, 1);
    leaks(r);
    assert.match(r.err, /^eng-machine-install: the Release for v0\.24\.10 has no asset yet .*retry shortly\. Nothing installed$/);
    assert.equal(fs.existsSync(path.join(t.root, '0.24.9')), false, 'no older tag');
    nothingInstalled(t, '0.24.10');
    assert.doesNotMatch(t.calls(), /repo clone|release download/);
    // Mid-upload: the tarball is up, its checksum not yet.
    release(t, '0.24.10', { only: 'eng-standard-0.24.10.tar.gz' });
    assert.match((await t.run(['0.24.10'], { extra: ghAuth ? tokenEnv(t) : {} })).err, /^eng-machine-install: the Release for v0\.24\.10 has no checksum asset yet .*retry shortly/);
    release(t, '0.24.10');
    assert.equal((await t.run(['latest'], { extra: ghAuth ? tokenEnv(t) : {} })).code, 0, 'once the assets are up, it installs');
  }
});

test('before v0.24.6, a Release with only one of the two assets uploaded is refused, never cloned around', async () => {
  const t = world();
  release(t, '0.24.5', { only: 'eng-standard-0.24.5.tar.gz' });
  const r = await t.run(['0.24.5']);
  assert.equal(r.code, 1);
  assert.match(r.err, /the v0\.24\.5 Release has only one of eng-standard-0\.24\.5\.tar\.gz and eng-standard-0\.24\.5\.tar\.gz\.sha256 uploaded/);
  release(t, '0.24.5');
  t.gh({ states: { 'eng-standard-0.24.5.tar.gz.sha256': 'starter' } });
  assert.match((await t.run(['0.24.5'])).err, /has only one of/, 'an asset in a failed-upload state does not count');
  assert.doesNotMatch(t.calls(), /repo clone|release download/);
  nothingInstalled(t, '0.24.5');
  t.gh({});
  assert.equal((await t.run(['0.24.5'])).code, 0, 'a backfilled Release before v0.24.6 installs from its asset');
  assert.doesNotMatch(t.calls(), /repo clone/);
});

test('a bad token, no auth at all, or an unreachable API fails with one line and never prints the token', async () => {
  const t = world({ ghAuth: 1 });
  release(t, '0.24.10');
  const bad = await t.run(['0.24.10'], { extra: { ...tokenEnv(t), GH_TOKEN: `${TOKEN}x` } });
  assert.equal(bad.code, 1);
  assert.ok(!(bad.out + bad.err).includes(`${TOKEN}x`));
  assert.match(bad.err, /^eng-machine-install: could not read the v0\.24\.10 Release of Slaytek-Systems\/eng-standard-releases: reading the v0\.24\.10 Release: HTTP 401; nothing installed$/);
  const none = await t.run(['0.24.10']);
  assert.equal(none.code, 1);
  assert.equal(none.err, 'eng-machine-install: could not read Slaytek-Systems/eng-standard-releases: HTTP 404 (read without credentials: for a private repo, log gh in or set GH_TOKEN or GITHUB_TOKEN); nothing installed',
    'without credentials a private repo reads as missing, so the line says how to read it');
  const down = await t.run(['latest'], { extra: { ...tokenEnv(t), ENG_GITHUB_API_URL: 'http://127.0.0.1:9' } });
  assert.equal(down.code, 1);
  leaks(down);
  assert.match(down.err, /^eng-machine-install: could not read the tags of Slaytek-Systems\/eng-standard-releases: cannot reach http:\/\/127\.0\.0\.1:9: [^\n]+; nothing installed$/);
  nothingInstalled(t, '0.24.10');
});

test('install.sh from a checkout copies the launcher and installer beside it into --bin, then installs the release', async () => {
  const t = world();
  release(t, '0.24.10');
  const dest = path.join(t.w, 'tools');
  const r = await t.run(['--bin', dest, '0.24.10'], { script: BOOT });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, new RegExp(`^eng and eng-machine-install installed in ${dest}\neng-standard 0\\.24\\.10 installed at `));
  assert.match(r.err, /is not on PATH\. Put it there ahead of anything else named eng$/);
  for (const f of ['eng', 'eng-machine-install']) {
    assert.equal(fs.readFileSync(path.join(dest, f), 'utf8'), fs.readFileSync(path.join(PKG, 'machine', f), 'utf8'));
    assert.equal(fs.statSync(path.join(dest, f)).mode & 0o777, 0o755);
  }
  assert.doesNotMatch(t.calls(), /contents\/machine/, 'a checkout reads nothing from the API');
  assert.deepEqual(fs.readdirSync(dest).sort(), ['eng', 'eng-machine-install'], 'no staging file left beside them');
  assert.match(t.calls(), /^gh auth token --hostname github\.com$/m, 'only the active gh credential is checked');
  assert.equal((await t.run(['a', 'b'], { script: BOOT })).code, 2);
  // A folder where the launcher goes fails, and nothing is put inside it.
  const odd = path.join(t.w, 'odd'); fs.mkdirSync(path.join(odd, 'eng'), { recursive: true });
  const r2 = await t.run(['--bin', odd, '0.24.10'], { script: BOOT });
  assert.equal(r2.code, 1);
  assert.equal(r2.err, `install.sh: could not replace ${odd}/eng (is it a folder?)`);
  assert.deepEqual(fs.readdirSync(path.join(odd, 'eng')), []);
  assert.deepEqual(fs.readdirSync(odd), ['eng'], 'the staging file is removed');
  // Matt's rule (0.49.0): with the defaults, install.sh writes only ~/.local/bin and ~/.local/lib/eng-standard, never
  // an agent harness folder.
  const home = path.join(t.w, 'home');
  assert.deepEqual(fs.readdirSync(home), [], 'nothing in HOME yet');
  const defaults = await t.run(['0.24.10'], { script: BOOT, extra: { ENG_MACHINE_ROOT: '' } });
  assert.equal(defaults.code, 0, defaults.err);
  assert.deepEqual(fs.readdirSync(home), ['.local']);
  assert.deepEqual(fs.readdirSync(path.join(home, '.local')).sort(), ['bin', 'lib']);
  assert.deepEqual(fs.readdirSync(path.join(home, '.local/lib')), ['eng-standard']);
  assert.equal(fs.readlinkSync(path.join(home, '.local/lib/eng-standard/current')), '0.24.10');
});

test('install.sh on its own reads both scripts from main through gh or a token, then installs latest', async () => {
  for (const ghAuth of [0, 1]) {
    const t = world({ ghAuth });
    release(t, '0.24.10');
    const alone = path.join(t.w, 'dl', 'install-eng.sh'), dest = path.join(t.w, 'tools');
    write(alone, fs.readFileSync(BOOT, 'utf8'));
    hits.length = 0;
    const r = await t.run(['--bin', dest], { script: alone, extra: ghAuth ? tokenEnv(t) : {} });
    assert.equal(r.code, 0, r.err);
    leaks(r);
    assert.match(r.out, /eng-standard 0\.24\.10 installed at /);
    for (const f of ['eng', 'eng-machine-install']) assert.equal(fs.readFileSync(path.join(dest, f), 'utf8'), fs.readFileSync(path.join(PKG, 'machine', f), 'utf8'));
    if (ghAuth) assert.ok(hits.some(h => h.path === `/repos/${REPO}/contents/machine/eng?ref=main` && h.auth === `Bearer ${TOKEN}`));
    else assert.match(t.calls(), /^gh api -H Accept: application\/vnd\.github\.raw repos\/Slaytek-Systems\/eng-standard-releases\/contents\/machine\/eng-machine-install\?ref=main$/m);
  }
});

// The route without credentials, for a public repo: no gh login, no GH_TOKEN or GITHUB_TOKEN. The same REST endpoints
// with no Authorization header, the same checksum check before anything is unpacked, and never a clone.
test('without gh or a token, a public repo installs from its checked Release asset; a bad checksum or no asset installs nothing', async () => {
  const t = world({ ghAuth: 1 });
  write(path.join(t.w, 'public'), '');
  release(t, '0.24.10');
  hits.length = 0;
  const r = await t.run(['latest']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /eng-standard 0\.24\.10 installed at /);
  assert.ok(hits.length > 0 && hits.every(h => h.auth === null), 'no request carries credentials');
  assert.ok(hits.some(h => h.path === `/repos/${REPO}`), 'the repo is read first');
  assert.ok(hits.some(h => h.path.startsWith('/storage/')), 'the asset came through the API endpoint and its redirect');
  assert.doesNotMatch(t.calls(), /^gh (api|release|repo)/m, 'gh is not logged in, so it is never asked for data');
  release(t, '0.24.9', { badSum: true });
  const bad = await t.run(['0.24.9']);
  assert.equal(bad.code, 1);
  assert.match(bad.err, /^eng-machine-install: eng-standard-0\.24\.9\.tar\.gz \(sha256 [0-9a-f]{64}\) does not match eng-standard-0\.24\.9\.tar\.gz\.sha256 on the v0\.24\.9 Release; nothing installed$/);
  nothingInstalled(t, '0.24.9');
  const old = await t.run(['0.3.0']);
  assert.equal(old.code, 1);
  assert.equal(old.err, 'eng-machine-install: v0.3.0 has no Release asset (tags before v0.24.6 have none), and cloning the tag needs gh logged in; nothing installed');
  nothingInstalled(t, '0.3.0');
});

// No credentials: install.sh never reads main. It takes eng and eng-machine-install out of the release it installs, the
// tarball checked against its .sha256 before it is unpacked, and installs that same release.
test('install.sh on its own, without gh or a token: scripts from the checked release, never main; a bad checksum or a private repo writes nothing', async () => {
  for (const kind of ['public', 'bad-sum', 'private']) {
    const t = world({ ghAuth: 1 });
    if (kind !== 'private') write(path.join(t.w, 'public'), '');
    release(t, '0.24.9', { machine: true });
    release(t, '0.24.10', { machine: true, badSum: kind === 'bad-sum' });
    const alone = path.join(t.w, 'dl', 'install-eng.sh'), dest = path.join(t.w, 'tools');
    write(alone, fs.readFileSync(BOOT, 'utf8'));
    hits.length = 0;
    const r = await t.run(['--bin', dest], { script: alone });
    assert.ok(hits.every(h => h.auth === null), 'no request carries credentials');
    assert.ok(!hits.some(h => h.path.includes('/contents/')), 'nothing is read from main');
    if (kind === 'public') {
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, /eng-standard 0\.24\.10 installed at /, 'latest is the newest v0.x.y tag');
      for (const f of ['eng', 'eng-machine-install']) assert.match(fs.readFileSync(path.join(dest, f), 'utf8'), /^# from release 0\.24\.10$/m, `${f} came from the release`);
    } else {
      assert.equal(r.code, 1);
      if (kind === 'private') assert.equal(r.err, 'install.sh: could not read Slaytek-Systems/eng-standard-releases: HTTP 404 (read without credentials: for a private repo, log gh in or set GH_TOKEN or GITHUB_TOKEN); nothing installed');
      else assert.match(r.err, /^install\.sh: eng-standard-0\.24\.10\.tar\.gz \(sha256 [0-9a-f]{64}\) does not match eng-standard-0\.24\.10\.tar\.gz\.sha256 on the v0\.24\.10 Release; nothing installed$/);
      assert.equal(fs.existsSync(dest), false, 'nothing written');
    }
  }
});

// Named apart from "install.sh on its own", which the public export reruns with the repo renamed: nothing here depends
// on the name beyond the API paths that test already checks.
test('a lone install.sh without credentials takes an exact pin, keeps one release on latest, and refuses a malformed or 1.x version', async () => {
  const t = world({ ghAuth: 1 });
  write(path.join(t.w, 'public'), '');
  release(t, '0.24.9', { machine: true });
  release(t, '0.24.10', { machine: true });
  const alone = path.join(t.w, 'dl', 'install-eng.sh'), dest = path.join(t.w, 'tools');
  write(alone, fs.readFileSync(BOOT, 'utf8'));
  hits.length = 0;
  const pinned = await t.run(['--bin', dest, 'v0.24.9'], { script: alone });
  assert.equal(pinned.code, 0, pinned.err);
  assert.match(pinned.out, /eng-standard 0\.24\.9 installed at /);
  assert.ok(hits.some(h => h.path === `/repos/${REPO}/releases/tags/v0.24.9`), 'a vX.Y.Z pin reads the vX.Y.Z Release, one v');
  assert.match(fs.readFileSync(path.join(dest, 'eng-machine-install'), 'utf8'), /^# from release 0\.24\.9$/m, 'an exact X.Y.Z takes that release');
  // latest stays latest: eng-machine-install runs in latest mode, so it keeps one clean install and removes 0.24.9.
  // The release is chosen once: the installed scripts take the version install.sh checked and read no tags again, so a
  // tag pushed in between (its assets not up yet) cannot fail the install after the scripts were replaced.
  hits.length = 0;
  const latest = await t.run(['--bin', dest], { script: alone });
  assert.equal(latest.code, 0, latest.err);
  assert.match(latest.out, /^eng-standard 0\.24\.10 installed at /m);
  assert.match(latest.out, /^eng-machine-install: removed 1 older release from /m);
  assert.deepEqual(fs.readdirSync(t.root).filter(v => /^\d/.test(v)), ['0.24.10']);
  assert.equal(hits.filter(h => h.path.startsWith(`/repos/${REPO}/tags`) && !h.path.includes('page=2')).length, 1, 'one walk of the tags');
  // latest X.Y.Z is latest with the release already chosen: it installs X.Y.Z, prunes, and reads no tags. Anything
  // else in the second place is a usage error.
  const root2 = path.join(t.w, 'root2');
  await t.run(['0.24.9'], { extra: { ENG_MACHINE_ROOT: root2 } });
  hits.length = 0;
  const picked = await t.run(['latest', '0.24.10'], { extra: { ENG_MACHINE_ROOT: root2 } });
  assert.equal(picked.code, 0, picked.err);
  assert.match(picked.out, /^eng-machine-install: removed 1 older release from /m);
  assert.deepEqual(fs.readdirSync(root2).filter(v => /^\d/.test(v)), ['0.24.10']);
  assert.ok(!hits.some(h => h.path.startsWith(`/repos/${REPO}/tags`)), 'no tags read');
  hits.length = 0;
  for (const args of [['0.24.9', '0.24.10'], ['latest', '1.0.0'], ['latest', 'soon'], ['latest', '0.24.10', 'x'], ['latest', '0.24.10\nx'], ['0.24.9\nx'], ['x\n0.24.9']]) {
    const r = await t.run(args, { extra: { ENG_MACHINE_ROOT: path.join(t.w, 'root3') } });
    assert.equal(r.code, 2, args.join(' ')); assert.equal(r.err, 'usage: eng-machine-install [latest | X.Y.Z]');
  }
  assert.deepEqual(hits, [], 'a malformed version is refused before any request');
  for (const [arg, code, err] of [['1.0.0', 1, 'install.sh: 1.0.0 is withdrawn: the 1.x line is withdrawn; pin a 0.x release; nothing installed'], ['soon', 2, 'usage: sh install.sh [--bin DIR] [X.Y.Z | latest]']]) {
    const r = await t.run(['--bin', path.join(t.w, `t-${arg}`), arg], { script: alone });
    assert.equal(r.code, code, arg); assert.equal(r.err, err);
    assert.equal(fs.existsSync(path.join(t.w, `t-${arg}`)), false, `${arg}: nothing written`);
  }
});
