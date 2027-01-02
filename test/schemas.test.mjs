// The JSON Schemas in schemas/ against the catalogue they describe: built from it byte for byte, met by every standard
// file, refusing what the loader refuses, and judging an eng.config.yml record the way eng scan does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { DOMAINS, DOMAIN_FILE, FILES, FAILURES_FILE, loadCatalogue, parseDomain, parseFailureModes, readDomain } from '../lib/catalogue.mjs';
import { collectFacts, questions } from '../lib/scan.mjs';
import { ANNOTATIONS, KEYWORDS, SCHEMA_DIR, buildSchemas, main, validate } from '../scripts/schemas.mjs';

const CATALOGUE = loadCatalogue();
const TMP = [];
after(() => { for (const dir of TMP) fs.rmSync(dir, { recursive: true, force: true }); });
const scratch = () => { const dir = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-schemas-')); TMP.push(dir); return dir; };
const schema = name => JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, name), 'utf8'));
const AREA = schema('standard-area.schema.json');
const DOMAIN = schema('standard-domain.schema.json');
const FAILURES = schema('failure-modes.schema.json');
const CONFIG = schema('eng-config.schema.json');
const jsonOf = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const clone = value => JSON.parse(JSON.stringify(value));

test('schemas/ is exactly what the catalogue builds: no stale and no extra file', () => {
  const built = buildSchemas(CATALOGUE);
  assert.deepEqual(fs.readdirSync(SCHEMA_DIR).sort(), Object.keys(built).sort());
  for (const [name, text] of Object.entries(built)) assert.equal(fs.readFileSync(path.join(SCHEMA_DIR, name), 'utf8'), text, `${name}: run node scripts/schemas.mjs --write`);
  const lines = [];
  assert.equal(main(['--check'], { log: l => lines.push(l), error: l => lines.push(l) }), 0);
  assert.deepEqual(lines, ['schemas: in step with the catalogue']);
  assert.equal(main([], { log: () => {}, error: () => {} }), 2, 'no mode is a usage error');
});

test('the checker reads a boolean schema and a boolean branch as draft-07 does', () => {
  assert.notDeepEqual(validate({ if: false, else: false }, 0), [], 'a failing if selects else');
  assert.notDeepEqual(validate({ if: true, then: false }, 0), []);
  assert.deepEqual(validate({ if: false, then: false }, 0), [], 'a failing if never applies then');
  assert.notDeepEqual(validate({ not: true }, 0), []);
  assert.deepEqual(validate({ not: false }, 0), []);
  assert.notDeepEqual(validate({ items: false }, [1]), []);
  assert.notDeepEqual(validate({ additionalProperties: false }, { a: 1 }), []);
  assert.notDeepEqual(validate({ propertyNames: false }, { a: 1 }), []);
});

test('a day in a schema is a real calendar day, leap years included, exactly as the loader and eng scan read one', () => {
  const real = text => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (!m) return false;
    const d = new Date(0);
    d.setUTCFullYear(+m[1], +m[2] - 1, +m[3]);
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  };
  const day = AREA.definitions.day;
  assert.deepEqual(day, CONFIG.definitions.day);
  assert.deepEqual(day, FAILURES.definitions.day);
  const pad = (n, w) => String(n).padStart(w, '0');
  const samples = ['2026-02-30', '2026-04-31', '2026-13-01', '2026-00-10', '2026-1-01', ' 2026-01-01', '2026-01-01T00:00'];
  for (const year of [0, 4, 100, 400, 1900, 1996, 2000, 2023, 2024, 2025, 2026, 2100, 2400, 9999])
    for (let month = 0; month <= 13; month++) for (let date = 0; date <= 32; date++) samples.push(`${pad(year, 4)}-${pad(month, 2)}-${pad(date, 2)}`);
  for (const text of samples) assert.equal(validate(day, text).length === 0, real(text), text);
});

test('a schema holds ids, states, epochs and the checklist flag, never catalogue prose', () => {
  // A Class A edit rewrites an option's text: no schema may move with it.
  const edited = clone(CATALOGUE);
  for (const area of edited.areas) {
    area.question = 'Rewritten?';
    for (const option of area.options) for (const key of ['name', 'when', 'why', 'recheck_when', 'migrate_when']) if (option[key]) option[key] = 'Rewritten.';
  }
  assert.deepEqual(buildSchemas(edited), buildSchemas(CATALOGUE));
});

test('every schema uses only the keywords the checker reads, and every $ref resolves', () => {
  const SCHEMA_VALUED = ['items', 'additionalProperties', 'propertyNames', 'not', 'if', 'then', 'else'];
  for (const name of fs.readdirSync(SCHEMA_DIR)) {
    const root = schema(name);
    const walk = (node, at) => {
      if (typeof node === 'boolean') return;
      assert.ok(node && typeof node === 'object' && !Array.isArray(node), `${name} ${at}: a schema`);
      for (const key of Object.keys(node)) assert.ok(KEYWORDS.includes(key) || ANNOTATIONS.includes(key), `${name} ${at}: unsupported keyword ${key}`);
      if (node.$ref) assert.ok(root.definitions?.[node.$ref.replace('#/definitions/', '')], `${name} ${at}: ${node.$ref} resolves`);
      for (const key of SCHEMA_VALUED) if (node[key] !== undefined) walk(node[key], `${at}/${key}`);
      for (const key of ['allOf', 'anyOf', 'oneOf']) (node[key] ?? []).forEach((sub, i) => walk(sub, `${at}/${key}/${i}`));
      for (const key of ['properties', 'definitions']) for (const [k, sub] of Object.entries(node[key] ?? {})) walk(sub, `${at}/${key}/${k}`);
    };
    walk(root, '#');
    assert.equal(root.$schema, 'http://json-schema.org/draft-07/schema#', name);
  }
});

test('every standard file names its schema on its first line and meets it', () => {
  const files = [[FAILURES_FILE, '../schemas/failure-modes.schema.json', FAILURES]];
  for (const domain of DOMAINS)
    for (const name of fs.readdirSync(FILES[domain]))
      files.push(name === DOMAIN_FILE ? [path.join(FILES[domain], name), '../../schemas/standard-domain.schema.json', DOMAIN]
        : [path.join(FILES[domain], name), '../../schemas/standard-area.schema.json', AREA]);
  assert.equal(files.length, 1 + DOMAINS.length + CATALOGUE.areas.length);
  for (const [file, ref, rules] of files) {
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).$schema, ref, file);
    assert.ok(fs.existsSync(path.resolve(path.dirname(file), ref)), `${file}: the schema it names exists`);
    assert.deepEqual(validate(rules, jsonOf(file)), [], file);
  }
});

// An area file broken one way, the schema's verdict, and whether the loader refuses it too (the rest are pinned by
// test/standard-graph.test.mjs, which reads every option's fields).
const BROKEN_AREAS = [
  ['an unknown state', a => { a.options[0].state = 'preferred'; }, true],
  ['no pointers', a => { delete a.options[0].pointers; }, true],
  ['an empty pointers map', a => { a.options[0].pointers = {}; }, true],
  ['a pointer key outside the five', a => { a.options[0].pointers.blog = 'https://example.com/'; }, true],
  ['a plain-http pointer', a => { a.options[0].pointers.docs = 'http://example.com/'; }, true],
  ['an empty pointer list', a => { a.options[0].pointers.docs = []; }, true],
  ['an option with no why', a => { delete a.options[0].why; }, false],
  ['an option with an unknown field', a => { a.options[0].notes = 'x'; }, false],
  ['an option id that is not kebab-case', a => { a.options[0].id = 'Not_Kebab'; }, false],
  ['a how with a web link', a => { a.options[0].how = { contract: 'See https://example.com/ for it.', traps: ['One.'], verified_on: '2026-12-01' }; }, true],
  ['a how with no traps', a => { a.options[0].how = { contract: 'One line.', verified_on: '2026-12-01' }; }, true],
  ['a how field outside the four', a => { a.options[0].how = { contract: 'One line.', traps: ['One.'], verified_on: '2026-12-01', docs: 'x' }; }, true],
  ['an applies entry from a version with no fixed one', a => { a.options[0].how = { contract: 'One line.', traps: ['One.'], applies: [{ trap: 'One', to: [{ package: 'x', introduced: '1.0.0' }] }], verified_on: '2026-12-01' }; }, true],
  ['a two-line how contract', a => { a.options[0].how = { contract: 'Two\nlines.', traps: ['One.'], verified_on: '2026-12-01' }; }, true],
  ['epoch 2 with no shifts', a => { a.epoch = 2; delete a.shifts; }, true],
  ['shifts at epoch 1', a => { a.epoch = 1; a.shifts = [{ release: '0.40.0', note: 'One line.' }]; }, true],
  ['a shift in a patch release', a => { a.epoch = 2; a.shifts = [{ release: '0.40.1', note: 'One line.' }]; }, true],
  ['multi that is not a boolean', a => { a.multi = 'yes'; }, true],
  ['optional that is not a boolean', a => { a.optional = 1; }, true],
  ['a blank question', a => { a.question = ' '; }, true],
  ['no options', a => { a.options = []; }, false],
];

test('the area schema refuses each broken area file, as the loader does where the loader checks it', () => {
  const file = path.join(FILES.stack, 'data.json');
  const original = jsonOf(file);
  assert.deepEqual(validate(AREA, original), []);
  for (const [name, breakIt, loaderRefuses] of BROKEN_AREAS) {
    const doc = clone(original);
    breakIt(doc);
    assert.notDeepEqual(validate(AREA, doc), [], `the schema refuses ${name}`);
    const { version, domain, area, ...node } = doc;
    const load = () => parseDomain({ version, domain, areas: { [area]: node } }, domain);
    if (loaderRefuses) assert.throws(load, undefined, `the loader refuses ${name}`);
  }
  for (const [name, change] of [['version 2', d => { d.version = 2; }], ['an unknown domain', d => { d.domain = 'ops'; }],
    ['an area id that is not snake_case', d => { d.area = 'Data-Store'; }], ['an extra top-level key', d => { d.areas = {}; }]]) {
    const doc = clone(original);
    change(doc);
    assert.notDeepEqual(validate(AREA, doc), [], `the schema refuses ${name}`);
  }
});

test('a domain folder loads only when _domain.json lists exactly its area files, each naming its own domain and area', () => {
  const copy = () => { const dir = path.join(scratch(), 'stack'); fs.cpSync(FILES.stack, dir, { recursive: true }); return dir; };
  assert.deepEqual(readDomain(copy(), 'stack'), readDomain(FILES.stack, 'stack'));
  const refuses = (edit, pattern) => { const dir = copy(); edit(dir); assert.throws(() => readDomain(dir, 'stack'), pattern); };
  refuses(dir => fs.writeFileSync(path.join(dir, 'extra.json'), '{}\n'), /extra\.json: it is not an area file listed in _domain\.json/);
  refuses(dir => fs.writeFileSync(path.join(dir, 'notes.txt'), 'x'), /notes\.txt: it is not an area file listed/);
  refuses(dir => fs.renameSync(path.join(dir, 'olap.json'), path.join(dir, 'olap.yml')), /olap\.yml: it is not an area file/);
  refuses(dir => fs.rmSync(path.join(dir, 'crons.json')), /it lists crons, but stack\/crons\.json is missing/);
  const edit = (name, from, to) => dir => {
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    assert.ok(text.includes(from), `${name} holds ${from}`);
    fs.writeFileSync(path.join(dir, name), text.replace(from, to));
  };
  refuses(edit('data.json', '"area": "data"', '"area": "database"'), /stack\/data\.json: area is not data/);
  refuses(edit('data.json', '"domain": "stack"', '"domain": "delivery"'), /stack\/data\.json: domain is not stack/);
  refuses(edit('data.json', '"version": 1', '"version": 2'), /stack\/data\.json: version is not 1/);
  refuses(edit(DOMAIN_FILE, '"olap",', '"olap", "olap",'), /areas lists olap twice/);
  refuses(edit(DOMAIN_FILE, '"domain": "stack",', '"domain": "stack", "note": "x",'), /note is not version, domain or areas/);
  refuses(edit('data.json', '"question":', '"question": " ", "question_was":'), /stack\.areas\.data\.question is not one line of text/);
  // The listed order is the order every listing prints.
  const dir = copy();
  const listing = fs.readFileSync(path.join(dir, DOMAIN_FILE), 'utf8');
  fs.writeFileSync(path.join(dir, DOMAIN_FILE), listing.replace('"language",', '').replace('"research_tools"', '"research_tools", "language"'));
  assert.equal(Object.keys(readDomain(dir, 'stack').areas).at(-1), 'language');
  for (const doc of [{ version: 1, domain: 'stack', areas: [] }, { version: 1, domain: 'stack', areas: ['a', 'a'] }, { version: 1, domain: 'ops', areas: ['a'] }])
    assert.notDeepEqual(validate(DOMAIN, doc), [], JSON.stringify(doc));
});

test('the failure-mode schema refuses an entry the loader refuses: an unknown or rejected cover, a bad source or field', () => {
  const original = jsonOf(FAILURES_FILE);
  assert.deepEqual(validate(FAILURES, original), []);
  const rejected = CATALOGUE.areas.flatMap(a => a.options.filter(o => o.state === 'rejected').map(o => `${a.domain}/${a.id}/${o.id}`))[0];
  assert.ok(rejected, 'the catalogue holds a rejected option');
  for (const [name, breakIt] of [
    ['an unknown cover', d => { d.failure_modes[0].covered_by = ['stack/data/no-such-option']; }],
    ['a rejected cover', d => { d.failure_modes[0].covered_by = [rejected]; }],
    ['a repeated cover', d => { d.failure_modes[0].covered_by = [d.failure_modes[0].covered_by[0], d.failure_modes[0].covered_by[0]]; }],
    ['a plain-http source', d => { d.failure_modes[0].sources = ['http://example.com/']; }],
    ['an unknown field', d => { d.failure_modes[0].notes = 'x'; }],
    ['a two-line guide', d => { d.failure_modes[0].guide = 'Two\nlines.'; }],
    ['no entries', d => { d.failure_modes = []; }],
  ]) {
    const doc = clone(original);
    breakIt(doc);
    assert.notDeepEqual(validate(FAILURES, doc), [], `the schema refuses ${name}`);
    assert.throws(() => parseFailureModes(doc, CATALOGUE), undefined, `the loader refuses ${name}`);
  }
});

// eng scan's questions for a config, in a scratch repo holding that eng.config.yml and the folders the layout options
// record, so a layout record agrees with its repo.
const raisedFor = decisions => {
  const dir = scratch();
  for (const folder of ['apps/web', 'packages/backend', 'packages/domain']) fs.mkdirSync(path.join(dir, folder), { recursive: true });
  fs.writeFileSync(path.join(dir, 'eng.config.yml'), YAML.stringify({ decisions }));
  return questions(CATALOGUE, collectFacts(dir));
};
const stamped = (area, record) => ({ ...record, reason: 'A synthetic reason.', reviewed_epoch: area.epoch, reviewed_on: '2026-12-01' });
const live = area => area.options.filter(o => o.state !== 'rejected').map(o => o.id);

test('every record the schema accepts, eng scan reads as settled: each live option, not-applicable and outside-catalogue', () => {
  const most = Math.max(...CATALOGUE.areas.map(area => live(area).length));
  const configs = [];
  // Round k records each area's k-th live option, so every option is recorded once; a checklist area also records all.
  for (let k = 0; k < most; k++) configs.push(Object.fromEntries(CATALOGUE.areas.map(area => [area.id, stamped(area, { choice: live(area)[k % live(area).length] })])));
  configs.push(Object.fromEntries(CATALOGUE.areas.filter(area => area.multi).map(area => [area.id, stamped(area, { choices: live(area) })])));
  configs.push(Object.fromEntries(CATALOGUE.areas.map(area => [area.id, stamped(area, { choice: 'not-applicable' })])));
  configs.push(Object.fromEntries(CATALOGUE.areas.map(area => [area.id, stamped(area, { choice: 'outside-catalogue', using: 'SyntheticTool 2' })])));
  // A key eng scan does not read is the repo's own note: settled, and the schema accepts it.
  configs.push(Object.fromEntries(CATALOGUE.areas.map(area => [area.id, { ...stamped(area, { choice: live(area)[0] }), notes: 'kept for the team' }])));
  for (const decisions of configs) {
    assert.deepEqual(validate(CONFIG, { eng: { version: '0.58.0' }, project: { commands: { test: 'npm test' } }, decisions }), []);
    const recorded = new Set(Object.keys(decisions));
    const raised = raisedFor(decisions).filter(q => recorded.has(q.area));
    assert.deepEqual(raised.map(q => `${q.area}: ${q.kind} ${q.note ?? ''}`), [], 'scan raises nothing about a settled record');
  }
});

test('every record eng scan calls drift or leaves open, the schema refuses too', () => {
  const single = CATALOGUE.areas.find(area => !area.multi && area.epoch === 1);
  const checklist = CATALOGUE.areas.find(area => area.multi);
  const shifted = CATALOGUE.areas.find(area => area.epoch > 1);
  const withRejected = CATALOGUE.areas.find(area => area.options.some(o => o.state === 'rejected'));
  const rejectedId = withRejected.options.find(o => o.state === 'rejected').id;
  const cases = [
    ['an unknown area', 'no_such_area', { choice: 'x', reason: 'r' }],
    ['an unknown option', single.id, stamped(single, { choice: 'no-such-option' })],
    ['a rejected option', withRejected.id, stamped(withRejected, { choice: rejectedId })],
    ['choices on a single-pick area', single.id, stamped(single, { choices: [live(single)[0]] })],
    ['choices listing not-applicable', checklist.id, stamped(checklist, { choices: [live(checklist)[0], 'not-applicable'] })],
    ['both choice and choices', checklist.id, stamped(checklist, { choice: live(checklist)[0], choices: [live(checklist)[0]] })],
    ['an empty choices list', checklist.id, stamped(checklist, { choices: [] })],
    ['a repeated choice', checklist.id, stamped(checklist, { choices: [live(checklist)[0], live(checklist)[0]] })],
    ['outside-catalogue with no using', single.id, stamped(single, { choice: 'outside-catalogue' })],
    ['no reason', single.id, { choice: live(single)[0] }],
    ['a blank reason', single.id, { ...stamped(single, { choice: live(single)[0] }), reason: '  ' }],
    ['a reviewed_epoch ahead of the area', shifted.id, { ...stamped(shifted, { choice: live(shifted)[0] }), reviewed_epoch: shifted.epoch + 1 }],
    ['a reviewed_on that is no date', single.id, { ...stamped(single, { choice: live(single)[0] }), reviewed_on: 'last week' }],
    ['choices beside choice in a single-pick area', single.id, { ...stamped(single, { choice: live(single)[0] }), choices: [live(single)[0]] }],
    ['a reviewed_on that is no calendar day', single.id, { ...stamped(single, { choice: live(single)[0] }), reviewed_on: '2026-02-30' }],
    ['a reviewed_epoch of 0', single.id, { ...stamped(single, { choice: live(single)[0] }), reviewed_epoch: 0 }],
    ['a bare string record', single.id, live(single)[0]],
    ['a retired area key', 'native_terminal', { choice: 'rune', reason: 'r' }],
  ];
  for (const [name, area, record] of cases) {
    const decisions = { [area]: record };
    assert.notDeepEqual(validate(CONFIG, { decisions }), [], `the schema refuses ${name}`);
    assert.ok(raisedFor(decisions).some(q => q.area === area || q.note?.includes(`decisions.${area}`)), `eng scan raises a question for ${name}`);
  }
});

test('a retired area key is refused but for a split key\'s not-applicable, and its description says where it went', () => {
  const { native_terminal: split, state_machines: folded } = CONFIG.properties.decisions.properties;
  assert.match(split.description, /0\.65\.0 split it into stack\/mobile, stack\/desktop, stack\/terminal_ui/);
  assert.match(folded.description, /0\.60\.0 folded it into verification\/codebase/);
  assert.deepEqual(folded.not, {});
  // The one record under a retired key eng scan reads as settled on its own.
  const decisions = { native_terminal: { choice: 'not-applicable', reason: 'A synthetic reason.' } };
  assert.deepEqual(validate(CONFIG, { decisions }), []);
  assert.deepEqual(raisedFor(decisions).filter(q => q.retired), []);
  for (const record of [{ choice: 'not-applicable' }, { choice: 'outside-catalogue', using: 'SyntheticKit', reason: 'r' }, { choice: 'not-applicable', choices: ['rune'], reason: 'r' }]) {
    assert.notDeepEqual(validate(CONFIG, { decisions: { native_terminal: record } }), []);
    assert.equal(raisedFor({ native_terminal: record }).filter(q => q.retired).length, 1);
  }
});

test('a dropped area key accepts any record, and its description says to delete it', () => {
  const { install_shape: dropped } = CONFIG.properties.decisions.properties;
  assert.match(dropped.description, /0\.69\.0 dropped it.*delete this key/);
  for (const record of [{ choice: 'one-standard-machine-tool', reason: 'r' }, { choice: 'not-applicable', reason: 'r' }, { choice: 'x' }, 'x'])
    assert.deepEqual(validate(CONFIG, { decisions: { install_shape: record } }), []);
});
