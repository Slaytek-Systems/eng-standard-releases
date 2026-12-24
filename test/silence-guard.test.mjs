// The silence guard: over the repo shapes in test/support/corpus.mjs, eng scan never drops a warning unless a change to that
// file says so. A missed warning reads as "nothing to do", so it is the one mistake a user cannot see.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scan, summary } from '../lib/scan.mjs';
import { findOption, loadCatalogue } from '../lib/catalogue.mjs';
import { memfs } from './support/memfs.mjs';
import { CORPUS, MESS } from './support/corpus.mjs';

// The shipped catalogue with its own advisories and gains out and one invented row of each in, so a catalogue release never
// changes an outcome here.
const CATALOGUE = structuredClone(loadCatalogue());
for (const area of CATALOGUE.areas) for (const option of area.options) { delete option.advisories; delete option.gains; }
Object.assign(findOption(CATALOGUE, 'verification/verification/e2e-runner').option, {
  advisories: [{ id: 'CVE-2026-0001', package: 'kit', severity: 'high', ranges: [{ introduced: '4.0.0', fixed: '4.1.5' }], condition: 'always' }],
  gains: [{ package: 'kit', since: '4.1.5', gain: 'Kit says 4.1.5 is faster.', source: 'https://kit.example/4.1.5' }],
});
const run = files => scan('/r', CATALOGUE, memfs(Object.fromEntries(Object.entries(files).map(([name, text]) => [`/r/${name}`, typeof text === 'string' ? text : JSON.stringify(text)]))), false, '/nohome');
const outcome = ({ advisories, leverage }) => Object.fromEntries(Object.entries({
  affected: advisories.affected.map(a => `${a.where} ${a.version} ${a.source}`),
  could_not_tell: advisories.could_not_tell.map(u => u.where),
  leads: (leverage?.workflow_leads ?? []).map(({ kind, where }) => `${kind} ${where.map(w => `${w.workflow}:${w.jobs}`)}`),
  gains: (leverage?.gains ?? []).flatMap(g => g.installed.map(i => i.version)),
}).filter(([, list]) => list.length));
const warns = result => result.advisories.affected.length + result.advisories.could_not_tell.length > 0;

for (const { name, files, expect } of CORPUS) test(`corpus: ${name}`, () => {
  const result = run(files);
  assert.deepEqual(outcome(result), expect);
  // The report prints what the data holds.
  assert.equal(/^advisories: /m.test(summary(result, '/r')), warns(result));
});

test('a repo that installs an affected version, or cannot tell, never prints nothing unless it is a named gap', () => {
  assert.equal(new Set(CORPUS.map(c => c.name)).size, CORPUS.length);
  for (const { name, files, installs, gap } of CORPUS) {
    assert.ok(['affected', 'unknown', 'safe'].includes(installs), name);
    if (installs === 'safe') assert.equal(gap, undefined, name);
    else assert.equal(warns(run(files)), gap === undefined, gap ? `${name}: fixed, so remove its gap` : `${name}: a warning went missing`);
  }
});

test('a leftover or broken file at the root never takes away a repo\'s last warning', () => {
  for (const { name, files, installs, gap } of CORPUS) if (installs !== 'safe' && !gap)
    for (const [file, text] of Object.entries(MESS)) if (!(file in files)) assert.ok(warns(run({ ...files, [file]: text })), `${name} + ${file}`);
});

test('could not tell says when pnpm\'s settings are the reason', () => {
  const at = name => run(CORPUS.find(c => c.name === name).files);
  const pnpm = at('pnpm lockfile=false, fixed version in the old root lockfile'), none = at('no lockfile');
  assert.deepEqual(pnpm.advisories.could_not_tell, [{ package: 'kit', where: '.', why: 'pnpm-settings' }]);
  assert.match(summary(pnpm, '/r'), /kit \(package\.json\): could not tell; pnpm settings \(lockfile, lockfileDir or gitBranchLockfile\) may pass over its pnpm-lock\.yaml, so check/);
  assert.deepEqual(none.advisories.could_not_tell, [{ package: 'kit', where: '.' }]);
  assert.match(summary(none, '/r'), /kit \(package\.json\): could not tell; no lockfile gives a registry version/);
});
