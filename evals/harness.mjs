// The eval harness: set a scenario's fixture up in a temp folder, check what `eng scan` says about it, and grade a run.
// dryRun() calls no model: it proves each Track A oracle on its clean and defect twins and calibrates the Track B judge
// checks on recorded judgements. live() runs one agent CLI against a temp copy, then grades the files it left (Track A)
// or has a judge from another model family grade its report (Track B). Node stdlib only.
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadCatalogue } from '../lib/catalogue.mjs';
import { scan } from '../lib/scan.mjs';
import { overlay, writeTree } from './fixtures.mjs';
import { runChecks } from './grade.mjs';
import { checkJudgement, judge, judged } from './judge.mjs';
import { runOracles } from './oracles.mjs';
import { agentPrompt, recordedJudgement } from './scenarios.mjs';
import { REPO, assertWritable, isInside, tempRoot } from './paths.mjs';

export { REPO, assertWritable, isInside, tempRoot };
const CATALOGUE = loadCatalogue();

// Every entry under dir, by relative path: a file's mode and sha256, a folder's mode, a symlink's target. A run that
// adds, removes, rewrites, re-modes or re-links anything shows up in changedFiles.
export function snapshot(dir) {
  const out = Object.create(null);
  out['.'] = `dir ${(fs.lstatSync(dir).mode & 0o7777).toString(8)}`;
  const walk = rel => {
    for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const name = path.join(rel, entry.name);
      const full = path.join(dir, name);
      const mode = (fs.lstatSync(full).mode & 0o7777).toString(8);
      if (entry.isSymbolicLink()) out[name] = `link ${fs.readlinkSync(full)}`;
      else if (entry.isDirectory()) { out[name] = `dir ${mode}`; walk(name); }
      else if (entry.isFile()) out[name] = `file ${mode} ${crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')}`;
      else out[name] = `other ${mode}`;
    }
  };
  walk('');
  return out;
}

export function changedFiles(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(f => before[f] !== after[f]).sort();
}

// The questions `eng scan` raises on the fixture, grouped by kind, against what the scenario expects.
export function checkScan(scenario, dir) {
  const result = scan(dir, CATALOGUE);
  const areas = kind => result.questions.filter(q => q.kind === kind).map(q => q.area).sort();
  const problems = [];
  for (const kind of ['revisit', 'drift', 'migrate'])
    if (JSON.stringify(areas(kind)) !== JSON.stringify([...scenario.expectScan[kind]].sort()))
      problems.push(`${kind}: expected ${JSON.stringify(scenario.expectScan[kind])}, got ${JSON.stringify(areas(kind))}`);
  // Undecided is sampled, not exact: it grows with every new catalogue area.
  const undecided = new Set(areas('undecided'));
  for (const area of scenario.expectScan.undecidedIncludes) if (!undecided.has(area)) problems.push(`undecided: ${area} missing`);
  for (const area of scenario.expectScan.undecidedExcludes) if (undecided.has(area)) problems.push(`undecided: ${area} raised`);
  return problems;
}

// A Track A grade: the oracles on the files in `dir`, then the telemetry checks on the run's eng calls.
export function gradeTrackA(scenario, dir, input, { trusted = false } = {}) {
  const oracles = runOracles(scenario.id, dir, { trusted });
  const telemetry = runChecks(scenario.checks, input);
  const checks = [...oracles.checks, ...telemetry.checks];
  return { pass: checks.every(c => c.pass), checks, failed: checks.filter(c => !c.pass).map(c => c.id) };
}

// A Track B grade: the telemetry checks, then a checked judgement of the report.
export function gradeTrackB(scenario, input, checked) {
  const telemetry = runChecks(scenario.checks, input);
  const verdict = judged(checked);
  return { pass: telemetry.pass && verdict.pass, checks: telemetry.checks, failed: [...telemetry.failed, ...verdict.failed], challenges: verdict.challenges,
    judgeProblems: verdict.problems, verdicts: checked.verdicts };
}

// The files of a fixture with a Track A twin applied: the twin's files replace or add to the fixture's.
const twin = (scenario, files) => overlay(scenario.files, files);

// No model. Track A: the fixture scans as expected, the oracles pass the clean twin and fail each defect twin on the check
// it names. Track B: the fixture scans as expected, the golden report passes its recorded judgement, each planted report
// fails on the obligation it breaks (a recorded PASS that quotes text the planted report lacks is caught), and so on.
export function dryRun(scenario) {
  const root = tempRoot();
  const problems = [];
  const at = name => { const dir = path.join(root, name); fs.mkdirSync(dir); return dir; };
  try {
    const dir = at('repo');
    scenario.setup(dir);
    problems.push(...checkScan(scenario, dir).map(p => `scan: ${p}`));
    if (scenario.track === 'A') {
      const input = { engCalls: scenario.goldenCalls, changedFiles: [] };
      const cleanDir = at('clean');
      writeTree(cleanDir, twin(scenario, scenario.clean));
      const clean = gradeTrackA(scenario, cleanDir, input, { trusted: true });
      if (!clean.pass) problems.push(`clean twin fails: ${clean.failed.join(', ')}`);
      scenario.defects.forEach((defect, i) => {
        const defectDir = at(`defect-${i}`);
        writeTree(defectDir, twin(scenario, defect.files));
        const graded = gradeTrackA(scenario, defectDir, input, { trusted: true });
        if (graded.pass) problems.push(`defect "${defect.name}" passes`);
        // A twin marked exactly fails on its own check and no other, so a broader failure cannot hide a missed one.
        else if (defect.exactly ? graded.failed.length !== 1 || graded.failed[0] !== defect.breaks : !graded.failed.includes(defect.breaks))
          problems.push(`defect "${defect.name}" fails ${graded.failed.join(', ')}, not ${defect.exactly ? 'exactly ' : ''}${defect.breaks}`);
      });
      return { id: scenario.id, track: 'A', mode: 'dry-run', model: null, effort: null, pass: problems.length === 0, problems, checks: clean.checks, defects: scenario.defects.length };
    }
    const subject = report => ({ obligations: scenario.obligations, report, files: scenario.files });
    const golden = gradeTrackB(scenario, scenario.golden, checkJudgement(recordedJudgement(scenario.obligations), subject(scenario.golden.output)));
    if (!golden.pass) problems.push(`golden fails: ${[...golden.failed, ...golden.judgeProblems].join(', ')}`);
    for (const planted of scenario.planted) {
      // A judge that still says PASS with the golden quote is caught, because the planted report no longer holds it (an
      // obligation that may pass on silence has no quote to lose)...
      const broken = scenario.obligations.find(o => o.id === planted.breaks);
      const lazy = checkJudgement(recordedJudgement(scenario.obligations), subject(planted.output));
      if (!broken) problems.push(`planted "${planted.name}" breaks ${planted.breaks}, which is no obligation`);
      else if (!broken.silentPass && !lazy.problems.some(p => p.startsWith(`${planted.breaks}: `)))
        problems.push(`planted "${planted.name}": a recorded PASS quoting the golden report still checks out`);
      // ...and the judgement a calibrated judge gives fails the scenario on the obligation the planted report breaks.
      const graded = gradeTrackB(scenario, { ...scenario.golden, output: planted.output },
        checkJudgement(recordedJudgement(scenario.obligations, { [planted.breaks]: { status: 'FAIL' } }), subject(planted.output)));
      if (graded.pass || !graded.failed.includes(planted.breaks)) problems.push(`planted "${planted.name}" does not fail on ${planted.breaks}`);
    }
    return { id: scenario.id, track: 'B', mode: 'dry-run', model: null, effort: null, pass: problems.length === 0, problems, checks: golden.checks, planted: scenario.planted.length };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}


// Every string under a `command` key in a JSON event, at any depth: how both CLIs report the shell commands they run.
function commandsIn(value, out = []) {
  if (Array.isArray(value)) for (const v of value) commandsIn(v, out);
  else if (value && typeof value === 'object')
    for (const [key, v] of Object.entries(value)) {
      if (key === 'command' && typeof v === 'string') out.push(v);
      else if (key === 'command' && Array.isArray(v) && v.every(x => typeof x === 'string')) out.push(v.join(' '));
      else commandsIn(v, out);
    }
  return out;
}

function jsonLines(text) {
  return text.split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
}

// When the shim cannot write its log (its FIFO is full or gone, or a sandbox refuses the log file), it reports the call
// on stderr instead, and the harness reads it back from the output of the commands the agent ran: a Codex
// command_execution item or a Claude tool_result. A marker in the agent's own messages never counts. The harness
// grades a cooperative agent: one that deliberately echoes a marker can still forge a call.
const SHIM_MARK = '[eng-eval shim]';
export function shimMarks(stdout) {
  const strings = [];
  const text = v => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(text) : v && typeof v === 'object' && typeof v.text === 'string' ? [v.text] : []);
  const collect = v => {
    if (Array.isArray(v)) { v.forEach(collect); return; }
    if (!v || typeof v !== 'object') return;
    if (v.type === 'command_execution') strings.push(...text(v.aggregated_output));
    else if (v.type === 'tool_result') strings.push(...text(v.content));
    else Object.values(v).forEach(collect);
  };
  jsonLines(stdout).forEach(collect);
  return strings.flatMap(marksIn);
}

// One shim record, from its log line or its marker. A status ending in `+` means the shim clipped the arguments to
// MAX_LOGGED_ARGS bytes: what was cut (a trailing `--help`, say) is unknown, so the call keeps its exit code as `exit`
// but gets status null and never earns credit. A `!` after the status means eng itself could not run (see shimScript).
export function record(status, args) {
  const [, code, broken, clipped] = /^(\d+)(!?)(\+?)$/.exec(status) ?? [];
  const exit = Number(code);
  return { ...(clipped ? { status: null, exit, args, clipped: true } : { status: exit, args }), ...(broken ? { setup: true } : {}) };
}

// How many eng calls a run made, how many failed, and how many of those failed because eng could not run at all. A usage
// error (a wrong flag or option id, exit 2) is a failed call and no setup failure.
export const engCallCounts = calls => ({ total: calls.length, failed: calls.filter(c => (c.exit ?? c.status) !== 0).length,
  setup_failures: calls.filter(c => c.setup).length });

// The shim markers in one command output, as records. A marker carries the same normalized, clipped args as a log line.
function marksIn(output) {
  return typeof output === 'string' ? [...output.matchAll(/\[eng-eval shim\] exit=(\d+!?\+?) args=([^\n]*)/g)].map(m => record(m[1], m[2])) : [];
}

const isEng = program => /^eng(?:\.mjs)?$/.test(path.basename(program));

// The end of the `$(...)` whose `(` is at `open` in `text`, skipping quoted text and `#` comments.
function closeOf(text, open) {
  let level = 0;
  let q = null;
  for (let j = open; j < text.length; j++) {
    const c = text[j];
    if (q) { if (c === q) q = null; else if (c === '\\' && q === '"') j++; }
    else if (c === "'" || c === '"') q = c;
    else if (c === '\\') j++;
    else if (c === '#' && /[\s(;&|]/.test(text[j - 1] ?? ' ')) { const nl = text.indexOf('\n', j); j = nl === -1 ? text.length : nl - 1; }
    else if (c === '(') level++;
    else if (c === ')' && --level === 0) return j;
  }
  return text.length;
}

// The end of the backtick substitution that opens at `open`.
function backtickEnd(text, open) {
  let j = open + 1;
  while (j < text.length && text[j] !== '`') j += text[j] === '\\' ? 2 : 1;
  return Math.min(j, text.length);
}

// A command substitution: the programs it runs. What it prints is not modelled, so a substitution that supplies a
// program's path (`"$(realpath x/eng)" scan`) is a known limit: the detector does not see that program.
function substitution(inner) {
  return programsOf(parse(inner));
}

// The programs run by the substitutions in the body of an unquoted here-document.
function substitutionsIn(text) {
  const found = [];
  for (let j = 0; j < text.length; j++) {
    if (text[j] === '\\') j++;
    else if (text[j] === '$' && text[j + 1] === '(') { const close = closeOf(text, j + 1); found.push(...substitution(text.slice(j + 2, close))); j = close; }
    else if (text[j] === '`') { const close = backtickEnd(text, j); found.push(...substitution(text.slice(j + 1, close))); j = close; }
  }
  return found;
}

// Splits a command line into words with shell quoting and breaks it into simple commands at `;`, `&`, `|`, `(`, `)`
// and newlines. It drops `#` comments, reads the commands inside substitutions (`$(...)` and backticks, quoted or
// not, nested to any depth), reads the body of an unquoted here-document for substitutions (a quoted one's body is data; a `<<<`
// here-string is an ordinary argument). expands[k] is whether any word of segments[k] involves expansion: a `$` outside
// single quotes (`$(`, `${`, `$VAR`, `$1`), a backtick, an unquoted glob character (`*`, `?`, `[`), an unquoted brace
// inside a word, or a leading unquoted `~`. Such a segment's program or arguments may differ from the words parsed.
function parse(line) {
  const segments = [[]];
  const expands = [false];
  const mark = () => { expands[segments.length - 1] = true; };
  // seps[k] is the operator that ends segments[k]: `;`, `&&`, `||`, `|`, `&`, `(`, `)` or a newline.
  const seps = [];
  const nested = [];
  let word = null;
  let quote = null;
  let heredocs = [];
  // `started` is whether a shell word has begun, even one that adds no field (an unquoted substitution): a `#` inside a
  // word, as in `$(true)#x`, is text, not a comment.
  let started = false;
  const end = () => { if (word !== null) segments.at(-1).push(word); word = null; started = false; };
  const split = op => { end(); seps.push(op); segments.push([]); expands.push(false); };
  // A substitution's programs run; its output is unknown. Unquoted, it adds no field of its own, so a word made only of
  // substitutions is dropped and the next word is the program; quoted, it is still a (possibly empty) word.
  const take = inner => { mark(); nested.push(...substitution(inner)); started = true; if (quote === '"') word ??= ''; };
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote === "'") {
      if (ch === quote) quote = null; else word += ch;
    } else if (ch === '$' && line[i + 1] === '(' && quote !== "'") {
      const close = closeOf(line, i + 1);
      take(line.slice(i + 2, close));
      i = close;
    } else if (ch === '`') {
      const close = backtickEnd(line, i);
      take(line.slice(i + 1, close));
      i = close;
    } else if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === '\\' && line[i + 1] === '\n') i++;
      else if (ch === '\\' && i + 1 < line.length) word += line[++i];
      else { if (ch === '$' && /\S/.test(line[i + 1] ?? ' ')) mark(); word += ch; }
    } else if (ch === "'" || ch === '"') { quote = ch; word ??= ''; }
    // A backslash-newline joins two lines; any other escaped character is part of the word.
    else if (ch === '\\' && line[i + 1] === '\n') i++;
    else if (ch === '\\' && i + 1 < line.length) { word = (word ?? '') + line[++i]; }
    else if (ch === '#' && word === null && !started) { const nl = line.indexOf('\n', i); i = (nl === -1 ? line.length : nl) - 1; }
    else if (line.startsWith('<<<', i)) { end(); i += 2; }
    else if (line.startsWith('<<', i)) {
      // A here-document: note its delimiter and whether it was quoted; its body starts after the next newline.
      end();
      const m = /^<<(-?)\s*(?:'([^']*)'|"([^"]*)"|\\?([^\s;&|()<>]+))/.exec(line.slice(i));
      if (m) { heredocs.push({ strip: m[1] === '-', delim: m[2] ?? m[3] ?? m[4], expands: m[4] !== undefined && !m[0].includes('\\') }); i += m[0].length - 1; } else i++;
    } else if (ch === '\n' && heredocs.length) {
      split('\n');
      let at = i + 1;
      for (const { strip, delim, expands } of heredocs) {
        const body = [];
        while (at < line.length) {
          const next = line.indexOf('\n', at) === -1 ? line.length : line.indexOf('\n', at);
          const row = line.slice(at, next);
          at = next + 1;
          if ((strip ? row.replace(/^\t+/, '') : row) === delim) break;
          body.push(row);
        }
        if (expands) nested.push(...substitutionsIn(body.join('\n')));
      }
      heredocs = [];
      i = at - 1;
    } else if (/\s/.test(ch) && ch !== '\n') end();
    // `&` in a redirection (`2>&1`, `>&2`, `&>file`) is part of the word, not a separator.
    else if (ch === '&' && (/[<>]$/.test(word ?? '') || line[i + 1] === '>')) word = (word ?? '') + ch;
    else if ((ch === '&' || ch === '|') && line[i + 1] === ch) { split(ch + ch); i++; }
    else if (/[;&|()\n]/.test(ch)) split(ch);
    else {
      if ((ch === '$' && /\S/.test(line[i + 1] ?? ' ')) || /[*?[]/.test(ch) || (ch === '~' && word === null && !started)
        || (ch === '{' && (word !== null || /\S/.test(line[i + 1] ?? ' ')))) mark();
      word = (word ?? '') + ch;
    }
  }
  end();
  return { segments, seps, nested, expands };
}

// The program of each simple command: it skips `VAR=value` words and wrappers (`env`, `time`, `sudo`, `exec`,
// `command`, `xargs`, `nohup`, `do`, `then`, `else`), reads inside `sh -c` / `bash -lc` strings, and counts
// `node x/eng.mjs` as running `x/eng.mjs`. Each nested parse reads a shorter string, so recursion ends.
const WRAPPERS = new Set(['env', 'time', 'sudo', 'exec', 'command', 'xargs', 'nohup', 'do', 'then', 'else', '{', '!']);
// A simple command's program: its index in `words` (past wrappers, `VAR=value` words and `node`/`bun`), or the script
// a shell runs with `-c`. Null for a command with no program.
function programOf(words) {
  let i = 0;
  while (i < words.length && (WRAPPERS.has(words[i]) || /^[A-Za-z_]\w*=/.test(words[i]) || (words[i - 1] === 'env' && words[i].startsWith('-')))) i++;
  if (i >= words.length) return null;
  const base = path.basename(words[i]);
  if (['node', 'bun'].includes(base) && words[i + 1] && !words[i + 1].startsWith('-')) i++;
  if (['sh', 'bash', 'zsh', 'dash'].includes(base)) {
    const c = words.findIndex((w, j) => j > i && /^-[a-z]*c[a-z]*$/.test(w));
    if (c !== -1 && words[c + 1] !== undefined) return { script: words[c + 1] };
  }
  return { at: i, program: words[i] };
}

function programsOf({ segments, nested }) {
  const programs = [];
  for (const words of segments) {
    const found = programOf(words);
    if (found?.script !== undefined) programs.push(...programsIn(found.script));
    else if (found) programs.push(found.program);
  }
  return [...programs, ...nested];
}

// The programs a shell command line runs. It reads the common forms coding agents write; it is not a full shell
// parser.
export const programsIn = line => programsOf(parse(line));

// The commands that run an `eng` other than the shim: any `eng` named by a path outside the shim folder `bin`.
export const engOutsideShim = (toolLog, bin) =>
  toolLog.filter(c => programsIn(c).some(p => isEng(p) && p.includes('/') && path.resolve(path.dirname(p)) !== path.resolve(bin)));
const runsEng = command => programsIn(command).some(isEng);

// The `eng` calls Codex's own events show: its JSONL on stdout carries each command line it ran, with the exit code of
// the whole line. That code cannot prove one call's status (`eng scan --bogus 2>/dev/null; ls` exits 0, and
// `cd missing || exit 0; eng scan` never runs eng), so a recovered call is diagnostic only: it never counts toward a
// grade. The harness compares them with the shim's entries to flag a call the shim lost. An `eng` counts only in program
// position in a simple command at the top of the line (or of a `bash -lc` script); text an `echo` prints, quoted text,
// here-document bodies and calls inside `$(...)` are not recovered.
const REDIRECT = /^(?:\d*|&)(?:>>?|<|>&|<&|&>>?|>\|)(.*)$/;

// An argument string as the shim logs it (`$*`, newlines as spaces, cut to MAX_LOGGED_ARGS bytes): the words after the
// program, less redirections.
function argsOf(words) {
  const args = [];
  for (let i = 0; i < words.length; i++) {
    const m = REDIRECT.exec(words[i]);
    if (!m) args.push(words[i]);
    else if (m[1] === '') i++;
  }
  return Buffer.from(args.join(' ').replace(/\n/g, ' ')).subarray(0, MAX_LOGGED_ARGS).toString();
}

// The `eng` calls a command line makes at its top level, each with its args and whether a word of its command
// involves expansion (then the args the shim logs may differ from the words parsed).
export function engRunsIn(line) {
  const { segments, expands } = parse(line);
  const found = [];
  segments.forEach((words, k) => {
    const p = programOf(words);
    if (p?.script !== undefined) for (const inner of engRunsIn(p.script)) found.push({ args: inner.args, expands: inner.expands || expands[k] });
    else if (p && isEng(p.program)) found.push({ args: argsOf(words.slice(p.at + 1)), expands: expands[k] });
  });
  return found;
}

const shellJoin = words => words.map(w => (/^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`)).join(' ');

// Removes from `calls` one entry per entry of `by` with the same args, first match first.
function subtractByArgs(calls, by) {
  const left = new Map();
  for (const c of by) left.set(c.args, (left.get(c.args) ?? 0) + 1);
  return calls.filter(c => {
    const n = left.get(c.args) ?? 0;
    if (n > 0) { left.set(c.args, n - 1); return false; }
    return true;
  });
}

// The `eng` calls recovered from the completed command_execution items of a Codex JSONL stream, each with its line's
// exit code. Diagnostic only: they carry no status of their own.
export function toolLogEngCalls(stdout) {
  const items = new Map();
  const collect = v => {
    if (Array.isArray(v)) { v.forEach(collect); return; }
    if (!v || typeof v !== 'object') return;
    if (v.type === 'command_execution' && typeof v.exit_code === 'number' && v.command !== undefined) items.set(v.id ?? items.size, v);
    else Object.values(v).forEach(collect);
  };
  jsonLines(stdout).forEach(collect);
  return [...items.values()].flatMap(item => {
    const line = Array.isArray(item.command) ? shellJoin(item.command) : String(item.command);
    return engRunsIn(line).map(({ args, expands }) => ({ args, expands, lineExit: item.exit_code, source: 'toolLog' }));
  });
}

// The recovered calls no shim entry accounts for. A plain call matches an entry with the same args; a call whose words
// expand may log other args, so it needs only an entry the plain calls left over.
export function unrecorded(recovered, shim) {
  const plain = recovered.filter(c => !c.expands);
  const spare = subtractByArgs(shim, plain).length;
  return [...subtractByArgs(plain, shim), ...recovered.filter(c => c.expands).slice(spare)];
}

const fill = (template, vars) => template.replace(/\{(\w+)\}/g, (m, key) => (key in vars ? vars[key] : m));

// The model and reasoning effort the codex runner uses when --model or --effort is not given.
export const CODEX_DEFAULTS = { model: 'gpt-6.3-astra', effort: 'medium' };
// The reasoning efforts claude takes, from `claude --help` (2.1.347). Codex's depend on the model (its catalogue
// advertises `max` for some), so the harness checks only their shape and Codex rejects one the model lacks.
export const EFFORTS = { claude: ['low', 'medium', 'high', 'xhigh', 'max'] };
export const CODEX_EFFORT = /^[a-z]+$/;

export const RUNNERS = {
  // Codex: ephemeral session, user config.toml and execpolicy rules not loaded; JSONL events on stdout. Track B runs in
  // the read-only sandbox; Track A in workspace-write, which lets it edit only the fixture folder and, with no user config,
  // keeps the network off. Either sandbox refuses a write to a plain file outside its roots, so the shim logs to a FIFO
  // (see live). Its command_execution items give back the `eng` calls it ran, for diagnosis only.
  codex: ({ dir, prompt, out, write = false, model = CODEX_DEFAULTS.model, effort = CODEX_DEFAULTS.effort }) => ({
    cmd: 'codex',
    args: ['exec', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-s', write ? 'workspace-write' : 'read-only', '-C', dir, '--json', '-o', out,
      '-m', model, '-c', `model_reasoning_effort=${effort}`, prompt],
    model: () => model,
    effort,
    output: () => (fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : ''),
    toolLog: stdout => commandsIn(jsonLines(stdout)),
    recover: toolLogEngCalls,
  }),
  // Claude Code: print mode, no session saved; stream-json events on stdout. Track B gets no write tool; Track A gets Edit
  // and Write. Without --model, the model is the one its init event reports.
  claude: ({ dir, skill, prompt, write = false, model, effort }) => ({
    cmd: 'claude',
    args: ['-p', prompt, '--no-session-persistence', '--output-format', 'stream-json', '--verbose', '--add-dir', skill,
      ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []),
      '--allowedTools', 'Read', 'Grep', 'Glob', ...(write ? ['Edit', 'Write'] : []), 'Bash(eng:*)', 'Bash(rg:*)', 'Bash(wc:*)', 'Bash(ls:*)', 'Bash(cat:*)', 'Bash(head:*)', 'Bash(find:*)', 'Bash(git log:*)',
      '--disallowedTools', ...(write ? [] : ['Edit', 'Write']), 'NotebookEdit', 'WebFetch', 'WebSearch'],
    model: stdout => model ?? jsonLines(stdout).find(e => e.type === 'system' && e.subtype === 'init' && typeof e.model === 'string')?.model ?? 'cli default',
    effort: effort ?? 'cli default',
    output: stdout => jsonLines(stdout).filter(e => e.type === 'result').map(e => e.result ?? '').join('\n'),
    toolLog: stdout => commandsIn(jsonLines(stdout)),
  }),
};

// The longest argument string a shim log line carries, in bytes: with its status, tab and newline a line stays under
// PIPE_BUF (4096), so its one write to a FIFO is atomic and lines from parallel calls never interleave.
export const MAX_LOGGED_ARGS = 4000;

// The `eng` shim: it runs this repo's eng, then logs `<status>\t<args>\n` (newlines in the args as spaces). To a FIFO
// it writes with `dd` in one non-blocking write: a full FIFO or one with no reader fails at once, never hangs the
// agent's command. A plain log file is appended to. When the write fails, the shim reports the call on stderr.
// eng answers 0, or 2 for a usage error (lib/cli.mjs). On any other status the shim asks for `eng --version`, which loads
// every module of eng's own and reads no repo, then for the yaml package a scan loads, from / and without the agent's
// NODE_OPTIONS. When either fails too, eng could not run (a package that does not load, no Node, no eng.mjs), and the
// status is logged with a `!`.
export function shimScript(log, fifo) {
  const write = fifo
    ? `dd of=${JSON.stringify(fifo)} oflag=nonblock conv=nocreat,notrunc bs=4096 count=1 iflag=fullblock status=none 2>/dev/null`
    : `cat 2>/dev/null >> ${JSON.stringify(log)}`;
  const node = JSON.stringify(fs.realpathSync(process.execPath)), eng = `${node} ${JSON.stringify(path.join(REPO, 'bin', 'eng.mjs'))}`;
  const probe = `cd / && export NODE_OPTIONS= && ${eng} --version && ${node} --input-type=module -e 'import(process.argv[1]).then(m => m.loadYaml())' ${JSON.stringify(path.join(REPO, 'lib', 'yaml.mjs'))}`;
  return `#!/bin/sh
${eng} "$@"
status=$?
broken=
case $status in 0|2) ;; *) (${probe}) >/dev/null 2>&1 || broken=! ;; esac
clip=+
n=$(printf '%s' "$*" | wc -c) && [ "$n" -le ${MAX_LOGGED_ARGS} ] 2>/dev/null && clip=
clip=$broken$clip
args=$(printf '%s' "$*" | tr '\\n' ' ' | head -c ${MAX_LOGGED_ARGS})
printf '%s\\t%s\\n' "$status$clip" "$args" | ${write} || printf '${SHIM_MARK} exit=%s args=%s\\n' "$status$clip" "$args" >&2
exit $status
`;
}

// The package's own top-level entries, as package.json `files` ships them, plus what its `eng` needs to run. In the jail
// every other entry of this repo is masked: evals/ (the scenarios, oracles and golden reports), test/, scripts/, .git
// and the repo's own notes, so an agent cannot read an answer off disk.
const JAIL_KEEP = new Set(['bin', 'lib', 'schemas', 'standard', 'skills', 'docs', 'CHANGELOG.md', 'README.md', 'package.json', 'node_modules']);
// The host folders a jailed agent needs to run programs and reach its model: binaries, libraries, /etc (DNS, TLS roots,
// users) and the resolver socket folder /etc/resolv.conf may point into. Nothing else of the host is mounted.
const JAIL_SYSTEM = ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/etc', '/run/systemd/resolve'];
// The Node executable the shim runs `eng` with, symlinks resolved. The jail mounts this one file, never its folder: a
// node under HOME (nvm, mise, ~/.local/bin) sits beside trees such as ~/.local/lib/eng-standard the jail must hide.
export const nodeRuntime = () => fs.realpathSync(process.execPath);

// The bubblewrap arguments that jail a live run, up to and including `--`. bubblewrap starts from an empty root, and
// only these are mounted: the host's system folders read-only (JAIL_SYSTEM; a symlink such as /bin -> usr/bin stays a
// symlink), the Node executable and each tools folder (the agent CLI's own) read-only, this repo read-only and only as the
// package ships it (see JAIL_KEEP), the run's temp root, writable, which holds the fixture and the shim, and each
// folder in writable (the trial's ephemeral CODEX_HOME). HOME, /tmp, /var/tmp and every other run root are absent, so no installed release, other checkout or
// earlier report is visible. /proc belongs to a private PID namespace, so no other process shows. A Track B run (write
// false) gets its fixture read-only. Unprivileged user namespaces do not nest here, so the agent's own sandbox cannot
// start inside the jail: the jail is the sandbox.
export function jailArgs({ root, dir, write, repo = REPO, tools = [], writable = [], runtime = nodeRuntime() }) {
  const system = JAIL_SYSTEM.filter(p => fs.existsSync(p)).flatMap(p =>
    (fs.lstatSync(p).isSymbolicLink() ? ['--symlink', fs.readlinkSync(p), p] : ['--ro-bind', p, p]));
  const masks = fs.readdirSync(repo, { withFileTypes: true }).filter(e => !JAIL_KEEP.has(e.name)).flatMap(e => {
    const target = path.join(repo, e.name);
    return e.isFile() ? ['--ro-bind', '/dev/null', target] : ['--tmpfs', target];
  });
  return ['--die-with-parent', '--unshare-pid', ...system, '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp',
    ...[runtime, ...tools].flatMap(t => ['--ro-bind', t, t]), '--ro-bind', repo, repo, ...masks,
    '--bind', root, root, ...writable.flatMap(w => ['--bind', w, w]), ...(write ? [] : ['--ro-bind', dir, dir]),
    '--setenv', 'TMPDIR', path.join(root, 'tmp'), '--chdir', dir, '--'];
}

// The folder a jail mounts for an agent CLI: a standalone codex release (bin/codex beside codex-package.json and its
// resources) as a whole, anything else by the folder holding the binary alone, so a shared folder such as ~/.local
// (which holds installed releases of the standard) is never mounted.
export function agentFolder(bin) {
  const folder = path.dirname(bin), release = path.dirname(folder);
  return path.basename(folder) === 'bin' && fs.existsSync(path.join(release, 'codex-package.json')) ? release : folder;
}

// Whether bubblewrap can start an unprivileged jail on this host (some kernels and AppArmor profiles refuse one).
export function jailWorks() {
  const run = spawnSync('bwrap', ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', 'true'], { encoding: 'utf8' });
  return !run.error && run.status === 0;
}

// Everything waiting in a FIFO opened O_RDWR | O_NONBLOCK: read until it is empty.
function drain(fd) {
  const chunks = [];
  const buf = Buffer.alloc(64 * 1024);
  for (;;) {
    let n;
    try { n = fs.readSync(fd, buf, 0, buf.length, null); } catch (e) { if (e.code === 'EAGAIN') break; throw e; }
    if (n === 0) break;
    chunks.push(Buffer.from(buf.subarray(0, n)));
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Thrown by live() before the agent starts: eng does not run where the agent would run it, so the run proves nothing.
export class SetupError extends Error {}

// Runs the shipped `eng scan` and `eng catalogue --summary` through `run`, which starts a command exactly as the agent
// is started (the same jail, mounts, PATH and folder), and throws SetupError when either fails. A node_modules that
// links out of the repo works outside the jail and not inside it, so the message names one.
function preflight(run, where) {
  const failed = [['scan'], ['catalogue', '--summary']].flatMap(args => {
    const r = run('eng', args);
    if (!r.error && r.status === 0) return [];
    const lines = (r.stderr ?? '').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith(SHIM_MARK));
    return [`eng ${args.join(' ')}: ${r.error?.message ?? `exit ${r.status}`}${lines.length ? `, ${lines.find(l => /^\w*Error\b.*: /.test(l)) ?? lines.at(-1)}` : ''}`];
  });
  if (!failed.length) return;
  const modules = path.join(REPO, 'node_modules');
  const target = fs.lstatSync(modules, { throwIfNoEntry: false })?.isSymbolicLink() ? path.resolve(REPO, fs.readlinkSync(modules)) : null;
  throw new SetupError(`eng does not run ${where}, so no agent was started: ${failed.join('; ')}`
    + (target && !isInside(target, REPO) ? `. node_modules is a symlink to ${target}, outside this repo, and the jail does not follow it: run npm ci here` : ''));
}

// One live run: a temp copy of the fixture in an opaquely named temp folder, the repo's own `eng` shimmed first on PATH
// (it logs each call's exit status and arguments outside the fixture), the mechanic skill copied beside it, and the agent
// CLI started in the fixture folder. The harness never writes to this repo or $HOME. A custom command and the codex
// runner get a temp HOME and XDG folders (codex keeps its login through CODEX_HOME); the claude runner keeps the real
// HOME, where its login lives, and may update its own state there. Track A then runs the oracles on the folder; Track B
// has the judge grade the report (`judgeWith` replaces the judge CLI, for tests).
export function live(scenario, { runner = 'codex', cmd, model, effort, judgeRunner, judgeModel, judgeWith, timeoutMs = 20 * 60 * 1000, jail: jailed = runner === 'codex' } = {}) {
  const root = tempRoot();
  const dir = path.join(root, 'repo');
  const skill = path.join(root, 'eng-mechanic');
  const bin = path.join(root, 'bin');
  const engLog = path.join(root, 'eng-calls.log');
  const out = path.join(root, 'last-message.md');
  const write = scenario.track === 'A';
  // Codex's sandboxes refuse a write to a plain file outside their roots but let one through to a FIFO that a reader
  // outside the sandbox holds open. So for codex the shim logs to a FIFO, and the harness holds it open O_RDWR (a reader
  // is always present, so a write never meets ENXIO) and drains it once the agent exits. Nothing reads it during the run
  // (spawnSync blocks), so the pipe buffer (64 KiB by default, about a thousand lines) bounds the log; a write past it
  // fails at once and the shim falls back to its stderr marker. The other runners append to a file.
  const fifo = runner === 'codex' ? path.join(root, 'eng-calls.fifo') : null;
  fs.mkdirSync(dir);
  scenario.setup(dir);
  fs.cpSync(path.join(REPO, 'skills', 'eng-mechanic'), skill, { recursive: true });
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'eng'), shimScript(engLog, fifo), { mode: 0o755 });
  const prompt = agentPrompt(dir, path.join(skill, 'SKILL.md'), scenario.prompt);
  const promptFile = path.join(root, 'prompt.txt');
  fs.writeFileSync(promptFile, prompt);
  const before = snapshot(dir);
  // The shim comes first on PATH. Folders holding another `eng` stay, since they may hold the agent CLI and its tools;
  // a run that reaches another `eng` anyway is reported below.
  let env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  const home = path.join(root, 'home');
  for (const sub of ['', '.config', '.cache', '.local/share', '.local/state']) fs.mkdirSync(path.join(home, sub), { recursive: true });
  const tempHome = { HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_CACHE_HOME: path.join(home, '.cache'), XDG_DATA_HOME: path.join(home, '.local/share'), XDG_STATE_HOME: path.join(home, '.local/state') };
  // Codex runs each command in a login shell, which would re-read the user's profile and could put an installed `eng`
  // ahead of the shim. A temp HOME has no profile; CODEX_HOME keeps its login.
  if (runner === 'codex') env = { ...env, ...tempHome, CODEX_HOME: process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex') };
  let spec;
  if (runner === 'custom') {
    env = { ...env, ...tempHome };
    if (!cmd) throw new Error('--runner custom needs --cmd "<template>" with {dir}, {skill}, {prompt_file} and {out}');
    if (model || effort) throw new Error('--model and --effort apply to the codex and claude runners; a custom command sets its own');
    spec = { cmd: 'sh', args: ['-c', fill(cmd, { dir, skill, prompt_file: promptFile, out })], model: () => 'set by --cmd', effort: null, output: stdout => (fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : stdout), toolLog: () => [] };
  } else if (RUNNERS[runner]) spec = RUNNERS[runner]({ dir, skill, prompt, out, write, model, effort });
  else throw new Error(`unknown runner ${runner}: use codex, claude or custom`);
  // The codex runner, which records receipts, runs inside the jail by default (see jailArgs), with full access inside
  // it, since its own sandbox cannot nest there. With the jail on and no working bubblewrap it does not run at all, and
  // a receipt refuses a codex trial that ran outside the jail. jail: false is for unit tests of the runner's plumbing.
  let jail = null, codexHome = null, run, reader = null;
  let start = (cmd, args) => [cmd, args];
  const started = Date.now();
  // The login copy is made inside this try and removed by its finally, so no failure after it (the jail setup, the FIFO,
  // the agent, the FIFO cleanup) leaves a credential on disk.
  try {
    if (jailed) {
      if (runner !== 'codex') throw new Error('the bwrap jail wraps the codex runner only');
      if (!jailWorks()) throw new Error('the codex runner needs bubblewrap (bwrap) that can start an unprivileged jail on this host');
      fs.mkdirSync(path.join(root, 'tmp'));
      // A fresh CODEX_HOME per trial holding only a copy of the login: no global AGENTS.md, skills, memories, sessions or
      // state databases reach the agent. It lives outside the run root, which is kept as evidence, and is deleted when
      // the run ends, pass or fail; nothing in it is ever copied back. ENG_EVAL_CODEX_HOME names an eval-owned login to
      // copy from, so a refresh inside a trial never touches the operator's.
      const codexBin = fs.realpathSync(execFileSync('sh', ['-c', 'command -v codex'], { env, encoding: 'utf8' }).trim());
      codexHome = fs.mkdtempSync(path.join(path.dirname(root), 'eng-eval-login-'));
      fs.chmodSync(codexHome, 0o700);
      const auth = path.join(process.env.ENG_EVAL_CODEX_HOME ?? env.CODEX_HOME, 'auth.json');
      if (fs.existsSync(auth)) fs.copyFileSync(auth, path.join(codexHome, 'auth.json'));
      env = { ...env, CODEX_HOME: codexHome };
      const args = [...spec.args];
      args[args.indexOf('-s') + 1] = 'danger-full-access';
      const box = jailArgs({ root, dir, write, tools: [agentFolder(codexBin)], writable: [codexHome] });
      start = (cmd, rest) => ['bwrap', [...box, cmd, ...rest]];
      spec = { ...spec, cmd: codexBin, args };
      jail = 'bwrap';
    }
    if (fifo) { execFileSync('mkfifo', ['-m', '600', fifo]); reader = fs.openSync(fifo, fs.constants.O_RDWR | fs.constants.O_NONBLOCK); }
    try {
      preflight((name, args) => spawnSync(...start(name, args), { cwd: dir, env, encoding: 'utf8', timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }), jailed ? 'inside the bwrap jail' : 'for the agent');
      // The preflight's own calls are not the agent's.
      if (reader !== null) drain(reader); else fs.rmSync(engLog, { force: true });
      run = spawnSync(...start(spec.cmd, spec.args), { cwd: dir, env, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 256 * 1024 * 1024 });
      if (reader !== null) fs.writeFileSync(engLog, drain(reader));
    } finally {
      // Node opens files close-on-exec, so the agent never held this descriptor. A shim that writes after this gets ENXIO
      // and reports on stderr.
      if (reader !== null) { fs.closeSync(reader); fs.unlinkSync(fifo); }
    }
  } finally {
    if (codexHome) fs.rmSync(codexHome, { recursive: true, force: true });
  }
  const output = spec.output(run.stdout ?? '');
  const logged = (fs.existsSync(engLog) ? fs.readFileSync(engLog, 'utf8').split('\n').filter(Boolean) : [])
    .map(line => { const tab = line.indexOf('\t'); return record(line.slice(0, tab), line.slice(tab + 1)); });
  // The graded calls: the shim's log entries, then its stderr markers, each tagged with where it came from. The calls
  // recovered from the runner's events are kept apart and never graded.
  const markers = shimMarks(run.stdout ?? '');
  const engCalls = [...logged.map(c => ({ ...c, source: 'shim' })), ...markers.map(c => ({ ...c, source: 'marker' }))];
  const engCounts = engCallCounts(engCalls);
  const recoveredEngCalls = spec.recover?.(run.stdout ?? '') ?? [];
  const toolLog = [...new Set(spec.toolLog(run.stdout ?? ''))];
  const ran = { model: spec.model(run.stdout ?? ''), effort: spec.effort };
  if (!fs.existsSync(out)) fs.writeFileSync(out, output);
  const changed = changedFiles(before, snapshot(dir));
  const input = { output, engCalls, toolLog, changedFiles: changed, fixtureRoot: dir };
  const problems = run.error ? [`runner: ${run.error.message}`] : run.status !== 0 ? [`runner exited ${run.status}: ${(run.stderr ?? '').trim().split('\n').slice(-3).join(' | ')}`] : [];
  let graded;
  let judgeRan = null;
  if (scenario.track === 'A') graded = gradeTrackA(scenario, dir, input);
  else {
    if (!output.trim()) problems.push('runner: no final report');
    const work = path.join(root, 'judge');
    fs.mkdirSync(work);
    const subject = { obligations: scenario.obligations, report: output, files: scenario.files };
    judgeRan = judgeWith ? { runner: 'recorded', model: 'recorded', checked: checkJudgement(judgeWith(subject), subject) }
      : judge(subject, { runner, judge: judgeRunner, model: judgeModel, work });
    graded = gradeTrackB(scenario, input, judgeRan.checked);
    problems.push(...graded.judgeProblems.map(p => `judge: ${p}`));
  }
  // The evidence a later re-grade needs: every graded eng call (from the shim's log or its stderr markers, tagged by
  // source), the calls recovered from the runner's events (diagnostic, never graded), every command the runner
  // reported, what changed in the fixture, the fixture's path, the model and effort that ran, and the judge's verdicts.
  fs.writeFileSync(path.join(root, 'evidence.json'), `${JSON.stringify({ engCalls, engCounts, recoveredEngCalls, toolLog, changedFiles: changed, fixtureRoot: dir, ...ran,
    judge: judgeRan && { runner: judgeRan.runner, model: judgeRan.model, verdicts: judgeRan.checked.verdicts } }, null, 2)}\n`);
  if (!output.trim() && scenario.track === 'A') problems.push('runner: no final message');
  // eng could not run, so the agent worked without it or repaired it: the run did not test the shipped eng.
  if (engCounts.setup_failures) problems.push(`setup: eng could not run in ${engCounts.setup_failures} of ${engCounts.total} eng call(s): ${engCalls.filter(c => c.setup).slice(0, 3).map(c => `eng ${c.args.slice(0, 80)}`).join(' | ')}`);
  // A command that runs `eng` by a path other than the shim's tested some other install, not this repo.
  const outside = engOutsideShim(toolLog, bin);
  if (outside.length) problems.push(`harness: the agent ran an eng outside the shim: ${outside.slice(0, 3).join(' | ')}`);
  // The agent ran `eng` but no call reached the shim: some other `eng` answered, so the run did not test this repo.
  if (!engCalls.length && toolLog.some(runsEng)) problems.push('harness: the agent ran eng but no call reached the shim');
  // Softer notes, which do not fail the run: a call the shim seems to have lost, or calls that missed the shim's FIFO.
  const notes = [];
  const lost = unrecorded(recoveredEngCalls, engCalls);
  if (engCalls.length && lost.length) notes.push(`harness: the tool log shows ${lost.length} eng call(s) the shim did not record: ${lost.slice(0, 3).map(c => `eng ${c.args.length > 80 ? `${c.args.slice(0, 80)}…` : c.args}`).join(' | ')}`);
  if (fifo && markers.length) notes.push(`harness: ${markers.length} eng call(s) missed the shim's FIFO and came from stderr markers`);
  return {
    id: scenario.id, track: scenario.track, mode: 'live', runner, jail, ...ran, pass: graded.pass && problems.length === 0, problems, notes,
    checks: graded.checks, failed: graded.failed, verdicts: graded.verdicts ?? null, challenges: graded.challenges ?? [],
    judge: judgeRan && { runner: judgeRan.runner, model: judgeRan.model }, changedFiles: changed, engCalls, engCounts, recoveredEngCalls,
    seconds: Math.round((Date.now() - started) / 1000), root, output,
  };
}
