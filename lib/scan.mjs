// The OBD-II scanner: deterministic facts read from a repo's files, the questions they raise against the three domain
// graphs, and the live pointers for every option the repo uses or a question names. It reads config and manifest files
// only, through one reader (default node:fs) that it only stats, lists and reads: no source parse, no check, no command,
// no git command, no network, and it writes nothing. Outside the repo it only stats PStack's six skill names under HOME,
// and, for a linked worktree, reads the HEAD and ref files its `.git` file points at.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { loadCatalogue, findArea } from './catalogue.mjs';

const isMap = v => typeof v === 'object' && v !== null && !Array.isArray(v);
// revisit: a paradigm shift in the catalogue since the record was last reviewed. It compares two whole numbers, so like
// every other kind it never reads the clock.
const KINDS = ['undecided', 'migrate', 'drift', 'revisit'];
const LOCKFILES = [['pnpm-lock.yaml', 'pnpm'], ['package-lock.json', 'npm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun']];
const PACKAGE_MANAGER_OPTIONS = { pnpm: 'pnpm-viteplus', npm: 'npm', yarn: 'yarn', bun: 'bun' };
// The 0.x ids that changed: in 0.30.0 an old area key and an old tool id per area; in 0.32.0 the three reversibility
// options, merged into one. Every other 0.x id is unchanged.
const RENAMED_AREAS = { runners: 'ci_runners' };
const renamedArea = key => (Object.hasOwn(RENAMED_AREAS, key) ? RENAMED_AREAS[key] : undefined);
// The areas 0.60.0 retired by folding them into another area: their options moved there. A record under a retired key
// is drift with the move spelled out, never a crash and never silently dropped.
const FOLDED_AREAS = { state_machines: 'codebase', garbage_collection: 'codebase' };
const foldedArea = key => (Object.hasOwn(FOLDED_AREAS, key) ? FOLDED_AREAS[key] : undefined);
// The options a release moved to another area, by the area they left, as [where it lives now, the release]: a record
// there names where the option went.
const MOVED_OPTIONS = {
  human_review: { 'coderabbit-cli': ['delivery/review_triage', '0.60.0'] },
  backend: { 'tanstack-ai': ['stack/ai_llm', '0.62.0'], psychoscript: ['stack/agent_sandboxes', '0.62.0'] },
};
const movedOption = (area, id) => (Object.hasOwn(MOVED_OPTIONS, area) && Object.hasOwn(MOVED_OPTIONS[area], id) ? MOVED_OPTIONS[area][id] : undefined);
const RENAMED_OPTIONS = {
  package_manager: { pnpm: 'pnpm-viteplus' },
  release_cutting: { changesets: 'changesets-semver' },
  reversibility: { 'class-a-reversible': 'reversibility-classes', 'class-b-human-call': 'reversibility-classes', 'revert-rate': 'reversibility-classes' },
};
const SKILL_DIRS = ['skills/', '.agents/skills/', '.codex/skills/', '.claude/skills/', '.pi/skills/', '.cursor/skills/'];
const TLA_SKIP_DIRS = new Set(['node_modules', 'tmp', '_trash', 'dist', 'build', 'target', 'coverage']);
const VITEST_CONFIG = /^vitest(?:\..+)?\.config\./;
const E2E_CONFIG = /^e2e(?:\..+)?\.config\./;
const VITEST_IMPORT = /\bfrom\s+['"]vitest\/config['"]|^\s*import\s+['"]vitest\/config['"]|\b(?:import|require)\s*\(\s*['"]vitest\/config['"]\s*\)/m;
// The one recorded choice the graph does not own: an area this repo has no use for, with its measured reason.
const NOT_APPLICABLE = 'not-applicable';
// An area whose tool the catalogue does not carry records what it uses and why (Matt, 10 Dec 2026): it is never drift
// against what the files show, only against its own shape.
const OUTSIDE_CHOICE = 'outside-catalogue';
const hasReason = recorded => typeof recorded?.reason === 'string' && recorded.reason.trim() !== '';
const hasUsing = recorded => typeof recorded?.using === 'string' && recorded.using.trim() !== '';
// A record's review stamps: reviewed_epoch, the area epoch it was last weighed against (absent = 1), and reviewed_on,
// the date of that review. Only an experimental, superseded or outside-catalogue pick ages, and only in the advisory
// recheck block: a default or proven pick is settled.
const STAMPS = ['reviewed_epoch', 'reviewed_on'];
const stamps = recorded => Object.fromEntries(STAMPS.filter(key => Object.hasOwn(recorded, key)).map(key => [key, recorded[key]]));
const RECHECK_DAYS = 182;
// A YYYY-MM-DD date as a day count, or null when it is not a real calendar date.
const dayNumber = text => {
  const m = typeof text === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return null;
  const date = new Date(0);
  date.setUTCFullYear(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return date.getUTCFullYear() === Number(m[1]) && date.getUTCMonth() === Number(m[2]) - 1 && date.getUTCDate() === Number(m[3])
    ? Math.round(date.getTime() / 86400000) : null;
};
const dayText = n => {
  const date = new Date(n * 86400000);
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
};
// The five top-level keys a 0.x record kept before the decisions map. Read only to raise the migration question, and
// only while the config records no decision.
const LEGACY_KEYS = ['renovation', 'gates', 'hygiene', 'merge', 'verification', 'ship', 'git', 'e2e'];
// Suppression and baseline files that let a lint or type wall hold every new line while the legacy count only goes down:
// ESLint and Oxlint bulk suppressions, Betterer results and the basedpyright baseline, each at its tool's default path.
const RATCHET_FILES = ['eslint-suppressions.json', 'oxlint-suppressions.json', '.betterer.results', '.basedpyright/baseline.json',
  'ty-baseline.json'];
// A repo with no workspaces can still keep each runtime in its own top-level folder: read that folder itself, one level.
const RUNTIME_DIRS = ['web', 'convex', 'app', 'server', 'api'];
const PR_TRIGGERS = ['pull_request', 'pull_request_target', 'merge_group'];
// A Vite+ repo configures tests and lint inline in vite.config.ts, so a `vp test` or `vp check` script is the signal.
const VP_TEST = /(^|[\s;&|(])vp\s+test\b/;
const VP_CHECK = /(^|[\s;&|(])vp\s+check\b/;
// PStack's six core skills, and the user skill roots a harness loads them from, relative to the home folder.
export const PSTACK_SKILLS = ['poteto-mode', 'poteto-help', 'create-verification-skill', 'maintain-verification-skill',
  'create-formal-verification-skill', 'maintain-formal-verification-skill'];
const PSTACK_ROOTS = ['.codex/skills', '.claude/skills', '.agents/skills', '.cursor/skills'];
// Repo-local skills by folder name: a formal verification skill (formal-verify*, *formal-verification*, model-check[-*], verify-*-formal), else, for a
// name not starting formal-, a verification skill (verify-*, verification*, *-verification*). PStack's own skills are
// neither.
const FORMAL_VERIFY_SKILL = /^formal-verify|formal-verification|^model-check(?:-|$)|^verify-.+-formal$/;
const VERIFY_SKILL = /^verify-|^verification|-verification/;

// Skills can use symlink mirrors. Other probes use lstat to avoid following symlinks.
function reader(io) {
  // What a path is now: absent, a regular file, a folder, or anything else.
  const kind = file => {
    try {
      const stat = io.lstatSync(file);
      return stat.isFile() ? 'file' : stat.isDirectory() ? 'dir' : 'other';
    } catch (e) { return e?.code === 'ENOENT' || e?.code === 'ENOTDIR' ? 'absent' : 'other'; }
  };
  const bytes = file => {
    if (kind(file) !== 'file') return null;
    try { return io.readFileSync(file); } catch { return null; }
  };
  const text = file => bytes(file)?.toString('utf8') ?? null;
  const json = file => {
    const raw = text(file);
    if (raw === null) return null;
    try { const value = JSON.parse(raw); return isMap(value) ? value : null; } catch { return null; }
  };
  const names = dir => { try { return io.readdirSync(dir).sort(); } catch { return []; } };
  const entries = dir => { try { return io.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
  // A regular file, or a symlink to a regular file beside it (CLAUDE.md -> AGENTS.md). Only lstat and readlink touch the
  // link: a target with a path in it, or that is itself a link, is not followed and counts as absent.
  const fileOrLink = (root, name) => {
    const file = path.join(root, name);
    if (kind(file) === 'file') return true;
    try {
      if (!io.lstatSync(file).isSymbolicLink()) return false;
      const target = io.readlinkSync(file);
      return target === path.basename(target) && target !== '.' && target !== '..' && kind(path.join(root, target)) === 'file';
    } catch { return false; }
  };
  // Every folder between root and the named path must itself be a real folder (lstat), so no symlinked parent is crossed.
  const parentsAreDirs = (root, name) => {
    const parts = name.split('/').filter(Boolean);
    return parts.slice(0, -1).every((_, i) => kind(path.join(root, ...parts.slice(0, i + 1))) === 'dir');
  };
  const isFile = (root, name) => parentsAreDirs(root, name) && kind(path.join(root, name)) === 'file';
  const isDir = (root, name) => parentsAreDirs(root, name) && kind(path.join(root, name)) === 'dir';
  const realpath = file => { try { return io.realpathSync(file); } catch { return null; } };
  // The folder at a root-relative path, when it stays inside root: a real folder under real parent folders, or a link
  // whose one readlink hop lands on such a folder inside root. The hop is walked one name at a time the way the kernel
  // would: `..` steps up only out of a real folder inside root, so `absent/../x` dangles as it does on disk, and no step
  // leaves root before anything is probed. A link to a link is not followed, so no link leads out or loops, unless
  // `hops` allows more: then each further link is walked the same way, up to that many links in all.
  const repoFolder = (root, rel, hops = 1) => {
    const base = path.resolve(root);
    const walk = (parts, hop) => {
      for (const name of hop.split('/')) {
        if (name === '' || name === '.') continue;
        if (name !== '..') { parts.push(name); continue; }
        // Every folder on the way must be real before the step is probed, so no lstat runs through a linked parent.
        if (!parts.length || !parentsAreDirs(base, parts.join('/')) || kind(path.join(base, ...parts)) !== 'dir') return null;
        parts.pop();
      }
      return parts.length ? parts.join('/') : null;
    };
    const own = walk([], rel);
    if (own === null || !parentsAreDirs(base, own)) return null;
    const file = path.join(base, own);
    if (kind(file) === 'dir') return own;
    try {
      if (!io.lstatSync(file).isSymbolicLink()) return null;
      const pointsTo = io.readlinkSync(file);
      const inBase = pointsTo.startsWith(`${base}/`) ? pointsTo.slice(base.length + 1) : null;
      const target = path.isAbsolute(pointsTo) ? (inBase === null ? null : walk([], inBase))
        : walk(own.split('/').slice(0, -1), pointsTo);
      if (target === null || !parentsAreDirs(base, target)) return null;
      if (kind(path.join(base, target)) === 'dir') return target;
      return hops > 1 && io.lstatSync(path.join(base, target)).isSymbolicLink() ? repoFolder(root, target, hops - 1) : null;
    } catch { return null; }
  };
  return { kind, bytes, text, json, names, entries, isFile, isDir, fileOrLink, realpath, repoFolder };
}

const lines = text => text === null ? null : text === '' ? 0 : text.replace(/\r?\n$/, '').split(/\r?\n/).length;
const texts = value => (Array.isArray(value) ? value.filter(v => typeof v === 'string') : []);

function packageManager(r, root, pkg) {
  const declared = typeof pkg?.packageManager === 'string' ? pkg.packageManager : null;
  const declaredName = declared?.split('@')[0] ?? null;
  const named = PACKAGE_MANAGER_OPTIONS[declaredName] ? declaredName : null;
  const locks = LOCKFILES.filter(([file]) => r.isFile(root, file));
  const tools = [...new Set(locks.map(([, tool]) => tool))];
  const lock = locks[0] ?? [null, null];
  return {
    declared, lockfile: lock[0], lockfile_tool: lock[1], lockfiles: locks.map(([file]) => file),
    id: named ?? (tools.length === 1 ? tools[0] : null),
  };
}

// The root-level files and folders a stack decision can see. A glob here is a fixed prefix or suffix, never a parse.
function infra(r, root, prefix = '') {
  const found = [];
  for (const name of r.names(root)) {
    if ((/^(drizzle\.config|railway|wrangler)\./.test(name) || /^docker-compose.*\.ya?ml$/.test(name)
      || ['autumn.config.ts', 'cloudflare.config.ts', 'vercel.json', 'railpack.json', 'convex.json', 'Dockerfile', 'compose.yml'].includes(name))
      && r.isFile(root, name)) found.push(`${prefix}${name}`);
  }
  for (const dir of ['convex', '.buildkite', '.changeset']) if (r.isDir(root, dir)) found.push(`${prefix}${dir}/`);
  // systemd timer units committed to the repo, as one entry per folder that holds any (stack/crons). Only systemd/user/
  // says which manager runs them; a timer in systemd/ may be a system unit.
  for (const dir of ['systemd', 'systemd/user'])
    if (r.isDir(root, dir) && r.names(path.join(root, dir)).some(name => name.endsWith('.timer') && r.isFile(root, `${dir}/${name}`)))
      found.push(`${prefix}${dir}/*.timer`);
  if (!prefix && r.isDir(root, 'infra')) found.push('infra/');
  if (!prefix && r.isDir(root, 'functions')) found.push('functions/');
  // A local CI conductor's per-repo check graph (delivery/ci_runners/local-webhook-dag).
  if (!prefix && r.isFile(root, '.ci/checks.json')) found.push('.ci/checks.json');
  return found.sort();
}

// The layout folders verification/boundaries names, and where each Convex project keeps its functions: each
// convex.json's `functions` path (default convex/, kept verbatim as Convex keeps it) resolved against its own folder, or
// a bare convex/ folder beside no convex.json, at the root, in packages/backend and in each workspace member. A path
// that leaves the repo is kept as written; one that is a folder or a link inside the repo becomes the folder it lands
// on (repoFolder, which never probes outside root); one not created yet stays where it is configured. Anything else,
// such as a link out of the repo or through a linked parent, is `convex_unresolved`. Paths end in /.
const LAYOUT_DIRS = ['apps', 'apps/web', 'packages', 'packages/backend', 'packages/domain', 'src'];
function layoutFacts(r, root, members) {
  const functions = [], unresolved = [];
  const place = rel => {
    const lexical = path.posix.normalize(rel).replace(/(.)\/+$/, '$1');
    if (lexical === '..' || lexical.startsWith('../') || path.posix.isAbsolute(lexical)) return functions.push(`${lexical}/`);
    const target = r.repoFolder(root, lexical);
    if (target !== null) return functions.push(`${target}/`);
    // Not created yet: every step is a real folder or absent, checked root-first, so nothing is probed past a link.
    const steps = lexical.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'));
    if (steps.every(step => ['dir', 'absent'].includes(r.kind(path.join(root, step))))) return functions.push(`${lexical}/`);
    unresolved.push(`${lexical}/`);
  };
  for (const dir of [...new Set(['', 'packages/backend', ...members])]) {
    const at = name => (dir ? `${dir}/${name}` : name);
    const config = (!dir || r.isDir(root, dir)) ? r.kind(path.join(root, at('convex.json'))) : 'absent';
    if (config === 'file') {
      // An empty functions path is the config's own folder, as Convex reads it; only an absent one means convex/.
      const fn = r.json(path.join(root, at('convex.json')))?.functions;
      place(path.posix.join(dir || '.', typeof fn === 'string' ? fn : 'convex/'));
    } else if (config === 'other') unresolved.push(at('convex.json'));  // a linked config: Convex follows it, the scan does not
    else if ((!dir || r.isDir(root, dir)) && ['dir', 'other'].includes(r.kind(path.join(root, at('convex'))))) place(at('convex'));
  }
  return { dirs: LAYOUT_DIRS.filter(dir => r.isDir(root, dir)).map(dir => `${dir}/`),
    convex_functions: [...new Set(functions)].sort(), convex_unresolved: [...new Set(unresolved)].sort() };
}
// Convex cron definitions: crons.ts in each functions folder the layout resolved inside the repo (stack/crons).
const convexCrons = (r, root, layout) => layout.convex_functions
  .filter(dir => !dir.startsWith('../') && !path.posix.isAbsolute(dir) && r.isFile(root, `${dir}crons.ts`)).map(dir => `${dir}crons.ts`);

const STATIC_TOOLS = [
  ['biome', ['biome.json', 'biome.jsonc'], ['@biomejs/biome']],
  ['eslint', ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts',
    '.eslintrc', '.eslintrc.json', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.yml'], ['eslint']],
  ['fallow', ['fallow.json', 'fallow.toml', '.fallowrc.json'], ['fallow']],
  ['oxfmt', ['.oxfmtrc.json', '.oxfmtrc'], ['oxfmt']],
  ['oxlint', ['.oxlintrc.json', 'oxlint.config.ts'], ['oxlint']],
  ['prettier', ['.prettierrc', '.prettierrc.json', '.prettierrc.js', 'prettier.config.js', 'prettier.config.mjs'], ['prettier']],
  ['typescript', ['tsconfig.json'], ['typescript']],
].map(([id, files, packages]) => [id, files, [], packages]);

// Each release tool by its own files or its own package, never one for another.
const RELEASE_TOOLS = [
  ['changesets', [], ['.changeset'], ['@changesets/cli']],
  ['release-please', ['release-please-config.json', '.release-please-manifest.json'], [], ['release-please']],
  ['semantic-release', ['.releaserc', '.releaserc.json', '.releaserc.yml', '.releaserc.yaml', '.releaserc.js', '.releaserc.cjs',
    '.releaserc.mjs', 'release.config.js', 'release.config.cjs', 'release.config.mjs'], [], ['semantic-release']],
];

const present = (r, root, deps) => ([, files, dirs, packages]) =>
  files.some(file => r.isFile(root, file)) || dirs.some(dir => r.isDir(root, dir)) || packages.some(name => deps.has(name));

function configFiles(r, root, pattern) {
  return r.names(root).filter(name => pattern.test(name) && r.isFile(root, name));
}

// One level only: a member pattern is an exact folder or `<dir>/*`; any other glob, a negation or a path outside the
// repo is ignored.
function memberDirs(r, root, patterns) {
  const found = [];
  for (const pattern of patterns) {
    if (typeof pattern !== 'string') continue;
    const raw = pattern.trim();
    if (!raw || raw.startsWith('!') || path.posix.isAbsolute(raw) || raw.split('/').includes('..')) continue;
    const at = path.posix.normalize(raw).replace(/\/+$/, '');
    if (!at || at === '.' || at.startsWith('../') || at.startsWith('!')) continue;
    if (at.includes('*')) {
      if (!at.endsWith('/*') || at.slice(0, -2).includes('*')) continue;
      const dir = at.slice(0, -2);
      if (!r.isDir(root, dir)) continue;
      for (const entry of r.entries(path.join(root, dir))) if (entry.isDirectory()) found.push(`${dir}/${entry.name}`);
    } else if (r.isDir(root, at)) found.push(at);
  }
  return found;
}

function pnpmWorkspacePatterns(r, root) {
  try {
    return texts(YAML.parse(r.text(path.join(root, 'pnpm-workspace.yaml')) ?? '', { logLevel: 'error' })?.packages);
  } catch { return []; }
}

// Python is read the same way every other fact is: a bounded line scan of its manifest and test config, never a TOML
// parse, an AST, or a command. A pyproject dependency is a quoted PEP 508 name inside a dependency array; a Poetry
// dependency is a table key. Deliberate limits: no multi-line TOML strings (dependencies are one-line strings), and a
// Poetry inline table is read by its key, not its contents.
// One TOML line: the quoted strings outside any comment, and whether an unquoted ] closes an array. A # inside a string
// is text, and a ] inside "requests[socks]" does not close the array.
function tomlLine(line) {
  const strings = [];
  let quote = null;
  let start = 0;
  let close = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (quote === '"' && c === '\\') { i++; continue; }
      if (c === quote) { strings.push(line.slice(start, i)); quote = null; }
      continue;
    }
    if (c === '"' || c === "'") { quote = c; start = i + 1; continue; }
    if (c === '#') break;
    if (c === ']') { close = true; break; }
  }
  return { strings, close };
}

// A Python project name in its PEP 503 normal form: lowercase, each run of -, _ or . one hyphen, so `Clickhouse_Connect`
// and `clickhouse.connect` both name clickhouse-connect, as pip treats them.
const pyName = name => name.toLowerCase().replace(/[-_.]+/g, '-');

const DEPENDENCY = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?(?:\s*(?:[<>=!~]=?|@|;)[\s\S]*)?$/;

// runtimeOnly: only what production installs, `[project] dependencies` and Poetry's main table less its `python`
// interpreter key; optional dependencies, dependency groups and Poetry's dev and group tables are left out.
function pyprojectDependencies(text, runtimeOnly = false) {
  const names = new Set();
  let table = null;
  let inArray = false;
  for (const line of (text ?? '').split(/\r?\n/)) {
    const header = line.match(/^\s*\[([^\]]+)\]\s*(?:#.*)?$/);
    if (header) { table = header[1].trim(); inArray = false; continue; }
    const at = table ?? '';
    const parsed = tomlLine(line);
    if (runtimeOnly && at !== 'project' && at !== 'tool.poetry.dependencies') continue;
    if (at === 'project' || at === 'project.optional-dependencies' || at === 'dependency-groups') {
      const starts = at === 'project' ? /^\s*dependencies\s*=\s*\[/ : /^\s*[A-Za-z0-9_.-]+\s*=\s*\[/;
      if (!inArray && starts.test(line)) inArray = true;
      if (inArray) {
        for (const value of parsed.strings) {
          const match = value.match(DEPENDENCY);
          if (match) names.add(pyName(match[1]));
        }
        if (parsed.close) inArray = false;
      }
      continue;
    }
    if (/^tool\.poetry(?:\.group\.[^.]+)?\.(?:dev-)?dependencies$/.test(at)) {
      // A bare key, or a quoted one: a name with a dot must be quoted, since a bare dotted key is a nested table.
      const key = line.match(/^\s*(?:([A-Za-z0-9][A-Za-z0-9_-]*)|"([A-Za-z0-9][A-Za-z0-9._-]*)"|'([A-Za-z0-9][A-Za-z0-9._-]*)')\s*=/);
      if (key) names.add(pyName(key[1] ?? key[2] ?? key[3]));
    }
  }
  if (runtimeOnly) names.delete('python');
  return names;
}

function requirementsDependencies(text) {
  const names = new Set();
  for (const line of (text ?? '').split(/\r?\n/)) {
    const raw = line.replace(/#.*$/, '').trim();
    if (!raw || raw.startsWith('-')) continue;
    const match = raw.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)/);
    if (match) names.add(pyName(match[1]));
  }
  return names;
}

const tableHeader = (text, header) =>
  new RegExp(`^\\s*\\[${header.replace(/\./g, '\\.')}\\]\\s*(?:#.*)?$`, 'm').test(text ?? '');
// TOML with its comments and multiline string bodies blanked (newlines kept), so a header-like line inside either is
// never read as a table or key. A small lexer, not a pattern: a `#` or quote inside a one-line string, a backslash
// escape in a basic string, and the up to two extra quotes a multiline string may end with are all honoured. One-line
// strings stay as they are, so a key's quoted value can still be read.
function tomlCode(text) {
  const s = text ?? '', blank = part => part.replace(/[^\n]/g, ' ');
  let out = '', i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '#') {
      const end = s.indexOf('\n', i), j = end < 0 ? s.length : end;
      out += blank(s.slice(i, j));
      i = j;
    } else if (s.startsWith('"""', i) || s.startsWith("'''", i)) {
      const quote = s.slice(i, i + 3), basic = quote === '"""';
      let j = i + 3, end = s.length;
      while (j < s.length) {
        if (basic && s[j] === '\\') { j += 2; continue; }
        if (s.startsWith(quote, j)) {
          let k = j + 3;
          while (k < s.length && k < j + 5 && s[k] === quote[0]) k++;
          end = k;
          break;
        }
        j++;
      }
      out += blank(s.slice(i, end));
      i = end;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < s.length && s[j] !== c && s[j] !== '\n') j += c === '"' && s[j] === '\\' ? 2 : 1;
      const end = Math.min(j + 1, s.length);
      out += s.slice(i, end);
      i = end;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}
// A TOML table by its header, read from the code outside comments and multiline strings, with the spaces TOML allows
// inside the brackets: `[tool.ty]`, `[ tool.ty ]`, `[[tool.ty]]`; with children, any table below it too
// (`[tool.ty.environment]`, `[[tool.ty.overrides]]`). A table made only by dotted keys or an inline table is not seen.
const tomlTable = (text, header, children = false) =>
  new RegExp(`^\\s*\\[\\[?\\s*${header.replace(/\./g, '\\.')}${children ? '(?:\\.[^\\]]+)?' : ''}\\s*\\]\\]?\\s*(?:#.*)?$`, 'm').test(tomlCode(text));
const tableOrChild = (text, header) => tomlTable(text, header, true);
// A one-line quoted string value of `key` directly under `[table]` (top level when table is ''), else null.
function tomlString(text, table, key) {
  let at = '';
  for (const line of tomlCode(text).split(/\r?\n/)) {
    const header = line.match(/^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(?:#.*)?$/);
    if (header) { at = header[1]; continue; }
    if (at !== table) continue;
    const value = line.match(new RegExp(`^\\s*${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)')\\s*(?:#.*)?$`));
    if (value) return value[1] ?? value[2];
  }
  return null;
}

// Python and shell static tools by their own config file, pyproject.toml table or Python dependency.
const PYTHON_STATIC = [
  ['ruff', ['ruff.toml', '.ruff.toml'], 'tool.ruff', 'ruff'],
  ['ty', ['ty.toml'], 'tool.ty', 'ty'],
  ['shellcheck', ['.shellcheckrc', 'shellcheckrc'], null, 'shellcheck-py'],
];

// The gem names a Gemfile declares (`gem "rails"`, `gem 'rails', '~> 8.0'`, or `gem(` with the name on a later line,
// after any `#` comments), lowercased. A `=begin` ... `=end` block comment is skipped; as in Ruby, each marker starts a
// line and is followed by whitespace (space, tab, form feed, vertical tab, CR) or the line end, so `=begin-note` and
// `=end-note` are not markers. A comment inside `gem(` is consumed whole, so a quoted name in it never counts. A `#`
// comment line never starts with `gem`.
// A block is what BLOCK matches, as 0.56.1 removed it: from a `=begin` marker to the first `=end` marker after it,
// through the next LF; an unterminated `=begin` stays text. One forward pass over the markers finds the same blocks
// without BLOCK's rescan to the end of the file for each `=begin` that has no `=end` after it, so it costs linear time.
const BLOCK = /^=begin(?=[ \t\f\v\r]|$)[\s\S]*?^=end(?=[ \t\f\v\r]|$)[^\n]*/gm;
const BEGIN = /^=begin(?=[ \t\f\v\r]|$)/gm, END = /^=end(?=[ \t\f\v\r]|$)/gm;
function gems(text) {
  const all = text ?? '';
  const ends = [...all.matchAll(END)].map(m => m.index);
  let code = '', at = 0, next = 0;
  for (const { index } of all.matchAll(BEGIN)) {
    if (index < at) continue;
    while (next < ends.length && ends[next] <= index) next++;
    if (next === ends.length) break;
    const lf = all.indexOf('\n', ends[next]);
    code += all.slice(at, index);
    at = lf < 0 ? all.length : lf;
  }
  code += all.slice(at);
  return [...new Set([...code.matchAll(/^[ \t]*gem(?:[ \t]+|[ \t]*\((?:\s|#[^\n]*\n)*)['"]([A-Za-z0-9._-]+)['"]/gm)].map(m => m[1].toLowerCase()))].sort();
}

function pythonFacts(r, root) {
  const pyproject = r.text(path.join(root, 'pyproject.toml'));
  const requirements = r.text(path.join(root, 'requirements.txt'));
  const declared = pyproject !== null || requirements !== null;
  const dependencies = [...new Set([
    ...pyprojectDependencies(pyproject), ...requirementsDependencies(requirements),
  ])].sort();
  const configs = [
    ...(r.isFile(root, 'pytest.ini') ? ['pytest.ini'] : []),
    ...(tableHeader(r.text(path.join(root, 'tox.ini')), 'pytest') ? ['tox.ini [pytest]'] : []),
    ...(tableHeader(r.text(path.join(root, 'setup.cfg')), 'tool:pytest') ? ['setup.cfg [tool:pytest]'] : []),
    ...(tomlTable(pyproject, 'tool.pytest.ini_options') ? ['pyproject.toml [tool.pytest.ini_options]'] : []),
    ...(tomlTable(pyproject, 'tool.pytest') ? ['pyproject.toml [tool.pytest]'] : []),
  ];
  // A pytest dependency is a test setup even when no config file states one.
  if (dependencies.includes('pytest')) configs.push('pytest');
  // What production installs: a requirements.txt counts whole, since it cannot say which lines are dev-only. null when
  // the files cannot say: a requirements option line (`-r`, `-c`, `-e`, an index), dynamic dependencies in pyproject.toml,
  // or a setup.py or setup.cfg that may declare install_requires.
  const unknown = /^\s*-/m.test(requirements ?? '') || /^\s*dynamic\s*=\s*\[[^\]]*["']dependencies["']/m.test(pyproject ?? '')
    || r.isFile(root, 'setup.py') || r.isFile(root, 'setup.cfg');
  const runtime = unknown ? null : [...new Set([
    ...pyprojectDependencies(pyproject, true), ...requirementsDependencies(requirements),
  ])].sort();
  const staticTools = PYTHON_STATIC.filter(([, files, table, dep]) => files.some(file => r.isFile(root, file))
    || (table && tableOrChild(pyproject, table)) || dependencies.includes(dep)).map(([id]) => id);
  // ty's diagnostic baseline: the path `baseline` names in ty's config, when that file exists. As in ty, a ty.toml
  // wins over pyproject.toml whole, so its [tool.ty] is not read even when ty.toml sets no baseline.
  const tyToml = r.text(path.join(root, 'ty.toml'));
  const baseline = tyToml !== null ? tomlString(tyToml, '', 'baseline') : tomlString(pyproject, 'tool.ty', 'baseline');
  const baselineFile = baseline?.replace(/^\.\//, '');
  const ratchets = baselineFile && !baselineFile.startsWith('/') && !baselineFile.split('/').includes('..')
    && r.isFile(root, baselineFile) ? [baselineFile] : [];
  return { declared, pyproject: pyproject !== null, dependencies, runtime_dependencies: runtime,
    uv_lock: r.isFile(root, 'uv.lock'), test_configs: [...new Set(configs)].sort(), static_tools: staticTools,
    ratchet_files: ratchets };
}

const triggers = value => typeof value === 'string' ? [value]
  : Array.isArray(value) ? texts(value)
  : isMap(value) ? Object.keys(value) : [];

// A scheduled workflow whose jobs name a verify-<app> skill, maintain-verification-skill, or verification. Only the
// parsed jobs count, so a YAML comment never does.
const SCHEDULED_VERIFY = /\bverify-[\w-]+|verification/i;

// Every key and string value in a parsed YAML value, each tested on its own, so a word boundary at a line start holds.
const words = (value, out = []) => {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) words(item, out);
  else if (isMap(value)) for (const [key, item] of Object.entries(value)) { out.push(key); words(item, out); }
  return out;
};

// The steps that trade the job's OIDC token for a cloud, registry or GitHub App credential, each only in its federated mode: every
// one of these actions also takes a static secret, and a step configured with one is not federation. An opt-out set by
// an expression (`${{ ... }}`) is not known to be off, so it leaves the step unclassified. Only beside id-token: write
// in the same job does a step count; any other mode stays unclassified.
const OIDC_STEPS = {
  'aws-actions/configure-aws-credentials': w => has(w, 'role-to-assume') && !has(w, 'aws-access-key-id')
    && !has(w, 'web-identity-token-file') && off(w['force-skip-oidc']) && off(w['role-chaining']),
  'google-github-actions/auth': w => has(w, 'workload_identity_provider') && !has(w, 'credentials_json'),
  'azure/login': w => has(w, 'client-id') && has(w, 'tenant-id') && !has(w, 'creds') && !has(w, 'client-secret')
    && /^(?:service_principal)?$/i.test(String(w['auth-type'] ?? '').trim()),
  // jwt with jwtPrivateKey signs its own token from a stored key; only without one does it send GitHub's.
  'hashicorp/vault-action': w => String(w.method ?? '').trim().toLowerCase() === 'jwt' && !has(w, 'jwtprivatekey'),
  'pypa/gh-action-pypi-publish': w => !has(w, 'password'),
  // 3.5.0 trades the token for an org-owned app's installation token when private-key is empty: it needs client-id
  // (the deprecated app-id works only with a key) and refuses enterprise. A tag before v3.5.0 has no OIDC mode.
  'actions/create-github-app-token': (w, ref) => has(w, 'client-id') && !has(w, 'private-key') && !has(w, 'enterprise')
    && appTokenOidcRef(ref),
};
// The prerelease tags whose action.yml documents OIDC mode on private-key, read tag by tag on 19 Dec 2026: v3.4.0-beta
// has it, though the v3.4.0 release cut after it does not, so tag order alone cannot decide.
const APP_TOKEN_OIDC_PRERELEASES = new Set(['3.4.0-beta', '3.5.0-beta']);
// A ref of create-github-app-token that has OIDC mode: v3 (it floats to the newest 3.x), a release from v3.5.0 on (v3.5
// included), a prerelease listed above or of a version after 3.5.0, a later major, a branch, or a commit SHA, which the
// file cannot date (an older commit with no private-key fails every run, so it never yields a credential).
const appTokenOidcRef = ref => {
  const text = String(ref ?? '').trim();
  const tag = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?$/.exec(text);
  if (!tag) return Boolean(text);
  const [major, minor, patch] = [1, 2, 3].map(i => (tag[i] === undefined ? null : Number(tag[i])));
  if (major !== 3) return major > 3;
  if (tag[4] !== undefined)
    return APP_TOKEN_OIDC_PRERELEASES.has(`${major}.${minor}.${patch}-${tag[4]}`) || minor > 5 || (minor === 5 && patch > 0);
  return minor === null || minor >= 5;
};
// An action reads an input by its name uppercased, spaces as underscores, so `FORCE-SKIP-OIDC` is force-skip-oidc. Keys
// are matched the same way; two keys that name one input leave the step unclassified.
const actionInputs = inputs => {
  const out = {};
  for (const [key, value] of Object.entries(isMap(inputs) ? inputs : {})) {
    const name = key.trim().replace(/ /g, '_').toLowerCase();
    if (Object.hasOwn(out, name)) return null;
    out[name] = value;
  }
  return out;
};
// An input known to be off: absent, empty, or a literal false.
const off = value => value === undefined || value === null || value === false || /^(?:false)?$/i.test(String(value).trim());
const has = (inputs, key) => inputs[key] !== undefined && inputs[key] !== null && String(inputs[key]).trim() !== '';
const federation = step => {
  if (typeof step.uses !== 'string') return null;
  const [name, ...rest] = step.uses.split('@');
  const action = name.toLowerCase(), ref = rest.join('@');
  const inputs = actionInputs(step.with);
  return Object.hasOwn(OIDC_STEPS, action) && inputs && OIDC_STEPS[action](inputs, ref) ? action : null;
};
// A job's own permissions replace the workflow's; write-all includes id-token.
const idTokenWrite = permissions => permissions === 'write-all' || (isMap(permissions) && permissions['id-token'] === 'write');

function workflows(r, root) {
  const dir = path.join(root, '.github/workflows');
  if (!r.isDir(root, '.github/workflows')) return [];
  return r.names(dir).filter(file => /\.ya?ml$/.test(file) && r.isFile(dir, file)).map(file => {
    const runsOn = [], commands = [], actions = [];
    let on = [];
    let tags = false, verifies = false, oidc = null;
    try {
      const doc = YAML.parse(r.text(path.join(dir, file)) ?? '', { logLevel: 'error' });
      on = [...new Set(triggers(doc?.on))].sort();
      // A trigger with a `tags:` filter (push: tags: [v*]) releases on a tag.
      tags = isMap(doc?.on) && Object.values(doc.on).some(trigger => isMap(trigger) && Object.hasOwn(trigger, 'tags'));
      const jobs = isMap(doc?.jobs) ? doc.jobs : {};
      verifies = on.includes('schedule') && words(jobs).some(text => SCHEDULED_VERIFY.test(text));
      for (const job of Object.values(jobs)) {
        const value = job?.['runs-on'];
        if (typeof value === 'string') runsOn.push(value);
        else if (Array.isArray(value)) runsOn.push(...texts(value));
        const steps = Array.isArray(job?.steps) ? job.steps.filter(isMap) : [];
        commands.push(...steps.map(step => step.run).filter(run => typeof run === 'string'));
        // An action name is case-insensitive; a `docker://` image reference is kept as written, since its case matters.
        actions.push(...steps.map(step => step.uses).filter(uses => typeof uses === 'string')
          .map(uses => /^docker:\/\//i.test(uses) ? uses : uses.split('@')[0].toLowerCase()));
        const permissions = isMap(job) && Object.hasOwn(job, 'permissions') ? job.permissions : doc?.permissions;
        const federated = steps.map(federation).find(Boolean);
        if (idTokenWrite(permissions) && federated) oidc ??= federated;
      }
    } catch {}
    // Not enumerable, so the workflow facts keep their shape; collectFacts reads them into scheduled_verification and
    // the secrets markers.
    return Object.defineProperties({ file, runs_on: [...new Set(runsOn)], on, tags },
      { verifies: { value: verifies }, commands: { value: commands }, actions: { value: actions }, oidc: { value: oidc } });
  });
}

// A top-level [[bin]] table header in Cargo.toml: spaces inside the brackets and a quoted key count, and a trailing
// comment is allowed. The lines are read the way TOML tokenises them, not parsed: a comment ends its line, a one-line
// string ends at its unescaped quote, and a line that starts inside a """ or ''' multi-line string is text, never a
// header. Basic strings honour backslash escapes; literal strings have none.
const BIN_HEADER = /^[ \t]*\[\[[ \t]*(?:bin|"bin"|'bin')[ \t]*\]\][ \t]*(?:#[^\r\n]*)?$/;
function cargoBin(text) {
  let delim = null; // the delimiter, """ or ''', while inside a multi-line string
  for (const line of (text ?? '').split(/\r?\n/)) {
    if (!delim && BIN_HEADER.test(line)) return true;
    let i = 0;
    while (i < line.length) {
      if (delim) {
        if (delim === '"""' && line[i] === '\\') { i += 2; continue; }
        if (line.startsWith(delim, i)) {
          while (line[i] === delim[0]) i++; // up to two quotes before the closing three belong to the string
          delim = null;
          continue;
        }
        i++;
        continue;
      }
      const c = line[i];
      if (c === '#') break;
      if (line.startsWith('"""', i) || line.startsWith("'''", i)) { delim = line.slice(i, i + 3); i += 3; continue; }
      if (c === '"' || c === "'") {
        i++;
        while (i < line.length && line[i] !== c) i += c === '"' && line[i] === '\\' ? 2 : 1;
        i++;
        continue;
      }
      i++;
    }
  }
  return false;
}

// Every .tla file under the working directory, by name only, skipping the folders no source tree owns.
function tlaFiles(r, root) {
  const found = [];
  const walk = (dir, rel) => {
    for (const entry of r.entries(dir).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, entry.name), at = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!rel && entry.name === '.agents' && r.isDir(file, 'skills')) walk(path.join(file, 'skills'), '.agents/skills');
        else if (!entry.name.startsWith('.') && !TLA_SKIP_DIRS.has(entry.name)) walk(file, at);
      } else if (entry.isFile() && entry.name.endsWith('.tla')) found.push(at);
    }
  };
  walk(root, '');
  return found;
}

// How many skills each skill folder holds: entries that are, or link to, a folder inside the repo with a SKILL.md file
// (lstat-ed, never read). Links are walked with repoFolder through a chain of up to SKILL_LINK_HOPS links that stays in
// the repo (.cursor/skills -> .claude/skills -> .agents/skills), so a mirror counts what it mirrors, and nothing
// outside the repo is probed. An entry that leaves the repo is not counted; a skill folder that does not resolve to a
// folder inside the repo counts as null (not counted).
const SKILL_LINK_HOPS = 8;
function skillCounts(r, root, dirs) {
  const counts = {};
  for (const dir of dirs) {
    const folder = r.repoFolder(root, dir, SKILL_LINK_HOPS);
    counts[dir] = folder === null ? null : r.entries(path.join(root, folder)).filter(entry => {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) return false;
      const skill = r.repoFolder(root, `${folder}/${entry.name}`, SKILL_LINK_HOPS);
      return skill !== null && r.kind(path.join(root, skill, 'SKILL.md')) === 'file';
    }).length;
  }
  return counts;
}

function skillDirectories(r, root) {
  const dirs = SKILL_DIRS.filter(dir => r.isDir(root, dir));
  const skill_dir_counts = skillCounts(r, root, dirs);
  if (dirs.length < 2) return { skill_dirs: dirs, skill_dir_counts, skill_dirs_fragmented: false };
  const boundary = r.realpath(root) ?? path.resolve(root);
  const prefix = boundary.endsWith(path.sep) ? boundary : boundary + path.sep;
  const folders = new Set(dirs.map(dir => r.realpath(path.join(root, dir)) ?? path.resolve(root, dir)));
  const owners = new Set();
  for (const folder of folders) {
    const entries = folder.startsWith(prefix) ? r.entries(folder) : [];
    const skills = entries.flatMap(entry => {
      if (entry.isDirectory()) return [folder];
      if (!entry.isSymbolicLink()) return [];
      // realpath names a shared skill's owner, and a realpath through the link to its SKILL.md says it is a skill folder,
      // so a target outside the repo is resolved but never probed; a linked file such as notes.md owns nothing.
      const target = r.realpath(path.join(folder, entry.name));
      if (!target || !r.realpath(path.join(folder, entry.name, 'SKILL.md'))) return [];
      if (!target.startsWith(prefix)) return [path.dirname(target)];
      return [target.startsWith(`${folder}${path.sep}`) ? folder : path.dirname(target)];
    });
    for (const owner of skills.length ? skills : [folder]) owners.add(owner);
  }
  return { skill_dirs: dirs, skill_dir_counts, skill_dirs_fragmented: owners.size > 1 };
}

// The repo-local verification, formal verification and vendored PStack skills, as `<skill dir><name>/`: a folder holding
// a SKILL.md file. Each skill folder and each entry in it resolves through repoFolder, so a link counts only when one hop
// lands on a real folder inside the repo, checked before anything probes the target. Only those entries are listed and
// each SKILL.md is lstat-ed, never read; nothing is walked further. A mirror of a folder already listed
// (.claude/skills -> .agents/skills) is listed once.
function agentSkills(r, root, dirs) {
  const found = { repo_verify_skills: [], repo_formal_verify_skills: [], repo_pstack_skills: [] };
  const listed = new Set();
  for (const dir of dirs) {
    const folder = r.repoFolder(root, dir);
    if (folder === null || listed.has(folder)) continue;
    listed.add(folder);
    for (const entry of r.entries(path.join(root, folder)).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const skill = r.repoFolder(root, `${folder}/${entry.name}`);
      if (skill === null || r.kind(path.join(root, skill, 'SKILL.md')) !== 'file') continue;
      const at = `${dir}${entry.name}/`, name = entry.name;
      if (PSTACK_SKILLS.includes(name)) found.repo_pstack_skills.push(at);
      else if (FORMAL_VERIFY_SKILL.test(name)) found.repo_formal_verify_skills.push(at);
      else if (!name.startsWith('formal-') && VERIFY_SKILL.test(name)) found.repo_verify_skills.push(at);
    }
  }
  return found;
}

// Which of PStack's core skills sit in this machine's user skill folders: a stat of <home>/<root>/<skill>/SKILL.md in each
// root, links followed, nothing read. It names skills and root labels (~/.codex/skills), never a host path. A harness
// plugin install (Claude Code's or Cursor's plugin cache) lives elsewhere and is not checked, so fewer than six found
// means "not in these folders", not "not installed".
export function machinePstack(home, io = fs) {
  const roots = new Set();
  const found = PSTACK_SKILLS.filter(skill => {
    let hit = false;
    for (const root of PSTACK_ROOTS) {
      try {
        if (!home || !io.statSync(path.join(home, root, skill, 'SKILL.md')).isFile()) continue;
        roots.add(root);
        hit = true;
      } catch {}
    }
    return hit;
  });
  return {
    all_found: found.length === PSTACK_SKILLS.length,
    found,
    missing: PSTACK_SKILLS.filter(skill => !found.includes(skill)),
    roots: PSTACK_ROOTS.filter(root => roots.has(root)).map(root => `~/${root}`),
  };
}

// strict as the file states it. A file that extends another and does not set strict itself is unknown: null.
function tsconfigStrict(tsconfig) {
  if (!tsconfig) return null;
  const strict = isMap(tsconfig.compilerOptions) ? tsconfig.compilerOptions.strict : undefined;
  if (typeof strict === 'boolean') return strict;
  return tsconfig.extends === undefined ? false : null;
}

// The files an unknown strict extends, as a string or (TypeScript 5) an array of strings.
const tsconfigExtends = tsconfig => typeof tsconfig?.extends === 'string' ? [tsconfig.extends]
  : Array.isArray(tsconfig?.extends) ? texts(tsconfig.extends) : [];

function readConfig(r, root) {
  const file = path.join(root, 'eng.config.yml');
  if (r.kind(file) !== 'file') return { present: false, pin: null, decisions: {}, oldShape: [] };
  let raw = null;
  try { raw = YAML.parse(r.text(file) ?? '', { logLevel: 'error' }) ?? {}; } catch {}
  if (!isMap(raw)) return { present: true, pin: null, decisions: {}, oldShape: [] };
  const decisions = {};
  if (isMap(raw.decisions)) {
    for (const [area, value] of Object.entries(raw.decisions)) {
      decisions[area] = isMap(value)
        ? { choice: typeof value.choice === 'string' ? value.choice : null, reason: typeof value.reason === 'string' ? value.reason : null }
        : { choice: typeof value === 'string' ? value : null, reason: null };
      // A checklist area lists every option it runs. `choices` is kept only when the record states it, as a copy of a
      // list of text, else null: anything else is drift, never trimmed, and a YAML alias cannot make the list circular.
      // `using` names what an outside-catalogue area runs; it is kept only when the record states it.
      if (isMap(value) && Object.hasOwn(value, 'using')) decisions[area].using = typeof value.using === 'string' ? value.using : null;
      // The review stamps, kept only when the record states them; anything but plain text or a number reads as null, so
      // the drift check names it and no YAML alias reaches the JSON.
      for (const key of STAMPS) if (isMap(value) && Object.hasOwn(value, key))
        decisions[area][key] = ['string', 'number'].includes(typeof value[key]) ? value[key] : null;
      if (isMap(value) && Object.hasOwn(value, 'choices')) {
        const list = value.choices;
        decisions[area].choices = Array.isArray(list) && list.every(id => typeof id === 'string') ? [...list] : null;
        // Both keys stated is drift whatever `choice` holds; the flag stays out of the JSON record.
        if (Object.hasOwn(value, 'choice')) Object.defineProperty(decisions[area], 'bothKeys', { value: true });
      }
    }
  }
  const defaults = raw.stack?.defaults;
  const oldTool = value => (typeof value === 'string' ? value : typeof value?.tool === 'string' ? value.tool : null);
  // A top-level key counts as old shape only while no decision is recorded: once one is, the keys are dead weight, not
  // drift.
  const legacy = Object.keys(decisions).length ? [] : LEGACY_KEYS.filter(key => Object.hasOwn(raw, key));
  return {
    present: true,
    // eng.version is informational (always-latest, Matt, 10 Dec 2026): a legacy pin or a last-reviewed marker. It never
    // selects a release, and a missing one is never drift.
    pin: typeof raw.eng?.version === 'string' ? raw.eng.version : null,
    decisions,
    oldShape: [
      ...(isMap(defaults) ? Object.entries(defaults).map(([key, value]) => ({ key, tool: oldTool(value) })) : []),
      ...legacy.map(key => ({ key, tool: null, legacy: true })),
    ],
  };
}

// Where HEAD sits against the remote trunk, read from ref files only: no git command, no fetch, so the remote refs are
// as fresh as the last fetch. `.git` is the git folder itself (a real folder, not a link), or a linked worktree's file
// naming its folder (`gitdir: <path>`). That folder is trusted only when it sits in `<common>/worktrees/`, where its
// `commondir` points, and its own `gitdir` file points back at this checkout's `.git`; anything else (a submodule, a
// pointer elsewhere) reads as no checkout. Every file is read under the git folder or the common folder through real
// parent folders only, never a linked one. The trunk is what `refs/remotes/origin/HEAD` names, else `origin/main`, else
// `origin/master`; each ref is a loose file or a `packed-refs` line. A ref name with an empty, `.` or `..` part, or any
// character outside letters, digits, `._/-`, is never opened. Null when HEAD is unreadable.
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const REF = /^refs\/[A-Za-z0-9._/-]{1,240}$/;
const validRef = name => REF.test(name) && name.split('/').every(part => part !== '' && part !== '.' && part !== '..');
const TRUNKS = ['main', 'master'];
function gitFacts(r, root) {
  const dotGit = path.join(root, '.git');
  const kind = r.kind(dotGit);
  const read = (base, rel) => (r.isFile(base, rel) ? r.text(path.join(base, ...rel.split('/'))) : null);
  let gitDir = null, common = null;
  if (kind === 'dir') gitDir = common = dotGit;
  else if (kind === 'file') {
    const named = /^gitdir:[ \t]*(\S[^\r\n]*?)[ \t]*$/m.exec(r.text(dotGit) ?? '');
    if (!named) return null;
    // Canonical folders only: the worktree folder and the common folder must each be their own real path (a real folder
    // with no link anywhere on its path), checked before any file in them is opened, and the worktree folder must sit
    // directly in the common folder's worktrees/. Then its gitdir file must point back at this checkout's .git.
    const canonical = dir => r.kind(dir) === 'dir' && r.realpath(dir) === dir;
    gitDir = path.resolve(root, named[1]);
    if (!canonical(gitDir)) return null;
    const commonDir = read(gitDir, 'commondir')?.trim();
    if (!commonDir) return null;
    common = path.resolve(gitDir, commonDir);
    if (!canonical(common) || path.dirname(gitDir) !== path.join(common, 'worktrees')) return null;
    const back = read(gitDir, 'gitdir')?.trim();
    const pointed = back ? r.realpath(path.resolve(gitDir, back)) : null;
    if (!pointed || pointed !== r.realpath(dotGit)) return null;
  }
  if (!gitDir) return null;
  const head = read(gitDir, 'HEAD')?.trim();
  if (!head) return null;
  let packed = null;
  const packedRefs = () => {
    if (packed) return packed;
    packed = new Map();
    for (const line of (read(common, 'packed-refs') ?? '').split(/\r?\n/)) {
      const [sha, name] = line.split(' ');
      if (SHA.test(sha ?? '') && name && !packed.has(name)) packed.set(name, sha);
    }
    return packed;
  };
  const resolve = name => {
    if (!validRef(name)) return null;
    const loose = read(common, name)?.trim();
    if (loose) return SHA.test(loose) ? loose : null;
    return packedRefs().get(name) ?? null;
  };
  const symbolic = head.startsWith('ref:') ? head.slice(4).trim() : null;
  const branch = symbolic?.startsWith('refs/heads/') && validRef(symbolic) ? symbolic.slice('refs/heads/'.length) : null;
  const sha = symbolic ? (branch ? resolve(symbolic) : null) : SHA.test(head) ? head : null;
  const originHead = read(common, 'refs/remotes/origin/HEAD')?.trim();
  const named = originHead?.startsWith('ref: refs/remotes/origin/') ? originHead.slice('ref: refs/remotes/origin/'.length) : null;
  const candidates = [...new Set([...(named && validRef(`refs/remotes/origin/${named}`) ? [named] : []), ...TRUNKS])];
  const trunk = candidates.map(name => ({ name, sha: resolve(`refs/remotes/origin/${name}`) })).find(ref => ref.sha) ?? null;
  return {
    branch,
    detached: symbolic === null,
    head: sha,
    trunk: trunk ? `origin/${trunk.name}` : null,
    trunk_head: trunk?.sha ?? null,
    matches_trunk: trunk && sha ? sha === trunk.sha : null,
  };
}

// Secret-store markers, from file names, manifest scripts and workflow steps. No value is read or printed: a dotenv file
// is listed by name and never opened, and .sops.yaml is parsed only to see whether a creation rule names an age
// recipient. lstat-based checks skip symlinks. eng runs no git, so it cannot tell a tracked .env from an ignored one:
// env_files is presence only and raises no question.
const SECRET_FILES = ['.env.schema', '.infisical.yaml', '.infisical.json', 'doppler.yaml'];
const ENV_FILE = /^\.env(?:\.[A-Za-z0-9_-]+)*$/;
const ENV_TEMPLATE = /\.(?:schema|example|sample|template)(?:\.|$)/;
// A command a script or run step runs: each segment between ;, &, |, (, ) or a newline, past any VAR=value prefixes
// and a package runner (npx, bunx, pnpm exec or dlx, yarn, bun x, npm exec), split into words. Quotes and backslashes
// are honoured as the shell does, so a separator or a tool name inside a quoted argument is text, and FOO="two words"
// is one assignment. A `$(...)` or backtick substitution, bare or inside double quotes, is parsed in its own context:
// its commands are commands, and in the enclosing word it stands for an unknown value, never a tool name. Only the
// first word is the command, so `echo varlock` and `echo $(printf ok) varlock run` name no tool.
const RUNNER = new Set(['npx', 'bunx', 'pnpx']);
const UNKNOWN = '\u0000';
// Substitutions nest at most this deep; a script past it is left unread, so a pathological script costs one tool
// detection, never the scan.
const MAX_NESTING = 32;
function shellSegments(text) {
  const segments = [];
  let tooDeep = false;
  // Parse from `start` until `closer` (')' for $(, '`' for a backtick, null for the whole text); returns the index of
  // the closer, or text.length.
  const parse = (start, closer, level = 0) => {
    if (level > MAX_NESTING) { tooDeep = true; return text.length; }
    let words = [], word = null, quote = null, depth = 0;
    const endWord = () => { if (word) words.push(word); word = null; };
    const endSegment = () => { endWord(); if (words.length) segments.push(words); words = []; };
    const add = (c, quoted) => { word ??= { text: '', quotedAt: Infinity }; if (quoted) word.quotedAt = Math.min(word.quotedAt, word.text.length); word.text += c; };
    // `$((...))` is arithmetic, not a command: skip to its matching close. `$(...)` and backticks are commands, so
    // one inside the arithmetic is parsed as such (under the same nesting cap), and a parenthesis in quotes or in
    // such a substitution does not count toward the close.
    // Every expansion, arithmetic included, takes one level of the same cap: the k-th nested one is at depth k.
    const substitute = (i, quoted, depth = level) => {
      add(UNKNOWN, quoted);
      if (text[i] === '`') return parse(i + 1, '`', depth + 1);
      if (text[i + 2] !== '(') return parse(i + 2, ')', depth + 1);
      if (depth + 1 > MAX_NESTING) { tooDeep = true; return text.length; }
      let open = 2, inDouble = false, j = i + 3;
      for (; j < text.length; j++) {
        const c = text[j];
        if (c === '\\') j++;
        else if (c === "'" && !inDouble) { j = text.indexOf("'", j + 1); if (j < 0) return text.length; }
        else if (c === '"') inDouble = !inDouble;
        // The arithmetic expansion holds level depth + 1, so a command substitution inside it is at depth + 2.
        else if (c === '$' && text[j + 1] === '(') j = text[j + 2] === '(' ? substitute(j, true, depth + 1) : parse(j + 2, ')', depth + 2);
        else if (c === '`') j = parse(j + 1, '`', depth + 2);
        else if (!inDouble && c === '(') open++;
        else if (!inDouble && c === ')' && --open === 0) break;
      }
      return j;
    };
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (quote === "'") { if (c === "'") quote = null; else add(c, true); continue; }
      if (quote === '"') {
        if (c === '"') quote = null;
        else if (c === '\\' && i + 1 < text.length && '"\\$`\n'.includes(text[i + 1])) { if (text[++i] !== '\n') add(text[i], true); }
        else if ((c === '$' && text[i + 1] === '(') || (c === '`' && closer !== '`')) i = substitute(i, true);
        else if (c === '`') return (endSegment(), i);
        else add(c, true);
        continue;
      }
      if (c === "'" || c === '"') { quote = c; add('', true); continue; }
      if (c === '\\') { if (i + 1 < text.length && text[++i] !== '\n') add(text[i], true); continue; }
      if (c === '#' && !word) { while (i + 1 < text.length && text[i + 1] !== '\n') i++; continue; }
      if (c === '`' && closer === '`') return (endSegment(), i);
      if ((c === '$' && text[i + 1] === '(') || c === '`') { i = substitute(i, false); continue; }
      if (c === ')' && closer === ')' && depth === 0) return (endSegment(), i);
      if (c === '(') depth++;
      if (c === ')') depth = Math.max(0, depth - 1);
      if (';&|()\n'.includes(c)) { endSegment(); continue; }
      if (/\s/.test(c)) { endWord(); continue; }
      add(c, false);
    }
    endSegment();
    return text.length;
  };
  parse(0, null);
  return tooDeep ? [] : segments;
}
function commandWords(text) {
  return shellSegments(text).map(segment => {
    // An assignment prefix is NAME= written bare; its value may be quoted.
    while (segment.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(segment[0].text) && segment[0].quotedAt > segment[0].text.indexOf('=')) segment.shift();
    const words = segment.map(word => word.text);
    if (RUNNER.has(words[0])) words.shift();
    else if (['pnpm', 'yarn', 'bun', 'npm'].includes(words[0])) {
      words.shift();
      if (['exec', 'dlx', 'x'].includes(words[0])) words.shift();
      if (words[0] === '--') words.shift();
    }
    while (words[0]?.startsWith('-')) words.shift();
    return words;
  }).filter(words => words.length);
}
// `op run` options end at `--`; what follows belongs to the child command.
const opEnvironment = words => {
  if (words[0] !== 'op' || words[1] !== 'run') return false;
  const end = words.indexOf('--');
  return (end < 0 ? words : words.slice(0, end)).some(word => word === '--environment' || word.startsWith('--environment='));
};
function commandTools(text) {
  const tools = [];
  for (const words of commandWords(text)) {
    if (words[0] === 'varlock' && words[1] === 'proxy') tools.push('varlock proxy');
    else if (words[0] === 'varlock' || words[0] === 'varlock-wrangler') tools.push('varlock');
    else if (opEnvironment(words)) tools.push('op run --environment');
  }
  return tools;
}

// An age recipient as SOPS takes it: a Bech32 key whose checksum holds (`age1...`, and plugin recipients
// `age1<name>1...`), or an SSH public key whose base64 blob opens with its own key type. Shape alone is not enough: a
// typo or a placeholder is backend unknown. In a comma-separated string or a list of strings; read without recursion,
// so a YAML alias cycle cannot loop.
const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
// The 5-bit data words of a Bech32 string whose checksum holds, or null.
const bech32Data = text => {
  if (text !== text.toLowerCase()) return null;
  const split = text.lastIndexOf('1');
  if (split < 1 || text.length - split - 1 < 6 || !text.startsWith('age1')) return null;
  const hrp = text.slice(0, split), data = [...text.slice(split + 1)].map(c => BECH32.indexOf(c));
  if (data.some(v => v < 0) || [...hrp].some(c => c.charCodeAt(0) < 33 || c.charCodeAt(0) > 126)) return null;
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of [...[...hrp].map(c => c.charCodeAt(0) >> 5), 0, ...[...hrp].map(c => c.charCodeAt(0) & 31), ...data]) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GEN[i];
  }
  return chk === 1 ? { hrp, words: data.slice(0, -6) } : null;
};
// A native recipient (hrp `age`) carries a 32-byte X25519 key: 52 words, the last 4 padding bits zero. A plugin
// recipient (`age1<name>1...`) carries whatever its plugin defines.
const ageValid = text => {
  const decoded = bech32Data(text);
  if (!decoded) return false;
  if (decoded.hrp !== 'age') return /^age1[a-z0-9._+-]+$/.test(decoded.hrp) && decoded.words.length > 0;
  return decoded.words.length === 52 && (decoded.words[51] & 0b1111) === 0;
};
// An SSH public key blob, parsed field by field to its last byte: ssh-ed25519 is a type string and a 32-byte key;
// ssh-rsa is a type string and two non-empty mpints (exponent, modulus).
const sshValid = text => {
  const [type, blob] = text.split(/\s+/);
  if (!['ssh-ed25519', 'ssh-rsa'].includes(type) || !/^[A-Za-z0-9+/]+={0,2}$/.test(blob ?? '')) return false;
  const bytes = Buffer.from(blob, 'base64');
  let at = 0;
  const field = () => {
    if (at + 4 > bytes.length) return null;
    const length = bytes.readUInt32BE(at);
    if (at + 4 + length > bytes.length) return null;
    const value = bytes.subarray(at + 4, at + 4 + length);
    at += 4 + length;
    return value;
  };
  if (field()?.toString('latin1') !== type) return false;
  const rest = type === 'ssh-ed25519' ? [field()] : [field(), field()];
  if (rest.some(value => !value?.length)) return false;
  // RSA fields are SSH mpints: the check rejects negative mpints (high bit of the first byte set), as OpenSSH does.
  const mpint = v => (v[0] & 0x80) === 0;
  if (type === 'ssh-rsa' && !rest.every(mpint)) return false;
  if (type === 'ssh-ed25519' && rest[0].length !== 32) return false;
  // OpenSSH refuses an RSA modulus under 1024 bits.
  if (type === 'ssh-rsa') {
    const modulus = rest[1].subarray(rest[1].findIndex(byte => byte !== 0));
    if (modulus.length * 8 - Math.clz32(modulus[0] ?? 0) + 24 < 1024) return false;
  }
  return at === bytes.length;
};
const ageRecipient = item => (item.startsWith('age1') ? ageValid(item) : sshValid(item));
const ageRecipients = value => {
  const items = typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value : [];
  const named = items.filter(item => typeof item === 'string' && item.trim() !== '').map(item => item.trim());
  return named.length > 0 && named.every(ageRecipient);
};
function sopsAge(text) {
  let doc;
  try { doc = YAML.parse(text ?? '', { logLevel: 'error' }); } catch { return false; }
  const rules = Array.isArray(doc?.creation_rules) ? doc.creation_rules.filter(isMap) : [];
  return rules.some(rule => ageRecipients(rule.age)
    || (Array.isArray(rule.key_groups) && rule.key_groups.some(group => isMap(group) && ageRecipients(group.age))));
}

function secretFacts(r, root, dirs, scripts, workflowList) {
  const markers = [], envFiles = [];
  for (const dir of dirs) {
    const at = dir ? path.join(root, dir) : root, prefix = dir ? `${dir}/` : '';
    for (const name of r.names(at)) {
      if (!r.isFile(at, name)) continue;
      if (SECRET_FILES.includes(name)) markers.push(`${prefix}${name}`);
      else if (name === '.sops.yaml' || name === '.sops.yml') markers.push(`${prefix}${name}${sopsAge(r.text(path.join(at, name))) ? ' (age)' : ''}`);
      else if (ENV_FILE.test(name) && !ENV_TEMPLATE.test(name.slice(4))) envFiles.push(`${prefix}${name}`);
    }
  }
  const commands = [['package.json scripts', scripts],
    ...workflowList.map(workflow => [`.github/workflows/${workflow.file}`, workflow.commands])];
  for (const [where, list] of commands)
    for (const tool of new Set(list.flatMap(commandTools))) markers.push(`${where}: ${tool}`);
  for (const workflow of workflowList)
    if (workflow.oidc) markers.push(`.github/workflows/${workflow.file}: id-token write + ${workflow.oidc}`);
  return { secrets: [...new Set(markers)].sort(), env_files: envFiles.sort() };
}

// Security tools a workflow step names in `uses:`, as `<workflow>: <tool>`: one of the tool's actions, or one of its
// official container images written exactly as listed (`docker://<image>`, any tag or digest). Only `uses:` is read;
// a `run:` script and the repo's source are not, so a tool started from a script is not detected.
const SECURITY_ACTIONS = { 'aquasecurity/trivy-action': 'trivy', 'aquasecurity/setup-trivy': 'trivy' };
const SECURITY_IMAGES = {
  'aquasec/trivy': 'trivy', 'docker.io/aquasec/trivy': 'trivy', 'index.docker.io/aquasec/trivy': 'trivy',
  'ghcr.io/aquasecurity/trivy': 'trivy', 'public.ecr.aws/aquasecurity/trivy': 'trivy',
};
// `docker://registry/name:tag@digest` without the scheme, the digest and the tag, case kept.
const imageName = ref => ref.slice('docker://'.length).replace(/@.*$/, '').replace(/:[^/]*$/, '');
function securityTools(workflowList) {
  const out = [];
  for (const workflow of workflowList) {
    const where = `.github/workflows/${workflow.file}`;
    for (const action of workflow.actions) {
      const [table, key] = action.startsWith('docker://') ? [SECURITY_IMAGES, imageName(action)] : [SECURITY_ACTIONS, action];
      if (Object.hasOwn(table, key)) out.push(`${where}: ${table[key]}`);
    }
  }
  return [...new Set(out)].sort();
}

// Dependency names an unrelated package once held (`agents`, a user-agent library; `flags`, a flag parser). Each counts
// only where the manifest that lists it, or the root manifest, also lists a package that shows the vendor's use, so a
// legacy copy in one workspace member is not corroborated by an unrelated app beside it.
const CORROBORATED = {
  agents: dep => dep === 'wrangler' || dep.startsWith('@cloudflare/'),
  flags: dep => dep === 'next' || dep === '@sveltejs/kit',
};
// Only a registry spec on a name no workspace member carries counts on either side: a member's own name (even as an
// `npm:` alias to itself, which pnpm may link to the member), a `workspace:` alias, a path or a URL is local or other
// code, never the vendor's package.
function corroboratedDependencies([rootManifest, ...members], memberNames) {
  const names = manifest => ['dependencies', 'devDependencies']
    .flatMap(key => isMap(manifest?.[key]) ? Object.entries(manifest[key]) : [])
    .filter(([name, spec]) => !memberNames.has(name) && registrySpec(name, spec, memberNames)).map(([name]) => name);
  const rootNames = names(rootManifest);
  return Object.keys(CORROBORATED).filter(name => [rootManifest, ...members].some(manifest => {
    const own = names(manifest);
    return own.includes(name) && [...own, ...rootNames].some(CORROBORATED[name]);
  }));
}

// Everything the scanner knows about a repo, read once. The working directory is the repo: eng asks no git for a root.
export function collectFacts(root, io = fs) {
  const r = reader(io);
  const pkg = r.json(path.join(root, 'package.json')) ?? {};
  const rootDependencies = isMap(pkg.dependencies) ? Object.keys(pkg.dependencies).sort() : [];
  const rootDevDependencies = isMap(pkg.devDependencies) ? Object.keys(pkg.devDependencies).sort() : [];
  const engines = isMap(pkg.engines) ? pkg.engines : {};
  const workspaces = Array.isArray(pkg.workspaces) ? texts(pkg.workspaces)
    : isMap(pkg.workspaces) && Array.isArray(pkg.workspaces.packages) ? texts(pkg.workspaces.packages) : [];
  const apps = r.isDir(root, 'apps'), packages = r.isDir(root, 'packages');
  const pnpmWorkspace = r.isFile(root, 'pnpm-workspace.yaml');
  const monorepo = workspaces.length > 0 || pnpmWorkspace || (apps && packages);
  const patterns = monorepo ? [...workspaces, ...pnpmWorkspacePatterns(r, root)] : [];
  if (monorepo && apps) patterns.push('apps/*');
  if (monorepo && packages) patterns.push('packages/*');
  const members = [...new Set(memberDirs(r, root, patterns))].sort().slice(0, 200);
  const runtimeDirs = RUNTIME_DIRS.filter(dir => r.isDir(root, dir));
  const folderDirs = runtimeDirs.filter(dir => !members.includes(dir));
  const memberPackages = members.map(member => r.json(path.join(root, member, 'package.json')) ?? {});
  const memberNames = new Set(memberPackages.map(member => member.name).filter(name => typeof name === 'string'));
  const union = (rootNames, memberKey) => [...new Set([...rootNames,
    ...memberPackages.flatMap(member => isMap(member[memberKey]) ? Object.keys(member[memberKey]) : [])])]
    .filter(name => !memberNames.has(name)).sort();
  const dependencies = union(rootDependencies, 'dependencies');
  const devDependencies = union(rootDevDependencies, 'devDependencies');
  const config = readConfig(r, root);
  const layout = layoutFacts(r, root, members);
  const found = [...new Set([...infra(r, root), ...members.flatMap(member => infra(r, path.join(root, member), `${member}/`)),
    ...convexCrons(r, root, layout)])].sort();
  const allDeps = new Set([...dependencies, ...devDependencies]);
  const corroborated = corroboratedDependencies([pkg, ...memberPackages], memberNames);
  const pm = packageManager(r, root, pkg);
  const python = pythonFacts(r, root);
  // Vite+ inline tests and lint: the package itself, or a `vp test` / `vp check` script in the root or a member package.
  const scripts = [pkg, ...memberPackages].flatMap(manifest =>
    isMap(manifest.scripts) ? Object.values(manifest.scripts).filter(script => typeof script === 'string') : []);
  const vitePlus = allDeps.has('vite-plus');
  const vpTest = vitePlus || scripts.some(script => VP_TEST.test(script));
  const vpCheck = vitePlus || scripts.some(script => VP_CHECK.test(script));
  // Root tsconfig.json, else tsconfig.base.json, then each member's tsconfig.json and each top-level runtime folder's
  // tsconfig*.json; only stated booleans count: any stated false wins, true only if all stated true, else null.
  const rootConfig = r.json(path.join(root, 'tsconfig.json'));
  const literalRootStrict = tsconfigStrict(rootConfig);
  const baseConfig = literalRootStrict === null ? r.json(path.join(root, 'tsconfig.base.json')) : null;
  const rootStrict = literalRootStrict ?? tsconfigStrict(baseConfig);
  const strictExtends = literalRootStrict === null
    ? [...new Set([...tsconfigExtends(rootConfig), ...tsconfigExtends(baseConfig)])].sort()
    : [];
  const memberStrict = member => r.json(path.join(root, member, 'tsconfig.json'))?.compilerOptions?.strict;
  const folderStrict = dir => {
    const stated = configFiles(r, path.join(root, dir), /^tsconfig.*\.json$/)
      .map(file => r.json(path.join(root, dir, file))?.compilerOptions?.strict)
      .filter(strict => typeof strict === 'boolean');
    return stated.includes(false) ? false : stated.length ? true : null;
  };
  const statedStrict = [rootStrict, ...members.map(memberStrict), ...runtimeDirs.map(folderStrict)]
    .filter(strict => typeof strict === 'boolean');
  // Members are read with the full pattern; the top-level runtime folders only for Playwright and Vitest configs.
  const inDirs = (dirs, pattern) => dirs.flatMap(dir => configFiles(r, path.join(root, dir), pattern).map(file => `${dir}/${file}`));
  const configFilesIn = (pattern, folderPattern) => [...configFiles(r, root, pattern),
    ...inDirs(members, pattern), ...inDirs(folderDirs, folderPattern)].sort();
  const verificationDirs = r.isDir(root, 'verification')
    ? ['verification', ...r.entries(path.join(root, 'verification'))
      .filter(entry => entry.isDirectory()).map(entry => `verification/${entry.name}`)]
    : [];
  const inlineVitest = configFilesIn(/^vite\.config\./, /^vite\.config\./)
    .filter(file => VITEST_IMPORT.test(r.text(path.join(root, file)) ?? ''));
  const testConfigs = [...configFilesIn(/^(?:vitest(?:\..+)?|jest)\.config\./, VITEST_CONFIG),
    ...inDirs(verificationDirs, VITEST_CONFIG), ...inlineVitest, ...(vpTest ? ['vp-test'] : []), ...python.test_configs];
  const e2eConfigs = [...configFilesIn(/^(?:playwright|cypress)\.config\.|^e2e(?:\..+)?\.config\./, /^playwright\.config\./),
    ...inDirs(verificationDirs, E2E_CONFIG)];
  if (r.isDir(root, 'tools/e2e')) e2eConfigs.push('tools/e2e/');
  const e2eRunner = e2eRunnerEvidence(r, root, pkg, members, memberPackages, [...verificationDirs, ...folderDirs]);
  const workflowList = workflows(r, root);
  const agents = r.bytes(path.join(root, 'AGENTS.md'));
  const skills = skillDirectories(r, root);
  const scheduledVerification = workflowList.filter(workflow => workflow.verifies).map(workflow => workflow.file);
  const markerDirs = MARKER_DIRS.filter(dir => r.isDir(root, dir.slice(0, -1)));
  const secrets = secretFacts(r, root, ['', ...members], scripts, workflowList);
  const nodeVersion = typeof engines.node === 'string' && engines.node.trim() ? engines.node
    : r.text(path.join(root, '.node-version'))?.trim() || r.text(path.join(root, '.nvmrc'))?.trim() || null;
  const rootScripts = isMap(pkg.scripts) ? Object.keys(pkg.scripts).sort() : [];
  const bun = typeof engines.bun === 'string' ? engines.bun : pm.lockfile_tool === 'bun' ? 'lockfile' : null;
  // The workspace members and top-level runtime folders holding a JS project of their own: a package.json or lockfile.
  const jsDirs = [...new Set([...members, ...runtimeDirs])].sort().filter(dir => r.isFile(root, `${dir}/package.json`)
    || LOCKFILES.some(([file]) => r.isFile(root, `${dir}/${file}`)));
  // uv.lock names the package manager only in a repo with no JS toolchain (no JS manager, lockfile, manifest
  // dependency or script, Node or Bun pin, or JS project in a member or runtime folder). Beside one, uv.lock may be
  // tooling, so the JS facts stand.
  const uvOnly = python.uv_lock && !pm.id && !pm.lockfile && !pm.declared && !dependencies.length
    && !devDependencies.length && !rootScripts.length && !nodeVersion && !bun && !jsDirs.length;
  const manager = uvOnly ? { ...pm, lockfile: 'uv.lock', lockfile_tool: 'uv', lockfiles: ['uv.lock'], id: 'uv' } : pm;
  return {
    repo: {
      has_eng_config: config.present,
      eng_version_pin: config.pin,
      git: gitFacts(r, root),
      workspace: {
        workspaces, pnpm_workspace: pnpmWorkspace, apps_dir: apps, packages_dir: packages, monorepo, members,
      },
      layout,
    },
    stack: {
      package_manager: manager,
      runtimes: {
        node: nodeVersion,
        bun,
        rust: r.isFile(root, 'Cargo.toml'),
        go: r.isFile(root, 'go.mod'),
      },
      dependencies,
      dev_dependencies: devDependencies,
      corroborated_dependencies: corroborated,
      python: { declared: python.declared, pyproject: python.pyproject, dependencies: python.dependencies,
        runtime_dependencies: python.runtime_dependencies, uv_lock: python.uv_lock },
      gems: gems(r.text(path.join(root, 'Gemfile'))),
      infra: found,
      marker_dirs: markerDirs,
      secrets: secrets.secrets,
      env_files: secrets.env_files,
      scripts: rootScripts,
      js_dirs: jsDirs,
    },
    verification: {
      tsconfig_strict: statedStrict.includes(false) ? false : statedStrict.length ? true : null,
      tsconfig_extends: strictExtends,
      static_tools: [...STATIC_TOOLS.filter(present(r, root, allDeps)).map(([id]) => id), ...(vpCheck ? ['vp-check'] : []),
        ...python.static_tools].sort(),
      test_configs: [...new Set(testConfigs)].sort(),
      e2e_configs: [...new Set(e2eConfigs)].sort(),
      e2e_runner: [...new Set(e2eRunner)].sort(),
      tla_files: tlaFiles(r, root),
      agents_md_lines: lines(agents?.toString('utf8') ?? null),
      agents_md_bytes: agents?.length ?? null,
      claude_md: r.fileOrLink(root, 'CLAUDE.md'),
      skills_dir: skills.skill_dirs.length > 0,
      ...skills,
      ...agentSkills(r, root, skills.skill_dirs),
      scheduled_verification: scheduledVerification,
      security_tools: securityTools(workflowList),
      ratchet_files: [...new Set([...['', ...members].flatMap(dir => RATCHET_FILES.filter(name => r.isFile(root, dir ? `${dir}/${name}` : name))
        .map(name => (dir ? `${dir}/${name}` : name))), ...python.ratchet_files])],
    },
    delivery: {
      workflows: workflowList,
      pr_gate: workflowList.some(workflow => workflow.on.some(trigger => PR_TRIGGERS.includes(trigger))),
      buildkite: found.includes('.buildkite/'),
      release_tooling: RELEASE_TOOLS.filter(present(r, root, allDeps)).map(([id]) => id),
      package_private: pkg.private === true,
      package_bin: Object.hasOwn(pkg, 'bin'),
      package_exports: Object.hasOwn(pkg, 'exports'),
      cargo_bin: cargoBin(r.text(path.join(root, 'Cargo.toml'))),
      tag_trigger: workflowList.some(workflow => workflow.tags),
      // A pre-0.30 record with no decision yet: the first scan is a baseline pass, not a flood of gaps.
      record: { decisions: config.decisions, old_shape: config.oldShape,
        baseline_pass: config.oldShape.length > 0 && Object.keys(config.decisions).length === 0 },
    },
  };
}

// The e2e runner (e2e.com): a registry @e2e-dev/* package, or the registry e2e package in one package (root or member)
// beside that package's own runnable e2e.config.* or .e2e/ run folder. The verification/ folders and the top-level
// runtime folders belong to the deepest member holding them, else the root; a member that declares no e2e of its own uses the root's declaration. A
// bare e2e dependency proves nothing, since that name belonged to an unrelated package before the runner took it.
// A registry spec is a version, range or tag, or an npm: alias to the same name; a path, a tarball, a URL, a git or local
// protocol spec (`workspace:`, `file:`, `link:`, a `workspace:` alias), or a plain range on a name a workspace member
// carries, resolves elsewhere and counts for nothing.
function registrySpec(name, spec, memberNames) {
  return typeof spec === 'string' && (spec.startsWith('npm:')
    ? spec === `npm:${name}` || spec.startsWith(`npm:${name}@`)
    : !memberNames.has(name) && !/[:/]/.test(spec) && !/^\.|^~\//.test(spec) && !/\.(?:tgz|tar(?:\.gz)?)$/i.test(spec));
}
const E2E_RUNNER_CONFIG = /^e2e(?:\.[^/]+)?\.config\.[cm]?[jt]s$/;
function e2eRunnerEvidence(r, root, pkg, members, memberPackages, extraDirs) {
  const memberNames = new Set(memberPackages.map(member => member.name).filter(name => typeof name === 'string'));
  const registry = (name, spec) => registrySpec(name, spec, memberNames);
  const specs = manifest => ['dependencies', 'devDependencies'].flatMap(key => isMap(manifest[key]) ? Object.entries(manifest[key]) : []);
  const declared = manifest => specs(manifest).filter(([name]) => name === 'e2e');
  const registryE2e = manifest => declared(manifest).some(([name, spec]) => registry(name, spec));
  const scoped = [pkg, ...memberPackages].flatMap(manifest => specs(manifest)
    .filter(([name, spec]) => name.startsWith('@e2e-dev/') && registry(name, spec)).map(([name]) => name));
  const markers = dirs => dirs.flatMap(dir => [
    ...configFiles(r, path.join(root, dir), E2E_RUNNER_CONFIG).map(file => `${dir ? `${dir}/` : ''}${file}`),
    ...(r.isDir(root, dir ? `${dir}/.e2e` : '.e2e') ? [`${dir ? `${dir}/` : ''}.e2e/`] : []),
  ]);
  // Each folder searched belongs to one package: the deepest member that is it or holds it, else the root.
  const rootHas = registryE2e(pkg);
  const has = members.map((member, i) => declared(memberPackages[i]).length ? registryE2e(memberPackages[i]) : rootHas);
  const owner = dir => members.reduce((best, member, i) => (dir === member || dir.startsWith(`${member}/`))
    && (best < 0 || member.length > members[best].length) ? i : best, -1);
  const dirs = [...new Set(['', ...members, ...extraDirs])];
  const paired = markers(dirs.filter(dir => { const i = dir ? owner(dir) : -1; return i < 0 ? rootHas : has[i]; }));
  return [...new Set([...scoped, ...(paired.length ? ['e2e', ...paired] : [])])].sort();
}

// [area, option ID or null, fact source, matchers]. A null ID rebuts not-applicable without choosing a catalogue option.
const DETECTORS = [
  ...Object.entries(PACKAGE_MANAGER_OPTIONS).map(([manager, id]) => ['package_manager', id, 'manager', [manager]]),
  ['data', 'convex', 'infra', [/(?:^|\/)convex(?:\/|\.json)$/]],
  ['data', 'convex', 'deps', ['convex']],
  ['hosting', 'railway', 'infra', [/^railway\./]],
  ['hosting', 'vercel', 'infra', ['vercel.json']],
  ['web_ui', 'astro', 'deps', ['astro']],
  ['release_cutting', 'changesets-semver', 'release', ['changesets']],
  ['static_analysis', 'vp-check-fallow', 'tools', ['fallow']],
  ['static_analysis', 'taste-engines', 'tools', ['eslint', 'biome']],
  ['verification', 'e2e-runner', 'e2e_runner', [/./]],
  ['edge', null, 'infra', [/(?:^|\/)cloudflare\.config\.ts$/, /(?:^|\/)wrangler(?:\.[^/]+)*\.(?:toml|jsonc?)$/, 'functions/']],
  ['native_terminal', null, 'dirs', ['apps/mobile/', 'src-tauri/']],
  ['native_terminal', null, 'deps', ['expo', 'electron', 'tauri', '@tauri-apps/cli', '@tauri-apps/api']],
  ['auth', 'convex-auth', 'deps', ['@convex-dev/auth']],
  ['auth', 'better-auth', 'deps', ['better-auth', '@convex-dev/better-auth']],
  ['auth', 'clerk', 'deps', [/^@clerk\//]],
  ['auth', 'workos-authkit', 'deps', [/^@workos-inc\/authkit-/, '@convex-dev/workos-authkit']],
  ['billing', 'autumn', 'deps', ['autumn-js']],
  ['billing', 'autumn', 'infra', [/(?:^|\/)autumn\.config\.ts$/]],
  ['billing', 'polar-mor', 'deps', [/^@polar-sh\//]],
  // Workload areas are optional, so each wakes on its own files or packages.
  ['crons', 'convex-scheduler', 'infra', [/(?:^|\/)crons\.ts$/]],
  ['crons', 'systemd-user-timers', 'infra', [/(?:^|\/)systemd\/user\/\*\.timer$/]],
  ['crons', null, 'infra', [/(?:^|\/)systemd\/\*\.timer$/]],
  ['queues', 'convex-workflow-workpool', 'deps', ['@convex-dev/workflow', '@convex-dev/workpool']],
  ['object_storage', null, 'deps', ['@aws-sdk/client-s3']],
  ['product_analytics', null, 'deps', ['posthog-js', 'posthog-node']],
  // OLAP stores by their client packages. TimescaleDB has none of its own (it rides on pg), and @planetscale/database
  // is PlanetScale's Vitess/MySQL driver, so neither timescaledb nor database/planetscale-postgres is detected.
  ['olap', 'clickhouse', 'deps', ['@clickhouse/client', '@clickhouse/client-web', 'clickhouse']],
  ['olap', 'clickhouse', 'python', ['clickhouse-connect', 'clickhouse-driver']],
  ['olap', 'duckdb-motherduck', 'deps', ['duckdb', '@duckdb/node-api', '@duckdb/duckdb-wasm', '@motherduck/wasm-client']],
  ['olap', 'duckdb-motherduck', 'python', ['duckdb']],
  // Model calls by their client packages. `ai` (the AI SDK) is also the peer of @convex-dev/agent and the base of other
  // options, so it wakes the area without naming one; @convex-dev/ai-budget rides on the Agent the same way.
  ['ai_llm', 'effect-ai', 'deps', ['@effect/ai-openai', '@effect/ai-anthropic']],
  ['ai_llm', 'convex-agent', 'deps', ['@convex-dev/agent']],
  // The bare `agents` name once held an unrelated HTTP user-agent library, so it counts only beside Cloudflare tooling.
  ['ai_llm', 'cloudflare-agents-sdk', 'deps', ['@cloudflare/ai-chat']],
  ['ai_llm', 'cloudflare-agents-sdk', 'corroborated', ['agents']],
  ['ai_llm', 'tanstack-ai', 'deps', ['@tanstack/ai']],
  ['ai_llm', null, 'deps', ['ai', '@convex-dev/ai-budget']],
  ['agent_sandboxes', 'microvm-sandboxes', 'deps', ['e2b', '@e2b/code-interpreter']],
  ['agent_sandboxes', 'cloudflare-codemode-dynamic-workers', 'deps', ['@cloudflare/codemode']],
  ['agent_sandboxes', 'psychoscript', 'deps', ['psychoscript']],
  ['agent_sandboxes', 'tanstack-ai-isolate', 'deps', [/^@tanstack\/ai-isolate(?:-|$)/, '@tanstack/ai-code-mode']],
  // Only the MCP server package shows an agent surface. The 1.x `@modelcontextprotocol/sdk` holds client and server
  // alike, and TanStack Intent also reads the skills a repo's dependencies ship, so neither wakes the area.
  ['agent_surface', null, 'deps', ['@modelcontextprotocol/server']],
  ['search', 'convex-search-rag', 'deps', ['@convex-dev/rag']],
  ['search', 'postgres-search-pgvector', 'deps', ['pgvector']],
  ['search', 'typesense-meilisearch', 'deps', ['meilisearch', 'typesense']],
  // posthog-js and posthog-node already wake product_analytics; they do not show that the repo uses flags.
  // The bare `flags` name once held an unrelated flag parser, so it counts only beside Next.js or SvelteKit, the
  // frameworks the stable Flags SDK covers.
  ['feature_flags', 'flags-sdk', 'deps', [/^@flags-sdk\//, /^@openfeature\//]],
  ['feature_flags', 'flags-sdk', 'corroborated', ['flags']],
  // The stripe package proves the repo bills, but Autumn runs over Stripe too, so it names no option.
  ['billing', null, 'deps', ['stripe']],
  // PStack's own skills vendored into the repo name the option; a repo's verify or formal verify skill, or a scheduled
  // verification workflow, proves the repo runs a verification loop without naming whose.
  ['agent_workflow', 'pstack-verification-loop', 'pstack', [/\/$/]],
  ['agent_workflow', null, 'verify', [/\/$/, /^\.github\/workflows\//]],
  // Secret stores by their own config file, package or command. SOPS with no age recipient leaves the backend unknown.
  ['secrets', 'varlock', 'secrets', [/(?:^|\/)\.env\.schema$/, /: varlock$/]],
  ['secrets', 'varlock', 'deps', ['varlock', /^@varlock\//]],
  ['secrets', 'varlock-credential-proxy', 'secrets', [/: varlock proxy$/]],
  ['secrets', 'infisical', 'secrets', [/(?:^|\/)\.infisical\.(?:yaml|json)$/]],
  ['secrets', 'infisical', 'deps', ['@infisical/sdk']],
  ['secrets', 'doppler', 'secrets', [/(?:^|\/)doppler\.yaml$/]],
  ['secrets', 'sops-age', 'secrets', [/(?:^|\/)\.sops\.ya?ml \(age\)$/]],
  ['secrets', null, 'secrets', [/(?:^|\/)\.sops\.ya?ml$/]],
  ['secrets', 'dotenvx', 'deps', ['@dotenvx/dotenvx']],
  ['secrets', 'onepassword-environments', 'secrets', [/: op run --environment$/]],
  ['secrets', 'ci-oidc', 'secrets', [/: id-token write \+ /]],
  // A rejected scanner named by a workflow step's `uses:` detects the option, so the usual question rules apply.
  ['security', 'trivy', 'security', [/: trivy$/]],
  // A non-web Python repo whose production installs nothing known names the stdlib language option. uv is named by
  // the package manager fact, which takes uv.lock only in a repo with no JS toolchain.
  ['language', 'python-stdlib', 'python_shape', ['stdlib-only']],
  ['package_manager', 'uv', 'manager', ['uv']],
  // In a Python repo with no JS toolchain, Ruff, ty and ShellCheck together name the static option (a partial set
  // names nothing), and pytest with Hypothesis the proof option. Beside a JS toolchain, Python tooling may be
  // secondary, so it names nothing.
  ['static_analysis', 'ruff-ty-shellcheck', 'python_static', ['ruff+ty+shellcheck']],
  ['verification', 'pytest-hypothesis', 'python_proof', ['pytest+hypothesis']],
  // A local CI conductor's `.ci/checks.json` names its option while the repo records nothing for ci_runners (nor 0.x
  // `runners`, nor a pre-0.30 stack.defaults entry), or when the record names local-webhook-dag itself: a workflow or a
  // person can run the same file, so it never contradicts any other record, not-applicable included, and a self-hosted
  // probe workflow beside the conductor never contradicts a local-webhook-dag record.
  ['ci_runners', 'local-webhook-dag', 'conductor', ['.ci/checks.json']],
];
// [area, framework, fact source, matchers]: frameworks the catalogue has no option for yet. A match picks no option and
// raises no question of its own; it rides on the area's undecided question as `<framework> (outside catalogue)` and
// rebuts a recorded not-applicable. One line per framework.
const OUTSIDE_CATALOGUE = [
  ['web_ui', 'next', 'deps', ['next']],
  ['web_ui', 'nuxt', 'deps', ['nuxt']],
  ['web_ui', 'remix', 'deps', ['@remix-run/react', '@remix-run/dev', '@remix-run/node', '@remix-run/serve']],
  ['backend', 'express', 'deps', ['express']],
  ['backend', 'fastify', 'deps', ['fastify']],
  ['backend', 'hono', 'deps', ['hono']],
  ['backend', 'django', 'python', ['django']],
  ['backend', 'fastapi', 'python', ['fastapi']],
  ['backend', 'rails', 'gems', ['rails']],
  ['ai_llm', 'langchain', 'deps', ['langchain', '@langchain/core']],
];
// No JS toolchain: no package manager, lockfile, manifest dependency or script, no Node or Bun runtime pin, and no JS
// project (package.json or lockfile) in a workspace member or top-level runtime folder. nonJsRepo also needs no root
// tsconfig.json (the typescript static tool), so a Go or Python repo with TypeScript beside it keeps the JS areas.
// A uv package manager fact is Python's (it is set only when nothing JS is).
const jsManager = pm => pm.lockfile_tool !== 'uv' && Boolean(pm.id || pm.lockfile || pm.declared);
const noJs = stack => !jsManager(stack.package_manager) && !stack.js_dirs?.length
  && !stack.dependencies.length && !stack.dev_dependencies.length && !stack.scripts.length
  && !stack.runtimes.node && !stack.runtimes.bun;
// A Python CLI, automation or operations repo: Python declared, no JS toolchain, and no Python web framework, ASGI or
// WSGI server or app toolkit from PYTHON_WEB in any dependency list. Its web and app areas (PYTHON_OPS_QUIET) stay
// silent like an optional area: until the files show one of them or the record names it.
const PYTHON_WEB = ['django', 'fastapi', 'flask', 'starlette', 'litestar', 'sanic', 'quart', 'aiohttp', 'tornado',
  'bottle', 'pyramid', 'falcon', 'connexion', 'uvicorn', 'gunicorn', 'hypercorn', 'granian', 'streamlit', 'gradio',
  'dash', 'nicegui', 'reflex'];
const PYTHON_OPS_QUIET = new Set(['web_ui', 'data', 'database', 'backend', 'hosting', 'auth', 'email']);
// Areas whose every option is a JS/TS or Effect practice. A Python, Rust or Go repo with no JS toolchain leaves them
// silent, like an optional area, until the files show one of them or the record names it. An empty repo, greenfield
// included, has no language yet, so it is still asked.
const JS_ONLY_QUIET = new Set(['boundaries', 'data_shape', 'errors']);
export const nonJsRepo = (stack, staticTools = []) => noJs(stack) && !staticTools.includes('typescript') && Boolean(stack.python.declared || stack.runtimes.rust || stack.runtimes.go);
// Unknown runtime dependencies (an include, dynamic dependencies, setup.py or setup.cfg) could hide a web framework, so
// such a repo keeps its questions.
export function nonWebPython(stack) {
  return stack.python.declared && noJs(stack) && Array.isArray(stack.python.runtime_dependencies)
    && !stack.python.dependencies.some(name => PYTHON_WEB.includes(name));
}
const MARKER_DIRS = DETECTORS.flatMap(([, , source, markers]) => source === 'dirs' ? markers : []);
const RUNNER_IDS = [
  [/^(?:namespace-profile-|nscloud-(?:ubuntu|macos|windows)-)/, 'namespace'],
  [/buildkite/, 'buildkite'],
  [/blacksmith/, 'blacksmith'],
  [/boat/, 'boat'],
  [/lizard/, 'lizard'],
  [/self-hosted/, 'self-hosted'],
  [/ubuntu-|macos-|windows-/, 'github-hosted'],
];

function detections(facts) {
  const { stack, verification, delivery } = facts;
  const pythonOnly = stack.python.declared && noJs(stack);
  // ci_runners recorded under its current key or its 0.x key, as a decision or in the pre-0.30 stack.defaults shape.
  const runnerKeys = ['ci_runners', ...Object.keys(RENAMED_AREAS).filter(key => RENAMED_AREAS[key] === 'ci_runners')];
  const sources = {
    manager: [stack.package_manager.id],
    deps: [...stack.dependencies, ...stack.dev_dependencies],
    corroborated: stack.corroborated_dependencies ?? [],
    infra: stack.infra,
    dirs: stack.marker_dirs,
    python: stack.python.dependencies,
    python_shape: nonWebPython(stack) && stack.python.runtime_dependencies?.length === 0 ? ['stdlib-only'] : [],
    python_static: pythonOnly && ['ruff', 'ty', 'shellcheck'].every(tool => verification.static_tools.includes(tool))
      ? ['ruff+ty+shellcheck'] : [],
    python_proof: pythonOnly && stack.python.dependencies.includes('pytest') && stack.python.dependencies.includes('hypothesis')
      ? ['pytest+hypothesis'] : [],
    conductor: stack.infra.includes('.ci/checks.json') && (recordedIds(delivery.record.decisions.ci_runners).includes('local-webhook-dag')
      || !runnerKeys.some(key => Object.hasOwn(delivery.record.decisions, key)
        || delivery.record.old_shape.some(entry => !entry.legacy && entry.key === key))) ? ['.ci/checks.json'] : [],
    gems: stack.gems,
    release: delivery.release_tooling,
    tools: verification.static_tools,
    e2e_runner: verification.e2e_runner,
    pstack: verification.repo_pstack_skills,
    secrets: stack.secrets,
    security: verification.security_tools,
    verify: [...verification.repo_verify_skills, ...verification.repo_formal_verify_skills,
      ...verification.scheduled_verification.map(file => `.github/workflows/${file}`)],
  };
  const options = new Map(), evidence = new Map();
  const add = (map, area, values) => {
    if (!map.has(area)) map.set(area, new Set());
    for (const value of values) map.get(area).add(value);
  };
  for (const [area, option, source, matchers] of DETECTORS) {
    const found = matchers.flatMap(matcher => sources[source]
      .filter(value => typeof matcher === 'string' ? value === matcher : matcher.test(value)));
    if (found.length) add(option ? options : evidence, area, option ? [option] : found);
  }
  const runners = delivery.workflows.flatMap(workflow => workflow.runs_on).map(value => value.toLowerCase());
  if (delivery.buildkite) runners.unshift('buildkite');
  for (const runner of runners) {
    if (runner.includes('${{')) continue;
    const match = RUNNER_IDS.find(([pattern]) => pattern.test(runner));
    if (match) add(options, 'ci_runners', [match[1]]);
  }
  const outside = new Map();
  for (const [area, framework, source, matchers] of OUTSIDE_CATALOGUE)
    if (matchers.some(matcher => sources[source].some(value => typeof matcher === 'string' ? value === matcher : matcher.test(value))))
      add(outside, area, [framework]);
  return { options, evidence, outside };
}

const question = (kind, area, recorded, note, detected) => ({
  domain: area.domain,
  area: area.id,
  question: area.question,
  kind,
  note,
  ...(area.multi ? { multi: true } : {}),
  options: area.options.map(option => ({ id: option.id, state: option.state })),
  recorded: recorded ? { choice: recorded.choice, ...(Object.hasOwn(recorded, 'choices') ? { choices: recorded.choices } : {}), reason: recorded.reason, ...stamps(recorded) } : null,
  ...(detected ? { detected } : {}),
});

const isRecorded = recorded => Boolean(recorded?.choice || (recorded && Object.hasOwn(recorded, 'choices')));
// The option ids a record names: `choices` on a checklist area, else its one `choice`.
const recordedIds = recorded => Array.isArray(recorded?.choices) ? texts(recorded.choices)
  : recorded?.choice ? [recorded.choice] : [];

// What is wrong with a record's `choices`, or null. Only a checklist area (multi: true) takes a list, the list holds
// option ids only, and not-applicable and outside-catalogue stand alone as `choice`.
function choicesProblem(area, recorded) {
  if (!Object.hasOwn(recorded, 'choices')) return null;
  const at = `decisions.${area.id}.choices`;
  if (!area.multi) return `${at} is for checklist areas, but ${area.domain}/${area.id} takes one option: record choice: <id>`;
  if (recorded.bothKeys) return `decisions.${area.id} records both choice and choices: keep one`;
  const list = recorded.choices;
  if (!Array.isArray(list) || !list.length) return `${at} is not a list of option ids`;
  for (const alone of [NOT_APPLICABLE, OUTSIDE_CHOICE])
    if (list.includes(alone)) return `${at} lists ${alone}: record choice: ${alone} on its own`;
  const repeated = list.filter((id, i) => list.indexOf(id) !== i);
  if (repeated.length) return `${at} repeats ${[...new Set(repeated)].join(', ')}`;
  return null;
}

// What is wrong with a record's review stamps, or null. A future date is not drift: telling would need the clock.
function stampProblem(area, recorded) {
  const at = `decisions.${area.id}`, problems = [];
  if (Object.hasOwn(recorded, 'reviewed_epoch')) {
    const epoch = recorded.reviewed_epoch;
    if (!Number.isInteger(epoch) || epoch < 1) problems.push(`${at}.reviewed_epoch is not a whole number of 1 or more`);
    else if (epoch > area.epoch) problems.push(`${at}.reviewed_epoch ${epoch} is ahead of this eng's epoch ${area.epoch} for ${area.domain}/${area.id}: update eng (docs/lifecycle.md) or fix the record`);
  }
  if (Object.hasOwn(recorded, 'reviewed_on') && dayNumber(recorded.reviewed_on) === null)
    problems.push(`${at}.reviewed_on is not a YYYY-MM-DD date`);
  return problems.length ? problems.join('; ') : null;
}

// The shifts since the record's reviewed_epoch that wake one of its ids. A shift with no wakes list wakes every record
// except not-applicable.
function pendingShifts(area, recorded) {
  const reviewed = recorded.reviewed_epoch ?? 1, ids = recordedIds(recorded);
  return area.shifts.map((shift, i) => ({ epoch: i + 2, release: shift.release, note: shift.note, wakes: shift.wakes }))
    .filter(shift => shift.epoch > reviewed && (shift.wakes ? ids.some(id => shift.wakes.includes(id)) : ids.some(id => id !== NOT_APPLICABLE)))
    .map(({ epoch, release, note }) => ({ epoch, release, note }));
}

function revisit(area, recorded) {
  const shifts = pendingShifts(area, recorded);
  if (!shifts.length) return null;
  const reviewed = recorded.reviewed_epoch ?? 1;
  const note = [`recorded ${recordedIds(recorded).join(', ')}${hasUsing(recorded) ? ` using ${recorded.using}` : ''}`,
    `reviewed epoch ${reviewed}, now ${area.epoch}`, ...shifts.map(shift => `shift ${shift.epoch} (${shift.release}): ${shift.note}`),
    `re-weigh it, then stamp reviewed_epoch: ${area.epoch} and reviewed_on`].join('; ');
  return { ...question('revisit', area, recorded, note), epoch: { reviewed, current: area.epoch }, shifts };
}

// A question about a record key that names no area in the graph: drift, with the current area when the key was renamed.
const unknownKey = (catalogue, key, note) => {
  const area = findArea(catalogue, renamedArea(key) ?? foldedArea(key) ?? key);
  return {
    domain: area?.domain ?? null,
    area: key,
    question: area?.question ?? `Which area of the standard does ${key} belong to?`,
    kind: 'drift',
    note,
    options: area ? area.options.map(option => ({ id: option.id, state: option.state })) : [],
    recorded: null,
  };
};
const renamedOption = (area, id) => RENAMED_OPTIONS[area]?.[id];

const legacyAreas = shape => new Set(shape.filter(({ legacy }) => !legacy).map(({ key }) => renamedArea(key) ?? key));

function legacyRecord(catalogue, shape) {
  const top = shape.filter(({ legacy }) => legacy).map(({ key }) => key);
  const changes = [];
  if (top.length) changes.push(`top-level keys ${top.join(', ')} are no longer read`);
  for (const { key, tool, legacy } of shape) {
    if (legacy) continue;
    const source = `stack.defaults.${key}`;
    const target = renamedArea(key) ?? key;
    if (!findArea(catalogue, target)) {
      changes.push(`remove ${source} or map it to a current area`);
      continue;
    }
    const renamed = tool && renamedOption(target, tool);
    const choice = tool ? `, choice ${renamed ?? tool}${renamed ? ` (was ${tool})` : ''}` : '';
    changes.push(`move ${source} to decisions.${target}${choice}`);
  }
  return {
    domain: 'legacy',
    area: 'record',
    question: 'How should this repo migrate its 0.x decisions record?',
    kind: 'drift',
    note: `old 0.x record shape: ${changes.join('; ')}. Record each choice under decisions.<area> with a reason`,
    options: [],
    recorded: null,
  };
}

// Two undecided questions the record already answers: a Convex data choice settles its database, and a private package
// with no bin, no exports and no .changeset/ has no release to cut, unless Cargo.toml has a [[bin]], a workflow runs on
// a tag, a pyproject.toml declares a package, a workflow filename mentions publish or release, or a release tool is
// present. Those are release evidence, so the area stays asked.
function releaseEvidence({ workflows, release_tooling }) {
  return [
    ...release_tooling,
    ...workflows.filter(workflow => workflow.tags || /publish|release/i.test(workflow.file))
      .map(workflow => `.github/workflows/${workflow.file}`),
  ];
}

function privateRelease(facts) {
  const { package_private, package_bin, package_exports, cargo_bin } = facts.delivery;
  return package_private && !package_bin && !package_exports && !cargo_bin
    && !facts.stack.python.pyproject && !releaseEvidence(facts.delivery).length;
}

const followsRecord = (area, facts) => {
  const decisions = facts.delivery.record.decisions;
  if (area.id === 'database') return decisions.data?.choice === 'convex';
  if (area.id !== 'release_cutting') return false;
  return privateRelease(facts);
};

// An experimental pick is a deliberate early bet and a superseded one is a former default or a beaten tool: neither is a
// question, so scan lists each in its own block beside the questions, one entry per id. experimental lists recorded
// picks, from `choice` or a checklist's `choices`. superseded lists them too, and also a superseded option the files show
// in an area with no reasoned record, so a brownfield match surfaces without the hard migrate a rejected option gets.
function recordedInState(catalogue, facts, state, note) {
  const out = [];
  const detected = state === 'superseded' ? detections(facts).options : new Map();
  for (const area of catalogue.areas) {
    const recorded = facts.delivery.record.decisions[area.id];
    // A malformed checklist record is drift, never a block entry; what the files show still is one.
    const malformed = Boolean(recorded && choicesProblem(area, recorded));
    const ids = malformed ? [] : recordedIds(recorded);
    for (const choice of ids) {
      const option = area.options.find(candidate => candidate.id === choice);
      if (option?.state !== state) continue;
      out.push({ domain: area.domain, area: area.id, choice, source: 'recorded', note: `recorded ${choice} ${note(option)}` });
    }
    if (!malformed && hasReason(recorded) && isRecorded(recorded)) continue;
    for (const option of area.options)
      if (option.state === state && !ids.includes(option.id) && detected.get(area.id)?.has(option.id))
        out.push({ domain: area.domain, area: area.id, choice: option.id, source: 'detected', note: `files show ${option.id}, ${note(option)}` });
  }
  return out;
}
const experimental = (catalogue, facts) => recordedInState(catalogue, facts, 'experimental', () => 'is experimental, not a default');
const superseded = (catalogue, facts) => recordedInState(catalogue, facts, 'superseded', option => `is superseded by ${option.superseded_by.join(', ')}`);

// Every well-formed outside-catalogue record, so a tool the standard does not carry stays visible, never silent debt.
// A malformed one (no using, no reason, or beside choices) is drift instead.
function outsideCatalogue(catalogue, facts) {
  const out = [];
  for (const area of catalogue.areas) {
    const recorded = facts.delivery.record.decisions[area.id];
    if (recorded?.choice !== OUTSIDE_CHOICE || choicesProblem(area, recorded) || !hasUsing(recorded) || !hasReason(recorded)) continue;
    out.push({ domain: area.domain, area: area.id, using: recorded.using, reason: recorded.reason });
  }
  return out;
}

// The reasoned records no question asks about except revisit, one entry per recorded id, with the state that id has.
function standingPicks(catalogue, facts, raised) {
  const asked = new Set(raised.filter(q => q.kind !== 'revisit').map(q => `${q.domain}/${q.area}`));
  const out = [];
  for (const area of catalogue.areas) {
    const recorded = facts.delivery.record.decisions[area.id];
    if (!isRecorded(recorded) || !hasReason(recorded) || asked.has(`${area.domain}/${area.id}`)) continue;
    for (const choice of recordedIds(recorded)) {
      const option = area.options.find(candidate => candidate.id === choice);
      const state = option ? option.state : choice;
      out.push({ area, recorded, choice, state, recheck_when: option?.recheck_when ?? null });
    }
  }
  return out;
}

// An experimental, superseded or outside-catalogue pick whose reviewed_on is more than RECHECK_DAYS before today. Advisory:
// it never counts as a question, so the questions stay free of the clock. A record with no reviewed_on never ages.
const AGING = ['experimental', 'superseded', OUTSIDE_CHOICE];
export function recheckDue(catalogue, facts, raised, today) {
  const now = dayNumber(today);
  if (now === null) return [];
  return standingPicks(catalogue, facts, raised).flatMap(({ area, recorded, choice, state, recheck_when }) => {
    const reviewed = dayNumber(recorded.reviewed_on);
    if (!AGING.includes(state) || reviewed === null || now - reviewed <= RECHECK_DAYS) return [];
    return [{ domain: area.domain, area: area.id, choice, state, reviewed_on: recorded.reviewed_on,
      due_on: dayText(reviewed + RECHECK_DAYS + 1), days: now - reviewed, recheck_when }];
  });
}

// eng scan --rethink: every reasoned record, grouped revisit, recheck due, standing (an experimental, superseded or
// outside-catalogue pick not yet due), not-applicable and settled (default or proven), each beside the area's default
// options.
export function rethink(catalogue, facts, raised, due) {
  const groups = { revisit: [], recheck_due: [], standing: [], not_applicable: [], settled: [] };
  const revisits = new Map(raised.filter(q => q.kind === 'revisit').map(q => [`${q.domain}/${q.area}`, q]));
  const defaultNow = (area, ids) => area.options.filter(option => option.state === 'default' && !ids.includes(option.id))
    .map(option => ({ id: option.id, when: option.when, why: option.why ?? null, pointers: option.pointers }));
  const base = (area, recorded) => ({ domain: area.domain, area: area.id, ...(hasUsing(recorded) ? { using: recorded.using } : {}),
    reason: recorded.reason, reviewed_epoch: recorded.reviewed_epoch ?? null, reviewed_on: recorded.reviewed_on ?? null, epoch: area.epoch });
  const seen = new Set();
  for (const { area, recorded, choice, state, recheck_when } of standingPicks(catalogue, facts, raised)) {
    // A revisit is one entry per area; a recheck is one entry per pick, so an overdue pick in a revisited checklist
    // still shows beside its alternatives. A revisited area's other picks are not repeated as standing or settled.
    const key = `${area.domain}/${area.id}`, shifted = revisits.get(key);
    const overdue = due.find(d => d.domain === area.domain && d.area === area.id && d.choice === choice);
    if (shifted || choice === NOT_APPLICABLE) {
      if (!seen.has(key)) {
        seen.add(key);
        const ids = recordedIds(recorded);
        const picked = Array.isArray(recorded.choices) ? { choices: ids } : { choice: recorded.choice };
        if (shifted) groups.revisit.push({ ...base(area, recorded), ...picked, shifts: shifted.shifts, default_now: defaultNow(area, ids) });
        else groups.not_applicable.push({ ...base(area, recorded), ...picked });
      }
      if (!overdue) continue;
    }
    const entry = { ...base(area, recorded), choice, state };
    if (state === 'default' || state === 'proven') { groups.settled.push(entry); continue; }
    groups[overdue ? 'recheck_due' : 'standing'].push({ ...entry, ...(overdue ? { due_on: overdue.due_on, days: overdue.days } : {}),
      recheck_when, default_now: defaultNow(area, [choice]) });
  }
  return groups;
}

// The longest AGENTS.md verification/prose/short-agents-md allows: Claude Code's memory docs target under 200 lines.
export const AGENTS_MD_CEILING = 200;
// What a recorded option's contract says the files must show, checked on the facts alone: the drift notes for every
// recorded option the files contradict.
function contractProblems(ids, facts) {
  const out = [];
  const agentsLines = facts.verification.agents_md_lines;
  if (ids.includes('short-agents-md') && agentsLines > AGENTS_MD_CEILING)
    out.push(`recorded short-agents-md, but AGENTS.md is ${agentsLines} lines, over its ${AGENTS_MD_CEILING}-line ceiling`);
  const { dirs, convex_functions: functions, convex_unresolved: unresolved = [] } = facts.repo.layout;
  const absent = want => want.filter(dir => !dirs.includes(dir)).map(dir => `no ${dir}`);
  if (ids.includes('single-convex-app-layout')) {
    const gaps = [...absent(['apps/web/', 'packages/backend/', 'packages/domain/']),
      ...functions.filter(dir => !dir.startsWith('packages/backend/')).map(dir => `Convex functions in ${dir}, outside packages/backend/`),
      ...unresolved.map(dir => `Convex functions behind ${dir}, a link eng scan does not follow`)];
    if (gaps.length) out.push(`recorded single-convex-app-layout disagrees with the layout: ${gaps.join(', ')}`);
  }
  if (ids.includes('canonical-layout')) {
    const gaps = absent(['apps/', 'packages/']);
    if (gaps.length) out.push(`recorded canonical-layout disagrees with the layout: ${gaps.join(', ')}`);
  }
  return out;
}

// The silence rule: a recorded choice with a reason raises only drift. Drift is a recorded choice the graph rejects or
// lacks, or one that contradicts an unambiguous detection in the same area. With no reasoned record, a detected rejected
// option is a migrate question (a superseded one only joins the superseded block), and an area with options and no
// reasoned record is undecided.
export function questions(catalogue, facts) {
  const { options: detected, evidence: applicability, outside } = detections(facts);
  const decisions = facts.delivery.record.decisions;
  const oldShape = facts.delivery.record.old_shape;
  const oldAreas = legacyAreas(oldShape);
  const quietPython = nonWebPython(facts.stack);
  const quietJs = nonJsRepo(facts.stack, facts.verification.static_tools);
  const out = [];
  for (const area of catalogue.areas) {
    const recorded = decisions[area.id] ?? null;
    const shown = isRecorded(recorded) ? recorded : null;
    const seen = detected.get(area.id) ?? new Set();
    const notApplicable = shown?.choice === NOT_APPLICABLE;
    const recordedOutside = shown?.choice === OUTSIDE_CHOICE;
    const ids = recordedIds(shown);

    let drift = shown && choicesProblem(area, shown);
    if (drift) {
      // A malformed record still says nothing reliable, so it raises only its drift.
    } else if (shown && recordedOutside) {
      // What the files show never contradicts it: the repo says its tools are not the catalogue's, even when some match.
      const missing = [hasUsing(shown) ? null : 'using', hasReason(shown) ? null : 'reason'].filter(Boolean);
      if (missing.length) drift = `recorded ${OUTSIDE_CHOICE} needs ${missing.join(' and ')}: using: what the repo runs here; reason: why it stays outside the catalogue`;
    } else if (shown && notApplicable) {
      const evidence = area.id === 'release_cutting' ? releaseEvidence(facts.delivery)
        : [...seen, ...(applicability.get(area.id) ?? []), ...[...(outside.get(area.id) ?? [])].map(name => `${name} (outside catalogue)`)];
      if (evidence.length) drift = `recorded ${NOT_APPLICABLE} disagrees with the files: ${evidence.join(', ')}`;
    } else if (shown) {
      const problems = [];
      for (const id of ids) {
        const chosen = area.options.find(option => option.id === id);
        const renamed = renamedOption(area.id, id), moved = movedOption(area.id, id);
        if (!chosen) problems.push(`recorded ${id} is not in standard/${area.domain}/${area.id}.yml${renamed ? `; the 0.x id ${id} is now ${renamed}` : ''}${moved ? `; ${moved[1]} moved ${id} to ${moved[0]}: record it under decisions.${moved[0].split('/')[1]} instead` : ''}`);
        else if (chosen.state === 'rejected') problems.push(`recorded ${id} is rejected by the standard`);
      }
      // One pick contradicts any other detected option; a checklist only misses the detected options it does not list.
      const unlisted = [...seen].filter(id => !ids.includes(id));
      if (!problems.length && unlisted.length && (area.multi || !seen.has(ids[0])))
        problems.push(area.multi ? `the files show ${unlisted.join(', ')}, which choices does not list`
          : `recorded ${ids[0]} disagrees with the files: ${[...seen].join(', ')}`);
      problems.push(...contractProblems(ids, facts));
      if (problems.length) drift = problems.join('; ');
    }
    // A stamp is checked on any record present, so a partial record never hides a malformed one.
    const stamp = recorded && isMap(recorded) && stampProblem(area, recorded);
    if (stamp) drift = drift ? `${drift}; ${stamp}` : stamp;
    if (drift) out.push(question('drift', area, shown ?? recorded, drift));
    else if (shown && hasReason(shown)) {
      const shifted = revisit(area, shown);
      if (shifted) out.push(shifted);
    }
    if (recordedOutside) continue;
    if (notApplicable) {
      if (drift || hasReason(shown)) continue;
      out.push({ ...question('undecided', area, shown, `recorded ${NOT_APPLICABLE} has no reason`), matched: false });
      continue;
    }
    if (hasReason(shown)) continue;

    for (const option of area.options)
      if (option.state === 'rejected' && seen.has(option.id))
        out.push(question('migrate', area, shown, `files show ${option.id}: ${option.migrate_when ?? 'the standard rejects this option'}`));

    if (drift || (shown === null && oldAreas.has(area.id))) continue;
    if (!shown && followsRecord(area, facts)) continue;
    // What the files already show for this area rides on its question, so nobody measures it twice.
    const files = applicability.get(area.id) ?? new Set();
    const others = [...(outside.get(area.id) ?? [])];
    const hint = seen.size || files.size || others.length
      ? { options: [...seen], files: [...files], ...(others.length ? { outside_catalogue: others } : {}) } : undefined;
    // An optional area (workload-scoped, such as stack/olap) stays silent until the files show it or the record names it:
    // no detected option, no applicability evidence, no outside-catalogue framework and no record at all, even a
    // malformed one. Once matched or recorded, every rule above and below applies unchanged.
    if (area.optional && !hint && recorded === null) continue;
    // The same silence, for the web and app areas of a non-web Python repo.
    if (quietPython && PYTHON_OPS_QUIET.has(area.id) && !hint && recorded === null) continue;
    // And for the JS/TS-only areas of a repo with no JS toolchain.
    if (quietJs && JS_ONLY_QUIET.has(area.id) && !hint && recorded === null) continue;
    // matched: the files already show one of the area's options, so the answer is likely a confirm-and-record, not a gap.
    if (area.options.length)
      out.push({ ...question('undecided', area, shown, shown ? `recorded ${ids.join(', ')} has no reason` : 'no decision recorded', hint), matched: seen.size > 0 });
  }

  for (const key of Object.keys(decisions))
    if (!findArea(catalogue, key)) {
      const renamed = renamedArea(key), folded = foldedArea(key);
      const target = folded && findArea(catalogue, folded);
      // Only catalogue picks move; not-applicable or anything else under the old key has nothing to carry over.
      const picks = target ? recordedIds(decisions[key]).filter(id => target.options.some(option => option.id === id)) : [];
      const fold = !target ? '' : picks.length
        ? `; 0.60.0 folded ${key} into ${target.domain}/${target.id}, a checklist whose options now include its old ones: list ${picks.join(', ')} in decisions.${target.id}.choices beside any pick it already holds (one list, replacing a choice: there), keep both reasons, then delete decisions.${key}`
        : `; 0.60.0 folded ${key} into ${target.domain}/${target.id}, and this record holds none of its options: delete decisions.${key}, and answer decisions.${target.id} if it is still undecided`;
      out.push(unknownKey(catalogue, key, `decisions.${key} is not an area in standard/<domain>/<area>.yml${renamed ? `; the 0.x area ${key} is now ${renamed}: move it to decisions.${renamed}` : ''}${fold}`));
    }

  if (oldShape.length) out.push(legacyRecord(catalogue, oldShape));
  return out;
}

// The live pointers for the options a recorded choice or a detected tool names, plus every option a migrate or revisit
// question names. --all-pointers widens that to every option any question names, undecided questions included.
export function pointers(catalogue, raised, facts, allPointers = false) {
  const { options: detected } = detections(facts);
  const decisions = facts.delivery.record.decisions;
  const oldAreas = allPointers && raised.some(q => q.domain === 'legacy' && q.area === 'record')
    ? legacyAreas(facts.delivery.record.old_shape) : new Set();
  const used = [];
  for (const area of catalogue.areas) {
    const ids = new Set(detected.get(area.id) ?? []);
    if (oldAreas.has(area.id)) for (const option of area.options) ids.add(option.id);
    for (const id of recordedIds(decisions[area.id])) ids.add(id);
    for (const raisedQuestion of raised) {
      if (!allPointers && raisedQuestion.kind !== 'migrate' && raisedQuestion.kind !== 'revisit') continue;
      if (raisedQuestion.domain === area.domain && (renamedArea(raisedQuestion.area) ?? foldedArea(raisedQuestion.area) ?? raisedQuestion.area) === area.id)
        for (const option of raisedQuestion.options) ids.add(option.id);
    }
    for (const option of area.options)
      if (ids.has(option.id))
        used.push({ domain: area.domain, area: area.id, option: option.id, state: option.state, pointers: option.pointers });
  }
  return used;
}

// With no eng.config.yml here, the nearest one in a parent folder up to the git root (the nearest folder with a .git
// entry, checked by name), as a path relative to root; else null. Outside a git checkout nothing bounds the walk, so it
// reports nothing. A scan from src/ then says which repo it is not.
export function nearestConfig(root, io = fs) {
  const r = reader(io);
  const start = path.resolve(root);
  if (r.kind(path.join(start, 'eng.config.yml')) === 'file') return null;
  const parents = [];
  for (let dir = start; r.kind(path.join(dir, '.git')) === 'absent'; dir = path.dirname(dir)) {
    if (path.dirname(dir) === dir) return null;
    parents.push(path.dirname(dir));
  }
  const found = parents.find(dir => r.kind(path.join(dir, 'eng.config.yml')) === 'file');
  return found ? path.relative(start, path.join(found, 'eng.config.yml')) : null;
}

// home is where the machine's harness skill roots live (os.homedir(), which reads HOME); it feeds only `machine`, never
// a question, so the same repo raises the same questions on every machine. today (YYYY-MM-DD) feeds only the advisory
// recheck_due block and --rethink, never a question; with none, nothing ages.
export function scan(root, catalogue = loadCatalogue(), io = fs, allPointers = false, home = os.homedir(), today = null, withRethink = false) {
  const facts = collectFacts(root, io);
  const raised = questions(catalogue, facts);
  const due = recheckDue(catalogue, facts, raised, today);
  return {
    nearest_config: nearestConfig(root, io), machine: { pstack: machinePstack(home, io) }, facts, questions: raised,
    experimental: experimental(catalogue, facts),
    superseded: superseded(catalogue, facts), outside_catalogue: outsideCatalogue(catalogue, facts), pointers: pointers(catalogue, raised, facts, allPointers),
    recheck_due: due,
    ...(withRethink ? { rethink: rethink(catalogue, facts, raised, due) } : {}),
  };
}

// Every control character and the Unicode line and paragraph separators: a repo value never breaks a row or reaches the
// terminal raw.
const UNSAFE = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
export const escapeLine = line => line.replace(UNSAFE, c => {
  const n = c.charCodeAt(0);
  return n < 0x100 ? `\\x${n.toString(16).padStart(2, '0')}` : `\\u${n.toString(16)}`;
});

const value = v => (v === null || v === undefined ? 'none' : String(v));
const pointerText = pointersList => Object.entries(pointersList)
  .map(([key, value]) => `${key} ${Array.isArray(value) ? value.join(', ') : value}`).join('; ');

const short = sha => (sha ? sha.slice(0, 12) : 'no commit');
const gitText = git => {
  const at = git.branch ? `branch ${git.branch} at ${short(git.head)}` : git.detached ? `detached HEAD at ${short(git.head)}` : 'HEAD unreadable';
  if (!git.trunk) return `git: ${at}; no origin/main or origin/master ref, so trunk is unchecked`;
  if (git.matches_trunk) return `git: ${at}; matches ${git.trunk} as of the last fetch`;
  return `git: ${at}; warning: HEAD differs from ${git.trunk} at ${short(git.trunk_head)} (as of the last fetch): verify against trunk before reporting a gap as current`;
};

const pstackText = pstack => !pstack ? 'not checked'
  : `${pstack.found.length}/${PSTACK_SKILLS.length} core skills in user skill folders (${[
    ...(pstack.roots.length ? [pstack.roots.join(', ')] : []),
    ...(pstack.missing.length ? [`missing ${pstack.missing.join(', ')}`, 'plugin installs not checked'] : [])].join('; ')})`;

// The mechanic skill in the package this scanner ships in; printed only in the human report, never in --json.
const MECHANIC = fileURLToPath(new URL('../skills/eng-mechanic/SKILL.md', import.meta.url));

export function summary(result, root) {
  const { facts, questions: raised, experimental: trying = [], superseded: archived = [], outside_catalogue: outside = [], pointers: used, recheck_due: due = [] } = result;
  const repo = facts.repo, stack = facts.stack, check = facts.verification, delivery = facts.delivery;
  const pm = stack.package_manager;
  const pythonDeps = stack.python.dependencies.length;
  const strict = check.tsconfig_strict === null && check.tsconfig_extends.length
    ? `unknown (extends ${check.tsconfig_extends.join(', ')})`
    : value(check.tsconfig_strict);
  const out = [
    `eng scan: ${root}`,
    ...(result.nearest_config ? [`note: no eng.config.yml here; the nearest is ${result.nearest_config}. Run eng scan from ${path.dirname(result.nearest_config)} to scan that repo.`] : []),
    `repo: eng.config.yml ${repo.has_eng_config ? 'yes' : 'no'}${repo.eng_version_pin ? ` (eng.version ${repo.eng_version_pin}, informational)` : ''}; workspace ${repo.workspace.monorepo ? `monorepo${repo.workspace.members.length ? ` (${repo.workspace.members.join(', ')})` : ''}` : 'single'}${repo.layout.dirs.length ? `; layout ${repo.layout.dirs.join(', ')}` : ''}${repo.layout.convex_functions.length ? `; Convex functions ${repo.layout.convex_functions.join(', ')}` : ''}${repo.layout.convex_unresolved?.length ? `; Convex paths not followed ${repo.layout.convex_unresolved.join(', ')}` : ''}`,
    ...(repo.git ? [gitText(repo.git)] : []),
    `stack: package manager ${value(pm.id)}${pm.lockfile ? ` (${pm.lockfile})` : ''}; node ${value(stack.runtimes.node)}; rust ${stack.runtimes.rust ? 'yes' : 'no'}; python ${stack.python.declared ? 'yes' : 'no'}; dependencies ${stack.dependencies.length + stack.dev_dependencies.length + pythonDeps}${pythonDeps ? ` (${pythonDeps} python)` : ''}; infra ${stack.infra.length ? stack.infra.join(', ') : 'none'}${stack.secrets?.length ? `; secrets ${stack.secrets.join(', ')}` : ''}${stack.env_files?.length ? `; env files ${stack.env_files.join(', ')} (names only)` : ''}`,
    `verification: tsconfig strict ${strict}; static ${check.static_tools.join(', ') || 'none'}; test configs: ${check.test_configs.join(', ') || 'none'}; e2e ${check.e2e_configs.join(', ') || 'none'}; .tla ${check.tla_files.length}; AGENTS.md ${value(check.agents_md_lines)} lines${check.agents_md_bytes === null ? '' : ` (${(check.agents_md_bytes / 1000).toFixed(1)} KB)`}; CLAUDE.md ${check.claude_md ? 'yes' : 'no'}; skill dirs ${check.skill_dirs.map(dir => !check.skill_dir_counts || !(dir in check.skill_dir_counts) ? dir : `${dir} (${check.skill_dir_counts[dir] ?? 'not counted'})`).join(', ') || 'none'}${check.skill_dirs_fragmented ? ' (fragmented)' : ''}${check.ratchet_files?.length ? `; ratchet baselines ${check.ratchet_files.join(', ')}` : ''}`,
    `pstack: ${pstackText(result.machine?.pstack)}${check.repo_pstack_skills.length ? `; vendored ${check.repo_pstack_skills.join(', ')}` : ''}; repo verify skills ${check.repo_verify_skills.join(', ') || 'none'}; formal verify skills ${check.repo_formal_verify_skills.join(', ') || 'none'}; scheduled verification ${check.scheduled_verification.join(', ') || 'none'}`,
    `delivery: workflows ${delivery.workflows.map(w => `${w.file}${w.runs_on.length ? ` [${w.runs_on.join(', ')}]` : ''} on ${w.on.join(', ') || 'none'}`).join(', ') || 'none'}; PR gate ${delivery.pr_gate ? 'yes' : 'no'}; .buildkite ${delivery.buildkite ? 'yes' : 'no'}; release ${delivery.release_tooling.join(', ') || 'none'}; decisions ${Object.keys(delivery.record.decisions).length}`,
  ];
  // revisit joins the count only when one is raised, so a report with none reads exactly as it did before the kind existed.
  const counts = KINDS.filter(kindName => kindName !== 'revisit' || raised.some(q => q.kind === kindName))
    .map(kindName => `${raised.filter(q => q.kind === kindName).length} ${kindName}`);
  out.push('', `questions: ${raised.length} (${counts.join(', ')}).`);
  if (delivery.record.baseline_pass)
    out.push('baseline pass: this record has the pre-0.30 shape and no decisions. Record what the repo already runs, fix the Tier 1 safety floor now, and raise Tier 2 stack or layout rewrites only as opt-in calls (brownfield.md).');
  // Undecided areas whose files already show an option print first, under their own header, so a first scan separates
  // confirm-and-record answers from real gaps. With none, the block reads exactly as before.
  const blocks = KINDS.flatMap(kindName => {
    const group = raised.filter(q => q.kind === kindName);
    if (kindName !== 'undecided' || !group.some(q => q.matched)) return [[`${kindName}:`, group]];
    return [[`undecided, files already show an option (${group.filter(q => q.matched).length}): confirm in the code, then record`, group.filter(q => q.matched)],
      [`undecided, nothing detected (${group.filter(q => !q.matched).length}):`, group.filter(q => !q.matched)]];
  });
  for (const [header, group] of blocks) {
    if (!group.length) continue;
    out.push(header);
    for (const q of group) {
      const found = [...(q.detected?.options ?? []), ...(q.detected?.outside_catalogue ?? []).map(name => `${name} (outside catalogue)`)];
      const seen = [...(found.length ? [`detected: ${found.join(', ')}`] : []),
        ...(q.detected?.files.length ? [`files: ${q.detected.files.join(', ')}`] : [])];
      out.push(`  ${q.domain ? `${q.domain}/` : ''}${q.area}: ${q.question} (${[q.note, ...seen].join('; ')})`);
      if (q.options.length) out.push(`    options${q.multi ? ' (a checklist: record choices: [every id it runs])' : ''}: ${q.options.map(option => `${option.id} ${option.state}`).join(', ')}`);
    }
  }
  if (!isRecorded(delivery.record.decisions.release_cutting) && privateRelease(facts))
    out.push('', 'skipped: delivery/release_cutting (private package)');
  for (const [name, list] of [['experimental', trying], ['superseded', archived]]) {
    if (!list.length) continue;
    out.push('', `${name}: ${list.length}.`);
    for (const entry of list)
      out.push(`  ${entry.domain}/${entry.area}/${entry.choice}: ${entry.note}`);
  }
  if (outside.length) {
    out.push('', `outside-catalogue: ${outside.length}.`);
    for (const entry of outside)
      out.push(`  ${entry.domain}/${entry.area}: using ${entry.using} (${entry.reason})`);
  }
  if (due.length) {
    out.push('', `recheck due: ${due.length} (advisory; not counted in questions).`);
    for (const entry of due)
      out.push(`  ${entry.domain}/${entry.area}/${entry.choice} (${entry.state}): reviewed ${entry.reviewed_on}, ${entry.days} days ago; recheck_when: ${entry.recheck_when ?? 'Not stated in the catalogue.'}`);
  }
  out.push('', `pointers: ${used.length}.`);
  for (const pointer of used)
    out.push(`  ${pointer.domain}/${pointer.area}/${pointer.option} (${pointer.state}): ${pointerText(pointer.pointers)}`);
  // A cold agent that sees open questions finds the playbook that answers them, in this install of eng-standard.
  if (raised.length || due.length) out.push('', `mechanic: read ${MECHANIC} before answering these questions.`);
  if (result.rethink) out.push('', ...rethinkText(result.rethink));
  return out.map(escapeLine).join('\n');
}

const pickText = entry => entry.choices ? `choices ${entry.choices.join(', ')}` : entry.choice;
const defaultText = (alternatives, indent) => alternatives.length
  ? alternatives.flatMap(option => [`${indent}default now: ${option.id} (when: ${option.when})`,
    ...(option.why ? [`${indent}  why: ${option.why}`] : []), `${indent}  pointers: ${pointerText(option.pointers)}`])
  : [`${indent}default now: none besides this pick`];

function rethinkText(groups) {
  const sizes = [['revisit', groups.revisit], ['recheck due', groups.recheck_due], ['standing', groups.standing],
    ['not-applicable', groups.not_applicable], ['settled', groups.settled]];
  const out = [`rethink: ${sizes.reduce((n, [, list]) => n + list.length, 0)} entries (${sizes.map(([name, list]) => `${list.length} ${name}`).join(', ')}).`];
  const stamp = entry => `reviewed epoch ${entry.reviewed_epoch ?? 1}, now ${entry.epoch}; reviewed_on ${entry.reviewed_on ?? 'never'}`;
  const using = entry => (entry.using ? ` using ${entry.using}` : '');
  if (groups.revisit.length) out.push('revisit:');
  for (const entry of groups.revisit) {
    out.push(`  ${entry.domain}/${entry.area}: ${pickText(entry)}${using(entry)}; ${stamp(entry)}`,
      ...entry.shifts.map(shift => `    shift ${shift.epoch} (${shift.release}): ${shift.note}`),
      `    reason: ${entry.reason}`, ...defaultText(entry.default_now, '    '));
  }
  for (const [name, list] of [['recheck due', groups.recheck_due], ['standing', groups.standing]]) {
    if (list.length) out.push(`${name}:`);
    for (const entry of list)
      out.push(`  ${entry.domain}/${entry.area}/${entry.choice} [${entry.state}]${using(entry)}: ${stamp(entry)}${entry.days ? ` (${entry.days} days ago)` : ''}`,
        `    recheck_when: ${entry.recheck_when ?? 'Not stated in the catalogue.'}`, `    reason: ${entry.reason}`, ...defaultText(entry.default_now, '    '));
  }
  if (groups.not_applicable.length) out.push('not-applicable:');
  for (const entry of groups.not_applicable) out.push(`  ${entry.domain}/${entry.area}: ${stamp(entry)}; reason: ${entry.reason}`);
  if (groups.settled.length) out.push('settled:');
  for (const entry of groups.settled) out.push(`  ${entry.domain}/${entry.area}/${entry.choice}: ${stamp(entry)}`);
  return out;
}

// The line parsers, for the property tests in test/parsers-property.test.mjs only: no command imports them.
export const internals = { tomlLine, tomlCode, tomlTable, tableOrChild, tomlString, gems, cargoBin, shellSegments, bech32Data, sshValid };
