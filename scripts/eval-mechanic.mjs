#!/usr/bin/env node
// Behavioral evals for skills/eng-mechanic: does an agent that follows the skill avoid the traps a synthetic repo
// sets? `--dry-run` calls no model: it checks each fixture's `eng scan` questions and proves every grader passes its
// golden report and fails every planted failure. Without it, one agent CLI runs per scenario, one after another, on
// a temp copy of the fixture, and the grader scores its final report, the commands it ran and the files it changed.
// No dependency beyond the package's own. It never writes to this repo or $HOME (a --report or ENG_TMP path there is
// refused); each live run keeps its temp folder for inspection.
//
// Usage: node scripts/eval-mechanic.mjs [--dry-run] [--scenario <id>]... [--runner codex|claude|custom]
//          [--cmd "<template with {dir} {skill} {prompt_file} {out}>"] [--timeout <minutes>] [--json] [--report <file.md>]
import fs from 'node:fs';
import path from 'node:path';
import { assertWritable, dryRun, live } from '../evals/harness.mjs';
import { SCENARIOS } from '../evals/scenarios.mjs';

const USAGE = 'usage: node scripts/eval-mechanic.mjs [--dry-run] [--scenario <id>]... [--runner codex|claude|custom] [--cmd <template>] [--timeout <minutes>] [--json] [--report <file.md>]';

export function parseArgs(argv) {
  const opts = { dryRun: false, scenarios: [], runner: 'codex', cmd: undefined, timeout: 20, json: false, report: undefined };
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    const value = () => { if (i + 1 >= argv.length) throw new Error(`${word} needs a value`); return argv[++i]; };
    if (word === '--dry-run') opts.dryRun = true;
    else if (word === '--json') opts.json = true;
    else if (word === '--scenario') opts.scenarios.push(value());
    else if (word === '--runner') opts.runner = value();
    else if (word === '--cmd') opts.cmd = value();
    else if (word === '--report') opts.report = value();
    else if (word === '--timeout') { opts.timeout = Number(value()); if (!(opts.timeout > 0)) throw new Error('--timeout takes minutes above 0'); }
    else if (word === '--help' || word === '-h') opts.help = true;
    else throw new Error(`unknown argument ${JSON.stringify(word)}`);
  }
  if (!['codex', 'claude', 'custom'].includes(opts.runner)) throw new Error(`--runner is codex, claude or custom, not ${opts.runner}`);
  if (opts.runner === 'custom' && !opts.cmd && !opts.dryRun) throw new Error('--runner custom needs --cmd');
  if (opts.report) { opts.report = path.resolve(opts.report); assertWritable(opts.report, '--report'); }
  const known = new Set(SCENARIOS.map(s => s.id));
  for (const id of opts.scenarios) if (!known.has(id)) throw new Error(`unknown scenario ${id}; known: ${[...known].join(', ')}`);
  return opts;
}

export function renderReport(results) {
  const lines = ['# eng-mechanic eval scorecard', '', '| Scenario | Mode | Result | Failed checks |', '|---|---|---|---|'];
  for (const r of results) lines.push(`| ${r.id} | ${r.mode}${r.runner ? ` (${r.runner})` : ''} | ${r.pass ? 'PASS' : 'FAIL'} | ${[...(r.failed ?? []), ...r.problems].join('; ') || '-'} |`);
  for (const r of results.filter(r => r.mode === 'live')) {
    lines.push('', `## ${r.id} (${r.runner}, ${r.seconds}s)`, '');
    for (const c of r.checks) lines.push(`- ${c.pass ? 'pass' : 'FAIL'} ${c.id}`);
    lines.push(`- eng calls: ${r.engCalls.length ? r.engCalls.map(c => `\`eng ${c.args.replace(/`/g, "'")}\`${c.status ? ` (exit ${c.status})` : ''}`).join(', ') : 'none'}`);
    lines.push(`- files changed: ${r.changedFiles.length ? r.changedFiles.join(', ') : 'none'}`, `- temp folder: ${r.root}`);
  }
  return `${lines.join('\n')}\n`;
}

export function main(argv = process.argv.slice(2), out = console) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) { out.error(`eval-mechanic: ${e.message}\n${USAGE}`); return 2; }
  if (opts.help) { out.log(USAGE); return 0; }
  const chosen = SCENARIOS.filter(s => !opts.scenarios.length || opts.scenarios.includes(s.id));
  const results = [];
  for (const scenario of chosen) {
    const result = opts.dryRun ? dryRun(scenario) : live(scenario, { runner: opts.runner, cmd: opts.cmd, timeoutMs: opts.timeout * 60 * 1000 });
    results.push(result);
    if (!opts.json) out.log(`${result.pass ? 'PASS' : 'FAIL'} ${scenario.id} (${result.mode})${result.pass ? '' : `: ${[...(result.failed ?? []), ...result.problems].join('; ')}`}`);
  }
  if (opts.report) fs.writeFileSync(opts.report, renderReport(results));
  if (opts.json) out.log(JSON.stringify({ version: 1, results: results.map(({ output, ...r }) => r) }, null, 2));
  else out.log(`${results.filter(r => r.pass).length}/${results.length} scenarios passed`);
  return results.every(r => r.pass) ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main();
