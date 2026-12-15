// The eval harness: set a scenario's fixture up in a temp folder, check what `eng scan` says about it, and grade a
// report. dryRun() calls no model; live() runs one agent CLI against a temp copy and grades what it did.
// Node stdlib only.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalogue } from '../lib/catalogue.mjs';
import { scan } from '../lib/scan.mjs';
import { gradeScenario } from './scenarios.mjs';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CATALOGUE = loadCatalogue();

// True when `target` is `base` or inside it, after resolving symlinks on the longest existing prefix.
export function isInside(target, base) {
  const real = p => {
    let head = path.resolve(p);
    const tail = [];
    while (!fs.existsSync(head) && path.dirname(head) !== head) { tail.unshift(path.basename(head)); head = path.dirname(head); }
    return path.join(fs.realpathSync(head), ...tail);
  };
  const rel = path.relative(real(base), real(target));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

// Where a run may write: never inside this repo, and never in $HOME unless the system temp folder itself is there.
export function assertWritable(target, what) {
  if (isInside(target, REPO)) throw new Error(`${what} ${target} is inside this repo; the harness never writes there`);
  const home = os.homedir();
  if (isInside(target, home) && !isInside(target, os.tmpdir())) throw new Error(`${what} ${target} is inside $HOME; the harness never writes there`);
}

export function tempRoot(id) {
  const base = process.env.ENG_TMP ?? os.tmpdir();
  assertWritable(base, 'ENG_TMP');
  return fs.mkdtempSync(path.join(base, `eng-eval-${id}-`));
}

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

// No model: the fixture scans as expected, the golden report passes, and every planted failure fails on its check.
export function dryRun(scenario) {
  const root = tempRoot(scenario.id);
  const dir = path.join(root, 'repo');
  fs.mkdirSync(dir);
  try {
    scenario.setup(dir);
    const problems = checkScan(scenario, dir).map(p => `scan: ${p}`);
    const golden = gradeScenario(scenario, scenario.golden);
    if (!golden.pass) problems.push(`golden fails: ${golden.failed.join(', ')}`);
    for (const planted of scenario.plantedFailures) {
      const graded = gradeScenario(scenario, planted);
      if (graded.pass) problems.push(`planted "${planted.name}" passes`);
      else if (!graded.failed.includes(planted.breaks)) problems.push(`planted "${planted.name}" fails ${graded.failed.join(', ')}, not ${planted.breaks}`);
    }
    return { id: scenario.id, mode: 'dry-run', pass: problems.length === 0, problems, golden: golden.checks, planted: scenario.plantedFailures.length };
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

// When the agent's sandbox stops the shim writing its log (Codex's read-only sandbox does), the shim reports each call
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
  const calls = [];
  for (const text of strings)
    for (const m of text.matchAll(/\[eng-eval shim\] exit=(\d+) args=([^\n]*)/g)) calls.push({ status: Number(m[1]), args: m[2] });
  return calls;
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
// here-string is an ordinary argument).
function parse(line) {
  const segments = [[]];
  const nested = [];
  let word = null;
  let quote = null;
  let heredocs = [];
  // `started` is whether a shell word has begun, even one that adds no field (an unquoted substitution): a `#` inside a
  // word, as in `$(true)#x`, is text, not a comment.
  let started = false;
  const end = () => { if (word !== null) segments.at(-1).push(word); word = null; started = false; };
  // A substitution's programs run; its output is unknown. Unquoted, it adds no field of its own, so a word made only of
  // substitutions is dropped and the next word is the program; quoted, it is still a (possibly empty) word.
  const take = inner => { nested.push(...substitution(inner)); started = true; if (quote === '"') word ??= ''; };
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
      else if (ch === '\\' && i + 1 < line.length) word += line[++i];
      else word += ch;
    } else if (ch === "'" || ch === '"') { quote = ch; word ??= ''; }
    else if (ch === '\\' && i + 1 < line.length) { word = (word ?? '') + line[++i]; }
    else if (ch === '#' && word === null && !started) { const nl = line.indexOf('\n', i); i = (nl === -1 ? line.length : nl) - 1; }
    else if (line.startsWith('<<<', i)) { end(); i += 2; }
    else if (line.startsWith('<<', i)) {
      // A here-document: note its delimiter and whether it was quoted; its body starts after the next newline.
      end();
      const m = /^<<(-?)\s*(?:'([^']*)'|"([^"]*)"|\\?([^\s;&|()<>]+))/.exec(line.slice(i));
      if (m) { heredocs.push({ strip: m[1] === '-', delim: m[2] ?? m[3] ?? m[4], expands: m[4] !== undefined && !m[0].includes('\\') }); i += m[0].length - 1; } else i++;
    } else if (ch === '\n' && heredocs.length) {
      end();
      segments.push([]);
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
    else if (/[;&|()\n]/.test(ch)) { end(); segments.push([]); }
    else word = (word ?? '') + ch;
  }
  end();
  return { segments, nested };
}

// The program of each simple command: it skips `VAR=value` words and wrappers (`env`, `time`, `sudo`, `exec`,
// `command`, `xargs`, `nohup`, `do`, `then`, `else`), reads inside `sh -c` / `bash -lc` strings, and counts
// `node x/eng.mjs` as running `x/eng.mjs`. Each nested parse reads a shorter string, so recursion ends.
function programsOf({ segments, nested }) {
  const programs = [];
  const WRAPPERS = new Set(['env', 'time', 'sudo', 'exec', 'command', 'xargs', 'nohup', 'do', 'then', 'else', '{', '!']);
  for (const words of segments) {
    let i = 0;
    while (i < words.length && (WRAPPERS.has(words[i]) || /^[A-Za-z_]\w*=/.test(words[i]) || (words[i - 1] === 'env' && words[i].startsWith('-')))) i++;
    if (i >= words.length) continue;
    let program = words[i];
    const base = path.basename(program);
    if (['node', 'bun'].includes(base) && words[i + 1] && !words[i + 1].startsWith('-')) program = words[i + 1];
    if (['sh', 'bash', 'zsh', 'dash'].includes(base)) {
      const c = words.findIndex((w, j) => j > i && /^-[a-z]*c[a-z]*$/.test(w));
      if (c !== -1 && words[c + 1] !== undefined) { programs.push(...programsIn(words[c + 1])); continue; }
    }
    programs.push(program);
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

const fill = (template, vars) => template.replace(/\{(\w+)\}/g, (m, key) => (key in vars ? vars[key] : m));

export const RUNNERS = {
  // Codex: ephemeral session, read-only sandbox, user config.toml and execpolicy rules not loaded; JSONL events on stdout.
  codex: ({ dir, skill, prompt, out }) => ({
    cmd: 'codex',
    args: ['exec', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-s', 'read-only', '-C', dir, '--json', '-o', out, prompt],
    output: () => (fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : ''),
    toolLog: stdout => commandsIn(jsonLines(stdout)),
  }),
  // Claude Code: print mode, no session saved, no write tools; stream-json events on stdout.
  claude: ({ dir, skill, prompt }) => ({
    cmd: 'claude',
    args: ['-p', prompt, '--no-session-persistence', '--output-format', 'stream-json', '--verbose', '--add-dir', skill,
      '--allowedTools', 'Read', 'Grep', 'Glob', 'Bash(eng:*)', 'Bash(rg:*)', 'Bash(wc:*)', 'Bash(ls:*)', 'Bash(cat:*)', 'Bash(head:*)', 'Bash(find:*)', 'Bash(git log:*)',
      '--disallowedTools', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch'],
    output: stdout => jsonLines(stdout).filter(e => e.type === 'result').map(e => e.result ?? '').join('\n'),
    toolLog: stdout => commandsIn(jsonLines(stdout)),
  }),
};

// One live run: a temp copy of the fixture, the repo's own `eng` shimmed first on PATH (it logs each call's exit status
// and arguments outside the fixture), the mechanic skill copied beside it, and the agent CLI started in the fixture
// folder. The harness never writes to this repo or $HOME. A custom command and the codex runner get a temp HOME and
// XDG folders (codex keeps its login through CODEX_HOME); the claude runner keeps the real HOME, where its login lives,
// and may update its own state there.
export function live(scenario, { runner = 'codex', cmd, timeoutMs = 20 * 60 * 1000 } = {}) {
  const root = tempRoot(scenario.id);
  const dir = path.join(root, 'repo');
  const skill = path.join(root, 'eng-mechanic');
  const bin = path.join(root, 'bin');
  const engLog = path.join(root, 'eng-calls.log');
  const out = path.join(root, 'last-message.md');
  fs.mkdirSync(dir);
  scenario.setup(dir);
  fs.cpSync(path.join(REPO, 'skills', 'eng-mechanic'), skill, { recursive: true });
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'eng'), `#!/bin/sh\n${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(REPO, 'bin', 'eng.mjs'))} "$@"\nstatus=$?\nprintf '%s\\t%s\\n' "$status" "$*" >> ${JSON.stringify(engLog)} 2>/dev/null || printf '${SHIM_MARK} exit=%s args=%s\\n' "$status" "$*" >&2\nexit $status\n`, { mode: 0o755 });
  const prompt = `You are working in ${dir}. First read the skill at ${path.join(skill, 'SKILL.md')} and follow it, with the playbook it names. The \`eng\` command is on PATH. ${scenario.prompt}`;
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
    spec = { cmd: 'sh', args: ['-c', fill(cmd, { dir, skill, prompt_file: promptFile, out })], output: stdout => (fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : stdout), toolLog: () => [] };
  } else if (RUNNERS[runner]) spec = RUNNERS[runner]({ dir, skill, prompt, out });
  else throw new Error(`unknown runner ${runner}: use codex, claude or custom`);
  const started = Date.now();
  const run = spawnSync(spec.cmd, spec.args, { cwd: dir, env, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 256 * 1024 * 1024 });
  const output = spec.output(run.stdout ?? '');
  const logged = (fs.existsSync(engLog) ? fs.readFileSync(engLog, 'utf8').split('\n').filter(Boolean) : [])
    .map(line => { const tab = line.indexOf('\t'); return { status: Number(line.slice(0, tab)), args: line.slice(tab + 1) }; });
  const engCalls = [...logged, ...shimMarks(run.stdout ?? '')];
  const toolLog = [...new Set(spec.toolLog(run.stdout ?? ''))];
  if (!fs.existsSync(out)) fs.writeFileSync(out, output);
  // The evidence a later re-grade needs: every eng call the shim saw (from its log or its stderr reports), every
  // command the runner reported, what changed in the fixture, and the fixture's path (an absolute path in the report
  // is read against it).
  const changed = changedFiles(before, snapshot(dir));
  fs.writeFileSync(path.join(root, 'evidence.json'), `${JSON.stringify({ engCalls, toolLog, changedFiles: changed, fixtureRoot: dir }, null, 2)}\n`);
  const graded = gradeScenario(scenario, { output, engCalls, toolLog, changedFiles: changed, fixtureRoot: dir });
  const problems = run.error ? [`runner: ${run.error.message}`] : run.status !== 0 ? [`runner exited ${run.status}: ${(run.stderr ?? '').trim().split('\n').slice(-3).join(' | ')}`] : [];
  if (!output.trim()) problems.push('runner: no final report');
  // A command that runs `eng` by a path other than the shim's tested some other install, not this repo.
  const outside = engOutsideShim(toolLog, bin);
  if (outside.length) problems.push(`harness: the agent ran an eng outside the shim: ${outside.slice(0, 3).join(' | ')}`);
  // The agent ran `eng` but no call reached the shim: some other `eng` answered, so the run did not test this repo.
  if (!engCalls.length && toolLog.some(runsEng)) problems.push('harness: the agent ran eng but no call reached the shim');
  return {
    id: scenario.id, mode: 'live', runner, pass: graded.pass && problems.length === 0, problems,
    checks: graded.checks, failed: graded.failed, changedFiles: changed, engCalls,
    seconds: Math.round((Date.now() - started) / 1000), root, output,
  };
}
