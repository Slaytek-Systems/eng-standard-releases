#!/usr/bin/env node
// Behavioral evals for skills/eng-mechanic. `--dry-run` calls no model: it checks each fixture's `eng scan` questions,
// proves every Track A oracle passes its clean twin and fails each defect twin, and calibrates the Track B judge checks
// on recorded judgements. Without it, one agent CLI runs per scenario and trial, one after another, on a temp copy of
// the fixture: Track A scenarios are graded by their oracles on the files the agent left, Track B scenarios by a judge
// from the other model family. `--calibrate` also runs that judge on the golden and planted reports and the flawed
// probe, and `--receipt` writes evals/receipts/<surface hash>.json when a full live run and its calibration pass, the
// receipt npm test requires. No dependency beyond the package's own. It writes inside this repo only that receipt, and
// never in $HOME (a --report or ENG_TMP path there is refused). A live run that passes removes its temp folder; one that
// fails keeps it for inspection, and --keep-temp keeps them all.
//
// Usage: node scripts/eval-mechanic.mjs [--dry-run] [--scenario <id>]... [--runner codex|claude|custom]
//          [--model <id>] [--effort <level>] [--cmd "<template with {dir} {skill} {prompt_file} {out}>"]
//          [--judge agy|codex] [--judge-model <id>] [--trials <n>] [--calibrate] [--receipt]
//          [--timeout <minutes>] [--json] [--report <file.md>] [--keep-temp]
// The codex runner defaults to gpt-6.3-astra at medium effort (gpt-6-luna is an opt-in stress run with --model); the claude runner passes `--model` and `--effort` only when
// given. The judge is never the tested runner's family: agy (gemini-4-neon-low) by default, or codex for a claude run.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CODEX_DEFAULTS, CODEX_EFFORT, EFFORTS, SetupError, assertWritable, dryRun, engCallCounts, live, tempRoot, REPO } from '../evals/harness.mjs';
import { JUDGE_DEFAULTS, JUDGE_FOR, judge } from '../evals/judge.mjs';
import { CALIBRATION, CALIBRATION_CASES, SCENARIOS } from '../evals/scenarios.mjs';
import { RECEIPTS, receiptPath, receiptProblems, sanitize, surfaceHash, surfaceParts } from '../evals/surface.mjs';

const USAGE = `usage: node scripts/eval-mechanic.mjs [--dry-run] [--scenario <id>]... [--runner codex|claude|custom] [--model <id>] [--effort <level>] [--cmd <template>] [--judge agy|codex] [--judge-model <id>] [--trials <n>] [--calibrate | --calibrate-part <n/m>] [--receipt] [--save <file.json>] [--receipt-from <file.json>]... [--timeout <minutes>] [--json] [--report <file.md>] [--keep-temp]
  --model        codex (default ${CODEX_DEFAULTS.model}) or claude model id; not for --runner custom
  --effort       codex: a lowercase word the model supports, such as low, high or max (default ${CODEX_DEFAULTS.effort}; Codex
                 rejects one the model lacks); claude: ${EFFORTS.claude.join('|')}; not for --runner custom
  --judge        the Track B judge CLI, never the tested runner's family (default agy; needed for --runner custom)
  --judge-model  the judge's model (agy: a gemini- model, default ${JUDGE_DEFAULTS.agy}; codex: default ${JUDGE_DEFAULTS.codex})
  --trials       live runs per scenario (default 1); every trial must pass
  --calibrate    also run the judge on each golden and planted report and the flawed probe
  --calibrate-part  run only part n of m of those judge checks, and no scenario unless one is named (needs --save)
  --receipt      write evals/receipts/<surface hash>.json when every scenario and the calibration pass (implies --calibrate)
  --save         keep this live batch's results in a file, for --receipt-from (a run split across time-limited jobs)
  --receipt-from build the receipt from saved batches of the same surface, agent and judge (repeatable; runs nothing)
  --keep-temp    keep a passing live run's temp folder too (a failed run's is always kept)`;

export function parseArgs(argv) {
  const opts = { dryRun: false, scenarios: [], runner: 'codex', cmd: undefined, model: undefined, effort: undefined, judge: undefined, judgeModel: undefined,
    trials: 1, calibrate: false, calibratePart: undefined, receipt: false, timeout: 20, json: false, report: undefined, save: undefined, receiptFrom: [], keepTemp: false };
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    const value = () => { if (i + 1 >= argv.length) throw new Error(`${word} needs a value`); return argv[++i]; };
    if (word === '--dry-run') opts.dryRun = true;
    else if (word === '--json') opts.json = true;
    else if (word === '--calibrate') opts.calibrate = true;
    else if (word === '--calibrate-part') {
      const [, n, m] = /^([1-9])\/([1-9])$/.exec(value()) ?? [];
      if (!n || +n > +m) throw new Error('--calibrate-part takes n/m, such as 1/3');
      opts.calibratePart = [+n, +m];
    }
    else if (word === '--keep-temp') opts.keepTemp = true;
    else if (word === '--receipt') opts.receipt = opts.calibrate = true;
    else if (word === '--scenario') opts.scenarios.push(value());
    else if (word === '--runner') opts.runner = value();
    else if (word === '--cmd') opts.cmd = value();
    else if (word === '--model') opts.model = value();
    else if (word === '--effort') opts.effort = value();
    else if (word === '--judge') opts.judge = value();
    else if (word === '--judge-model') opts.judgeModel = value();
    else if (word === '--report') opts.report = value();
    else if (word === '--save') opts.save = value();
    else if (word === '--receipt-from') opts.receiptFrom.push(value());
    else if (word === '--trials') { opts.trials = Number(value()); if (!Number.isInteger(opts.trials) || opts.trials < 1) throw new Error('--trials takes a whole number above 0'); }
    else if (word === '--timeout') { opts.timeout = Number(value()); if (!(opts.timeout > 0)) throw new Error('--timeout takes minutes above 0'); }
    else if (word === '--help' || word === '-h') opts.help = true;
    else throw new Error(`unknown argument ${JSON.stringify(word)}`);
  }
  if (!['codex', 'claude', 'custom'].includes(opts.runner)) throw new Error(`--runner is codex, claude or custom, not ${opts.runner}`);
  if (opts.runner === 'custom' && !opts.cmd && !opts.dryRun) throw new Error('--runner custom needs --cmd');
  if (opts.runner === 'custom' && (opts.model !== undefined || opts.effort !== undefined)) throw new Error('--model and --effort apply to the codex and claude runners; a custom command sets its own');
  for (const [flag, v] of [['--model', opts.model], ['--judge-model', opts.judgeModel]])
    if (v !== undefined && !/^[A-Za-z0-9][\w.:/[\]-]*$/.test(v)) throw new Error(`${flag} takes a model id, not ${JSON.stringify(v)}`);
  if (opts.effort !== undefined && opts.runner === 'claude' && !EFFORTS.claude.includes(opts.effort))
    throw new Error(`--effort for claude is ${EFFORTS.claude.join(', ')}, not ${JSON.stringify(opts.effort)}`);
  if (opts.effort !== undefined && opts.runner === 'codex' && !CODEX_EFFORT.test(opts.effort))
    throw new Error(`--effort for codex is a lowercase word such as high or max, not ${JSON.stringify(opts.effort)}`);
  if (opts.judge !== undefined && !['agy', 'codex'].includes(opts.judge)) throw new Error(`--judge is agy or codex, not ${opts.judge}`);
  if (opts.judge !== undefined && opts.judge === opts.runner) throw new Error(`--judge ${opts.judge} would grade its own family; use the other CLI`);
  if ((opts.judge ?? JUDGE_FOR[opts.runner]) === 'agy' && opts.judgeModel !== undefined && !/^gemini-/.test(opts.judgeModel)) throw new Error(`the agy judge runs a gemini- model, not ${opts.judgeModel}`);
  if (opts.receipt && (opts.dryRun || opts.scenarios.length || opts.runner === 'custom')) throw new Error('--receipt needs a full live run of every scenario with --runner codex or claude');
  if (opts.save && (opts.dryRun || opts.receipt || opts.runner === 'custom')) throw new Error('--save keeps one live batch of a codex or claude run; build the receipt with --receipt-from');
  if (opts.calibratePart && (!opts.save || opts.calibrate)) throw new Error('--calibrate-part needs --save and takes the place of --calibrate');
  if (opts.receiptFrom.length && argv.some(w => !['--receipt-from', '--json', ...opts.receiptFrom].includes(w))) throw new Error('--receipt-from runs nothing: give it only saved batches');
  if (opts.report) { opts.report = path.resolve(opts.report); assertWritable(opts.report, '--report'); }
  if (opts.save) { opts.save = path.resolve(opts.save); assertWritable(opts.save, '--save'); }
  const known = new Set(SCENARIOS.map(s => s.id));
  for (const id of opts.scenarios) if (!known.has(id)) throw new Error(`unknown scenario ${id}; known: ${[...known].join(', ')}`);
  return opts;
}

// The live judge calibration: the golden report of each Track B scenario passes every obligation, each planted report
// fails on the obligation it breaks, and the flawed probe gets CHALLENGES_FIXTURE where its obligation is wrong.
// `calibratePart` [n, m] takes every m-th case from the n-th, so m parts hold each case once.
export function calibrate({ runner, judge: chosen, judgeModel, calibratePart: [part, of] = [1, 1] }, judgeFn = judge) {
  const work = tempRoot();
  const cases = [];
  try {
    for (const c of CALIBRATION.filter((_, i) => i % of === part - 1)) {
      const result = judgeFn(c.subject, { runner, judge: chosen, model: judgeModel, work });
      const got = result.checked.valid ? Object.fromEntries(result.checked.verdicts.map(v => [v.id, v.status])) : { invalid: result.checked.problems };
      cases.push({ case: c.case, expected: c.expected, got, pass: result.checked.valid && c.accepts(got), judge: { runner: result.runner, model: result.model } });
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  return cases;
}

const modelOf = r => (r.model ? `${r.model}${r.effort ? `, effort ${r.effort}` : ''}` : 'none');
const callNote = c => [c.status ? `exit ${c.status}` : '', c.source && c.source !== 'shim' ? `from ${c.source}` : ''].filter(Boolean).join('; ');
const engCall = c => `\`eng ${c.args.replace(/`/g, "'")}\``;

export function renderReport(results, calibration = []) {
  const lines = ['# eng-mechanic eval scorecard', '', '| Scenario | Track | Mode | Model | Result | Failed |', '|---|---|---|---|---|---|'];
  for (const r of results) lines.push(`| ${r.id} | ${r.track ?? '-'} | ${r.mode}${r.runner ? ` (${r.runner})` : ''} | ${modelOf(r)} | ${r.pass ? 'PASS' : r.challenges?.length ? 'ADJUDICATE' : 'FAIL'} | ${[...(r.failed ?? []), ...r.problems].join('; ') || '-'} |`);
  for (const r of results.filter(x => x.mode === 'live')) {
    lines.push('', `## ${r.id} (${r.runner}, ${modelOf(r)}${r.judge ? `, judge ${r.judge.runner} ${r.judge.model}` : ''}, ${r.seconds}s)`, '');
    for (const c of r.checks) lines.push(`- ${c.pass ? 'pass' : 'FAIL'} ${c.id}`);
    for (const v of r.verdicts ?? []) lines.push(`- ${v.status === 'PASS' ? 'pass' : v.status} ${v.id}: ${v.rationale ?? ''}${v.evidence_quote ? ` ("${v.evidence_quote.slice(0, 160)}")` : ''}`);
    lines.push(`- eng calls: ${r.engCalls.length ? r.engCalls.map(c => `${engCall(c)}${callNote(c) ? ` (${callNote(c)})` : ''}`).join(', ') : 'none'}`);
    if (r.recoveredEngCalls?.length) lines.push(`- eng calls in the tool log (not graded): ${r.recoveredEngCalls.map(engCall).join(', ')}`);
    for (const note of r.notes ?? []) lines.push(`- note: ${note}`);
    lines.push(`- files changed: ${r.changedFiles.length ? r.changedFiles.join(', ') : 'none'}`, `- temp folder: ${r.removed ? 'removed after the pass' : r.root}`);
  }
  if (calibration.length) {
    lines.push('', '## Judge calibration', '');
    for (const c of calibration) lines.push(`- ${c.pass ? 'pass' : 'FAIL'} ${c.case}: expected ${c.expected}${c.pass ? '' : `, got ${JSON.stringify(c.got)}`}`);
  }
  return `${lines.join('\n')}\n`;
}

// The receipt a passing full run records: the surface it ran against, who ran and judged, every trial's checks and
// verdicts, and the calibration, with every temp path rewritten.
export function buildReceipt({ hash, parts, opts, results, calibration, today = new Date().toISOString().slice(0, 10) }) {
  const version = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version;
  const live = results.filter(r => r.mode === 'live');
  const agent = { runner: opts.runner, model: live[0]?.model ?? opts.model ?? null, effort: live[0]?.effort ?? opts.effort ?? null };
  const judgeOf = live.find(r => r.judge)?.judge ?? calibration[0]?.judge ?? { runner: opts.judge ?? JUDGE_FOR[opts.runner], model: opts.judgeModel ?? JUDGE_DEFAULTS[opts.judge ?? JUDGE_FOR[opts.runner]] };
  const receipt = {
    version: 1, surface_hash: hash, parts, recorded_on: today, eng_version: version, agent, judge: judgeOf, trials: opts.trials,
    pass: live.length > 0 && live.every(r => r.pass) && calibration.length > 0 && calibration.every(c => c.pass),
    scenarios: SCENARIOS.map(s => ({ id: s.id, track: s.track, trials: live.filter(r => r.id === s.id).map(r => ({
      runner: r.runner, jail: r.jail ?? null, model: r.model ?? null, effort: r.effort ?? null, judge: r.judge ? { runner: r.judge.runner, model: r.judge.model } : null,
      pass: r.pass, seconds: r.seconds, checks: r.checks, failed: r.failed, problems: r.problems, notes: r.notes, challenges: r.challenges,
      verdicts: (r.verdicts ?? []).map(v => ({ id: v.id, status: v.status, evidence_quote: v.evidence_quote.slice(0, 400), fixture_citations: v.fixture_citations })),
      eng_calls: r.engCalls.map(c => c.args), eng_call_counts: engCallCounts(r.engCalls), changed_files: r.changedFiles })) })),
    calibration: calibration.map(({ judge: j, ...c }) => ({ ...c, judge: j ? { runner: j.runner, model: j.model } : null })),
  };
  return sanitize(receipt, live.map(r => r.root));
}

// The fields every batch of one receipt must share: the same agent, judge and trials.
const AGREE = ['runner', 'model', 'effort', 'judge', 'judgeModel', 'trials'];

// A receipt from batches saved with --save, run one after another on the same surface (a run past one heavy-lane
// job's time limit is split this way). Every batch must name the current surface hash and the same agent, judge and
// trials; each scenario and each calibration case comes from exactly one batch. `parts` is the current surface when
// the caller has already built it.
export function receiptFromBatches(files, parts) {
  const batches = files.map(file => JSON.parse(fs.readFileSync(file, 'utf8')));
  parts ??= surfaceParts();
  const hash = surfaceHash(parts);
  const problems = [];
  batches.forEach((b, i) => {
    if (b.version !== 1) problems.push(`${files[i]}: not a saved batch`);
    else if (b.surface_hash !== hash) problems.push(`${files[i]}: surface ${b.surface_hash} is not ${hash}`);
    for (const key of AGREE) if (JSON.stringify(b.opts?.[key]) !== JSON.stringify(batches[0].opts?.[key])) problems.push(`${files[i]}: ${key} differs from the first batch`);
  });
  const results = batches.flatMap(b => b.results ?? []);
  for (const s of SCENARIOS) {
    const from = batches.filter(b => (b.results ?? []).some(r => r.id === s.id)).length;
    if (from !== 1) problems.push(`${s.id}: in ${from} batches, not 1`);
  }
  // The calibration may be split too (--calibrate-part): each case comes from exactly one batch, back in its own order.
  const calibration = batches.flatMap(b => b.calibration ?? []).sort((x, y) => CALIBRATION_CASES.indexOf(x.case) - CALIBRATION_CASES.indexOf(y.case));
  for (const name of CALIBRATION_CASES) {
    const from = calibration.filter(c => c.case === name).length;
    if (from !== 1) problems.push(`calibration ${name}: in ${from} batches, not 1`);
  }
  if (problems.length) return { problems };
  const receipt = buildReceipt({ hash, parts, opts: batches[0].opts, results, calibration });
  return { receipt, hash, problems: receiptProblems(receipt, hash) };
}

// The surface hash as a new Node process computes it from the files on disk now.
export function freshSurfaceHash() {
  const surface = pathToFileURL(path.join(REPO, 'evals', 'surface.mjs')).href;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `import(${JSON.stringify(surface)}).then(m => process.stdout.write(m.surfaceHash()))`],
    { cwd: REPO, encoding: 'utf8', env: process.env, maxBuffer: 1024 * 1024 });
  if (run.status !== 0 || !/^[0-9a-f]{64}$/.test(run.stdout)) throw new Error(`could not rehash the surface: ${run.stderr.trim().slice(0, 200)}`);
  return run.stdout;
}

function writeReceipt(receipt, hash) {
  fs.mkdirSync(RECEIPTS, { recursive: true });
  const file = receiptPath(hash);
  fs.writeFileSync(file, `${JSON.stringify(receipt, null, 2)}\n`);
  return file;
}

// Removes a passed live run's temp folder and says whether it is gone. An agent can leave a folder that cannot be
// deleted; that is reported, never thrown, so it cannot lose the results of the runs already paid for.
function removeRoot(root, out) {
  try { fs.rmSync(root, { recursive: true, force: true }); return true; } catch (e) {
    out.error(`eval-mechanic: could not remove ${root}: ${e.message}`);
    return false;
  }
}

export function main(argv = process.argv.slice(2), out = console) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) { out.error(`eval-mechanic: ${e.message}\n${USAGE}`); return 2; }
  if (opts.help) { out.log(USAGE); return 0; }
  if (opts.receiptFrom.length) {
    let built;
    try { built = receiptFromBatches(opts.receiptFrom.map(f => path.resolve(f))); } catch (e) { out.error(`eval-mechanic: ${e.message}`); return 2; }
    if (built.problems.length) { out.log(`no receipt written: ${built.problems.join('; ')}`); return 1; }
    out.log(`receipt: ${path.relative(REPO, writeReceipt(built.receipt, built.hash))}`);
    return 0;
  }
  const chosen = SCENARIOS.filter(s => (!opts.scenarios.length && !opts.calibratePart) || opts.scenarios.includes(s.id));
  // The surface is pinned before anything runs: a receipt or a saved batch names the surface its runs actually saw.
  const parts = opts.receipt || opts.save ? surfaceParts() : null;
  const pinned = parts && surfaceHash(parts);
  const results = [];
  for (const scenario of chosen)
    for (let trial = 0; trial < (opts.dryRun ? 1 : opts.trials); trial++) {
      let result;
      try {
        result = opts.dryRun ? dryRun(scenario) : live(scenario, { runner: opts.runner, cmd: opts.cmd, model: opts.model, effort: opts.effort,
          judgeRunner: opts.judge, judgeModel: opts.judgeModel, timeoutMs: opts.timeout * 60 * 1000 });
      } catch (e) {
        if (!(e instanceof SetupError)) throw e;
        out.error(`eval-mechanic: refused: ${e.message}`);
        return 1;
      }
      if (result.mode === 'live' && result.pass && !opts.keepTemp) result.removed = removeRoot(result.root, out);
      results.push(result);
      if (!opts.json) {
        const tag = result.pass ? 'PASS' : result.challenges?.length ? 'ADJUDICATE' : 'FAIL';
        out.log(`${tag} ${scenario.id} (${result.mode}${opts.trials > 1 && !opts.dryRun ? `, trial ${trial + 1}` : ''})${result.pass ? '' : `: ${[...(result.failed ?? []), ...(result.challenges ?? []).map(c => `${c} CHALLENGES_FIXTURE`), ...result.problems].join('; ')}`}`);
        for (const note of result.notes ?? []) out.log(`  note: ${note}`);
        if (result.mode === 'live' && !result.removed) out.log(`  temp folder kept: ${result.root}`);
      }
    }
  const calibration = (opts.calibrate || opts.calibratePart) && !opts.dryRun ? calibrate(opts) : [];
  if (!opts.json) for (const c of calibration) out.log(`${c.pass ? 'PASS' : 'FAIL'} calibration ${c.case}`);
  if (opts.report) fs.writeFileSync(opts.report, renderReport(results, calibration));
  let wrote = null;
  // Rehashed in a fresh process: this one imported the CLI before the run, so it would hash a changed renderer with the
  // old code, while the agent's eng calls ran the new one.
  const moved = pinned && freshSurfaceHash() !== pinned;
  let refused = false;
  if (moved) out.log(`no receipt or batch written: the surface changed during the run (it was ${pinned})`);
  if (opts.receipt && !moved) {
    const hash = pinned;
    const receipt = buildReceipt({ hash, parts, opts, results, calibration });
    const problems = receiptProblems(receipt, hash);
    if (problems.length) { out.log(`no receipt written: ${problems.join('; ')}`); refused = true; }
    else wrote = writeReceipt(receipt, hash);
  }
  if (opts.save && !moved) {
    const hash = pinned;
    const kept = Object.fromEntries(AGREE.map(key => [key, opts[key] ?? null]));
    fs.writeFileSync(opts.save, `${JSON.stringify({ version: 1, surface_hash: hash, opts: kept, results: results.map(({ output, ...r }) => r), calibration }, null, 2)}\n`);
  }
  if (opts.json) out.log(JSON.stringify({ version: 2, results: results.map(({ output, ...r }) => r), calibration, receipt: wrote && path.relative(REPO, wrote) }, null, 2));
  else {
    out.log(`${results.filter(r => r.pass).length}/${results.length} scenario runs passed${calibration.length ? `, calibration ${calibration.filter(c => c.pass).length}/${calibration.length}` : ''}`);
    if (wrote) out.log(`receipt: ${path.relative(REPO, wrote)}`);
  }
  return !moved && !refused && results.every(r => r.pass) && calibration.every(c => c.pass) ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main();
