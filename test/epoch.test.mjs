// Paradigm shifts: an area's epoch, the shifts that raised it, and the record's review stamps. A revisit question
// compares two whole numbers and never reads the clock; only the advisory recheck block and --rethink take a date, and
// every test injects it. Every fixture is synthetic.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import YAML from 'yaml';
import { collectFacts, questions, scan, summary } from '../lib/scan.mjs';
import { loadCatalogue, parseDomain, FILES } from '../lib/catalogue.mjs';
import { toJson } from './support/yaml-standard.mjs';
import { engIn } from './support/eng-cli.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const ENG = path.join(ROOT, 'bin/eng.mjs');
const CATALOGUE = loadCatalogue();
const eng = engIn(CATALOGUE);
const TMP = [];
after(() => { for (const dir of TMP) fs.rmSync(dir, { recursive: true, force: true }); });
const HOME = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-home-'));
TMP.push(HOME);
process.env.HOME = HOME;

function scratch(files = {}) {
  const dir = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-epoch-'));
  TMP.push(dir);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}
const config = decisions => ({ 'eng.config.yml': YAML.stringify({ decisions }) });
const find = (raised, area, kind) => raised.find(q => q.area === area && q.kind === kind);

// The shipped catalogue with web_ui at epoch 3: shift 2 wakes everything recorded except not-applicable; shift 3 wakes
// only outside-catalogue and sveltekit.
const SHIFTS = [
  { release: '0.38.0', note: 'A synthetic toolchain became the default for dev, build and test.' },
  { release: '0.40.0', note: 'The catalogue now carries a synthetic framework.', wakes: ['outside-catalogue', 'sveltekit'] },
];
const shifted = (epoch, shifts) => ({
  ...CATALOGUE,
  areas: CATALOGUE.areas.map(area => area.id === 'web_ui' ? { ...area, epoch, shifts } : area),
});
const EPOCH_3 = shifted(3, SHIFTS);
const EPOCH_2 = shifted(2, SHIFTS.slice(0, 1));
const EPOCH_1 = shifted(1, []);

// 0.56.0 adds options for tools repos recorded as outside-catalogue, so these areas wake outside-catalogue records only.
const SHIFTED_0560 = ['stack/language', 'stack/package_manager', 'verification/static_analysis', 'verification/verification',
  'verification/check', 'delivery/ci_runners', 'delivery/notifications'];

test('0.56.0 raises seven areas to epoch 2, each waking only outside-catalogue records', () => {
  for (const where of SHIFTED_0560) {
    const [domain, id] = where.split('/');
    const area = CATALOGUE.areas.find(a => a.domain === domain && a.id === id);
    assert.equal(area.epoch, SHIFTED_0670.includes(where) ? 3 : 2, `${where}: epoch`);
    assert.deepEqual(area.shifts.slice(0, 1).map(s => [s.release, s.wakes]), [['0.56.0', ['outside-catalogue']]], `${where}: shift`);
  }
  // 0.63.0 scopes the four Python shifts (language, package_manager, static_analysis, verification) to a Python repo.
  const python = { 'pyproject.toml': '[project]\nname = "synthetic"\n' };
  const ask = (record, files = python) => questions(CATALOGUE, collectFacts(scratch({ ...files, ...config({ language: record }) }))).filter(q => q.area === 'language');
  const outside = { choice: 'outside-catalogue', using: 'Python 3.14', reason: 'a Python CLI', reviewed_epoch: 1, reviewed_on: '2026-12-01' };
  assert.deepEqual(ask(outside).map(q => q.kind), ['revisit']);
  assert.deepEqual(ask({ ...outside, reviewed_epoch: 2, reviewed_on: '2026-12-16' }), []);
  assert.deepEqual(ask({ choice: 'typescript-effect', reason: 'a JS/TS app', reviewed_epoch: 1, reviewed_on: '2026-12-01' }).filter(q => q.kind === 'revisit'), [], 'an adopted pick stays asleep');
});

test('0.63.0: the Python shifts wake only a Python repo, and the Convex 1.48.0 shift sleeps once the repo holds 1.48.0', () => {
  const scopedPython = CATALOGUE.areas.filter(area => area.shifts.some(shift => shift.applies_to === 'python')).map(area => `${area.domain}/${area.id}`).sort();
  assert.deepEqual(scopedPython, ['stack/language', 'stack/package_manager', 'verification/static_analysis', 'verification/verification']);
  const outside = { choice: 'outside-catalogue', using: 'a tool', reason: 'measured', reviewed_epoch: 1 };
  const records = Object.fromEntries(scopedPython.map(where => [where.split('/')[1], outside]));
  const kinds = files => questions(CATALOGUE, collectFacts(scratch({ ...files, ...config(records) })))
    .filter(q => q.kind === 'revisit').map(q => q.area).sort();
  const woken = scopedPython.map(where => where.split('/')[1]).sort();
  assert.deepEqual(kinds({ 'go.mod': 'module example.com/cli\n' }), [], 'a Go repo: no Python, no Python shift');
  assert.deepEqual(kinds({ 'package.json': '{"name":"web","scripts":{"t":"node x.js"}}', 'scripts/helper.py': 'print(1)\n' }), [],
    'a JS repo with a stray helper script is not a Python repo');
  assert.deepEqual(kinds({ 'requirements.txt': 'requests\n' }), woken, 'a Python manifest');
  assert.deepEqual(kinds({ 'tool.py': 'print(1)\n' }), woken, '.py files and no JS toolchain');
  assert.deepEqual(kinds({ 'uv.lock': 'version = 1\n' }), woken, 'uv.lock');

  const data = CATALOGUE.areas.find(area => area.id === 'data');
  assert.deepEqual(data.shifts[0].settled_by, { package: 'convex', at_least: '1.48.0' });
  const convex = { data: { choice: 'convex', reason: 'live', reviewed_epoch: 1 } };
  const ask = files => questions(CATALOGUE, collectFacts(scratch({ ...files, ...config(convex) }))).filter(q => q.area === 'data').map(q => q.kind);
  const pkg = spec => JSON.stringify({ name: 'app', dependencies: { convex: spec } });
  for (const [spec, kind] of [['^1.48.0', []], ['1.51.2', []], ['>=1.48.0 <2', []], ['~1.47.9', ['revisit']], ['^1.22.0', ['revisit']],
    ['latest', ['revisit']], ['^1.47.0 || ^1.48.0', ['revisit']], ['1.48.0-beta.1', ['revisit']], ['npm:convex@^1.49.0', []]])
    assert.deepEqual(ask({ 'package.json': pkg(spec) }), kind, spec);
  assert.deepEqual(ask({}), ['revisit'], 'no manifest: unknown, so it wakes');
  // The lockfile wins over a loose spec, both ways.
  const lock = version => JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'app' }, 'node_modules/convex': { version } } });
  assert.deepEqual(ask({ 'package.json': pkg('^1.22.0'), 'package-lock.json': lock('1.52.0') }), []);
  assert.deepEqual(ask({ 'package.json': pkg('^1.22.0'), 'package-lock.json': lock('1.40.1') }), ['revisit']);
  assert.deepEqual(ask({ 'package.json': pkg('^1.22.0'), 'bun.lock': '{\n  "packages": {\n    "convex": ["convex@1.48.3", "", {}, "sha512-x"],\n  }\n}\n' }), []);
  assert.deepEqual(ask({ 'package.json': pkg('^1.22.0'), 'pnpm-lock.yaml': "lockfileVersion: '9.0'\npackages:\n  convex@1.47.2:\n    resolution: {integrity: sha512-x}\n" }), ['revisit']);
  assert.deepEqual(ask({ 'package.json': pkg('^1.22.0'), 'yarn.lock': 'convex@^1.22.0:\n  version "1.49.0"\n' }), []);
  assert.deepEqual(ask({ 'package.json': pkg('^1.22.0'), 'yarn.lock': '"convex@npm:^1.22.0":\n  version: 1.30.0\n' }), ['revisit'], 'Berry');
  // Two resolutions: every one must hold the version.
  assert.deepEqual(ask({ 'package.json': pkg('^1.22.0'), 'pnpm-lock.yaml': 'packages:\n  convex@1.50.0:\n    x: 1\n  convex@1.30.0:\n    x: 1\n' }), ['revisit']);
});

// 0.59.0 adopts systemd user timers and commit-SHA release bundles for a Linux single-host repo, so these areas wake
// outside-catalogue records only.
const SHIFTED_0590 = ['stack/crons', 'stack/hosting'];

test('0.59.0 raises stack/crons and stack/hosting to epoch 2, each waking only outside-catalogue records', () => {
  for (const where of SHIFTED_0590) {
    const [domain, id] = where.split('/');
    const area = CATALOGUE.areas.find(a => a.domain === domain && a.id === id);
    assert.equal(area.epoch, 2, `${where}: epoch`);
    assert.deepEqual(area.shifts.map(s => [s.release, s.wakes]), [['0.59.0', ['outside-catalogue']]], `${where}: shift`);
  }
  const ask = record => questions(CATALOGUE, collectFacts(scratch(config({ crons: record })))).filter(q => q.area === 'crons');
  const outside = { choice: 'outside-catalogue', using: 'systemd timers', reason: 'an operations host', reviewed_epoch: 1, reviewed_on: '2026-12-01' };
  assert.deepEqual(ask(outside).map(q => q.kind), ['revisit']);
  assert.deepEqual(ask({ ...outside, reviewed_epoch: 2, reviewed_on: '2026-12-18' }), []);
  assert.deepEqual(ask({ choice: 'convex-scheduler', reason: 'a Convex app', reviewed_epoch: 1, reviewed_on: '2026-12-01' }), [], 'an adopted pick stays asleep');
});

// 0.60.0 adds options for tools repos recorded as outside-catalogue (Clerk Billing, Railway Buckets, Redis queues, mise,
// Umami, Notion), so these areas wake outside-catalogue records only.
const SHIFTED_0600 = ['stack/billing', 'stack/object_storage', 'stack/queues', 'stack/tool_manager', 'delivery/product_analytics',
  'delivery/upstream_brain'];

// 0.64.0 split stack/agent_surface's one pick into a checklist, so its shift wakes only the old pick.
const SHIFTED_0640 = ['stack/agent_surface'];

// 0.67.0 re-cut the `when` lines in three areas, so each shift wakes only the pick that a repo could now have wrong.
const SHIFTED_0670 = ['delivery/product_analytics', 'stack/web_ui', 'verification/verification'];

// 0.75.0: one owner per outcome, every verified merge deploys, and permissions come before flags.
const SHIFTED_0750 = { 'delivery/delivery_roles': ['four-role-stateless-lander'], 'delivery/environments': ['tier-1-container-gate', 'zero-actions-previews'],
  'delivery/feature_flags': ['db-backed-flags'] };

test('0.75.0 wakes the superseded delivery picks as a question, never as drift, and lets a repo keep them', () => {
  for (const [where, wakes] of Object.entries(SHIFTED_0750)) {
    const [domain, id] = where.split('/'), area = CATALOGUE.areas.find(a => a.domain === domain && a.id === id);
    assert.deepEqual([area.epoch, area.shifts.map(s => [s.release, s.wakes])], [2, [['0.75.0', wakes]]], where);
    for (const choice of wakes) {
      const kinds = reviewed_epoch => questions(CATALOGUE, collectFacts(scratch(config({ [id]: { choice, reason: 'one synthetic app', reviewed_epoch } })))).filter(q => q.area === id).map(q => q.kind);
      assert.deepEqual([kinds(1), kinds(2)], [['revisit'], []], choice);
    }
  }
});

test('0.67.0 re-cuts when lines in three areas, waking PostHog, React and e2e-runner records and no other', () => {
  const lastShift = where => {
    const area = CATALOGUE.areas.find(a => `${a.domain}/${a.id}` === where);
    return [area.epoch, area.shifts.length, area.shifts.at(-1).release, area.shifts.at(-1).wakes];
  };
  assert.deepEqual(SHIFTED_0670.map(lastShift), [[3, 2, '0.67.0', ['posthog-first-party-proxy']], [2, 1, '0.67.0', ['react-vite-tanstack']],
    [3, 2, '0.67.0', ['e2e-runner']]]);
  const kinds = (area, record) => questions(CATALOGUE, collectFacts(scratch(config({ [area]: { reason: 'measured on one synthetic app', ...record } }))))
    .filter(q => q.area === area).map(q => q.kind);
  const ASKED = ['revisit'], QUIET = [];
  for (const [area, record, expected] of [
    ['product_analytics', { choice: 'posthog-first-party-proxy', reviewed_epoch: 2 }, ASKED],
    ['product_analytics', { choice: 'posthog-first-party-proxy', reviewed_epoch: 3 }, QUIET],
    ['product_analytics', { choice: 'umami', reviewed_epoch: 2 }, QUIET],
    ['product_analytics', { choice: 'outside-catalogue', using: 'Plausible', reviewed_epoch: 2 }, QUIET],
    ['product_analytics', { choice: 'not-applicable' }, QUIET],
    ['web_ui', { choice: 'react-vite-tanstack' }, ASKED],
    ['web_ui', { choice: 'react-vite-tanstack', reviewed_epoch: 2 }, QUIET],
    ['web_ui', { choice: 'sveltekit' }, QUIET],
    ['web_ui', { choice: 'astro' }, QUIET],
    ['web_ui', { choice: 'outside-catalogue', using: 'Vue' }, QUIET],
    ['web_ui', { choice: 'not-applicable' }, QUIET],
    ['verification', { choices: ['effect-vitest-e2e', 'e2e-runner'], reviewed_epoch: 2 }, ASKED],
    ['verification', { choices: ['effect-vitest-e2e', 'e2e-runner'], reviewed_epoch: 3 }, QUIET],
    ['verification', { choices: ['effect-vitest-e2e'], reviewed_epoch: 2 }, QUIET],
    ['verification', { choices: ['pytest-hypothesis'], reviewed_epoch: 2 }, QUIET],
  ]) assert.deepEqual(kinds(area, record), expected, `${area}: ${JSON.stringify(record)}`);
});

test('0.64.0 raises stack/agent_surface to epoch 2, waking only cli-json-codemode-mcp', () => {
  const area = CATALOGUE.areas.find(a => a.domain === 'stack' && a.id === 'agent_surface');
  assert.equal(area.epoch, 2);
  assert.equal(area.multi, true);
  assert.deepEqual(area.shifts.map(s => [s.release, s.wakes]), [['0.64.0', ['cli-json-codemode-mcp']]]);
});

test('0.60.0 raises six areas to epoch 2, each waking only outside-catalogue records', () => {
  for (const where of SHIFTED_0600) {
    const [domain, id] = where.split('/');
    const area = CATALOGUE.areas.find(a => a.domain === domain && a.id === id);
    assert.equal(area.epoch, SHIFTED_0670.includes(where) ? 3 : 2, `${where}: epoch`);
    assert.deepEqual(area.shifts.slice(0, 1).map(s => [s.release, s.wakes]), [['0.60.0', ['outside-catalogue']]], `${where}: shift`);
  }
  const ask = record => questions(CATALOGUE, collectFacts(scratch(config({ tool_manager: record })))).filter(q => q.area === 'tool_manager');
  const outside = { choice: 'outside-catalogue', using: 'asdf', reason: 'pins runtimes', reviewed_epoch: 1, reviewed_on: '2026-12-01' };
  assert.deepEqual(ask(outside).map(q => q.kind), ['revisit']);
  assert.deepEqual(ask({ ...outside, reviewed_epoch: 2, reviewed_on: '2026-12-19' }), []);
  assert.deepEqual(ask({ choice: 'mise', reason: 'pins runtimes', reviewed_epoch: 1, reviewed_on: '2026-12-01' }), [], 'a default pick stays asleep');
});

test('v0.40.0 ships verification/prose and verification/codebase at epoch 2, each shift waking its adopted pick, and every other area at epoch 1', () => {
  for (const area of CATALOGUE.areas) {
    if (area.domain === 'verification' && ['prose', 'codebase'].includes(area.id)) continue;
    if (area.domain === 'delivery' && ['observability', 'ci_gate'].includes(area.id)) continue;
    if (area.domain === 'stack' && area.id === 'data') continue;
    if ([...SHIFTED_0560, ...SHIFTED_0590, ...SHIFTED_0600, ...SHIFTED_0640, ...SHIFTED_0670, ...Object.keys(SHIFTED_0750)].includes(`${area.domain}/${area.id}`)) continue;
    assert.equal(area.epoch, 1, `${area.domain}/${area.id}: epoch`);
    assert.deepEqual(area.shifts, [], `${area.domain}/${area.id}: shifts`);
  }
  const prose = CATALOGUE.areas.find(area => area.domain === 'verification' && area.id === 'prose');
  assert.equal(prose.epoch, 2);
  assert.equal(prose.shifts.length, 1);
  assert.equal(prose.shifts[0].release, '0.40.0');
  assert.deepEqual(prose.shifts[0].wakes, ['short-agents-md']);
  assert.match(prose.shifts[0].note, /arXiv 2602\.11988/);
  const codebase = CATALOGUE.areas.find(area => area.domain === 'verification' && area.id === 'codebase');
  assert.equal(codebase.epoch, 2);
  assert.deepEqual(codebase.shifts.map(s => [s.release, s.wakes]), [['0.40.0', ['repo-walls-ratchets']]]);
});

test('the codebase shift revisits an epoch-1 repo-walls-ratchets record, not a t3-json-budget one, and a stamp at 2 clears it', () => {
  const ask = record => questions(CATALOGUE, collectFacts(scratch(config({ codebase: record })))).filter(q => q.area === 'codebase');
  const record = { choice: 'repo-walls-ratchets', reason: 'boundary lint and a dead-code baseline gate every change', reviewed_epoch: 1, reviewed_on: '2026-11-27' };
  assert.deepEqual(ask(record).map(q => q.kind), ['revisit']);
  assert.deepEqual(ask({ ...record, reviewed_epoch: 2, reviewed_on: '2026-12-11' }), []);
  assert.deepEqual(ask({ choice: 't3-json-budget', reason: 'budgets in one JSON file, measured per pull request' }), [], 'the shift wakes only repo-walls-ratchets');
});

test('0.44.0 raises delivery/observability to epoch 2 for Sentry 11 dataCollection, waking only axiom-sentry', () => {
  const area = CATALOGUE.areas.find(a => a.domain === 'delivery' && a.id === 'observability');
  assert.equal(area.epoch, 2);
  assert.deepEqual(area.shifts.map(s => [s.release, s.wakes]), [['0.44.0', ['axiom-sentry']]]);
  assert.match(area.shifts[0].note, /dataCollection/);
});

test('0.48.0 raises delivery/ci_gate to epoch 2 for the merge-queue demotion, waking only merge-queue', () => {
  const area = CATALOGUE.areas.find(a => a.domain === 'delivery' && a.id === 'ci_gate');
  assert.equal(area.epoch, 2);
  assert.deepEqual(area.shifts.map(s => [s.release, s.wakes]), [['0.48.0', ['merge-queue']]]);
  assert.match(area.shifts[0].note, /GitHub Enterprise Cloud/);
  const ask = record => questions(CATALOGUE, collectFacts(scratch(config({ ci_gate: record })))).filter(q => q.area === 'ci_gate');
  const record = { choices: ['github-gate', 'merge-queue'], reason: 'protected main and a merge queue', reviewed_epoch: 1, reviewed_on: '2026-12-01' };
  assert.deepEqual(ask(record).map(q => q.kind), ['revisit']);
  assert.deepEqual(ask({ ...record, reviewed_epoch: 2, reviewed_on: '2026-12-13' }), [], 'the stamp answers the shift');
  assert.deepEqual(ask({ choices: ['github-gate', 'sha-pinned-zizmor'], reason: 'protected main and pinned actions' }), [], 'the shift wakes only merge-queue');
});

test('0.48.0 raises stack/data to epoch 2 for the convex 1.48.0 minimum, waking only convex', () => {
  const area = CATALOGUE.areas.find(a => a.domain === 'stack' && a.id === 'data');
  assert.equal(area.epoch, 2);
  assert.deepEqual(area.shifts.map(s => [s.release, s.wakes]), [['0.48.0', ['convex']]]);
  assert.match(area.shifts[0].note, /1\.48\.0 or later/);
  assert.match(area.shifts[0].note, /GHSA-p8mc-r577-q897/);
  assert.match(area.shifts[0].note, /GHSA-qw8j-4xj7-6f28/);
  const revisits = record => questions(CATALOGUE, collectFacts(scratch(config({ data: record }))))
    .filter(q => q.area === 'data' && q.kind === 'revisit');
  const record = { choice: 'convex', reason: 'live multi-user updates', reviewed_epoch: 1, reviewed_on: '2026-12-01' };
  assert.equal(revisits(record).length, 1);
  assert.equal(revisits({ choice: 'convex', reason: 'live multi-user updates' }).length, 1, 'unstamped reads as epoch 1');
  assert.deepEqual(revisits({ ...record, reviewed_epoch: 2, reviewed_on: '2026-12-13' }), [], 'the stamp answers the shift');
  assert.deepEqual(revisits({ choice: 'postgres-drizzle', reason: 'relational reporting' }), [], 'the shift wakes only convex');
});

test('the observability shift revisits an epoch-1 or unstamped axiom-sentry record, and a stamp at 2 clears it', () => {
  const ask = record => questions(CATALOGUE, collectFacts(scratch(config({ observability: record })))).filter(q => q.area === 'observability');
  const record = { choice: 'axiom-sentry', reason: 'errors in Sentry, logs and traces in Axiom', reviewed_epoch: 1, reviewed_on: '2026-11-27' };
  const raised = ask(record);
  assert.deepEqual(raised.map(q => q.kind), ['revisit']);
  assert.match(raised[0].note, /reviewed epoch 1, now 2; shift 2 \(0\.44\.0\)/);
  assert.deepEqual(ask({ choice: 'axiom-sentry', reason: 'errors in Sentry, logs and traces in Axiom' }).map(q => q.kind), ['revisit'], 'unstamped reads as epoch 1');
  assert.deepEqual(ask({ ...record, reviewed_epoch: 2, reviewed_on: '2026-12-12' }), [], 'the stamp answers the shift');
  assert.deepEqual(ask({ choice: 'not-applicable', reason: 'nothing runs in production' }), [], 'the shift does not wake not-applicable');
});

test('0.40.0 adds verification/test_policy: undecided until a reasoned record answers it (0.60.0 folds garbage_collection into codebase)', () => {
  const ask = decisions => questions(CATALOGUE, collectFacts(scratch(config(decisions)))).filter(q => ['garbage_collection', 'test_policy'].includes(q.area));
  const open = ask({});
  assert.deepEqual(open.map(q => `${q.domain}/${q.area}:${q.kind}`).sort(), ['verification/test_policy:undecided']);
  assert.deepEqual(open.find(q => q.area === 'test_policy').options.map(o => o.id ?? o).sort(), ['full-coverage-floor', 'keep-bar-test-delta', 'no-unit-tests-runtime-only']);
  assert.deepEqual(ask({ test_policy: { choice: 'keep-bar-test-delta', reason: 'the suite doubled while escaped bugs held flat' } }), []);
  const codebase = CATALOGUE.areas.find(area => area.id === 'codebase').options.map(o => o.id);
  assert.ok(codebase.includes('golden-principle-sweep') && codebase.includes('step-function'), 'the folded options live in codebase');
});

test('the prose shift revisits a short-agents-md record at reviewed_epoch 1 or unstamped, and a stamp at 2 clears it', () => {
  const ask = record => questions(CATALOGUE, collectFacts(scratch(config({ prose: record })))).filter(q => q.area === 'prose');
  const record = { choice: 'short-agents-md', reason: 'agents work in this repo', reviewed_epoch: 1, reviewed_on: '2026-11-27' };
  const raised = ask(record);
  assert.deepEqual(raised.map(q => q.kind), ['revisit']);
  assert.deepEqual(raised[0].shifts.map(s => s.epoch), [2]);
  assert.match(raised[0].note, /reviewed epoch 1, now 2; shift 2 \(0\.40\.0\)/);
  assert.deepEqual(ask({ choice: 'short-agents-md', reason: 'agents work in this repo' }).map(q => q.kind), ['revisit'], 'unstamped reads as epoch 1');
  assert.deepEqual(ask({ ...record, reviewed_epoch: 2, reviewed_on: '2026-12-11' }), [], 'the stamp answers the shift');
  assert.deepEqual(ask({ choice: 'not-applicable', reason: 'no agent works here' }), [], 'the shift does not wake not-applicable');
});

test('the loader checks epoch, shifts and wakes, and refuses a deleted or unordered shift', () => {
  const area = (fields) => ({ version: 1, domain: 'stack', areas: { web_ui: {
    question: 'Which web UI stack should this repo use?',
    options: [{ id: 'astro', name: 'Astro', state: 'default', when: 'A site.', pointers: { docs: 'https://example.com/' } }],
    ...fields } } });
  const refuses = (fields, pattern) => assert.throws(() => parseDomain(area(fields), 'stack'), pattern);
  assert.doesNotThrow(() => parseDomain(area({}), 'stack'), 'no epoch reads as 1');
  assert.doesNotThrow(() => parseDomain(area({ epoch: 2, shifts: [{ release: '0.38.0', note: 'One line.', wakes: ['astro', 'outside-catalogue', 'not-applicable'] }] }), 'stack'));
  refuses({ epoch: 0 }, /epoch is not a whole number of 1 or more/);
  refuses({ epoch: 1.5 }, /epoch is not a whole number/);
  refuses({ epoch: 1, shifts: [] }, /shifts is set but epoch is 1/);
  refuses({ epoch: 3, shifts: [{ release: '0.38.0', note: 'One line.' }] }, /shifts is not a list of 2 \(epoch - 1\) shifts/);
  refuses({ epoch: 2 }, /shifts is not a list of 1/);
  refuses({ epoch: 2, shifts: [{ release: '0.38.1', note: 'One line.' }] }, /release is not an X\.Y\.0 release/);
  refuses({ epoch: 2, shifts: [{ release: 'v0.38.0', note: 'One line.' }] }, /release is not an X\.Y\.0 release/);
  refuses({ epoch: 3, shifts: [{ release: '0.39.0', note: 'One.' }, { release: '0.38.0', note: 'Two.' }] }, /shifts\[1\]\.release does not come after/);
  refuses({ epoch: 3, shifts: [{ release: '0.38.0', note: 'One.' }, { release: '0.38.0', note: 'Two.' }] }, /does not come after/);
  refuses({ epoch: 2, shifts: [{ release: '0.38.0', note: 'Two\nlines.' }] }, /note is not one line of text/);
  refuses({ epoch: 2, shifts: [{ release: '0.38.0', note: 'One line.', wakes: ['sveltekit'] }] }, /wakes is not a list of this area's option ids/);
  refuses({ epoch: 2, shifts: [{ release: '0.38.0', note: 'One line.', wakes: [] }] }, /wakes is not a list/);
  // A broken epoch in a shipped file fails the whole load, exit 2, before any scan.
  const dir = scratch();
  const files = { ...FILES, stack: path.join(dir, 'stack') };
  fs.cpSync(FILES.stack, files.stack, { recursive: true });
  const raw = JSON.parse(fs.readFileSync(path.join(files.stack, 'web_ui.json'), 'utf8'));
  raw.epoch = 3;
  fs.writeFileSync(path.join(files.stack, 'web_ui.json'), JSON.stringify(raw));
  assert.throws(() => loadCatalogue(files), /stack\/web_ui\.json: stack\.areas\.web_ui\.shifts is not a list of 2/);
});

test('an unstamped record on an epoch-2 area is one revisit question with its shift, and a stamp clears it', () => {
  const record = { choice: 'astro', reason: 'the marketing site is static content' };
  const raised = questions(EPOCH_2, collectFacts(scratch(config({ web_ui: record }))));
  const q = find(raised, 'web_ui', 'revisit');
  assert.ok(q, 'revisit raised');
  assert.equal(raised.filter(x => x.area === 'web_ui').length, 1, 'one question for the area');
  assert.deepEqual(q.epoch, { reviewed: 1, current: 2 });
  assert.deepEqual(q.shifts, [{ epoch: 2, release: '0.38.0', note: SHIFTS[0].note }]);
  assert.match(q.note, /^recorded astro; reviewed epoch 1, now 2; shift 2 \(0\.38\.0\): A synthetic toolchain/);
  assert.match(q.note, /stamp reviewed_epoch: 2 and reviewed_on$/);
  assert.deepEqual(q.recorded, { choice: 'astro', reason: record.reason });

  const stamped = { ...record, reviewed_epoch: 2, reviewed_on: '2027-01-04' };
  const quiet = questions(EPOCH_2, collectFacts(scratch(config({ web_ui: stamped }))));
  assert.equal(quiet.filter(x => x.area === 'web_ui').length, 0, 'the stamp answers the shift');
  // The same stamped record against an epoch-1 catalogue is drift: the record is ahead of this eng.
  const ahead = find(questions(EPOCH_1, collectFacts(scratch(config({ web_ui: stamped })))), 'web_ui', 'drift');
  assert.match(ahead.note, /reviewed_epoch 2 is ahead of this eng's epoch 1 for stack\/web_ui: update eng \(docs\/lifecycle\.md\) or fix the record/);
  assert.deepEqual(ahead.recorded, { choice: 'astro', reason: record.reason, reviewed_epoch: 2, reviewed_on: '2027-01-04' });
});

test('wakes scopes a shift: a jump over two shifts lists only those that wake the pick', () => {
  const ask = (record, catalogue = EPOCH_3) => find(questions(catalogue, collectFacts(scratch(config({ web_ui: record })))), 'web_ui', 'revisit');
  const adopted = ask({ choice: 'astro', reason: 'static content' });
  assert.deepEqual(adopted.shifts.map(s => s.epoch), [2], 'shift 3 names only outside-catalogue and sveltekit');
  const outside = ask({ choice: 'outside-catalogue', using: 'SyntheticFramework 9', reason: 'measured: the team ships it daily' });
  assert.deepEqual(outside.shifts.map(s => s.epoch), [2, 3]);
  assert.match(outside.note, /^recorded outside-catalogue using SyntheticFramework 9; reviewed epoch 1, now 3; shift 2 .*; shift 3 \(0\.40\.0\)/);
  assert.equal(ask({ choice: 'astro', reason: 'static content', reviewed_epoch: 2 }), undefined, 'shift 3 does not wake astro');
  assert.deepEqual(ask({ choice: 'outside-catalogue', using: 'SyntheticFramework 9', reason: 'kept', reviewed_epoch: 2 }).shifts.map(s => s.epoch), [3]);
  assert.equal(ask({ choice: 'not-applicable', reason: 'no web front end' }), undefined, 'a shift with no wakes skips not-applicable');
  const napWake = shifted(2, [{ release: '0.38.0', note: 'Every repo now has a web surface.', wakes: ['not-applicable'] }]);
  assert.ok(ask({ choice: 'not-applicable', reason: 'no web front end' }, napWake), 'a shift can name not-applicable');
});

test('a checklist record wakes when any listed id is in wakes', () => {
  const area = CATALOGUE.areas.find(area => area.id === 'app_and_ci');
  const [first, second] = area.options.filter(option => option.state === 'default').map(option => option.id);
  const catalogue = { ...CATALOGUE, areas: CATALOGUE.areas.map(area => area.id === 'app_and_ci'
    ? { ...area, epoch: 2, shifts: [{ release: '0.38.0', note: 'One synthetic check changed shape.', wakes: [second] }] } : area) };
  const raise = choices => find(questions(catalogue, collectFacts(scratch(config({ app_and_ci: { choices, reason: 'measured in CI' } })))), 'app_and_ci', 'revisit');
  assert.ok(raise([first, second]), 'a listed id is woken');
  assert.equal(raise([first]), undefined, 'no listed id is woken');
});

test('drift wins over revisit, and a malformed stamp is drift naming the field', () => {
  const drift = record => questions(EPOCH_2, collectFacts(scratch(config({ web_ui: record })))).filter(q => q.area === 'web_ui');
  const rejected = drift({ choice: 'not-an-option', reason: 'x' });
  assert.deepEqual(rejected.map(q => q.kind), ['drift']);
  for (const [value, pattern] of [[0, /reviewed_epoch is not a whole number of 1 or more/], ['2', /reviewed_epoch is not a whole number/],
    [1.5, /reviewed_epoch is not a whole number/], [3, /reviewed_epoch 3 is ahead of this eng's epoch 2/]]) {
    const raised = drift({ choice: 'astro', reason: 'static', reviewed_epoch: value });
    assert.deepEqual(raised.map(q => q.kind), ['drift'], `reviewed_epoch ${value}`);
    assert.match(raised[0].note, pattern);
  }
  for (const value of ['2027-02-30', '2027-1-04', 'yesterday', '2027-13-01', '']) {
    const raised = drift({ choice: 'astro', reason: 'static', reviewed_epoch: 2, reviewed_on: value });
    assert.deepEqual(raised.map(q => q.kind), ['drift'], `reviewed_on ${JSON.stringify(value)}`);
    assert.match(raised[0].note, /decisions\.web_ui\.reviewed_on is not a YYYY-MM-DD date/);
  }
  // A future date is not drift: telling would need the clock.
  assert.deepEqual(drift({ choice: 'astro', reason: 'static', reviewed_epoch: 2, reviewed_on: '2999-01-01' }), []);
  // A YAML map in a stamp reads as null and drifts; it never reaches the JSON as a map.
  const mapped = questions(CATALOGUE, collectFacts(scratch({ 'eng.config.yml': 'decisions:\n  web_ui:\n    choice: astro\n    reason: static\n    reviewed_on: {a: 1}\n' })));
  assert.equal(find(mapped, 'web_ui', 'drift').recorded.reviewed_on, null);
});

test('a reasonless record stays undecided, not revisit; the shift waits for a reasoned record', () => {
  const raised = questions(EPOCH_2, collectFacts(scratch(config({ web_ui: { choice: 'astro' } })))).filter(q => q.area === 'web_ui');
  assert.deepEqual(raised.map(q => q.kind), ['undecided']);
});

test('a revisit question counts, prints its group and points at every option it names', () => {
  const dir = scratch(config({ web_ui: { choice: 'astro', reason: 'static content' } }));
  const result = scan(dir, EPOCH_2, undefined, false, HOME, null);
  const text = summary(result, dir);
  const revisits = result.questions.filter(q => q.kind === 'revisit').length;
  assert.equal(revisits, 1);
  const kinds = ['undecided', 'migrate', 'drift'].map(kind => `${result.questions.filter(q => q.kind === kind).length} ${kind}`);
  assert.match(text, new RegExp(`^questions: ${result.questions.length} \\(${kinds.join(', ')}, 1 revisit\\)\\.$`, 'm'));
  assert.match(text, /^revisit:\n {2}stack\/web_ui: Which web UI stack should this repo use\? \(recorded astro; reviewed epoch 1, now 2; shift 2 \(0\.38\.0\)/m);
  const webUi = EPOCH_2.areas.find(area => area.id === 'web_ui').options.map(option => option.id);
  assert.deepEqual(result.pointers.filter(p => p.area === 'web_ui').map(p => p.option), webUi, 'revisit points at the area like migrate');
});

// 0.36.2 configs carry no stamps, and every shipped area is at epoch 1: the human report is the same bytes with and
// without a current-epoch stamp, and carries no revisit count.
test('on epoch-1 areas a stamp at the current epoch changes no byte of the human report', () => {
  const decisions = { web_ui: { choice: 'astro', reason: 'static content' }, billing: { choice: 'stripe-billing-entitlements', reason: 'paid plans' } };
  const plain = scratch(config(decisions));
  const stamped = scratch(config(Object.fromEntries(Object.entries(decisions).map(([k, v]) => [k, { ...v, reviewed_epoch: 1 }]))));
  const read = dir => summary(scan(dir, CATALOGUE, undefined, false, HOME, '2027-06-01'), '<repo>');
  assert.equal(read(stamped), read(plain));
  assert.doesNotMatch(read(plain), /revisit|recheck due/);
  assert.match(read(plain), /^questions: \d+ \(\d+ undecided, \d+ migrate, \d+ drift\)\.$/m);
});

// Review round 1: compare with the real v0.36.2 code, not with this release's own output. The tag's CLI scans a
// synthetic repo; this release's summary() scans it against the tag's catalogue files. Only the mechanic path may
// differ, since it names the checkout that runs. CI checks out with tags (fetch-depth: 0).
test('on the v0.36.2 catalogue, the human report matches the v0.36.2 CLI byte for byte', { skip: 'v0.36.2 is not in the public history' }, () => {
  const old = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-v0362-'));
  TMP.push(old);
  const archive = spawnSync('git', ['archive', '--format=tar', 'v0.36.2', 'lib', 'bin', 'standard', 'package.json'], { cwd: ROOT, maxBuffer: 1 << 26 });
  assert.equal(archive.status, 0, `git archive v0.36.2 failed: fetch the tags (${archive.stderr})`);
  assert.equal(spawnSync('tar', ['-x', '-C', old], { input: archive.stdout }).status, 0);
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(old, 'node_modules'));
  const dir = scratch({
    'package.json': JSON.stringify({ name: 'synthetic', packageManager: 'pnpm@9.0.0', dependencies: { astro: '5.0.0', convex: '1.0.0', next: '15.0.0' },
      scripts: { test: 'node --test', check: 'tsc --noEmit' } }),
    'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
    '.github/workflows/ci.yml': YAML.stringify({ on: 'push', jobs: { test: { 'runs-on': 'ubuntu-latest', 'timeout-minutes': 10, steps: [{ uses: 'actions/checkout@v5' }, { run: 'pnpm test' }] } } }),
    ...config({
      web_ui: { choice: 'astro', reason: 'static content' },
      data: { choice: 'convex', reason: 'live dashboards' },
      backend: { choice: 'outside-catalogue', using: 'SyntheticServer 4', reason: 'measured: 40 routes' },
      package_manager: { choice: 'bun', reason: 'fast installs' },
      business_logic: { choice: 'n8n-business-logic', reason: 'kept from a prototype' },
    }),
  });
  const home = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-home-'));
  TMP.push(home);
  const before = spawnSync(process.execPath, [path.join(old, 'bin/eng.mjs'), 'scan'], { cwd: dir, env: { ...process.env, HOME: home }, encoding: 'utf8' });
  assert.equal(before.status, 0, before.stderr);
  // 0.60.0 renamed the states: adopted is default, and a watchlist or bake-off option is experimental. The tag's files
  // are read in the new names, and its report's watchlist block is read as the experimental block it became.
  toJson(path.join(old, 'standard'));
  const files = Object.fromEntries(Object.keys(FILES).map(domain => {
    const file = path.join(old, 'standard', `${domain}.json`);
    // 0.70.0 added the security domain, which the tag does not have.
    if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ version: 1, domain, areas: {} }));
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/("state":)"adopted"/g, '$1"default"').replace(/("state":)"(?:watchlist|bake-off)"/g, '$1"experimental"'));
    return [domain, file];
  }));
  const now = summary(scan(dir, loadCatalogue(files), undefined, false, home, null), dir);
  const state = name => (name === 'adopted' ? 'default' : name === 'rejected' ? name : 'experimental');
  const renamed = text => text.replace(/^(?:watchlist|bake-off): (\d+)\.$/gm, 'experimental: $1.')
    .replace(/ is (?:on the watchlist|in a bake-off), not adopted$/gm, ' is experimental, not a default')
    .replace(/^ {4}options[ :(].*$/gm, line => line.replace(/ (adopted|watchlist|bake-off|rejected)(?=,|$)/g, (_, name) => ` ${state(name)}`))
    .replace(/ \((adopted|watchlist|bake-off)\): /g, (_, name) => ` (${state(name)}): `);
  const mechanic = text => text.replace(/^mechanic: read \S+\/skills\/eng-mechanic\/SKILL\.md /m, 'mechanic: read <eng>/skills/eng-mechanic/SKILL.md ');
  for (const section of [/^questions: \d+ \(\d+ undecided, \d+ migrate, [1-9]\d* drift\)\.$/m, /^watchlist: 1\.$/m, /^outside-catalogue: 1\.$/m, /^pointers: \d+\.$/m])
    assert.match(before.stdout, section, 'the fixture reaches drift, watchlist, outside-catalogue and pointers');
  // 0.54.0 groups the undecided block (areas whose files already show an option first, under their own header), so that
  // block is compared as the same set of entries; every other byte must still match.
  const undecided = text => {
    const rest = [], blocks = [];
    let inside = false;
    for (const line of text.split('\n')) {
      if (/^undecided(?::|, )/.test(line)) { inside = true; if (!rest.includes('<undecided>')) rest.push('<undecided>'); continue; }
      if (inside && /^ {2}\S/.test(line)) { blocks.push(line); continue; }
      if (inside && /^ {4}/.test(line)) { blocks[blocks.length - 1] += `\n${line}`; continue; }
      inside = false;
      rest.push(line);
    }
    return { rest: rest.join('\n'), blocks: blocks.sort() };
  };
  // 0.63.0 names a `node --test` script as a test setup, and says a repo with no PR workflow and no other gate has none
  // found; both lines read as the tag printed them once those words are taken back out.
  const gates = text => text.replace(/^(verification: .*test configs: )node-test;/m, '$1none;').replace(/; PR gate none found;/, '; PR gate no;');
  const [ours, theirs] = [undecided(mechanic(gates(`${now}\n`))), undecided(mechanic(renamed(before.stdout)))];
  assert.match(now, /test configs: node-test;.*\n[\s\S]*PR gate none found;/, 'the fixture shows both 0.63.0 lines');
  assert.equal(ours.rest, theirs.rest);
  assert.deepEqual(ours.blocks, theirs.blocks);
  assert.ok(theirs.blocks.length > 0);
  assert.match(now, /^undecided, files already show an option \(\d+\): confirm in the code, then record$/m, 'the fixture exercises the grouping');
});

test('recheck due ages an experimental, superseded or outside-catalogue pick past 182 days, advisory and never counted', () => {
  const watch = CATALOGUE.areas.find(area => area.id === 'web_ui').options.find(option => option.state === 'experimental');
  const dir = scratch(config({
    web_ui: { choice: watch.id, reason: 'measured: small team knows it', reviewed_on: '2026-12-11' },
    backend: { choice: 'outside-catalogue', using: 'SyntheticServer 4', reason: 'measured: 40 routes', reviewed_on: '2026-12-11' },
    data: { choice: 'convex', reason: 'live dashboards', reviewed_on: '2020-01-01' },
    edge: { choice: 'outside-catalogue', using: 'SyntheticEdge', reason: 'kept' },
  }));
  const at = today => scan(dir, CATALOGUE, undefined, false, HOME, today);
  const early = at('2027-06-11'), due = at('2027-06-12');
  assert.equal(early.questions.length, due.questions.length, 'aging never changes the questions');
  assert.deepEqual(early.recheck_due, [], '182 days is not yet due');
  assert.deepEqual(due.recheck_due.map(e => `${e.area}/${e.choice} ${e.state} ${e.days} ${e.due_on}`),
    [`web_ui/${watch.id} experimental 183 2027-06-12`, 'backend/outside-catalogue outside-catalogue 183 2027-06-12']);
  assert.equal(due.recheck_due[0].recheck_when, watch.recheck_when);
  assert.equal(due.recheck_due[1].recheck_when, null);
  assert.deepEqual(at(null).recheck_due, [], 'no date, nothing ages');
  const text = summary(due, dir);
  assert.match(text, /^recheck due: 2 \(advisory; not counted in questions\)\.$/m);
  assert.match(text, /^ {2}stack\/backend\/outside-catalogue \(outside-catalogue\): reviewed 2026-12-11, 183 days ago; recheck_when: Not stated in the catalogue\.$/m);
});

test('the mechanic line prints for a recheck alone', () => {
  const decisions = Object.fromEntries(CATALOGUE.areas.map(area => [area.id, { choice: 'not-applicable', reason: 'synthetic: nothing here' }]));
  decisions.web_ui = { choice: 'outside-catalogue', using: 'SyntheticFramework', reason: 'kept', reviewed_on: '2026-01-01' };
  const dir = scratch(config(decisions));
  const result = scan(dir, CATALOGUE, undefined, false, HOME, '2027-01-01');
  assert.deepEqual(result.questions, []);
  assert.equal(result.recheck_due.length, 1);
  assert.match(summary(result, dir), /^mechanic: read .*SKILL\.md/m);
  assert.doesNotMatch(summary(scan(dir, CATALOGUE, undefined, false, HOME, '2026-02-01'), dir), /^mechanic:/m);
});

test('--rethink groups every reasoned record beside the default options, and changes no question or exit code', () => {
  assert.equal(CATALOGUE.areas.find(area => area.id === 'desktop').options.find(option => option.id === 'rune').state, 'experimental');
  const dir = scratch(config({
    web_ui: { choice: 'astro', reason: 'static content' },
    backend: { choice: 'outside-catalogue', using: 'SyntheticServer 4', reason: 'measured: 40 routes', reviewed_on: '2026-01-01' },
    data: { choice: 'convex', reason: 'live dashboards', reviewed_epoch: 2, reviewed_on: '2026-12-11' },
    billing: { choice: 'not-applicable', reason: 'no paid plans' },
    edge: { choice: 'outside-catalogue', using: 'SyntheticEdge', reason: 'kept' },
    auth: { choice: 'not-an-option', reason: 'drift stays a question, not a rethink entry' },
    desktop: { choice: 'rune', reason: 'measured: one desktop client' },
  }));
  const r = scan(dir, EPOCH_2, undefined, false, HOME, '2026-12-11', true);
  assert.deepEqual(scan(dir, EPOCH_2, undefined, false, HOME, '2026-12-11').questions, r.questions);
  const g = r.rethink;
  assert.deepEqual(g.revisit.map(e => e.area), ['web_ui']);
  assert.deepEqual(g.revisit[0].shifts, [{ epoch: 2, release: '0.38.0', note: SHIFTS[0].note }]);
  assert.ok(g.revisit[0].default_now.every(o => o.id !== 'astro' && o.when && o.pointers), 'default alternatives, never the pick itself');
  assert.deepEqual(g.recheck_due.map(e => `${e.area}/${e.choice}`), ['backend/outside-catalogue']);
  assert.equal(g.recheck_due[0].using, 'SyntheticServer 4');
  assert.deepEqual(g.standing.map(e => `${e.area}/${e.choice} ${e.reviewed_on}`), ['desktop/rune null', 'edge/outside-catalogue null']);
  assert.deepEqual(g.not_applicable.map(e => e.area), ['billing']);
  assert.deepEqual(g.settled.map(e => `${e.area}/${e.choice} ${e.reviewed_epoch} ${e.reviewed_on}`), ['data/convex 2 2026-12-11']);
  assert.ok(!Object.values(g).flat().some(e => e.area === 'auth'), 'a drifting record is a question, not a rethink entry');
  const text = summary(r, dir);
  assert.match(text, /^rethink: 6 entries \(1 revisit, 1 recheck due, 2 standing, 1 not-applicable, 1 settled\)\.$/m);
  assert.match(text, /^ {2}stack\/web_ui: astro; reviewed epoch 1, now 2; reviewed_on never\n {4}shift 2 \(0\.38\.0\): /m);
  assert.match(text, /^ {4}default now: react-vite-tanstack \(when: /m);
  assert.match(text, /^ {2}stack\/edge\/outside-catalogue \[outside-catalogue\] using SyntheticEdge: reviewed epoch 1, now 1; reviewed_on never$/m);
  assert.match(text, /^ {2}stack\/data\/convex: reviewed epoch 2, now 2; reviewed_on 2026-12-11$/m);

  const cli = spawnSync(process.execPath, [ENG, 'scan', '--rethink', '--json'], { cwd: dir, encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.deepEqual(Object.keys(JSON.parse(cli.stdout).rethink), ['revisit', 'recheck_due', 'standing', 'not_applicable', 'settled']);
  const plain = eng(dir, 'scan', '--json');
  assert.equal(Object.hasOwn(JSON.parse(plain.stdout), 'rethink'), false, 'rethink only with --rethink');
  assert.match(eng(dir, 'scan', '--rethink').stdout, /^rethink: /m);
  assert.match(eng(dir, 'scan', '--help').stdout, /--rethink/);
});

test('eng catalogue prints no epoch or shift line for an area at epoch 1, and both for prose at epoch 2', () => {
  const plain = spawnSync(process.execPath, [ENG, 'catalogue', 'boundaries'], { encoding: 'utf8' });
  assert.equal(plain.status, 0, plain.stderr);
  assert.doesNotMatch(plain.stdout, /epoch|shift \d/);
  const prose = eng(ROOT, 'catalogue', 'prose');
  assert.equal(prose.status, 0, prose.stderr);
  assert.match(prose.stdout, /^  prose: .* \(epoch 2\)$/m);
  assert.match(prose.stdout, /^    shift 2 \(0\.40\.0\): .* \(wakes short-agents-md\)$/m);
});

// Review round 1.
test('a malformed stamp on a record with no pick yet is drift, not hidden behind undecided', () => {
  const raised = questions(CATALOGUE, collectFacts(scratch(config({ web_ui: { reviewed_on: 'invalid' } })))).filter(q => q.area === 'web_ui');
  assert.deepEqual(raised.map(q => q.kind), ['drift']);
  assert.match(raised[0].note, /decisions\.web_ui\.reviewed_on is not a YYYY-MM-DD date/);
});

test('a shift note with a carriage return or a line separator is not one line', () => {
  for (const note of ['One\rline.', 'One\u2028line.', 'One\u2029line.'])
    assert.throws(() => parseDomain({ version: 1, domain: 'stack', areas: { web_ui: { question: 'Which?', epoch: 2,
      shifts: [{ release: '0.38.0', note }],
      options: [{ id: 'astro', name: 'Astro', state: 'default', when: 'A site.', pointers: { docs: 'https://example.com/' } }] } } }, 'stack'),
    /note is not one line of text/, JSON.stringify(note));
});

test('--rethink keeps an overdue pick in a checklist whose area also revisits', () => {
  const area = CATALOGUE.areas.find(a => a.id === 'secrets');
  const catalogue = { ...CATALOGUE, areas: CATALOGUE.areas.map(a => a.id === 'secrets'
    ? { ...a, epoch: 2, shifts: [{ release: '0.38.0', note: 'A synthetic contract change.', wakes: ['varlock'] }] } : a) };
  assert.equal(area.options.find(o => o.id === 'gondolin').state, 'experimental');
  const dir = scratch({ ...config({ secrets: { choices: ['varlock', 'gondolin'], reason: 'measured: schema plus a gondolin trial', reviewed_on: '2026-01-01' } }),
    '.env.schema': 'A=\n' });
  const r = scan(dir, catalogue, undefined, false, HOME, '2027-01-01', true);
  assert.deepEqual(r.recheck_due.map(e => e.choice), ['gondolin']);
  assert.deepEqual(r.rethink.revisit.map(e => e.area), ['secrets']);
  assert.deepEqual(r.rethink.recheck_due.map(e => `${e.area}/${e.choice}`), ['secrets/gondolin'], 'the overdue pick keeps its own entry');
  assert.deepEqual([...r.rethink.standing, ...r.rethink.settled].filter(e => e.area === 'secrets'), [], 'the revisited area is not repeated');
  assert.match(summary(r, dir), /^ {2}stack\/secrets\/gondolin \[experimental\]: /m);
});
