import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execSync } from 'node:child_process';
import YAML from 'yaml';
import { releaseAssetNames, releasePlan, releaseTag, tagCommit } from '../lib/release.mjs';
import { domainSources, FILES, readDomain } from '../lib/catalogue.mjs';
import { toJson } from './support/yaml-standard.mjs';
import crypto from 'node:crypto';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const SHA = 'a'.repeat(40), OTHER = 'b'.repeat(40);
const dirs = [];
after(() => dirs.forEach(d => fs.rmSync(d, { recursive: true, force: true })));

test('a release commit is tagged once; a tag is never moved; non-releases and reverts get none', () => {
  assert.deepEqual(releaseTag({ version: '0.14.0', prev: '0.13.0', sha: SHA, tagSha: null }).action, 'create');
  assert.equal(releaseTag({ version: '0.14.0', prev: null, sha: SHA, tagSha: null }).action, 'create');
  assert.equal(releaseTag({ version: '0.14.0', prev: '0.14.0', sha: SHA, tagSha: null }).action, 'skip');
  assert.equal(releaseTag({ version: '0.14.0', prev: '0.13.0', sha: SHA, tagSha: SHA }).action, 'exists');
  const moved = releaseTag({ version: '0.14.0', prev: '0.13.0', sha: SHA, tagSha: OTHER });
  assert.equal(moved.action, 'skip'); assert.match(moved.why, /never moved/);
  const revert = releaseTag({ version: '0.13.0', prev: '0.14.0', sha: SHA, tagSha: null });
  assert.equal(revert.action, 'skip'); assert.match(revert.why, /revert/);
  // Matt, 2 Dec 2026: the return to the 0.x line after 1.x is withdrawn is a release,
  // when it lands above every 0.x tag. Any other step down from 1.x, and any 1.x version at all, gets no tag.
  const zeroTags = ['0.25.0', '0.26.0', '0.9.0'];
  const back = releaseTag({ version: '0.26.1', prev: '1.5.0', sha: SHA, tagSha: null, zeroTags });
  assert.equal(back.action, 'create'); assert.match(back.why, /back to the 0\.x line, above v0\.26\.0/);
  const low = releaseTag({ version: '0.25.1', prev: '1.5.0', sha: SHA, tagSha: null, zeroTags });
  assert.equal(low.action, 'skip', '1.5.0 -> 0.25.1 is below v0.26.0'); assert.match(low.why, /not above the newest 0\.x tag v0\.26\.0/);
  assert.equal(releaseTag({ version: '0.26.0', prev: '1.5.0', sha: SHA, tagSha: null, zeroTags }).action, 'skip', 'equal to a 0.x tag is not above it');
  assert.equal(releaseTag({ version: '0.26.1', prev: '1.5.0', sha: SHA, tagSha: null }).action, 'error', 'without the 0.x tags it cannot decide');
  for (const [prev, version] of [['0.26.1', '1.5.1'], ['1.5.0', '1.6.0'], ['0.26.1', '2.0.0'], [null, '1.0.0']]) {
    const up = releaseTag({ version, prev, sha: SHA, tagSha: null, zeroTags });
    assert.equal(up.action, 'skip', `${prev} -> ${version} is never tagged`); assert.match(up.why, /1\.x line is withdrawn/);
  }
  assert.equal(releaseTag({ version: '0.25.0', prev: '0.26.0', sha: SHA, tagSha: null }).action, 'skip', 'a lower 0.x is still a revert');
  assert.equal(releaseTag({ version: '1.0', prev: '0.9.0', sha: SHA, tagSha: null }).action, 'error');
});

test('the commit a tag names comes from the exact ref; an annotated tag is read through', () => {
  const refs = [{ ref: 'refs/tags/v0.2.0-rc.1', object: { sha: OTHER, type: 'commit' } }, { ref: 'refs/tags/v0.2.0', object: { sha: SHA, type: 'commit' } }];
  assert.equal(tagCommit(refs, 'v0.2.0', () => assert.fail('a lightweight tag needs no read')), SHA);
  assert.equal(tagCommit([refs[0]], 'v0.2.0', () => null), null, 'a prefix match is not the tag');
  assert.equal(tagCommit([], 'v0.2.0', () => null), null);
  assert.equal(tagCommit([{ ref: 'refs/tags/v0.2.0', object: { sha: 'c'.repeat(40), type: 'tag' } }], 'v0.2.0', s => s === 'c'.repeat(40) ? SHA : null), SHA);
});

// The repo is private (27 Nov 2026), so the script reads the remote tag through gh api with the job's token, never git
// over unauthenticated https. A fake gh on PATH answers from a file, so the test reads no network.
test('scripts/release-tag.mjs --dry-run reads the version bump and the remote tag through gh api', () => {
  const root = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-rel-')); dirs.push(root);
  const w = path.join(root, 'w'), bin = path.join(root, 'bin'), tags = path.join(root, 'tags.json'), calls = path.join(root, 'calls');
  fs.mkdirSync(bin); fs.writeFileSync(tags, '[]');
  fs.writeFileSync(path.join(bin, 'gh'), `#!${process.execPath}\nconst fs = require('fs');\nfs.appendFileSync(${JSON.stringify(calls)}, process.argv.slice(2).join(' ') + '\\n');\nif (process.argv[2] !== 'api' || !/^repos\\/o\\/r\\/git\\/matching-refs\\/tags\\//.test(process.argv[3])) { console.error('unexpected'); process.exit(1); }\nprocess.stdout.write(fs.readFileSync(${JSON.stringify(tags)}, 'utf8'));\n`, { mode: 0o755 });
  execSync(`git init -q -b main ${w}`);
  const git = c => execSync(`git ${c}`, { cwd: w, stdio: 'pipe', encoding: 'utf8' });
  const commit = v => { fs.writeFileSync(path.join(w, 'package.json'), JSON.stringify({ version: v })); git('add -A'); git(`-c core.hooksPath=/dev/null commit -qm v${v}`); };
  git('config user.email t@t'); git('config user.name t');
  const tag = () => spawnSync(process.execPath, [path.join(ROOT, 'scripts/release-tag.mjs'), '--dry-run'], { cwd: w, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r' } });
  commit('0.1.0'); commit('0.2.0');
  assert.match(tag().stdout, /create v0\.2\.0: release commit: 0\.1\.0 -> 0\.2\.0/);
  assert.match(fs.readFileSync(calls, 'utf8'), /^api repos\/o\/r\/git\/matching-refs\/tags\/v0\.2\.0$/m);
  const head = git('rev-parse HEAD').trim();
  fs.writeFileSync(tags, JSON.stringify([{ ref: 'refs/tags/v0.2.0', object: { sha: head, type: 'commit' } }]));
  assert.match(tag().stdout, /exists v0\.2\.0/);
  fs.writeFileSync(path.join(w, 'x'), 'x'); git('add -A'); git('-c core.hooksPath=/dev/null commit -qm docs');
  assert.match(tag().stdout, /skip v0\.2\.0: v0\.2\.0 already names/);
  // A step down from 1.x reads the v0.x.y tags and is tagged only above the newest one.
  const refs = vs => JSON.stringify(vs.map(v => ({ ref: `refs/tags/v${v}`, object: { sha: OTHER, type: 'commit' } })));
  commit('1.5.0'); fs.writeFileSync(tags, '[]'); commit('0.26.1');
  fs.writeFileSync(tags, refs(['0.2.0', '0.26.0'])); // the fake answers every matching-refs read from this file
  assert.match(tag().stdout, /create v0\.26\.1: release commit: 1\.5\.0 -> 0\.26\.1 \(back to the 0\.x line, above v0\.26\.0\)/);
  fs.writeFileSync(tags, refs(['0.2.0', '0.26.1']));
  assert.match(tag().stdout, /skip v0\.26\.1: v0\.26\.1 already names/);
  assert.match(fs.readFileSync(calls, 'utf8'), /^api repos\/o\/r\/git\/matching-refs\/tags\/v0\.$/m);
  fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\necho "gh: HTTP 401: Bad credentials" >&2; exit 1\n', { mode: 0o755 });
  const denied = tag();
  assert.equal(denied.status, 1); assert.match(denied.stderr, /cannot read remote tags: gh: HTTP 401/);
});

test('ci.yml tags only on main, only after test passes, and is the only job with contents: write', () => {
  const ci = YAML.parse(fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8'));
  const job = ci.jobs['release-tag'];
  assert.ok(job, 'ci.yml has a release-tag job');
  assert.deepEqual([].concat(job.needs), ['test']);
  assert.match(job.if, /github\.ref == 'refs\/heads\/main'/); assert.match(job.if, /github\.event_name != 'pull_request'/);
  assert.ok(!('pull_request' in ci.on), 'ci.yml never runs for a pull request, so release-tag is never a skipped PR check');
  assert.equal(job.permissions.contents, 'write');
  const at = re => job.steps.findIndex(s => re.test(s.run || ''));
  assert.ok(at(/scripts\/release-tag\.mjs/) >= 0);
  assert.ok(at(/scripts\/release-publish\.mjs/) > at(/scripts\/release-tag\.mjs/), 'the Release step runs after the tag step');
  assert.equal(job.steps[at(/scripts\/release-publish\.mjs/)].env.GH_TOKEN, '${{ github.token }}');
  for (const [n, j] of Object.entries(ci.jobs)) if (n !== 'release-tag') assert.notEqual(j.permissions?.contents, 'write', `${n} must not write contents`);
  const pr = YAML.parse(fs.readFileSync(path.join(ROOT, '.github/workflows/pr.yml'), 'utf8'));
  for (const [n, j] of Object.entries(pr.jobs)) assert.notEqual(j.permissions?.contents, 'write', `pr.yml ${n} must not write contents`);
});

// GitHub Release per tag (Eng Manager, 28 Nov 2026): a Release with eng-standard-X.Y.Z.tar.gz and its .sha256, only for
// a tag that names this commit. An existing Release is never edited; a missing asset is uploaded, none is replaced.
test('releasePlan: a Release only for a tag on this commit; existing assets are never replaced', () => {
  const { tarball: T, checksum: C } = releaseAssetNames('0.24.6');
  assert.equal(T, 'eng-standard-0.24.6.tar.gz'); assert.equal(C, 'eng-standard-0.24.6.tar.gz.sha256');
  const up = name => ({ id: 1, name, state: 'uploaded' });
  const plan = (release, tagSha = SHA) => releasePlan({ version: '0.24.6', sha: SHA, tagSha, release });
  const pick = p => [p.action, p.upload, p.tarball, p.checksum];
  assert.deepEqual(pick(plan(null)), ['create', [T, C], 'build', 'write']);
  assert.equal(plan(null, null).action, 'skip');
  assert.match(plan(null, OTHER).why, /names bbbbbbbbbbbb, not aaaaaaaaaaaa/);
  assert.deepEqual(pick(plan({ assets: [up(T), up(C), up('x')] })), ['none', [], 'build', 'write']);
  assert.deepEqual(pick(plan({ assets: [] })), ['upload', [T, C], 'build', 'write']);
  assert.deepEqual(pick(plan({ assets: [up(T)] })), ['upload', [C], 'download', 'write'], 'the checksum of the published tarball');
  assert.deepEqual(pick(plan({ assets: [up(C)] })), ['upload', [T], 'build', 'match'], 'a rebuilt tarball only if it matches');
  const broken = plan({ assets: [up(T), { id: 77, name: C, state: 'starter' }] });
  assert.equal(broken.action, 'error'); assert.match(broken.why, /state starter, not uploaded.*releases\/assets\/77/);
  assert.equal(plan({ assets: [up(T), up(C), { id: 9, name: 'x', state: 'starter' }] }).action, 'none', 'only its own assets count');
  assert.match(plan({ draft: true }).why, /draft Release/); assert.equal(plan({ draft: true }).action, 'error');
  assert.equal(releasePlan({ version: null, sha: SHA, tagSha: SHA, release: null }).action, 'error');
  const withdrawn = releasePlan({ version: '1.5.1', sha: SHA, tagSha: SHA, release: null });
  assert.equal(withdrawn.action, 'skip', 'a 1.x version is never published'); assert.match(withdrawn.why, /1\.x line is withdrawn/);
});

// The script against a real git repo and a fake gh on PATH that keeps the tags and the Release in a state file, with
// GitHub's shapes: the tag endpoint 404s for no Release or a draft, the list shows drafts, assets carry a state.
test('scripts/release-publish.mjs creates the Release with an installable archive and its checksum, once', () => {
  const root = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-pub-')); dirs.push(root);
  const w = path.join(root, 'w'), bin = path.join(root, 'bin'), store = path.join(root, 'store'), state = path.join(root, 'state.json'), calls = path.join(root, 'calls');
  fs.mkdirSync(bin); fs.mkdirSync(store);
  const setState = s => fs.writeFileSync(state, JSON.stringify(s));
  const getState = () => JSON.parse(fs.readFileSync(state, 'utf8'));
  fs.writeFileSync(path.join(bin, 'gh'), `#!${process.execPath}
const fs = require('fs'), path = require('path'), a = process.argv.slice(2), S = ${JSON.stringify(state)}, D = ${JSON.stringify(store)};
fs.appendFileSync(${JSON.stringify(calls)}, a.join(' ') + '\\n');
const s = JSON.parse(fs.readFileSync(S, 'utf8')), save = () => fs.writeFileSync(S, JSON.stringify(s));
const die = m => { console.error(m); process.exit(1); };
const opt = f => a[a.indexOf(f) + 1];
if (a[0] === 'api' && /^repos\\/o\\/r\\/git\\/matching-refs\\/tags\\//.test(a[1])) process.stdout.write(JSON.stringify(s.tags));
else if (a[0] === 'api' && /^repos\\/o\\/r\\/releases\\/tags\\//.test(a[1])) {
  if (s.readError) die(s.readError);
  if (!s.release || s.release.draft) die('gh: Not Found (HTTP 404)');
  process.stdout.write(JSON.stringify({ tag_name: a[1].split('/').pop(), assets: s.release.assets }));
} else if (a[0] === 'api' && a[1] === '--paginate' && a[2] === 'repos/o/r/releases?per_page=100' && a[3] === '--jq') {
  if (a[4] !== '.[] | select(.draft and .tag_name == "v0.2.0") | .id') die('bad jq: ' + a[4]);
  if (s.release?.draft) process.stdout.write('41\\n');
}
else if (a[0] === 'release' && a[1] === 'create') {
  if (opt('-R') !== 'o/r' || !a.includes('--verify-tag') || !a.includes('--latest')) die('bad create');
  if (s.release) die('a release with the same tag name already exists');
  if (a.length !== 11) die('create takes no files: ' + a.join(' '));
  s.release = { assets: [] }; save();
} else if (a[0] === 'release' && a[1] === 'upload') {
  if (opt('-R') !== 'o/r' || a.length !== 6) die('one file per upload: ' + a.join(' '));
  if (!s.release) die('release not found');
  const n = path.basename(a[5]);
  if (s.release.assets.some(x => x.name === n)) die('asset exists: ' + n);
  fs.copyFileSync(a[5], path.join(D, n)); s.release.assets.push({ id: s.release.assets.length + 1, name: n, state: 'uploaded' }); save();
} else if (a[0] === 'release' && a[1] === 'download') fs.copyFileSync(path.join(D, opt('-p')), path.join(opt('-D'), opt('-p')));
else die('unexpected: ' + a.join(' '));
`, { mode: 0o755 });
  execSync(`git init -q -b main ${w}`);
  const git = c => execSync(`git ${c}`, { cwd: w, stdio: 'pipe', encoding: 'utf8' });
  git('config user.email t@t'); git('config user.name t');
  const commit = v => {
    fs.writeFileSync(path.join(w, 'package.json'), JSON.stringify({ name: 'x', version: v }));
    fs.writeFileSync(path.join(w, 'package-lock.json'), JSON.stringify({ name: 'x', version: v, lockfileVersion: 3, packages: { '': { version: v } } }));
    git('add -A'); git(`-c core.hooksPath=/dev/null commit -qm v${v}`);
  };
  fs.mkdirSync(path.join(w, 'bin')); fs.writeFileSync(path.join(w, 'bin/eng.mjs'), 'console.log(1)\n');
  commit('0.1.0'); commit('0.2.0');
  const head = git('rev-parse HEAD').trim();
  const pub = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts/release-publish.mjs'), ...args], { cwd: w, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', RUNNER_TEMP: root } });
  const T = 'eng-standard-0.2.0.tar.gz', C = `${T}.sha256`, ran = re => fs.readFileSync(calls, 'utf8').split('\n').filter(l => re.test(l));
  const names = () => getState().release.assets.map(x => x.name), sumOf = b => crypto.createHash('sha256').update(b).digest('hex');
  const leftovers = () => fs.readdirSync(root).filter(n => n.startsWith('eng-release-'));
  const withRelease = assets => setState({ ...getState(), release: { assets } });

  setState({ tags: [], release: null });
  let r = pub();
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /skip v0\.2\.0: v0\.2\.0 does not exist/);
  setState({ tags: [{ ref: 'refs/tags/v0.2.0', object: { sha: git('rev-parse HEAD^').trim(), type: 'commit' } }], release: null });
  assert.match(pub().stdout, /skip v0\.2\.0: v0\.2\.0 names/);
  setState({ tags: [{ ref: 'refs/tags/v0.2.0', object: { sha: head, type: 'commit' } }], release: null });
  r = pub('--dry-run');
  assert.match(r.stdout, /create v0\.2\.0: v0\.2\.0 has no Release/); assert.equal(ran(/^release /).length, 0, 'a dry run writes nothing');

  r = pub();
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(names(), [T, C], 'tarball first, then its checksum');
  assert.equal(ran(/^release create v0\.2\.0 -R o\/r --verify-tag --latest /).length, 1);
  const hex = sumOf(fs.readFileSync(path.join(store, T)));
  assert.equal(fs.readFileSync(path.join(store, C), 'utf8'), `${hex}  ${T}\n`, 'sha256sum -c format');
  assert.match(r.stdout, new RegExp(`created the Release v0\\.2\\.0 with ${T}, ${C} \\(sha256 ${hex}\\)`));
  const x = path.join(root, 'x'); fs.mkdirSync(x); execSync(`tar -xzf ${path.join(store, T)} -C ${x}`);
  assert.deepEqual(fs.readdirSync(x), ['eng-standard-0.2.0'], 'one top folder named for the release');
  const top = path.join(x, 'eng-standard-0.2.0');
  assert.deepEqual(fs.readdirSync(top).sort(), ['bin', 'package-lock.json', 'package.json']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(top, 'package-lock.json'), 'utf8')).version, '0.2.0');
  assert.deepEqual(leftovers(), [], 'the scratch folder is removed');

  r = pub();
  assert.match(r.stdout, /none v0\.2\.0: the v0\.2\.0 Release has both assets/);
  assert.equal(ran(/^release (create|upload)/).length, 3, 'one create and two uploads; a re-run changes nothing');

  // Interrupted after the tarball: the checksum is of the tarball already on the Release, downloaded, not of a new one.
  fs.writeFileSync(path.join(store, T), 'the published tarball');
  withRelease([{ id: 1, name: T, state: 'uploaded' }]);
  r = pub();
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /upload v0\.2\.0: the v0\.2\.0 Release lacks/);
  assert.equal(ran(/^release download v0\.2\.0 -R o\/r -p eng-standard-0\.2\.0\.tar\.gz /).length, 1);
  assert.equal(fs.readFileSync(path.join(store, C), 'utf8'), `${sumOf('the published tarball')}  ${T}\n`);

  // Only the checksum: the rebuilt tarball is uploaded when it matches, and refused when it does not.
  fs.writeFileSync(path.join(store, C), `${hex}  ${T}\n`); withRelease([{ id: 2, name: C, state: 'uploaded' }]);
  r = pub();
  assert.equal(r.status, 0, r.stderr); assert.deepEqual(names(), [C, T]); assert.equal(sumOf(fs.readFileSync(path.join(store, T))), hex);
  for (const bad of [`${'0'.repeat(64)}  ${T}\n`, `${hex}  other.tar.gz\n`, `${hex}\n`]) {
    fs.writeFileSync(path.join(store, C), bad); withRelease([{ id: 2, name: C, state: 'uploaded' }]);
    r = pub();
    assert.equal(r.status, 1, bad); assert.match(r.stderr, /does not match eng-standard-0\.2\.0\.tar\.gz\.sha256 on the Release/); assert.deepEqual(names(), [C]);
  }

  // A failed upload left a placeholder asset: the re-run fails and names it, never reports both assets present.
  withRelease([{ id: 1, name: T, state: 'uploaded' }, { id: 5, name: C, state: 'starter' }]);
  r = pub();
  assert.equal(r.status, 1); assert.match(r.stderr, /has eng-standard-0\.2\.0\.tar\.gz\.sha256 in state starter.*releases\/assets\/5/);

  withRelease([]);
  r = pub();
  assert.equal(r.status, 0, r.stderr); assert.deepEqual(names(), [T, C]);

  // A draft for the tag hides from the tag endpoint; it is found in the paginated list and not duplicated.
  setState({ ...getState(), release: { draft: true, assets: [] } });
  const creates = ran(/^release create/).length;
  r = pub();
  assert.equal(r.status, 1); assert.match(r.stderr, /has a draft Release/); assert.equal(ran(/^release create/).length, creates);

  setState({ ...getState(), release: { assets: [] }, readError: 'gh: HTTP 401: Bad credentials' });
  r = pub();
  assert.equal(r.status, 1); assert.match(r.stderr, /cannot read the v0\.2\.0 Release: gh: HTTP 401/);
  assert.deepEqual(leftovers(), []);
});

// A paradigm shift is an editorial act in a minor release (0.37.0), and released shift history is append-only. Against
// the previous release tag, every release keeps each released shift as an exact prefix of its area's list (no rewritten
// note or wakes, no dropped area, no epoch rolled back), and a patch release adds none. Every shift names an X.Y.0
// release no later than this one. The tag's graph is read with git, so CI checks out with fetch-depth: 0; a missing
// tag fails here, never skips.
const DOMAIN_FILES = ['stack', 'verification', 'delivery', 'security', 'design'];
// A tag's graphs, read from its own standard/ folder (git archive, no checkout): per-area files from 0.58.0,
// one file per domain before.
function graphsAt(tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'graphs-at-'));
  try {
    const archive = spawnSync('git', ['archive', '--format=tar', `refs/tags/${tag}`, 'standard'], { cwd: ROOT, maxBuffer: 1 << 26 });
    assert.equal(archive.status, 0, `cannot read ${tag}: fetch the tags (CI checks out with fetch-depth: 0)`);
    assert.equal(spawnSync('tar', ['-x', '-C', dir], { input: archive.stdout }).status, 0, `cannot unpack ${tag}`);
    toJson(path.join(dir, 'standard'));
    const sources = domainSources(path.join(dir, 'standard'));
    return Object.fromEntries(DOMAIN_FILES.filter(d => fs.existsSync(sources[d])).map(d => [d, readDomain(sources[d], d, { check: false })]));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const semver = v => v.replace(/^v/, '').split('.').map(Number);
const below = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };
const areaNodes = graphs => Object.fromEntries(Object.entries(graphs).flatMap(([domain, graph]) =>
  Object.entries(graph.areas).map(([area, node]) => [`${domain}/${area}`, node])));
// Every way the current graph breaks the released one's shift history; a patch release may add no shift at all. A
// shift's release, note and wakes are its history and never change. Its scope (applies_to, settled_by) only narrows
// which repos it wakes, and only a minor release may add or change it (0.63.0); a patch release changes nothing.
const shiftCore = ({ release, note, wakes }) => JSON.stringify({ release, note, wakes });
function shiftHistoryProblems(released, now, patch) {
  const before = areaNodes(released), after = areaNodes(now), problems = [];
  for (const [key, node] of Object.entries(before)) {
    const shifts = node.shifts ?? [];
    if (!shifts.length) continue;
    if (!after[key]) { problems.push(`${key}: an area with released shifts is gone`); continue; }
    const kept = (after[key].shifts ?? []).slice(0, shifts.length);
    if (kept.length !== shifts.length || kept.some((shift, i) => shiftCore(shift) !== shiftCore(shifts[i])))
      problems.push(`${key}: a released shift was changed or removed`);
    else if (patch && JSON.stringify(kept) !== JSON.stringify(shifts)) problems.push(`${key}: a released shift's scope changed in a patch release`);
  }
  if (patch)
    for (const [key, node] of Object.entries(after))
      if ((node.epoch ?? 1) !== (before[key]?.epoch ?? 1)) problems.push(`${key}: epoch changed in a patch release`);
  return problems;
}

test('the shift-history guard catches a rewritten, dropped or rolled-back shift, and a patch that adds one', () => {
  const graph = areas => ({ stack: { areas } });
  const one = { epoch: 2, shifts: [{ release: '0.38.0', note: 'One.', wakes: ['astro'] }] };
  assert.deepEqual(shiftHistoryProblems(graph({ a: one }), graph({ a: one, b: {} }), true), []);
  assert.deepEqual(shiftHistoryProblems(graph({ a: one }), graph({ a: { epoch: 3, shifts: [...one.shifts, { release: '0.39.0', note: 'Two.' }] } }), false), [],
    'a minor release appends a shift');
  assert.deepEqual(shiftHistoryProblems(graph({ a: one }), graph({ a: { epoch: 2, shifts: [{ ...one.shifts[0], wakes: ['react'] }] } }), true),
    ['stack/a: a released shift was changed or removed']);
  assert.deepEqual(shiftHistoryProblems(graph({ a: one }), graph({}), false), ['stack/a: an area with released shifts is gone']);
  assert.deepEqual(shiftHistoryProblems(graph({ a: one }), graph({ a: {} }), false), ['stack/a: a released shift was changed or removed'],
    'a minor cannot roll an area back to epoch 1');
  assert.deepEqual(shiftHistoryProblems(graph({ a: {} }), graph({ a: one }), true), ['stack/a: epoch changed in a patch release']);
  const scoped = { epoch: 2, shifts: [{ ...one.shifts[0], applies_to: 'python' }] };
  assert.deepEqual(shiftHistoryProblems(graph({ a: one }), graph({ a: scoped }), false), [], 'a minor release may scope a released shift');
  assert.deepEqual(shiftHistoryProblems(graph({ a: one }), graph({ a: scoped }), true), ["stack/a: a released shift's scope changed in a patch release"]);
  // Moving a released settled_by threshold changes which repos wake: a minor may, a patch may not.
  const settled = at => ({ epoch: 2, shifts: [{ ...one.shifts[0], settled_by: { package: 'convex', at_least: at } }] });
  assert.deepEqual(shiftHistoryProblems(graph({ a: settled('1.48.0') }), graph({ a: settled('1.49.0') }), true),
    ["stack/a: a released shift's scope changed in a patch release"]);
  assert.deepEqual(shiftHistoryProblems(graph({ a: settled('1.48.0') }), graph({ a: settled('1.49.0') }), false), []);
  assert.deepEqual(shiftHistoryProblems(graph({ a: settled('1.48.0') }), graph({ a: settled('1.48.0') }), true), []);
  assert.deepEqual(shiftHistoryProblems(graph({ a: scoped }), graph({ a: { epoch: 2, shifts: [{ ...scoped.shifts[0], note: 'Other.' }] } }), false),
    ['stack/a: a released shift was changed or removed'], 'scoping never frees the note');
  assert.deepEqual(shiftHistoryProblems(graph({ a: {} }), graph({ a: {}, n: one }), true), ['stack/n: epoch changed in a patch release']);
});

// The tag a version's shift history is checked against. Once the version is tagged, any later PR at that version is
// held to the tag itself, epochs included, so a published shift can never be rewritten under the same number.
// Otherwise the base is the release this one follows, and it must be the expected one: vX.Y.(Z-1) for a patch, a
// vX.(Y-1).* tag for a minor, a v(X-1).* tag for a major. A missing tag fails; it never falls back to an older one.
function shiftBase(version, tagList) {
  const [major, minor, patch] = semver(version);
  // Canonical tags only: a zero-padded alias (v0.37.01) names no release.
  const tags = tagList.filter(tag => /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(tag));
  if (tags.includes(`v${version}`)) return { tag: `v${version}`, patch: true };
  const previous = tags.filter(tag => below(semver(tag), [major, minor, patch])).sort((a, b) => (below(semver(a), semver(b)) ? -1 : 1)).at(-1);
  const [x, y, z] = previous ? semver(previous) : [];
  const expected = patch > 0 ? `v${major}.${minor}.${patch - 1}` : minor > 0 ? `a v${major}.${minor - 1}.* tag` : `a v${major - 1}.* tag`;
  const ok = previous && (patch > 0 ? x === major && y === minor && z === patch - 1 : minor > 0 ? x === major && y === minor - 1 : x === major - 1);
  if (!ok) return { error: `${version} must follow ${expected}, found ${previous ?? 'no earlier tag'}: fetch the tags (CI checks out with fetch-depth: 0)` };
  return { tag: previous, patch: patch > 0 };
}

test('the shift-history base is the version\'s own tag once published, else the expected predecessor, never an older one', () => {
  const tags = ['v0.36.1', 'v0.36.2', 'v0.37.0', 'v0.37.1', 'v1.0.0', 'v1.2.0', 'not-a-tag'];
  assert.deepEqual(shiftBase('0.37.0', tags), { tag: 'v0.37.0', patch: true }, 'a published version is held to its own tag');
  assert.deepEqual(shiftBase('0.37.2', tags), { tag: 'v0.37.1', patch: true });
  assert.deepEqual(shiftBase('0.38.0', tags), { tag: 'v0.37.1', patch: false });
  assert.match(shiftBase('0.37.3', tags).error, /must follow v0\.37\.2, found v0\.37\.1/);
  assert.match(shiftBase('0.39.0', ['v0.37.1']).error, /must follow a v0\.38\.\* tag, found v0\.37\.1/, 'a missing minor predecessor fails');
  assert.deepEqual(shiftBase('2.0.0', tags), { tag: 'v1.2.0', patch: false });
  assert.deepEqual(shiftBase('1.1.0', tags), { tag: 'v1.0.0', patch: false });
  assert.match(shiftBase('3.0.0', tags).error, /must follow a v2\.\* tag, found v1\.2\.0/);
  assert.match(shiftBase('0.1.0', []).error, /found no earlier tag/);
  assert.match(shiftBase('0.37.2', ['v0.37.01']).error, /must follow v0\.37\.1, found no earlier tag/, 'a zero-padded alias is no tag');
  assert.match(shiftBase('0.38.0', ['v0.37.00', 'v0.36.2']).error, /must follow a v0\.37\.\* tag, found v0\.36\.2/);
});

test('every shift names a minor release no later than this one, and released shift history holds against its base tag', t => {
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const [major, minor] = semver(version);
  const now = Object.fromEntries(DOMAIN_FILES.map(d => [d, readDomain(FILES[d], d)]));
  for (const [key, node] of Object.entries(areaNodes(now)))
    for (const shift of node.shifts ?? []) {
      const [x, y] = semver(shift.release);
      assert.ok(x < major || (x === major && y <= minor), `${key}: shift ${shift.release} is after ${version}`);
    }
  const tags = spawnSync('git', ['tag', '--list', 'v*'], { cwd: ROOT, encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  if (!tags.length) return t.skip('no release tag yet: the public history starts at its first release');
  const base = shiftBase(version, tags);
  assert.equal(base.error, undefined, base.error);
  const released = graphsAt(base.tag);
  assert.deepEqual(shiftHistoryProblems(released, now, base.patch), [],
    `against ${base.tag}: released shifts are append-only, and a patch or a published version changes no epoch`);
});
