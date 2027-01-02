// The catalogue's store: standard/signals.txt says which area files to open, so a command reads the areas it needs and
// not the whole catalogue. The law is that reading less never changes an answer: each scan and lookup through the store
// equals the one over the whole loaded catalogue. The scale test counts the files and bytes read, never milliseconds.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DOMAINS, advisoryRows, catalogueFor, gainRows, linesFrom, loadCatalogue, openStore, selectAreas, signalsText } from '../lib/catalogue.mjs';
import { RETIRED_AREAS, internals, scan, summary } from '../lib/scan.mjs';
import { FIXTURES, TRACK_A } from '../evals/fixtures.mjs';
import { memfs } from './support/memfs.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname), STANDARD = path.join(ROOT, 'standard');
const CATALOGUE = loadCatalogue(), STORE = openStore();
const json = JSON.stringify;
// One repo scanned with a source, every block on and with --context: pointers for all, --rethink, and a clock that makes rechecks due.
const run = (files, source) => {
  const io = memfs({ '/repo': { dir: true }, ...Object.fromEntries(Object.entries(files).map(([name, text]) => [`/repo/${name}`, text])) });
  const result = scan('/repo', source, io, true, '/home/none', '2030-01-01', true, true);
  return { result, text: [summary(result, '/repo'), summary({ ...result, context: undefined }, '/repo', true)] };
};
const same = (files, name) => assert.deepEqual(run(files, STORE), run(files, CATALOGUE), name);
const config = decisions => ({ 'eng.config.yml': json({ decisions }) });

test('a scan through the store equals a scan over the whole catalogue: the eval fixtures and every recorded area', () => {
  const repos = [...Object.entries(FIXTURES), ...Object.entries(TRACK_A).map(([id, entry]) => [`${id}, recorded`, { ...FIXTURES[id], ...entry.clean }])]
    .filter(([, files]) => Object.values(files).every(text => typeof text === 'string'));
  assert.ok(repos.length >= 5);
  for (const [name, files] of repos) same(files, name);
  same({}, 'an empty repo');
  for (const area of CATALOGUE.areas) {
    const stamp = { reason: 'synthetic', reviewed_on: '2026-01-01' };
    for (const record of [{ choice: 'not-applicable', ...stamp }, { choice: 'outside-catalogue', using: 'SyntheticTool', ...stamp }, { choice: 'no-such-option', ...stamp }, {}, 'text',
      ...area.options.map(option => ({ choice: option.id, ...stamp })), { choices: area.options.map(option => option.id), ...stamp }])
      same(config({ [area.id]: record }), `${area.id} ${json(record)}`);
  }
});

test('a scan through the store equals one over the whole catalogue: retired keys, old shapes, hostile keys and detected tools', () => {
  for (const key of [...Object.keys(RETIRED_AREAS), 'runners', 'no_such_area', '__proto__', 'constructor', 'area:data', 'data\tx', '../../package', '']) {
    for (const record of [{ choice: 'not-applicable', reason: 'synthetic' }, { choice: 'outside-catalogue', using: 'x', reason: 'synthetic' }, { choice: 'electron' }])
      same({ 'eng.config.yml': `{"decisions":{${json(key)}:${json(record)}}}` }, `${key} ${json(record)}`);
    same({ 'eng.config.yml': `{"stack":{"defaults":{${json(key)}:"pnpm"}}}` }, `old shape ${key}`);
  }
  // Every dependency name a detector reads, alone and all at once, and each folder marker.
  const names = source => [...new Set(internals.DETECTORS.filter(([, , from]) => from === source).flatMap(([, , , matchers]) => matchers.filter(m => typeof m === 'string')))];
  const deps = names('deps');
  assert.ok(deps.length >= 20);
  const manifest = list => ({ 'package.json': json({ name: 'synthetic', dependencies: Object.fromEntries(list.map(name => [name, '1.0.0'])) }) });
  for (const name of deps) same(manifest([name]), name);
  same(manifest(deps), 'every dependency');
  for (const dir of names('dirs')) same({ [`${dir.replace(/\/$/, '')}/x.txt`]: 'x' }, dir);
  for (const file of ['.changeset/config.json', '.github/workflows/release.yml', '.sops.yaml', '.env.schema', 'railway.json', 'convex.json', 'pyproject.toml', 'Gemfile'])
    same({ [file]: file.endsWith('.json') ? '{}' : '' }, file);
});

test('a scan through the store equals one over the whole catalogue for every package an advisory or a gain names', () => {
  const rows = [...advisoryRows(CATALOGUE), ...gainRows(CATALOGUE)];
  assert.ok(rows.length >= 10);
  for (const row of rows) for (const version of [row.ranges?.[0].introduced ?? '0.0.1', '9999.0.0']) {
    const files = { 'package.json': json({ name: 'synthetic', dependencies: { [row.package]: version } }),
      'package-lock.json': json({ lockfileVersion: 3, packages: { [`node_modules/${row.package}`]: { version } } }) };
    same(files, `${row.package} ${version}`);
    if (row.ranges && version !== '9999.0.0') assert.ok(run(files, STORE).result.advisories.affected.some(entry => entry.id === row.id), row.id);
  }
});

test('a lookup opens only the areas it names, and equals the same lookup over the whole catalogue', () => {
  // verification is a domain as well as an area, and the bare word means the domain.
  for (const { domain, id } of CATALOGUE.areas) for (const target of [...(DOMAINS.includes(id) ? [] : [id]), `${domain}/${id}`, `${domain}/${id}/any`]) {
    const found = catalogueFor([target]);
    assert.deepEqual(found.areas, CATALOGUE.areas.filter(area => area.id === id), target);
    assert.deepEqual(found.domains[domain].areas[id], CATALOGUE.domains[domain].areas[id]);
  }
  // Areas come in catalogue order, once each, whatever order they are named in.
  const named = ['security/supply_chain', 'data', 'stack/data', 'language'];
  assert.deepEqual(catalogueFor(named).areas, selectAreas(CATALOGUE, named));
  // A domain, no target and a name the catalogue lacks read it all, so a refusal can list every area.
  for (const targets of [[], ['stack'], ['data', 'nope'], ['delivery/data'], ['stack/'], ['__proto__'], ['../../package']])
    assert.equal(catalogueFor(targets).areas.length, CATALOGUE.areas.length, json(targets));
});

test('signals.txt is sorted ASCII that names each area once, and binary search finds what a linear read finds', () => {
  const text = fs.readFileSync(path.join(STANDARD, 'signals.txt'), 'utf8');
  assert.equal(text, signalsText(CATALOGUE), 'run node scripts/schemas.mjs --write');
  assert.doesNotMatch(text, /[^\x09\x0a\x20-\x7e]/);
  const lines = text.slice(0, -1).split('\n');
  assert.deepEqual(lines, [...lines].sort());
  // An area id is unique across domains: a record names an area by its bare id.
  assert.equal(new Set(CATALOGUE.areas.map(area => area.id)).size, CATALOGUE.areas.length);
  for (const prefix of ['', 'a', 'area:', 'area:data\t', 'area:data', 'asked\t', 'gain:', 'zzz', '#', ' ', ...lines, ...lines.map(line => `${line}x`), ...lines.map(line => line.slice(0, 9))])
    assert.deepEqual(linesFrom(text, prefix), lines.filter(line => line.startsWith(prefix)), json(prefix));
  assert.deepEqual(linesFrom('', 'a'), []);
});

// What eng scan asks every repo. Each one is an area file every scan reads and a question every new repo answers, so a
// new area is optional: true unless every repo must answer it, and adding one here is a decision of its own.
const ASKED = `
  delivery/ci_gate delivery/ci_runners delivery/delivery_roles delivery/environments delivery/observability
  delivery/pre_prod_gates delivery/reversibility delivery/review_triage delivery/upstream_brain security/app_and_ci
  security/supply_chain stack/auth
  stack/backend stack/business_logic stack/data stack/database stack/email stack/hosting stack/language
  stack/package_manager stack/secrets stack/system_of_record stack/web_ui verification/boundaries
  verification/check verification/codebase verification/data_shape verification/errors verification/human_review
  verification/prose verification/static_analysis verification/test_policy
  verification/verification
`.trim().split(/\s+/);
test('the areas every repo is asked about are a pinned list', () => {
  assert.deepEqual(CATALOGUE.areas.filter(area => !area.optional).map(area => `${area.domain}/${area.id}`).sort(), ASKED);
  assert.deepEqual([...STORE.asked()].sort(), ASKED.map(name => name.split('/')[1]).sort());
});

// A store in memory: this catalogue, plus optional synthetic areas up to `size`, each with a package of its own.
function bigStore(size) {
  const extra = Array.from({ length: size - CATALOGUE.areas.length }, (_, i) => ({ domain: 'stack', id: `synthetic_${i}`, question: 'Which synthetic tool?', optional: true,
    options: [{ id: 'tool', name: 'Tool', state: 'default', when: 'A synthetic repo.', why: 'Synthetic.', pointers: { docs: 'https://example.com/' },
      gains: [{ package: `synthetic-${i}`, since: '2.0.0', gain: 'A synthetic gain.', source: 'https://example.com/' }] }] }));
  const files = Object.fromEntries(CATALOGUE.areas.map(({ domain, id }) => [`/s/${domain}/${id}.json`, fs.readFileSync(path.join(STANDARD, domain, `${id}.json`))]));
  for (const { domain, id, ...node } of extra) files[`/s/${domain}/${id}.json`] = json({ version: 1, domain, area: id, ...node });
  files['/s/signals.txt'] = signalsText({ areas: [...CATALOGUE.areas, ...extra] });
  const io = memfs(files), read = [];
  return { read, text: files['/s/signals.txt'], open: () => openStore('/s', { readFileSync: (file, encoding) => { const data = io.readFileSync(file, encoding); read.push([file, data.length]); return data; } }) };
}

test('at 10,000 areas a scan and a lookup open the same area files as today, and a search takes a handful of steps', () => {
  const repo = { 'package.json': json({ name: 'synthetic', dependencies: { convex: '1.0.0', '@opentui/core': '0.1.0' } }), ...config({ olap: { choice: 'not-applicable', reason: 'synthetic' } }) };
  const small = bigStore(CATALOGUE.areas.length), big = bigStore(10000);
  const now = run(repo, small.open()), then = run(repo, big.open());
  assert.deepEqual(then, now, 'areas the repo does not need change nothing it reads');
  const areas = store => store.read.filter(([file]) => file.endsWith('.json'));
  assert.deepEqual(areas(big), areas(small), 'the same files, and the same bytes of them');
  assert.ok(areas(big).length < CATALOGUE.areas.length && areas(big).length >= ASKED.length, `${areas(big).length} area files`);
  assert.equal(big.read.filter(([file]) => file.endsWith('signals.txt')).length, 1);
  big.read.length = 0;
  assert.equal(big.open().select(['synthetic_9000']).areas.length, 1);
  assert.deepEqual(big.read.map(([file]) => file), ['/s/signals.txt', '/s/stack/synthetic_9000.json']);
  const lines = big.text.split('\n').length, most = Math.ceil(Math.log2(big.text.length)) + 2;
  assert.ok(lines > 19000);
  for (const key of ['area:synthetic_9000\t', 'gain:synthetic-1\t', 'area:data\t', 'area:none\t', 'zzz']) {
    let steps = 0;
    linesFrom(big.text, key, () => { steps++; });
    assert.ok(steps <= most, `${key}: ${steps} steps for ${lines} lines`);
  }
});

test('eng catalogue never loads the yaml package; eng scan always does, so an install without it fails and never reads eng.config.yml as empty', () => {
  const loads = args => {
    const code = `import { createRequire } from 'node:module'; import { main } from ${json(path.join(ROOT, 'lib/cli.mjs'))}; import { memfs } from ${json(path.join(ROOT, 'test/support/memfs.mjs'))};
      const status = main(${json(args)}, { cwd: '/repo', home: '/home/none', io: memfs({ '/repo': { dir: true } }), out() {}, err(text) { console.error(text); } });
      console.log(status, Object.keys(createRequire(import.meta.url).cache).some(file => /[\\\\/]node_modules[\\\\/]yaml[\\\\/]/.test(file)));`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  for (const args of [['catalogue'], ['catalogue', 'stack/data'], ['catalogue', '--failures']]) assert.equal(loads(args), '0 false', args.join(' '));
  assert.equal(loads(['scan']), '0 true');
});
