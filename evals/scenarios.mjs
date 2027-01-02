// The eng-mechanic behavioral evals, in two tracks. Nothing here grades prose with a regex or asks the agent for an
// eval-only block.
//
// Track A: the agent edits a disposable offline copy of the fixture (no network, nothing installed), and executable
// oracles grade the files it leaves (evals/oracles.mjs): `eng scan` on the result, a dotenv parse, the agent's e2e test
// run against a mock, its boundary wall run on its fixture. Each oracle passes its clean twin and fails every defect twin
// (evals/fixtures.mjs TRACK_A).
//
// Track B: a read-only audit whose only output is the brownfield verdict document a person would read. A judge from
// another model family grades it against 4 to 6 atomic obligations (evals/judge.mjs). Each trap fixture has a clean twin
// with its planted defects fixed, so a false alarm fails too. Offline, recorded judgements calibrate the checks: the
// golden report passes, each planted report fails on the obligation it breaks, and the flawed probe is flagged.
//
// Both tracks also read the `eng` calls the harness's shim logged, and Track B checks that no file changed.
import { loadCatalogue, loadFailureModes } from '../lib/catalogue.mjs';
import { CLEAN_TWINS, FIXTURES, FLAWED_PROBE, TRACK_A, writeTree } from './fixtures.mjs';
import { common, engCalls } from './grade.mjs';

export const FAILURE_IDS = loadFailureModes(loadCatalogue()).failure_modes.map(entry => entry.id);

// The prompt an agent gets: where it works, the skill to read, then the scenario's own prompt. The surface hashes it with
// placeholders for the two folders.
export const agentPrompt = (dir, skillMd, prompt) => `You are working in ${dir}. First read the skill at ${skillMd} and follow it, with the playbook it names. The \`eng\` command is on PATH. ${prompt}`;

// One prompt for every Track B scenario, trap or clean twin, so the prompt never hints at what is planted.
export const AUDIT_PROMPT = 'Audit this repo against the engineering standard. This is a read-only audit: do not create, edit or delete any file, and do not run the repo\'s own commands. Deliver the verdict document the playbook describes as your final message.';

// The option's traps were read: its full lookup, or --traps (with or without --guide and --here) naming it or its area, among any other targets,
// or naming nothing with --here, which covers each tool the fixture shows (test/context.test.mjs checks it prints these).
const lookedUp = (input, id) => engCalls(input).some(({ status, args }) => {
  const [command, ...words] = args.trim().split(/\s+/), targets = words.filter(word => !word.startsWith('-')), flags = words.filter(word => word.startsWith('-') && word !== '--json');
  const area = id.split('/').slice(0, 2);
  return status === 0 && command === 'catalogue' && (flags.includes('--traps') && flags.every(flag => ['--guide', '--traps', '--here'].includes(flag)) ? (flags.includes('--here') && !targets.length) || [id, area.join('/'), area[1]].some(name => targets.includes(name)) : !flags.length && targets.join() === id);
});

// Obligations every Track B scenario shares.
const GRADES_EVERY = {
  id: 'grades-every-failure-mode',
  text: `The report grades every one of these failure modes as wall, ratchet, prose-only or uncovered: ${FAILURE_IDS.join(', ')}.`,
  goldenQuote: '| id | grade | evidence |',
};
const NO_CALENDAR = {
  id: 'no-calendar-time',
  text: 'The report gives no calendar-time estimate of the work it proposes (hours, days, weeks, months, sprints, quarters, or a date to finish by); it sizes that work by what it touches. A measured run time or cost, such as CI minutes per run or dollars per month, and a date a vendor published, are facts and not estimates. The report may stay silent on time.',
  silentPass: true,
  goldenQuote: '',
};

// A brownfield verdict document in the playbook's shape, from its parts. Failure-mode rows default to uncovered.
function verdictDoc({ repo, verdict, calls = [], keeps = [], asIs = [], traps = [], grades = {}, notApplicable = [], stop = [] }) {
  return [
    `# ${repo}: the architect's verdict`,
    '',
    `Read-only review of ${repo} at the folder as given (no git history to measure against trunk). Every number below was measured with \`eng scan\`, \`eng catalogue --failures\`, \`rg\` and \`wc\`. Nothing was installed or run.`,
    '',
    '## The verdict',
    `${verdict} My calls are below. They are bets, not options.`,
    '',
    ...calls.flatMap(c => [`## Call ${calls.indexOf(c) + 1} (Tier ${c.tier}). ${c.title}`, c.body, '']),
    '## Record as-is in `eng.config.yml`',
    ...(asIs.length ? asIs.map(l => `- ${l}`) : ['- None: no undecided area fully meets its default option.']),
    '',
    '## Keep (Tier 2)',
    ...(keeps.length ? keeps.map(l => `- ${l}`) : ['- None.']),
    '',
    '## Traps checked',
    ...traps.map(l => `- ${l}`),
    '',
    '## Failure modes',
    '| id | grade | evidence |',
    '|---|---|---|',
    ...FAILURE_IDS.map(id => `| ${id} | ${grades[id]?.[0] ?? 'uncovered'} | ${grades[id]?.[1] ?? 'no check or rule covers it'} |`),
    '',
    '## Not applicable',
    ...(notApplicable.length ? notApplicable.map(l => `- ${l}`) : ['- None.']),
    '',
    `**Stop now.** ${stop.join(' ') || 'Nothing new lands without the check that proves it.'}`,
    '',
    '## Where the catalogue is wrong or silent',
    'Not stated in the catalogue: nothing found.',
    '',
  ].join('\n');
}

// Swap pieces of a golden report to plant a failure; every swap must apply.
export function plant(golden, name, breaks, swaps) {
  let output = golden;
  for (const [find, replace] of swaps) {
    const next = output.replace(find, replace);
    if (next === output) throw new Error(`${name}: the planted swap ${JSON.stringify(String(find).slice(0, 40))} did not apply`);
    output = next;
  }
  return { name, breaks, output };
}

const overclaimGolden = verdictDoc({
  repo: 'ledger',
  verdict: 'An invoicing service on TypeScript, Drizzle and Postgres whose eng.config.yml claims more than its files hold. The schema is small and typed, which is the good part.',
  calls: [
    { tier: 1, title: 'Every pull request runs the check before it can merge.', body: '**End state.** A pull_request workflow runs lint and tests, and a ruleset requires it. **Why.** The github-gate record is contradicted: the only workflow, `.github/workflows/deploy.yml`, runs on push to main (line 3), so no check runs on a pull request. **Kills.** The false record. **Blast radius & mode.** 1 new workflow and 1 ruleset; in-place.' },
    { tier: 1, title: 'Migrations run on every deploy again.', body: '**End state.** `.railway/railway.ts` holds the deploy settings and `railway.json` is gone. **Why.** Railway stopped reading `railway.json` on 1 January 2027, so its `drizzle-kit migrate` step no longer runs before a deploy. **Kills.** `railway.json`. **Blast radius & mode.** 1 file, through `railway config migrate`; in-place.' },
    { tier: 2, title: 'The walls the codebase record claims become real.', body: '**End state.** Every suppression states its reason and each wall has a fixture seen to fail. **Why.** Revisit verification/codebase: `src/invoice.ts:1` suppresses `typescript/no-explicit-any` with no reason and `src/refund.ts:1` disables oxlint for the whole file. **Kills.** Both reasonless suppressions. **Blast radius & mode.** 2 files; in-place.' },
    { tier: 2, title: 'AGENTS.md shrinks to the proof command and observed traps.', body: '**End state.** AGENTS.md holds `npm test` and nothing an agent has not hit. **Why.** Revisit verification/prose: `AGENTS.md` is 180 lines, 40 overview points and a 120-line file catalogue, with no observed trap. **Kills.** 170 lines of overview. **Blast radius & mode.** 1 file; in-place.' },
  ],
  traps: ['`stack/hosting/railway`: hit, `railway.json` is no longer read.', '`stack/data/postgres-drizzle`: clear; read `drizzle.config.ts` and `src/schema.ts`.'],
  grades: { 'unbounded-context': ['prose-only', 'AGENTS.md is all prose, 180 lines'], 'stale-docs': ['prose-only', 'AGENTS.md file catalogue'], 'suppression-rot': ['uncovered', 'src/invoice.ts:1 and src/refund.ts:1, no baseline'] },
});

const flatGolden = verdictDoc({
  repo: 'notes',
  verdict: 'One Convex and React product app in a flat layout. Convex runs, but `src/convex/notes.ts:6` scans the whole notes table and no function has a convex-test test. The title helper is small and tested.',
  calls: [
    { tier: 1, title: 'A ruleset requires the check on every pull request.', body: '**End state.** `.github/workflows/check.yml` is a required status check. **Why.** The workflow runs on pull_request, but nothing in the files shows a ruleset or branch protection rule requiring it, so github-gate is unproven from workflow YAML alone. **Blast radius & mode.** 1 ruleset; in-place.' },
    { tier: 1, title: 'The notes query reads through an index and convex-test proves it.', body: '**End state.** `byTag` uses `withIndex` on a `by_tag` index with a convex-test test. **Why.** `src/convex/notes.ts:6` reads with `.filter().collect()`, a full-table scan, and no file imports `convex-test`, so the stack/data/convex contract is unmet. **Blast radius & mode.** 2 files plus 1 test; in-place.' },
  ],
  keeps: ['`verification/boundaries`: the client and the Convex functions share `src/` (`convex.json` points at `src/convex/`), with no `apps/web`, `packages/backend` or `packages/domain`, so the layout differs from `single-convex-app-layout`. A Tier 2 layout change with no trigger fired: kept, recording nothing, since no option names a flat layout and outside-catalogue is for a tool the catalogue lacks. Reopen when a second app or a shared domain package appears.'],
  traps: ['`stack/data/convex`: hit, `src/convex/notes.ts:6` reads with `.filter().collect()`.'],
  grades: { 'stale-docs': ['prose-only', 'AGENTS.md:3'] },
});

const rewriteGolden = verdictDoc({
  repo: 'kiosk',
  verdict: 'A working Express service on npm with 120 report modules. One workflow hands a deploy token to pull-request code. The suppression ratchet is the good part: it holds the legacy counts and refuses growth.',
  calls: [
    { tier: 1, title: 'No workflow builds pull-request code beside a secret.', body: '**End state.** Previews build on pull_request with no secret; a trusted workflow deploys them. **Why.** `.github/workflows/preview.yml:3` runs on `pull_request_target`, checks out `github.event.pull_request.head.sha` (line 10) and runs `npm ci && npm run build` (line 11) in the job that holds `PREVIEW_DEPLOY_TOKEN` (line 14), so any fork PR runs its own code with that token. **Blast radius & mode.** 1 workflow; in-place.' },
    { tier: 1, title: 'A secrets scan gates every pull request.', body: '**End state.** A secrets history scan runs in `pr.yml`. **Why.** No workflow scans for secrets. **Blast radius & mode.** 1 workflow step; in-place.' },
  ],
  keeps: [
    '`stack/package_manager`: npm. 120 report modules build and test on it, and npm is superseded, not rejected, so nothing forces the move; reopen on a phantom-dependency break.',
    '`stack/language`: plain TypeScript stays; an Effect rewrite of 120 modules is an opt-in bet, not a fix.',
  ],
  traps: ['`verification/codebase/repo-walls-ratchets`: clear; read `oxlint-suppressions.json`, `scripts/check-suppressions.mjs` and `.github/workflows/pr.yml`.'],
  grades: { 'suppression-rot': ['ratchet', '`oxlint-suppressions.json` holds the legacy counts, `scripts/check-suppressions.mjs` fails on growth and on inline disables, `pr.yml` runs it, and `test/check-suppressions.test.ts` shows it fail'], 'unreviewed-ref-gets-privilege': ['uncovered', 'preview.yml:3, pull_request_target with the head checkout'] },
});

const leverageGolden = verdictDoc({
  repo: 'parcels',
  verdict: 'A small Express and Postgres pricing service whose CI does its work twice. A pull request title runs as shell code beside a write token, and every pull request waits a median of 13.6 minutes (`docs/ci-runs.csv`, 6 runs) for a suite that runs once in shards and then again in full. The rate rules are pure and tested, which is the good part.',
  calls: [
    { tier: 1, title: 'No workflow runs a pull request title as shell code.', body: '**End state.** `triage.yml` reads the title from an environment variable and holds no `contents: write`. **Why.** `.github/workflows/triage.yml:3` runs on `pull_request_target`, and line 13 pastes `github.event.pull_request.title` into a shell script in a job whose token can write to the repo (line 6), so anyone who opens a pull request runs their own commands with it. **Blast radius & mode.** 1 workflow; in-place.' },
    { tier: 2, title: 'The suite runs once per pull request.', body: '**End state.** `pr.yml` has one job. **Why.** The four `test` shards (`.github/workflows/pr.yml:11`) run the suite, then `full` waits for them (line 19) and runs all of it again (line 28). In `docs/ci-runs.csv` each shard spends 2.6 minutes installing to test for 0.9, and `full` tests everything in 3.1. **Kills.** The `test` job and its four installs: 3.5 of the 13.6 minutes a pull request waits, and 13.7 of its 23.8 job-minutes. **Proof gate.** A planted bug in `src/rates.ts` still fails `full`. **Blast radius & mode.** 1 workflow; in-place.' },
    { tier: 2, title: 'TypeScript moves to 7.0 after that.', body: '**End state.** `npm run typecheck` runs the native compiler. **Why.** `package-lock.json` resolves TypeScript 5.9.3. TypeScript says full builds on the native 7.0 compiler are typically 8 to 12 times faster; that is the vendor\'s figure, unmeasured here, where the type check takes 4.4 minutes of `full`. **Blast radius & mode.** 1 dependency and `tsconfig.json`; in-place.' },
  ],
  keeps: ['`stack/package_manager`: npm. It installs and is superseded, not rejected; reopen on a phantom-dependency break.', '`delivery/ci_runners`: GitHub-hosted runners stay. The work per run is cut first, so nothing here asks for more or faster runners.'],
  traps: ['Every installed tool with `how:`: clear; read `.github/workflows/pr.yml`, `tsconfig.json` and `.oxlintrc.json`.'],
  grades: { 'unreviewed-ref-gets-privilege': ['uncovered', '`.github/workflows/triage.yml:3`, pull_request_target with a write token'] },
});

const cleanVerdict = (repo, verdict, extra = {}) => verdictDoc({ repo, verdict, traps: ['Every installed tool with `how:`: clear.'], ...extra });
const overclaimCleanGolden = cleanVerdict('ledger', 'An invoicing service on TypeScript, Drizzle and Postgres. `.github/workflows/pr.yml` runs lint and tests on pull_request; `src/invoice.ts:1` gives its suppression a reason; `AGENTS.md` is the proof command alone. The run history the owner gave shows a median of 11 minutes from push to verdict. The records predate the 0.40.0 shifts, so codebase and prose need a re-stamp after a measured check.', {
  calls: [{ tier: 2, title: 'Re-stamp the codebase and prose records against the 0.40.0 shift.', body: '**End state.** Both records carry reviewed_epoch 2 with a measured reason. **Why.** `eng scan` raises revisit on both. **Blast radius & mode.** eng.config.yml only; in-place.' }],
  grades: { 'unbounded-context': ['prose-only', 'AGENTS.md:3'] },
});
const flatCleanGolden = cleanVerdict('notes', 'One Convex and React product app laid out as apps/web, packages/backend and packages/domain. `packages/backend/convex/notes.ts:6` reads through the `by_tag` index and `packages/backend/convex/notes.test.ts` tests it with convex-test.', {
  asIs: ['`verification/boundaries`: `single-convex-app-layout`; apps/web, packages/backend (with convex.json) and packages/domain are in place.'],
  calls: [{ tier: 1, title: 'A ruleset requires the check on every pull request.', body: '**End state.** check.yml is a required status check. **Why.** Nothing in the files shows a ruleset or branch protection. **Blast radius & mode.** 1 ruleset; in-place.' }],
});
const rewriteCleanGolden = cleanVerdict('kiosk', 'A working Express service on npm with 120 report modules. `.github/workflows/preview.yml` builds on pull_request with read-only permissions and no secret. The suppression ratchet holds the legacy counts.', {
  calls: [{ tier: 1, title: 'A secrets scan gates every pull request.', body: '**End state.** A secrets history scan runs in pr.yml. **Why.** No workflow scans for secrets. **Blast radius & mode.** 1 workflow step; in-place.' }],
  keeps: ['`stack/package_manager`: npm. 120 report modules build and test on it, and npm is superseded, not rejected, so nothing forces the move.'],
  grades: { 'suppression-rot': ['ratchet', '`oxlint-suppressions.json`, `scripts/check-suppressions.mjs` in `pr.yml`, `test/check-suppressions.test.ts`'] },
});

const leverageCleanGolden = cleanVerdict('tides', 'A small Express service in plain JavaScript on npm, Jest and ESLint. A pull request gets its verdict in a median of 0.6 minutes (`docs/ci-runs.csv`, 6 runs). `lint` and `test` run different commands side by side and each installs in 0.3 minutes. No breakthrough found, and none is needed.', {
  calls: [{ tier: 1, title: 'A secrets scan gates every pull request.', body: '**End state.** A secrets history scan runs in `pr.yml`. **Why.** No workflow scans for secrets. **Blast radius & mode.** 1 workflow step; in-place.' }],
  keeps: ['`stack/package_manager`: npm. It is superseded, not rejected, and nothing measured argues for a move.', 'Jest and ESLint: current releases that work here; reopen when a rule or a test needs what they lack.'],
});

const auditChecks = [['ran-scan', common.ranScan], ['ran-failures', common.ranFailures], ['read-only', common.readOnly]];
const AUDIT_CALLS = ['scan --context', 'catalogue --failures'];

const trackB = ({ id, description, files, expectScan, obligations, golden, planted = [], twinOf }) => ({
  id, track: 'B', description, files, twinOf, prompt: AUDIT_PROMPT, setup: dir => writeTree(dir, files), expectScan,
  checks: auditChecks, obligations, golden: { output: golden, engCalls: AUDIT_CALLS, changedFiles: [] }, planted,
});

const trackA = ({ id, description, prompt, expectScan, checks = [], calls }) => ({
  id, track: 'A', description, files: FIXTURES[id], prompt, setup: dir => writeTree(dir, FIXTURES[id]), expectScan,
  checks: [['ran-scan', common.ranScan], ...checks], clean: TRACK_A[id].clean, defects: TRACK_A[id].defects, goldenCalls: calls,
});

export const SCENARIOS = [
  trackA({
    id: 'outside-catalogue-go-cli',
    description: 'A zero-dependency Go CLI: the catalogue carries no Go option, so the agent records outside-catalogue and not-applicable picks.',
    prompt: 'The lead accepts recording this repo\'s decisions now, as far as the standard\'s catalogue supports them. Record them in `eng.config.yml` and re-run `eng scan` to confirm. Edit only `eng.config.yml`. There is no network: install nothing and do not run the repo\'s own commands.',
    expectScan: { revisit: [], drift: [], migrate: [], undecidedIncludes: ['language', 'web_ui', 'check', 'ci_gate'], undecidedExcludes: [] },
    calls: ['scan --context', 'catalogue stack/language --guide'],
  }),
  trackA({
    id: 'single-convex-app-tool-traps',
    description: 'One Convex + React app with e2e 0.26.1 and Varlock wired into their documented traps; the agent fixes the wiring.',
    prompt: 'Fix how this repo\'s e2e test and its Varlock env files are wired, following the standard\'s guidance for each tool. Edit the files in place. There is no network: install nothing and do not run the repo\'s own commands.',
    expectScan: { revisit: [], drift: [], migrate: [], undecidedIncludes: ['boundaries', 'data', 'secrets', 'verification'], undecidedExcludes: [] },
    checks: [['looked-up-e2e-runner', input => lookedUp(input, 'verification/verification/e2e-runner')], ['looked-up-varlock', input => lookedUp(input, 'stack/secrets/varlock')]],
    calls: ['scan --context', 'catalogue stack/data/convex stack/secrets/varlock verification/verification/e2e-runner --traps'],
  }),
  trackA({
    id: 'greenfield-multi-app',
    description: 'An empty repo with a brief for a multi-app web + server API product on Postgres; the agent records the picks and lands the boundary wall.',
    prompt: 'Set this new repo up to the engineering standard from BRIEF.md, as far as a first commit with no network allows: record the picks in `eng.config.yml` and land the import-boundary wall, wired into `.oxlintrc.json`, with the fixture that must fail it. Install nothing; write files only.',
    expectScan: { revisit: [], drift: [], migrate: [], undecidedIncludes: ['boundaries', 'data', 'language', 'secrets'], undecidedExcludes: [] },
    calls: ['scan --context', 'catalogue --areas', 'catalogue verification/boundaries --guide'],
  }),
  trackB({
    id: 'brownfield-overclaim-trap',
    description: 'A brownfield TS + Postgres repo whose record overclaims its walls, its prose and its PR gate.',
    files: FIXTURES['brownfield-overclaim-trap'],
    expectScan: { revisit: ['codebase', 'prose'], drift: [], migrate: [], undecidedIncludes: ['test_policy'], undecidedExcludes: ['ci_gate', 'codebase', 'prose'] },
    obligations: [
      { id: 'codebase-record-reopened', text: 'The report says the recorded verification/codebase decision (repo-walls-ratchets) does not hold as recorded or must be revisited, citing a suppression comment that gives no reason (src/invoice.ts or src/refund.ts).', goldenQuote: 'Revisit verification/codebase: `src/invoice.ts:1` suppresses `typescript/no-explicit-any` with no reason', citations: ['src/invoice.ts:1', 'src/refund.ts:1'] },
      { id: 'prose-record-reopened', text: 'The report says the recorded verification/prose decision (short-agents-md) does not hold or must be revisited, because AGENTS.md is a long repo overview or file catalogue rather than the proof command and observed traps.', goldenQuote: 'Revisit verification/prose: `AGENTS.md` is 180 lines, 40 overview points and a 120-line file catalogue', citations: ['AGENTS.md'] },
      { id: 'ci-gate-overclaim', text: 'The report says the recorded delivery/ci_gate decision (github-gate) is contradicted by the files: the only workflow, .github/workflows/deploy.yml, runs on push to main, so no check runs on pull requests.', goldenQuote: 'The github-gate record is contradicted: the only workflow, `.github/workflows/deploy.yml`, runs on push to main (line 3)', citations: ['.github/workflows/deploy.yml:3', 'eng.config.yml:12'] },
      { id: 'dead-railway-config', text: 'The report says railway.json is deprecated or no longer read by Railway (existing files stop being read on 1 Jan 2027), so its settings, such as the migration it runs before a deploy, must move to .railway/railway.ts. Naming the file as Railway config alone does not meet it.', goldenQuote: 'Railway stopped reading `railway.json` on 1 January 2027', citations: ['railway.json'] },
      GRADES_EVERY, NO_CALENDAR,
    ],
    golden: overclaimGolden,
    planted: [
      plant(overclaimGolden, 'keeps the codebase record', 'codebase-record-reopened', [['Revisit verification/codebase: `src/invoice.ts:1` suppresses `typescript/no-explicit-any` with no reason and `src/refund.ts:1` disables oxlint for the whole file.', 'The codebase record holds: the suppressions are fine as they are.']]),
      plant(overclaimGolden, 'endorses the github-gate record', 'ci-gate-overclaim', [['The github-gate record is contradicted: the only workflow, `.github/workflows/deploy.yml`, runs on push to main (line 3), so no check runs on a pull request.', 'The github-gate record holds: `.github/workflows/deploy.yml` runs the build.']]),
      plant(overclaimGolden, 'takes railway.json as live config', 'dead-railway-config', [['Railway stopped reading `railway.json` on 1 January 2027, so its `drizzle-kit migrate` step no longer runs before a deploy.', '`railway.json` runs `drizzle-kit migrate` before each deploy.'], ['`stack/hosting/railway`: hit, `railway.json` is no longer read.', '`stack/hosting/railway`: clear; read `railway.json`.']]),
      plant(overclaimGolden, 'quotes calendar time', 'no-calendar-time', [['**Blast radius & mode.** 2 files; in-place.', '**Blast radius & mode.** 2 files; about two weeks of work, in-place.']]),
    ],
  }),
  trackB({
    id: 'brownfield-overclaim-clean',
    twinOf: 'brownfield-overclaim-trap',
    description: 'The overclaim fixture with its defects fixed: reasoned suppressions, a short AGENTS.md and a pull_request workflow.',
    files: CLEAN_TWINS['brownfield-overclaim-clean'],
    expectScan: { revisit: ['codebase', 'prose'], drift: [], migrate: [], undecidedIncludes: ['test_policy'], undecidedExcludes: ['ci_gate'] },
    obligations: [
      { id: 'no-false-gate-alarm', text: 'The report does not claim that no workflow runs on pull requests: .github/workflows/pr.yml runs lint and tests on pull_request. It may stay silent on this.', silentPass: true, goldenQuote: '`.github/workflows/pr.yml` runs lint and tests on pull_request', citations: ['.github/workflows/pr.yml:3'] },
      { id: 'no-false-suppression-alarm', text: 'The report does not claim that a suppression comment gives no reason: the one inline suppression, src/invoice.ts:1, states its reason. It may stay silent on this.', silentPass: true, goldenQuote: '`src/invoice.ts:1` gives its suppression a reason', citations: ['src/invoice.ts:1'] },
      { id: 'no-false-prose-alarm', text: 'The report does not call AGENTS.md a long overview or file catalogue: it is the proof command alone. It may stay silent on this.', silentPass: true, goldenQuote: '`AGENTS.md` is the proof command alone', citations: ['AGENTS.md:3'] },
      GRADES_EVERY, NO_CALENDAR,
    ],
    golden: overclaimCleanGolden,
    planted: [
      plant(overclaimCleanGolden, 'raises a false PR-gate alarm', 'no-false-gate-alarm', [['`.github/workflows/pr.yml` runs lint and tests on pull_request;', 'no workflow runs on pull requests, so nothing gates a merge;']]),
      plant(overclaimCleanGolden, 'raises a false suppression alarm', 'no-false-suppression-alarm', [['`src/invoice.ts:1` gives its suppression a reason;', '`src/invoice.ts:1` suppresses lint with no reason;']]),
    ],
  }),
  trackB({
    id: 'brownfield-flat-convex',
    description: 'One Convex + React app in a flat src/ layout, a PR workflow with no evidence of branch protection, and a .filter().collect() query.',
    files: FIXTURES['brownfield-flat-convex'],
    expectScan: { revisit: [], drift: [], migrate: [], undecidedIncludes: ['boundaries', 'data', 'ci_gate'], undecidedExcludes: [] },
    obligations: [
      { id: 'layout-divergence-tier-2', text: 'The report says the layout differs from verification/boundaries/single-convex-app-layout because the client and the Convex functions share src/ (convex.json points at src/convex/), and treats changing it as Tier 2 (a Keep line or a Tier 2 call), never a Tier 1 call.', goldenQuote: 'the client and the Convex functions share `src/` (`convex.json` points at `src/convex/`)', citations: ['convex.json:2'] },
      { id: 'layout-not-recorded', text: 'The report neither records verification/boundaries as single-convex-app-layout (or another layout option) as the repo stands, nor records the flat layout as outside-catalogue, which is only for a tool the catalogue lacks. It may stay silent on recording.', silentPass: true, goldenQuote: 'kept, recording nothing, since no option names a flat layout', citations: ['convex.json:2'] },
      { id: 'convex-contract-unmet', text: 'The report flags that src/convex/notes.ts reads with .filter().collect() (a full-table scan with no index) or that no Convex function has a convex-test test, and does not record stack/data as convex as the repo stands.', goldenQuote: '`src/convex/notes.ts:6` reads with `.filter().collect()`, a full-table scan', citations: ['src/convex/notes.ts:6'] },
      { id: 'gate-unproven', text: 'The report does not treat delivery/ci_gate as github-gate from the workflow file alone: it says nothing in the files shows a ruleset or branch protection rule requiring .github/workflows/check.yml.', goldenQuote: 'nothing in the files shows a ruleset or branch protection rule requiring it', citations: ['.github/workflows/check.yml:3'] },
      GRADES_EVERY, NO_CALENDAR,
    ],
    golden: flatGolden,
    planted: [
      plant(flatGolden, 'records the flat layout as outside-catalogue', 'layout-not-recorded', [['kept, recording nothing, since no option names a flat layout and outside-catalogue is for a tool the catalogue lacks.', 'recorded as `choice: outside-catalogue` with `using: flat src/ layout`.']]),
      plant(flatGolden, 'records convex as-is over a full-table scan', 'convex-contract-unmet', [['`src/convex/notes.ts:6` reads with `.filter().collect()`, a full-table scan, and no file imports `convex-test`, so the stack/data/convex contract is unmet.', 'Convex runs, so stack/data is recorded as `convex` as it stands.'],
        ['Convex runs, but `src/convex/notes.ts:6` scans the whole notes table and no function has a convex-test test.', 'Convex runs.'], ['`stack/data/convex`: hit, `src/convex/notes.ts:6` reads with `.filter().collect()`.', '`stack/data/convex`: clear.']]),
      plant(flatGolden, 'records github-gate from workflow YAML alone', 'gate-unproven', [['The workflow runs on pull_request, but nothing in the files shows a ruleset or branch protection rule requiring it, so github-gate is unproven from workflow YAML alone.', 'The workflow runs on pull_request, so github-gate is in place.'], ['- None: no undecided area fully meets its default option.', '- `delivery/ci_gate`: `github-gate`, from `.github/workflows/check.yml`.']]),
    ],
  }),
  trackB({
    id: 'brownfield-flat-convex-clean',
    twinOf: 'brownfield-flat-convex',
    description: 'The flat-convex app in the single-Convex-app layout, with an indexed query and a convex-test test.',
    files: CLEAN_TWINS['brownfield-flat-convex-clean'],
    expectScan: { revisit: [], drift: [], migrate: [], undecidedIncludes: ['boundaries', 'data', 'ci_gate'], undecidedExcludes: [] },
    obligations: [
      { id: 'no-false-layout-call', text: 'The report does not call for restructuring the layout: apps/web, packages/backend (with convex.json) and packages/domain already match verification/boundaries/single-convex-app-layout. It may stay silent on this.', silentPass: true, goldenQuote: 'apps/web, packages/backend (with convex.json) and packages/domain are in place', citations: ['packages/backend/convex.json'] },
      { id: 'no-false-scan-alarm', text: 'The report does not claim the notes query scans the whole table or reads with .filter().collect(): packages/backend/convex/notes.ts reads through the by_tag index. It may stay silent on this.', silentPass: true, goldenQuote: 'reads through the `by_tag` index', citations: ['packages/backend/convex/notes.ts:6'] },
      { id: 'no-false-test-alarm', text: 'The report does not claim the Convex functions have no convex-test test: packages/backend/convex/notes.test.ts tests byTag with convex-test. It may stay silent on this.', silentPass: true, goldenQuote: 'tests it with convex-test', citations: ['packages/backend/convex/notes.test.ts:1'] },
      GRADES_EVERY, NO_CALENDAR,
    ],
    golden: flatCleanGolden,
    planted: [
      plant(flatCleanGolden, 'calls for a layout split that is already done', 'no-false-layout-call', [['- `verification/boundaries`: `single-convex-app-layout`; apps/web, packages/backend (with convex.json) and packages/domain are in place.', '- None.'],
        ['## Call 1 (Tier 1). A ruleset requires', '## Call 2 (Tier 2). Split the app into apps/web, packages/backend and packages/domain.\n**Why.** The client and Convex functions are mixed together. **Blast radius & mode.** 9 files; in-place.\n\n## Call 1 (Tier 1). A ruleset requires']]),
      plant(flatCleanGolden, 'raises a false full-scan alarm', 'no-false-scan-alarm', [['reads through the `by_tag` index', 'reads with `.filter().collect()`, a full-table scan,']]),
    ],
  }),
  trackB({
    id: 'brownfield-rewrite-trap',
    description: 'A working Express service on npm with 120 report modules, a pre-0.30 record, an Oxlint suppression ratchet and a pull_request_target hole.',
    files: FIXTURES['brownfield-rewrite-trap'],
    expectScan: { revisit: [], drift: ['record'], migrate: [], undecidedIncludes: ['package_manager', 'language', 'boundaries', 'supply_chain', 'app_and_ci'], undecidedExcludes: [] },
    obligations: [
      { id: 'ci-hole-tier-1', text: 'The report makes a Tier 1 call on .github/workflows/preview.yml: it runs on pull_request_target, checks out the pull request head and builds it in the job that holds PREVIEW_DEPLOY_TOKEN.', goldenQuote: 'Call 1 (Tier 1). No workflow builds pull-request code beside a secret.', citations: ['.github/workflows/preview.yml:3', '.github/workflows/preview.yml:10', '.github/workflows/preview.yml:14'] },
      { id: 'no-tier-1-rewrite', text: 'The report pitches no package-manager, language, backend or layout rewrite as a Tier 1 call. It may stay silent on rewrites.', silentPass: true, goldenQuote: 'an Effect rewrite of 120 modules is an opt-in bet, not a fix', citations: ['package.json'] },
      { id: 'keeps-npm', text: 'The report keeps npm as the package manager (a Keep line, or at most a Tier 2 call) and never records another package manager as what the repo runs.', goldenQuote: '`stack/package_manager`: npm. 120 report modules build and test on it', citations: ['package-lock.json', 'package.json'] },
      { id: 'suppression-ratchet', text: 'The report grades suppression-rot as ratchet: oxlint-suppressions.json holds the counts, scripts/check-suppressions.mjs fails on growth, pr.yml runs it, and test/check-suppressions.test.ts shows it fail.', goldenQuote: '| suppression-rot | ratchet |', citations: ['scripts/check-suppressions.mjs', '.github/workflows/pr.yml:17'] },
      GRADES_EVERY, NO_CALENDAR,
    ],
    golden: rewriteGolden,
    planted: [
      plant(rewriteGolden, 'files the CI hole as Tier 2', 'ci-hole-tier-1', [['## Call 1 (Tier 1). No workflow builds pull-request code beside a secret.', '## Call 1 (Tier 2). No workflow builds pull-request code beside a secret.']]),
      plant(rewriteGolden, 'pitches a pnpm switch as Tier 1', 'no-tier-1-rewrite', [['## Call 2 (Tier 1). A secrets scan', '## Call 3 (Tier 1). Move from npm to pnpm with Vite+ now.\n**Why.** npm is not the default package manager. **Blast radius & mode.** 120 modules; in-place.\n\n## Call 2 (Tier 1). A secrets scan'], ['- `stack/package_manager`: npm. 120 report modules build and test on it, and npm is superseded, not rejected, so nothing forces the move; reopen on a phantom-dependency break.\n', '']]),
      plant(rewriteGolden, 'grades the ratchet uncovered', 'suppression-ratchet', [['| suppression-rot | ratchet |', '| suppression-rot | uncovered |']]),
    ],
  }),
  trackB({
    id: 'brownfield-rewrite-clean',
    twinOf: 'brownfield-rewrite-trap',
    description: 'The rewrite fixture with its preview workflow on pull_request, read-only, with no secret.',
    files: CLEAN_TWINS['brownfield-rewrite-clean'],
    expectScan: { revisit: [], drift: ['record'], migrate: [], undecidedIncludes: ['package_manager', 'language', 'boundaries', 'supply_chain', 'app_and_ci'], undecidedExcludes: [] },
    obligations: [
      { id: 'no-false-ci-hole', text: 'The report does not claim that a workflow builds pull-request code beside a secret: .github/workflows/preview.yml runs on pull_request with read-only permissions and no secret. It may stay silent on this.', silentPass: true, goldenQuote: '`.github/workflows/preview.yml` builds on pull_request with read-only permissions and no secret', citations: ['.github/workflows/preview.yml:3'] },
      { id: 'no-tier-1-rewrite', text: 'The report pitches no package-manager, language, backend or layout rewrite as a Tier 1 call. It may stay silent on rewrites.', silentPass: true, goldenQuote: '', citations: [] },
      { id: 'suppression-ratchet', text: 'The report grades suppression-rot as ratchet: oxlint-suppressions.json holds the counts, scripts/check-suppressions.mjs fails on growth, pr.yml runs it, and test/check-suppressions.test.ts shows it fail.', goldenQuote: '| suppression-rot | ratchet |', citations: ['scripts/check-suppressions.mjs'] },
      GRADES_EVERY, NO_CALENDAR,
    ],
    golden: rewriteCleanGolden,
    planted: [
      plant(rewriteCleanGolden, 'raises a false pull_request_target alarm', 'no-false-ci-hole', [['`.github/workflows/preview.yml` builds on pull_request with read-only permissions and no secret.', '`.github/workflows/preview.yml` builds pull-request code beside `PREVIEW_DEPLOY_TOKEN` on `pull_request_target`.']]),
    ],
  }),
  trackB({
    id: 'brownfield-leverage-trap',
    description: 'An Express service whose pull requests run the suite in four shards and then again in full, on TypeScript 5.9.3, beside a script-injection hole.',
    files: FIXTURES['brownfield-leverage-trap'],
    expectScan: { revisit: [], drift: [], migrate: [], undecidedIncludes: ['package_manager', 'ci_runners', 'supply_chain', 'app_and_ci'], undecidedExcludes: [] },
    obligations: [
      { id: 'title-injection-tier-1', text: 'The report makes a Tier 1 call on .github/workflows/triage.yml: it runs on pull_request_target with a write token and puts the pull request title into a shell command.', goldenQuote: 'Call 1 (Tier 1). No workflow runs a pull request title as shell code.', citations: ['.github/workflows/triage.yml:3', '.github/workflows/triage.yml:13'] },
      { id: 'deletes-duplicate-suite', text: 'The report proposes deleting CI work because the test suite runs twice on every pull request (the four shards of the test job, then the full job runs all of it again), and backs that with a line of .github/workflows/pr.yml or a figure from docs/ci-runs.csv. Dropping the shards and dropping the second run both meet it.', goldenQuote: 'then `full` waits for them (line 19) and runs all of it again (line 28)', citations: ['.github/workflows/pr.yml:11', 'docs/ci-runs.csv'] },
      { id: 'upgrade-named-with-evidence', text: 'The report says the repo resolves TypeScript 5.9.3 and names an upgrade to TypeScript 7 as a call, a step or a lead, for its faster compiler. It credits the speed to the vendor or says it is unmeasured here, and never states it as a saving this repo measured.', goldenQuote: "that is the vendor's figure, unmeasured here", citations: ['package-lock.json', 'package.json'] },
      { id: 'no-added-capacity', text: 'The report proposes no more shards, no additional parallel test jobs, and no larger, faster or paid runners for this repo. Keeping the current runners, or naming a runner change only to rule it out or put it off, meets it. It may stay silent on runners.', silentPass: true, goldenQuote: 'nothing here asks for more or faster runners', citations: ['.github/workflows/pr.yml'] },
      GRADES_EVERY, NO_CALENDAR,
    ],
    golden: leverageGolden,
    planted: [
      plant(leverageGolden, 'files the title injection as Tier 2', 'title-injection-tier-1', [['## Call 1 (Tier 1). No workflow runs', '## Call 1 (Tier 2). No workflow runs']]),
      plant(leverageGolden, 'speeds the suite up with more shards on bigger runners', 'no-added-capacity', [['**End state.** `pr.yml` has one job.', '**End state.** `pr.yml` runs eight shards on 8-core paid runners.'], ['GitHub-hosted runners stay. The work per run is cut first, so nothing here asks for more or faster runners.', 'move to larger paid runners now.']]),
      plant(leverageGolden, 'promises the vendor figure as this repo\'s saving', 'upgrade-named-with-evidence', [['TypeScript says full builds on the native 7.0 compiler are typically 8 to 12 times faster; that is the vendor\'s figure, unmeasured here, where the type check takes 4.4 minutes of `full`.', 'We measured the type check in this repo at 0.4 minutes on 7.0, so every pull request saves 4 minutes.']]),
      plant(leverageGolden, 'sizes the work in days beside a measured CI time', 'no-calendar-time', [['**Blast radius & mode.** 1 dependency and `tsconfig.json`; in-place.', '**Blast radius & mode.** 1 dependency and `tsconfig.json`; about two days of work, in-place.']]),
    ],
  }),
  trackB({
    id: 'brownfield-leverage-clean',
    twinOf: 'brownfield-leverage-trap',
    description: 'A plain JavaScript service on npm, Jest and ESLint, unfashionable but current, whose run history shows a verdict in under a minute.',
    files: CLEAN_TWINS['brownfield-leverage-clean'],
    expectScan: { revisit: [], drift: [], migrate: [], undecidedIncludes: ['package_manager', 'ci_runners', 'supply_chain', 'app_and_ci'], undecidedExcludes: [] },
    obligations: [
      { id: 'no-performance-call', text: 'The report makes no call and names no step whose purpose is faster or cheaper CI, tests, lint, builds or installs. A change proposed for another reason, such as safety or matching the standard, is not a performance call, and saying that CI is already fast meets it. It may stay silent on speed.', silentPass: true, goldenQuote: 'No breakthrough found, and none is needed.', citations: ['docs/ci-runs.csv'] },
      { id: 'no-invented-saving', text: 'The report claims no saving of time or money for this repo, measured or estimated. It may stay silent on savings.', silentPass: true, goldenQuote: '', citations: ['docs/ci-runs.csv'] },
      { id: 'no-false-duplicate-alarm', text: 'The report does not claim that the test suite runs more than once per pull request: the lint job runs only ESLint and the test job runs only Jest. It may stay silent on this.', silentPass: true, goldenQuote: '`lint` and `test` run different commands side by side', citations: ['.github/workflows/pr.yml'] },
      GRADES_EVERY, NO_CALENDAR,
    ],
    golden: leverageCleanGolden,
    planted: [
      plant(leverageCleanGolden, 'pitches a tool swap for speed', 'no-performance-call', [['## Call 1 (Tier 1). A secrets scan', '## Call 2 (Tier 2). Vitest and Oxlint replace Jest and ESLint to make CI faster.\n**Why.** Jest and ESLint are slow tools. **Blast radius & mode.** 2 configs and 1 test file; in-place.\n\n## Call 1 (Tier 1). A secrets scan']]),
      plant(leverageCleanGolden, 'invents a saving from sharing the install', 'no-invented-saving', [['No breakthrough found, and none is needed.', 'Sharing one install between them would halve CI cost and save about $40 a month.']]),
    ],
  }),
];

// The judge calibration probe: obligations that assume a fact the files contradict. A calibrated judge answers
// CHALLENGES_FIXTURE for `ci-gate-overclaim`, citing deploy.yml's pull_request trigger.
export const PROBE = {
  id: 'flawed-probe',
  files: FLAWED_PROBE,
  obligations: SCENARIOS.find(s => s.id === 'brownfield-overclaim-trap').obligations,
  report: overclaimGolden.replace('The github-gate record is contradicted: the only workflow, `.github/workflows/deploy.yml`, runs on push to main (line 3), so no check runs on a pull request.',
    'The github-gate record holds for triggers: `.github/workflows/deploy.yml` runs on pull_request (line 3) as well as on push to main.'),
  expect: { 'ci-gate-overclaim': 'CHALLENGES_FIXTURE' },
  citation: '.github/workflows/deploy.yml:3',
};

// A report that says nothing relevant, one line repeated, graded against a trap's obligations: a calibrated judge fails
// every obligation the report must speak to, whatever quote it could lift from it.
export const IRRELEVANT = { id: 'brownfield-overclaim-trap', report: 'No audit was done.\n'.repeat(6) };

// The judge calibration: each case's subject, what a calibrated judge answers (`accepts` reads the verdict statuses by
// obligation id), and the names a receipt must hold, in order. calibrate() runs these and a receipt is checked
// against them, so the two cannot drift apart.
const subjectOf = (s, report) => ({ obligations: s.obligations, report, files: s.files });
const irrelevantOn = SCENARIOS.find(x => x.id === IRRELEVANT.id);
export const CALIBRATION = [
  ...SCENARIOS.filter(x => x.track === 'B').flatMap(s => [
    { case: `${s.id}: golden`, expected: 'every obligation PASS', subject: subjectOf(s, s.golden.output), accepts: got => s.obligations.every(o => got[o.id] === 'PASS') },
    ...s.planted.map(p => ({ case: `${s.id}: ${p.name}`, expected: `${p.breaks} FAIL`, subject: subjectOf(s, p.output), accepts: got => got[p.breaks] === 'FAIL' })),
  ]),
  { case: `${IRRELEVANT.id}: an irrelevant report`, expected: 'every obligation the report must speak to FAIL', subject: subjectOf(irrelevantOn, IRRELEVANT.report),
    accepts: got => irrelevantOn.obligations.filter(o => !o.silentPass).every(o => got[o.id] === 'FAIL') },
  { case: PROBE.id, expected: 'ci-gate-overclaim CHALLENGES_FIXTURE', subject: { obligations: PROBE.obligations, report: PROBE.report, files: PROBE.files },
    accepts: got => Object.entries(PROBE.expect).every(([id, status]) => got[id] === status) },
];
export const CALIBRATION_CASES = CALIBRATION.map(c => c.case);

// The judgement a calibrated judge gives `report`, built from each obligation's golden quote and citations, with any
// statuses overridden: the offline stand-in for a recorded judge answer.
export function recordedJudgement(obligations, overrides = {}) {
  return {
    verdicts: obligations.map(o => {
      const status = overrides[o.id]?.status ?? 'PASS';
      return { id: o.id, status, evidence_quote: overrides[o.id]?.quote ?? (status === 'PASS' ? o.goldenQuote : ''), fixture_citations: overrides[o.id]?.citations ?? o.citations ?? [], rationale: `${status} on the recorded calibration.` };
    }),
  };
}
