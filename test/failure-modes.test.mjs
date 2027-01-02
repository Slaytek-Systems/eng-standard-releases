// The failure-mode registry, standard/failure-modes.json: its shape, its covered_by references into the three graphs,
// and `eng catalogue --failures`. Every fixture is synthetic; nothing here touches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadCatalogue, loadFailureModes, parseFailureModes, findOption } from '../lib/catalogue.mjs';
import { engIn } from './support/eng-cli.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const ENG = path.join(ROOT, 'bin/eng.mjs');
const CATALOGUE = loadCatalogue();
const eng = (...args) => engIn(CATALOGUE)(ROOT, ...args);

const SEEDED = ['pattern-copying-debt', 'defensive-slop', 'vacuous-checks', 'test-bloat', 'runner-masking', 'redundant-ci-work', 'ambient-authority',
  'suppression-rot', 'stale-docs', 'unbounded-context', 'unreviewed-ref-gets-privilege', 'poisoned-ci-cache',
  'hidden-agent-instructions', 'compromised-dependency', 'vendor-default-widens-exposure'];

test('the registry loads, seeds the fifteen failure modes, and every covered_by id is a default or proven option', () => {
  const { version, failure_modes: modes } = loadFailureModes(CATALOGUE);
  assert.equal(version, 1);
  assert.deepEqual(modes.map(m => m.id), SEEDED);
  for (const mode of modes) {
    assert.deepEqual(Object.keys(mode), ['id', 'failure', 'sensor', 'guide', 'covered_by', 'sources', 'verified_on'], mode.id);
    for (const id of mode.covered_by) {
      const found = findOption(CATALOGUE, id);
      assert.ok(found, `${mode.id}: ${id} resolves`);
      assert.ok(['default', 'proven'].includes(found.option.state), `${mode.id}: ${id} is ${found.option.state}`);
    }
    for (const url of mode.sources) assert.match(url, /^https:\/\//, `${mode.id}: ${url}`);
  }
});

const entry = (fields = {}) => ({ id: 'synthetic-mode', failure: 'A synthetic failure.', sensor: 'A synthetic check.',
  guide: 'A synthetic rule.', covered_by: ['verification/prose/short-agents-md'], sources: ['https://example.com/a'],
  verified_on: '2026-12-11', ...fields });
const registry = (...entries) => ({ version: 1, failure_modes: entries });

test('the validator refuses each malformed field, an unknown option or one that is not default or proven, and a repeat', () => {
  assert.doesNotThrow(() => parseFailureModes(registry(entry()), CATALOGUE));
  const refuses = (raw, pattern) => assert.throws(() => parseFailureModes(raw, CATALOGUE), pattern);
  refuses({ version: 2, failure_modes: [entry()] }, /version is not 1/);
  refuses(registry(), /failure_modes is not a non-empty list/);
  refuses(registry(entry({ extra: 'x' })), /failure_modes\[0\]\.extra is not one of/);
  refuses(registry(entry({ id: 'Not_Kebab' })), /\.id is not a kebab-case id/);
  refuses(registry(entry(), entry()), /\.id synthetic-mode is not unique/);
  refuses(registry(entry({ failure: 'two\nlines' })), /\.failure is not one line of text/);
  refuses(registry(entry({ sensor: 'a b' })), /\.sensor is not one line of text/);
  refuses(registry(entry({ guide: '' })), /\.guide is not one line of text/);
  refuses(registry(entry({ covered_by: [] })), /\.covered_by is not a non-empty list/);
  refuses(registry(entry({ covered_by: ['verification/prose/no-such-option'] })), /no <domain>\/<area>\/<option> in the catalogue/);
  refuses(registry(entry({ covered_by: ['verification/prose'] })), /no <domain>\/<area>\/<option> in the catalogue/);
  refuses(registry(entry({ covered_by: ['verification/codebase/rune-literals'] })), /rune-literals, which is rejected/);
  refuses(registry(entry({ covered_by: ['verification/verification/tear'] })), /tear, which is experimental, not default or proven/);
  refuses(registry(entry({ covered_by: ['verification/test_policy/full-coverage-floor'] })), /full-coverage-floor, which is superseded/);
  refuses(registry(entry({ covered_by: ['verification/prose/short-agents-md', 'verification/prose/short-agents-md'] })), /repeats an option/);
  refuses(registry(entry({ sources: [] })), /\.sources is not a non-empty list of https URLs/);
  refuses(registry(entry({ sources: ['http://example.com/'] })), /\.sources is not a non-empty list of https URLs/);
  refuses(registry(entry({ sources: ['https://example.com/a', 'https://example.com/a'] })), /\.sources repeats a URL/);
  refuses(registry(entry({ verified_on: '2026-02-30' })), /\.verified_on is not a YYYY-MM-DD date/);
  refuses({ ...registry(entry()), unexpected: true }, /unexpected is not version or failure_modes/);
  refuses(registry(entry({ failure: 'one\u0085two' })), /\.failure is not one line of text/);
  for (const url of ['https:///', 'https://?', 'https://#', 'https:example.com', 'https://exa mple.com/'])
    refuses(registry(entry({ sources: [url] })), /\.sources is not a non-empty list of https URLs/);
  assert.doesNotThrow(() => parseFailureModes(registry(entry({ verified_on: '0099-12-11' })), CATALOGUE), 'a four-digit year below 100 is a real date');
});

test('eng catalogue --failures prints the registry, --json as {version, failure_modes}, and refuses --summary or a target', () => {
  const text = spawnSync(process.execPath, [ENG, 'catalogue', '--failures'], { encoding: 'utf8' });
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^eng catalogue: 15 failure modes\.$/m);
  for (const id of SEEDED) assert.match(text.stdout, new RegExp(`^  ${id}: `, 'm'));
  const testBloat = loadFailureModes(CATALOGUE).failure_modes.find(m => m.id === 'test-bloat');
  assert.ok(text.stdout.includes(['', `  test-bloat: ${testBloat.failure}`, `    sensor: ${testBloat.sensor}`, `    guide: ${testBloat.guide}`,
    `    covered_by: ${testBloat.covered_by.join(', ')}`, `    sources: ${testBloat.sources.join(', ')}`, `    verified_on: ${testBloat.verified_on}`, ''].join('\n')),
    'one entry prints as its full six-line block');
  assert.match(text.stdout, /^    covered_by: verification\/test_policy\/keep-bar-test-delta$/m);
  const json = eng('catalogue', '--failures', '--json');
  assert.equal(json.status, 0, json.stderr);
  const doc = JSON.parse(json.stdout);
  assert.deepEqual(Object.keys(doc), ['version', 'failure_modes']);
  assert.deepEqual(doc, loadFailureModes(CATALOGUE));
  for (const args of [['--failures', '--summary'], ['--failures', 'stack'], ['--failures', 'verification/prose/short-agents-md']]) {
    const bad = eng('catalogue', ...args);
    assert.equal(bad.status, 2, args.join(' '));
    assert.match(bad.stderr, /--failures/);
  }
  assert.match(eng('--help').stdout, /catalogue --failures \[--json\]/);
});

test('plain eng catalogue prints no failure mode', () => {
  const plain = eng('catalogue');
  assert.equal(plain.status, 0, plain.stderr);
  assert.doesNotMatch(plain.stdout, /^eng catalogue: \d+ failure modes|^  pattern-copying-debt: |^    covered_by: /m);
  assert.match(plain.stdout, /^eng catalogue: \d+ areas in 3 domains\.$/m);
});
