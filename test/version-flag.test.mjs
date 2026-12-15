// `eng --version` and `eng -V` print the release from eng's own package.json and exit 0, before any config is read.
// Adopter resolvers use it to tell which release runs; until
// 0.24.36 it printed help and exited 1, so they parsed the banner.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const PKG = path.resolve(new URL('..', import.meta.url).pathname);
const ENG = path.join(PKG, 'bin/eng.mjs');
const VERSION = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8')).version;
const base = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-version-'));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const env = { ...process.env, XDG_CACHE_HOME: path.join(base, 'xdg'), ENG_NO_UPDATE_CHECK: '1' };
const eng = (cwd, ...a) => spawnSync(process.execPath, [ENG, ...a], { cwd, env, encoding: 'utf8', timeout: 30000 });
let n = 0;
const dir = (files = {}, git = true) => {
  const d = path.join(base, `d${n++}`); fs.mkdirSync(d, { recursive: true });
  if (git) spawnSync('git', ['init', '-q', d]);
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(d, f), c);
  return d;
};
const printsVersion = (r, what) => {
  assert.equal(r.status, 0, `${what}: exit 0 (stderr: ${r.stderr})`);
  assert.equal(r.stdout, `${VERSION}\n`, `${what}: exactly X.Y.Z and a newline`);
  assert.equal(r.stderr, '', `${what}: nothing on stderr`);
};

test('eng --version and eng -V print exactly the package version and exit 0', () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
  const d = dir();
  printsVersion(eng(d, '--version'), '--version');
  printsVersion(eng(d, '-V'), '-V');
});

test('outside any repo, with no eng.config.yml, eng --version still prints the version', () => {
  const d = dir({}, false);
  printsVersion(eng(d, '--version'), 'no repo');
  printsVersion(eng(d, '-V'), 'no repo -V');
});

test('an eng.config.yml that does not parse, or that eng refuses, never stops eng --version', () => {
  for (const text of ['eng: [unclosed\n  : :\n', 'version: 1\nproject: 7\nverification:\n  checks_dir: [1, 2]\n', 'a: 1\na: 2\n']) {
    const d = dir({ 'eng.config.yml': text });
    printsVersion(eng(d, '--version'), JSON.stringify(text));
    printsVersion(eng(d, '-V'), `-V ${JSON.stringify(text)}`);
  }
});
