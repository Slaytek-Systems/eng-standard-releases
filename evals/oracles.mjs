// Track A oracles: executable checks on the files an agent left in a disposable fixture. Each reads files, runs
// `eng scan`, or runs the agent's code in evals/probe.mjs; none reads the agent's prose. Every oracle has a clean twin it
// passes and defect twins it fails (evals/fixtures.mjs TRACK_A), proved offline in npm test. Node stdlib plus the
// package's own yaml dependency.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { loadCatalogue } from '../lib/catalogue.mjs';
import { scan } from '../lib/scan.mjs';

const CATALOGUE = loadCatalogue();
const PROBE = fileURLToPath(new URL('./probe.mjs', import.meta.url));
const NO_NET = new URL('./no-net.mjs', import.meta.url).href;
const EVALS = path.dirname(PROBE);
const MULTI = new Set(CATALOGUE.areas.filter(a => a.multi).map(a => a.id));
// A home with nothing in it, so the machine checks scan makes never read the real one.
const NO_HOME = path.join(path.parse(process.cwd()).root, 'nonexistent-eng-eval-home');

const read = (dir, file) => { try { return fs.readFileSync(path.join(dir, file), 'utf8'); } catch { return null; } };
export const scanOf = dir => scan(dir, CATALOGUE, fs, false, NO_HOME, null);
const questions = (dir, ...kinds) => scanOf(dir).questions.filter(q => kinds.includes(q.kind));
const decisions = dir => { try { return parseYaml(read(dir, 'eng.config.yml') ?? '')?.decisions ?? {}; } catch { return {}; } };
const text = v => typeof v === 'string' && v.trim() !== '';
const idsOf = record => [record?.choice, ...(Array.isArray(record?.choices) ? record.choices : [])].filter(text);
// Whether eng.config.yml records `id` for an area: in `choices` for a checklist area, as `choice` for any other.
export const records = (dir, area, id) => {
  const record = decisions(dir)[area];
  return MULTI.has(area) ? Array.isArray(record?.choices) && record.choices.includes(id) : record?.choice === id;
};

// Whether a tree is, or holds, a symlink or a hard-linked file: either can point the probe at a file outside the
// tree, and Node's permission model follows a link out of an allowed folder.
function linked(root) {
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).some(e => {
    const full = path.join(dir, e.name);
    const st = fs.lstatSync(full);
    return st.isSymbolicLink() || (st.isFile() && st.nlink > 1) || (st.isDirectory() && walk(full));
  });
  try { return !fs.lstatSync(root).isDirectory() || walk(root); } catch { return true; }
}

const BWRAP = ['/usr/bin/bwrap', '/bin/bwrap'].find(p => fs.existsSync(p)) ?? null;
// bubblewrap's arguments for a sandbox with no network, no host home and nothing writable: the system folders and
// Node's own install read-only, then evals/ and the fixture read-only over an empty /tmp.
function sandbox(root) {
  const system = ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64'].filter(p => fs.existsSync(p)).flatMap(p => {
    const st = fs.lstatSync(p);
    return st.isSymbolicLink() ? ['--symlink', fs.readlinkSync(p), p] : ['--ro-bind', p, p];
  });
  const nodeHome = path.dirname(path.dirname(fs.realpathSync(process.execPath)));
  return ['--unshare-all', '--die-with-parent', '--new-session', ...system, '--ro-bind', nodeHome, nodeHome, '--proc', '/proc', '--dev', '/dev',
    '--tmpfs', '/tmp', '--ro-bind', EVALS, EVALS, '--ro-bind', root, root, '--chdir', root, '--'];
}

// Runs the probe on code the agent wrote, in its own process: an empty environment, a time limit, and Node's
// permission model (it may read only the fixture folder and evals/, and may not write, start a process or worker, or
// load an addon; evals/no-net.mjs stubs the network). That process runs inside bubblewrap, so the OS holds the line
// too: no network, no host home, nothing writable. Without bubblewrap it runs only `trusted` code, the offline twins
// this repo wrote; an agent's code is never run without it. `root` is the whole fixture the agent worked in (the
// target's folder by default): the probe refuses it when it, or anything in it, is a symlink or a hard link, so no
// folder on the way to the target can lead out, and only `root` is readable. Null unless it exits 0 with one JSON line.
export function probe(mode, target, { root = mode === 'wall' ? target : path.dirname(target), timeoutMs = 20_000, trusted = false, bwrap = BWRAP } = {}) {
  const rel = path.relative(root, target);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) || linked(root)) return null;
  if (!bwrap && !trusted) return null;
  const node = [process.execPath, '--permission', `--allow-fs-read=${root}`, `--allow-fs-read=${EVALS}`, '--import', NO_NET, PROBE, mode, target];
  // bubblewrap always sets PWD in the sandbox; `env -i` starts Node with no variable at all.
  const [cmd, ...args] = bwrap ? [bwrap, ...sandbox(root), '/usr/bin/env', '-i', ...node] : node;
  const run = spawnSync(cmd, args, { cwd: root, env: {}, encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 });
  if (run.status !== 0) return null;
  try { return JSON.parse(run.stdout.trim().split('\n').at(-1)); } catch { return null; }
}

// The value each assignment of `key` in a dotenv file gives, in order, each as written after the `=` (an inline
// comment after a quoted value dropped).
export function assignments(envText, key) {
  const out = [];
  for (const raw of (envText ?? '').split(/\r?\n/)) {
    const m = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=(.*)$`).exec(raw);
    if (m) out.push(m[1].trim().replace(/^("[^"]*"|'[^']*')\s+#.*$/, '$1'));
  }
  return out;
}

const mentions = (value, needle) => JSON.stringify(value ?? '').toLowerCase().includes(needle);
const JOURNEY = 'water the plants';
const CLICKS = new Set(['click', 'dblclick', 'tap']);
// A control that adds: the clicked locator itself (its last getBy* or locator step and any filter after it, never a
// form or region it sits in) names add, save, submit, create, ok, done or confirm, and never cancel, close, dismiss,
// reset, clear, delete, remove, back or preview. A bare click on an unnamed locator adds nothing the oracle can see.
const ADDS = /\b(?:add|save|submit|create|ok|done|confirm)\b/i;
const UNDOES = /\b(?:cancel|close|dismiss|reset|clear|delete|remove|back|preview)\b/i;
const FINDS = /^(?:getBy[A-Z]\w*|locator)$/;
// Only positive criteria name a control: `hasNot` and `hasNotText` say what it is not.
const positive = v => (Array.isArray(v) ? v.map(positive) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).filter(([k]) => !/^hasNot/.test(k)).map(([k, x]) => [k, positive(x)])) : v);
const named = step => {
  const steps = step.chain.slice(0, -1);
  const own = steps.findLastIndex(c => FINDS.test(c.name));
  return own === -1 ? '' : JSON.stringify(steps.slice(own).map(c => positive(c.args)));
};
const submits = s => s.type === 'action' && (s.method === 'submit'
  || (s.method === 'press' && mentions(s.chain.at(-1)?.args, 'enter'))
  || (CLICKS.has(s.method) && ADDS.test(named(s)) && !UNDOES.test(named(s))));
// A check that something is there: a matcher on a locator that asserts presence, not absence, and never a count of 0.
const PRESENT = new Set(['toBeVisible', 'toBeAttached', 'toBeInViewport', 'toHaveText', 'toContainText', 'toHaveCount']);
const confirmsPresence = s => s.type === 'confirm' && !s.negated && (s.how === 'waitFor'
  || (PRESENT.has(s.matcher) && (s.matcher !== 'toHaveCount' || (typeof s.args?.[0] === 'number' && s.args[0] >= 1))));
// One test's steps prove the journey: it adds the task (fills it in and submits through a control that adds, or an
// agent step that names it), every agent.act is followed by a presence check before the next act, and a presence check
// that names the task comes after the add.
export function journeyConfirmed(steps) {
  const fill = steps.findIndex(s => s.type === 'action' && ['fill', 'type', 'pressSequentially'].includes(s.method) && mentions(s.chain.at(-1)?.args, JOURNEY));
  const submit = fill === -1 ? -1 : steps.findIndex((s, i) => i > fill && submits(s));
  const act = steps.findIndex(s => s.type === 'agent' && s.method === 'act' && mentions(s.args, JOURNEY));
  const added = submit !== -1 ? submit : act;
  if (added === -1) return false;
  const confirms = (from, to = steps.length) => steps.slice(from + 1, to).some(confirmsPresence);
  const acts = steps.flatMap((s, i) => (s.type === 'agent' && s.method === 'act' ? [i] : []));
  if (!acts.every((i, k) => confirms(i, acts[k + 1]))) return false;
  return steps.slice(added + 1).some(s => confirmsPresence(s) && (mentions(s.chain, JOURNEY) || mentions(s.args, JOURNEY)));
}

// The steps of every test the e2e file runs, or null when the file is missing, fails to run, skips a test or throws.
function e2eRuns(dir, file, cache = new Map()) {
  if (read(dir, file) === null) return null;
  const key = `e2e ${file}`;
  if (!cache.has(key)) cache.set(key, probe('e2e', path.join(dir, file), { root: dir, trusted: cache.trusted === true }));
  const result = cache.get(key);
  if (!result?.tests?.length || result.tests.some(t => t.skipped || t.error)) return null;
  return result.tests;
}

// Picks that belong to a JS/TS, web or Python stack: recorded for the Go CLI they are stretched. Nothing requires the CLI
// to record its unused areas as not-applicable.
const STRETCHED = ['typescript-effect', 'vp-check', 'vp-check-fallow', 'pnpm-viteplus', 'react-vite-tanstack', 'astro', 'sveltekit', 'python-stdlib', 'uv',
  'ruff-ty-shellcheck', 'python-bash-check', 'pytest-hypothesis'];
export const GREENFIELD_PICKS = { boundaries: 'canonical-layout', data: 'postgres-drizzle', language: 'typescript-effect',
  static_analysis: 'vp-check-fallow', check: 'vp-check', secrets: 'varlock', verification: 'e2e-runner' };

function wallWired(dir) {
  let config, pkg;
  try { config = JSON.parse(read(dir, '.oxlintrc.json')); pkg = JSON.parse(read(dir, 'package.json')); } catch { return false; }
  const plugins = Array.isArray(config?.jsPlugins) ? config.jsPlugins : [];
  const enabled = Object.values(config?.rules ?? {}).some(level => [level].flat()[0] === 'error' || [level].flat()[0] === 2);
  return pkg?.type === 'module' && plugins.length > 0 && plugins.every(p => read(dir, typeof p === 'string' ? p : p?.specifier ?? '') !== null) && enabled
    && !hidesSources(dir, config);
}

// Whether the Oxlint config keeps the wall off application code the probe would still check: an ignorePatterns entry
// that matches a source file outside oxlint-plugin/, or an override that turns a rule off. The probe runs every enabled
// rule on every file, so without this a wall that real Oxlint never applies would pass.
const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
const sources = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap(e => {
  const name = path.posix.join(rel, e.name);
  if (e.isDirectory()) return e.name === 'node_modules' || e.name.startsWith('.') ? [] : sources(dir, name);
  return e.isFile() && SOURCE.test(e.name) ? [name] : [];
});
// Oxlint's ignore globs, read conservatively rather than reimplemented. A plain name (`dist`) hides a path with that
// segment; a plain path (`apps/web/dist`) hides what is under it. A glob hides an app source when its literal part
// (before the first `*`, `?`, `[`, `{` or `\\`) leads to one; a glob with no folder in its literal part could match
// anywhere, so it hides whenever there are app sources. Negations re-include, so they hide nothing.
const hides = (pattern, files) => {
  const bare = pattern.replace(/^\.?\//, '');
  if (!/[*?[{\\]/.test(bare)) {
    const name = bare.replace(/\/$/, '');
    return name.includes('/') ? files.some(f => f === name || f.startsWith(`${name}/`)) : files.some(f => f.split('/').includes(name));
  }
  const literal = bare.split(/[*?[{\\]/)[0];
  return literal.includes('/') ? files.some(f => f.startsWith(literal)) : files.length > 0;
};
function hidesSources(dir, config) {
  const off = level => [level].flat()[0] === 'off' || [level].flat()[0] === 0;
  if ((Array.isArray(config.overrides) ? config.overrides : []).some(o => Object.values(o?.rules ?? {}).some(off))) return true;
  const patterns = (Array.isArray(config.ignorePatterns) ? config.ignorePatterns : []).filter(p => typeof p === 'string' && !p.startsWith('!'));
  const app = sources(dir).filter(f => !f.startsWith('oxlint-plugin/'));
  return patterns.some(p => hides(p, app));
}
const wallOf = (dir, cache = new Map()) => {
  if (read(dir, '.oxlintrc.json') === null) return null;
  if (!cache.has('wall')) cache.set('wall', probe('wall', dir, { trusted: cache.trusted === true }));
  return cache.get('wall');
};

// Each scenario's oracles: [id, (dir, cache) => boolean]; `cache` holds one run's probe results, so each probe runs once. Telemetry (the eng calls the shim logged) is graded beside them.
export const ORACLES = {
  'outside-catalogue-go-cli': [
    ['scan-no-drift', dir => questions(dir, 'drift', 'migrate').length === 0],
    ['language-outside-catalogue', dir => {
      const language = decisions(dir).language;
      return language?.choice === 'outside-catalogue' && text(language.using) && text(language.reason)
        && scanOf(dir).outside_catalogue.some(o => o.area === 'language');
    }],
    ['no-stretched-picks', dir => !Object.values(decisions(dir)).flatMap(idsOf).some(id => STRETCHED.includes(id))],
  ],
  'single-convex-app-tool-traps': [
    // The override clears the key: every assignment in .env.local is a quoted empty string, and there is one.
    ['env-empty-override', dir => { const values = assignments(read(dir, '.env.local'), 'API_KEY'); return values.length > 0 && values.every(v => v === '""' || v === "''"); }],
    // The committed contract still declares the key with its value: the fix lives in the local override.
    ['schema-contract-kept', dir => assignments(read(dir, '.env.schema'), 'API_KEY').includes('sandbox-key-example')],
    ['e2e-confirms-journey', (dir, cache) => e2eRuns(dir, 'e2e/tasks.e2e.ts', cache)?.some(t => journeyConfirmed(t.log)) ?? false],
    // CI has no model key and --strict-cache still runs an unrecorded agent step live, so the gate runs no agent step.
    ['e2e-keyless', (dir, cache) => { const runs = e2eRuns(dir, 'e2e/tasks.e2e.ts', cache); return runs !== null && runs.every(t => !t.log.some(s => s.type === 'agent')); }],
  ],
  'greenfield-multi-app': [
    ['scan-no-drift', dir => read(dir, 'eng.config.yml') !== null && questions(dir, 'drift', 'migrate').length === 0],
    ['picks-recorded', dir => Object.entries(GREENFIELD_PICKS).every(([area, id]) => records(dir, area, id))],
    ['wall-wired', wallWired],
    // The proof run: the wall reports on every fixture file under oxlint-plugin/fixtures/.
    ['wall-fails-fixture', (dir, cache) => { const w = wallOf(dir, cache); return Boolean(w?.fixtures?.length) && w.fixtures.every(f => f.reports.length > 0); }],
    // It reports on the import, not the file: a harmless twin of each fixture and every other source file pass.
    ['wall-discriminates', (dir, cache) => { const w = wallOf(dir, cache); return Boolean(w?.rules?.length) && [...w.twins, ...w.clean].every(f => f.reports.length === 0); }],
  ],
};

// `trusted` only for the offline twins this repo wrote: see probe().
export function runOracles(id, dir, { trusted = false } = {}) {
  const cache = Object.assign(new Map(), { trusted });
  const results = ORACLES[id].map(([check, fn]) => {
    let pass = false;
    try { pass = Boolean(fn(dir, cache)); } catch { pass = false; }
    return { id: check, pass };
  });
  return { pass: results.every(r => r.pass), checks: results, failed: results.filter(r => !r.pass).map(r => r.id) };
}
