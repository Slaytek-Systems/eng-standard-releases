// eng scan --context and eng catalogue --guide and --traps: one scan gives a reviewer the repo and the picks that fit
// it, and each why, contract and trap is one lookup away. applies_to keeps a repo from being asked about tools for
// languages it does not show.
import test from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../lib/cli.mjs';
import { SETTLED, loadCatalogue } from '../lib/catalogue.mjs';
import { languages, collectFacts } from '../lib/scan.mjs';
import { FIXTURES } from '../evals/fixtures.mjs';
import { SCENARIOS } from '../evals/scenarios.mjs';
import { memfs } from './support/memfs.mjs';

const CATALOGUE = loadCatalogue();
const json = JSON.stringify;
const disk = files => memfs({ '/repo': { dir: true }, ...Object.fromEntries(Object.entries(files).map(([name, text]) => [`/repo/${name}`, typeof text === 'string' ? text : JSON.stringify(text)])) });
function eng(files, ...argv) {
  const out = [], err = [];
  const code = main(argv, { cwd: '/repo', home: '/home/none', now: new Date(2027, 0, 2), io: disk(files), out: text => out.push(text), err: text => err.push(text) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const ok = (files, ...argv) => { const r = eng(files, ...argv); assert.equal(r.code, 0, r.err); return r.out; };
const optionsFor = language => CATALOGUE.areas.flatMap(area => area.options.filter(option => option.applies_to?.includes(language)).map(option => option.id));
const BLOOD = { 'package.blood': 'pub let package = Package { name: "synthetic" }\n', 'src/main.blood': 'pub fn main() -> u8 { 0 }\n' };

test('a pure Blood repo is asked nothing about JS or Effect, and its errors area is settled by the language', () => {
  const report = JSON.parse(ok(BLOOD, 'scan', '--json'));
  assert.deepEqual(languages(collectFacts('/repo', disk(BLOOD))), ['blood']);
  const offered = report.questions.flatMap(q => q.options.map(option => option.id));
  for (const language of ['js', 'python', 'rust']) assert.deepEqual(offered.filter(id => optionsFor(language).includes(id)), [], `no ${language} option`);
  const asked = report.questions.map(q => q.area);
  for (const id of ['errors', 'boundaries', 'data_shape', 'package_manager', 'backend', 'data']) assert.ok(!asked.includes(id), `${id} is not asked`);
  for (const id of ['language', 'prose', 'ci_gate', 'supply_chain', 'app_and_ci']) assert.ok(asked.includes(id), `${id} is asked`);
  assert.deepEqual(report.native.map(entry => `${entry.domain}/${entry.area} ${entry.language}`), ['verification/errors blood']);
  const text = ok(BLOOD, 'scan', '--context');
  assert.match(text, /; blood yes;/);
  assert.match(text, /^native: 1 /m);
  assert.match(text, /^ {2}stack\/language: .*files: package\.blood/m);
  assert.doesNotMatch(text, /\beffect-|\bvp-check|\bpnpm-|TypeScript|JS\/TS/);
  // A record for the area is the repo's own answer, and a JS project beside the Blood one brings the JS questions back.
  const recorded = { ...BLOOD, 'eng.config.yml': json({ decisions: { errors: { choice: 'not-applicable', reason: 'synthetic' } } }) };
  assert.equal(JSON.parse(ok(recorded, 'scan', '--json')).native, undefined);
  const mixed = JSON.parse(ok({ ...BLOOD, 'package.json': json({ dependencies: { effect: '4.0.0' } }) }, 'scan', '--json'));
  assert.equal(mixed.native, undefined);
  assert.ok(mixed.questions.some(q => q.area === 'errors'));
});

test('applies_to: a repo in another language is offered no option for a language it does not show; an empty repo and a JS repo are asked as before', () => {
  for (const [files, own] of [[{ 'Cargo.toml': '[package]\nname = "x"\n' }, 'rust'], [{ 'go.mod': 'module example.test/x\n' }, 'go'], [{ 'pyproject.toml': '[project]\nname = "x"\ndependencies = ["flask"]\n' }, 'python']]) {
    const offered = JSON.parse(ok(files, 'scan', '--json')).questions.flatMap(q => q.options.map(option => option.id));
    for (const language of ['js', 'python', 'rust', 'blood'].filter(name => name !== own)) assert.deepEqual(offered.filter(id => optionsFor(language).includes(id)), [], `${own}: no ${language} option`);
  }
  const always = CATALOGUE.areas.filter(area => !area.optional).map(area => area.id);
  for (const files of [{}, { 'package.json': json({ dependencies: { react: '19.0.0' } }) }]) {
    const { questions } = JSON.parse(ok(files, 'scan', '--json'));
    assert.deepEqual(questions.map(q => q.area), always);
    for (const q of questions) assert.equal(q.options.length, CATALOGUE.areas.find(area => area.id === q.area).options.length);
  }
  // What the files show or the record names is never hidden.
  const shown = JSON.parse(ok({ 'Cargo.toml': '', 'eng.config.yml': json({ decisions: { errors: { choice: 'effect-tagged-errors' } } }) }, 'scan', '--json'));
  assert.ok(shown.questions.some(q => q.area === 'errors'));
});

test('eng scan --context: each undecided area with its fitting defaults and their when, leverage and the trap lookup, under 20,480 bytes', () => {
  for (const [name, files] of [['empty', {}], ...Object.entries(FIXTURES)]) {
    const text = ok(files, 'scan', '--context');
    assert.ok(Buffer.byteLength(text) <= 20_480, `${name}: ${Buffer.byteLength(text)} bytes`);
    const plain = JSON.parse(ok(files, 'scan', '--json', '--leverage')), view = JSON.parse(ok(files, 'scan', '--context', '--json'));
    assert.deepEqual(view.questions.map(q => [q.domain, q.area, q.kind, q.note]), plain.questions.map(q => [q.domain, q.area, q.kind, q.note]), `${name}: the same questions`);
    for (const key of ['advisories', 'leverage', 'experimental', 'superseded', 'outside_catalogue', 'recheck_due', 'carried_over']) assert.deepEqual(view[key], plain[key], `${name}: ${key}`);
    const { leverage: { workflow_leads: leads, gains } } = plain;
    for (const gain of gains) assert.ok(text.includes(`  ${gain.package} `), `${name}: the ${gain.package} gain needs no second scan`);
    // A count always prints, so none found never reads as not checked.
    assert.match(text, new RegExp(`^leverage: ${leads.length} workflow leads, ${gains.length} upgrade gains\\.`, 'm'), name);
    assert.equal(ok(files, 'scan', '--context', '--leverage'), text, '--leverage adds nothing, since the leads are in');
    for (const q of view.questions.filter(entry => entry.defaults)) {
      const area = CATALOGUE.areas.find(entry => entry.id === q.area);
      for (const pick of q.defaults) {
        assert.ok(SETTLED.has(area.options.find(option => option.id === pick.id).state));
        assert.ok(text.includes(`    ${pick.id} [${pick.state}]: ${pick.when}`), `${name}: ${pick.id}`);
      }
    }
    // The command it prints for traps runs as printed.
    const command = /^traps: eng (catalogue --traps --here)$/m.exec(text)?.[1];
    assert.equal(Boolean(command), view.traps.length > 0);
    const bare = ok(files, 'catalogue', '--traps', '--here');
    if (!command) assert.match(bare, /^eng catalogue --traps --here: 0 options\.\nno tool this repo's files or record show has a trap/, `${name}: a repo with nothing to warn of says so`);
    if (command) {
      assert.equal(bare, ok(files, 'catalogue', ...view.traps, '--traps', '--here'), `${name}: with no target, --here covers every tool in traps`);
      const shown = JSON.parse(ok(files, ...command.split(' '), '--json'));
      assert.equal(shown.options.length + shown.left_out.options.length, view.traps.length, `${name}: every option is shown or named as left out`);
    }
    assert.doesNotMatch(text, /^ {4}(?:why|how|contract|guide): /m);
  }
});

test('eng catalogue --guide and --traps: each prints its own half, for named options and for an area\'s picks', () => {
  const all = CATALOGUE.areas.filter(area => area.options.length).map(area => `${area.domain}/${area.id}`);
  const guides = JSON.parse(ok({}, 'catalogue', ...all, '--guide', '--json')).options, traps = JSON.parse(ok({}, 'catalogue', ...all, '--traps', '--json')).options;
  const settled = CATALOGUE.areas.flatMap(area => area.options.filter(option => SETTLED.has(option.state)).map(option => ({ at: `${area.domain}/${area.id}/${option.id}`, option })));
  const at = entry => `${entry.domain}/${entry.area}/${entry.id}`;
  // An area with nothing settled gives its experimental options instead of an empty answer.
  const trying = CATALOGUE.areas.filter(area => !area.options.some(option => SETTLED.has(option.state)))
    .flatMap(area => area.options.filter(option => option.state === 'experimental').map(option => `${area.domain}/${area.id}/${option.id}`));
  assert.ok(trying.includes('security/edge_and_abuse/swarm-resilience') && trying.includes('design/creative_tools/bleed'));
  assert.deepEqual(guides.map(at).sort(), [...settled.map(entry => entry.at), ...trying].sort());
  assert.deepEqual(traps.map(at).sort(), [...settled.filter(({ option }) => option.how?.traps.length || option.advisories?.length).map(entry => entry.at), ...trying].sort());
  for (const { at: target, option } of settled) {
    const guide = ok({}, 'catalogue', target, '--guide'), trap = ok({}, 'catalogue', target, '--traps');
    for (const text of option.how?.traps ?? []) assert.ok(trap.includes(text) && !guide.includes(text), target);
    for (const text of [option.why, option.how?.contract, option.how?.guide].filter(Boolean)) assert.ok(guide.includes(text) && !trap.includes(text), target);
    for (const row of option.advisories ?? []) assert.ok(trap.includes(`  advisory: ${row.id} `) && !guide.includes(`  advisory: ${row.id} `), target);
  }
  // Several options in one call, each once, in any state when named in full; one with nothing to warn of says so.
  const two = ok({}, 'catalogue', 'stack/secrets/varlock', 'stack/data/zero', 'stack/secrets/varlock', '--traps');
  assert.match(two, /^eng catalogue --traps: 2 options\.$/m);
  assert.match(two, /^stack\/data\/zero \[experimental\]\n {2}experimental — check --guide for caveats \(no structured traps yet\)$/m);
  assert.match(ok({}, 'catalogue', 'security/supply_chain/trivy', '--traps'), /^security\/supply_chain\/trivy \[rejected\]\n {2}no trap or advisory in this release$/m);
});

// 0.73.0: an area lookup once printed "0 options." and exit 0 for an area whose options are all experimental.
test('an area lookup accounts for every option of each area it was given: shown, without a trap, or named as left out', () => {
  for (const area of CATALOGUE.areas.filter(entry => entry.options.length)) {
    const target = `${area.domain}/${area.id}`, ids = area.options.map(option => option.id).sort();
    for (const flags of [['--guide'], ['--traps'], ['--guide', '--traps']]) {
      const doc = JSON.parse(ok({}, 'catalogue', target, ...flags, '--json')), text = ok({}, 'catalogue', target, ...flags);
      assert.deepEqual([...doc.options, ...(doc.no_traps ?? []), ...doc.omitted].map(entry => entry.id).sort(), ids, `${target} ${flags}`);
      for (const id of ids) assert.ok(text.includes(`${target}/${id}`), `${target}/${id} ${flags}`);
    }
  }
  const mixed = ok({}, 'catalogue', 'stack/secrets/varlock', 'design/creative_tools', '--guide');
  assert.match(mixed, /^eng catalogue --guide: 4 options\.$/m);
  assert.doesNotMatch(ok({}, 'catalogue', 'stack/secrets/varlock', '--traps'), /not shown/, 'an option lookup leaves nothing out');
});

test('--guide and --traps together print what the two calls print, in either order', () => {
  const targets = ['stack/secrets/varlock', 'security/edge_and_abuse'];
  const both = ok({}, 'catalogue', ...targets, '--guide', '--traps');
  assert.equal(ok({}, 'catalogue', '--traps', ...targets, '--guide'), both);
  assert.match(both, /^eng catalogue --guide --traps: 3 options\.$/m);
  for (const flag of ['--guide', '--traps']) for (const line of ok({}, 'catalogue', ...targets, flag).split('\n').slice(1).filter(text => !text.includes('experimental —'))) assert.ok(both.includes(line), line.slice(0, 80));
  const doc = JSON.parse(ok({}, 'catalogue', ...targets, '--guide', '--traps', '--json')).options;
  assert.ok(doc[0].why && doc.every(entry => Array.isArray(entry.traps) && Array.isArray(entry.advisories)));
});

test('--context says what its advisories cover at zero, names outside-catalogue areas on one line, and never prints a runner expression', () => {
  const outside = { using: 'SyntheticKit', choice: 'outside-catalogue' };
  const repo = { 'package.json': { name: 'synthetic' },
    'eng.config.yml': { decisions: { web_ui: { ...outside, reason: 'a long synthetic reason', reviewed_on: '2020-01-01' }, hosting: { ...outside, reason: 'another long synthetic reason' } } },
    '.github/workflows/ci.yml': { on: 'push', jobs: { a: { 'runs-on': "${{ github.ref == 'refs/heads/main' && 'big' || 'small' }}", steps: [] }, b: { 'runs-on': '${{ matrix.os }}', steps: [] }, c: { 'runs-on': 'ubuntu-latest', steps: [] } } } };
  const view = ok(repo, 'scan', '--context'), plain = ok(repo, 'scan');
  assert.match(view, /^advisories: 0 affected \(curated subset; run osv-scanner for full lockfile CVEs; not counted in questions\)\.$/m);
  assert.doesNotMatch(plain, /^advisories:/m);
  assert.match(view, /^outside-catalogue: 2 \(reasons: eng scan\): stack\/web_ui, stack\/hosting\.$/m);
  assert.ok(view.includes('(a long synthetic reason)') && !view.includes('another long synthetic reason'), 'only the one due for review prints its reason');
  assert.ok(plain.includes('(a long synthetic reason)') && plain.includes('(another long synthetic reason)'));
  for (const text of [view, plain]) assert.ok(text.includes('ci.yml [dynamic, ubuntu-latest] on push') && !text.includes('${{'));
});

test('usage: --guide and --traps need an area or option, take no domain and go with no other mode; --context stands apart from --all-pointers and --rethink', () => {
  for (const argv of [['catalogue', '--guide'], ['catalogue', '--traps', '--json'], ['catalogue', 'stack', '--guide'], ['catalogue', 'verification', '--traps'], ['catalogue', 'stack/data', '--guide', '--traps', '--areas'], ['catalogue', '--guide', '--traps'], ['catalogue', 'stack', '--guide', '--traps'],
    ['catalogue', 'stack/data', '--traps', '--summary'], ['catalogue', 'stack/data/none', '--traps'], ['catalogue', 'stack/none', '--guide'], ['scan', '--context', '--rethink'], ['scan', '--all-pointers', '--context']]) {
    const r = eng({}, ...argv);
    assert.deepEqual([r.code, r.out], [2, ''], argv.join(' '));
  }
});

test('a Track A run passes its trap check by a full lookup or --traps naming the option or its area, never by a guide, a search, help or a failed call', () => {
  const check = Object.fromEntries(SCENARIOS.find(s => s.id === 'single-convex-app-tool-traps').checks)['looked-up-varlock'];
  const ran = (args, status = 0) => check({ engCalls: [{ args, status }] });
  for (const args of ['catalogue stack/secrets/varlock', 'catalogue stack/secrets/varlock --json', 'catalogue stack/data stack/secrets/varlock --traps', 'catalogue --traps secrets', 'catalogue stack/secrets --json --traps', 'catalogue stack/secrets --guide --traps', 'catalogue stack/secrets/varlock --traps --here', 'catalogue --traps --here']) assert.equal(ran(args), true, args);
  const printed = ok(FIXTURES['single-convex-app-tool-traps'], 'catalogue', '--traps', '--here');
  for (const id of ['stack/secrets/varlock', 'verification/verification/e2e-runner', 'stack/data/convex']) assert.ok(printed.includes(`\n${id} [`), `${id} is in what a bare --here prints`);
  for (const args of ['catalogue stack/secrets/varlock --guide', 'catalogue --find varlock', 'catalogue stack/secrets/varlock --help', 'catalogue stack/secrets/varlock --traps -h', 'catalogue stack/data --traps', 'catalogue stack/data --traps --here', 'catalogue --here', 'scan --context']) assert.equal(ran(args), false, args);
  assert.equal(ran('catalogue stack/secrets/varlock --traps', 2), false);
});
