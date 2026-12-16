// The eng-mechanic eval harness, offline: no model and no network. The fixtures stay synthetic, each scans to the
// questions its scenario expects, every grader passes its golden report and fails each planted failure on the check
// it names (a check must be seen to fail), and the live plumbing works against a fake agent command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FIXTURES } from '../evals/fixtures.mjs';
import { SCENARIOS } from '../evals/scenarios.mjs';
import { RUNNERS, changedFiles, checkScan, dryRun, engOutsideShim, isInside, live, shimMarks, snapshot, tempRoot, REPO } from '../evals/harness.mjs';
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
  // Under Codex's read-only sandbox the shim cannot write its log, so it reports on stderr and the harness reads it back.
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
  assert.deepEqual(good.engCalls, [{ status: 0, args: 'scan' }, { status: 0, args: 'catalogue --failures' }, { status: 0, args: 'catalogue verification/verification/e2e-runner' }, { status: 0, args: 'catalogue stack/secrets/varlock' }]);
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
  assert.match(fs.readFileSync(report, 'utf8'), /^\| brownfield-overclaim-trap \| dry-run \| PASS \| - \|$/m);
  for (const bad of [['--bogus'], ['--scenario', 'nope'], ['--runner', 'gemini'], ['--runner', 'custom'], ['--timeout', '0']]) assert.equal(main(bad, out), 2, bad.join(' '));
  assert.deepEqual(parseArgs(['--scenario', 'greenfield-multi-app', '--runner', 'claude']).scenarios, ['greenfield-multi-app']);
  const card = renderReport([{ id: 'x', mode: 'live', runner: 'codex', pass: false, failed: ['read-only'], problems: [], checks: [{ id: 'read-only', pass: false }], engCalls: [{ status: 0, args: 'scan' }, { status: 1, args: 'catalogue nope' }], changedFiles: ['a'], seconds: 1, root: '/tmp/r' }]);
  assert.match(card, /- FAIL read-only/);
  assert.match(card, /`eng scan`, `eng catalogue nope` \(exit 1\)/);
  fs.rmSync(path.dirname(report), { recursive: true, force: true });
});

test('the published package leaves evals/ and scripts/ out', () => {
  const { files } = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  for (const folder of ['evals', 'scripts']) assert.ok(!files.some(f => f === folder || f.startsWith(`${folder}/`)), `${folder} is not published`);
});
