// Help is inert: `eng <cmd> --help`, `-h` and `eng help <cmd>` print usage and run nothing, leaving the repo, its git
// config and the caches untouched.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync, execSync } from 'node:child_process';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const ENG = path.join(ROOT, 'bin/eng.mjs');
const base = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-honest-'));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const xdg = path.join(base, 'xdg');
const env = { ...process.env, XDG_CACHE_HOME: xdg };
const eng = (dir, ...a) => spawnSync(process.execPath, [ENG, ...a], { cwd: dir, encoding: 'utf8', env, timeout: 60000 });
const git = (dir, c) => execSync(`git ${c}`, { cwd: dir, stdio: 'pipe', encoding: 'utf8' }).trim();
const out = r => r.stdout + r.stderr;
let n = 0;
function repo(files = { 'README.md': 'x\n' }) {
  const dir = path.join(base, `repo-${n++}`); fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init -q -b main'); git(dir, 'config user.email t@t'); git(dir, 'config user.name t');
  for (const [p, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), c); }
  git(dir, 'add -A'); git(dir, 'commit -qm base');
  return dir;
}

function snapshot(dir) {
  const h = crypto.createHash('sha256');
  const walk = d => { for (const f of fs.readdirSync(d, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name))) {
    const p = path.join(d, f.name), rel = path.relative(dir, p);
    if (rel === '.git/index') continue;
    if (f.isSymbolicLink()) h.update(`L ${rel} ${fs.readlinkSync(p)}\n`);
    else if (f.isDirectory()) { h.update(`D ${rel}\n`); walk(p); }
    else h.update(`F ${rel} ${fs.statSync(p).mode} ${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}\n`);
  } };
  walk(dir);
  return { status: git(dir, 'status --porcelain --ignored'), config: git(dir, 'config --list --local'), tree: h.digest('hex'), xdg: fs.existsSync(xdg) };
}
const HELP_CALLS = [['scan'], ['catalogue']];

test('every command: --help, -h and `eng help <cmd>` print its usage, exit 0 and leave the repo, its git config and the caches untouched', () => {
  const dir = repo();
  const before = snapshot(dir);
  const bad = [];
  for (const call of HELP_CALLS) for (const argv of [[...call, '--help'], [...call, '-h'], ['help', call[0]]]) {
    const r = eng(dir, ...argv), now = snapshot(dir);
    if (r.status !== 0) bad.push(`eng ${argv.join(' ')}: exit ${r.status}: ${out(r).trim().split('\n')[0]}`);
    else if (!new RegExp(`usage: eng ${call[0]}\\b`).test(r.stdout)) bad.push(`eng ${argv.join(' ')}: no "usage: eng ${call[0]}" in ${JSON.stringify(r.stdout.slice(0, 80))}`);
    for (const k of Object.keys(before)) if (now[k] !== before[k]) bad.push(`eng ${argv.join(' ')}: changed ${k}`);
    if (bad.length) break;
  }
  assert.deepEqual(bad, []);
  assert.deepEqual(snapshot(dir), before);
});

test('eng help alone prints the command table; help for an unknown command is a usage error', () => {
  const dir = repo();
  assert.equal(eng(dir, 'help').status, 0, 'eng help alone prints the command table');
  assert.equal(eng(dir, 'help', 'nope').status, 2, 'help for an unknown command is a usage error');
  // Removed commands are unknown: one line naming the command on stderr, the command table on stdout, exit 2.
  for (const gone of ['verdict', 'merge', 'sync', 'init', 'doctor']) {
    const g = eng(dir, gone);
    assert.equal(g.status, 2, out(g));
    assert.equal(g.stderr, `eng: unknown command "${gone}"\n`);
    assert.match(g.stdout, /^eng: the .* engineering standard\./);
  }
});
