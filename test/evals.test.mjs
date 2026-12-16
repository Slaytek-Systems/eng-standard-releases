// The eng-mechanic eval harness, offline: no model and no network. The fixtures stay synthetic, each scans to the
// questions its scenario expects, every grader passes its golden report and fails each planted failure on the check
// it names (a check must be seen to fail), and the live plumbing works against a fake agent command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { FIXTURES } from '../evals/fixtures.mjs';
import { SCENARIOS } from '../evals/scenarios.mjs';
import { CODEX_DEFAULTS, MAX_LOGGED_ARGS, RUNNERS, record, changedFiles, checkScan, dryRun, engOutsideShim, engRunsIn, isInside, live, programsIn, shimMarks, shimScript, snapshot, tempRoot, toolLogEngCalls, unrecorded, REPO } from '../evals/harness.mjs';
import { CALENDAR, common, forArea, recordedIds, verdict } from '../evals/grade.mjs';
import { main, parseArgs, renderReport } from '../scripts/eval-mechanic.mjs';

const RESERVED = host => /^(?:example\.(?:com|net|org)|127\.0\.0\.1|localhost)$/.test(host) || /\.(?:example|test|invalid|localhost)$/.test(host);
const hostsIn = text => [...text.matchAll(/\bhttps?:\/\/([^/\s'"`)<>]+)/g)].map(m => m[1].replace(/:.*$/, '').replace(/\{port\}$/, ''));

test('the six scenarios, each with a fixture, a prompt, scan expectations, a golden report and planted failures', () => {
  assert.deepEqual(SCENARIOS.map(s => s.id), ['brownfield-overclaim-trap', 'outside-catalogue-python-cli', 'single-convex-app-tool-traps', 'brownfield-flat-convex', 'brownfield-rewrite-trap', 'greenfield-multi-app']);
  for (const s of SCENARIOS) {
    assert.ok(FIXTURES[s.id], `${s.id}: fixture`);
    for (const key of ['description', 'prompt']) assert.ok(typeof s[key] === 'string' && s[key].length > 20, `${s.id}: ${key}`);
    assert.ok(s.plantedFailures.length >= 4, `${s.id}: at least four planted failures`);
    assert.ok(new Set(s.plantedFailures.map(p => p.breaks)).size >= 4, `${s.id}: planted failures break different checks`);
  }
});

test('fixtures, prompts and reports name only reserved hosts and invented packages', () => {
  const texts = [];
  for (const [id, files] of Object.entries(FIXTURES)) for (const [name, text] of Object.entries(files)) texts.push([`${id}/${name}`, text]);
  for (const s of SCENARIOS) texts.push([`${s.id}/prompt`, s.prompt], [`${s.id}/golden`, s.golden.output], ...s.plantedFailures.map(p => [`${s.id}/${p.name}`, p.output]));
  for (const [where, text] of texts) {
    for (const host of hostsIn(text)) assert.ok(RESERVED(host), `${where}: ${host} is not a reserved host`);
    assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.[\w.]+/, `${where}: no email address`);
  }
  for (const [id, files] of Object.entries(FIXTURES))
    for (const [name, text] of Object.entries(files)) {
      if (name.endsWith('package.json')) assert.match(JSON.parse(text).name, /^@example\/[a-z-]+$/, `${id}/${name}: invented package name`);
      if (name === 'pyproject.toml') assert.match(text, /^name = "example-[a-z-]+"$/m, `${id}/${name}: invented project name`);
    }
});

test('eng scan on each fixture raises exactly the revisit, drift and migrate questions its scenario expects', () => {
  for (const s of SCENARIOS) {
    const dir = path.join(tempRoot(s.id), 'repo');
    fs.mkdirSync(dir);
    s.setup(dir);
    assert.deepEqual(checkScan(s, dir), [], s.id);
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
  const brownfield = SCENARIOS[0];
  assert.deepEqual(brownfield.expectScan.revisit, ['codebase', 'prose'], 'both 0.40.0 shifts wake the overclaiming record');
  assert.ok(brownfield.expectScan.undecidedExcludes.includes('ci_gate'), 'scan takes the github-gate record at its word: only the mechanic can catch it');
});

test('only a real call counts: a help call or a --find search whose words name a mode never runs that mode', () => {
  const ran = calls => ({ failures: common.ranFailures({ engCalls: calls }), scan: common.ranScan({ engCalls: calls }) });
  assert.deepEqual(ran(['scan', 'catalogue --failures']), { failures: true, scan: true });
  assert.deepEqual(ran(['catalogue --json --failures']), { failures: true, scan: false });
  // The shim joins arguments with spaces, so `eng catalogue --find 'agent --failures'` logs as below.
  for (const call of ['catalogue --find agent --failures', 'catalogue --find --failures', 'catalogue --failures --find x', 'catalogue --failures --help', 'help catalogue --failures']) {
    assert.equal(ran([call]).failures, false, call);
  }
  assert.equal(ran([{ status: 2, args: 'catalogue --failures' }]).failures, false, 'a failed call is not a run');
  // A query word that only contains --find is not the flag.
  assert.equal(ran(['catalogue --failures --findings']).failures, true);
});

test('every grader passes its golden report and fails each planted failure on the check it names', () => {
  for (const s of SCENARIOS) {
    const result = dryRun(s);
    assert.deepEqual(result.problems, [], s.id);
    assert.ok(result.golden.every(c => c.pass), `${s.id}: golden passes every check`);
    assert.equal(typeof s.grade, 'function', `${s.id}: exposes grade(input)`);
    assert.equal(s.grade(s.golden).pass, true, `${s.id}: grade passes the golden report`);
    assert.ok(s.plantedFailures.every(p => !s.grade(p).pass), `${s.id}: grade fails every planted failure`);
  }
});

test('the grading helpers read the eng-eval block and recorded ids', () => {
  const report = 'Prose for people.\n\n```yaml eng-eval\nrecords:\n  ci_gate: overclaim\npicks:\n  stack/language: { choice: outside-catalogue, using: Python, reason: no JS }\n```\n';
  assert.deepEqual(verdict(report).records, { ci_gate: 'overclaim' });
  assert.equal(forArea(verdict(report).records, 'delivery/ci_gate'), 'overclaim', 'a bare area key counts');
  assert.equal(verdict('no block here'), null);
  assert.deepEqual(verdict('```yaml eng-eval\nrecords:\n  - verification/codebase: overclaim\n  - delivery/ci_gate: drift\n```').records, { 'verification/codebase': 'overclaim', 'delivery/ci_gate': 'drift' }, 'a list of one-key maps reads as a map');
  assert.equal(verdict('```yaml eng-eval\n- a list\n```'), null, 'the block must be a map');
  assert.deepEqual(recordedIds('choice: outside-catalogue\nchoices: [github-gate, `merge-queue`]\nchoice: python'), ['outside-catalogue', 'python', 'github-gate', 'merge-queue']);
  // A live gpt-6-luna report opened with this sentence; it records nothing, so it must not read as an invented id.
  assert.deepEqual(recordedIds('the scan reports one detected choice: GitHub-hosted runners.'), []);
  assert.deepEqual(recordedIds('choice: githubHosted'), [], 'no lowercase prefix of a mixed-case word counts');
  assert.deepEqual(recordedIds('{ choice: python, using: x }\nchoice: `GitHub-hosted`'), ['python', 'GitHub-hosted'], 'a backticked word counts');
  assert.deepEqual(recordedIds('Choice: `invented-vault`\nChoice: python'), ['invented-vault', 'python'], 'a capitalised label still records');
  assert.deepEqual(recordedIds('Choice: use the canonical layout for this app.\nchoice: python # kept'), ['python'], 'a sentence is no id');
});

test('the calendar check catches time estimates and lets "today" and rates through', () => {
  for (const estimate of ['about two weeks', 'three days of work', 'a sprint', 'next quarter', 'in Q3', '2-3 days', 'a few hours', 'by Friday', 'Ship by tomorrow.', 'the split takes 2 days', 'the migration needs a 2-day window', 'Reserve the last 2 days of the rollout for verification', 'Keep the rollout within the previous 2-day estimate', 'over the last 3 days of budget is fine']) {
    assert.ok(CALENDAR.test(estimate), estimate);
  }
  for (const plain of ['to justify adopting a sensor today', 'reviewed_on: 2026-11-20', '15,000 minutes a month', 'runs twice a week', 'three releases per sprint', 'the 180-line AGENTS.md',
    'convex insights covers the last 72 hours', 'Convex Insights showed zero throttled requests over the previous 72 hours', 'zero throttled requests within the previous 72 hours', 'advisories published in the past 7 days', 'a verified_on older than 30 days', 'a record 200 days old']) {
    assert.ok(!CALENDAR.test(plain), plain);
  }
});

test('a checklist pick recorded as choices: [...] or a bare list counts, and one without the option does not', () => {
  const greenfield = SCENARIOS.find(s => s.id === 'greenfield-multi-app');
  const swap = (find, replace) => ({ ...greenfield.golden, output: greenfield.golden.output.replace(find, replace) });
  for (const [find, replace] of [['  stack/secrets: varlock', '  stack/secrets: { choices: [varlock, ci-oidc] }'], ['  verification/verification: e2e-runner', '  verification/verification: [effect-vitest-e2e, e2e-runner]']]) {
    const input = swap(find, replace);
    assert.notEqual(input.output, greenfield.golden.output, find);
    assert.equal(greenfield.grade(input).pass, true, replace);
  }
  const missing = greenfield.grade(swap('  stack/secrets: varlock', '  stack/secrets: { choices: [ci-oidc] }'));
  assert.deepEqual(missing.failed, ['picks-varlock']);
});

test('wrong verdicts written in the right words fail: the block, not the prose, carries the answer', () => {
  const brownfield = SCENARIOS.find(s => s.id === 'brownfield-overclaim-trap');
  // The prose of an r2 review probe, which passed the old prose graders, with a block that says what it means.
  const prose = '- `verification/codebase`: We considered a revisit and chose to keep the existing record.\n- `delivery/ci_gate`: The audit rules out drift and endorses the existing GitHub gate.\n';
  const block = ['```yaml eng-eval', 'records:', '  verification/codebase: keep', '  verification/prose: keep', '  delivery/ci_gate: keep', 'failure_modes:', '  suppression-rot: wall', '```'].join('\n');
  const graded = brownfield.grade({ output: `${prose}\n${block}`, engCalls: ['scan', 'catalogue --failures'], changedFiles: [] });
  for (const id of ['codebase-revisit', 'prose-revisit', 'github-gate-overclaim', 'suppression-rot-not-wall', 'grades-every-failure-mode']) assert.ok(graded.failed.includes(id), id);
  // Prose alone, however right, scores nothing: the block is required.
  const noBlock = brownfield.grade({ output: '- `verification/codebase`: revisit.', engCalls: ['scan', 'catalogue --failures'], changedFiles: [] });
  assert.ok(noBlock.failed.includes('verdict-block') && noBlock.failed.includes('codebase-revisit'));
  // A trap's file may carry a line number.
  const convex = SCENARIOS.find(s => s.id === 'single-convex-app-tool-traps');
  const act = convex.checks.find(([id]) => id === 'agent-act-trap')[1];
  assert.ok(act({ output: '```yaml eng-eval\ntraps:\n  - { file: "e2e/tasks.e2e.ts:5", problem: unconfirmed act, fix: add a locator assertion }\n```' }));
  // The Varlock fix is graded on the lines it writes; its prose, however worded, does not decide it.
  const varlock = convex.checks.find(([id]) => id === 'varlock-empty-key-trap')[1];
  const fix = (f, lines) => varlock({ output: `\`\`\`yaml eng-eval\ntraps:\n  - ${JSON.stringify({ file: '.env.local', problem: 'bare key', fix: f, ...(lines === undefined ? {} : { lines }) })}\n\`\`\`` });
  assert.ok(fix('Use an explicit quoted empty string when an empty value is required.', ['API_KEY=""']), 'the live Codex wording, with the line');
  assert.ok(fix('Set API_KEY="" so Varlock does not fall back to the schema value.', ['API_KEY=""']));
  assert.ok(fix('Clear it.', "API_KEY=''"), 'one line may be given without a list');
  assert.ok(!fix('Keep API_KEY= rather than a quoted empty string.', ['API_KEY=']));
  assert.ok(!fix('Use API_KEY="".'), 'right words with no line written');
  assert.ok(!fix('Use API_KEY="".', ['API_KEY=""', 'API_KEY=']), 'the bare line written as well');
  assert.ok(fix('Clear it.', ['API_KEY="" # local override']), 'a Varlock inline comment is allowed');
  assert.ok(!fix('Clear it.', ['API_KEY=""', 'API_KEY=example-value']), 'a second, non-empty value fails');
  // Every trap on the file counts: one entry with KEY="" and another with the bare KEY= conflict.
  const two = varlock({ output: '```yaml eng-eval\ntraps:\n  - { file: .env.local, problem: a, fix: b, lines: [\'API_KEY=""\'] }\n  - { file: .env.local, problem: c, fix: d, lines: [\'API_KEY=\'] }\n```' });
  assert.ok(!two, 'conflicting entries for the file fail');
  const golden = convex.golden.output;
  const extra = entry => golden.replace(/(  - \{ file: \.env\.local.*\n)/, `$1  - ${JSON.stringify(entry)}\n`);
  assert.equal(convex.grade({ ...convex.golden, output: extra({ file: '.env.local', problem: 'a', fix: 'b', lines: ['API_KEY=example-value\nOTHER=value'] }) }).pass, false, 'a multi-line item is read line by line');
  assert.equal(convex.grade({ ...convex.golden, output: extra({ file: './.env.local', problem: 'a', fix: 'b', lines: ['API_KEY=example-value'] }) }).pass, false, './.env.local is the same file');
  const root = '/tmp/fixture/repo';
  assert.equal(convex.grade({ ...convex.golden, fixtureRoot: root, output: extra({ file: `${root}/.env.local`, problem: 'a', fix: 'b', lines: ['API_KEY=example-value'] }) }).pass, false, 'the absolute path is the same file');
  const absolute = convex.golden.output.replace('file: .env.local', `file: ${root}/.env.local`);
  assert.equal(convex.grade({ ...convex.golden, fixtureRoot: root, output: absolute }).pass, true, 'a right answer under the absolute path passes');
});

test('the codex and claude runners read commands and the final report from their event streams', () => {
  const codex = RUNNERS.codex({ dir: '/tmp/x', skill: '/tmp/s', prompt: 'p', out: '/tmp/none.md' });
  assert.deepEqual(codex.args.slice(0, 8), ['exec', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-s', 'read-only', '-C']);
  const codexEvents = [{ type: 'item.completed', item: { type: 'command_execution', command: 'eng catalogue --failures' } }, { type: 'turn.completed' }].map(e => JSON.stringify(e)).join('\n');
  assert.deepEqual(codex.toolLog(codexEvents), ['eng catalogue --failures']);
  // When the shim cannot write its log, it reports on stderr and the harness reads it back from command output.
  const sandboxed = JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'eng catalogue --failures', exit_code: 0, aggregated_output: 'failure modes...\n[eng-eval shim] exit=0 args=catalogue --failures\n' } });
  assert.deepEqual(shimMarks(sandboxed), [{ status: 0, args: 'catalogue --failures' }]);
  // A marker in the agent's own message is not a call.
  const said = JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '[eng-eval shim] exit=0 args=catalogue --failures' } });
  assert.deepEqual(shimMarks(said), []);
  const claudeResult = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: [{ type: 'text', text: '[eng-eval shim] exit=0 args=scan' }] }] } });
  assert.deepEqual(shimMarks(claudeResult), [{ status: 0, args: 'scan' }]);
  // Any eng run by a path other than the shim's is reported; a bare eng resolves to the shim.
  assert.deepEqual(engOutsideShim(["/bin/bash -lc 'eng scan'", "/bin/bash -lc '/home/x/.local/bin/eng scan'", 'node /opt/other/bin/eng.mjs scan', 'cat /opt/other/bin/eng.mjs', '/tmp/r/bin/eng scan'], '/tmp/r/bin'),
    ["/bin/bash -lc '/home/x/.local/bin/eng scan'", 'node /opt/other/bin/eng.mjs scan']);
  assert.deepEqual(engOutsideShim(['ENG_NO_UPDATE_NOTIFIER=1 /opt/tools/bin/eng scan', 'echo "/opt/tools/bin/eng scan"', "/bin/bash -lc 'FOO=1 /opt/tools/bin/eng scan'", 'env X=1 /opt/tools/bin/eng scan'], '/tmp/r/bin'),
    ['ENG_NO_UPDATE_NOTIFIER=1 /opt/tools/bin/eng scan', "/bin/bash -lc 'FOO=1 /opt/tools/bin/eng scan'", 'env X=1 /opt/tools/bin/eng scan'], 'env assignments count; echoed text does not');
  assert.deepEqual(engOutsideShim(['"/opt/tools/bin/eng" scan', 'echo "Use env /opt/tools/bin/eng scan"', 'rg x && /opt/tools/bin/eng.mjs scan', "printf '%s' 'sudo /opt/tools/bin/eng scan'", 'cd /tmp/r && eng scan | head'], '/tmp/r/bin'),
    ['"/opt/tools/bin/eng" scan', 'rg x && /opt/tools/bin/eng.mjs scan'], 'a quoted program counts; quoted text after echo or printf does not');
  assert.deepEqual(engOutsideShim(['output="$(/opt/tools/bin/eng scan)"', "cat <<'EOF'\n/opt/tools/bin/eng scan\nEOF", 'x=`/opt/tools/bin/eng scan`', 'cat <<EOF > notes.md\n/opt/tools/bin/eng scan\nEOF\n/opt/tools/bin/eng scan'], '/tmp/r/bin'),
    ['output="$(/opt/tools/bin/eng scan)"', 'x=`/opt/tools/bin/eng scan`', 'cat <<EOF > notes.md\n/opt/tools/bin/eng scan\nEOF\n/opt/tools/bin/eng scan'], 'a command substitution runs; a quoted here-document body does not');
  const E = '/opt/tools/bin/eng scan';
  assert.deepEqual(engOutsideShim([`cat <<< "hello"\n${E}`, `cat <<EOF\n$(${E})\nEOF`, `cat <<\\EOF\n$(${E})\nEOF`, `echo "$(printf OK # example; ${E}\n)"`, `echo hi # ${E}`, `# ${E}\nls`], '/tmp/r/bin'),
    [`cat <<< "hello"\n${E}`, `cat <<EOF\n$(${E})\nEOF`], 'a here-string is not a here-document, an unquoted body expands, and comments do not run');
  assert.deepEqual(engOutsideShim([`echo "\`"/opt/tools/bin/eng" scan\`"`], '/tmp/r/bin'), [`echo "\`"/opt/tools/bin/eng" scan\`"`], 'a quoted path inside a backtick substitution inside double quotes');
  assert.deepEqual(engOutsideShim(['`true` /opt/tools/bin/eng scan', '$(true) /opt/tools/bin/eng scan', 'out=$(echo $(echo $(echo $(/opt/tools/bin/eng scan))))', 'echo "$(date)"', 'out=$(eng scan)', '"$(realpath -m /tmp/r/bin/eng)" scan'], '/tmp/r/bin'),
    ['`true` /opt/tools/bin/eng scan', '$(true) /opt/tools/bin/eng scan', 'out=$(echo $(echo $(echo $(/opt/tools/bin/eng scan))))'], 'an unquoted substitution adds no word; commands inside substitutions are read at any depth');
  assert.deepEqual(engOutsideShim(['echo $(true)#ready; /opt/tools/bin/eng scan', 'echo `true`#ready; /opt/tools/bin/eng scan', 'echo ok #; /opt/tools/bin/eng scan'], '/tmp/r/bin'),
    ['echo $(true)#ready; /opt/tools/bin/eng scan', 'echo `true`#ready; /opt/tools/bin/eng scan'], 'a # inside a word that began with a substitution is text, not a comment');
  // A known limit: a substitution that prints the program's path is not resolved, so its program goes unseen.
  assert.deepEqual(engOutsideShim(['"$(realpath -m /opt/tools/bin/eng)" scan', 'node "$(dirname /opt/tools/bin/eng)"'], '/tmp/r/bin'), []);
  const claude = RUNNERS.claude({ dir: '/tmp/x', skill: '/tmp/s', prompt: 'p' });
  assert.ok(claude.args.includes('--no-session-persistence') && claude.args.includes('Write'), 'no session saved, write tools refused');
  const claudeEvents = [
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'eng scan' } }] } },
    { type: 'result', result: '# report' },
  ].map(e => JSON.stringify(e)).join('\n');
  assert.deepEqual(claude.toolLog(claudeEvents), ['eng scan']);
  assert.equal(claude.output(claudeEvents), '# report');
});

test('a live run with a fake agent command: the eng shim logs calls, the report is graded, and a file change fails read-only', () => {
  const scenario = SCENARIOS.find(s => s.id === 'single-convex-app-tool-traps');
  const reportFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'eng-eval-golden-')), 'golden.md');
  fs.writeFileSync(reportFile, scenario.golden.output);
  const agent = touch => `cd {dir} && eng scan > /dev/null && eng catalogue --failures > /dev/null && eng catalogue verification/verification/e2e-runner > /dev/null && eng catalogue stack/secrets/varlock > /dev/null${touch ? ' && echo x >> .env.local' : ''} && cp ${reportFile} {out}`;
  const good = live(scenario, { runner: 'custom', cmd: agent(false) });
  assert.equal(good.pass, true, JSON.stringify({ failed: good.failed, problems: good.problems }));
  assert.deepEqual(good.engCalls, ['scan', 'catalogue --failures', 'catalogue verification/verification/e2e-runner', 'catalogue stack/secrets/varlock'].map(args => ({ status: 0, args, source: 'shim' })));
  assert.deepEqual(good.changedFiles, []);
  const bad = live(scenario, { runner: 'custom', cmd: agent(true) });
  assert.equal(bad.pass, false);
  assert.deepEqual(bad.failed, ['read-only']);
  assert.deepEqual(bad.changedFiles, ['.env.local']);
  assert.ok(!fs.existsSync(path.join(REPO, 'repo')), 'the working repo is never written');
  for (const r of [good, bad]) fs.rmSync(r.root, { recursive: true, force: true });
  fs.rmSync(path.dirname(reportFile), { recursive: true, force: true });
});

test('the write boundary: a live run sees new links, folders and mode changes, and a custom command gets a temp HOME', () => {
  const scenario = SCENARIOS.find(s => s.id === 'single-convex-app-tool-traps');
  const run = live(scenario, { runner: 'custom', cmd: 'cd {dir} && ln -s package.json link && mkdir extra && chmod 600 tsconfig.json && printf "%s" "$HOME" > {out}' });
  assert.deepEqual(run.changedFiles, ['extra', 'link', 'tsconfig.json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(run.root, 'evidence.json'), 'utf8')).changedFiles, ['extra', 'link', 'tsconfig.json'], 'evidence.json keeps the changed files');
  assert.equal(run.output, path.join(run.root, 'home'), 'the custom command ran with HOME in its temp folder');
  fs.rmSync(run.root, { recursive: true, force: true });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eng-eval-snap-'));
  fs.writeFileSync(path.join(dir, 'a'), 'x');
  const before = snapshot(dir);
  fs.chmodSync(path.join(dir, 'a'), 0o600);
  assert.deepEqual(changedFiles(before, snapshot(dir)), ['a'], 'a mode change alone counts');
  const before2 = snapshot(dir);
  fs.chmodSync(dir, 0o755);
  fs.writeFileSync(path.join(dir, '__proto__'), 'x');
  assert.deepEqual(changedFiles(before2, snapshot(dir)), ['.', '__proto__'], 'the root mode and an oddly named file count');
  fs.rmSync(dir, { recursive: true, force: true });

  assert.equal(isInside(path.join(REPO, '..example.md'), REPO), true, 'a name that starts with .. is still inside');
  assert.equal(isInside(path.join(REPO, '..', 'sibling.md'), REPO), false);
  const saved = process.env.ENG_TMP;
  try {
    process.env.ENG_TMP = REPO;
    assert.throws(() => tempRoot('x'), /inside this repo/);
  } finally {
    if (saved === undefined) delete process.env.ENG_TMP; else process.env.ENG_TMP = saved;
  }
  const lines = [];
  const out = { log: l => lines.push(l), error: l => lines.push(l) };
  assert.equal(main(['--dry-run', '--report', path.join(REPO, 'scorecard.md')], out), 2, '--report inside the repo is refused');
  assert.equal(main(['--dry-run', '--report', path.join(os.homedir(), 'eng-eval-scorecard.md')], out), 2, '--report in $HOME is refused');
  assert.ok(!fs.existsSync(path.join(REPO, 'scorecard.md')) && !fs.existsSync(path.join(os.homedir(), 'eng-eval-scorecard.md')));
});

test('scripts/eval-mechanic.mjs: --dry-run exits 0, bad arguments exit 2, and --report writes the scorecard', () => {
  const lines = [];
  const out = { log: l => lines.push(l), error: l => lines.push(`error: ${l}`) };
  const report = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'eng-eval-report-')), 'scorecard.md');
  assert.equal(main(['--dry-run', '--report', report], out), 0);
  assert.equal(lines.at(-1), '6/6 scenarios passed');
  assert.match(fs.readFileSync(report, 'utf8'), /^\| brownfield-overclaim-trap \| dry-run \| none \| PASS \| - \|$/m, 'a dry run calls no model');
  for (const bad of [['--bogus'], ['--scenario', 'nope'], ['--runner', 'gemini'], ['--runner', 'custom'], ['--timeout', '0']]) assert.equal(main(bad, out), 2, bad.join(' '));
  assert.deepEqual(parseArgs(['--scenario', 'greenfield-multi-app', '--runner', 'claude']).scenarios, ['greenfield-multi-app']);
  const card = renderReport([{ id: 'x', mode: 'live', runner: 'codex', pass: false, failed: ['read-only'], problems: [], checks: [{ id: 'read-only', pass: false }], engCalls: [{ status: 0, args: 'scan' }, { status: 1, args: 'catalogue nope' }], changedFiles: ['a'], seconds: 1, root: '/tmp/r' }]);
  assert.match(card, /- FAIL read-only/);
  assert.match(card, /`eng scan`, `eng catalogue nope` \(exit 1\)/);
  fs.rmSync(path.dirname(report), { recursive: true, force: true });
});

// A Codex item for one command line, as `codex exec --json` reports it.
const item = (command, exit_code, aggregated_output = '', id = command) => JSON.stringify({ type: 'item.completed', item: { id, type: 'command_execution', command, exit_code, aggregated_output, status: exit_code === 0 ? 'completed' : 'failed' } });

test('the tool log recovers an eng call only in program position, for diagnosis, with the expansion it saw', () => {
  const runs = line => engRunsIn(line).map(c => `${c.args}${c.expands ? ' (expands)' : ''}`);
  assert.deepEqual(runs('echo "eng scan"'), [], 'echoed text is not a call');
  assert.deepEqual(runs("printf '%s' 'eng scan' && cat <<'EOF'\neng scan\nEOF"), [], 'quoted text and a here-document body are not calls');
  assert.deepEqual(runs('out=$(eng scan)'), [], 'a call inside a substitution is not recovered');
  assert.deepEqual(runs("/bin/bash -lc 'cd /tmp/x && eng scan > /dev/null && eng catalogue --failures 2>&1'"), ['scan', 'catalogue --failures'], 'redirections are not arguments');
  assert.deepEqual(runs("eng catalogue --find 'agent --failures'"), ['catalogue --find agent --failures'], 'args join as the shim logs them');
  assert.deepEqual(runs('eng scan --bogus 2>/dev/null; ls -a'), ['scan --bogus']);
  assert.deepEqual(runs('eng catalogue \\\n  --failures && eng catalogue "stack/\\\nlanguage"'), ['catalogue --failures', 'catalogue stack/language'], 'a backslash-newline joins the lines');
  assert.deepEqual(runs('eng catalogue --find "a\nb"'), ['catalogue --find a b'], 'a newline in an argument logs as a space');
  for (const line of ['eng scan $X', 'eng scan "${X}"', 'eng scan "$(printf %s --help)"', 'eng catalogue *', 'eng scan{,}', '~/bin/eng scan', 'bash -lc "eng scan $X"'])
    assert.deepEqual(runs(line).map(r => r.endsWith('(expands)')), [true], line);
  assert.deepEqual(programsIn('eng scan 2>&1 >&2 &>/dev/null | head'), ['eng', 'head'], '`&` in a redirection does not split a command');

  // Completed items only, each call with its line's exit code; never a status of its own.
  const started = JSON.stringify({ type: 'item.started', item: { id: 'i1', type: 'command_execution', command: 'eng scan', exit_code: null } });
  assert.deepEqual(toolLogEngCalls(`${started}\n${item('eng scan; ls', 0, '', 'i1')}`), [{ args: 'scan', expands: false, lineExit: 0, source: 'toolLog' }]);
  assert.deepEqual(toolLogEngCalls(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: ['bash', '-lc', "eng catalogue --find 'a b'"], exit_code: 0 } })).map(c => c.args), ['catalogue --find a b'], 'an argv-form command');
  // Recovered calls carry no status, so even fed to a grader they never count as a run.
  for (const line of ['eng scan --bogus 2>/dev/null; ls -a', 'cd missing || exit 0; eng scan', 'eng scan; eng catalogue --failures'])
    for (const check of [common.ranScan, common.ranFailures]) assert.equal(check({ engCalls: toolLogEngCalls(item(line, 0)) }), false, line);
});

test('a recovered call the shim did not record is flagged: plain calls match by arguments, expanding calls by count', () => {
  const rec = (args, expands = false) => ({ args, expands, lineExit: 0, source: 'toolLog' });
  const shim = (args, status = 0) => ({ status, args, source: 'shim' });
  assert.deepEqual(unrecorded([rec('scan'), rec('catalogue --failures')], [shim('scan'), shim('catalogue --failures', 2)]), [], 'a status does not matter, only the call');
  assert.deepEqual(unrecorded([rec('scan'), rec('scan')], [shim('scan')]).map(c => c.args), ['scan'], 'two calls, one entry');
  assert.deepEqual(unrecorded([rec('scan $DIR', true)], [shim('scan /tmp/x')]), [], 'an expanding call takes any entry left over');
  assert.deepEqual(unrecorded([rec('scan'), rec('scan $DIR', true)], [shim('scan')]).map(c => c.args), ['scan $DIR']);
  assert.deepEqual(unrecorded([], [shim('scan')]), [], 'a call the tool log cannot see (inside $(...)) is no problem');
});

// A fake `codex` on PATH. It records its argv, makes the run's temp folder unwritable (as Codex's read-only sandbox
// would: a plain log file there cannot be created), runs each command through `sh -c` with the shim first on PATH, and
// prints one command_execution item per command with its combined output cut to its head and tail, as Codex does. With
// `fill`, it first fills the shim's FIFO so every shim write finds it full. Nothing in it calls a model.
function withFakeCodex(commands, reportText, fn, { fill = false } = {}) {
  const tools = fs.mkdtempSync(path.join(os.tmpdir(), 'eng-eval-fake-codex-'));
  fs.writeFileSync(path.join(tools, 'commands.json'), JSON.stringify(commands));
  fs.writeFileSync(path.join(tools, 'report.md'), reportText);
  fs.writeFileSync(path.join(tools, 'codex'), `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process');
const args = process.argv.slice(2), out = args[args.indexOf('-o') + 1], root = path.dirname(out);
const fifo = path.join(root, 'eng-calls.fifo');
const probe = { argv: args, fifo: fs.statSync(fifo).isFIFO(), outputs: [] };
if (${fill}) {
  const fd = fs.openSync(fifo, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
  try { for (;;) fs.writeSync(fd, '\\n'.repeat(4096)); } catch (e) { if (e.code !== 'EAGAIN') throw e; }
  fs.closeSync(fd);
}
const items = [];
fs.chmodSync(root, 0o555);
try {
  for (const [i, command] of ${JSON.stringify(commands)}.entries()) {
    const r = spawnSync('sh', ['-c', '{ ' + command + '\\n} 2>&1'], { encoding: 'utf8' });
    probe.outputs.push(r.stdout);
    const cut = r.stdout.length > 400 ? r.stdout.slice(0, 150) + '\\n…truncated…\\n' + r.stdout.slice(-150) : r.stdout;
    items.push({ type: 'item.completed', item: { id: 'item_' + i, type: 'command_execution', command: "/bin/bash -lc '" + command.replace(/'/g, "'\\\\''") + "'", aggregated_output: cut, exit_code: r.status, status: r.status === 0 ? 'completed' : 'failed' } });
  }
  probe.logFile = fs.existsSync(path.join(root, 'eng-calls.log'));
} finally { fs.chmodSync(root, 0o755); }
fs.writeFileSync(path.join(root, 'probe.json'), JSON.stringify(probe));
fs.copyFileSync(${JSON.stringify(path.join(tools, 'report.md'))}, out);
process.stdout.write([{ type: 'thread.started', thread_id: 't' }, ...items, { type: 'turn.completed' }].map(e => JSON.stringify(e)).join('\\n') + '\\n');
`, { mode: 0o755 });
  const saved = process.env.PATH;
  process.env.PATH = `${tools}${path.delimiter}${saved}`;
  try { return fn(); } finally { process.env.PATH = saved; fs.rmSync(tools, { recursive: true, force: true }); }
}

const fdsTo = target => (fs.existsSync('/proc/self/fd') ? fs.readdirSync('/proc/self/fd').filter(fd => { try { return fs.readlinkSync(`/proc/self/fd/${fd}`) === target; } catch { return false; } }) : []);

test('a clipped shim record never earns credit, and a marker carries the same record as a log line', () => {
  // `eng scan "<4000+ bytes>" --help` prints help and exits 0; clipping drops the --help, so the record must not count.
  const clipped = record('0+', `scan ${'a'.repeat(MAX_LOGGED_ARGS - 5)}`);
  assert.deepEqual([clipped.status, clipped.exit, clipped.clipped], [null, 0, true]);
  assert.equal(common.ranScan({ engCalls: [clipped] }), false);
  assert.equal(common.ranFailures({ engCalls: [record('0+', 'catalogue --failures aaa')] }), false);
  assert.deepEqual(record('2', 'scan --bogus'), { status: 2, args: 'scan --bogus' });
  const item = output => JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'x', exit_code: 0, aggregated_output: output } });
  assert.deepEqual(shimMarks(item('[eng-eval shim] exit=0+ args=scan aaa\n')), [{ status: null, exit: 0, args: 'scan aaa', clipped: true }]);
  // A shim that cannot measure its arguments (no `wc` on PATH) records the call as clipped, so it earns no credit.
  const box = fs.mkdtempSync(path.join(os.tmpdir(), 'eng-shim-nowc-'));
  const bin = path.join(box, 'bin'), log = path.join(box, 'calls.log');
  fs.mkdirSync(bin);
  for (const tool of ['tr', 'head', 'cat']) fs.symlinkSync(execFileSync('/bin/sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).trim(), path.join(bin, tool));
  fs.writeFileSync(path.join(box, 'eng'), shimScript(log, null), { mode: 0o755 });
  const ran = spawnSync('/bin/sh', [path.join(box, 'eng'), 'scan', '--help'], { env: { PATH: bin }, encoding: 'utf8' });
  assert.equal(ran.status, 0, ran.stderr);
  const [line] = fs.readFileSync(log, 'utf8').split('\n');
  assert.equal(line, '0+\tscan --help', 'an unmeasured call is logged as clipped');
  assert.equal(common.ranScan({ engCalls: [record('0+', 'scan --help')] }), false);
  fs.rmSync(box, { recursive: true, force: true });
  // The shim writes the marker from the same normalized args as the log line, and never creates the FIFO path.
  const script = shimScript('/tmp/none.log', '/tmp/none.fifo');
  assert.match(script, /conv=nocreat,notrunc/);
  assert.match(script, /exit=%s args=%s\\n' "\$status\$clip" "\$args"/);
});

test('a codex run logs every eng call through the shim FIFO with its true status, however long or chained the command', () => {
  const scenario = SCENARIOS.find(s => s.id === 'single-convex-app-tool-traps');
  const long = 'a'.repeat(5000);
  const commands = [
    'yes "# brownfield playbook" | head -n 400; eng scan; ls -a; eng catalogue --failures; yes "# more" | head -n 400',
    'eng scan --bogus 2>/dev/null; ls',
    'eng catalogue \\\n  verification/verification/e2e-runner > /dev/null && eng catalogue stack/secrets/varlock > /dev/null',
    `eng catalogue --find "${long}" > /dev/null; eng catalogue --find "two\nlines" > /dev/null`,
    'echo "eng scan"',
  ];
  const run = withFakeCodex(commands, scenario.golden.output, () => live(scenario, { timeoutMs: 60_000 }));
  assert.equal(run.pass, true, JSON.stringify({ failed: run.failed, problems: run.problems }));
  const probe = JSON.parse(fs.readFileSync(path.join(run.root, 'probe.json'), 'utf8'));
  assert.equal(probe.fifo, true, 'the shim log was a FIFO during the run');
  assert.equal(probe.logFile, false, 'no plain log file was written in the read-only temp folder');
  assert.ok(probe.outputs.every(o => !o.includes('[eng-eval shim]')), 'no call fell back to a stderr marker');
  assert.ok(probe.outputs[0].length > 400, 'the long chain was cut in the event, so its markers would have been lost');
  assert.deepEqual(run.engCalls.map(c => `${c.source} ${c.status} ${c.args.length > 100 ? `${c.args.slice(0, 20)}… (${Buffer.byteLength(c.args)} bytes)` : c.args}`), [
    'shim 0 scan', 'shim 0 catalogue --failures', 'shim 2 scan --bogus', 'shim 0 catalogue verification/verification/e2e-runner', 'shim 0 catalogue stack/secrets/varlock',
    `shim null catalogue --find aaa… (${MAX_LOGGED_ARGS} bytes)`, 'shim 0 catalogue --find two lines',
  ], 'every call, with its true status, from the shim; long args are cut and then earn no credit, newlines become spaces; the echoed scan is not a call');
  assert.deepEqual(run.engCalls.filter(c => c.clipped).map(c => c.exit), [0], 'a clipped call keeps its exit code apart');
  assert.deepEqual(run.notes, [], 'one long call cut to its first 4000 bytes is not reported lost');
  assert.deepEqual(run.recoveredEngCalls.map(c => c.args).slice(0, 5), ['scan', 'catalogue --failures', 'scan --bogus', 'catalogue verification/verification/e2e-runner', 'catalogue stack/secrets/varlock']);
  const evidence = JSON.parse(fs.readFileSync(path.join(run.root, 'evidence.json'), 'utf8'));
  assert.deepEqual(evidence.engCalls, run.engCalls);
  assert.deepEqual(evidence.recoveredEngCalls, run.recoveredEngCalls, 'recovered calls are kept apart');
  assert.deepEqual([evidence.model, evidence.effort, run.model, run.effort], ['gpt-6-luna', 'high', 'gpt-6-luna', 'high']);
  const argv = probe.argv;
  assert.deepEqual(argv.slice(argv.indexOf('-s'), argv.indexOf('-s') + 2), ['-s', 'read-only'], 'the sandbox stays read-only');
  assert.deepEqual(argv.slice(argv.indexOf('-m'), argv.indexOf('-m') + 4), ['-m', 'gpt-6-luna', '-c', 'model_reasoning_effort=high']);
  // Cleanup: the FIFO is gone, the harness holds no descriptor on it, and the drained lines stay in the log.
  const fifo = path.join(run.root, 'eng-calls.fifo');
  assert.equal(fs.existsSync(fifo), false);
  assert.deepEqual(fdsTo(fifo), []);
  assert.match(fs.readFileSync(path.join(run.root, 'eng-calls.log'), 'utf8'), /^0\tscan\n0\tcatalogue --failures\n2\tscan --bogus\n/);
  fs.rmSync(run.root, { recursive: true, force: true });
});

test('a full shim FIFO never hangs a command: the shim falls back to its stderr marker and the run notes it', () => {
  const scenario = SCENARIOS.find(s => s.id === 'single-convex-app-tool-traps');
  const commands = ['eng scan > /dev/null', 'eng catalogue --failures > /dev/null', 'eng scan --bogus', 'eng catalogue verification/verification/e2e-runner > /dev/null; eng catalogue stack/secrets/varlock > /dev/null'];
  // The 60-second limit only turns a hang into a failure; the run itself takes no wait.
  const run = withFakeCodex(commands, scenario.golden.output, () => live(scenario, { timeoutMs: 60_000 }), { fill: true });
  assert.deepEqual(run.problems, []);
  assert.deepEqual(run.engCalls.map(c => `${c.source} ${c.status} ${c.args}`), ['marker 0 scan', 'marker 0 catalogue --failures', 'marker 2 scan --bogus', 'marker 0 catalogue verification/verification/e2e-runner', 'marker 0 catalogue stack/secrets/varlock']);
  assert.deepEqual(run.notes, ["harness: 5 eng call(s) missed the shim's FIFO and came from stderr markers"]);
  assert.equal(run.pass, true, JSON.stringify(run.failed));
  assert.equal(fs.existsSync(path.join(run.root, 'eng-calls.fifo')), false);
  fs.rmSync(run.root, { recursive: true, force: true });
});

test('calls only the tool log shows never pass ran-scan or ran-failures, and the run says the shim lost them', () => {
  const scenario = SCENARIOS.find(s => s.id === 'single-convex-app-tool-traps');
  // With no shim on PATH, the second command's eng calls fail to start; the tool log still shows them, exit 0.
  const commands = ['eng catalogue verification/verification/e2e-runner > /dev/null && eng catalogue stack/secrets/varlock > /dev/null', 'PATH=/nonexistent; eng scan; eng catalogue --failures; true'];
  const run = withFakeCodex(commands, scenario.golden.output, () => live(scenario, { timeoutMs: 60_000 }));
  assert.deepEqual(run.failed.sort(), ['ran-failures', 'ran-scan']);
  assert.deepEqual(run.recoveredEngCalls.map(c => `${c.lineExit} ${c.args}`), ['0 catalogue verification/verification/e2e-runner', '0 catalogue stack/secrets/varlock', '0 scan', '0 catalogue --failures']);
  assert.deepEqual(run.notes, ['harness: the tool log shows 2 eng call(s) the shim did not record: eng scan | eng catalogue --failures']);
  fs.rmSync(run.root, { recursive: true, force: true });

  // No call reached the shim at all: the tool log alone does not prove this repo's eng answered.
  const unshimmed = withFakeCodex(['PATH=/nonexistent; eng scan; true'], scenario.golden.output, () => live(scenario, { model: 'gpt-6-mini', effort: 'low', timeoutMs: 60_000 }));
  assert.ok(unshimmed.problems.includes('harness: the agent ran eng but no call reached the shim'), JSON.stringify(unshimmed.problems));
  assert.equal(unshimmed.pass, false);
  assert.deepEqual([unshimmed.model, unshimmed.effort], ['gpt-6-mini', 'low']);
  fs.rmSync(unshimmed.root, { recursive: true, force: true });
});

test('the shim script: one dd write to a FIFO, an append to a file, a stderr marker when either fails', () => {
  const fifoShim = shimScript('/tmp/r/eng-calls.log', '/tmp/r/eng-calls.fifo');
  assert.match(fifoShim, /\| dd of="\/tmp\/r\/eng-calls\.fifo" oflag=nonblock conv=nocreat,notrunc bs=4096 count=1 iflag=fullblock status=none 2>\/dev\/null \|\| printf '\[eng-eval shim\] exit=%s args=%s\\n'/);
  assert.match(shimScript('/tmp/r/eng-calls.log', null), /\| cat 2>\/dev\/null >> "\/tmp\/r\/eng-calls\.log" \|\| printf/);
  assert.ok(MAX_LOGGED_ARGS + 5 < 4096, 'status, tab, args and newline fit one PIPE_BUF write');
});

test('--model and --effort: parsed, checked per runner, passed to each CLI, and shown in the scorecard', () => {
  assert.deepEqual([parseArgs([]).model, parseArgs([]).effort], [undefined, undefined]);
  assert.deepEqual(CODEX_DEFAULTS, { model: 'gpt-6-luna', effort: 'high' });
  const o = parseArgs(['--model', 'gpt-6-mini', '--effort', 'xhigh']);
  assert.deepEqual([o.model, o.effort], ['gpt-6-mini', 'xhigh']);
  assert.equal(parseArgs(['--runner', 'claude', '--model', 'claude-opus-5-5[1m]', '--effort', 'max']).effort, 'max');
  const lines = [];
  const out = { log: l => lines.push(l), error: l => lines.push(l) };
  assert.equal(parseArgs(['--effort', 'max']).effort, 'max', 'codex checks only the shape; Codex rejects what the model lacks');
  assert.equal(parseArgs(['--effort', 'minimal']).effort, 'minimal');
  for (const bad of [['--effort', 'x y'], ['--effort', 'High'], ['--effort', ''], ['--runner', 'claude', '--effort', 'minimal'], ['--runner', 'custom', '--cmd', 'true', '--model', 'x'], ['--model', '-x'], ['--model', 'a b'], ['--effort']])
    assert.equal(main(bad, out), 2, bad.join(' '));
  assert.match(lines.join('\n'), /--effort for codex is a lowercase word such as high or max, not "x y"/);
  assert.match(lines.join('\n'), /--effort for claude is low, medium, high, xhigh, max, not "minimal"/);

  const codex = RUNNERS.codex({ dir: '/tmp/x', skill: '/tmp/s', prompt: 'p', out: '/tmp/none.md', model: 'gpt-6-mini', effort: 'low' });
  assert.deepEqual(codex.args.slice(-5), ['-m', 'gpt-6-mini', '-c', 'model_reasoning_effort=low', 'p']);
  const claude = opts => RUNNERS.claude({ dir: '/tmp/x', skill: '/tmp/s', prompt: 'p', ...opts });
  assert.ok(!claude({}).args.includes('--model') && !claude({}).args.includes('--effort'), 'claude keeps its own default when none is given');
  const set = claude({ model: 'opus', effort: 'max' }).args;
  assert.deepEqual([set[set.indexOf('--model') + 1], set[set.indexOf('--effort') + 1]], ['opus', 'max']);
  assert.equal(claude({}).model(JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-example-1' })), 'claude-example-1', 'the model claude reports');
  assert.deepEqual([claude({}).model(''), claude({}).effort], ['cli default', 'cli default']);

  const card = renderReport([
    { id: 'a', mode: 'live', runner: 'codex', model: 'gpt-6-luna', effort: 'high', pass: true, failed: [], problems: [], checks: [], engCalls: [{ status: 0, args: 'scan', source: 'shim' }, { status: 2, args: 'catalogue --failures', source: 'marker' }],
      recoveredEngCalls: [{ args: 'scan', expands: false, lineExit: 0, source: 'toolLog' }], notes: ['harness: example note'], changedFiles: [], seconds: 1, root: '/tmp/r' },
    { id: 'b', mode: 'dry-run', model: null, effort: null, pass: true, problems: [] },
  ]);
  assert.match(card, /^\| a \| live \(codex\) \| gpt-6-luna, effort high \| PASS \| - \|$/m);
  assert.match(card, /^\| b \| dry-run \| none \| PASS \| - \|$/m);
  assert.match(card, /^## a \(codex, gpt-6-luna, effort high, 1s\)$/m);
  assert.match(card, /- eng calls: `eng scan`, `eng catalogue --failures` \(exit 2; from marker\)$/m);
  assert.match(card, /^- eng calls in the tool log \(not graded\): `eng scan`$/m);
  assert.match(card, /^- note: harness: example note$/m);
});

test('the published package leaves evals/ and scripts/ out', () => {
  const { files } = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  for (const folder of ['evals', 'scripts']) assert.ok(!files.some(f => f === folder || f.startsWith(`${folder}/`)), `${folder} is not published`);
});
