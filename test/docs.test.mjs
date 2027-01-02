// The standard carries its own instructions, so its docs are checked like code: npm test (CI `test`) fails when a doc
// drifts from the CLI, the version or the files it points at.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const files = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).stdout.split('\n').filter(f => f && fs.existsSync(path.join(ROOT, f)));
// llms.txt, the agents' entry point, is Markdown under another name and is checked the same way.
const OWN_DOCS = files.filter(f => (f.endsWith('.md') || f === 'llms.txt') && !f.startsWith('test/') && f !== 'CHANGELOG.md');
const HALLWAY = ['scan', 'catalogue'];
const help = spawnSync(process.execPath, [path.join(ROOT, 'bin/eng.mjs'), '--help'], { encoding: 'utf8' }).stdout;
const COMMANDS = [...help.matchAll(/^ {2}eng ([a-z][a-z0-9-]*)/gm)].map(m => m[1]);
const newestVersion = text => /^## (\d+\.\d+\.\d+)\b/m.exec(text)?.[1];

test('eng --help lists exactly the remaining hallway commands', () => {
  assert.deepEqual(COMMANDS, HALLWAY);
});

test('package.json, package-lock.json and the newest CHANGELOG version agree', () => {
  const v = JSON.parse(read('package.json')).version, lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, v, 'package-lock.json version');
  assert.equal(lock.packages?.['']?.version, v, 'package-lock.json packages[""] version');
  assert.equal(newestVersion(read('CHANGELOG.md')), v, 'the newest versioned CHANGELOG.md entry must be the package version: bump both in the same PR');
});

test('the README command table names exactly the hallway commands', () => {
  const rows = [...read('README.md').matchAll(/^\| `eng ([a-z][a-z0-9-]*)/gm)].map(m => m[1]);
  assert.deepEqual([...new Set(rows)], COMMANDS, 'one or more README rows per command, in --help order, and no others');
});

test('every `eng <command>` a doc names exists', () => {
  const surfaces = OWN_DOCS;
  const bad = [];
  for (const f of new Set(surfaces)) for (const m of read(f).matchAll(/`(?:npx (?:--no-install )?|bunx )?eng ([a-z][a-z0-9-]*)/g))
    if (!COMMANDS.includes(m[1])) bad.push(`${f}: eng ${m[1]}`);
  assert.deepEqual(bad, [], 'a command the 0.14.0 cut removed, or a typo');
});

// The public snapshot adds LICENSE (scripts/export-public.mjs); this private repo (package.json private) has none, so
// here a link to it resolves in the snapshot. A public checkout must have its own.
const EXPORT_ADDS = JSON.parse(read('package.json')).private === true ? ['LICENSE'] : [];

test('relative links in this repo\'s docs resolve', () => {
  const bad = [];
  for (const f of OWN_DOCS) for (const m of read(f).matchAll(/\]\(([^)\s]+)\)/g)) {
    const t = m[1].split('#')[0];
    if (!t || /^[a-z]+:/i.test(t)) continue;
    if (!fs.existsSync(path.resolve(ROOT, path.dirname(f), t)) && !EXPORT_ADDS.includes(path.join(path.dirname(f), t))) bad.push(`${f}: ${m[1]}`);
  }
  assert.deepEqual(bad, []);
});

test('every doc ships in the package', () => {
  const shipped = JSON.parse(read('package.json')).files;
  const covered = p => shipped.some(s => p === s || p.startsWith(`${s}/`));
  const missing = ['CHANGELOG.md', 'README.md', ...files.filter(f => f.startsWith('docs/'))].filter(p => !covered(p));
  assert.deepEqual(missing, [], 'add it to package.json files, so client repos can read it');
});

test('no doc or code names the old repo owner (moved to Slaytek-Systems, 24 Oct 2026)', () => {
  const allowed = f => f === 'CHANGELOG.md' || f.startsWith('test/');
  const hits = files.filter(f => !allowed(f) && /\.(md|mjs|yml|json|sh)$/.test(f) && /Mattslayga\/eng-standard/.test(read(f)));
  assert.deepEqual(hits, [], 'use Slaytek-Systems/eng-standard-releases');
});

// 0.55.0: catalogue grew --areas, --find and --all. Its help names every flag the command accepts and says which
// combine, and a doc that shows `eng catalogue --<flag>` names a real one.
const CATALOGUE_FLAGS = ['--json', '--areas', '--find', '--summary', '--all', '--guide', '--traps', '--here', '--failures'];
test('eng catalogue --help names every catalogue flag and its exclusivity, and docs name only real catalogue flags', () => {
  const catalogueHelp = spawnSync(process.execPath, [path.join(ROOT, 'bin/eng.mjs'), 'catalogue', '--help'], { encoding: 'utf8' }).stdout;
  for (const flag of CATALOGUE_FLAGS) assert.ok(catalogueHelp.includes(flag), `${flag} in eng catalogue --help`);
  assert.match(catalogueHelp, /--areas, --find, --summary, --guide, --traps, --failures and an option lookup are exclusive/);
  assert.match(catalogueHelp, /--json goes with any of them but --summary/);
  assert.match(catalogueHelp, /--all goes only with --summary/);
  const bad = [];
  for (const f of OWN_DOCS) for (const m of read(f).matchAll(/eng catalogue[^`\n]*/g))
    for (const [flag] of m[0].matchAll(/--[a-z][a-z-]*/g)) if (![...CATALOGUE_FLAGS, '--help'].includes(flag)) bad.push(`${f}: ${flag}`);
  assert.deepEqual(bad, []);
});
