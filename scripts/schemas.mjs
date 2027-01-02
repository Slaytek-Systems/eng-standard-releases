#!/usr/bin/env node
// The JSON Schemas in schemas/, built from the catalogue and the loader's rules, so an editor (through the
// `$schema` key atop each standard file) and an agent see a wrong field as they type:
//   standard-domain.schema.json   a domain's standard/<domain>/_domain.json, which lists its areas in order
//   standard-area.schema.json     one area, standard/<domain>/<area>.json
//   failure-modes.schema.json     standard/failure-modes.json; covered_by names a live option
//   eng-config.schema.json        a repo's eng.config.yml: each decisions.<area> names a live option of that area
// A schema holds ids, states, epochs and the checklist flag, never catalogue prose, so editing an option's text (Class
// A) never changes one. lib/catalogue.mjs stays the authority: a few rules span files (an area file's name and folder,
// the shift count an epoch needs, real calendar days), and those only the loader checks.
// It also builds standard/signals.txt, which tells eng the area files to open (signalsText), and keeps the standard files
// in one JSON form, two-space indented with a final newline, so a diff shows only what changed.
//   node scripts/schemas.mjs --write   rewrite schemas/, standard/signals.txt and the standard files' form
//   node scripts/schemas.mjs --check   exit 1 when any of them differs from what the catalogue builds
// validate() is the small JSON Schema (draft-07) checker the tests use; KEYWORDS lists all it understands, and the
// tests refuse a schema that uses any other keyword, so no rule is silently skipped. Node stdlib only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADVISORY_ID, AREA_ID, DOMAINS, FULL_VERSION, GAIN_LENGTH, LANGUAGES, NPM_NAME, RELEASE_VERSION, SETTLED, SETTLED_PACKAGES, SEVERITIES, SHIFT_SCOPES, SIGNALS_FILE, STATE_ORDER, loadCatalogue, signalsText } from '../lib/catalogue.mjs';
import { DROPPED_KEYS, RETIRED_AREAS, SHAPES, SPLIT_KEYS, SPLIT_PICKS } from '../lib/scan.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SCHEMA_DIR = path.join(ROOT, 'schemas');
const DRAFT = 'http://json-schema.org/draft-07/schema#';

// The same text rules as the loader: text holds a non-space character; a line also holds no line break.
const TEXT = { type: 'string', pattern: '\\S' };
const LINE = { type: 'string', pattern: '^[^\\r\\n\\u0085\\u2028\\u2029]*\\S[^\\r\\n\\u0085\\u2028\\u2029]*$' };
// A real YYYY-MM-DD calendar day, leap years included, as the loader and eng scan read one.
const DAY = {
  type: 'string',
  pattern: '^(?:\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|02-(?:0[1-9]|1\\d|2[0-8]))'
    + '|(?:\\d{2}(?:0[48]|[2468][048]|[13579][26])|(?:[02468][048]|[13579][26])00)-02-29)$',
  description: 'A real YYYY-MM-DD calendar day.',
};
const HTTPS = { type: 'string', pattern: '^https://[^\\s/?#]+[^\\s]*$' };
const NO_LINK = { not: { type: 'string', pattern: '[hH][tT][tT][pP][sS]?://' } };
// The pointer keys an option may use, each one https URL or a list of them; and the fields an option and its how hold.
export const POINTER_KEYS = ['docs', 'llms_txt', 'skill', 'tooling', 'muse'];
export const OPTION_FIELDS = ['id', 'name', 'state', 'when', 'applies_to', 'why', 'how', 'advisories', 'gains', 'signal', 'pointers', 'recheck_when', 'migrate_when', 'superseded_by'];
const OUTSIDE = 'outside-catalogue';
const NOT_APPLICABLE = 'not-applicable';

function domainSchema() {
  return {
    $schema: DRAFT,
    title: 'eng-standard domain',
    description: 'standard/<domain>/_domain.json: the domain, and its areas in the order every listing prints them. Each area is the file <area>.json beside this one.',
    type: 'object',
    additionalProperties: false,
    required: ['version', 'domain', 'areas'],
    properties: {
      $schema: { type: 'string' },
      version: { const: 1 },
      domain: { enum: DOMAINS },
      areas: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string', pattern: AREA_ID.source } },
    },
  };
}

function areaSchema() {
  const version = { type: 'string', pattern: FULL_VERSION.source };
  const how = {
    type: 'object',
    description: 'Upstream-first wiring guidance: the contract, the version-anchored traps and the day both were checked. Web links belong in pointers.',
    additionalProperties: false,
    required: ['contract', 'traps', 'verified_on'],
    properties: {
      guide: { allOf: [{ $ref: '#/definitions/line' }, NO_LINK] },
      contract: { allOf: [{ $ref: '#/definitions/line' }, NO_LINK] },
      traps: { type: 'array', minItems: 1, items: { allOf: [{ $ref: '#/definitions/line' }, NO_LINK] } },
      applies: {
        type: 'array',
        minItems: 1,
        description: 'What a trap is about, so eng catalogue --traps --here can leave it out where the repo installs none of it. A trap with no entry always prints.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['trap', 'to'],
          properties: {
            trap: { allOf: [{ $ref: '#/definitions/line' }], description: 'Words found in exactly one trap of this option.' },
            to: {
              type: 'array',
              minItems: 1,
              description: 'Any one of: an advisory row of this option, or a package, in every version or from introduced up to, not including, fixed.',
              items: { anyOf: [
                { type: 'object', additionalProperties: false, required: ['advisory'], properties: { advisory: { type: 'string', pattern: ADVISORY_ID.source } } },
                { type: 'object', additionalProperties: false, required: ['package'], properties: { package: { type: 'string', pattern: NPM_NAME.source }, fixed: version } },
                { type: 'object', additionalProperties: false, required: ['package', 'introduced', 'fixed'], properties: { package: { type: 'string', pattern: NPM_NAME.source }, introduced: version, fixed: version } },
              ] },
            },
          },
        },
      },
      verified_on: { $ref: '#/definitions/day' },
    },
  };
  const advisories = {
    type: 'array',
    minItems: 1,
    description: 'The published advisories eng scan compares with the versions a repo\'s lockfiles resolve. The way to stay safe belongs in how.traps.',
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'package', 'severity', 'ranges', 'condition'],
      properties: {
        id: { type: 'string', pattern: ADVISORY_ID.source },
        package: { type: 'string', pattern: NPM_NAME.source, description: 'The npm package the advisory affects.' },
        severity: { enum: SEVERITIES },
        ranges: {
          type: 'array',
          minItems: 1,
          description: 'Each affected range: from introduced up to, not including, fixed.',
          items: { type: 'object', additionalProperties: false, required: ['introduced', 'fixed'], properties: { introduced: version, fixed: version } },
        },
        condition: { allOf: [{ $ref: '#/definitions/line' }], description: 'When a repo on an affected version is exposed.' },
      },
    },
  };
  const gains = {
    type: 'array',
    minItems: 1,
    description: 'Step changes a vendor states for one release of a package; eng scan --leverage names a repo that resolves an older one.',
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['package', 'since', 'gain', 'source'],
      properties: {
        package: { type: 'string', pattern: NPM_NAME.source, description: 'The npm package a manifest declares.' },
        since: { ...version, description: 'The first full version with the gain.' },
        gain: { type: 'string', pattern: `^(?=.*\\S)[^\\r\\n\\u0085\\u2028\\u2029]{1,${GAIN_LENGTH}}$`, description: `What the vendor says changed, in one line of at most ${GAIN_LENGTH} characters.` },
        source: { allOf: [{ $ref: '#/definitions/https' }], description: 'The vendor\'s own release note or docs.' },
      },
    },
  };
  const urls = { anyOf: [{ $ref: '#/definitions/https' }, { type: 'array', minItems: 1, items: { $ref: '#/definitions/https' } }] };
  const option = {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'name', 'state', 'when', 'why', 'signal', 'pointers', 'recheck_when'],
    properties: {
      id: { type: 'string', pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$' },
      name: { $ref: '#/definitions/text' },
      state: { enum: STATE_ORDER },
      when: { $ref: '#/definitions/text' },
      applies_to: { type: 'array', minItems: 1, uniqueItems: true, items: { enum: LANGUAGES }, description: 'The languages this option is for; without it, any repo.' },
      why: { $ref: '#/definitions/text' },
      how,
      advisories,
      gains,
      signal: {
        type: 'object',
        description: 'Where the evidence for this option came from.',
        required: ['source'],
        properties: { source: { $ref: '#/definitions/text' } },
        additionalProperties: { type: 'string', pattern: '^nd[0-9a-z]+$' },
      },
      pointers: { type: 'object', minProperties: 1, propertyNames: { enum: POINTER_KEYS }, additionalProperties: urls },
      recheck_when: { $ref: '#/definitions/text' },
      migrate_when: { $ref: '#/definitions/text', description: 'When to migrate off this option; only a rejected option has one.' },
      superseded_by: {
        type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string', pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$' },
        description: 'The default or proven options in this area that superseded this one; only a superseded option has it.',
      },
    },
    // A superseded option names what superseded it, only a default or proven option carries how or gains, and only
    // a rejected option says when to migrate off it.
    allOf: [
      { if: { properties: { state: { const: 'superseded' } } }, then: { required: ['superseded_by'] }, else: { not: { required: ['superseded_by'] } } },
      { if: { properties: { state: { enum: ['default', 'proven'] } } }, then: true, else: { not: { anyOf: [{ required: ['how'] }, { required: ['gains'] }] } } },
      { if: { properties: { state: { const: 'rejected' } } }, then: true, else: { not: { required: ['migrate_when'] } } },
    ],
  };
  const shift = {
    type: 'object',
    additionalProperties: false,
    required: ['release', 'note'],
    properties: {
      release: { type: 'string', pattern: '^\\d+\\.\\d+\\.0$', description: 'The X.Y.0 minor release that made the shift.' },
      note: { $ref: '#/definitions/line' },
      wakes: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'The option ids, outside-catalogue or not-applicable records this shift wakes.' },
      applies_to: { enum: SHIFT_SCOPES, description: 'The repo this shift concerns: eng scan wakes no record for it where the files show none.' },
      settled_by: {
        type: 'object',
        additionalProperties: false,
        required: ['package', 'at_least'],
        description: 'A package version that settles this shift: eng scan wakes no record whose lockfile, else every declared spec, already holds it.',
        properties: {
          package: { enum: SETTLED_PACKAGES, description: 'A package eng scan reads the declared and locked versions of.' },
          at_least: { type: 'string', pattern: RELEASE_VERSION.source },
        },
      },
    },
  };
  return {
    $schema: DRAFT,
    title: 'eng-standard area',
    description: 'standard/<domain>/<area>.json: one question and its options. The file name is the area id, and _domain.json beside it lists it.',
    type: 'object',
    additionalProperties: false,
    required: ['version', 'domain', 'area', 'question', 'options'],
    properties: {
      $schema: { type: 'string' },
      version: { const: 1 },
      domain: { enum: DOMAINS },
      area: { type: 'string', pattern: AREA_ID.source },
      question: { $ref: '#/definitions/text' },
      multi: { type: 'boolean', description: 'A checklist area: a repo records every option it runs as choices: [...].' },
      optional: { type: 'boolean', description: 'A workload-scoped area: eng scan asks nothing about it until the files or the record show it.' },
      epoch: { type: 'integer', minimum: 1, description: 'The paradigm shifts the area has had, plus 1; shifts lists epoch - 1 of them.' },
      shifts: { type: 'array', minItems: 1, items: shift },
      options: { type: 'array', minItems: 1, items: option },
    },
    // Epoch 1 (or none) has no shifts; a higher epoch has them.
    if: { properties: { epoch: { const: 1 } } },
    then: { not: { required: ['shifts'] } },
    else: { required: ['shifts'] },
    definitions: { text: TEXT, line: LINE, day: DAY, https: HTTPS },
  };
}

// A live option id is any option that is not rejected: a record naming a rejected option is drift. A failure mode is
// covered only by a default or proven option.
const live = area => area.options.filter(option => option.state !== 'rejected').map(option => option.id);
const covering = area => area.options.filter(option => SETTLED.has(option.state)).map(option => option.id);

function failureModesSchema(catalogue) {
  return {
    $schema: DRAFT,
    title: 'eng-standard failure modes',
    description: 'standard/failure-modes.json: the ways coding agents degrade a repo, each with its sensor, prose guide, covering options and sources.',
    type: 'object',
    additionalProperties: false,
    required: ['version', 'failure_modes'],
    properties: {
      $schema: { type: 'string' },
      version: { const: 1 },
      failure_modes: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'failure', 'sensor', 'guide', 'covered_by', 'sources', 'verified_on'],
          properties: {
            id: { type: 'string', pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$' },
            failure: { $ref: '#/definitions/line' },
            sensor: { $ref: '#/definitions/line' },
            guide: { $ref: '#/definitions/line' },
            covered_by: {
              type: 'array', minItems: 1, uniqueItems: true,
              items: { enum: catalogue.areas.flatMap(area => covering(area).map(id => `${area.domain}/${area.id}/${id}`)) },
            },
            sources: { type: 'array', minItems: 1, uniqueItems: true, items: { $ref: '#/definitions/https' } },
            verified_on: { $ref: '#/definitions/day' },
          },
        },
      },
    },
    definitions: { line: LINE, day: DAY, https: HTTPS },
  };
}

// One area's record under decisions: a reason, and one live option id as choice (a checklist area may list several as
// choices instead), or outside-catalogue with what the repo uses, or not-applicable. The review stamps are optional;
// reviewed_epoch is never ahead of the area's epoch. Other keys are the repo's own notes: eng scan ignores them.
function decisionSchema(area) {
  const ids = live(area);
  const record = {
    type: 'object',
    required: ['reason'],
    properties: {
      choice: { enum: [...ids, OUTSIDE, NOT_APPLICABLE] },
      ...(area.multi ? { choices: { type: 'array', minItems: 1, uniqueItems: true, items: { enum: ids } } } : {}),
      reason: { $ref: '#/definitions/text' },
      using: { $ref: '#/definitions/text' },
      reviewed_epoch: { type: 'integer', minimum: 1, maximum: area.epoch },
      reviewed_on: { $ref: '#/definitions/day' },
    },
    if: { properties: { choice: { const: OUTSIDE } }, required: ['choice'] },
    then: { required: ['using'] },
  };
  // A single-pick area has no choices: eng scan reads one there as drift, so the schema refuses it by name while
  // leaving the repo's other keys open.
  return area.multi
    ? { ...record, oneOf: [{ required: ['choice'] }, { required: ['choices'] }] }
    : { ...record, required: ['choice', 'reason'], not: { required: ['choices'] } };
}

function engConfigSchema(catalogue) {
  return {
    $schema: DRAFT,
    title: 'eng.config.yml',
    description: 'A repo\'s record of its engineering-standard decisions, as eng scan reads it: decisions.<area> with a choice and this repo\'s reason.',
    type: 'object',
    properties: {
      eng: { type: 'object', properties: { version: { type: 'string', description: 'Informational, and best left out: eng is a machine tool kept on latest, so this selects no release. eng scan calls a pin 10 or more minor releases behind stale.' } } },
      project: { type: 'object' },
      shape: { enum: SHAPES, description: 'What kind of repo this is (default app). static-site, docs, library-plugin and cli-ops leave the app areas they have no use for silent until the files show one or decisions records one.' },
      decisions: {
        type: 'object',
        description: 'One record per area id, as eng catalogue --areas lists them.',
        additionalProperties: false,
        properties: {
          ...Object.fromEntries(catalogue.areas.map(area => [area.id, { $ref: `#/definitions/${area.id}` }])),
          // eng scan carries a split key's not-applicable over to the areas it became, so that one record is accepted.
          // A dropped key's record is settled whatever it says, so any is accepted.
          ...Object.fromEntries(Object.entries(RETIRED_AREAS).map(([key, moved]) => [key, DROPPED_KEYS.includes(key) ? {
            description: `Retired: ${moved}. Any record here is settled; delete this key.`,
          } : Object.hasOwn(SPLIT_PICKS, key) ? {
            type: 'object',
            required: ['reason'],
            properties: { choice: { enum: [...SPLIT_PICKS[key], NOT_APPLICABLE] }, reason: { $ref: '#/definitions/text' }, reviewed_epoch: { const: 1 }, reviewed_on: { $ref: '#/definitions/day' },
              choices: { type: 'array', minItems: 1, uniqueItems: true, items: { enum: SPLIT_PICKS[key] } } },
            oneOf: [{ required: ['choice'] }, { required: ['choices'] }],
            description: `Retired: ${moved}. Its picks and a not-applicable record still answer them; eng scan reports any other as drift naming what to record instead. Move the record, then delete this key.`,
          } : SPLIT_KEYS.includes(key) ? {
            type: 'object',
            required: ['choice', 'reason'],
            properties: { choice: { const: NOT_APPLICABLE }, reason: { $ref: '#/definitions/text' } },
            not: { required: ['choices'] },
            description: `Retired: ${moved}. A not-applicable record still answers all of them; eng scan reports any other as drift naming what to record instead: record that, then delete this key.`,
          } : {
            not: {},
            description: `Retired: ${moved}. Every record here is refused; eng scan reports it as drift naming what to record instead: record that, then delete this key.`,
          }])),
        },
      },
    },
    definitions: {
      text: TEXT,
      day: DAY,
      ...Object.fromEntries(catalogue.areas.map(area => [area.id, decisionSchema(area)])),
    },
  };
}

// Every schema file by name, as the text it is committed as.
export function buildSchemas(catalogue = loadCatalogue()) {
  const schemas = {
    'standard-domain.schema.json': domainSchema(),
    'standard-area.schema.json': areaSchema(),
    'failure-modes.schema.json': failureModesSchema(catalogue),
    'eng-config.schema.json': engConfigSchema(catalogue),
  };
  return Object.fromEntries(Object.entries(schemas).map(([name, schema]) => [name, `${JSON.stringify(schema, null, 2)}\n`]));
}

// The keywords validate() checks, and the ones that only annotate.
export const KEYWORDS = ['type', 'const', 'enum', 'pattern', 'minLength', 'minimum', 'maximum', 'minItems', 'uniqueItems', 'items',
  'properties', 'required', 'additionalProperties', 'propertyNames', 'minProperties', 'allOf', 'anyOf', 'oneOf', 'not', 'if',
  'then', 'else', '$ref'];
export const ANNOTATIONS = ['$schema', 'title', 'description', 'definitions'];

const typeOf = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const isType = (v, type) => typeOf(v) === type || (type === 'number' && typeof v === 'number');

// The errors a value has against a schema, each `<path>: <what>`; none when it is valid. root resolves #/definitions refs.
export function validate(schema, value, root = schema, at = '') {
  if (schema === true) return [];
  if (schema === false) return [`${at || '/'}: not allowed`];
  const errors = [];
  const where = at || '/';
  for (const key of Object.keys(schema)) if (!KEYWORDS.includes(key) && !ANNOTATIONS.includes(key)) throw new Error(`unsupported keyword ${key} at ${where}`);
  if (schema.$ref) {
    const name = /^#\/definitions\/([^/]+)$/.exec(schema.$ref)?.[1];
    if (!name || !root.definitions?.[name]) throw new Error(`unresolved $ref ${schema.$ref}`);
    errors.push(...validate(root.definitions[name], value, root, at));
  }
  if (schema.type && !isType(value, schema.type)) return [...errors, `${where}: is not ${schema.type}`];
  if ('const' in schema && JSON.stringify(value) !== JSON.stringify(schema.const)) errors.push(`${where}: is not ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some(x => JSON.stringify(x) === JSON.stringify(value))) errors.push(`${where}: ${JSON.stringify(value)} is not one of the allowed values`);
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) errors.push(`${where}: does not match ${schema.pattern}`);
    if (schema.minLength !== undefined && [...value].length < schema.minLength) errors.push(`${where}: is shorter than ${schema.minLength}`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${where}: is below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${where}: is above ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${where}: has fewer than ${schema.minItems} items`);
    if (schema.uniqueItems && new Set(value.map(x => JSON.stringify(x))).size !== value.length) errors.push(`${where}: repeats an item`);
    if ('items' in schema) value.forEach((item, i) => errors.push(...validate(schema.items, item, root, `${at}/${i}`)));
  }
  if (typeOf(value) === 'object') {
    const keys = Object.keys(value);
    for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) errors.push(`${where}: lacks ${key}`);
    if (schema.minProperties !== undefined && keys.length < schema.minProperties) errors.push(`${where}: has fewer than ${schema.minProperties} keys`);
    for (const key of keys) {
      if ('propertyNames' in schema) errors.push(...validate(schema.propertyNames, key, root, `${at}/${key} (name)`));
      if (schema.properties && Object.hasOwn(schema.properties, key)) errors.push(...validate(schema.properties[key], value[key], root, `${at}/${key}`));
      else if (schema.additionalProperties !== undefined) errors.push(...validate(schema.additionalProperties, value[key], root, `${at}/${key}`));
    }
  }
  for (const sub of schema.allOf ?? []) errors.push(...validate(sub, value, root, at));
  if (schema.anyOf && !schema.anyOf.some(sub => !validate(sub, value, root, at).length)) errors.push(`${where}: matches none of anyOf`);
  if (schema.oneOf && schema.oneOf.filter(sub => !validate(sub, value, root, at).length).length !== 1) errors.push(`${where}: does not match exactly one of oneOf`);
  if ('not' in schema && !validate(schema.not, value, root, at).length) errors.push(`${where}: matches what not forbids`);
  // Keyword presence, not truthiness: a boolean false branch is a schema that refuses everything.
  if ('if' in schema) {
    const branch = validate(schema.if, value, root, at).length ? 'else' : 'then';
    if (branch in schema) errors.push(...validate(schema[branch], value, root, at));
  }
  return errors;
}

const STANDARD_DIR = path.join(ROOT, 'standard');
export const canonical = text => `${JSON.stringify(JSON.parse(text), null, 2)}\n`;
// Every generated or formatted file, by its path in the repo, as the text it should hold.
export function buildAll(catalogue = loadCatalogue()) {
  const files = fs.readdirSync(STANDARD_DIR, { recursive: true }).filter(file => file.endsWith('.json')).sort();
  return {
    ...Object.fromEntries(Object.entries(buildSchemas(catalogue)).map(([name, text]) => [`schemas/${name}`, text])),
    [`standard/${SIGNALS_FILE}`]: signalsText(catalogue),
    ...Object.fromEntries(files.map(file => [`standard/${file}`, canonical(fs.readFileSync(path.join(STANDARD_DIR, file), 'utf8'))])),
  };
}

export function main(argv = process.argv.slice(2), out = console) {
  const mode = argv.length === 1 ? argv[0] : null;
  if (!['--write', '--check'].includes(mode)) { out.error('usage: node scripts/schemas.mjs --write | --check'); return 2; }
  const built = buildAll();
  const stale = Object.entries(built).filter(([name, text]) => {
    try { return fs.readFileSync(path.join(ROOT, name), 'utf8') !== text; } catch { return true; }
  }).map(([name]) => name);
  if (mode === '--write') {
    fs.mkdirSync(SCHEMA_DIR, { recursive: true });
    for (const name of stale) fs.writeFileSync(path.join(ROOT, name), built[name]);
    out.log(`schemas: wrote ${stale.length ? stale.join(', ') : 'nothing, all in step'}`);
    return 0;
  }
  const extra = fs.existsSync(SCHEMA_DIR) ? fs.readdirSync(SCHEMA_DIR).filter(name => !Object.hasOwn(built, `schemas/${name}`)) : [];
  if (!stale.length && !extra.length) { out.log('schemas: in step with the catalogue'); return 0; }
  out.error(`schemas: ${[...stale.map(n => `${n} is stale`), ...extra.map(n => `schemas/${n} is not built from the catalogue`)].join('; ')}. Run node scripts/schemas.mjs --write`);
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
