// The Master Mechanic skill ships with the package and points agents at the CLI and the graph, so it is checked like
// code: npm test (CI `test`) fails when it names a command eng does not have, an area or option the graph lacks, a real
// host, or outgrows its line budget. What the skill makes an agent do is proven by behaviour in evals/, never by a
// regex over its wording.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import YAML from 'yaml';
import { loadCatalogue, DOMAINS } from '../lib/catalogue.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const DIR = path.join(ROOT, 'skills/eng-mechanic');
// 0.54.0 added the preflight, the two tiers and the ratchet grade: SKILL.md 120 to 127 lines, brownfield.md 185 to 202.
// 0.55.0 added the widest-first catalogue order and optional areas: SKILL.md 127 to 130.
// 0.55.1 closed the gaps live gpt-6-luna runs fell through (a call's target picked, traps left out of Traps checked,
// env traps unread, kept and not-applicable areas left unrecorded): brownfield.md 202 to 208.
// 0.57.0 said outside-catalogue is for a tool the catalogue lacks, never a folder layout: brownfield.md 208 to 209.
// It also had greenfield record every fitting adopted verification default (greenfield.md 150 to 154), and brownfield
// reopen a contradicted record and refuse to keep a tool that breaks its how.contract (brownfield.md 209 to 213), then said a reason after `--` on a suppression counts (213 to 214).
// 0.66.0 added the advisories: block, read first and checked against its condition: SKILL.md 130 to 132.
// 0.69.0 starts from one scan --context and pulls guides and traps on demand, listed one per line: SKILL.md 132 to 135, in fewer bytes.
const BUDGET = { 'SKILL.md': 135, 'greenfield.md': 154, 'brownfield.md': 214 };
// 0.67.0: a byte ceiling beside the line budget, so joining lines buys no room. Each sits just above the file's size.
const BYTES = { 'SKILL.md': 12050, 'greenfield.md': 9900, 'brownfield.md': 19450 };
// Every way a skill file outgrows its budget; [] when it fits.
const outgrown = (name, text) => {
  const lines = text.replace(/\n$/, '').split('\n').length, bytes = Buffer.byteLength(text);
  return [...(lines > BUDGET[name] ? [`${name} has ${lines} lines; the budget is ${BUDGET[name]}`] : []),
    ...(bytes > BYTES[name] ? [`${name} has ${bytes} bytes; the ceiling is ${BYTES[name]}`] : [])];
};
const names = fs.readdirSync(DIR).sort();
const read = name => fs.readFileSync(path.join(DIR, name), 'utf8');
const all = names.map(name => [name, read(name)]);
const help = spawnSync(process.execPath, [path.join(ROOT, 'bin/eng.mjs'), '--help'], { encoding: 'utf8' }).stdout;
const COMMANDS = [...help.matchAll(/^ {2}eng ([a-z][a-z0-9-]*)/gm)].map(m => m[1]);
const catalogue = loadCatalogue();
const area = (domain, id) => catalogue.areas.find(a => a.domain === domain && a.id === id);
const anyArea = id => catalogue.areas.find(a => a.id === id);
const RESERVED = /^(?:[a-z0-9-]+\.)*(?:example\.(?:com|net|org)|example|test|invalid|localhost)$/i;

test('the skill is SKILL.md plus the two playbooks, each within its line budget and byte ceiling', () => {
  assert.deepEqual(names, Object.keys(BUDGET).sort());
  assert.deepEqual(names, Object.keys(BYTES).sort());
  for (const [name, text] of all) assert.deepEqual(outgrown(name, text), []);
});

test('a skill file over its byte ceiling or line budget fails, and joining lines does not hide the bytes', () => {
  for (const name of names) {
    assert.deepEqual(outgrown(name, 'x'.repeat(BYTES[name])), [], `${name}: exactly at the ceiling`);
    assert.deepEqual(outgrown(name, 'x'.repeat(BYTES[name] + 1)), [`${name} has ${BYTES[name] + 1} bytes; the ceiling is ${BYTES[name]}`]);
    assert.deepEqual(outgrown(name, 'é'.repeat(BYTES[name] / 2 + 1)).length, 1, `${name}: bytes, not characters`);
    assert.deepEqual(outgrown(name, 'x\n'.repeat(BUDGET[name] + 1)), [`${name} has ${BUDGET[name] + 1} lines; the budget is ${BUDGET[name]}`]);
  }
});

test('SKILL.md frontmatter names the skill and says when to use it', () => {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(read('SKILL.md'));
  assert.ok(m, 'SKILL.md starts with YAML frontmatter');
  const front = YAML.parse(m[1]);
  assert.equal(front.name, 'eng-mechanic');
  assert.ok(typeof front.description === 'string' && front.description.length > 80, 'a description an agent can route on');
});

test('the loop runs the two real commands, and the skill names no other eng command', () => {
  const skill = read('SKILL.md');
  for (const run of ['`eng scan --context`', '`eng catalogue --failures`']) assert.ok(skill.includes(run), `SKILL.md runs ${run}`);
  const bad = [];
  for (const [name, text] of all) {
    for (const m of text.matchAll(/(?:`|^[ \t]*(?:\$ )?)eng ([a-z][a-z0-9-]*)/gm)) if (!COMMANDS.includes(m[1])) bad.push(`${name}: eng ${m[1]}`);
    for (const m of text.matchAll(/\beng (read|apply|init|sync|doctor|gate|run)\b/g)) bad.push(`${name}: eng ${m[1]}`);
    for (const m of text.matchAll(/`eng catalogue ([^`-][^`\s]*)/g))
      if (!m[1].startsWith('<') && !DOMAINS.includes(m[1]) && !anyArea(m[1]) && !area(...m[1].split('/'))) bad.push(`${name}: eng catalogue ${m[1]}`);
  }
  assert.deepEqual(bad, [], 'eng has only scan and catalogue (0.30.0)');
});

test('every domain/area and domain/area/option the skill names is in standard/<domain>/<area>.json', () => {
  const bad = [];
  let seen = 0;
  for (const [name, text] of all) {
    for (const m of text.matchAll(/`((?:stack|verification|delivery|security|design)\/[^`\s]+)`/g)) {
      const [domain, id, option, extra] = m[1].split('/');
      const found = area(domain, id);
      seen++;
      if (!found || extra !== undefined || (option !== undefined && !found.options.some(o => o.id === option))) bad.push(`${name}: ${m[1]}`);
    }
    for (const m of text.matchAll(/`decisions\.([a-z_<>]+)`/g)) if (m[1] !== '<area>' && !anyArea(m[1])) bad.push(`${name}: decisions.${m[1]}`);
  }
  assert.deepEqual(bad, []);
  assert.ok(seen >= 20, `the skill names areas in the domain/area form (found ${seen})`);
});

test('every decisions example records an option id from its own area, with a reason', () => {
  let examples = 0;
  for (const [name, text] of all) for (const m of text.matchAll(/```yaml\n([\s\S]*?)```/g)) {
    const doc = YAML.parse(m[1]);
    for (const [id, record] of Object.entries(doc?.decisions ?? {})) {
      examples++;
      const found = anyArea(id);
      assert.ok(found, `${name}: decisions.${id} is not an area`);
      assert.ok(found.options.some(o => o.id === record.choice), `${name}: ${record.choice} is not an option of ${id}`);
      assert.ok(typeof record.reason === 'string' && record.reason.trim(), `${name}: decisions.${id} has no reason`);
    }
  }
  assert.ok(examples >= 1, 'SKILL.md shows the record shape');
});

test('examples are synthetic: every host the skill names is reserved', () => {
  const bad = [];
  for (const [name, text] of all) {
    for (const m of text.matchAll(/https?:\/\/([^/\s)`"'>]+)/g)) if (!RESERVED.test(m[1])) bad.push(`${name}: ${m[0]}`);
    for (const m of text.matchAll(/\b((?:[a-z0-9-]+\.)+[a-z]{2,})\b/gi))
      if (/\.(?:com|net|org|io|dev|app|co)$/i.test(m[1]) && !RESERVED.test(m[1])) bad.push(`${name}: ${m[1]}`);
  }
  assert.deepEqual(bad, [], 'use example.com, *.example, *.test, *.invalid or *.localhost; tools are reached through catalogue pointers');
});

test('greenfield starts from a concrete canonical tree', () => {
  const tree = /```text\n([\s\S]*?)```/.exec(read('greenfield.md'));
  assert.ok(tree, 'greenfield shows the canonical layout as a fixed tree');
  for (const entry of ['apps/web', 'apps/marketing', 'packages/contracts', 'packages/ui', 'infra/', 'eng.config.yml'])
    assert.ok(tree[1].includes(entry), `the tree names ${entry}`);
});

test('greenfield ships a runnable import-boundary wall, and its fixture fails it', async () => {
  const greenfield = read('greenfield.md');
  const js = /```js\n([\s\S]*?)```/.exec(greenfield)?.[1];
  const config = /```json\n([\s\S]*?)```/.exec(greenfield)?.[1];
  const fixture = /```ts\n([\s\S]*?)```/.exec(greenfield)?.[1];
  assert.ok(js && config && fixture, 'the wall is the plugin file, its config and the fixture it must fail');
  assert.match(config, /"jsPlugins"[\s\S]*oxlint-plugin\/boundary\.js/, 'the plugin is wired through jsPlugins');
  assert.match(config, /repo-boundary\/db-import-only-in-server/, 'the rule is enabled by its plugin-qualified name');
  assert.match(fixture, /^\s*\/\/ (oxlint-plugin\/fixtures\/packages\/ui\/src\/card\.ts):[\s\S]*from '@example\/db'/, 'the fixture imports across the wall');

  // The fixture fails forever, so the repo's own lint skips it and a proof config without that skip fails it. Oxlint's
  // ignorePatterns wins over --no-ignore, so the proof cannot reuse .oxlintrc.json (checked against oxlint 1.97).
  const fixturePath = /^\s*\/\/ ([^:]+):/.exec(fixture)[1];
  const ignored = JSON.parse(config).ignorePatterns;
  assert.deepEqual(ignored, ['oxlint-plugin/fixtures/**'], '.oxlintrc.json skips the fixture folder');
  assert.ok(fixturePath.startsWith('oxlint-plugin/fixtures/'), 'the fixture sits in the skipped folder');

  // Run the documented rule, so a drift in the example fails here instead of in a cold agent's first repo.
  const plugin = (await import(`data:text/javascript,${encodeURIComponent(js)}`)).default;
  const rule = plugin.rules['db-import-only-in-server'];
  const reports = (filename, visitor = 'ImportDeclaration') => {
    const reported = [];
    rule.create({ filename, report: message => reported.push(message) })[visitor]({ source: { value: '@example/db' } });
    return reported.length;
  };
  assert.equal(reports('packages/ui/src/card.ts'), 1, 'the fixture fails the rule');
  assert.equal(reports(`/srv/repo/${fixturePath}`), 1, 'oxlint passes an absolute path, and the fixture folder still fails');
  assert.equal(reports('packages/ui/src/card.ts', 'ExportAllDeclaration'), 1, 'a re-export does not slip past the wall');
  assert.equal(reports('apps/web/src/page.ts'), 1, 'a web app cannot reach the database package');
  assert.equal(reports('apps/server/src/db.ts'), 0, 'the owning app is allowed');
  assert.equal(reports('packages/db/src/client.ts'), 0, 'the owning package is allowed');
});

test('the package ships the skill', () => {
  const files = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).files;
  assert.ok(files.includes('skills'), 'add skills to package.json files');
});

// Every multi: true area in the graph is named in both places, so a new checklist cannot go unmentioned.
test('SKILL.md and greenfield name every checklist area in the graph', () => {
  // A domain whose every area is a checklist may be named as one: every `security/` area.
  const whole = (text, domain) => catalogue.areas.filter(a => a.domain === domain).every(a => a.multi) && /every (`[a-z]+\/`(?: and `[a-z]+\/`)*) area/.exec(text)?.[1].includes(`\`${domain}/\``);
  for (const { domain, id } of catalogue.areas.filter(a => a.multi))
    for (const name of ['SKILL.md', 'greenfield.md']) assert.ok(read(name).includes(`\`${domain}/${id}\``) || whole(read(name), domain), `${name} names the checklist ${domain}/${id}`);
});

// Agents build in parallel, so calendar time is no fixed cost: the mechanic sizes a call by blast radius and mode.
test('the mechanic quotes no calendar time', () => {
  for (const [name, text] of all)
    assert.doesNotMatch(text, /\b(?:days?|weeks?|months?|hours?|fortnights?|quarters?|quarterly|sprints?|today|tomorrow|yesterday|tonight|nightly|weekends?|annual(?:ly)?)\b|week-?\d|day one|\b(?:January|February|March|April|June|July|August|September|October|November|December)\b|\bMay \d/i, `${name}: no calendar time`);
});

// Each free scanner sits on the catalogue option that carries its pointers, never a raw URL.
test('every row of the brownfield free baseline scanner table names a real catalogue option', () => {
  const table = read('brownfield.md').split('**Free baseline scanners.**')[1]?.split('## 3.')[0];
  assert.ok(table, 'brownfield has the scanner table');
  const ids = [...table.matchAll(/^\| [^|]+ \| [^|]+ \| `([^`]+)` \|$/gm)].map(m => m[1]);
  assert.ok(ids.length >= 5, `the table has rows (found ${ids.length})`);
  for (const id of ids) {
    const [domain, areaId, optionId] = id.split('/');
    assert.ok(area(domain, areaId)?.options.some(o => o.id === optionId), `${id} is a catalogue option`);
  }
  // Safety, not wording: the insights command names its deployment, a deploy key that would redirect it is unset first,
  // and an unrunnable check is never a pass.
  const convexRow = table.split('\n').find(line => line.endsWith('| `stack/data/convex` |'));
  assert.ok(convexRow, 'the table has the Convex insights row');
  assert.match(convexRow, /--deployment-name <name>/, 'the insights command names its deployment');
  assert.doesNotMatch(convexRow, /--prod/, 'the insights command names its deployment; --prod can reach the provisioning endpoint');
  assert.match(table, /unset `CONVEX_DEPLOY_KEY` first/, 'a deploy key beside the access token would fetch another deployment');
  assert.match(table, /never count it as a pass/, 'an unrunnable insights check is never a pass');
});

test('the SKILL.md record example is stamped with an epoch and a review date', () => {
  const example = YAML.parse(/```yaml\n([\s\S]*?)```/.exec(read('SKILL.md'))[1]).decisions.system_of_record;
  assert.equal(example.reviewed_epoch, 1);
  assert.match(example.reviewed_on, /^\d{4}-\d{2}-\d{2}$/);
});
