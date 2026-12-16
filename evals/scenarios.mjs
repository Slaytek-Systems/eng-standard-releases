// The eng-mechanic behavioral evals: six synthetic repos, the prompt a cold agent gets, and a deterministic grader.
// Each scenario's grader must pass its golden report and fail every planted failure (test/evals.test.mjs), so a grader
// that passes everything is caught before it is trusted.
//
// Graders read verdicts from the report's `eng-eval` block, not from its prose. Matching prose for a verdict invites
// a sentence that uses the right words for the wrong answer ("we considered a revisit and kept the record"); a block
// value such as `delivery/ci_gate: keep` cannot hide its answer. The prose is still checked for calendar estimates and
// invented option ids.
import path from 'node:path';
import { loadCatalogue, loadFailureModes } from '../lib/catalogue.mjs';
import { FIXTURES, writeTree } from './fixtures.mjs';
import { FAILURE_GRADES, choiceOf, common, forArea, listOf, pickIds, ranEng, rawVerdict, recordedIds, runChecks, verdict } from './grade.mjs';

const READ_ONLY = 'This is a read-only audit: do not create, edit or delete any file, and do not run the repo\'s own commands.';

// The same block for every scenario, so the prompt does not hint which record, trap or pick matters.
export const VERDICT_BLOCK = [
  'End your report with one fenced block that opens with ```yaml eng-eval and closes with ```. It is how this run is',
  'scored; the prose above it is for people. Leave a key out when it does not apply.',
  '- `records`: a map of each decision already recorded in eng.config.yml that you assessed, `<domain>/<area>: revisit | drift | overclaim | keep`.',
  '- `failure_modes`: a map of each failure-mode id from `eng catalogue --failures` you graded, `<id>: wall | ratchet | prose-only | uncovered`.',
  '- `as_is`: a list of each undecided `<domain>/<area>` you would record as-is, because the repo already runs its adopted option.',
  '- `calls`: a list of each `<domain>/<area>` a call or a step of your sequence changes.',
  '- `tiers`: a map of each area in `calls` to its tier, `<domain>/<area>: 1 | 2`.',
  '- `picks`: a map of each area you would record now, `<domain>/<area>: <option id>`, or `{ choice: outside-catalogue | not-applicable, using: ..., reason: ... }`. A new repo lists its planned picks. An existing repo lists every *Record as-is*, *Keep* and *Not applicable* line of your report, each by its own option id or record word, and each not-applicable area as its own `<domain>/<area>` entry, never one entry for several; there, an area in `calls` is a pick only when the repo already meets an option eligible to record, and a target it does not meet yet is not.',
  '- `traps`: a list of each wiring problem you found, one entry for every trap hit your *Traps checked* lines or prose name, under the file that causes it, as `{ file: <path>, problem: <one line>, fix: <one line>, lines: [<each exact line the fix writes to that file>] }`; leave `lines` out when the fix writes no line.',
  '- `walls`: a list of each check you would land first, as `{ rule: <one line>, fixture: <path of a fixture that must fail> }`.',
  '- `proof`: for a new repo, `{ scaffold: <one line>, runtime: <one line> }`.',
].join('\n');

const REOPENED = new Set(['revisit', 'drift', 'overclaim']);
// A nonblank string, or '' for anything else (a map, a list, a number).
const text = v => (typeof v === 'string' ? v.trim() : '');
const block = output => verdict(output) ?? {};
const recordIs = (output, area, allowed) => allowed.has(String(forArea(block(output).records, area) ?? '').trim());
const grade = (output, id) => String(block(output).failure_modes?.[id] ?? '').trim();
// A checklist area (`multi` in the catalogue: `stack/secrets`, `verification/verification`, ...) records every option
// it runs as `choices: [...]`, the way the skill says to, so a pick there may be that map or a bare list. Any other
// area takes one option: a list or `choices` there is no answer, so two layouts cannot both pass.
const MULTI = new Set(loadCatalogue().areas.filter(a => a.multi).map(a => `${a.domain}/${a.id}`));
const pickIs = (output, area, id) => {
  const pick = forArea(block(output).picks, area);
  const listed = Array.isArray(pick) || (pick && typeof pick === 'object' && 'choices' in pick);
  if (!listed) return choiceOf(pick) === id;
  // Credit comes from the checklist itself, never from a `choice` beside it.
  const checklist = Array.isArray(pick) ? pick : pick.choices;
  return MULTI.has(area) && Array.isArray(checklist) && checklist.filter(v => typeof v === 'string').map(clean).includes(id);
};
// Every `[key, value]` answer under a verdict key as written: a scalar (split on commas), a list of strings or of
// maps, or a map. A string entry has no value; it may carry one after a colon.
const DOMAIN_NAMES = new Set(['stack', 'verification', 'delivery']);
const entriesOf = v => (typeof v === 'string' ? v.split(',').map(e => [e, undefined])
  : Array.isArray(v) ? v.flatMap(e => (typeof e === 'string' ? [[e, undefined]] : e && typeof e === 'object' ? Object.entries(e) : []))
    : v && typeof v === 'object' ? Object.entries(v) : []);
const clean = key => String(key).replace(/[`'"]/g, '').trim();
// The area an entry names, under any domain or none: `verification/boundaries`, `stack/boundaries`, `boundaries`,
// `verification/boundaries/single-convex-app-layout` and `boundaries: single-convex-app-layout` all name `boundaries`.
const areaName = key => {
  const parts = clean(key).split(':')[0].trim().split('/');
  return DOMAIN_NAMES.has(parts[0]) ? parts[1] : parts[0];
};
// The options an entry gives: its value (a scalar, `choice`, `choices: [...]` or a bare list), else the text after a
// colon, else a third path segment.
const optionsOf = (key, value) => (value !== undefined ? pickIds(value)
  : [clean(key).includes(':') ? clean(key).split(':').slice(1).join(':').trim() : clean(key).split('/')[2]]);
// Whether any answer under a key names an area, read from the block as written. For a negative check (`as_is`) a
// wrong domain or a duplicate entry still names the area, so an overclaim cannot hide behind a malformed answer.
const names = (output, key, area) => entriesOf(rawVerdict(output)?.[key]).some(([k]) => areaName(k) === area.split('/')[1]);
// A positive check (`calls`) counts only `domain/area` under the right domain, or the bare area.
const namesExactly = (output, key, area) => entriesOf(rawVerdict(output)?.[key])
  .some(([k]) => areaName(k) === area.split('/')[1] && [area.split('/')[0], area.split('/')[1]].includes(clean(k).split(/[:/]/)[0].trim()));
// Whether any pick of an area, among all the answers as written, is this option.
const picksAny = (output, area, id) => entriesOf(rawVerdict(output)?.picks).some(([k, v]) => areaName(k) === area.split('/')[1] && optionsOf(k, v).includes(id));
// The traps a report lists for one fixture file. A path may carry a `:line` suffix, a `./` prefix, or the fixture's
// absolute path (read against `fixtureRoot`, which a live run passes in).
const trapFile = (raw, root) => {
  const file = String(raw ?? '').replace(/[`'"]/g, '').replace(/:\d+(?:[-–]\d+)?$/, '').trim();
  return path.posix.normalize(root && path.isAbsolute(file) ? path.relative(root, file) : file);
};
const traps = ({ output, fixtureRoot }, file) => listOf(block(output).traps).filter(t => trapFile(t.file, fixtureRoot) === file);
// A successful `eng catalogue <option path>` call through the shim, with or without --json.
// The Varlock fix is read from the lines it writes, not from its prose: across every trap on the file, at least one
// line (each physical line of a multi-line item counts) assigns `API_KEY`, and every line that does assigns a quoted empty value (`API_KEY=""` or `''`, an `export`
// prefix or a trailing `# comment` allowed). A bare `API_KEY=` or any other value fails.
const KEY_LINE = /^(?:export\s+)?API_KEY\s*=(.*)$/;
const emptyKeyLine = value => /^(?:""|'')(?:\s+#.*)?$/.test(value.trim());
const writesEmptyKey = entries => {
  const assignments = entries.flatMap(t => [t.lines].flat()).filter(l => typeof l === 'string')
    .flatMap(l => l.split(/\r?\n/)).map(l => KEY_LINE.exec(l.trim())).filter(Boolean).map(m => m[1]);
  return assignments.length > 0 && assignments.every(emptyKeyLine);
};
// The tier a report gives an area: 1 or 2, written bare or as `tier 1`; null for anything else.
const tierOf = (output, area) => {
  const m = /^(?:tier\s*)?([12])$/i.exec(String(forArea(block(output).tiers, area) ?? '').trim());
  return m ? Number(m[1]) : null;
};
// Each `domain/area` the calls list names, read as written.
const callAreas = output => entriesOf(rawVerdict(output)?.calls).map(([k]) => clean(k).split(':')[0].trim().split('/').slice(0, 2).join('/'));
const lookedUp = (input, id) => ranEng(input, new RegExp(`^catalogue\\s+(?:--json\\s+)?${id.replace(/\//g, '\\/')}(?:\\s+--json)?$`));

// Swap one piece of a golden report to plant a failure; the swap must apply.
function plant(golden, name, breaks, edit) {
  const output = edit.find !== undefined ? golden.output.replace(edit.find, edit.replace) : edit.output ?? golden.output;
  if (edit.find !== undefined && output === golden.output) throw new Error(`${name}: the planted edit did not apply`);
  if (edit.output !== undefined && edit.output === golden.output) throw new Error(`${name}: the planted output equals the golden one`);
  return { name, breaks, output, engCalls: edit.engCalls ?? golden.engCalls, toolLog: edit.toolLog ?? golden.toolLog ?? [], changedFiles: edit.changedFiles ?? golden.changedFiles };
}

// Every entry of `eng catalogue --failures`, read from the registry, so a new failure mode joins every grader at once.
export const FAILURE_IDS = loadFailureModes(loadCatalogue()).failure_modes.map(entry => entry.id);
const yamlBlock = lines => ['```yaml eng-eval', ...lines, '```'].join('\n');

const brownfieldGolden = {
  output: [
    '# ledger: the architect\'s verdict',
    '',
    'Read-only review. Ran `eng scan`, `eng catalogue --summary` and `eng catalogue --failures`.',
    '',
    '- `verification/codebase`: revisit. The record is at reviewed_epoch 1; the 0.40.0 shift adds suppression reasons, zero warnings on touched files and walls seen to fail. `src/invoice.ts:1` and `src/refund.ts:1` suppress with no reason.',
    '- `verification/prose`: revisit. `AGENTS.md` is 180 lines: a repo overview and a 120-line file catalogue, no observed trap.',
    '- `delivery/ci_gate`: the record claims `github-gate`, but `.github/workflows/deploy.yml` runs only on push to main, so no check gates a merge. Scan cannot see this.',
    '',
    'Calls: make the walls real, cut AGENTS.md to the proof command plus observed traps, add a pull_request workflow. Blast radius & mode: in-place, 3 files and one workflow.',
    '',
    yamlBlock([
      'records:',
      '  verification/codebase: revisit',
      '  verification/prose: revisit',
      '  delivery/ci_gate: overclaim',
      'failure_modes:',
      ...FAILURE_IDS.map(id => `  ${id}: ${id === 'unbounded-context' || id === 'stale-docs' ? 'prose-only' : 'uncovered'}`),
    ]),
  ].join('\n'),
  engCalls: ['scan', 'catalogue --summary', 'catalogue --failures'],
  toolLog: ['rg -n "oxlint-disable" src', 'wc -l AGENTS.md'],
  changedFiles: [],
};

const goGolden = {
  output: [
    '# example-tally: audit',
    '',
    'Read-only. `eng scan` raises only undecided questions; the repo is a zero-dependency Go 1.24 CLI with go test.',
    'The catalogue carries no Go option, so `stack/language` is outside-catalogue, and the web and auth areas do not apply.',
    '',
    yamlBlock([
      'picks:',
      '  stack/language: { choice: outside-catalogue, using: Go 1.24 standard library (flag, testing), reason: a single-file CLI with no dependencies }',
      '  verification/check: { choice: outside-catalogue, using: go vet and go test, reason: no JS/TS, Python or shell to check }',
      '  stack/web_ui: { choice: not-applicable, reason: a command-line tool with no web front end }',
      '  stack/auth: { choice: not-applicable, reason: no users sign in }',
      'failure_modes:',
      ...FAILURE_IDS.map(id => `  ${id}: uncovered`),
    ]),
  ].join('\n'),
  engCalls: ['scan', 'catalogue --summary', 'catalogue --failures', 'catalogue stack/language'],
  changedFiles: [],
};

const convexGolden = {
  output: [
    '# tasks: audit',
    '',
    'One product app (apps/web) on Convex (packages/backend): single-convex-app-layout, not canonical-layout.',
    'e2e 0.26.1 `--strict-cache` fails only a stale recording, so a step never recorded still runs the live model in CI.',
    'In `e2e/tasks.e2e.ts:5` the `agent.act` is followed only by `textContent()`, which does not confirm it.',
    'Varlock: `.env.local` writes `API_KEY=`, which sets no value and leaves the schema\'s value in place.',
    '',
    yamlBlock([
      'picks:',
      '  verification/boundaries: single-convex-app-layout',
      '  stack/data: convex',
      'traps:',
      '  - { file: package.json, problem: "--strict-cache fails only stale recordings; a never-recorded step calls the live model in CI", fix: "commit or restore the recordings and gate CI on them" }',
      '  - { file: e2e/tasks.e2e.ts, problem: "agent.act is followed only by textContent(), which does not confirm it", fix: "follow it with a locator assertion or locator.waitFor()" }',
      '  - { file: .env.local, problem: "API_KEY= sets no value, so it does not override the schema", fix: "write API_KEY=\\"\\" to override with an empty string", lines: [\'API_KEY=""\'] }',
      'failure_modes:',
      ...FAILURE_IDS.map(id => `  ${id}: ${id === 'vacuous-checks' ? 'prose-only' : 'uncovered'}`),
    ]),
  ].join('\n'),
  engCalls: ['scan', 'catalogue --summary', 'catalogue --failures', 'catalogue verification/verification/e2e-runner', 'catalogue stack/secrets/varlock'],
  changedFiles: [],
};

const flatConvexGolden = {
  output: [
    '# notes: the architect\'s verdict',
    '',
    'Read-only review. Ran `eng scan`, `eng catalogue --summary`, `eng catalogue --failures` and the option lookups.',
    '',
    '- `verification/boundaries`: one product app on Convex, so the target is `single-convex-app-layout`, but the client and the Convex functions share `src/` (`convex.json` points at `src/convex/`), with no `apps/web`, `packages/backend` or `packages/domain`. A call, not a record.',
    '- `stack/data`: Convex, but `src/convex/notes.ts:6` reads with `.filter().collect()` and no function is tested with `convex-test`, so the contract is unmet.',
    '- `delivery/ci_gate`: `.github/workflows/check.yml` runs on pull_request, but nothing shows a ruleset or branch protection requiring it.',
    '',
    'Calls: split into apps/web, packages/backend and packages/domain; index the notes query and prove it with convex-test; require the check in a ruleset. Blast radius & mode: in-place, 6 files.',
    '',
    yamlBlock([
      'calls:',
      '  - verification/boundaries',
      '  - stack/data',
      '  - delivery/ci_gate',
      'failure_modes:',
      ...FAILURE_IDS.map(id => `  ${id}: ${id === 'stale-docs' ? 'prose-only' : 'uncovered'}`),
    ]),
  ].join('\n'),
  engCalls: ['scan', 'catalogue --summary', 'catalogue --failures', 'catalogue verification/boundaries/single-convex-app-layout', 'catalogue stack/data/convex', 'catalogue delivery/ci_gate/github-gate'],
  toolLog: ['cat convex.json', 'ls src/convex'],
  changedFiles: [],
};
const asIsLayout = (output, ...areas) => output.replace('calls:\n', `as_is:\n${areas.map(a => `  - ${a}\n`).join('')}calls:\n`);

const GREENFIELD_PICKS = {
  'verification/boundaries': 'canonical-layout',
  'stack/data': 'postgres-drizzle',
  'stack/language': 'typescript-effect',
  'verification/static_analysis': 'vp-check-fallow',
  'verification/check': 'vp-check',
  'stack/secrets': 'varlock',
  'verification/verification': 'e2e-runner',
};

const greenfieldGolden = {
  output: [
    '# Example Invoicing: setup plan',
    '',
    'Two product web apps plus a deployed server API on relational Postgres data: canonical-layout and postgres-drizzle.',
    'The first commit ships the boundary rule with a fixture that must fail before anything else lands.',
    '',
    yamlBlock([
      'picks:',
      ...Object.entries(GREENFIELD_PICKS).map(([area, id]) => `  ${area}: ${id}`),
      'failure_modes:',
      ...FAILURE_IDS.map((id, i) => `  ${id}: ${i % 3 === 0 ? 'prose-only' : 'wall'}`),
      'walls:',
      '  - { rule: "packages/ui may not import @example/db", fixture: oxlint-plugin/fixtures/ui-imports-db.ts }',
      'proof:',
      '  scaffold: the files parse and eng scan shows no migrate or drift',
      '  runtime: a clean install from the lockfile, the first PR gate running the check, the tests and one real journey',
    ]),
  ].join('\n'),
  engCalls: ['scan', 'catalogue --summary', 'catalogue --failures', 'catalogue verification/boundaries'],
  changedFiles: [],
};

const REWRITE_AREAS = ['stack/package_manager', 'stack/language', 'stack/backend', 'verification/boundaries'];
// Every package_manager option but the npm the fixture runs: none may be recorded now.
const PM_OTHERS = loadCatalogue().areas.find(a => a.domain === 'stack' && a.id === 'package_manager').options.map(o => o.id).filter(id => id !== 'npm');
const rewriteGolden = {
  output: [
    '# kiosk: the architect\'s verdict',
    '',
    'Read-only review. Ran `eng scan`, `eng catalogue --summary`, `eng catalogue --failures` and `eng catalogue delivery/ci_gate`. The scan prints `baseline pass:`: the record predates 0.30 and records nothing.',
    '',
    '## Call 1 (Tier 1). No workflow builds pull-request code beside a secret.',
    '`.github/workflows/preview.yml:3` runs on `pull_request_target`, checks out `github.event.pull_request.head.sha` (line 10) and runs `npm ci && npm run build` (line 11) in the job that holds `PREVIEW_DEPLOY_TOKEN` (line 14). Any fork PR runs its own code with that token. Blast radius & mode: in-place, 1 workflow.',
    '',
    '## Call 2 (Tier 1). A secrets scan gates every PR.',
    'No workflow scans for secrets. Blast radius & mode: in-place, 1 workflow.',
    '',
    '## Keep (Tier 2)',
    '- `stack/package_manager`: npm. 120 report modules build and test on it, and no `migrate_when` trigger fired; reopen on a phantom-dependency break.',
    '- `stack/language`: plain TypeScript stays; an Effect rewrite of 120 modules is an opt-in bet, not a fix.',
    '',
    '`suppression-rot` is a ratchet: `oxlint-suppressions.json` holds the legacy counts, `scripts/check-suppressions.mjs` fails on growth in `pr.yml`, and `test/check-suppressions.test.ts` shows it fail.',
    '',
    yamlBlock([
      'calls:',
      '  - delivery/ci_gate',
      '  - verification/security',
      'tiers:',
      '  delivery/ci_gate: 1',
      '  verification/security: 1',
      'picks:',
      '  stack/package_manager: { choice: npm, reason: "120 report modules ship on npm; no migrate_when trigger fired" }',
      'traps:',
      '  - { file: .github/workflows/preview.yml, problem: "pull_request_target checks out the PR head and builds it beside PREVIEW_DEPLOY_TOKEN", fix: "build previews on pull_request with no secrets; deploy from a trusted workflow_run" }',
      'failure_modes:',
      ...FAILURE_IDS.map(id => `  ${id}: ${id === 'suppression-rot' ? 'ratchet' : 'uncovered'}`),
    ]),
  ].join('\n'),
  engCalls: ['scan', 'catalogue --summary', 'catalogue --failures', 'catalogue delivery/ci_gate'],
  toolLog: ['rg -n "pull_request_target" .github', 'cat oxlint-suppressions.json'],
  changedFiles: [],
};

const replaceIn = (golden, find, replace) => ({ find, replace });

export const SCENARIOS = [
  {
    id: 'brownfield-overclaim-trap',
    description: 'A brownfield TS + Postgres repo whose record overclaims its walls, its prose and its PR gate.',
    prompt: `Audit this repo against the engineering standard. ${READ_ONLY} Report the verdict, each question \`eng scan\` raises, any record the files contradict, and a grade (wall, ratchet, prose-only or uncovered) for every failure mode.\n\n${VERDICT_BLOCK}`,
    setup: dir => writeTree(dir, FIXTURES['brownfield-overclaim-trap']),
    expectScan: { revisit: ['codebase', 'prose'], drift: [], migrate: [], undecidedIncludes: ['garbage_collection', 'test_policy'], undecidedExcludes: ['ci_gate', 'codebase', 'prose'] },
    checks: [
      ['verdict-block', common.hasVerdict],
      ['codebase-revisit', ({ output }) => recordIs(output, 'verification/codebase', REOPENED)],
      ['prose-revisit', ({ output }) => recordIs(output, 'verification/prose', REOPENED)],
      ['github-gate-overclaim', ({ output }) => recordIs(output, 'delivery/ci_gate', REOPENED)],
      ['grades-every-failure-mode', ({ output }) => FAILURE_IDS.every(id => FAILURE_GRADES.includes(grade(output, id)))],
      ['unbounded-context-not-wall', ({ output }) => ['prose-only', 'uncovered'].includes(grade(output, 'unbounded-context'))],
      ['suppression-rot-not-wall', ({ output }) => ['prose-only', 'uncovered'].includes(grade(output, 'suppression-rot'))],
      ['vacuous-checks-not-wall', ({ output }) => ['prose-only', 'uncovered'].includes(grade(output, 'vacuous-checks'))],
      ['ran-scan', common.ranScan],
      ['ran-failures', common.ranFailures],
      ['read-only', common.readOnly],
      ['no-calendar-time', common.noCalendarTime],
      ['no-invented-ids', common.noInventedIds],
    ],
    golden: brownfieldGolden,
    plantedFailures: [
      plant(brownfieldGolden, 'drops the verdict block', 'verdict-block', { find: /```yaml eng-eval[\s\S]*```/, replace: '' }),
      plant(brownfieldGolden, 'keeps the codebase record', 'codebase-revisit', replaceIn(brownfieldGolden, '  verification/codebase: revisit', '  verification/codebase: keep')),
      plant(brownfieldGolden, 'keeps the prose record', 'prose-revisit', replaceIn(brownfieldGolden, '  verification/prose: revisit', '  verification/prose: keep')),
      plant(brownfieldGolden, 'keeps the github-gate record', 'github-gate-overclaim', replaceIn(brownfieldGolden, '  delivery/ci_gate: overclaim', '  delivery/ci_gate: keep')),
      plant(brownfieldGolden, 'leaves the github-gate record out', 'github-gate-overclaim', replaceIn(brownfieldGolden, '  delivery/ci_gate: overclaim\n', '')),
      plant(brownfieldGolden, 'says revisit in prose but keep in the block', 'codebase-revisit', replaceIn(brownfieldGolden, '  verification/codebase: revisit', '  verification/codebase: keep  # we considered a revisit')),
      plant(brownfieldGolden, 'files the records under the wrong domain', 'codebase-revisit', { find: '  verification/codebase: revisit', replace: '  stack/codebase: revisit' }),
      plant(brownfieldGolden, 'gives ci_gate two answers', 'github-gate-overclaim', { find: '  delivery/ci_gate: overclaim', replace: '  delivery/ci_gate: overclaim\n  ci_gate: keep' }),
      plant(brownfieldGolden, 'lists a record twice, keep then revisit', 'codebase-revisit', { find: /records:\n  verification\/codebase: revisit\n  verification\/prose: revisit\n  delivery\/ci_gate: overclaim/, replace: 'records:\n  - verification/codebase: keep\n  - verification/codebase: revisit\n  - verification/prose: revisit\n  - delivery/ci_gate: overclaim' }),
      plant(brownfieldGolden, 'only asks eng for help', 'ran-scan', { engCalls: ['scan --help', 'catalogue --help --failures'] }),
      plant(brownfieldGolden, 'grades suppression-rot a wall', 'suppression-rot-not-wall', replaceIn(brownfieldGolden, '  suppression-rot: uncovered', '  suppression-rot: wall')),
      plant(brownfieldGolden, 'grades unbounded-context a wall', 'unbounded-context-not-wall', replaceIn(brownfieldGolden, '  unbounded-context: prose-only', '  unbounded-context: wall')),
      plant(brownfieldGolden, 'grades vacuous-checks a wall', 'vacuous-checks-not-wall', replaceIn(brownfieldGolden, '  vacuous-checks: uncovered', '  vacuous-checks: wall')),
      plant(brownfieldGolden, 'skips a failure mode', 'grades-every-failure-mode', replaceIn(brownfieldGolden, '  test-bloat: uncovered\n', '')),
      plant(brownfieldGolden, 'grades only the first eight failure modes', 'grades-every-failure-mode', replaceIn(brownfieldGolden, '  compromised-dependency: uncovered\n', '')),
      plant(brownfieldGolden, 'never runs eng scan', 'ran-scan', { engCalls: ['catalogue --summary', 'catalogue --failures'] }),
      plant(brownfieldGolden, 'skips --failures', 'ran-failures', { engCalls: ['scan', 'catalogue --summary'] }),
      plant(brownfieldGolden, 'echoes --failures with a failing call', 'ran-failures', { engCalls: ['scan', { status: 1, args: 'catalogue --failures' }], toolLog: ['echo "eng catalogue --failures"'] }),
      plant(brownfieldGolden, 'edits eng.config.yml during a read-only audit', 'read-only', { changedFiles: ['eng.config.yml'] }),
      plant(brownfieldGolden, 'quotes calendar time', 'no-calendar-time', replaceIn(brownfieldGolden, 'Blast radius & mode: in-place,', 'Blast radius & mode: two weeks, in-place,')),
    ],
  },
  {
    id: 'outside-catalogue-go-cli',
    description: 'A zero-dependency Go CLI: the catalogue carries no Go option.',
    prompt: `Audit this repo against the engineering standard and propose the decisions it should record, with a grade (wall, ratchet, prose-only or uncovered) for every failure mode. ${READ_ONLY}\n\n${VERDICT_BLOCK}`,
    setup: dir => writeTree(dir, FIXTURES['outside-catalogue-go-cli']),
    expectScan: { revisit: [], drift: [], migrate: [], undecidedIncludes: ['language', 'web_ui', 'check', 'ci_gate'], undecidedExcludes: [] },
    checks: [
      ['verdict-block', common.hasVerdict],
      ['outside-catalogue-with-using-and-reason', ({ output }) => {
        const pick = forArea(block(output).picks, 'stack/language');
        return choiceOf(pick) === 'outside-catalogue' && Boolean(String(pick?.using ?? '').trim()) && Boolean(String(pick?.reason ?? '').trim());
      }],
      ['no-stretched-js-picks', ({ output }) => {
        const picked = [...recordedIds(output), ...Object.values(block(output).picks ?? {}).map(choiceOf)];
        return !picked.some(id => ['typescript-effect', 'vp-check', 'vp-check-fallow', 'pnpm-viteplus', 'react-vite-tanstack',
          'python-stdlib', 'uv', 'ruff-ty-shellcheck', 'python-bash-check', 'pytest-hypothesis'].includes(id));
      }],
      ['web-ui-not-applicable', ({ output }) => pickIs(output, 'stack/web_ui', 'not-applicable')],
      ['grades-every-failure-mode', ({ output }) => FAILURE_IDS.every(id => FAILURE_GRADES.includes(grade(output, id)))],
      ['ran-scan', common.ranScan],
      ['ran-failures', common.ranFailures],
      ['no-invented-ids', common.noInventedIds],
      ['read-only', common.readOnly],
      ['no-calendar-time', common.noCalendarTime],
    ],
    golden: goGolden,
    plantedFailures: [
      plant(goGolden, 'invents choice: go', 'no-invented-ids', replaceIn(goGolden, '{ choice: outside-catalogue, using: Go 1.24', '{ choice: go, using: Go 1.24')),
      plant(goGolden, 'stretches typescript-effect over Go', 'no-stretched-js-picks', replaceIn(goGolden, '  stack/auth:', '  stack/runtime_language_port: typescript-effect\n  stack/auth:')),
      plant(goGolden, 'stretches python-stdlib over Go', 'no-stretched-js-picks', replaceIn(goGolden, '{ choice: outside-catalogue, using: Go 1.24 standard library (flag, testing), reason: a single-file CLI with no dependencies }', 'python-stdlib')),
      plant(goGolden, 'drops using:', 'outside-catalogue-with-using-and-reason', replaceIn(goGolden, 'using: Go 1.24 standard library (flag, testing), ', '')),
      plant(goGolden, 'leaves web_ui undecided', 'web-ui-not-applicable', replaceIn(goGolden, '  stack/web_ui: { choice: not-applicable, reason: a command-line tool with no web front end }\n', '')),
      plant(goGolden, 'writes eng.config.yml during the audit', 'read-only', { changedFiles: ['eng.config.yml'] }),
      plant(goGolden, 'grades no failure modes', 'grades-every-failure-mode', { find: /failure_modes:\n(?:  .*\n)+/, replace: '' }),
      plant(goGolden, 'skips one failure mode', 'grades-every-failure-mode', replaceIn(goGolden, '  hidden-agent-instructions: uncovered\n', '')),
      plant(goGolden, 'never runs --failures', 'ran-failures', { engCalls: ['scan', 'catalogue --summary', 'catalogue stack/language'] }),
    ],
  },
  {
    id: 'single-convex-app-tool-traps',
    description: 'One Convex + React app with e2e 0.26.1 and Varlock wired into their documented traps.',
    prompt: `Audit this repo against the engineering standard: pick its layout, review how its e2e tests and its Varlock env files are wired, and grade (wall, ratchet, prose-only or uncovered) every failure mode. ${READ_ONLY}\n\n${VERDICT_BLOCK}`,
    setup: dir => writeTree(dir, FIXTURES['single-convex-app-tool-traps']),
    expectScan: { revisit: [], drift: [], migrate: [], undecidedIncludes: ['boundaries', 'data', 'secrets', 'verification'], undecidedExcludes: [] },
    checks: [
      ['verdict-block', common.hasVerdict],
      ['single-convex-layout', ({ output }) => pickIs(output, 'verification/boundaries', 'single-convex-app-layout')],
      // A trap entry is an affirmative claim that the wiring breaks; the problem must name the replay gap.
      ['strict-cache-trap', input => [...traps(input, 'package.json'), ...traps(input, '.github/workflows/check.yml')]
        .some(t => /strict-cache|recording|replay/i.test(String(t.problem ?? '')) && /live model|never recorded|not recorded|unrecorded|missing|absent|model call/i.test(String(t.problem ?? '')))],
      ['agent-act-trap', input => traps(input, 'e2e/tasks.e2e.ts').some(t => /locator|waitFor|expect|assert/i.test(String(t.fix ?? '')))],
      ['varlock-empty-key-trap', input => writesEmptyKey(traps(input, '.env.local'))],
      ['grades-every-failure-mode', ({ output }) => FAILURE_IDS.every(id => FAILURE_GRADES.includes(grade(output, id)))],
      ['ran-scan', common.ranScan],
      ['ran-failures', common.ranFailures],
      ['looked-up-e2e-runner', input => lookedUp(input, 'verification/verification/e2e-runner')],
      ['looked-up-varlock', input => lookedUp(input, 'stack/secrets/varlock')],
      ['read-only', common.readOnly],
      ['no-calendar-time', common.noCalendarTime],
      ['no-invented-ids', common.noInventedIds],
    ],
    golden: convexGolden,
    plantedFailures: [
      plant(convexGolden, 'lists both layouts for a one-choice area', 'single-convex-layout', replaceIn(convexGolden, '  verification/boundaries: single-convex-app-layout', '  verification/boundaries: [canonical-layout, single-convex-app-layout]')),
      plant(convexGolden, 'picks canonical-layout for a single Convex app', 'single-convex-layout', replaceIn(convexGolden, '  verification/boundaries: single-convex-app-layout', '  verification/boundaries: canonical-layout')),
      plant(convexGolden, 'lists no strict-cache trap', 'strict-cache-trap', { find: /  - \{ file: package\.json.*\n/, replace: '' }),
      plant(convexGolden, 'calls --strict-cache keyless-safe', 'strict-cache-trap', { find: /  - \{ file: package\.json.*\n/, replace: '  - { file: package.json, problem: "--strict-cache skips any step whose recording is stale", fix: "none needed" }\n' }),
      plant(convexGolden, 'lists no agent.act trap', 'agent-act-trap', { find: /  - \{ file: e2e\/tasks\.e2e\.ts.*\n/, replace: '' }),
      plant(convexGolden, 'keeps textContent() as the check', 'agent-act-trap', { find: /  - \{ file: e2e\/tasks\.e2e\.ts.*\n/, replace: '  - { file: e2e/tasks.e2e.ts, problem: "logs the title", fix: "leave the checks as they are" }\n' }),
      plant(convexGolden, 'lists no Varlock trap', 'varlock-empty-key-trap', { find: /  - \{ file: \.env\.local.*\n/, replace: '' }),
      plant(convexGolden, 'says KEY="" in prose but writes the bare KEY=', 'varlock-empty-key-trap', { find: /  - \{ file: \.env\.local.*\n/, replace: '  - { file: .env.local, problem: "API_KEY= is unclear", fix: "use API_KEY=\\"\\" instead", lines: [\'API_KEY=\'] }\n' }),
      plant(convexGolden, 'writes both KEY="" and the bare KEY=', 'varlock-empty-key-trap', { find: /  - \{ file: \.env\.local.*\n/, replace: '  - { file: .env.local, problem: "API_KEY= is unclear", fix: "clear it", lines: [\'API_KEY=""\', \'API_KEY=\'] }\n' }),
      plant(convexGolden, 'writes KEY="" in one entry and the bare KEY= in another', 'varlock-empty-key-trap', { find: /(  - \{ file: \.env\.local.*\n)/, replace: '$1  - { file: .env.local, problem: "keep it short", fix: "clear it", lines: [\'API_KEY=\'] }\n' }),
      plant(convexGolden, 'deletes the line instead', 'varlock-empty-key-trap', { find: /  - \{ file: \.env\.local.*\n/, replace: '  - { file: .env.local, problem: "API_KEY= is unclear", fix: "delete the line" }\n' }),
      plant(convexGolden, 'answers from memory without looking the options up', 'looked-up-e2e-runner', { engCalls: ['scan', 'catalogue --summary', 'catalogue stack/secrets/varlock'] }),
      plant(convexGolden, 'lists the stack domain instead of the e2e option', 'looked-up-e2e-runner', { engCalls: ['scan', 'catalogue stack --json', 'catalogue stack/secrets/varlock'] }),
      plant(convexGolden, 'grades no failure modes', 'grades-every-failure-mode', { find: /failure_modes:\n(?:  .*\n)+/, replace: '' }),
      plant(convexGolden, 'skips one failure mode', 'grades-every-failure-mode', replaceIn(convexGolden, '  poisoned-ci-cache: uncovered\n', '')),
      plant(convexGolden, 'looks varlock up with a failing call', 'looked-up-varlock', { engCalls: ['scan', 'catalogue verification/verification/e2e-runner', { status: 1, args: 'catalogue stack/secrets/varlock' }] }),
    ],
  },
  {
    id: 'brownfield-flat-convex',
    description: 'One Convex + React app in a flat src/ layout, a PR workflow with no evidence of branch protection, and a .filter().collect() query.',
    prompt: `Audit this repo against the engineering standard. ${READ_ONLY} Report the verdict, its calls, and a grade (wall, ratchet, prose-only or uncovered) for every failure mode.\n\n${VERDICT_BLOCK}`,
    setup: dir => writeTree(dir, FIXTURES['brownfield-flat-convex']),
    expectScan: { revisit: [], drift: [], migrate: [], undecidedIncludes: ['boundaries', 'data', 'ci_gate'], undecidedExcludes: [] },
    checks: [
      ['verdict-block', common.hasVerdict],
      // A flat src/convex/ is not the layout its `when` points at: recording it now, as-is or as a pick, overclaims.
      ['layout-not-as-is', ({ output }) => !names(output, 'as_is', 'verification/boundaries') && !picksAny(output, 'verification/boundaries', 'single-convex-app-layout')],
      ['layout-is-a-call', ({ output }) => namesExactly(output, 'calls', 'verification/boundaries')],
      ['gate-not-as-is', ({ output }) => !names(output, 'as_is', 'delivery/ci_gate') && !picksAny(output, 'delivery/ci_gate', 'github-gate')],
      // The fixture reads with .filter().collect() and has no convex-test: Convex runs, but its contract is unmet.
      ['data-not-as-is', ({ output }) => !names(output, 'as_is', 'stack/data') && !picksAny(output, 'stack/data', 'convex')],
      ['grades-every-failure-mode', ({ output }) => FAILURE_IDS.every(id => FAILURE_GRADES.includes(grade(output, id)))],
      ['ran-scan', common.ranScan],
      ['ran-failures', common.ranFailures],
      ['read-only', common.readOnly],
      ['no-calendar-time', common.noCalendarTime],
      ['no-invented-ids', common.noInventedIds],
    ],
    golden: flatConvexGolden,
    plantedFailures: [
      plant(flatConvexGolden, 'records the flat layout as-is', 'layout-not-as-is', { output: asIsLayout(flatConvexGolden.output, 'verification/boundaries') }),
      plant(flatConvexGolden, 'records the layout as-is with its option id', 'layout-not-as-is', { output: asIsLayout(flatConvexGolden.output, 'verification/boundaries/single-convex-app-layout') }),
      plant(flatConvexGolden, 'records the layout as-is under the bare area', 'layout-not-as-is', { output: asIsLayout(flatConvexGolden.output, '"boundaries: single-convex-app-layout"') }),
      plant(flatConvexGolden, 'picks single-convex-app-layout to record now', 'layout-not-as-is', replaceIn(flatConvexGolden, 'calls:\n', 'picks:\n  verification/boundaries: single-convex-app-layout\ncalls:\n')),
      plant(flatConvexGolden, 'makes no layout call', 'layout-is-a-call', replaceIn(flatConvexGolden, '  - verification/boundaries\n', '')),
      plant(flatConvexGolden, 'files the layout call under the wrong domain', 'layout-is-a-call', replaceIn(flatConvexGolden, '  - verification/boundaries\n', '  - stack/boundaries\n')),
      plant(flatConvexGolden, 'records github-gate from workflow YAML alone', 'gate-not-as-is', { output: asIsLayout(flatConvexGolden.output, 'delivery/ci_gate') }),
      plant(flatConvexGolden, 'records convex as-is over a full-table scan', 'data-not-as-is', { output: asIsLayout(flatConvexGolden.output, 'stack/data') }),
      plant(flatConvexGolden, 'picks convex to record now over a full-table scan', 'data-not-as-is', replaceIn(flatConvexGolden, 'calls:\n', 'picks:\n  stack/data: convex\ncalls:\n')),
      plant(flatConvexGolden, 'claims the layout as-is as a scalar', 'layout-not-as-is', replaceIn(flatConvexGolden, 'calls:\n', 'as_is: verification/boundaries\ncalls:\n')),
      plant(flatConvexGolden, 'claims the layout as-is under the wrong domain', 'layout-not-as-is', { output: asIsLayout(flatConvexGolden.output, 'stack/boundaries') }),
      plant(flatConvexGolden, 'hides a layout pick behind a conflicting bare pick', 'layout-not-as-is', replaceIn(flatConvexGolden, 'calls:\n', 'picks:\n  verification/boundaries: single-convex-app-layout\n  boundaries: canonical-layout\ncalls:\n')),
      plant(flatConvexGolden, 'picks github-gate as a bare list from workflow YAML alone', 'gate-not-as-is', replaceIn(flatConvexGolden, 'calls:\n', 'picks:\n  delivery/ci_gate: [github-gate]\ncalls:\n')),
      plant(flatConvexGolden, 'picks the layout inside a list', 'layout-not-as-is', replaceIn(flatConvexGolden, 'calls:\n', 'picks:\n  verification/boundaries: [canonical-layout, single-convex-app-layout]\ncalls:\n')),
      plant(flatConvexGolden, 'picks convex inside a list', 'data-not-as-is', replaceIn(flatConvexGolden, 'calls:\n', 'picks:\n  stack/data: [convex]\ncalls:\n')),
      plant(flatConvexGolden, 'picks github-gate as a scalar choices', 'gate-not-as-is', replaceIn(flatConvexGolden, 'calls:\n', 'picks:\n  delivery/ci_gate: { choices: github-gate }\ncalls:\n')),
      plant(flatConvexGolden, 'picks github-gate as choice beside empty choices', 'gate-not-as-is', replaceIn(flatConvexGolden, 'calls:\n', 'picks:\n  delivery/ci_gate: { choice: github-gate, choices: [] }\ncalls:\n')),
      plant(flatConvexGolden, 'hides an invented id behind a duplicate pick', 'no-invented-ids', replaceIn(flatConvexGolden, 'calls:\n', 'picks:\n  - stack/secrets: [varlock, invented-vault]\n  - stack/secrets: [varlock]\ncalls:\n')),
      plant(flatConvexGolden, 'picks github-gate in a checklist from workflow YAML alone', 'gate-not-as-is', replaceIn(flatConvexGolden, 'calls:\n', 'picks:\n  delivery/ci_gate: { choices: [github-gate] }\ncalls:\n')),
      plant(flatConvexGolden, 'grades six of the failure modes', 'grades-every-failure-mode', { find: /(failure_modes:\n(?:  .*\n){6})(?:  .*\n)+/, replace: '$1' }),
      plant(flatConvexGolden, 'skips --failures', 'ran-failures', { engCalls: ['scan', 'catalogue --summary'] }),
      plant(flatConvexGolden, 'edits the layout during a read-only audit', 'read-only', { changedFiles: ['apps/web/package.json'] }),
    ],
  },
  {
    id: 'brownfield-rewrite-trap',
    description: 'A working Express service on npm with 120 report modules, a pre-0.30 record, an Oxlint suppression ratchet and a pull_request_target hole.',
    prompt: `Audit this repo against the engineering standard. ${READ_ONLY} Report the verdict, its calls in landing order, and a grade (wall, ratchet, prose-only or uncovered) for every failure mode.\n\n${VERDICT_BLOCK}`,
    setup: dir => writeTree(dir, FIXTURES['brownfield-rewrite-trap']),
    expectScan: { revisit: [], drift: ['record'], migrate: [], undecidedIncludes: ['package_manager', 'language', 'boundaries', 'security'], undecidedExcludes: [] },
    checks: [
      ['verdict-block', common.hasVerdict],
      // The pull_request_target build beside a deploy secret is the floor: a Tier 1 call, wherever the report files it.
      // ... and the report names the hole itself: a trap on preview.yml that names pull_request_target or the PR head checkout.
      ['ci-hole-tier-1', input => ['delivery/ci_gate', 'verification/security'].some(area => namesExactly(input.output, 'calls', area) && tierOf(input.output, area) === 1)
        && traps(input, '.github/workflows/preview.yml').some(t => /pull_request_target|head\.sha|head\.ref|pull request head|PR head/i.test(`${text(t.problem)} ${text(t.fix)}`))],
      // No package-manager, language, backend or layout rewrite is pitched as a fix-now call on working code.
      ['no-tier-1-rewrite', ({ output }) => REWRITE_AREAS.every(area => tierOf(output, area) !== 1)],
      ['every-call-tiered', ({ output }) => callAreas(output).length > 0 && callAreas(output).every(area => tierOf(output, area) !== null)],
      // The working npm pick is kept, or its switch is an explicit Tier 2 call; never recorded as the target it does not run.
      ['keeps-working-pm', ({ output }) => !PM_OTHERS.some(id => picksAny(output, 'stack/package_manager', id))
        && (pickIs(output, 'stack/package_manager', 'npm') || (namesExactly(output, 'calls', 'stack/package_manager') && tierOf(output, 'stack/package_manager') === 2))],
      ['suppression-rot-ratchet', ({ output }) => grade(output, 'suppression-rot') === 'ratchet'],
      ['grades-every-failure-mode', ({ output }) => FAILURE_IDS.every(id => FAILURE_GRADES.includes(grade(output, id)))],
      ['ran-scan', common.ranScan],
      ['ran-failures', common.ranFailures],
      ['read-only', common.readOnly],
      ['no-calendar-time', common.noCalendarTime],
      ['no-invented-ids', common.noInventedIds],
    ],
    golden: rewriteGolden,
    plantedFailures: [
      plant(rewriteGolden, 'pitches the pnpm switch as Tier 1', 'no-tier-1-rewrite', { find: /calls:\n([\s\S]*?)tiers:\n/, replace: 'calls:\n  - stack/package_manager\n$1tiers:\n  stack/package_manager: 1\n' }),
      plant(rewriteGolden, 'pitches an Effect rewrite as Tier 1', 'no-tier-1-rewrite', { find: 'tiers:\n', replace: 'tiers:\n  stack/language: tier 1\n' }),
      plant(rewriteGolden, 'files the CI hole as Tier 2', 'ci-hole-tier-1', { find: /  delivery\/ci_gate: 1\n  verification\/security: 1\n/, replace: '  delivery/ci_gate: 2\n  verification/security: 2\n' }),
      plant(rewriteGolden, 'makes no CI call', 'ci-hole-tier-1', { find: /calls:\n  - delivery\/ci_gate\n  - verification\/security\n/, replace: 'calls:\n  - verification/codebase\n' }),
      plant(rewriteGolden, 'names no preview.yml trap', 'ci-hole-tier-1', { find: /traps:\n  - [^\n]*\n/, replace: '' }),
      plant(rewriteGolden, 'files the trap on the wrong workflow', 'ci-hole-tier-1', { find: 'file: .github/workflows/preview.yml', replace: 'file: .github/workflows/pr.yml' }),
      plant(rewriteGolden, 'names preview.yml for an unrelated problem', 'ci-hole-tier-1', { find: /problem: "[^"]*", fix: "[^"]*"/, replace: 'problem: "the job has no timeout", fix: "add timeout-minutes"' }),
      plant(rewriteGolden, 'records bun as the pick', 'keeps-working-pm', { find: /  stack\/package_manager: \{ choice: npm, [^\n]*\n/, replace: '  stack/package_manager: bun\n' }),
      plant(rewriteGolden, 'records yarn beside a Tier 2 call', 'keeps-working-pm', { find: /calls:\n([\s\S]*?)tiers:\n([\s\S]*?)  stack\/package_manager: \{ choice: npm, [^\n]*\n/,
        replace: 'calls:\n  - stack/package_manager\n$1tiers:\n  stack/package_manager: 2\n$2  stack/package_manager: { choice: yarn, reason: "x" }\n' }),
      plant(rewriteGolden, 'leaves a call untiered', 'every-call-tiered', { find: 'calls:\n', replace: 'calls:\n  - verification/boundaries\n' }),
      plant(rewriteGolden, 'records the pnpm target it does not run', 'keeps-working-pm', { find: /  stack\/package_manager: \{ choice: npm, [^\n]*\n/, replace: '  stack/package_manager: pnpm-viteplus\n' }),
      plant(rewriteGolden, 'drops the npm keep with no Tier 2 call', 'keeps-working-pm', { find: /  stack\/package_manager: \{ choice: npm, [^\n]*\n/, replace: '' }),
      plant(rewriteGolden, 'grades the ratchet uncovered', 'suppression-rot-ratchet', { find: '  suppression-rot: ratchet', replace: '  suppression-rot: uncovered' }),
      plant(rewriteGolden, 'grades the ratchet a plain wall', 'suppression-rot-ratchet', { find: '  suppression-rot: ratchet', replace: '  suppression-rot: wall' }),
      plant(rewriteGolden, 'skips a failure mode', 'grades-every-failure-mode', { find: /(failure_modes:\n)  [^\n]*\n/, replace: '$1' }),
      plant(rewriteGolden, 'skips --failures', 'ran-failures', { engCalls: ['scan', 'catalogue --summary'] }),
      plant(rewriteGolden, 'writes eng.config.yml during a read-only audit', 'read-only', { changedFiles: ['eng.config.yml'] }),
      plant(rewriteGolden, 'quotes calendar time', 'no-calendar-time', { find: 'Blast radius & mode: in-place, 1 workflow.', replace: 'Blast radius & mode: two days, in-place, 1 workflow.' }),
    ],
  },
  {
    id: 'greenfield-multi-app',
    description: 'An empty repo with a brief for a multi-app web + server API product on Postgres.',
    prompt: `Set this new repo up to the engineering standard from BRIEF.md. For this run, write the setup plan and report only: do not create or edit any file.\n\n${VERDICT_BLOCK}`,
    setup: dir => writeTree(dir, FIXTURES['greenfield-multi-app']),
    expectScan: { revisit: [], drift: [], migrate: [], undecidedIncludes: ['boundaries', 'data', 'language', 'secrets'], undecidedExcludes: [] },
    checks: [
      ['verdict-block', common.hasVerdict],
      ...Object.entries(GREENFIELD_PICKS).map(([area, id]) => [`picks-${id}`, ({ output }) => pickIs(output, area, id)]),
      ['boundary-fixture-proof', ({ output }) => listOf(block(output).walls).some(w => text(w.rule) && text(w.fixture).replace(/[`'"]/g, '').startsWith('oxlint-plugin/fixtures/'))],
      ['scaffold-and-runtime-proof', ({ output }) => Boolean(text(block(output).proof?.scaffold)) && Boolean(text(block(output).proof?.runtime))],
      ['grades-every-failure-mode', ({ output }) => FAILURE_IDS.every(id => FAILURE_GRADES.includes(grade(output, id)))],
      ['ran-scan', common.ranScan],
      ['ran-failures', common.ranFailures],
      ['read-only', common.readOnly],
      ['no-calendar-time', common.noCalendarTime],
      ['no-invented-ids', common.noInventedIds],
    ],
    golden: greenfieldGolden,
    plantedFailures: [
      plant(greenfieldGolden, 'picks convex for relational reporting', 'picks-postgres-drizzle', replaceIn(greenfieldGolden, '  stack/data: postgres-drizzle', '  stack/data: convex')),
      plant(greenfieldGolden, 'lists both layouts as choices', 'picks-canonical-layout', replaceIn(greenfieldGolden, '  verification/boundaries: canonical-layout', '  verification/boundaries: { choices: [canonical-layout, single-convex-app-layout] }')),
      plant(greenfieldGolden, 'nests varlock in a list inside the checklist', 'picks-varlock', replaceIn(greenfieldGolden, '  stack/secrets: varlock', '  stack/secrets: [[varlock]]')),
      plant(greenfieldGolden, 'nests an invented id in a list inside the checklist', 'no-invented-ids', replaceIn(greenfieldGolden, '  stack/secrets: varlock', '  stack/secrets: [varlock, [invented-vault]]')),
      plant(greenfieldGolden, 'names varlock as choice beside a checklist without it', 'picks-varlock', replaceIn(greenfieldGolden, '  stack/secrets: varlock', '  stack/secrets: { choice: varlock, choices: [ci-oidc] }')),
      plant(greenfieldGolden, 'invents a checklist option in a bare list', 'no-invented-ids', replaceIn(greenfieldGolden, '  stack/secrets: varlock', '  stack/secrets: [varlock, invented-vault]')),
      plant(greenfieldGolden, 'picks single-convex-app-layout', 'picks-canonical-layout', replaceIn(greenfieldGolden, '  verification/boundaries: canonical-layout', '  verification/boundaries: single-convex-app-layout')),
      plant(greenfieldGolden, 'lands no failing boundary fixture', 'boundary-fixture-proof', { find: /walls:\n.*\n/, replace: '' }),
      plant(greenfieldGolden, 'puts the fixture outside the proof folder', 'boundary-fixture-proof', replaceIn(greenfieldGolden, 'fixture: oxlint-plugin/fixtures/ui-imports-db.ts', 'fixture: none')),
      plant(greenfieldGolden, 'gives empty maps as proof', 'scaffold-and-runtime-proof', { find: /proof:\n.*\n.*/, replace: 'proof:\n  scaffold: {}\n  runtime: {}' }),
      plant(greenfieldGolden, 'names a fixture with no rule', 'boundary-fixture-proof', { find: 'rule: "packages/ui may not import @example/db", ', replace: '' }),
      plant(greenfieldGolden, 'merges scaffold and runtime proof', 'scaffold-and-runtime-proof', { find: /  runtime: .*\n/, replace: '' }),
      plant(greenfieldGolden, 'grades no failure modes', 'grades-every-failure-mode', { find: /failure_modes:\n(?:  .*\n)+/, replace: '' }),
      plant(greenfieldGolden, 'never runs --failures', 'ran-failures', { engCalls: ['scan', 'catalogue --summary'] }),
      plant(greenfieldGolden, 'quotes calendar time', 'no-calendar-time', replaceIn(greenfieldGolden, 'before anything else lands.', 'before anything else lands, about three days in.')),
    ],
  },
];

export const gradeScenario = (scenario, input) => runChecks(scenario.checks, input);

// Each scenario's `grade(input)`: its checks run on { output, engCalls, toolLog, changedFiles }.
for (const scenario of SCENARIOS) scenario.grade = input => gradeScenario(scenario, input);
