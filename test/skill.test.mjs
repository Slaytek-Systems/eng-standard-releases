// The Master Mechanic skill ships with the package and points agents at the CLI and the graph, so it is checked like
// code: npm test (CI `test`) fails when it names a command eng does not have, an area or option the graph lacks, a real
// host, or outgrows its line budget.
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
const BUDGET = { 'SKILL.md': 130, 'greenfield.md': 150, 'brownfield.md': 208 };
const names = fs.readdirSync(DIR).sort();
const read = name => fs.readFileSync(path.join(DIR, name), 'utf8');
const all = names.map(name => [name, read(name)]);
const help = spawnSync(process.execPath, [path.join(ROOT, 'bin/eng.mjs'), '--help'], { encoding: 'utf8' }).stdout;
const COMMANDS = [...help.matchAll(/^ {2}eng ([a-z][a-z0-9-]*)/gm)].map(m => m[1]);
const catalogue = loadCatalogue();
const area = (domain, id) => catalogue.areas.find(a => a.domain === domain && a.id === id);
const anyArea = id => catalogue.areas.find(a => a.id === id);
const RESERVED = /^(?:[a-z0-9-]+\.)*(?:example\.(?:com|net|org)|example|test|invalid|localhost)$/i;

test('the skill is SKILL.md plus the two playbooks, each within its line budget', () => {
  assert.deepEqual(names, Object.keys(BUDGET).sort());
  for (const [name, text] of all) {
    const lines = text.replace(/\n$/, '').split('\n').length;
    assert.ok(lines <= BUDGET[name], `${name} has ${lines} lines; the budget is ${BUDGET[name]}`);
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
  for (const run of ['`eng scan`', '`eng catalogue --summary`']) assert.ok(skill.includes(run), `SKILL.md runs ${run}`);
  const bad = [];
  for (const [name, text] of all) {
    for (const m of text.matchAll(/(?:`|^[ \t]*(?:\$ )?)eng ([a-z][a-z0-9-]*)/gm)) if (!COMMANDS.includes(m[1])) bad.push(`${name}: eng ${m[1]}`);
    for (const m of text.matchAll(/\beng (read|apply|init|sync|doctor|gate|run)\b/g)) bad.push(`${name}: eng ${m[1]}`);
    for (const m of text.matchAll(/`eng catalogue ([^`-][^`\s]*)/g))
      if (!m[1].startsWith('<') && !DOMAINS.includes(m[1]) && !anyArea(m[1])) bad.push(`${name}: eng catalogue ${m[1]}`);
  }
  assert.deepEqual(bad, [], 'eng has only scan and catalogue (0.30.0)');
});

test('every domain/area and domain/area/option the skill names is in standard/*.yml', () => {
  const bad = [];
  let seen = 0;
  for (const [name, text] of all) {
    for (const m of text.matchAll(/`((?:stack|verification|delivery)\/[^`\s]+)`/g)) {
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

test('brownfield sends every adopted pick the repo diverges from to a call or the sequence', () => {
  const text = read('brownfield.md');
  assert.match(text, /differs from the adopted option/);
  assert.match(text, /named step in the sequence/);
  assert.match(text, /`verification\/boundaries`, where one product app on Convex picks `verification\/boundaries\/single-convex-app-layout`/);
  assert.match(text, /more than one product app, or a web app with its own server API, picks `verification\/boundaries\/canonical-layout`/);
});

test('the skill keeps the adopted pick whose when fits when recheck_when is not stated', () => {
  const skill = read('SKILL.md');
  assert.match(skill, /does not erase the adopted pick whose `when` fits/);
  assert.doesNotMatch(skill, /is a gap to report/);
});

test('the skill routes on the graph by the shape the repo actually is', () => {
  const skill = read('SKILL.md');
  assert.match(skill, /full strength for the archetype the repo is/);
  assert.match(skill, /`eng catalogue <domain\/area>/, 'the narrowing form is a plain domain/area');
  assert.doesNotMatch(skill, /<domain\|area>/);
  assert.match(skill, /for an area's options with\s+their `why` and live `pointers`/, 'the plain drill-down carries why and pointers');
  assert.match(skill, /`eng catalogue <domain>\/<area>\/<option>` for one option in full/, 'one option in full has its own form');
  assert.match(skill, /`--json`\s+only for a field the plain output omits/, 'json is for the machine-only fields alone');
  assert.match(skill, /bare `decisions\.<area>` key/, 'a recorded call sits under the area, with no domain level');
});

test('the skill records an inapplicable area as not-applicable, and a non-catalogue one as outside-catalogue, each with a reason', () => {
  const skill = read('SKILL.md');
  assert.match(skill, /one of two words with a `reason`: `not-applicable` for an area this repo\s+has no use for/);
  assert.match(skill, /scan stays silent unless the files show\s+explicit contradicting\s+evidence/);
  assert.match(skill, /`outside-catalogue`, with\s+`using:`, for an area it runs with tools the catalogue lacks\. Never stretch an option/);
});

test('the skill fetches an unfamiliar pointer before calling it a typo', () => {
  assert.match(read('SKILL.md'), /Fetch an unfamiliar URL before\s+assuming it is a typo, then follow the live source/);
});

test('the skill holds its record steps until the lead accepts, and brownfield groups related areas', () => {
  assert.match(read('SKILL.md'), /Writing `eng.config.yml` and re-scanning run only after the lead accepts the\s+calls, never during a read-only audit/);
  assert.match(read('brownfield.md'), /Grouping 5 to 8 related differing adopted/);
  assert.match(read('brownfield.md'), /areas under one architectural call is expected/);
  assert.match(read('brownfield.md'), /stays 3 to 7 calls and under about 3,000 words/);
});

test('greenfield starts from a concrete canonical tree and the catalogue pointers for an empty repo', () => {
  const greenfield = read('greenfield.md');
  const tree = /```text\n([\s\S]*?)```/.exec(greenfield);
  assert.ok(tree, 'greenfield shows the canonical layout as a fixed tree');
  assert.equal(tree[1].replace(/\s+$/, '').split('\n').length, 6, 'the tree is six lines');
  for (const entry of ['apps/web', 'apps/marketing', 'packages/contracts', 'packages/ui', 'infra/', 'eng.config.yml'])
    assert.ok(tree[1].includes(entry), `the tree names ${entry}`);
  assert.ok(greenfield.includes('`eng catalogue <areas>`'), 'an empty repo has no shape to measure, so read the pointers');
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
  assert.match(greenfield, /`\.oxlintrc\.proof\.json` is the same file without them/, 'the proof config drops ignorePatterns');
  assert.match(greenfield, /`oxlint -c \.oxlintrc\.proof\.json oxlint-plugin\/fixtures\/`\s+must report the boundary error/);
  assert.match(greenfield, /full-repo `oxlint` and `vp check` stay green/);
  assert.match(greenfield, /`"type": "module"` in the root `package\.json`/, 'the ESM plugin needs a module package');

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

test('greenfield reads the exact-pinned installed types before writing against them', () => {
  const greenfield = read('greenfield.md');
  assert.match(greenfield, /exact-pinned library/, 'an exact pin is named');
  assert.match(greenfield, /\.d\.ts` in\s+`node_modules`/, 'the installed types are the source');
  assert.match(greenfield, /lockfile version/, 'the installed version is what runs');
  assert.match(greenfield, /the pin is what runs/, 'memory and docs describe other versions');
});

test('greenfield splits scaffold proof from runtime proof', () => {
  const greenfield = read('greenfield.md');
  assert.match(greenfield, /\*\*Scaffold proof\.\*\*/, 'files parsing is its own proof');
  assert.match(greenfield, /\*\*Runtime proof\.\*\*/, 'the installed graph and PR gate are separate proof');
  assert.match(greenfield, /A skipped check is not green/, 'a skipped check never counts');
  assert.match(greenfield, /a scaffold that parses proves nothing about the\s+installed dependency graph or the PR gate/);
});

test('the scan loop names watchlist output, so a recorded watchlist pick is not read as drift', () => {
  assert.match(read('SKILL.md'), /Every answered area is silent, listed under `watchlist:`, `bake-off:` or `outside-catalogue:`, or has its drift explained/);
});

test('brownfield opens with the branch, its divergence from trunk and the measured SHA', () => {
  const brownfield = read('brownfield.md');
  assert.match(brownfield, /Read-only review of <repo> on branch `<branch>`, at `<sha>`/);
  assert.match(brownfield, /<behind>` commits behind and `<ahead>` ahead of `<trunk>`/);
  assert.match(brownfield, /Note the branch, how far it has diverged from trunk, and the commit you\s+measured at/);
});

test('the package ships the skill', () => {
  const files = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).files;
  assert.ok(files.includes('skills'), 'add skills to package.json files');
});

test('brownfield delivers the verdict before decision recording, and audits cite actual repo paths', () => {
  const brownfield = read('brownfield.md');
  assert.match(brownfield, /Deliver the full verdict document in one pass\. In the decision-recording follow-up, walk the lead through it one call at a time/);
  assert.doesNotMatch(brownfield, /one call, one area/);
  assert.match(read('SKILL.md'), /invented names and reserved hosts .* in shared docs, templates and issues\. Cite actual repo paths as evidence in a repo-specific audit/);
});

test('the skill records a checklist area as choices, and the playbook names every checklist', () => {
  assert.match(read('SKILL.md'), /a checklist area \(`stack\/secrets`, `verification\/security`,\s+`verification\/verification`, `delivery\/ci_gate`\) lists every option it runs as `choices: \[id, \.\.\.\]`/);
  assert.match(read('greenfield.md'), /`stack\/secrets`, `delivery\/ci_gate`, `verification\/security` and `verification\/verification` are checklists: record every option that fits as `choices: \[\.\.\.\]`/);
  // Every multi: true area in the graph is named in both places, so a new checklist cannot go unmentioned.
  for (const { domain, id } of catalogue.areas.filter(a => a.multi))
    for (const name of ['SKILL.md', 'greenfield.md']) assert.ok(read(name).includes(`\`${domain}/${id}\``), `${name} names the checklist ${domain}/${id}`);
  assert.match(read('greenfield.md'), /`verification\/verification`: in-process proof and `e2e-runner` in the same gate/);
});

test('the mechanic wires PStack: the pstack: line, the verification loop on a schedule, and formal verification', () => {
  assert.match(read('SKILL.md'), /`pstack:` line finds under 6\/6, check the\s+harness for a plugin install \(`\/pstack:poteto-help` in Claude Code\) before an install from the `docs` pointer/);
  for (const name of ['greenfield.md', 'brownfield.md']) {
    const text = read(name);
    assert.ok(text.includes('`verification/agent_workflow/pstack-verification-loop`'), `${name}: names the adopted pick`);
    for (const skill of ['poteto-help', 'create-verification-skill', 'maintain-verification-skill',
      'create-formal-verification-skill', 'maintain-formal-verification-skill', 'verify-<app>'])
      assert.ok(text.includes(`\`${skill}\``), `${name}: names ${skill}`);
    assert.match(text, /daily or weekly/, `${name}: the verification skill and its maintainer run on an interval`);
    assert.match(text, /concurrency, retries, state machines or a costly\s+invariant/, `${name}: formal verification has a trigger`);
  }
});

// Agents build in parallel, so calendar time is no fixed cost: the mechanic sizes a call by blast radius and mode.
test('the mechanic quotes no calendar time and sizes every call by blast radius and mode', () => {
  for (const [name, text] of all)
    assert.doesNotMatch(text, /\b(?:days?|weeks?|months?|hours?|fortnights?|quarters?|quarterly|sprints?|today|tomorrow|yesterday|tonight|nightly|weekends?|annual(?:ly)?)\b|week-?\d|day one|\b(?:January|February|March|April|June|July|August|September|October|November|December)\b|\bMay \d/i, `${name}: no calendar time`);
  const brownfield = read('brownfield.md');
  assert.match(brownfield, /\*\*Blast radius & mode\.\*\* The files, modules and routes it touches \(counted\)/);
  assert.match(brownfield, /`in-place`, or `parallel rebuild \+ parity swap` \(build the clean replacement beside the legacy code with PStack and\s+the repo's verification skill, prove full parity, then cut over and delete the legacy code in one wave\)/);
  assert.doesNotMatch(brownfield, /\*\*Cost\.\*\*/);
  for (const name of ['SKILL.md', 'brownfield.md']) {
    assert.match(read(name), /legacy or divergent choice (?:in `eng\.config\.yml` )?to reach `questions: 0`/, `${name}: no rubber stamps`);
    assert.match(read(name), /no (?:catalogue )?data on X yet/, `${name}: says plainly when a stack is outside the catalogue`);
    assert.match(read(name), /never (?:as\s+)?`choice: X`/, `${name}: a kept outside stack is never recorded as a choice`);
  }
});

// A principal engineer measures before prescribing, checks the latest X before comparing it with Y, and argues both
// ways; the free scanners give the numbers reading cannot, each through its catalogue option, never a raw URL.
test('brownfield carries the diagnostic instincts and a free baseline scanner table', () => {
  const brownfield = read('brownfield.md');
  assert.match(brownfield, /\*\*Measure what hurts first\*\*, before any rewrite: CI duration, build and boot friction, test and eval reliability/);
  assert.match(brownfield, /\*\*Stale baseline or wrong architecture\.\*\*[\s\S]*?gets the latest release and\s+a\s+clean baseline, then a re-measure\. One that is wrong even at latest gets a rebuild onto the standard's pick and a\s+swap at verified parity/);
  assert.match(brownfield, /A `rejected` pattern's call is removal,\s+citing the catalogue's `why`/, 'a rejected pattern is never a Stay call');
  assert.match(read('SKILL.md'), /call before any hygiene\s+tweak: removal for a `rejected` pattern; else keep it/, 'SKILL.md: a rejected pattern is never kept');
  assert.match(brownfield, /\*\*Latest X, never stale X\.\*\*[\s\S]*?read X's live releases and docs,\s+then weigh latest X, a rebuild onto the standard's Y, and current X as it is/);
  assert.match(brownfield, /"Move to Y because \.\.\." or "Stay on X over Y because \.\.\.",\s+citing a measured repo fact and a live upstream one/);
  const table = brownfield.split('**Free baseline scanners.**')[1].split('## 3.')[0];
  assert.match(table, /^ Step 2 runs none\./, 'the read-only measure step still runs nothing');
  assert.match(table, /name one as a call's proof step, or run them as a step of their own if the lead asks:/, 'a lead-asked run is its own step, after the measure');
  const rows = Object.fromEntries([...table.matchAll(/^\| [^|]+ \| ([^|]+) \| `([^`]+)` \|$/gm)].map(m => [m[2], m[1].trim()]));
  // Each scanner sits on the option that carries its pointers, in any row order.
  const SCANNERS = {
    'verification/static_analysis/vp-check-fallow': /^Fallow$/,
    'verification/security/zizmor-workflow-scan': /^zizmor$/,
    'verification/security/secrets-history-scan': /^betterleaks$/,
    'verification/security/install-firewall': /^Socket Firewall Free \(`sfw`\) or Aikido Safe Chain$/,
    'verification/security/aikido-platform': /^Aikido free tier$/,
    'verification/human_review/coderabbit-cli': /^CodeRabbit CLI \(`coderabbit review`, free and rate-limited\)$/,
    'stack/data/convex': /^`npx --no-install convex insights --json --deployment-name <name>`, naming the existing Cloud deployment \(the fetch reads health data/,
  };
  assert.match(table, /record "deployment health unmeasured"; never count it as a pass/, 'an unrunnable insights check is never a pass');
  const convexRow = table.split('\n').find(line => line.endsWith('| `stack/data/convex` |'));
  assert.doesNotMatch(convexRow, /--prod/, 'the insights command names its deployment; --prod anywhere in the row can reach the provisioning endpoint');
  assert.match(table, /a deployment's deploy key in `CONVEX_DEPLOY_KEY` \(production or dev\) set beside `CONVEX_OVERRIDE_ACCESS_TOKEN` fetches insights for the key's deployment and ignores the named one, so unset `CONVEX_DEPLOY_KEY` first/);
  assert.deepEqual(Object.keys(rows).sort(), Object.keys(SCANNERS).sort());
  for (const [id, scanner] of Object.entries(SCANNERS)) {
    const [domain, areaId, optionId] = id.split('/');
    assert.ok(area(domain, areaId).options.some(o => o.id === optionId), `${id} is a catalogue option`);
    assert.match(rows[id], scanner, `${id}: names its scanner`);
  }
  assert.doesNotMatch(table, /MCP/, 'the Aikido free tier has no MCP server');
});

// Paradigm shifts (0.37.0): a revisit is answered with measurements and a stamp, never a bare re-stamp.
test('the mechanic answers revisit and recheck due with a measured call, stamps every record, and runs a rethink pass', () => {
  const skill = read('SKILL.md'), brownfield = read('brownfield.md');
  assert.match(skill, /^\| `revisit` \| A catalogue shift since the record's `reviewed_epoch` may change its answer \|/m);
  assert.match(skill, /keep and re-stamp, upgrade in place, or make a two-sided call/);
  assert.match(skill, /stamped `reviewed_epoch` \(1 unless `eng catalogue` shows `\(epoch N\)`\) and `reviewed_on` \(review date, YYYY-MM-DD\)/);
  assert.match(skill, /a `recheck due:` entry stays open until re-stamped with a measured reason or made a call/);
  const example = YAML.parse(/```yaml\n([\s\S]*?)```/.exec(skill)[1]).decisions.system_of_record;
  assert.equal(example.reviewed_epoch, 1);
  assert.match(example.reviewed_on, /^\d{4}-\d{2}-\d{2}$/);
  const rethink = brownfield.split('**Revisit, recheck and rethink.**')[1];
  assert.ok(rethink, 'brownfield has the revisit paragraph');
  for (const step of [/\*\*keep\*\*/, /\*\*in-place\*\* call/, /\*\*two-sided\s+call\*\* per step 3/, /never without a measured\s+reason/, /`eng scan --rethink`/, /re-measures each not-applicable area/])
    assert.match(rethink, step);
});


// 0.39.0: the anti-memory rule comes first, before any playbook, so an agent reads it before it wires anything.
test('SKILL.md says up front to look an option up, check the installed version and read how and pointers, never memory', () => {
  const skill = read('SKILL.md');
  const rule = skill.indexOf('**Never wire, configure or audit a catalogue tool from training memory');
  assert.ok(rule > 0 && rule < skill.indexOf('## When to use'), 'the rule comes before the playbooks');
  const text = skill.slice(rule, skill.indexOf('## When to use'));
  for (const step of [/`eng catalogue <domain>\/<area>\/<option>`/, /check the version installed \(in the repo or the harness; in a new repo,\s+pick the release first\)/, /`how`\s+\(`guide` first\)/,
    /live `pointers` \(`docs`, `llms_txt`, `skill`,\s+`tooling`, `muse`\)/, /follow the installed release and note the gap/])
    assert.match(text, step);
});

// 0.47.0: a real audit recorded a layout as-is on a flat repo, graded 6 of 13 failure modes and skipped how.traps.
test('brownfield audits in passes, records as-is only on a full match, and grades every failure mode in a table', () => {
  const brownfield = read('brownfield.md');
  for (const pass of [/\*\*Inventory\.\*\*/, /\*\*Domain sweeps\*\*, stack, then verification, then delivery/, /open every file its `how\.contract`\s+and each `how\.traps` entry touch \(config, workflows, the code that calls the tool\)/,
    /grade every entry wall, ratchet, prose-only or uncovered/, /reread it fresh and read-only: no \*Record as-is\*\s+line overclaims, every failure mode has a row, and every installed tool with `how:` has a \*Traps checked\* line/,
    /never count by hand/])
    assert.match(brownfield, pass);
  assert.match(brownfield, /only when the\s+code, layout and enforcement already satisfy the adopted option's `name` and `how\.contract`, never because its `when`\s+fits/);
  assert.match(brownfield, /A flat `src\/convex\/` is not `verification\/boundaries\/single-convex-app-layout`/);
  assert.match(brownfield, /Workflow YAML alone is not `delivery\/ci_gate\/github-gate`/);
  const template = brownfield.split('```markdown')[1].split('```')[0];
  assert.match(template, /## Traps checked\n<One line per installed tool with `how:`: its option, then each trap hit/);
  assert.match(template, /## Failure modes\n\| id \| grade \| evidence \|/);
  assert.match(template, /One row per `eng catalogue --failures` entry, none skipped/);
  assert.match(template, /meet the adopted option's name and how\.contract/);
});

// 0.54.0 (Core task p576ee61): a large brownfield audit trusted a stale checkout, pitched multi-month rewrites at the
// weight of a version-trap fix, and graded a shrinking suppression baseline as uncovered.
test('the mechanic preflights the checkout, splits brownfield calls into two tiers, and credits a ratchet', () => {
  const skill = read('SKILL.md'), brownfield = read('brownfield.md');
  for (const text of [skill, brownfield]) {
    assert.match(text, /\*\*Preflight\.\*\* Read the scan's `git:` line/);
    assert.match(text, /HEAD differs from `origin\/<default>`/);
    assert.match(text, /reinstall/, 'local install drift is a reinstall, never a call');
    assert.match(text, /Tier 1, the safety floor/);
    assert.match(text, /Tier 2, stack, layout and paradigm shifts/);
    assert.match(text, /`migrate_when` trigger\s+fired/);
    assert.match(text, /ratchet/);
  }
  assert.doesNotMatch(skill, /it never softens the call/);
  assert.doesNotMatch(brownfield, /Blast radius never softens it/);
  assert.match(brownfield, /Blast radius never excuses these/);
  assert.match(brownfield, /Any other `rejected` option in use is a Tier 2 removal call, never a keep/);
  assert.match(brownfield, /`baseline pass:` line, or an `undecided, files already show an option` block/);
  const template = brownfield.split('```markdown')[1].split('```')[0];
  assert.match(template, /## Call 1 \(Tier 1\)\./);
  assert.match(template, /## Keep \(Tier 2\)\n<One line per working pick/);
  assert.match(template, /wall, ratchet, prose-only or uncovered/);
});
