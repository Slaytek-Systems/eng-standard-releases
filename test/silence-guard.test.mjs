// The silence guard: over the repo shapes in test/support/corpus.mjs, eng scan never drops a warning unless a change to that
// file says so. A missed warning reads as "nothing to do", so it is the one mistake a user cannot see.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scan, summary, versionSettled } from '../lib/scan.mjs';
import { findOption, loadCatalogue } from '../lib/catalogue.mjs';
import { memfs } from './support/memfs.mjs';
import { CORPUS, MESS, PNPM_LOCK_SETTINGS } from './support/corpus.mjs';

// The shipped catalogue with its own advisories and gains out and invented rows in (one of each for kit, and one advisory
// for the Bun a repo pins), so a catalogue release never
// changes an outcome here.
const CATALOGUE = structuredClone(loadCatalogue());
for (const area of CATALOGUE.areas) for (const option of area.options) { delete option.advisories; delete option.gains; }
Object.assign(findOption(CATALOGUE, 'verification/verification/e2e-runner').option, {
  advisories: [{ id: 'CVE-2026-0001', package: 'kit', severity: 'high', ranges: [{ introduced: '4.0.0', fixed: '4.1.5' }], condition: 'always' },
    { id: 'CVE-2026-0002', package: 'bun', severity: 'high', ranges: [{ introduced: '1.0.0', fixed: '1.4.5' }], condition: 'always' }],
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
  assert.match(summary(at('Bun pinned by a range'), '/r'), /bun \(package\.json\): could not tell; its packageManager or devEngines names no exact version, so check/);
});

// The same lockfiles settle epoch shifts (settled_by). One that pnpm's settings may pass over never settles a shift alone.
const LOCKS = { none: null, old: '1.40.0', new: '1.50.0' }, SPECS = { '^1.22.0': false, '^1.49.0': true, latest: false };
const convexLock = (dir, spec, version) => `lockfileVersion: '9.0'\n\nimporters:\n\n  ${dir}:\n    dependencies:\n      convex:\n        specifier: ${spec}\n        version: ${version}\n\npackages:\n\n  convex@${version}:\n    resolution: {integrity: sha512-synthetic}\n`;
// Where the project that declares convex sits, and which folder's lockfile and settings speak for it.
const PLACES = {
  'at the root': { project: '', lock: '', settings: '' },
  'in a workspace member': { project: 'apps/web/', lock: '', settings: '', member: true },
  'in a project with its own lockfile': { project: 'web/', lock: 'web/', settings: 'web/' },
  'in a project with its own lockfile, set at the root': { project: 'web/', lock: 'web/', settings: '', atRoot: true },
};
function settleCases() {
  const cases = [];
  for (const { name, files, passes_over } of PNPM_LOCK_SETTINGS) for (const [place, at] of Object.entries(PLACES))
    for (const [lock, version] of Object.entries(LOCKS)) for (const [spec, floorSettles] of Object.entries(SPECS)) {
      // The branch lockfile lies beside the lockfile it stands in for, the settings wherever they are read from.
      const tree = Object.fromEntries(Object.entries(files).map(([file, text]) => [`${file.startsWith('pnpm-lock.') ? at.lock : at.settings}${file}`, text]));
      if (at.member) tree['pnpm-workspace.yaml'] = `packages:\n  - 'apps/*'\n${tree['pnpm-workspace.yaml'] ?? ''}`;
      if (at.project) tree['package.json'] = { name: 'acme', private: true };
      tree[`${at.project}package.json`] = { name: 'solo', dependencies: { convex: spec } };
      if (version) tree[`${at.lock}pnpm-lock.yaml`] = convexLock(at.member ? 'apps/web' : '.', spec, version);
      cases.push({ at: `${name}, ${place}, ${lock} lockfile, ${spec}`, tree, lock, floorSettles, passes_over });
    }
  return cases;
}
const settles = tree => versionSettled(run(tree).facts.stack.versions, 'convex', '1.48.0');

test('a pnpm-lock.yaml that pnpm may pass over never settles an epoch shift alone, and any other settles as before', () => {
  const cases = settleCases();
  assert.equal(cases.length, PNPM_LOCK_SETTINGS.length * 4 * 3 * 3);
  for (const { at, tree, lock, floorSettles, passes_over } of cases) {
    const locked = lock === 'new', settled = lock === 'none' ? floorSettles : passes_over ? locked && floorSettles : locked;
    assert.equal(settles(tree), settled, at);
  }
});

test('a shift that only a passed-over lockfile settled is asked again', () => {
  const record = { 'eng.config.yml': 'decisions:\n  data:\n    choice: convex\n    reason: synthetic\n' };
  const asked = tree => run({ ...record, ...tree }).questions.filter(q => q.area === 'data').map(q => q.kind);
  const project = { 'package.json': { name: 'solo', dependencies: { convex: '^1.22.0' } }, 'pnpm-lock.yaml': convexLock('.', '^1.22.0', '1.50.0') };
  assert.deepEqual(asked(project), []);
  assert.deepEqual(asked({ ...project, '.npmrc': 'lockfile=false\n' }), ['revisit']);
});
