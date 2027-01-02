// The model-visible surface of the evals, as one SHA-256: the mechanic skill files, what `eng catalogue --summary`,
// `--areas` and `--failures` print, what each drill-down a scenario's golden run looks up prints, and for each scenario
// the prompt as sent (folders as placeholders), its fixture files, obligations and what `eng scan`, alone and with
// `--leverage` or `--context`, prints on the
// fixture. A live run that passes records a receipt at evals/receipts/<hash>.json; npm test requires a
// passing receipt for the current hash, so a change to anything an agent sees in a run needs a fresh live run, and any
// other change needs none. The CLI output is hashed as rendered, not the JSON behind it, because the agent only ever
// sees the rendered text (and the public export drops internal keys the output never shows). Node stdlib only.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadCatalogue } from '../lib/catalogue.mjs';
import { main } from '../lib/cli.mjs';
import { assertWritable, REPO } from './paths.mjs';
import { writeTree } from './fixtures.mjs';
import { FAMILY } from './judge.mjs';
import { ORACLES } from './oracles.mjs';
import { CALIBRATION, CALIBRATION_CASES, SCENARIOS, agentPrompt } from './scenarios.mjs';

const sha = text => crypto.createHash('sha256').update(text).digest('hex');
// The clock and HOME every hashed command sees, so the hash never moves with the date or the machine.
const NOW = new Date('2026-12-17T00:00:00Z');
const HOME = path.join(path.parse(os.tmpdir()).root, 'nonexistent-eng-eval-home');

// A recorded eng.version is reported against the running release ("41 minor releases behind eng 0.65.3", or "a major
// release behind eng 1.0.0"), so the count and the version move with every release while what the line tells an agent to
// do does not. Only those two values in that phrase are masked: any other change to the line still moves the hash.
export const maskRelease = text => text
  .replace(/\b\d+ minor releases behind eng \d+\.\d+\.\d+(?=: drop it;)/g, '<n> minor releases behind eng <version>')
  .replace(/\ba major release behind eng \d+\.\d+\.\d+(?=: drop it;)/g, 'a major release behind eng <version>');

// What an eng command prints, as it is hashed. `catalogue` is a loadCatalogue() result, which no command changes; without
// one the command loads its own.
export function cli(argv, cwd, catalogue) {
  const lines = [];
  const code = main(argv, { cwd, home: HOME, now: NOW, catalogue, out: t => lines.push(t), err: t => lines.push(`stderr: ${t}`) });
  // The scan report names the mechanic skill by the package's own folder, which differs per checkout and in the export.
  return maskRelease(`${lines.join('\n')}\nexit ${code}\n`.split(cwd).join('<repo>').split(REPO).join('<eng>'));
}

// Every part of the surface by name, each as the sha256 of its text.
export function surfaceParts() {
  const parts = {}, catalogue = loadCatalogue();
  const skillDir = path.join(REPO, 'skills', 'eng-mechanic');
  for (const name of fs.readdirSync(skillDir).sort()) parts[`skill/${name}`] = sha(fs.readFileSync(path.join(skillDir, name)));
  const base = process.env.ENG_TMP ?? os.tmpdir();
  assertWritable(base, 'ENG_TMP');
  const root = fs.mkdtempSync(path.join(base, 'w-'));
  try {
    // The catalogue views every run can read, and each drill-down a scenario's golden run looks up.
    const lookups = new Set(['catalogue --summary', 'catalogue --areas', 'catalogue --failures',
      ...SCENARIOS.flatMap(s => s.goldenCalls ?? s.golden?.engCalls ?? []).filter(c => c.startsWith('catalogue '))]);
    for (const call of [...lookups].sort()) parts[`cli/${call}`] = sha(cli(call.split(' '), root, catalogue));
    for (const s of SCENARIOS) {
      const dir = path.join(root, s.id);
      fs.mkdirSync(dir);
      writeTree(dir, s.files);
      const files = Object.fromEntries(Object.keys(s.files).sort().map(name => [name, sha(s.files[name])]));
      const obligations = (s.obligations ?? []).map(o => [o.id, o.text]);
      parts[`scenario/${s.id}`] = sha(JSON.stringify({ id: s.id, track: s.track, prompt: agentPrompt('<repo>', '<skill>/SKILL.md', s.prompt), files, obligations }));
      parts[`scan/${s.id}`] = sha(cli(['scan'], dir, catalogue));
      parts[`leverage/${s.id}`] = sha(cli(['scan', '--leverage'], dir, catalogue));
      parts[`context/${s.id}`] = sha(cli(['scan', '--context'], dir, catalogue));
      // What its traps: line leads to: --here answers for the repo, so each fixture has its own.
      parts[`traps/${s.id}`] = sha(cli(['catalogue', '--traps', '--here'], dir, catalogue));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  return parts;
}

export const surfaceHash = (parts = surfaceParts()) =>
  sha(Object.keys(parts).sort().map(name => `${name}\0${parts[name]}\n`).join(''));

export const RECEIPTS = path.join(REPO, 'evals', 'receipts');
export const receiptPath = hash => path.join(RECEIPTS, `${hash}.json`);

// An absolute machine path in a receipt (a temp folder, a home folder): receipts are committed and exported, so they
// carry none.
// A path starts where no word, dot or tilde runs into the slash, so `[/tmp/x]`, `</home/x>` and `,/root/x` all count.
const MACHINE_ROOT = String.raw`(?<![\w.~-])\/(?:tmp|home|Users|root|private|var|mnt|media|opt|srv|run|nix|Volumes|workspaces?|data)\/`;
const MACHINE_PATH = new RegExp(MACHINE_ROOT);
// Every string in a value, its object keys included.
export const strings = (value, out = []) => {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach(v => strings(v, out));
  else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => { out.push(k); strings(v, out); });
  return out;
};

// Rewrites every absolute path under `roots` (the run's temp folders) to <repo> or <path>, and any other machine path to
// <path>, so a receipt can be committed.
export function sanitize(value, roots = []) {
  const clean = s => {
    let out = s;
    for (const root of roots.filter(Boolean).sort((a, b) => b.length - a.length)) out = out.split(`${root}/repo`).join('<repo>').split(root).join('<path>');
    return out.replace(new RegExp(`${MACHINE_ROOT}[^\\s'"\`)\\]>,]*`, 'g'), '<path>');
  };
  if (typeof value === 'string') return clean(value);
  if (Array.isArray(value)) return value.map(v => sanitize(v, roots));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [clean(k), sanitize(v, roots)]));
  return value;
}

// What makes a receipt pass for a hash: it names the hash; every scenario has exactly `trials` trials, each run by the
// receipt's agent, with every check passed and, on Track B, a PASS from the receipt's judge on every obligation; no
// verdict challenges a fixture; no trial had an eng call that could not run (a receipt from before 0.67.0 does not say);
// the calibration holds every case, run by the same judge, all passed; and no string
// carries a machine path.
export function receiptProblems(receipt, hash, scenarios = SCENARIOS) {
  const problems = [];
  if (!receipt || typeof receipt !== 'object') return ['no receipt'];
  if (receipt.version !== 1) problems.push('version is not 1');
  if (receipt.surface_hash !== hash) problems.push(`surface_hash ${receipt.surface_hash} is not ${hash}`);
  if (receipt.pass !== true) problems.push('pass is not true');
  if (!Number.isInteger(receipt.trials) || receipt.trials < 1) problems.push('trials is not a whole number above 0');
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  for (const s of scenarios) {
    const entry = receipt.scenarios?.find(e => e.id === s.id);
    if (!entry?.trials?.length) { problems.push(`${s.id}: no trial`); continue; }
    if (entry.trials.length !== receipt.trials) problems.push(`${s.id}: ${entry.trials.length} trials, not ${receipt.trials}`);
    if (entry.trials.some(t => t.pass !== true)) problems.push(`${s.id}: a trial failed`);
    if (entry.trials.some(t => t.challenges?.length)) problems.push(`${s.id}: a verdict challenges the fixture`);
    const broken = entry.trials.find(t => t.eng_call_counts && t.eng_call_counts.setup_failures !== 0)?.eng_call_counts;
    if (broken) problems.push(`${s.id}: eng could not run in ${broken.setup_failures} of ${broken.total} eng calls`);
    // Every check the scenario grades, by id, each passed: a trial that dropped one proves nothing about it.
    const expected = [...(s.track === 'A' ? (ORACLES[s.id] ?? []) : []), ...(s.checks ?? [])].map(([id]) => id).sort();
    if (entry.trials.some(t => !Array.isArray(t.checks) || !same(t.checks.map(c => c?.id).sort(), expected) || t.checks.some(c => c?.pass !== true)))
      problems.push(`${s.id}: a trial lacks a passed ${expected.join(', ')}`);
    // Every trial ran the receipt's agent, and a Track B trial was graded by its judge on every obligation, all PASS.
    if (entry.trials.some(t => t.runner !== receipt.agent?.runner || !same(t.model, receipt.agent?.model) || !same(t.effort, receipt.agent?.effort)))
      problems.push(`${s.id}: a trial ran another agent than the receipt names`);
    // 0.61.0: a codex trial ran inside the bubblewrap jail, so it could not read evals/ or another copy of the standard.
    if (receipt.agent?.runner === 'codex' && entry.trials.some(t => t.jail !== 'bwrap')) problems.push(`${s.id}: a codex trial ran outside the bwrap jail`);
    if (s.track === 'B') {
      const ids = (s.obligations ?? []).map(o => o.id).sort();
      if (entry.trials.some(t => !same(t.judge, { runner: receipt.judge?.runner, model: receipt.judge?.model }))) problems.push(`${s.id}: a trial was judged by another judge than the receipt names`);
      if (entry.trials.some(t => !Array.isArray(t.verdicts) || !same(t.verdicts.map(v => v.id).sort(), ids) || t.verdicts.some(v => v.status !== 'PASS')))
        problems.push(`${s.id}: a trial lacks a PASS verdict on every obligation`);
    }
  }
  const cases = (receipt.calibration ?? []).map(c => c?.case);
  if (!same(cases, CALIBRATION_CASES)) problems.push('the calibration does not hold every case');
  if (!receipt.calibration?.length || receipt.calibration.some(c => c.pass !== true)) problems.push('the judge calibration did not pass');
  // Each case's recorded verdicts are what a calibrated judge answers, read again here, not taken from its pass flag.
  for (const c of receipt.calibration ?? []) {
    const def = CALIBRATION.find(d => d.case === c?.case);
    const got = c?.got && typeof c.got === 'object' && !Array.isArray(c.got) ? c.got : {};
    if (def && !def.accepts(got)) problems.push(`calibration ${c.case}: the recorded verdicts are not ${def.expected}`);
  }
  if ((receipt.calibration ?? []).some(c => !same(c.judge, { runner: receipt.judge?.runner, model: receipt.judge?.model }))) problems.push('the calibration ran another judge than the receipt names');
  if (!receipt.agent?.model || !receipt.judge?.model) problems.push('the agent or judge model is not named');
  const family = r => (r?.runner === 'custom' ? undefined : FAMILY[r?.runner]);
  if (receipt.agent && receipt.judge && (!family(receipt.judge) || family(receipt.agent) === family(receipt.judge))) problems.push('the judge is the agent\'s own family');
  if (receipt.judge?.runner === 'agy' && !/^gemini-/.test(receipt.judge.model ?? '')) problems.push('the agy judge did not run a Gemini model');
  for (const s of strings(receipt)) if (MACHINE_PATH.test(s)) { problems.push(`a machine path: ${s.slice(0, 80)}`); break; }
  return problems;
}
