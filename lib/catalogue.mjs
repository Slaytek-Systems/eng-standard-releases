// The standard's data: five domain graphs, one folder each, standard/{stack,verification,delivery,security,design}/. A domain folder
// holds _domain.json, which lists its areas in the order every listing prints them, and one file per area,
// <area>.json. It is external data, so it is validated once here, at that boundary, and the scanner can then trust every
// field. A broken graph is one plain error line built only from text eng controls: the file and a field path, never
// the parser's own text. schemas/*.schema.json state the same shape for editors; test/schemas.test.mjs keeps them in step.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DOMAINS = ['stack', 'verification', 'delivery', 'security', 'design'];
// The five states, in the order every listing prints them (docs/lifecycle.md). default: the pick for its `when`.
// proven: a battle-tested alternative, a valid pick with no nag to move. experimental: promising, not yet proven in this
// stack. superseded: a cold archive of a former default or a beaten tool, kept with what superseded it. rejected: a hard
// no, the only state eng scan asks a repo to migrate off.
export const STATE_ORDER = ['default', 'proven', 'experimental', 'superseded', 'rejected'];
export const STATES = new Set(STATE_ORDER);
// The states a repo can pick and stay settled: --summary prints them, and only they carry how: or cover a failure mode.
export const SETTLED = new Set(['default', 'proven']);
// What an area id, and so an area file's name, may be.
export const AREA_ID = /^[a-z][a-z0-9_]*$/;
// The file in a domain folder that lists its areas, and the keys every area file opens with.
export const DOMAIN_FILE = '_domain.json';
const AREA_HEAD = ['$schema', 'version', 'domain', 'area'];

// The bundled standard, and each domain's folder in it.
const STANDARD = fileURLToPath(new URL('../standard', import.meta.url));
export const FILES = Object.fromEntries(DOMAINS.map(domain => [
  domain,
  path.join(STANDARD, domain),
]));

const isMap = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = v => typeof v === 'string' && v.trim() !== '';
const fail = message => { throw new Error(message); };

const HOW_KEYS = ['guide', 'contract', 'traps', 'applies', 'verified_on'];
const isDay = v => {
  const m = typeof v === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const d = new Date(0);
  d.setUTCFullYear(+m[1], +m[2] - 1, +m[3]); // Date.UTC maps years 0-99 to 1900-1999; setUTCFullYear does not
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};

// how: upstream-first wiring guidance. It stores what memory gets wrong, never a tutorial: the stable contract for
// wiring the option well, the version-anchored traps agents hit even with the docs open, the day both were checked
// against the live release, and optionally the command that fetches the upstream agent guide. Web links live in
// pointers, where the daily drift check watches them, so no how field holds one. applies says which installed packages
// a trap is about, for --traps --here; a trap it does not name always prints.
const isLine = v => isText(v) && !/[\r\n\u0085\u2028\u2029]/.test(v);
function checkHow(at, how, advisories) {
  if (!isMap(how)) fail(`${at} is not a map of guide, contract, traps and verified_on`);
  for (const key of Object.keys(how)) if (!HOW_KEYS.includes(key)) fail(`${at}.${key} is not guide, contract, traps, applies or verified_on`);
  if (!isLine(how.contract)) fail(`${at}.contract is not one line of text`);
  if (!Array.isArray(how.traps) || !how.traps.length || !how.traps.every(isLine)) fail(`${at}.traps is not a non-empty list of text`);
  if (!isDay(how.verified_on)) fail(`${at}.verified_on is not a YYYY-MM-DD date`);
  if (how.guide !== undefined && !isLine(how.guide)) fail(`${at}.guide is not one line of text`);
  for (const text of [how.guide, how.contract, ...how.traps])
    if (typeof text === 'string' && /https?:\/\//i.test(text)) fail(`${at} holds a web link; links belong in pointers`);
  if (how.applies !== undefined) checkApplies(`${at}.applies`, how, advisories);
}
// Each applies entry quotes words only its trap has, so a reworded or reordered trap fails to load rather than hide
// another. to: is what the trap is about, any one of them: an advisory row of this option, or a package, in every version
// or from introduced up to, not including, fixed.
function checkApplies(at, how, advisories = []) {
  if (!Array.isArray(how.applies) || !how.applies.length) fail(`${at} is not a non-empty list`);
  const seen = new Set();
  how.applies.forEach((entry, i) => {
    const where = `${at}[${i}]`;
    if (!isMap(entry) || Object.keys(entry).sort().join() !== 'to,trap') fail(`${where} is not {trap, to}`);
    const about = isLine(entry.trap) ? how.traps.filter(text => text.includes(entry.trap)) : [];
    if (about.length !== 1) fail(`${where}.trap is not words found in exactly one trap`);
    if (seen.has(about[0])) fail(`${where} names a trap a second time`);
    seen.add(about[0]);
    if (!Array.isArray(entry.to) || !entry.to.length) fail(`${where}.to is not a non-empty list`);
    entry.to.forEach((row, j) => {
      const on = `${where}.to[${j}]`, keys = isMap(row) ? Object.keys(row).sort().join() : '';
      if (keys === 'advisory') {
        if (!advisories.some(known => known.id === row.advisory)) fail(`${on}.advisory is not in this option's advisories`);
        return;
      }
      if (!['package', 'fixed,package', 'fixed,introduced,package'].includes(keys)) fail(`${on} is not {advisory}, or {package} with fixed, or with introduced and fixed`);
      if (typeof row.package !== 'string' || !NPM_NAME.test(row.package)) fail(`${on}.package is not an npm package name`);
      if (row.fixed === undefined) return;
      const order = compareVersions(row.introduced ?? row.fixed, row.fixed);
      if (order === null) fail(`${on} does not hold full versions, quoted`);
      if (row.introduced !== undefined && order >= 0) fail(`${on}.introduced is not below fixed`);
    });
  });
}

// One https URL with a host and no whitespace: every pointer and every failure-mode source. Everything that loads the
// graph shares it, so a pointer that is not a URL never loads.
export const isHttps = v => {
  if (typeof v !== 'string' || /\s/.test(v)) return false;
  try { const url = new URL(v); return v.startsWith('https://') && url.protocol === 'https:' && url.hostname !== ''; }
  catch { return false; }
};
export const POINTER_KINDS = ['docs', 'llms_txt', 'skill', 'tooling', 'muse'];

// A full SemVer version (a prerelease allowed, no leading v, no build metadata), and SemVer precedence between two:
// below 0, 0 or above 0, or null when either is not one. A prerelease sits below its release, and its dot-separated
// parts compare as numbers when both are numeric, else as text, a number below text and a shorter list below a longer.
export const FULL_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?$/;
export function compareVersions(a, b) {
  const x = FULL_VERSION.exec(typeof a === 'string' ? a : ''), y = FULL_VERSION.exec(typeof b === 'string' ? b : '');
  if (!x || !y) return null;
  for (let i = 1; i <= 3; i++) if (x[i] !== y[i]) return Number(x[i]) - Number(y[i]);
  if (!x[4] || !y[4]) return x[4] ? -1 : y[4] ? 1 : 0;
  const p = x[4].split('.'), q = y[4].split('.');
  for (let i = 0; i < Math.min(p.length, q.length); i++) {
    if (p[i] === q[i]) continue;
    const pn = /^\d+$/.test(p[i]), qn = /^\d+$/.test(q[i]);
    return pn && qn ? Number(p[i]) - Number(q[i]) : pn ? -1 : qn ? 1 : p[i] < q[i] ? -1 : 1;
  }
  return p.length - q.length;
}

// An option's advisories: the npm package versions a published advisory affects, so eng scan can compare them with what
// a lockfile resolves. Each range holds from introduced up to, not including, fixed; an advisory that hits two release
// lines has two ranges. The prose (how to stay safe) stays in the option's traps.
export const SEVERITIES = ['critical', 'high', 'medium', 'low'];
export const ADVISORY_ID = /^(?:GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}|CVE-\d{4}-\d{4,})$/;
export const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const ADVISORY_KEYS = ['id', 'package', 'severity', 'ranges', 'condition'];
function checkAdvisories(at, rows) {
  if (!Array.isArray(rows) || !rows.length) fail(`${at} is not a non-empty list`);
  const seen = new Set();
  rows.forEach((row, i) => {
    const where = `${at}[${i}]`;
    if (!isMap(row)) fail(`${where} is not a map`);
    for (const key of Object.keys(row)) if (!ADVISORY_KEYS.includes(key)) fail(`${where}.${key} is not one of ${ADVISORY_KEYS.join(', ')}`);
    if (typeof row.id !== 'string' || !ADVISORY_ID.test(row.id)) fail(`${where}.id is not a GHSA or CVE id`);
    if (typeof row.package !== 'string' || !NPM_NAME.test(row.package)) fail(`${where}.package is not an npm package name`);
    if (seen.has(`${row.id} ${row.package}`)) fail(`${where} repeats ${row.id} for ${row.package}`);
    seen.add(`${row.id} ${row.package}`);
    if (!SEVERITIES.includes(row.severity)) fail(`${where}.severity is not ${SEVERITIES.join(', ')}`);
    if (!isText(row.condition) || /[\r\n\u2028\u2029]/.test(row.condition)) fail(`${where}.condition is not one line of text`);
    if (!Array.isArray(row.ranges) || !row.ranges.length) fail(`${where}.ranges is not a non-empty list`);
    row.ranges.forEach((range, j) => {
      if (!isMap(range) || Object.keys(range).sort().join() !== 'fixed,introduced') fail(`${where}.ranges[${j}] is not {introduced, fixed}`);
      const order = compareVersions(range.introduced, range.fixed);
      if (order === null) fail(`${where}.ranges[${j}] does not hold two full versions, quoted`);
      if (order >= 0) fail(`${where}.ranges[${j}].introduced is not below fixed`);
    });
  });
}
// Every advisory row in the catalogue, with the option that holds it.
export const advisoryRows = catalogue => catalogue.areas.flatMap(area => area.options.flatMap(option =>
  (option.advisories ?? []).map(row => ({ ...row, option: `${area.domain}/${area.id}/${option.id}` }))));

// An option's gains: a step change its vendor says one release of an npm package made, so eng scan --leverage can name a
// repo whose lockfile resolves an older one. The figure and the claim are the vendor's, and source is where it says so.
export const GAIN_LENGTH = 160;
const GAIN_KEYS = ['package', 'since', 'gain', 'source'];
function checkGains(at, rows) {
  if (!Array.isArray(rows) || !rows.length) fail(`${at} is not a non-empty list`);
  const seen = new Set();
  rows.forEach((row, i) => {
    const where = `${at}[${i}]`;
    if (!isMap(row)) fail(`${where} is not a map`);
    for (const key of Object.keys(row)) if (!GAIN_KEYS.includes(key)) fail(`${where}.${key} is not one of ${GAIN_KEYS.join(', ')}`);
    if (typeof row.package !== 'string' || !NPM_NAME.test(row.package)) fail(`${where}.package is not an npm package name`);
    if (typeof row.since !== 'string' || !FULL_VERSION.test(row.since)) fail(`${where}.since is not a full version, quoted`);
    if (seen.has(`${row.package} ${row.since}`)) fail(`${where} repeats ${row.package} ${row.since}`);
    seen.add(`${row.package} ${row.since}`);
    if (!isLine(row.gain) || [...row.gain].length > GAIN_LENGTH) fail(`${where}.gain is not one line of at most ${GAIN_LENGTH} characters`);
    if (!isHttps(row.source)) fail(`${where}.source is not an https URL`);
  });
}
// Every gain row in the catalogue, with the option that holds it.
export const gainRows = catalogue => catalogue.areas.flatMap(area => area.options.flatMap(option =>
  (option.gains ?? []).map(row => ({ ...row, option: `${area.domain}/${area.id}/${option.id}` }))));

function checkOption(at, option) {
  if (!isMap(option)) fail(`${at} is not a map`);
  for (const key of ['id', 'name', 'when'])
    if (!isText(option[key])) fail(`${at}.${key} is not one line of text`);
  if (!STATES.has(option.state)) fail(`${at}.state is not ${STATE_ORDER.join(', ')}`);
  if (option.applies_to !== undefined && (!Array.isArray(option.applies_to) || !option.applies_to.length || !option.applies_to.every(language => LANGUAGES.includes(language))
    || new Set(option.applies_to).size !== option.applies_to.length)) fail(`${at}.applies_to is not a list of ${LANGUAGES.join(', ')}, each once`);
  if (option.migrate_when !== undefined && !isText(option.migrate_when))
    fail(`${at}.migrate_when is not one line of text`);
  // migrate is for rejected options alone, so only a rejected option says when to migrate off it.
  if (option.migrate_when !== undefined && option.state !== 'rejected') fail(`${at}.migrate_when is set, but only a rejected option has one`);
  // how: is wiring guidance for an option a repo should run, so only a default or proven option carries it.
  if (option.how !== undefined) {
    if (!SETTLED.has(option.state)) fail(`${at}.how is set, but only a default or proven option has one`);
  }
  if (option.advisories !== undefined) checkAdvisories(`${at}.advisories`, option.advisories);
  if (option.how !== undefined) checkHow(`${at}.how`, option.how, option.advisories);
  // gains: is a reason to upgrade a tool a repo should run, so only a default or proven option carries it.
  if (option.gains !== undefined) {
    if (!SETTLED.has(option.state)) fail(`${at}.gains is set, but only a default or proven option has one`);
    checkGains(`${at}.gains`, option.gains);
  }
  // A superseded option names what superseded it, and only a superseded option does.
  if (option.state === 'superseded' && (!Array.isArray(option.superseded_by) || !option.superseded_by.length
    || !option.superseded_by.every(id => typeof id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))))
    fail(`${at}.superseded_by is not a non-empty list of the option ids that superseded it`);
  if (option.state === 'superseded' && new Set(option.superseded_by).size !== option.superseded_by.length)
    fail(`${at}.superseded_by names an option twice`);
  if (option.state !== 'superseded' && option.superseded_by !== undefined) fail(`${at}.superseded_by is set, but only a superseded option has one`);
  if (!isMap(option.pointers) || !Object.keys(option.pointers).length)
    fail(`${at}.pointers is not a non-empty map`);
  for (const [key, value] of Object.entries(option.pointers)) {
    if (!POINTER_KINDS.includes(key)) fail(`${at}.pointers.${key} is not ${POINTER_KINDS.join(', ')}`);
    const urls = Array.isArray(value) ? value : [value];
    if (!urls.length || !urls.every(isHttps)) fail(`${at}.pointers.${key} is not an https URL or a non-empty list of them`);
  }
}

// The languages an option can be tied to (applies_to): a repo that shows some of them, and none of the option's, has no use for it.
export const LANGUAGES = ['js', 'python', 'rust', 'go', 'blood'];
// The two words a record can hold that name no option: a shift can wake them too.
const RECORD_WORDS = ['outside-catalogue', 'not-applicable'];
export const SHIFT_SCOPES = ['python'];
const SHIFT_KEYS = ['release', 'note', 'wakes', 'applies_to', 'settled_by'];
// The packages a shift can be settled by: eng scan reads their declared and locked versions (settled_by), and a
// release threshold is strict X.Y.Z with no leading zero, as the scanner compares it.
export const SETTLED_PACKAGES = ['convex'];
export const RELEASE_VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const MINOR_RELEASE = /^(\d+)\.(\d+)\.0$/;
const releaseOrder = release => release.split('.').map(Number);
const after = (a, b) => { const [x, y] = [releaseOrder(a), releaseOrder(b)]; return x[0] > y[0] || (x[0] === y[0] && x[1] > y[1]); };

// An area's epoch counts the paradigm shifts it has had: 1 with none, and one shift per step above 1. The list is
// append-only and its length must match, so deleting a shift fails to load instead of quietly lowering the epoch.
function checkEpoch(at, area) {
  if (area.epoch !== undefined && !(Number.isInteger(area.epoch) && area.epoch >= 1)) fail(`${at}.epoch is not a whole number of 1 or more`);
  const epoch = area.epoch ?? 1;
  if (epoch === 1) {
    if (area.shifts !== undefined) fail(`${at}.shifts is set but epoch is 1`);
    return;
  }
  if (!Array.isArray(area.shifts) || area.shifts.length !== epoch - 1) fail(`${at}.shifts is not a list of ${epoch - 1} (epoch - 1) shifts`);
  const ids = new Set([...area.options.map(option => option.id), ...RECORD_WORDS]);
  area.shifts.forEach((shift, i) => {
    const where = `${at}.shifts[${i}]`;
    if (!isMap(shift)) fail(`${where} is not a map`);
    if (typeof shift.release !== 'string' || !MINOR_RELEASE.test(shift.release)) fail(`${where}.release is not an X.Y.0 release`);
    if (i > 0 && !after(shift.release, area.shifts[i - 1].release)) fail(`${where}.release does not come after the shift before it`);
    if (!isText(shift.note) || /[\r\n\u2028\u2029]/.test(shift.note)) fail(`${where}.note is not one line of text`);
    if (shift.wakes !== undefined && (!Array.isArray(shift.wakes) || !shift.wakes.length || !shift.wakes.every(id => ids.has(id))))
      fail(`${where}.wakes is not a list of this area's option ids, outside-catalogue or not-applicable`);
    // applies_to: the repo a shift concerns; eng scan wakes nothing for it elsewhere. Only python so far.
    if (shift.applies_to !== undefined && !SHIFT_SCOPES.includes(shift.applies_to)) fail(`${where}.applies_to is not one of ${SHIFT_SCOPES.join(', ')}`);
    // settled_by: the package version that settles the shift; a repo whose lockfile or declared specs already hold it is
    // not woken.
    if (shift.settled_by !== undefined) {
      const by = shift.settled_by;
      if (!isMap(by) || Object.keys(by).sort().join() !== 'at_least,package' || !SETTLED_PACKAGES.includes(by.package)
        || typeof by.at_least !== 'string' || !RELEASE_VERSION.test(by.at_least))
        fail(`${where}.settled_by is not {package: one of ${SETTLED_PACKAGES.join(', ')}, at_least: X.Y.Z}`);
    }
    const extra = Object.keys(shift).filter(key => !SHIFT_KEYS.includes(key));
    if (extra.length) fail(`${where} has unknown keys ${extra.join(', ')}`);
  });
}

function checkArea(domain, name, area) {
  const at = `${domain}.areas.${name}`;
  if (!isMap(area)) fail(`${at} is not a map`);
  if (!isText(area.question)) fail(`${at}.question is not one line of text`);
  if (area.multi !== undefined && typeof area.multi !== 'boolean') fail(`${at}.multi is not true or false`);
  // optional: a workload-scoped area. Most repos never need it, so scan stays quiet about it until the files show an
  // option or other evidence for it, or the record holds anything for it (lib/scan.mjs questions()).
  if (area.optional !== undefined && typeof area.optional !== 'boolean') fail(`${at}.optional is not true or false`);
  if (!Array.isArray(area.options)) fail(`${at}.options is not a list`);
  area.options.forEach((option, i) => checkOption(`${at}.options[${i}]`, option));
  area.options.forEach((option, i) => {
    for (const id of option.superseded_by ?? []) {
      const by = area.options.find(other => other.id === id);
      if (!by || !SETTLED.has(by.state)) fail(`${at}.options[${i}].superseded_by names ${id}, which is no default or proven option in this area`);
    }
  });
  checkEpoch(at, area);
}

// One domain file as data, checked: version 1, the domain it names, and one question per area.
export function parseDomain(raw, domain) {
  if (!isMap(raw)) fail('the top level is not a map');
  if (raw.version !== 1) fail('version is not 1');
  if (raw.domain !== domain) fail(`domain is not ${domain}`);
  if (!isMap(raw.areas)) fail('areas is not a map');
  for (const [name, area] of Object.entries(raw.areas)) checkArea(domain, name, area);
  return raw;
}

const readJson = file => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fail(`cannot load ${file}: the JSON does not parse`); }
};
const loading = (file, check) => { try { return check(); } catch (e) { return fail(`cannot load ${file}: ${e.message}`); } };

// A domain folder's area ids, in order, from its _domain.json: version 1, the domain it names, and each area once.
function areaOrder(dir, domain) {
  const file = path.join(dir, DOMAIN_FILE);
  const raw = readJson(file);
  return loading(file, () => {
    if (!isMap(raw)) fail('the top level is not a map');
    for (const key of Object.keys(raw)) if (!['$schema', 'version', 'domain', 'areas'].includes(key)) fail(`${key} is not version, domain or areas`);
    if (raw.version !== 1) fail('version is not 1');
    if (raw.domain !== domain) fail(`domain is not ${domain}`);
    if (!Array.isArray(raw.areas) || !raw.areas.length || !raw.areas.every(id => typeof id === 'string' && AREA_ID.test(id)))
      fail('areas is not a list of area ids');
    const repeated = raw.areas.find((id, i) => raw.areas.indexOf(id) !== i);
    if (repeated) fail(`areas lists ${repeated} twice`);
    return raw.areas;
  });
}

// One area file's text as the area it holds, checked: version 1, and the domain and area its path names.
function areaFrom(raw, domain, id, check = true) {
  if (!isMap(raw)) fail('the top level is not a map');
  if (check && raw.version !== 1) fail('version is not 1');
  if (raw.domain !== domain) fail(`domain is not ${domain}`);
  if (raw.area !== id) fail(`area is not ${id}`);
  const node = Object.fromEntries(Object.entries(raw).filter(([key]) => !AREA_HEAD.includes(key)));
  if (check) parseDomain({ version: 1, domain, areas: { [id]: node } }, domain);
  return node;
}

// One domain as the data it always was, { version, domain, areas: { <id>: area } }, checked, from a domain folder or
// from one file that holds a whole domain in that shape (a test's synthetic graph). In a folder, every <area>.json must
// be listed in _domain.json and every listed area must have its file, so a stray or missing file fails to load instead
// of quietly changing the graph. check: false skips the field checks (the drift watch reads only pointers); the folder's
// listing is still checked.
export function readDomain(source, domain, { check = true } = {}) {
  if (!fs.statSync(source, { throwIfNoEntry: false })?.isDirectory()) {
    const raw = readJson(source);
    return check ? loading(source, () => parseDomain(raw, domain)) : raw;
  }
  const order = areaOrder(source, domain);
  const listed = new Set(order);
  const names = fs.readdirSync(source).filter(name => name !== DOMAIN_FILE).sort();
  for (const name of names) {
    const id = name.endsWith('.json') ? name.slice(0, -5) : null;
    if (!listed.has(id)) fail(`cannot load ${path.join(source, name)}: it is not an area file listed in ${DOMAIN_FILE}`);
  }
  const areas = {};
  for (const id of order) {
    const file = path.join(source, `${id}.json`);
    if (!names.includes(`${id}.json`)) fail(`cannot load ${path.join(source, DOMAIN_FILE)}: it lists ${id}, but ${domain}/${id}.json is missing`);
    const raw = readJson(file);
    areas[id] = loading(file, () => areaFrom(raw, domain, id, check));
  }
  return { version: 1, domain, areas };
}

// The source of each domain under a standard/ folder: its domain folder, or one standard/<domain>.json.
export const domainSources = dir => Object.fromEntries(DOMAINS.map(domain => {
  const folder = path.join(dir, domain);
  return [domain, fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory() ? folder : path.join(dir, `${domain}.json`)];
}));

const areaView = (domain, id, node) => ({ domain, id, question: node.question, multi: node.multi === true, optional: node.optional === true,
  options: node.options, epoch: node.epoch ?? 1, shifts: node.shifts ?? [] });
export function loadCatalogue(files = FILES) {
  const domains = {};
  for (const domain of DOMAINS) domains[domain] = readDomain(files[domain], domain);
  const areas = DOMAINS.flatMap(domain => Object.entries(domains[domain].areas).map(([id, node]) => areaView(domain, id, node)));
  return { version: 1, domains, areas };
}

// standard/signals.txt: what tells eng which area files to open, so a command reads the areas it needs and never the
// whole catalogue. One sorted line per fact, `<key>\t<value>`, generated from the area files (scripts/schemas.mjs) and
// plain ASCII, so any language finds a key in it by binary search:
//   area:<id>        <place in catalogue order>\t<domain>/<id>
//   asked            <domain>/<id>, for each area eng scan asks every repo about (not optional)
//   advisory:<npm>   <domain>/<id>, for each area with an advisory row for that package
//   gain:<npm>       <domain>/<id>, for each area with a gain row for it
export const SIGNALS_FILE = 'signals.txt';
export function signalsText(catalogue) {
  const lines = new Set(['# Generated from the area files by node scripts/schemas.mjs --write. Sorted by byte: docs/lifecycle.md, Layout and schemas.']);
  catalogue.areas.forEach((area, i) => {
    const at = `${area.domain}/${area.id}`;
    lines.add(`area:${area.id}\t${i}\t${at}`);
    if (!area.optional) lines.add(`asked\t${at}`);
    for (const option of area.options) {
      for (const row of option.advisories ?? []) lines.add(`advisory:${row.package}\t${at}`);
      for (const row of option.gains ?? []) lines.add(`gain:${row.package}\t${at}`);
    }
  });
  return `${[...lines].sort().join('\n')}\n`;
}

// Every line of a sorted text that starts with prefix, found by binary search. probe is called once per line compared.
export function linesFrom(text, prefix, probe = () => {}) {
  const startsAt = at => text.slice(at, at + prefix.length);
  let low = 0, high = text.length;
  while (low < high) {
    const middle = (low + high) >> 1, line = middle ? text.lastIndexOf('\n', middle - 1) + 1 : 0;
    probe();
    if (startsAt(line) < prefix) low = text.indexOf('\n', line) + 1;
    else high = line;
  }
  const out = [];
  for (let at = low; at < text.length && startsAt(at) === prefix; at = text.indexOf('\n', at) + 1) {
    probe();
    out.push(text.slice(at, text.indexOf('\n', at)));
  }
  return out;
}

// The catalogue behind its signals: each method reads signals.txt (once) and only the area files it returns.
export function openStore(dir = STANDARD, io = fs) {
  const file = path.join(dir, SIGNALS_FILE);
  let text;
  try { text = io.readFileSync(file, 'latin1'); } catch { fail(`cannot load ${file}`); }
  const values = key => linesFrom(text, `${key}\t`).map(line => line.slice(key.length + 1));
  const place = id => values(`area:${id}`).map(value => value.split('\t')).map(([at, name]) => ({ at: Number(at), domain: name.split('/')[0], id }))[0] ?? null;
  return {
    // The areas eng scan asks every repo about, and those holding a kind of row ('advisory' or 'gain') for a package.
    asked: () => values('asked').map(name => name.split('/')[1]),
    holding: (kind, name) => values(`${kind}:${name}`).map(at => at.split('/')[1]),
    // Every package a kind of row names, sorted.
    packages: kind => [...new Set(linesFrom(text, `${kind}:`).map(line => line.slice(kind.length + 1, line.indexOf('\t'))))].sort(),
    // An area by its id or <domain>/<id>, as that id; null when the catalogue has none.
    find: target => {
      const [domain, id] = target.includes('/') ? target.split('/') : [null, target];
      const found = place(id);
      return found && (domain === null || domain === found.domain) ? id : null;
    },
    // The catalogue of just these area ids, in catalogue order, in the shape loadCatalogue() returns. An id the
    // catalogue does not have is left out, and no path is built from one.
    select: ids => {
      const catalogue = { version: 1, domains: {}, areas: [] };
      for (const { domain, id } of [...new Set(ids)].map(place).filter(Boolean).sort((a, b) => a.at - b.at)) {
        const source = path.join(dir, domain, `${id}.json`);
        let raw;
        try { raw = JSON.parse(io.readFileSync(source, 'utf8')); } catch { fail(`cannot load ${source}: the JSON does not parse`); }
        const node = loading(source, () => areaFrom(raw, domain, id));
        catalogue.domains[domain] ??= { version: 1, domain, areas: {} };
        catalogue.domains[domain].areas[id] = node;
        catalogue.areas.push(areaView(domain, id, node));
      }
      return catalogue;
    },
  };
}

// The catalogue a list of eng catalogue targets needs: only the areas they name, when every one names an area or an
// option of one, else all of it (no target, a whole domain, or a name to refuse with the full list).
export function catalogueFor(targets) {
  if (!targets.length || targets.some(target => DOMAINS.includes(target))) return loadCatalogue();
  const store = openStore();
  const ids = targets.map(target => store.find(target.split('/').slice(0, 2).join('/')));
  return ids.includes(null) ? loadCatalogue() : store.select(ids);
}

export const findArea = (catalogue, id) => catalogue.areas.find(area => area.id === id);

// The areas a list of targets names, in catalogue order: a domain, a bare area id or domain/area. No targets is every
// area. An unknown target throws the usage line unknownTarget builds.
export function selectAreas(catalogue, targets) {
  if (!targets.length) return catalogue.areas;
  const selected = new Set();
  for (const target of targets) {
    if (DOMAINS.includes(target)) {
      for (const area of catalogue.areas) if (area.domain === target) selected.add(area);
      continue;
    }
    const area = target.includes('/')
      ? catalogue.areas.find(({ domain, id }) => `${domain}/${id}` === target)
      : findArea(catalogue, target);
    if (!area) fail(unknownTarget(catalogue, target));
    selected.add(area);
  }
  return catalogue.areas.filter(area => selected.has(area));
}

// How many options an area holds in each state, every state present.
export const stateCounts = area => Object.fromEntries(STATE_ORDER.map(state => [state, area.options.filter(o => o.state === state).length]));
const countOptions = areas => areas.reduce((n, area) => n + area.options.length, 0);
const OPTIONAL = ' [optional]';

// Lines under a `<domain>:` header each time the domain changes.
function byDomain(areas, linesOf) {
  const out = [];
  let domain;
  for (const area of areas) {
    if (area.domain !== domain) out.push(`${(domain = area.domain)}:`);
    out.push(...linesOf(area));
  }
  return out;
}

// `eng catalogue --areas`: one line per area, its question and its option count in each state, zero counts left out.
const NO_DEFAULT = ' (no default yet)';
export function areaLines(areas) {
  return [`eng catalogue: ${areas.length} areas, ${countOptions(areas)} options.`, ...byDomain(areas, area => {
    const counts = stateCounts(area);
    const tally = STATE_ORDER.filter(state => counts[state]).map(state => `${counts[state]} ${state}`).join(', ');
    return [`  ${area.domain}/${area.id} — ${area.question} ${area.options.length ? `(${tally})` : '(no options)'}${area.optional ? OPTIONAL : ''}${area.options.length && !counts.default ? NO_DEFAULT : ''}`];
  })];
}

export const areaJson = area => ({ domain: area.domain, area: area.id, question: area.question, optional: area.optional,
  multi: area.multi, epoch: area.epoch, counts: stateCounts(area) });

// `eng catalogue --summary`: a full line for each default option, then one short line per area naming its proven
// options. experimental, superseded and rejected options stay off this first hop: the area listing, --find and
// --summary --all show them. With all, every option gets its full line.
export const SUMMARY_HIDDEN = 'experimental, superseded and rejected options are left out: eng catalogue <domain>/<area>, --find <query> or --summary --all lists them.';
export function summaryLines(areas, all = false) {
  const lines = byDomain(areas, area => {
    const at = `${area.domain}/${area.id}`;
    const mark = area.optional ? OPTIONAL : '';
    if (!area.options.length) return [`${at}${mark} (no options)`];
    const full = all ? area.options : area.options.filter(o => o.state === 'default');
    const out = full.map(o => `${at}/${o.id} [${o.state}]${mark} — ${o.when}`);
    if (all) return out;
    const proven = area.options.filter(o => o.state === 'proven').map(o => o.id);
    if (proven.length) out.push(`  ${at}${mark}${full.length ? '' : NO_DEFAULT} proven: ${proven.join(', ')}`);
    else if (!full.length) out.push(`  ${at}${mark}${NO_DEFAULT}`);
    return out;
  });
  return [`eng catalogue: ${countOptions(areas)} options in ${areas.length} areas.`, ...lines, ...(all ? [] : [SUMMARY_HIDDEN])];
}

// `eng catalogue --find <query>`: every option whose domain, area id, area question, option id, name, when and why hold
// each whitespace-separated word of the query, case-insensitively, in catalogue order.
export function findOptions(areas, query) {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  return areas.flatMap(area => area.options
    .filter(o => {
      const haystack = [area.domain, area.id, area.question, o.id, o.name, o.when, o.why ?? ''].join('\n').toLowerCase();
      return tokens.every(token => haystack.includes(token));
    })
    .map(o => ({ domain: area.domain, area: area.id, id: o.id, state: o.state, when: o.when })));
}

// The failure-mode registry, standard/failure-modes.json: agent failure modes observed in primary sources, each with the
// mechanical sensor that catches it, the prose guide to use until a sensor exists, the catalogue options that cover it
// and the sources that show it. It is checked against the loaded catalogue, so an entry can cite only a default or
// proven option, and every source is an https URL that the maintainers' drift check watches with the pointers.
export const FAILURES_FILE = path.join(STANDARD, 'failure-modes.json');
const FAILURE_KEYS = ['id', 'failure', 'sensor', 'guide', 'covered_by', 'sources', 'verified_on'];
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function parseFailureModes(raw, catalogue) {
  if (!isMap(raw)) fail('the top level is not a map');
  for (const key of Object.keys(raw)) if (!['$schema', 'version', 'failure_modes'].includes(key)) fail(`${key} is not version or failure_modes`);
  if (raw.version !== 1) fail('version is not 1');
  if (!Array.isArray(raw.failure_modes) || !raw.failure_modes.length) fail('failure_modes is not a non-empty list');
  const seen = new Set();
  raw.failure_modes.forEach((entry, i) => {
    const at = `failure_modes[${i}]`;
    if (!isMap(entry)) fail(`${at} is not a map`);
    for (const key of Object.keys(entry)) if (!FAILURE_KEYS.includes(key)) fail(`${at}.${key} is not one of ${FAILURE_KEYS.join(', ')}`);
    if (typeof entry.id !== 'string' || !KEBAB.test(entry.id)) fail(`${at}.id is not a kebab-case id`);
    if (seen.has(entry.id)) fail(`${at}.id ${entry.id} is not unique`);
    seen.add(entry.id);
    for (const key of ['failure', 'sensor', 'guide']) if (!isLine(entry[key])) fail(`${at}.${key} is not one line of text`);
    if (!Array.isArray(entry.covered_by) || !entry.covered_by.length) fail(`${at}.covered_by is not a non-empty list of option ids`);
    for (const id of entry.covered_by) {
      const found = typeof id === 'string' ? findOption(catalogue, id) : null;
      if (!found) fail(`${at}.covered_by names ${JSON.stringify(id)}, which is no <domain>/<area>/<option> in the catalogue`);
      if (!SETTLED.has(found.option.state)) fail(`${at}.covered_by names ${id}, which is ${found.option.state}, not default or proven`);
    }
    if (new Set(entry.covered_by).size !== entry.covered_by.length) fail(`${at}.covered_by repeats an option`);
    if (!Array.isArray(entry.sources) || !entry.sources.length || !entry.sources.every(isHttps))
      fail(`${at}.sources is not a non-empty list of https URLs`);
    if (new Set(entry.sources).size !== entry.sources.length) fail(`${at}.sources repeats a URL`);
    if (!isDay(entry.verified_on)) fail(`${at}.verified_on is not a YYYY-MM-DD date`);
  });
  return { version: raw.version, failure_modes: raw.failure_modes };
}

export function loadFailureModes(catalogue, file = FAILURES_FILE) {
  const raw = readJson(file);
  try { return parseFailureModes(raw, catalogue); }
  catch (e) { fail(`cannot load ${file}: ${e.message}`); }
}

// One failure mode as `eng catalogue --failures` prints it.
export function failureLines(entry) {
  return [`  ${entry.id}: ${entry.failure}`, `    sensor: ${entry.sensor}`, `    guide: ${entry.guide}`,
    `    covered_by: ${entry.covered_by.join(', ')}`, `    sources: ${entry.sources.join(', ')}`, `    verified_on: ${entry.verified_on}`];
}

// One option by its full id, `<domain>/<area>/<option>`, the way eng scan and --summary print it; null when the graph
// has no such option.
export function findOption(catalogue, target) {
  const [domain, areaId, optionId, ...rest] = target.split('/');
  if (rest.length || !optionId) return null;
  const area = catalogue.areas.find(x => x.domain === domain && x.id === areaId);
  const option = area?.options.find(x => x.id === optionId);
  return option ? { area, option } : null;
}

// The usage line for an option id the graph does not have: the area's options when the area exists, so the next try is
// obvious, and otherwise the domains and areas.
export function unknownOption(catalogue, target) {
  const [domain, areaId] = target.split('/');
  const area = catalogue.areas.find(x => x.domain === domain && x.id === areaId);
  return area
    ? `unknown option ${JSON.stringify(target)}. ${domain}/${areaId} options: ${area.options.map(o => o.id).join(', ')}`
    : unknownTarget(catalogue, target);
}

// The usage line for a domain or area the graph does not have: what it does have, so the next try is obvious.
export const unknownTarget = (catalogue, target) =>
  `unknown domain or area ${JSON.stringify(target)}. Domains: ${DOMAINS.join(', ')}. Areas: ${catalogue.areas.map(a => a.id).join(', ')}`;

const pointerValue = value => (Array.isArray(value) ? value.join(', ') : value);
const CHECKLIST = ' (a checklist: record choices: [every id it runs])';

// One option in full, as `eng catalogue <domain>/<area>/<option>` prints it: each field it has, in a fixed order.
export function optionLines(area, option) {
  const out = [`eng catalogue: ${area.domain}/${area.id}/${option.id} [${option.state}].`, `  name: ${option.name}`,
    `  area: ${area.question}${area.multi ? CHECKLIST : ''}`, `  when: ${option.when}`];
  if (typeof option.why === 'string') out.push(`  why: ${option.why}`);
  if (option.how) {
    out.push('  how:');
    if (option.how.guide) out.push(`    guide: ${option.how.guide}`);
    out.push(`    contract: ${option.how.contract}`);
    for (const trap of option.how.traps) out.push(`    trap: ${trap}`);
    out.push(`    verified_on: ${option.how.verified_on}`);
  }
  for (const row of option.advisories ?? [])
    out.push(advisoryLine(row));
  for (const row of option.gains ?? []) out.push(`  gain: ${row.package} since ${row.since}: ${row.gain} ${row.source}`);
  if (Array.isArray(option.superseded_by)) out.push(`  superseded_by: ${option.superseded_by.join(', ')}`);
  if (typeof option.migrate_when === 'string') out.push(`  migrate_when: ${option.migrate_when}`);
  for (const [key, value] of Object.entries(option.pointers)) out.push(`  ${key}: ${pointerValue(value)}`);
  if (typeof option.recheck_when === 'string') out.push(`  recheck_when: ${option.recheck_when}`);
  return out;
}

// One option inside an area listing: its when, why and how where it has them, and its pointers on one line.
export function listedOptionLines(option) {
  const out = [`    ${option.id} [${option.state}] when: ${option.when}`];
  if (typeof option.why === 'string') out.push(`      why: ${option.why}`);
  if (Array.isArray(option.superseded_by)) out.push(`      superseded_by: ${option.superseded_by.join(', ')}`);
  // An area listing stays compact: the contract only. The one-option view has the guide, traps and verified_on.
  if (option.how) out.push(`      how: ${option.how.contract}`);
  out.push(`      pointers: ${Object.entries(option.pointers).map(([key, value]) => `${key} ${pointerValue(value)}`).join('; ')}`);
  return out;
}

// The options eng catalogue --guide and --traps show for a list of <domain>/<area>/<option>, <domain>/<area> or area
// targets, in catalogue order: an option by name in any state, and an area's default and proven options, or its
// experimental ones when it has neither. Each option appears once, and named says whether a target spelled it out.
export function pickOptions(catalogue, targets) {
  const named = new Set(), whole = [];
  for (const target of targets) {
    if (target.split('/').length <= 2) { whole.push(target); continue; }
    const found = findOption(catalogue, target);
    if (!found) fail(unknownOption(catalogue, target));
    named.add(found.option);
  }
  const areas = new Set(whole.length ? selectAreas(catalogue, whole) : []);
  return catalogue.areas.flatMap(area => {
    const gives = area.options.some(option => SETTLED.has(option.state)) ? option => SETTLED.has(option.state) : option => option.state === 'experimental';
    return area.options.filter(option => named.has(option) || (areas.has(area) && gives(option))).map(option => ({ area, option, named: named.has(option) }));
  });
}
// The options of a named area that pickOptions leaves out, so a lookup says what it did not show.
export function omittedOptions(catalogue, targets, picks) {
  const whole = targets.filter(target => target.split('/').length <= 2), shown = new Set(picks.map(pick => pick.option));
  return (whole.length ? selectAreas(catalogue, whole) : []).flatMap(area => area.options.filter(option => !shown.has(option)).map(option => headOf({ area, option })));
}
const idOf = entry => `${entry.domain}/${entry.area}/${entry.id}`;
export const omittedLines = omitted => omitted.length
  ? [`not shown (name one in full to see it): ${omitted.map(entry => `${idOf(entry)} [${entry.state}]`).join(', ')}`] : [];

const advisoryLine = row => `  advisory: ${row.id} (${row.severity}) ${row.package} ${row.ranges.map(range => `${range.introduced} up to ${range.fixed}`).join(', ')}: ${row.condition}`;
const headOf = ({ area, option }) => ({ domain: area.domain, area: area.id, id: option.id, state: option.state });
const headLine = ({ area, option }) => `${area.domain}/${area.id}/${option.id} [${option.state}]`;
// How to wire each option: its why, guide, contract and pointers, and no trap.
export const guideJson = picks => picks.map(pick => ({ ...headOf(pick), why: pick.option.why,
  ...(pick.option.how ? { how: { ...(pick.option.how.guide ? { guide: pick.option.how.guide } : {}), contract: pick.option.how.contract } } : {}), pointers: pick.option.pointers }));
export const guideLines = picks => guideJson(picks).flatMap((entry, i) => [headLine(picks[i]), `  why: ${entry.why}`,
  ...(entry.how?.guide ? [`  guide: ${entry.how.guide}`] : []), ...(entry.how ? [`  contract: ${entry.how.contract}`] : []),
  ...Object.entries(entry.pointers).map(([key, value]) => `  ${key}: ${pointerValue(value)}`)]);
// What breaks each option: its traps and advisories alone. An area's settled options with neither share one line
// (trapless); one named in full says so itself, so a check that found nothing reads as a check. Only a settled option can
// carry how.traps, so an experimental one points at the caveats in its why.
const hasTraps = option => Boolean(option.how?.traps.length || option.advisories?.length);
const trapped = picks => picks.filter(({ option, named }) => named || option.cleared || option.state === 'experimental' || hasTraps(option));
export const trapless = picks => picks.filter(pick => !trapped(picks).includes(pick)).map(headOf);
const noTraps = option => option.cleared ? 'nothing left here: this repo installs no package or version its traps and advisories are about'
  : option.state === 'experimental' ? 'experimental — check --guide for caveats (no structured traps yet)'
  : hasTraps(option) ? null : 'no trap or advisory in this release';
const trapLines = (option, guided = false) => [...(option.how?.traps ?? []).map(trap => `  trap: ${trap}`), ...(option.advisories ?? []).map(advisoryLine), ...(noTraps(option) ? [`  ${guided && option.state === 'experimental' ? 'experimental — its caveats are in the why above (no structured traps yet)' : noTraps(option)}`] : [])];
const trapFields = option => ({ traps: option.how?.traps ?? [], advisories: option.advisories ?? [], ...(noTraps(option) ? { note: noTraps(option) } : {}) });
export const trapsJson = picks => trapped(picks).map(pick => ({ ...headOf(pick), ...trapFields(pick.option) }));
export const traplessLines = picks => trapless(picks).length ? [`no trap or advisory in this release: ${trapless(picks).map(idOf).join(', ')}`] : [];
export const trapsLines = picks => [...trapped(picks).flatMap(pick => [headLine(pick), ...trapLines(pick.option)]), ...traplessLines(picks)];
// --here: the same picks with only what concerns one repo. An option for another stack goes, and so does each advisory, and
// each trap with applies:, about a package or version the repo does not install. repo says what it has (lib/scan.mjs
// repoReach()); whatever it cannot tell stays. left counts what went, so no cut is silent.
const applyRows = option => new Map((option.how?.applies ?? []).map(entry => [option.how.traps.find(text => text.includes(entry.trap)),
  entry.to.flatMap(row => row.advisory ? option.advisories.filter(known => known.id === row.advisory) : [row.fixed ? { package: row.package, ranges: [{ introduced: row.introduced, fixed: row.fixed }] } : row])]));
export const packagesIn = picks => [...new Set(picks.flatMap(({ option }) => [...(option.advisories ?? []), ...[...applyRows(option).values()].flat()].map(row => row.package)))].sort();
export function picksHere(picks, repo) {
  const left = { advisories: 0, traps: 0, options: [] };
  const kept = picks.flatMap(pick => {
    const { option } = pick;
    if (!repo.fits(option)) { left.options.push(idOf(headOf(pick))); return []; }
    if (!hasTraps(option)) return [pick];
    const rows = applyRows(option), { traps = [] } = option.how ?? {}, advisories = option.advisories ?? [];
    const keptTraps = traps.filter(text => !rows.has(text) || rows.get(text).some(repo.has)), keptRows = advisories.filter(repo.has);
    left.traps += traps.length - keptTraps.length;
    left.advisories += advisories.length - keptRows.length;
    return [{ ...pick, option: { ...option, ...(option.how ? { how: { ...option.how, traps: keptTraps } } : {}), advisories: keptRows, cleared: !keptTraps.length && !keptRows.length } }];
  });
  return { picks: kept, left };
}
export function leftLine({ advisories, traps, options }) {
  const parts = [...(advisories ? [`${advisories} advisories`] : []), ...(traps ? [`${traps} traps`] : [])];
  const cut = [...(parts.length ? [`${parts.join(' and ')} about a package or version this repo's files do not install`] : []),
    ...(options.length ? [`for another stack: ${options.join(', ')}`] : [])];
  return `left out by --here: ${cut.length ? `${cut.join('; ')}. A tool installed only on the machine is not checked; drop --here to see all` : 'nothing'}.`;
}
// Both at once: each option's guide, then its traps, so nothing needs a second call.
export const bothJson = picks => guideJson(picks).map((entry, i) => ({ ...entry, ...trapFields(picks[i].option) }));
export const bothLines = picks => picks.flatMap(pick => [...guideLines([pick]), ...trapLines(pick.option, true)]);
