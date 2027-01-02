// 0.70.0 split verification/security into the four areas of the security/ domain. A record under the old key loses no
// pick, the two optional areas wake only on their own signals, and the new guidance names no private detail.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadCatalogue } from '../lib/catalogue.mjs';
import { SPLIT_PICKS, scan } from '../lib/scan.mjs';
import { validate } from '../scripts/schemas.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CATALOGUE = loadCatalogue();
const SECURITY = CATALOGUE.areas.filter(area => area.domain === 'security');
const AREAS = SECURITY.map(area => area.id);
const OLD = SPLIT_PICKS.security;
const home = id => SECURITY.find(area => area.options.some(option => option.id === id)).id;
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas/eng-config.schema.json'), 'utf8'));
const json = value => JSON.stringify(value);

function scratch(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'security-domain-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), typeof text === 'string' ? text : json(text));
  }
  return dir;
}
const decided = (t, decisions, files = {}) => scan(scratch(t, { ...files, 'eng.config.yml': json({ decisions }) }), CATALOGUE);
const about = result => result.questions.filter(q => q.domain === 'security').map(q => [q.kind, q.area]);

test('the old security area held 15 options, and each lives in exactly one new area', () => {
  assert.deepEqual([...OLD].sort(), ['agent-skill-integrity', 'agent-trust-boundary', 'aikido-platform', 'authz-boundary-tests', 'cargo-deny', 'install-firewall', 'opengrep',
    'osv-scanner', 'pnpm-supply-chain-defaults', 'sandchest', 'secrets-history-scan', 'trivy', 'unknown-path-shield', 'uv-supply-chain-defaults', 'zizmor-workflow-scan']);
  for (const id of OLD) assert.equal(CATALOGUE.areas.filter(area => area.options.some(option => option.id === id)).length, 1, id);
  assert.deepEqual(SECURITY.flatMap(area => area.options.map(option => option.id)).filter(id => !OLD.includes(id)), ['bun-supply-chain-defaults', 'swarm-resilience']);
});

const stateOf = id => SECURITY.flatMap(area => area.options).find(option => option.id === id).state;
const trialOnly = byHand => SECURITY.filter(area => area.options.some(option => option.state === 'default')
  && byHand[area.id]?.choices.every(id => stateOf(id) === 'experimental')).map(area => `security/${area.id}`);
test('a reasoned old record carries every pick to its new area, in either form, with its reason and stamps', t => {
  // Each pick alone, each beside the next, a spread, and all of them but the rejected one.
  const kept = OLD.filter(id => id !== 'trivy');
  const lists = [...kept.map(id => [id]), ...kept.map((id, i) => [id, kept[(i + 1) % kept.length]]), ['opengrep', 'sandchest', 'cargo-deny'], kept];
  for (const choices of lists) for (const record of [{ choices }, ...(choices.length === 1 ? [{ choice: choices[0] }] : [])]) {
    const stamps = { reason: 'synthetic', reviewed_epoch: 1, reviewed_on: '2026-12-20' };
    const result = decided(t, { security: { ...record, ...stamps } });
    const byHand = Object.fromEntries(AREAS.map(area => [area, choices.filter(id => home(id) === area)]).filter(([, ids]) => ids.length)
      .map(([area, ids]) => [area, { choices: ids, ...stamps }]));
    const moved = decided(t, byHand);
    // One question more than by hand, where all an area got is experimental and its default is unanswered (next test).
    const asked = result.questions.filter(q => q.domain === 'security' && /carried over/.test(q.note)).map(q => `security/${q.area}`);
    assert.deepEqual(asked, trialOnly(byHand), `${choices}`);
    assert.deepEqual(result.questions.filter(q => !/carried over/.test(q.note)), moved.questions, `${choices}: questions`);
    for (const part of ['experimental', 'superseded', 'pointers', 'recheck_due']) assert.deepEqual(result[part], moved[part], `${choices}: ${part}`);
    assert.deepEqual(result.questions.filter(q => q.kind === 'drift'), [], `${choices}`);
    assert.deepEqual(result.carried_over, [{ key: 'security', answer: choices.join(', '), into: AREAS.filter(area => byHand[area]).map(area => `security/${area}`), ...(asked.length ? { still_asked: asked } : {}) }]);
    assert.deepEqual(validate(CONFIG, { decisions: { security: { ...record, ...stamps } } }), [], 'the schema accepts what carries over');
  }
});

// 0.73.0: a carried pick that is only experimental must not hide that its new area's default was never answered.
test('an experimental-only carry-over moves the pick and still asks for the default, in questions and in the traps line', t => {
  const js = { 'package.json': {}, 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n" };
  const result = decided(t, { security: { choices: ['install-firewall', 'opengrep'], reason: 'synthetic' } }, js);
  const asked = result.questions.find(q => q.area === 'supply_chain');
  assert.deepEqual([asked.kind, asked.recorded.choices, asked.note], ['undecided', ['install-firewall'], 'install-firewall, carried over, is only experimental, so the default is still unanswered']);
  assert.deepEqual(result.carried_over[0].still_asked, ['security/supply_chain']);
  const run = (decisions, ...more) => spawnSync(process.execPath, [path.join(ROOT, 'bin/eng.mjs'), 'scan', '--context', ...more],
    { cwd: scratch(t, { ...js, 'eng.config.yml': json({ decisions }) }), encoding: 'utf8' }).stdout;
  const view = run({ security: { choices: ['install-firewall'], reason: 'synthetic' } });
  assert.match(view, /^traps: eng catalogue --traps --here$/m);
  assert.ok(JSON.parse(run({ security: { choices: ['install-firewall'], reason: 'synthetic' } }, '--json')).traps.includes('security/supply_chain/pnpm-supply-chain-defaults'));
  assert.match(view, /and answer the default security\/supply_chain still asks about$/m);
  // A pick with a default beside it, a pick in an area with no default, and one recorded under the new key say enough.
  for (const decisions of [{ security: { choices: ['install-firewall', 'osv-scanner'], reason: 'synthetic' } },
    { security: { choices: ['unknown-path-shield'], reason: 'synthetic' } }, { supply_chain: { choices: ['install-firewall'], reason: 'synthetic' } }])
    assert.ok(!decided(t, decisions, js).questions.some(q => q.recorded !== null && q.domain === 'security'), json(decisions));
  // An outside-catalogue answer named none of the 16 options, so its drift lists none.
  const outside = { security: { choice: 'outside-catalogue', using: 'SyntheticScan', reason: 'synthetic' } };
  assert.deepEqual(decided(t, outside).questions.find(q => q.retired).options, []);
  assert.ok(decided(t, { security: 'opengrep' }).questions.find(q => q.retired).options.length > 10, 'a named pick still shows where it can go');
});

test('a pick the standard rejects, or a not-applicable, still reads as it did', t => {
  assert.deepEqual(decided(t, { security: { choices: ['trivy', 'opengrep'], reason: 'synthetic' } }).questions.filter(q => q.kind === 'drift').map(q => [q.area, q.note]),
    [['supply_chain', 'recorded trivy is rejected by the standard']]);
  const none = decided(t, { security: { choice: 'not-applicable', reason: 'synthetic' } }, { 'AGENTS.md': '# Synthetic\n', 'package.json': { dependencies: { next: '^16.0.0' } } });
  assert.deepEqual([about(none), none.carried_over[0].into], [[], AREAS.map(area => `security/${area}`)]);
});

test('a record that cannot carry over is one drift that names every pick and where it goes', t => {
  const note = decisions => {
    const result = decided(t, decisions), drift = result.questions.filter(q => q.retired);
    assert.deepEqual([drift.length, result.carried_over], [1, []], json(decisions));
    return drift[0].note;
  };
  const pick = { choices: ['osv-scanner', 'opengrep', 'agent-trust-boundary'] };
  for (const text of [note({ security: pick }), note({ security: { ...pick, reason: 'synthetic', reviewed_epoch: 9 } })])
    assert.match(text, /0\.70\.0 split it into security\/supply_chain, .*: list osv-scanner in decisions\.supply_chain\.choices, opengrep in decisions\.app_and_ci\.choices and agent-trust-boundary in decisions\.agent_trust\.choices, each with a reason, then delete decisions\.security$/);
  assert.match(note({ security: { choices: ['opengrep', 'synthetic-scan'], reason: 'synthetic' } }), /list opengrep in decisions\.app_and_ci\.choices, each with a reason, then drop synthetic-scan, which no area has, then delete/);
  assert.match(note({ security: { choice: 'outside-catalogue', using: 'SyntheticScan', reason: 'synthetic' } }), /record choice: outside-catalogue with its using and reason under whichever of/);
  for (const record of ['opengrep', { choices: [] , reason: 'synthetic' }, { choices: ['opengrep', 7], reason: 'synthetic' }, { choice: 'constructor', reason: 'synthetic' }])
    assert.match(note({ security: record }), /0\.70\.0 split it into/, json(record));
  // Half moved: a new area that already lists the pick is done, and one that lacks it is told so, never skipped.
  const reasoned = { ...pick, reason: 'synthetic' };
  assert.match(note({ security: reasoned, supply_chain: { choices: ['cargo-deny'], reason: 'synthetic' } }), /decisions\.supply_chain is already recorded: list osv-scanner in decisions\.supply_chain\.choices/);
  const done = decided(t, { security: reasoned, supply_chain: { choices: ['cargo-deny', 'osv-scanner'], reason: 'synthetic' } });
  assert.deepEqual(done.carried_over.map(entry => entry.into), [['security/app_and_ci', 'security/agent_trust']]);
});

test('edge_and_abuse wakes on a public app and never by hints in a tool, library or docs repo; agent_trust on agent files', t => {
  const asked = (files, area) => scan(scratch(t, files), CATALOGUE).questions.some(q => q.area === area);
  const pkg = name => ({ 'package.json': { dependencies: { [name]: '^1.0.0' } } });
  for (const files of [pkg('next'), pkg('@sveltejs/kit'), pkg('better-auth'), pkg('hono'), { 'vercel.json': '{}' }, { 'railway.json': '{}' }, { 'wrangler.toml': 'name = "synthetic"\n' },
    { 'pyproject.toml': '[project]\nname = "synthetic"\ndependencies = ["fastapi"]\n' }, { Gemfile: 'gem "rails"\n' }]) {
    assert.ok(asked(files, 'edge_and_abuse'), json(files));
    for (const shape of ['cli-ops', 'library-plugin', 'docs']) assert.ok(!asked({ ...files, 'eng.config.yml': `shape: ${shape}\n` }, 'edge_and_abuse'), `${shape}: ${json(files)}`);
  }
  for (const files of [{}, pkg('zod'), { 'AGENTS.md': '# Synthetic\n' }]) assert.ok(!asked(files, 'edge_and_abuse'), json(files));
  for (const files of [{ 'AGENTS.md': '# Synthetic\n' }, { 'CLAUDE.md': '# Synthetic\n' }, { '.agents/skills/synthetic/SKILL.md': '# Synthetic\n' }, pkg('@modelcontextprotocol/server'), pkg('@convex-dev/agent')])
    assert.ok(asked(files, 'agent_trust'), json(files));
  for (const files of [{}, pkg('next'), pkg('agents')]) assert.ok(!asked(files, 'agent_trust'), json(files));
});

test('an area with nothing settled says so in --context and names what is being tried', t => {
  const dir = scratch(t, { 'package.json': { dependencies: { next: '^16.0.0' } } });
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'bin/eng.mjs'), 'scan', '--context', ...args], { cwd: dir, encoding: 'utf8' }).stdout;
  assert.match(run(), /^ {2}security\/edge_and_abuse: .*\n {4}no default yet; experimental: unknown-path-shield, swarm-resilience$/m);
  const entry = JSON.parse(run('--json')).questions.find(q => q.area === 'edge_and_abuse');
  assert.deepEqual([entry.defaults, entry.proven, entry.experimental], [[], [], ['unknown-path-shield', 'swarm-resilience']]);
});
