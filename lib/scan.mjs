// The OBD-II scanner: deterministic facts read from a repo's files, the questions they raise against the five domain
// graphs, and the live pointers for every option the repo uses or a question names. It reads config, manifest and
// lockfiles, and as plain text a few more (scripts/ and bin/ for a commit status, a Python script's PEP 723
// header), through one reader (default node:fs) that it only stats, lists and reads: no source parse, no check, no
// command, no git command, no network, no dotfile in a script folder, and it writes nothing. Outside the repo it only
// stats PStack's six skill names under HOME, and, for a linked worktree, reads the HEAD and ref files its `.git` file
// points at.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYaml } from './yaml.mjs';
import { FULL_VERSION, LANGUAGES, SETTLED, SETTLED_PACKAGES, SEVERITIES, advisoryRows, compareVersions, findArea, gainRows, openStore } from './catalogue.mjs';
import { RUNTIMES, mayRun, statedRuntimes } from './runtimes.mjs';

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
// The area 0.65.0 retired by splitting it in three: each old option, as the pick it became in each new area. A record
// under the retired key is drift that spells out the picks to record, never a crash and never silently dropped.
const SPLIT_AREAS = {
  native_terminal: {
    release: '0.65.0',
    domain: 'stack',
    question: 'Which mobile, desktop and terminal UI stacks should this repo use?',
    into: ['mobile', 'desktop', 'terminal_ui'],
    options: {
      'electron-expo-effect-cli-opentui': { mobile: 'expo-react-native', desktop: 'electron', terminal_ui: 'opentui-effect-cli' },
      rune: { desktop: 'rune' },
      'effect-ui-native-opentui': { mobile: 'effect-ui-native', terminal_ui: 'effect-ui-opentui' },
    },
  },
  // 0.70.0 made security a domain of its own. Each old option lives in exactly one of its areas (parts), so a record's
  // picks carry over as they are (carryOver), and only a record that says less than that is drift.
  security: {
    release: '0.70.0',
    domain: 'security',
    question: 'How should this repo handle supply chain, edge and abuse, app and CI, and agent security?',
    into: ['supply_chain', 'edge_and_abuse', 'app_and_ci', 'agent_trust'],
    parts: {
      supply_chain: ['pnpm-supply-chain-defaults', 'uv-supply-chain-defaults', 'cargo-deny', 'osv-scanner', 'install-firewall', 'trivy'],
      edge_and_abuse: ['unknown-path-shield'],
      app_and_ci: ['secrets-history-scan', 'authz-boundary-tests', 'zizmor-workflow-scan', 'opengrep', 'aikido-platform'],
      agent_trust: ['agent-trust-boundary', 'agent-skill-integrity', 'sandchest'],
    },
  },
};
const splitArea = key => (Object.hasOwn(SPLIT_AREAS, key) ? SPLIT_AREAS[key] : undefined);
// Where a split's old option went, by its id: { <new area>: <option there> }. With parts the id is unchanged.
const splitInto = (split, id) => split.options ? split.options[id]
  : Object.fromEntries(Object.entries(split.parts).filter(([, ids]) => ids.includes(id)).map(([area]) => [area, id]));
// The split keys, for the schema: a not-applicable record under one still answers every area it became (carryOver).
export const SPLIT_KEYS = Object.keys(SPLIT_AREAS);
// The split keys whose picks carry over too, each with the option ids it held.
export const SPLIT_PICKS = Object.fromEntries(Object.entries(SPLIT_AREAS).filter(([, split]) => split.parts).map(([key, split]) => [key, Object.values(split.parts).flat()]));
// The areas a release dropped with no successor, by the release: the question is no longer asked, so any record under
// one has nothing left to answer and is never drift.
const DROPPED_AREAS = { install_shape: '0.69.0' };
const droppedArea = key => Object.hasOwn(DROPPED_AREAS, key);
export const DROPPED_KEYS = Object.keys(DROPPED_AREAS);
// Where each retired or renamed key's answer goes, by area id: a release that drops an area key adds it to one of the maps.
export const CARRY_OVER = {
  ...Object.fromEntries(Object.entries(RENAMED_AREAS).map(([key, to]) => [key, [to]])),
  ...Object.fromEntries(Object.entries(FOLDED_AREAS).map(([key, to]) => [key, [to]])),
  ...Object.fromEntries(Object.entries(SPLIT_AREAS).map(([key, split]) => [key, split.into])),
  ...Object.fromEntries(DROPPED_KEYS.map(key => [key, []])),
};
// Every retired area key, with where it went: eng-config.schema.json refuses a record there, but for a split key's
// not-applicable, which eng scan carries over, and any record under a dropped key, as it refuses every
// record eng scan calls drift, but its description names the move, so an editor shows the migration.
export const RETIRED_AREAS = {
  ...Object.fromEntries(Object.entries(FOLDED_AREAS).map(([key, to]) => [key, `0.60.0 folded it into verification/${to}`])),
  ...Object.fromEntries(Object.entries(SPLIT_AREAS).map(([key, split]) => [key, `${split.release} split it into ${split.into.map(id => `${split.domain}/${id}`).join(', ')}`])),
  ...Object.fromEntries(Object.entries(DROPPED_AREAS).map(([key, release]) => [key, `${release} dropped it: the standard no longer asks this`])),
};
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
// The package name eng ships under, which a repo never depends on.
const ENG_PACKAGE = '@slayteksystems/eng-standard';
// This release, read once: a recorded eng.version is compared with it only to say how far behind the pin is.
const ENG_VERSION = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version;
// The top-level keys an eng-standard record can hold, in any release: an eng.config.yml with none of them belongs to
// another tool (a module's own switches, say), so eng reads it as no record and says so.
const ENG_KEYS = ['eng', 'decisions', 'stack', 'project', 'shape'];
// What kind of repo this is (eng.config.yml `shape:`, default app). A non-app shape leaves the app areas it has no use
// for silent, like an optional area, until the files show one of them or the record names it.
export const SHAPES = ['app', 'static-site', 'cli-ops', 'library-plugin', 'docs'];
const APP_AREAS = ['backend', 'data', 'database', 'system_of_record', 'business_logic', 'auth', 'email'];
const SHAPE_QUIET = {
  app: new Set(),
  'static-site': new Set(APP_AREAS),
  docs: new Set([...APP_AREAS, 'boundaries', 'data_shape', 'errors']),
  'library-plugin': new Set([...APP_AREAS, 'web_ui', 'hosting', 'environments', 'observability', 'pre_prod_gates']),
  'cli-ops': new Set([...APP_AREAS, 'web_ui', 'hosting']),
};
// The shapes in which an area's file hints count for nothing: a tool, a library or a docs repo serves no app to attack
// and has no product UI to design.
const NO_APP = new Set(['cli-ops', 'library-plugin', 'docs']);
const DESIGN_AREAS = ['primitives_and_tokens', 'interaction_and_a11y', 'visual_verification'];
const MUTED_HINTS = Object.fromEntries(['edge_and_abuse', ...DESIGN_AREAS].map(area => [area, NO_APP]));
// What shows a repo draws a web UI: a library that renders to a browser page, a Svelte config or a plain HTML page.
// react alone does not (Ink and React Native use it), nor does solid-js (terminal UIs use it).
const WEB_UI_DEPS = ['react-dom', 'preact', 'svelte', '@sveltejs/kit', 'vue', 'astro', 'next', 'nuxt', '@remix-run/react', '@tanstack/react-start', '@solidjs/start',
  '@angular/core', 'lit', '@tailwindcss/vite', '@tailwindcss/cli'];
const HTML_ENTRIES = ['index.html', 'public/index.html'];
// The packages whose declared and locked versions a shift can be settled by (settled_by in standard/<domain>/<area>.json).
export const VERSIONED = SETTLED_PACKAGES;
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
// A merge gate that is not a GitHub Actions PR workflow: a local conductor's check graph, Buildkite, a pre-push hook,
// or a script that posts commit statuses (postsStatus, callsStatus). Reading statuses, or printing the endpoint, is no
// gate.
const PRE_PUSH_FILES = ['.husky/pre-push', '.githooks/pre-push', '.git-hooks/pre-push', 'hooks/pre-push'];
// In scripts/ and bin/ only these script formats are opened, and only to find a script that posts a commit status (a
// merge gate): a shell script's command lines, or a program's process and API calls.
// Any other name (an extensionless file, an env or credentials export, notes) is never read.
const SHELL_SCRIPT = /\.(?:sh|bash|zsh)$/;
const CODE_SCRIPT = /\.(?:[cm]?js|[cm]?ts|py|rb)$/;
const RUNNER_DIRS = ['scripts', 'bin'];
const MAX_RUNNER_FILES = 64;
const MAX_TEXT_BYTES = 262144;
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
  // A file's text only when it is a regular file no larger than MAX_TEXT_BYTES: for script folders and Python files,
  // where a large file is never a config.
  const smallText = file => {
    try { if (io.lstatSync(file).size > MAX_TEXT_BYTES) return null; } catch { return null; }
    return text(file);
  };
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
  return { kind, bytes, text, smallText, json, names, entries, isFile, isDir, fileOrLink, realpath, repoFolder };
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
    if ((/^(drizzle\.config|svelte\.config|railway|wrangler)\./.test(name) || /^docker-compose.*\.ya?ml$/.test(name)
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
  // A Wrangler config that binds an R2 bucket (stack/object_storage/cloudflare-r2): a nonempty r2_buckets binding, read
  // as text with comments dropped. A name that speaks of secrets (wrangler.secrets.toml) is never opened.
  for (const name of r.names(root))
    if (WRANGLER_NAME.test(name) && !secretName(name) && r.isFile(root, name) && r2Binding(name, r.smallText(path.join(root, name)) ?? ''))
      found.push(`${prefix}${name} (r2_buckets)`);
  return found.sort();
}
// wrangler.toml, wrangler.json(c), and dotted variants (wrangler.staging.toml). Each dotted part holds no dot, so the
// parts never compete for one and a long name costs linear time.
const WRANGLER_NAME = /^wrangler(?:\.[^./]+)*\.(?:toml|jsonc?)$/;
// A bucket binding is an r2_buckets entry with a nonempty binding name: in TOML a [[r2_buckets]] (or
// [[env.<name>.r2_buckets]]) table holding `binding = "..."`, or an inline `r2_buckets = [{ binding = "..." }]`; in JSON
// or JSONC an r2_buckets array, at the top or under env.<name>, holding an object with a binding string. Multiline
// strings and comments never count: the structure is read from the lexed text with strings blanked, and a value from
// the text itself. One forward pass over the lines.
function r2Binding(name, text) {
  if (name.endsWith('.toml')) {
    const { code, masked } = lex(text, true);
    const codeLines = code.split('\n'), maskedLines = masked.split('\n');
    // The nonempty string a `binding =` key at `at` holds, in a line or an inline table.
    const bindingAt = (source, at) => { const value = argAt(source, at)?.value; return typeof value === 'string' && value.trim() !== ''; };
    // inlineOk: the current table can hold an inline r2_buckets (the root or an [env.<name>] table); a header it cannot
    // read (an odd quoted key) matches nothing.
    let inlineOk = true, inBucket = false;
    for (let i = 0; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      const header = tomlHeader({ code: codeLines[i], masked: line });
      if (header) {
        const keys = header.keys;
        inlineOk = !header.array && keys !== null && keys.length === 2 && keys[0] === 'env';
        inBucket = header.array && keys !== null
          && ((keys.length === 1 && keys[0] === 'r2_buckets') || (keys.length === 3 && keys[0] === 'env' && keys[2] === 'r2_buckets'));
        continue;
      }
      const binding = /^[ \t]*binding[ \t]*=[ \t]*/.exec(line);
      if (inBucket && binding && bindingAt({ code: codeLines[i], masked: line }, binding[0].length)) return true;
      // An inline array of tables, on the root or an environment, never a [vars] value.
      const inline = /^[ \t]*r2_buckets[ \t]*=[ \t]*\[/.exec(line);
      if (inline && inlineOk)
        for (const key of line.matchAll(/[{,][ \t]*binding[ \t]*=[ \t]*/g))
          if (bindingAt({ code: codeLines[i], masked: line }, key.index + key[0].length)) return true;
    }
    return false;
  }
  let doc;
  try { doc = JSON.parse(jsCode(text).replace(/,(\s*[}\]])/g, '$1')); } catch { return false; }
  const bound = config => isMap(config) && Array.isArray(config.r2_buckets)
    && config.r2_buckets.some(bucket => isMap(bucket) && typeof bucket.binding === 'string' && bucket.binding.trim() !== '');
  return bound(doc) || (isMap(doc) && isMap(doc.env) && Object.values(doc.env).some(bound));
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

// A workspace glob as a matcher for a repo-relative folder: `*` and `?` stay inside one folder name, `**` spans any
// number of folders. A leading ./ and trailing / are dropped. Matching is by segment, with the iterative wildcard
// walk inside a name and a table over segments, so it costs at most the pattern's length times the path's, never
// backtracking. Its test answers true or false, or null where syntax it does not read could decide.
const nameMatches = (glob, name) => {
  let g = 0, s = 0, star = -1, mark = 0;
  while (s < name.length) {
    if (g < glob.length && (glob[g] === '?' || glob[g] === name[s])) { g++; s++; }
    else if (g < glob.length && glob[g] === '*') { star = g++; mark = s; }
    else if (star >= 0) { g = star + 1; s = ++mark; }
    else return false;
  }
  while (glob[g] === '*') g++;
  return g === glob.length;
};
function globMatcher(pattern) {
  const glob = pattern.trim().replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
  if (!glob) return { test: () => false };
  const parts = glob.split('/').filter(part => part !== '.');
  // Syntax it does not read (braces, classes, extglobs, a second negation): the literal folders in front still rule a
  // path out (packages/{web,api} never names apps/demo); one they allow is unknown (null).
  if (/[{}[\]()!+@\\]/.test(glob)) {
    const literal = [];
    for (const part of parts) { if (/[*?{}[\]()!+@\\]/.test(part)) break; literal.push(part); }
    return { test: dir => (literal.every((part, i) => dir.split('/')[i] === part) ? null : false) };
  }
  return {
    test(dir) {
      const names = dir.split('/');
      // can[i][j]: pattern parts from i match path names from j.
      let next = new Array(names.length + 1).fill(false);
      next[names.length] = true;
      for (let i = parts.length - 1; i >= 0; i--) {
        const now = new Array(names.length + 1).fill(false);
        for (let j = names.length; j >= 0; j--)
          now[j] = parts[i] === '**' ? next[j] || (j < names.length && now[j + 1])
            : j < names.length && nameMatches(parts[i], names[j]) && next[j + 1];
        next = now;
      }
      return next[0];
    },
  };
}
// A folder's pnpm-workspace.yaml as a map, empty when there is none or it does not parse.
function pnpmWorkspace(r, root) {
  try {
    const read = parseYaml(r.text(path.join(root, 'pnpm-workspace.yaml')) ?? '');
    return isMap(read) ? read : {};
  } catch { return {}; }
}
const pnpmWorkspacePatterns = (r, root) => texts(pnpmWorkspace(r, root).packages);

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

// Python with no manifest: .py files by name in the root and in folders up to PY_DEPTH below it (src/<package>/,
// tests/unit/), skipping hidden, build and virtualenv folders, never following a link, and listing at most PY_MAX_DIRS
// folders; the test suites among them (test_*.py, *_test.py, conftest.py); and the PEP 723 inline metadata block
// (`# /// script` ... `# ///`) atop a script in the root, scripts/, bin/ or tools/, read as text up to MAX_SCRIPT_READS
// files. A hidden .py file is never counted or opened. A block's `dependencies = [...]` counts as declared and runtime
// dependencies alike.
const PY_SKIP_DIRS = new Set([...TLA_SKIP_DIRS, 'venv', 'vendor', '__pycache__', 'site-packages']);
const PY_SCRIPT_DIRS = ['', 'scripts', 'bin', 'tools'];
const PY_DEPTH = 3;
const PY_MAX_DIRS = 200;
const MAX_SCRIPT_READS = 64;
// A script whose name speaks of secrets (credentials.sh, set-env.sh, deploy-key.py, tokens.mjs) is never opened, here
// or among runner scripts: it may export one.
const SECRET_NAME = /(?:^|[-_.])(?:secrets?|credentials?|creds|tokens?|passw(?:or)?ds?|keys?|env|dotenv)(?:[-_.]|$)/i;
// camelCase, PascalCase and acronym boundaries split into parts first, so loadSecrets.ts, exportCredentials.py,
// loadAPIKeys.ts and exportAWSCredentials.py are secret names too.
const secretName = name => SECRET_NAME.test(name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z])([A-Z][a-z])/g, '$1-$2'));
const PY_TEST = /^(?:test_.+|.+_test|conftest)\.py$/;
function pep723(text) {
  const lines = (text ?? '').split(/\r?\n/);
  const start = lines.findIndex(line => /^# \/\/\/ script\s*$/.test(line));
  if (start < 0) return null;
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (/^# \/\/\/\s*$/.test(line)) return body.join('\n');
    if (line !== '#' && !line.startsWith('# ')) return null;
    body.push(line.slice(2));
  }
  return null;
}
function pythonSources(r, root) {
  // Breadth first, so the cap keeps the shallow folders.
  const dirs = [''];
  for (let i = 0; i < dirs.length && dirs.length < PY_MAX_DIRS; i++) {
    const dir = dirs[i];
    if (dir && dir.split('/').length >= PY_DEPTH) continue;
    for (const entry of r.entries(dir ? path.join(root, dir) : root).sort((a, b) => a.name.localeCompare(b.name)))
      if (entry.isDirectory() && !entry.name.startsWith('.') && !PY_SKIP_DIRS.has(entry.name) && dirs.length < PY_MAX_DIRS)
        dirs.push(dir ? `${dir}/${entry.name}` : entry.name);
  }
  const sources = [], tests = [], scripts = [], scriptDeps = new Set();
  let reads = 0;
  for (const dir of dirs) {
    const at = dir ? path.join(root, dir) : root;
    const files = r.names(at).filter(name => name.endsWith('.py') && !name.startsWith('.') && r.isFile(root, dir ? `${dir}/${name}` : name));
    if (!files.length) continue;
    // Named by top-level folder: src/*.py for its own files, src/**/*.py for a deeper one.
    sources.push(!dir ? '*.py' : dir.includes('/') ? `${dir.split('/')[0]}/**/*.py` : `${dir}/*.py`);
    if (files.some(name => PY_TEST.test(name))) tests.push(dir ? `${dir}/` : './');
    if (!PY_SCRIPT_DIRS.includes(dir)) continue;
    for (const name of files) {
      if (secretName(name)) continue;
      if (reads >= MAX_SCRIPT_READS) break;
      reads++;
      const block = pep723(r.smallText(path.join(at, name)));
      if (block === null) continue;
      scripts.push(dir ? `${dir}/${name}` : name);
      for (const dep of pyprojectDependencies(`[project]\n${block}`)) scriptDeps.add(dep);
    }
  }
  return { sources: [...new Set(sources)], tests, scripts, scriptDeps: [...scriptDeps].sort() };
}

function pythonFacts(r, root) {
  const pyproject = r.text(path.join(root, 'pyproject.toml'));
  const requirements = r.text(path.join(root, 'requirements.txt'));
  const found = pythonSources(r, root);
  const declared = pyproject !== null || requirements !== null || found.scripts.length > 0;
  const dependencies = [...new Set([
    ...pyprojectDependencies(pyproject), ...requirementsDependencies(requirements), ...found.scriptDeps,
  ])].sort();
  // What detection reads, as on main: the manifests alone (pyproject.toml, requirements.txt), never a script block, and
  // runtime dependencies unknown only for the reasons main knew. A new 0.63.0 signal shows in the facts but names no
  // option.
  const manifestDependencies = [...new Set([...pyprojectDependencies(pyproject), ...requirementsDependencies(requirements)])].sort();
  const manifestUnknown = /^\s*-/m.test(requirements ?? '') || /^\s*dynamic\s*=\s*\[[^\]]*["']dependencies["']/m.test(pyproject ?? '')
    || r.isFile(root, 'setup.py') || r.isFile(root, 'setup.cfg');
  const detect = { declared: pyproject !== null || requirements !== null, dependencies: manifestDependencies,
    runtime_dependencies: manifestUnknown ? null
      : [...new Set([...pyprojectDependencies(pyproject, true), ...requirementsDependencies(requirements)])].sort() };
  const configs = [
    ...(r.isFile(root, 'pytest.ini') ? ['pytest.ini'] : []),
    ...(tableHeader(r.text(path.join(root, 'tox.ini')), 'pytest') ? ['tox.ini [pytest]'] : []),
    ...(tableHeader(r.text(path.join(root, 'setup.cfg')), 'tool:pytest') ? ['setup.cfg [tool:pytest]'] : []),
    ...(tomlTable(pyproject, 'tool.pytest.ini_options') ? ['pyproject.toml [tool.pytest.ini_options]'] : []),
    ...(tomlTable(pyproject, 'tool.pytest') ? ['pyproject.toml [tool.pytest]'] : []),
  ];
  // A pytest dependency is a test setup even when no config file states one, and so is a folder of test_*.py files
  // (pytest or unittest), as `<folder>/test_*.py`.
  if (dependencies.includes('pytest')) configs.push('pytest');
  configs.push(...found.tests.map(dir => `${dir === './' ? '' : dir}test_*.py`));
  // What production installs: a requirements.txt counts whole, since it cannot say which lines are dev-only. null when
  // the files cannot say: a requirements option line (`-r`, `-c`, `-e`, an index), dynamic dependencies in pyproject.toml,
  // or a setup.py or setup.cfg that may declare install_requires.
  const unknown = /^\s*-/m.test(requirements ?? '') || /^\s*dynamic\s*=\s*\[[^\]]*["']dependencies["']/m.test(pyproject ?? '')
    || r.isFile(root, 'setup.py') || r.isFile(root, 'setup.cfg')
    // Split requirements (requirements/base.txt, requirements-prod.txt) are not read, so what they install is unknown.
    || r.isDir(root, 'requirements') || r.names(root).some(name => /^requirements[-_.].+\.(?:txt|in)$/.test(name))
    // Nor is a Pipfile, or a uv workspace whose members declare their own.
    || r.isFile(root, 'Pipfile') || tomlTable(pyproject, 'tool.uv.workspace');
  const runtime = unknown ? null : [...new Set([
    ...pyprojectDependencies(pyproject, true), ...requirementsDependencies(requirements), ...found.scriptDeps,
  ])].sort();
  // Static tools by their config files or a manifest dependency, as on main.
  const staticTools = PYTHON_STATIC.filter(([, files, table, dep]) => files.some(file => r.isFile(root, file))
    || (table && tableOrChild(pyproject, table)) || manifestDependencies.includes(dep)).map(([id]) => id);
  // ty's diagnostic baseline: the path `baseline` names in ty's config, when that file exists. As in ty, a ty.toml
  // wins over pyproject.toml whole, so its [tool.ty] is not read even when ty.toml sets no baseline.
  const tyToml = r.text(path.join(root, 'ty.toml'));
  const baseline = tyToml !== null ? tomlString(tyToml, '', 'baseline') : tomlString(pyproject, 'tool.ty', 'baseline');
  const baselineFile = baseline?.replace(/^\.\//, '');
  const ratchets = baselineFile && !baselineFile.startsWith('/') && !baselineFile.split('/').includes('..')
    && r.isFile(root, baselineFile) ? [baselineFile] : [];
  const uvLock = r.isFile(root, 'uv.lock');
  // present: any Python at all, declared in a manifest or a script block, or only as .py files.
  return { present: declared || uvLock || found.sources.length > 0, declared, pyproject: pyproject !== null,
    dependencies, runtime_dependencies: runtime, uv_lock: uvLock, sources: found.sources, scripts: found.scripts,
    test_configs: [...new Set(configs)].sort(), static_tools: staticTools, ratchet_files: ratchets, detect };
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

const RELEASE_ACTIONS = new Set(['softprops/action-gh-release', 'ncipollo/release-action', 'googleapis/release-please-action',
  'google-github-actions/release-please-action', 'changesets/action']);
// A step that creates a GitHub Release: a release action, except changesets/action, which publishes (and so creates
// releases) only with a `publish` input and not with createGithubReleases: false (input names read in any case);
// without one it opens a version PR; and Release Please, which with skip-github-release: true opens version PRs only.
// A step or job switched off by a literal `if: false` runs nothing.
const disabled = node => isMap(node) && Object.hasOwn(node, 'if')
  && (node.if === false || /^\s*(?:\$\{\{\s*)?false\s*(?:\}\})?\s*$/i.test(String(node.if)));
function releaseStep(step) {
  if (typeof step.uses !== 'string' || disabled(step)) return false;
  const action = step.uses.split('@')[0].toLowerCase();
  if (!RELEASE_ACTIONS.has(action)) return false;
  const inputs = new Map(Object.entries(isMap(step.with) ? step.with : {}).map(([key, value]) => [key.toLowerCase(), value]));
  const isFalse = value => value === false || String(value).trim().toLowerCase() === 'false';
  const isTrue = value => value === true || String(value).trim().toLowerCase() === 'true';
  // Release Please with skip-github-release: true only opens version PRs.
  if (action.endsWith('/release-please-action')) return !isTrue(inputs.get('skip-github-release'));
  if (action !== 'changesets/action') return true;
  const publish = inputs.get('publish');
  return typeof publish === 'string' && publish.trim() !== '' && !isFalse(inputs.get('creategithubreleases'));
}
function workflows(r, root) {
  const dir = path.join(root, '.github/workflows');
  if (!r.isDir(root, '.github/workflows')) return [];
  return r.names(dir).filter(file => /\.ya?ml$/.test(file) && r.isFile(dir, file)).map(file => {
    const runsOn = [], commands = [], live = [], actions = [];
    let on = [];
    let tags = false, verifies = false, oidc = null, releases = false, doc = null;
    try {
      doc = parseYaml(r.text(path.join(dir, file)) ?? '');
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
        // A step or job switched off by a literal if: false runs nothing, so its commands are no evidence of a test
        // runner, a release or a legacy eng call. The secrets markers still read every command, as before 0.63.0.
        if (!disabled(job)) live.push(...steps.filter(step => !disabled(step)).map(step => step.run).filter(run => typeof run === 'string'));
        if (!disabled(job) && steps.some(releaseStep)) releases = true;
        // An action name is case-insensitive; a `docker://` image reference is kept as written, since its case matters.
        actions.push(...steps.map(step => step.uses).filter(uses => typeof uses === 'string')
          .map(uses => /^docker:\/\//i.test(uses) ? uses : uses.split('@')[0].toLowerCase()));
        const permissions = isMap(job) && Object.hasOwn(job, 'permissions') ? job.permissions : doc?.permissions;
        const federated = steps.map(federation).find(Boolean);
        if (idTokenWrite(permissions) && federated) oidc ??= federated;
      }
    } catch {}
    // A workflow that cuts a GitHub Release: one whose steps create a release, or a tag-triggered one named for release
    // or publish (a tag-triggered check run is not one).
    const release = (tags && /release|publish/i.test(file)) || releases
      || live.some(command => commandWords(command).some(words => words[0] === 'gh' && words[1] === 'release' && words[2] === 'create'
        && !words.includes('--help') && !words.includes('-h')));
    // Not enumerable, so the workflow facts keep their shape; collectFacts reads them into scheduled_verification,
    // release_workflows, the secrets markers (every command) and the test runners (live commands).
    return Object.defineProperties({ file, runs_on: [...new Set(runsOn)], on, tags },
      { verifies: { value: verifies }, commands: { value: commands }, live: { value: live }, actions: { value: actions }, oidc: { value: oidc },
        release: { value: release }, doc: { value: doc } });
  });
}

// The workflow leads of eng scan --leverage: what a workflow's own YAML shows that may be CI time spent twice. Each names
// the file and the jobs and says what was seen, never what it costs: only the run history says that. It reads the
// documents workflows() parsed and the scripts of manifests already read. An expression is not evaluated, so one that
// decides a rule raises nothing, and a job or step switched off by a literal if: false is no evidence.
const EXPRESSION = /\$\{\{[\s\S]*?\}\}/g;
const literal = value => typeof value === 'number' || (typeof value === 'string' && !value.includes('${{'));
// A name, or a command's word (deploy, run app:deploy; not cargo's --release), that says a workflow ships something.
const SHIPS = /(?:^|[^a-z])(?:release|publish|deploy)/i, SHIP_WORD = /(?:^|[:/])(?:release|publish|deploy)/i;
// A push filter that keeps a pull request's own branch from also running as a push.
const PUSH_FILTERS = ['branches', 'branches-ignore', 'tags', 'tags-ignore', 'paths', 'paths-ignore'];
const eventOf = (doc, name) => (isMap(doc.on) && isMap(doc.on[name]) ? doc.on[name] : {});
// Whether each push to a pull request starts the workflow: types: [closed] or [labeled] does not.
const onEachPush = (doc, name) => triggers(doc.on).includes(name)
  && (eventOf(doc, name).types === undefined || [eventOf(doc, name).types].flat().includes('synchronize'));
const holdsCancel = node => isMap(node.concurrency) && Object.hasOwn(node.concurrency, 'cancel-in-progress');
const liveJobs = doc => Object.entries(isMap(doc.jobs) ? doc.jobs : {}).filter(([, job]) => isMap(job) && !disabled(job))
  .map(([id, job]) => ({ id, job, steps: (Array.isArray(job.steps) ? job.steps : []).filter(step => isMap(step) && !disabled(step)) }));

// Each command a job runs with the folder it runs in, from working-directory: and any cd before it in the same step;
// dir is null when an expression or a variable names the folder.
function jobCommands(doc, { job, steps }) {
  const folder = node => (isMap(node.defaults) && isMap(node.defaults.run) ? node.defaults.run['working-directory'] : undefined);
  const join = (from, to) => (from === null || typeof to !== 'string' || /[$\u0000~]/.test(to) || path.posix.isAbsolute(to) ? null
    : path.posix.join(from, to).replace(/(.)\/$/, '$1'));
  return steps.filter(step => typeof step.run === 'string').flatMap(step => {
    let dir = join('.', step['working-directory'] ?? folder(job) ?? folder(doc) ?? '.');
    return rawWords(step.run.replace(EXPRESSION, UNKNOWN)).flatMap(words => {
      if (words[0] !== 'cd') return [{ dir, words }];
      dir = join(dir, words[1]);
      return [];
    });
  });
}

// A package manager call split into its command, its operands and the folder it names; null for any other command.
const MANAGERS = { npm: ['ci', 'clean-install', 'install', 'i'], pnpm: ['install', 'i'], yarn: ['install', undefined], bun: ['install', 'i'],
  vp: ['install', 'i'], uv: ['sync'], poetry: ['install'], bundle: ['install'] };
const FOLDER_OPTIONS = new Set(['--prefix', '--dir', '-C', '--cwd', '--directory']);
const SCOPE_OPTIONS = new Set(['--filter', '-F', '--workspace']);
const NO_INSTALL = new Set(['-g', '--global', '--lockfile-only', '--package-lock-only', '--dry-run', '-v', '--version', '-h', '--help']);
function managerCall(words) {
  const at = ['corepack', 'sfw', 'sudo', 'time'].includes(words[0]) ? 1 : 0, tool = words[at];
  if (!Object.hasOwn(MANAGERS, tool)) return null;
  const operands = [], flags = [];
  let folder = '.', scoped = false;
  for (let i = at + 1; i < words.length && !/^\d?[<>]/.test(words[i]) && words[i] !== '--'; i++) {
    if (!words[i].startsWith('-')) { operands.push(words[i]); continue; }
    const [flag, ...rest] = words[i].split('=');
    flags.push(flag);
    if (!FOLDER_OPTIONS.has(flag) && !SCOPE_OPTIONS.has(flag)) continue;
    const given = rest.length ? rest.join('=') : words[++i];
    if (SCOPE_OPTIONS.has(flag)) scoped = true;
    else folder = given === undefined || /[$\u0000]/.test(given) ? null : given;
  }
  return { tool, verb: operands[0], operands: operands.slice(1), flags, folder, scoped };
}
const callFolder = (dir, call) => (dir === null || call.folder === null ? null : path.posix.join(dir, call.folder).replace(/(.)\/$/, '$1'));
// The dependency install a command runs, as "<folder> <command>", or null: npm install -g x and npm install x add a
// tool, not the project's dependencies.
function installOf({ dir, words }) {
  const call = managerCall(words);
  if (!call || !MANAGERS[call.tool].includes(call.verb) || call.operands.length || call.flags.some(flag => NO_INSTALL.has(flag))) return null;
  const folder = callFolder(dir, call);
  return folder === null ? null : { folder, command: `${call.tool} ${call.verb ?? 'install'}` };
}

// The setup actions that install dependencies themselves, each with its input and what the action does without it (their
// action.yml, 24 Dec 2026). Only a literal true counts.
const INSTALL_ACTIONS = { 'voidzero-dev/setup-vp': ['run-install', 'vp', true], 'pnpm/action-setup': ['run_install', 'pnpm', false] };
function installAction(step) {
  const action = typeof step.uses === 'string' ? step.uses.split('@')[0].toLowerCase() : '';
  if (!Object.hasOwn(INSTALL_ACTIONS, action)) return null;
  const [input, tool, preset] = INSTALL_ACTIONS[action];
  const given = (isMap(step.with) ? step.with[input] : undefined) ?? preset;
  return given === true || given === 'true' ? { folder: '.', command: `${tool} install` } : null;
}

// The linters a command runs in each folder, following a call to a script of that folder's package.json. A call scoped to
// other packages (--filter) is not followed.
const LINTERS = ['eslint', 'oxlint'];
function lintersOf({ dir, words }, scriptsIn, seen = new Set()) {
  if (dir === null) return [];
  const stripped = runnerStripped([...words]), head = path.posix.basename(stripped[0] ?? '');
  if (LINTERS.includes(head)) return [{ dir, linter: head }];
  const call = managerCall(words);
  if (!call || call.scoped) return [];
  const folder = callFolder(dir, call), named = ['run', 'run-script'].includes(call.verb);
  const script = named ? call.operands[0] : call.verb;
  const text = folder !== null && script !== undefined && (named || call.tool !== 'npm' || script === 'test') ? scriptsIn(folder, script) : null;
  const key = `${folder}\0${script}`;
  if (text === null || seen.has(key)) return [];
  seen.add(key);
  return rawWords(text).flatMap(inner => lintersOf({ dir: folder, words: inner }, scriptsIn, seen));
}

function shardLeads(workflow, jobs) {
  const spread = values => new Set(values.filter(literal)).size;
  return jobs.flatMap(({ id, job, commands }) => {
    const matrix = isMap(job.strategy) && isMap(job.strategy.matrix) ? job.strategy.matrix : {};
    const rows = Array.isArray(matrix.include) ? matrix.include.filter(isMap) : [];
    const sizes = [...new Set([matrix, ...rows].flatMap(Object.keys))].filter(key => /shard/i.test(key))
      .map(key => Math.max(spread(Array.isArray(matrix[key]) ? matrix[key] : []), spread(rows.map(row => row[key]))));
    const size = Math.max(0, ...sizes);
    const flag = commands.some(({ words }) => !['echo', 'printf'].includes(words[0]) && words.some(word => /^--shard(?:=|$)/.test(word)));
    const seen = [...(size > 1 ? [`a matrix lists ${size} shards`] : []), ...(flag ? ['a command passes --shard'] : [])];
    return seen.length ? [{ kind: 'shards', where: [{ workflow, jobs: [id] }], seen: `${seen.join(' and ')}; check that one run is too slow without them` }] : [];
  });
}

function fileLeads({ file, release, doc }, linted, scriptsIn) {
  const jobs = liveJobs(doc).map(entry => ({ ...entry, commands: jobCommands(doc, entry) }));
  const leads = [], ids = list => [{ workflow: file, jobs: list.map(({ id }) => id) }];
  // A job that only calls a reusable workflow takes its timeout and its steps from the called file.
  const own = jobs.filter(({ steps }) => steps.length);
  const onPull = onEachPush(doc, 'pull_request');
  if (onPull || onEachPush(doc, 'pull_request_target')) {
    leads.push(...shardLeads(file, jobs));
    const ships = release || [file, doc.name, ...jobs.flatMap(({ id, job, steps }) => [id, job.name, ...steps.map(step => step.uses)])]
      .some(text => typeof text === 'string' && SHIPS.test(text))
      || jobs.some(({ job, commands }) => Object.hasOwn(job, 'environment') || commands.some(({ words }) => words.some(word => SHIP_WORD.test(word))));
    // A merge queue waits for every run it starts, so cancelling one there can drop a change from the queue.
    const queued = triggers(doc.on).includes('merge_group');
    // A job whose if: reads the event may never run on a pull request, so it is not named.
    const uncancelled = own.filter(({ job }) => !holdsCancel(job) && !(typeof job.if === 'string' && job.if.includes('event_name')));
    if (!holdsCancel(doc) && !ships && !queued && uncancelled.length)
      leads.push({ kind: 'no-cancel', where: ids(uncancelled), seen: 'no cancel-in-progress covers this, so a new push leaves the older run going' });
    // Jobs that test the event themselves already choose which of the two runs; with every job switched off none does.
    const guarded = jobs.every(({ job }) => typeof job.if === 'string' && /event_name|head\.repo/.test(job.if));
    if (onPull && triggers(doc.on).includes('push') && !guarded && !PUSH_FILTERS.some(key => Object.hasOwn(eventOf(doc, 'push'), key)))
      leads.push({ kind: 'double-trigger', where: ids(jobs), seen: 'pull_request and an unfiltered push both start it, so a push to a branch with an open pull request can run it twice' });
    const installed = new Map();
    for (const entry of own)
      for (const found of [...entry.commands.map(installOf), ...entry.steps.map(installAction)].filter(Boolean)) {
        const key = `${found.folder}\0${found.command.split(' ')[0]}`;
        if (!installed.has(key)) installed.set(key, { ...found, jobs: new Set() });
        installed.get(key).jobs.add(entry);
      }
    // One lead per set of jobs, however many folders they each install in.
    const repeated = [...installed.values()].filter(({ jobs: again }) => again.size > 1).map(entry => ({ ...entry, where: ids([...entry.jobs]) }));
    for (const where of new Set(repeated.map(entry => JSON.stringify(entry.where)))) {
      const same = repeated.filter(entry => JSON.stringify(entry.where) === where);
      leads.push({ kind: 'repeated-install', where: same[0].where, seen: `${same[0].jobs.size} jobs each run ${same.map(({ command, folder }) => `${command}${folder === '.' ? '' : ` in ${folder}`}`).join(' and ')}; separate runners may need it` });
    }
    for (const entry of own)
      for (const { dir, linter } of entry.commands.flatMap(command => lintersOf(command, scriptsIn))) linted.push({ dir, linter, workflow: file, job: entry.id });
  }
  const unbounded = own.filter(({ job }) => !Object.hasOwn(job, 'timeout-minutes'));
  if (unbounded.length) leads.push({ kind: 'no-timeout', where: ids(unbounded), seen: "no timeout-minutes, so GitHub's default of 360 minutes applies" });
  return leads;
}

const LEAD_ORDER = ['shards', 'no-cancel', 'double-trigger', 'no-timeout', 'repeated-install', 'two-linters'];
function workflowLeads(workflowList, projects) {
  const manifests = new Map(projects.map(({ dir, manifest }) => [dir || '.', manifest]));
  const scriptsIn = (dir, name) => {
    const scripts = manifests.get(dir)?.scripts;
    return isMap(scripts) && Object.hasOwn(scripts, name) && typeof scripts[name] === 'string' ? scripts[name] : null;
  };
  const leads = [], linted = [];
  for (const workflow of workflowList) {
    // A workflow is a repo's own text: one that did not parse, or is shaped like nothing GitHub accepts, raises no lead
    // and stops no scan.
    try {
      const here = [];
      leads.push(...fileLeads(workflow, here, scriptsIn));
      linted.push(...here);
    } catch {}
  }
  for (const dir of [...new Set(linted.map(entry => entry.dir))]) {
    const here = linted.filter(entry => entry.dir === dir);
    if (!LINTERS.every(linter => here.some(entry => entry.linter === linter))) continue;
    const where = [...new Set(here.map(entry => entry.workflow))].map(workflow =>
      ({ workflow, jobs: [...new Set(here.filter(entry => entry.workflow === workflow).map(entry => entry.job))] }));
    leads.push({ kind: 'two-linters', where, seen: `eslint and oxlint both run${dir === '.' ? '' : ` in ${dir}`}; check which rules only one of them covers` });
  }
  return leads.sort((a, b) => LEAD_ORDER.indexOf(a.kind) - LEAD_ORDER.indexOf(b.kind));
}

// Every .tla file under the working directory, by name only, skipping the folders no source tree owns.
function tlaFiles(r, root) {
  const found = [];
  const walk = (dir, rel) => {
    for (const entry of r.entries(dir).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, entry.name), at = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!rel && SKILL_DIRS.includes(`${entry.name}/skills/`) && r.isDir(file, 'skills')) walk(path.join(file, 'skills'), `${entry.name}/skills`);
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
// (.claude/skills -> .agents/skills) is listed once, and so is a skill linked under its own name from another skill folder.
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
      const at = `${dir}${entry.name}/`, name = entry.name, mirrored = `${skill}\0${name}`;
      if (listed.has(mirrored)) continue;
      listed.add(mirrored);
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
  const none = { pin: null, decisions: {}, oldShape: [], foreign: null, shape: null };
  if (r.kind(file) !== 'file') return { ...none, present: false };
  let raw = null;
  try { raw = parseYaml(r.text(file) ?? '') ?? {}; } catch {}
  if (!isMap(raw)) return { ...none, present: true };
  // Another tool's file under the same name: top-level keys, none of them an eng-standard key in any release. Its keys
  // are named (at most eight), and nothing in it is read as a record.
  const keys = Object.keys(raw);
  if (keys.length && !keys.some(key => ENG_KEYS.includes(key) || LEGACY_KEYS.includes(key)))
    return { ...none, present: true, foreign: keys.slice(0, 8) };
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
    foreign: null,
    // shape as written: a string, or null when absent; anything else reads as a short description the drift names (no
    // serialisation, so a YAML alias cannot loop).
    shape: !Object.hasOwn(raw, 'shape') ? null : typeof raw.shape === 'string' ? raw.shape
      : Array.isArray(raw.shape) ? '(a list)' : isMap(raw.shape) ? '(a map)' : `(${String(raw.shape)})`,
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
// The nearest parent folder whose .git reads as a checkout, for a scan that starts in a subfolder of a repo; else the
// scanned folder itself. A stray or unreadable .git is not a repo and ends the walk.
function gitHome(r, root) {
  const start = path.resolve(root);
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (r.kind(path.join(dir, '.git')) !== 'absent') return gitFacts(r, dir) ? dir : start;
    if (path.dirname(dir) === dir) return start;
  }
}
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
// A here-document's delimiter word after << or <<-: quoted ('RELEASE-SCRIPT', "EOF"), escaped (\EOF) or bare.
const HEREDOC_WORD = /(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([^\s;&|<>()'"]+))/y;
// A bare (( ... )) arithmetic command is skipped up to this many characters.
const MAX_ARITH = 4096;
// The keywords an arithmetic command can follow in its segment (if (( x << 1 )); then).
const ARITH_AFTER = new Set(['if', 'elif', 'while', 'until', '!', 'then', 'do', 'else']);
function shellSegments(text) {
  const segments = [];
  let tooDeep = false;
  // Parse from `start` until `closer` (')' for $(, '`' for a backtick, null for the whole text); returns the index of
  // the closer, or text.length.
  const parse = (start, closer, level = 0) => {
    if (level > MAX_NESTING) { tooDeep = true; return text.length; }
    let words = [], word = null, quote = null, depth = 0;
    // A case statement: after `case WORD in`, the words up to a `)` are a pattern (data, never a command, and that `)`
    // never closes a substitution), and `;;`, `;&` or `;;&` starts the next pattern, until `esac`.
    let cases = 0, inPattern = false;
    // Here-documents opened on the current line, whose bodies the next newline skips.
    let heredocs = [];
    const endWord = () => {
      if (!word) return;
      const done = word;
      word = null;
      // Keywords count only unquoted.
      if (cases > 0 && !words.length && done.text === 'esac' && done.quotedAt === Infinity) { cases--; inPattern = false; return; }
      if (!inPattern && done.text === 'in' && done.quotedAt === Infinity && words.length >= 2 && words[0].text === 'case' && words[0].quotedAt === Infinity) { cases++; inPattern = true; words = []; return; }
      words.push(done);
    };
    const endSegment = () => { endWord(); if (!inPattern && words.length) segments.push(words); if (!inPattern) words = []; };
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
      // A here-document body starts at the first code newline after its opener, before anything else on that newline
      // (a case arm's ;; may end the opener line).
      if (c === '\n' && heredocs.length) {
        endSegment();
        let at = i + 1;
        for (const { dash, until } of heredocs) {
          while (at < text.length) {
            const nl = text.indexOf('\n', at);
            const line = text.slice(at, nl < 0 ? text.length : nl).replace(/\r$/, '');
            at = nl < 0 ? text.length : nl + 1;
            if ((dash ? line.replace(/^\t+/, '') : line) === until) break;
          }
        }
        heredocs = [];
        i = at - 1;
        continue;
      }
      if (inPattern) {
        // A pattern's ( and | separate alternatives; its ) ends it, and its words are dropped.
        if (c === ')') { word = null; words = []; inPattern = false; continue; }
        if (c === '(' || c === '|' || /\s/.test(c)) { endWord(); continue; }
      }
      if (c === ';' && text[i + 1] === ';' && cases > 0) { endSegment(); i += text[i + 2] === '&' ? 2 : 1; inPattern = true; continue; }
      if (c === ';' && text[i + 1] === '&' && cases > 0) { endSegment(); i++; inPattern = true; continue; }
      // A bare (( ... )) is an arithmetic command, never a command name or a here-document: skip to its matching )).
      if (c === '(' && text[i + 1] === '(' && !word && (!words.length || ARITH_AFTER.has(words.at(-1).text))) {
        let open = 0, j = i;
        for (; j < text.length && j - i < MAX_ARITH; j++) { if (text[j] === '(') open++; else if (text[j] === ')' && --open === 0) break; }
        i = j;
        continue;
      }
      // A here-document (<<WORD, <<-WORD, <<'WORD'; never a <<< here-string): its body, the lines after this one up to
      // the line that is WORD exactly (after <<-, with leading tabs dropped), is data and is skipped at the newline.
      if (c === '<' && text[i + 1] === '<' && text[i + 2] === '<') { endWord(); i += 2; continue; }
      if (c === '<' && text[i + 1] === '<' && text[i + 2] !== '<') {
        HEREDOC_WORD.lastIndex = i + 2;
        const m = HEREDOC_WORD.exec(text);
        if (m) { endWord(); heredocs.push({ dash: m[1] === '-', until: m[2] ?? m[3] ?? m[4] }); i = HEREDOC_WORD.lastIndex - 1; continue; }
      }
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
    return runnerStripped(segment.map(word => word.text));
  }).filter(words => words.length);
}
// A command's words without the runner in front of the tool: npx/bunx/pnpx, or a package manager and its exec, dlx or
// x, then any options.
function runnerStripped(words) {
  if (RUNNER.has(words[0])) words.shift();
  else if (['pnpm', 'yarn', 'bun', 'npm'].includes(words[0])) {
    words.shift();
    if (['exec', 'dlx', 'x'].includes(words[0])) words.shift();
    if (words[0] === '--') words.shift();
  }
  while (words[0]?.startsWith('-')) words.shift();
  return words;
}
// `op run` options end at `--`; what follows belongs to the child command.
const opEnvironment = words => {
  if (words[0] !== 'op' || words[1] !== 'run') return false;
  const end = words.indexOf('--');
  return (end < 0 ? words : words.slice(0, end)).some(word => word === '--environment' || word.startsWith('--environment='));
};
// The secrets markers read commands as 0.62.1 split them (secretsShellSegments and secretsCommandWords are 0.62.1's
// shellSegments and commandWords, verbatim), so a 0.63.0 parser change never moves a secrets option.
function secretsShellSegments(text) {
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
function secretsCommandWords(text) {
  return secretsShellSegments(text).map(segment => {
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
function commandTools(text) {
  const tools = [];
  for (const words of secretsCommandWords(text)) {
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
  try { doc = parseYaml(text ?? ''); } catch { return false; }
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
function securityTools(r, root, pkg, workflowList) {
  const out = [];
  // Bun's supply-chain settings, all three of the option's own: a release age, an explicit list of packages that may run
  // scripts, and a workflow that installs from a frozen lockfile. Which audit tool runs beside them is another option.
  let table = '', aged = false;
  for (const line of tomlCode(r.text(path.join(root, 'bunfig.toml'))).split(/\r?\n/)) {
    table = /^\s*\[\s*([^\]]+?)\s*\]/.exec(line)?.[1] ?? table;
    if (table === 'install' && /^\s*minimumReleaseAge\s*=\s*(?:[1-9]|["'][1-9])/.test(line)) aged = true;
  }
  // As itself, or handed to one of the repo's shell scripts (`bash scripts/with-tools.sh bun ci`).
  const frozen = words => {
    const [tool, verb, ...flags] = ['bash', 'sh'].includes(words[0]) && /^[^-].*\.sh$/.test(words[1] ?? '') ? words.slice(2) : words;
    return tool === 'bun' && (verb === 'ci' || (['install', 'i'].includes(verb) && flags.includes('--frozen-lockfile')));
  };
  if (aged && Array.isArray(pkg.trustedDependencies) && workflowList.some(workflow => workflow.live.some(command => (Array.isArray(command) ? [command] : rawWords(command)).some(frozen))))
    out.push('bunfig.toml: bun supply-chain settings');
  for (const workflow of workflowList) {
    const where = `.github/workflows/${workflow.file}`;
    for (const action of workflow.actions) {
      const [table, key] = action.startsWith('docker://') ? [SECURITY_IMAGES, imageName(action)] : [SECURITY_ACTIONS, action];
      if (Object.hasOwn(table, key)) out.push(`${where}: ${table[key]}`);
      if (/^google\/osv-scanner-action(?:\/|$)/.test(action)) out.push(`${where}: osv-scanner`);
    }
    if (workflow.live.some(command => commandHeads(command).some(words => words[0] === 'osv-scanner')) || wrapped('osv-scanner', workflow.live)) out.push(`${where}: osv-scanner`);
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

// A release version as [major, minor, patch, prerelease or null], or null. A leading v is allowed; build metadata is
// ignored.
const SEMVER = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const semver = text => {
  const m = SEMVER.exec(String(text ?? '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ?? null] : null;
};
// a >= b on release versions; a prerelease sits below its release, and two prereleases of one release compare as
// unknown (null), so neither settles anything.
export const atLeast = (a, b) => {
  const x = semver(a), y = semver(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  if (x[3] === null) return true;
  if (y[3] === null) return false;
  return x[3] === y[3] ? true : null;
};
// The lowest version a dependency spec allows, or null when it cannot say: a version, ^, ~, >=, = or a bare version
// (x or * parts read as 0), a space-separated set (its highest lower bound), or an npm: alias to the same name. An ||
// range, a > bound, a tag, a path, a URL or a workspace/git protocol says nothing.
export function specFloor(name, spec) {
  let text = typeof spec === 'string' ? spec.trim() : '';
  if (text.startsWith('npm:')) text = text.startsWith(`npm:${name}@`) ? text.slice(`npm:${name}@`.length) : '';
  if (!text || text.includes('||')) return null;
  let floor = null;
  const parts = text.replace(/(>=|<=|[<>=^~])\s+/g, '$1').split(/\s+/);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part === '-') { i++; continue; }
    if (/^<=?/.test(part)) continue;
    const m = /^(\^|~|>=|=)?v?(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(-[0-9A-Za-z.-]+)?$/.exec(part);
    if (!m) return null;
    const num = part => (part === undefined || /^[xX*]$/.test(part) ? 0 : Number(part));
    const version = `${Number(m[2])}.${num(m[3])}.${num(m[4])}${m[5] ?? ''}`;
    if (floor === null || atLeast(version, floor)) floor = version;
  }
  return floor;
}
// An npm: spec that names another package (npm:@scope/name@1, npm:other@1), not a range for this one (npm:^1.48.0).
const NPM_ALIAS = /^npm:(?:@|(?!(?:x|X|latest)(?:@|$))[A-Za-z][\w.-]*(?:@|$))/;
// What each lockfile in a folder installs of the package a registry calls name, for the advisories: block: the versions,
// and local, whether a copy comes from a file, git or other source no published range describes. An advisory is about
// the package, so an alias of it counts ("vite-legacy": "npm:vite@7") and another package aliased to its name does not.
// lockedVersions above asks the other question: what a repo gets when it imports name.
// Whether a lockfile's resolved address is the registry's tarball of this release (.../-/name-1.2.3.tgz, as npm and its
// mirrors serve it). Any other address, an https tarball too, may hold patched code under the same version.
const published = (resolved, name, version) => resolved === undefined
  || (/^https?:\/\//.test(resolved) && resolved.replace(/[?#].*$/, '').endsWith(`/${name}/-/${name.split('/').at(-1)}-${version}.tgz`));
// The npm lockfile in a folder, as { lock, file, settles }. npm reads npm-shrinkwrap.json in place of package-lock.json
// unless it is blank. One that lists no package, or does not parse, makes npm resolve afresh: package-lock.json is then
// still read, so nothing it holds goes unseen, but it settles nothing.
function npmLockfile(r, dir) {
  const [shrink, lock] = ['npm-shrinkwrap.json', 'package-lock.json'].map(file => r.json(path.join(dir, file)));
  const lists = Object.keys(isMap(shrink?.packages) ? shrink.packages : {}).some(key => key.includes('node_modules/'))
    || (isMap(shrink?.dependencies) && Object.keys(shrink.dependencies).length > 0);
  return lists ? { lock: shrink, file: 'npm-shrinkwrap.json', settles: true }
    : { lock, file: 'package-lock.json', settles: !(r.text(path.join(dir, 'npm-shrinkwrap.json')) ?? '').trim() };
}
function installedBy(r, root, name) {
  const out = new Map(), esc = name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  let local = false;
  const add = (file, raw) => {
    const version = raw.replace(/^v/, '').replace(/\+.*$/, '');
    if (FULL_VERSION.test(version)) out.set(file, (out.get(file) ?? new Set()).add(version));
    else local = true;
  };
  const { lock: npmLock, file: npmFile, settles } = npmLockfile(r, root);
  if (isMap(npmLock?.packages)) {
    for (const [key, entry] of Object.entries(npmLock.packages)) {
      const at = key.lastIndexOf('node_modules/');
      // A link is the repo's own workspace package: its folder is its source.
      if (at < 0 || !isMap(entry) || entry['link'] === true || (entry.name ?? key.slice(at + 13)) !== name || typeof entry.version !== 'string') continue;
      if (typeof entry.resolved === 'string' && !published(entry.resolved, name, entry.version)) local = true;
      else add(npmFile, entry.version);
    }
  } else {
    // v1 says an alias in the version ("npm:vite@7.3.7"), and a file or git source there too.
    const walk = (deps, depth) => {
      if (!isMap(deps) || depth > 64) return;
      for (const [key, entry] of Object.entries(deps)) {
        if (!isMap(entry)) continue;
        const alias = typeof entry.version === 'string' ? /^npm:(.+)@([^@]+)$/.exec(entry.version) : null;
        if ((alias ? alias[1] : key) === name && typeof entry.version === 'string') add(npmFile, alias ? alias[2] : entry.version);
        walk(entry.dependencies, depth + 1);
      }
    };
    walk(npmLock?.dependencies, 0);
  }
  for (const m of (r.text(path.join(root, 'bun.lock')) ?? '').matchAll(new RegExp(`":\\s*\\[\\s*"${esc}@(?!workspace:|root:)([^"]+)"`, 'g')))
    add('bun.lock', m[1]);
  // The overrides block names versions to replace, not versions installed.
  const pnpmLock = (r.text(path.join(root, 'pnpm-lock.yaml')) ?? '').replace(/^overrides:.*\n(?:[ \t].*\n)*/m, '');
  for (const m of pnpmLock.matchAll(new RegExp(`^[ \\t]+['"]?/?${esc}@(\\d[^:'"(\\s]*|file:|git|https?:)`, 'gm')))
    add('pnpm-lock.yaml', m[1]);
  // yarn.lock: Berry's resolution names the package and its source; classic has the descriptors and a resolved URL.
  let block = null;
  const flush = () => {
    if (block?.version && block.resolution) {
      const from = block.resolution.startsWith(`${name}@`) ? block.resolution.slice(name.length + 1) : 'workspace:';
      if (/^(?:npm|patch):/.test(from)) add('yarn.lock', block.version);
      else if (!/^(?:workspace|virtual):/.test(from)) local = true;
    } else if (block?.version) {
      if (block.local || !published(block.resolved, name, block.version)) local = true;
      else add('yarn.lock', block.version);
    }
    block = null;
  };
  for (const line of (r.text(path.join(root, 'yarn.lock')) ?? '').split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      flush();
      const entries = line.endsWith(':') ? line.slice(0, -1).split(/,\s*/).map(entry => entry.replace(/^"|"$/g, '')) : [];
      const own = entries.filter(entry => (entry.startsWith(`${name}@`) && !NPM_ALIAS.test(entry.slice(name.length + 1))) || entry.includes(`@npm:${name}@`));
      if (own.length) block = { local: own.some(entry => /^(?:file:|link:|portal:|git[+:]|\.{0,2}\/)/.test(entry.slice(name.length + 1))) };
      continue;
    }
    if (!block) continue;
    const field = /^\s+(version|resolution|resolved):?\s+"?([^"\s]+)"?\s*$/.exec(line);
    if (field) block[field[1]] ??= field[2];
  }
  flush();
  return { versions: out, local, settled: local || [...out.keys()].some(file => file !== npmFile || settles) };
}
// The versions the root lockfile resolves a package to: package-lock.json (v1 to v3), bun.lock, pnpm-lock.yaml and
// yarn.lock (classic and Berry), each read as text or JSON, never run.
function lockedVersions(r, root, name) {
  const out = new Set();
  const esc = name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  // npm-shrinkwrap.json wins over package-lock.json when both exist, as npm reads it.
  const npmLock = r.json(path.join(root, 'npm-shrinkwrap.json')) ?? r.json(path.join(root, 'package-lock.json'));
  if (isMap(npmLock?.packages))
    for (const [key, entry] of Object.entries(npmLock.packages))
      // An alias (`"convex": "npm:@example/fork@2"`) installs another package under the name: its entry names it.
      if ((key === `node_modules/${name}` || key.endsWith(`/node_modules/${name}`)) && typeof entry?.version === 'string'
        && (entry.name === undefined || entry.name === name)) out.add(entry.version);
  // v1 nests a copy under the package that needs it: walk the whole tree, so an older nested copy is never missed.
  const walk = (deps, depth) => {
    if (!isMap(deps) || depth > 64) return;
    for (const [key, entry] of Object.entries(deps)) {
      if (!isMap(entry)) continue;
      if (key === name && typeof entry.version === 'string') out.add(entry.version);
      walk(entry.dependencies, depth + 1);
    }
  };
  walk(npmLock?.dependencies, 0);
  for (const m of (r.text(path.join(root, 'bun.lock')) ?? '').matchAll(new RegExp(`"(?:[^"\\n]*/)?${esc}":\\s*\\[\\s*"${esc}@([^"]+)"`, 'g')))
    out.add(m[1]);
  for (const m of (r.text(path.join(root, 'pnpm-lock.yaml')) ?? '').matchAll(new RegExp(`^[ \\t]+['"]?/?${esc}@(\\d[^:'"(\\s]*)`, 'gm')))
    out.add(m[1]);
  // yarn.lock (v1 and Berry): each block a header of descriptors names, with its version and, in Berry, the
  // resolution that says which package it is. Berry writes `convex@npm:^1.48.0` for convex itself; an alias
  // (`convex@npm:@example/fork@2`) is another package, as is any block whose resolution names one.
  let block = null;
  const flush = () => {
    if (block?.version && (block.resolution ? block.resolution.startsWith(`${name}@`) : !block.alias)) out.add(block.version);
    block = null;
  };
  for (const line of (r.text(path.join(root, 'yarn.lock')) ?? '').split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      flush();
      const entries = line.endsWith(':') ? line.slice(0, -1).split(/,\s*/).map(entry => entry.replace(/^"|"$/g, '')) : [];
      const own = entries.filter(entry => entry.startsWith(`${name}@`));
      if (own.length) block = { alias: own.some(entry => NPM_ALIAS.test(entry.slice(name.length + 1))) };
      continue;
    }
    if (!block) continue;
    const version = /^\s+version:?\s+"?([^"\s]+)"?\s*$/.exec(line);
    if (version) block.version ??= version[1];
    const resolution = /^\s+resolution:?\s+"?([^"\s]+)"?\s*$/.exec(line);
    if (resolution) block.resolution = resolution[1];
  }
  flush();
  return [...out].filter(version => semver(version)).sort();
}
// The declared specs and resolved versions are read for settling but never printed: a spec may name a URL, a path or a
// tarball, and carry a token. Not enumerable, so the JSON facts hold only each project's folder.
const unprinted = (shown, hidden) => Object.defineProperties(shown, Object.fromEntries(Object.entries(hidden)
  .map(([key, value]) => [key, { value }])));
// Each VERSIONED package a manifest declares: its declared specs, and what the root lockfile resolves it to.
// Each project is judged on its own evidence: its manifest's specs, and the lockfile that installs it (its own folder's
// lockfile, else for the root and workspace members the root one). A project of its own outside the workspace with no
// lockfile of its own has only its specs. `projects` lists each project that declares the package; `declared` and
// `resolved` pool them, read in process and never printed.
function versionFacts(r, root, projects) {
  const out = {};
  const rootLocked = new Map();
  for (const name of VERSIONED) {
    const list = [];
    for (const { dir, manifest, member } of projects) {
      const declared = [...new Set(['dependencies', 'devDependencies', 'optionalDependencies']
        .map(key => (isMap(manifest?.[key]) ? manifest[key][name] : undefined)).filter(spec => typeof spec === 'string'))].sort();
      if (!declared.length) continue;
      // A declared alias installs another package under this name, so no lockfile entry for the name is this package.
      const aliased = declared.some(spec => NPM_ALIAS.test(spec.trim()));
      // A lockfile of its own, npm-shrinkwrap.json included (lockedVersions reads it ahead of package-lock.json). It
      // governs only a project outside the workspace: a declared member installs from the root lockfile whatever a
      // leftover lockfile in its folder says, and a member whose membership is unread is uncertain either way.
      const ownLock = dir && member !== true && [...LOCKFILES.map(([file]) => file), 'npm-shrinkwrap.json'].some(file => r.isFile(root, `${dir}/${file}`));
      // The folder whose lockfile installs it, null where none does.
      const from = ownLock && member !== null ? dir : !dir || member === true || member === null ? '' : null;
      const resolved = aliased || from === null ? [] : from ? lockedVersions(r, path.join(root, from), name)
        : (rootLocked.get(name) ?? rootLocked.set(name, lockedVersions(r, root, name)).get(name));
      // uncertain: that lockfile may or may not be what installs it, because the project's membership could not be read, or
      // because pnpm's own settings may pass over the pnpm-lock.yaml there.
      const uncertain = (dir && member === null) || (resolved.length > 0 && pnpmLockUnsettled(r, root, from));
      list.push(unprinted({ where: dir || '.', ...(uncertain ? { uncertain: true } : {}) }, { declared, resolved }));
    }
    if (list.length) out[name] = unprinted({ projects: list }, {
      declared: [...new Set(list.flatMap(project => project.declared))].sort(),
      resolved: [...new Set(list.flatMap(project => project.resolved))].sort(),
    });
  }
  return out;
}
// Whether the repo already runs at least `version` of a package: in every project that declares it, every version its
// lockfile resolves it to, else every declared spec's floor, is at least that. A project with neither, or with any
// version that cannot be read, is not settled, and then neither is the repo.
export function versionSettled(versions, name, version) {
  const known = versions?.[name];
  if (!known) return false;
  const projects = Array.isArray(known.projects) ? known.projects : [known];
  return projects.length > 0 && projects.every(project => {
    // Facts reloaded from JSON hold no specs or versions (they are never printed), and a hand-built one may hold
    // anything: only strings are read, and a project with none reads as unknown, so
    // the shift stays awake rather than settle on nothing.
    const strings = value => (Array.isArray(value) ? value.filter(item => typeof item === 'string') : []);
    const declared = strings(project?.declared);
    const resolved = strings(project?.resolved);
    const floors = () => declared.map(spec => specFloor(name, spec));
    // A project the lockfile may not install (uncertain) settles only when both that lockfile and its own specs do.
    const list = project?.uncertain ? [...resolved, ...floors()] : resolved.length ? resolved : floors();
    return list.length > 0 && list.every(found => found !== null && atLeast(found, version) === true);
  });
}

// What the repo installs of each package an advisory names (option.advisories), for the advisories: block: per lockfile
// at the root or in a folder of its own, every version it resolves, direct or not, with the lockfile that says so. A
// workspace member installs from the root lockfile, so a leftover lockfile in its folder is not read. pnpm and Bun
// themselves come from an exact packageManager (or devEngines.packageManager) version. unread: a folder whose lockfile takes the package
// from a file or git source, or a project that declares it where no lockfile gives a version (none, a binary bun.lockb),
// so nothing can be said about it.
const PINNED_MANAGERS = ['pnpm', 'bun'];
const LOCK_FILES = [...LOCKFILES.map(([file]) => file), 'npm-shrinkwrap.json'];
const LOCK_SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'coverage', 'tmp', 'vendor', '_trash',
  'test', 'tests', 'fixtures', '__fixtures__', '__tests__', 'examples']);
const LOCK_DEPTH = 3, LOCK_FOLDERS = 2000;
// Every folder up to three deep that holds a lockfile of its own: never a dotfolder, a dependency or build folder, or a
// test or example one, whose old lockfile is data. Real folders only, and a fixed number of them, nearest first.
const lockFolders = (r, root) => sourceFolders(r, root).filter(dir => dir && LOCK_FILES.some(file => r.isFile(root, `${dir}/${file}`)));
// The same folders whether or not they hold a lockfile, the root ('') first.
function sourceFolders(r, root) {
  const found = [], queue = [['', 0]];
  for (let i = 0; i < queue.length && i < LOCK_FOLDERS; i++) {
    const [dir, depth] = queue[i];
    found.push(dir);
    if (depth === LOCK_DEPTH) continue;
    for (const entry of r.entries(path.join(root, dir)).sort((a, b) => (a.name < b.name ? -1 : 1)))
      if (entry.isDirectory() && !entry.name.startsWith('.') && !LOCK_SKIP_DIRS.has(entry.name))
        queue.push([dir ? `${dir}/${entry.name}` : entry.name, depth + 1]);
  }
  return found;
}
// Whether pnpm's own settings may keep it from installing from the pnpm-lock.yaml in a folder, which then settles nothing:
// lockfile: false, a lockfileDir elsewhere, or gitBranchLockfile with a branch lockfile beside it (which of the two a
// detached HEAD installs from depends on the pnpm release). pnpm-workspace.yaml sets them in camel case; up to pnpm 10
// .npmrc does too, in kebab case, where npm's package-lock counts unless lockfile is set. The settings of the scanned root
// reach every folder under it. An .npmrc may hold a token, so it is opened only beside a pnpm-lock.yaml or at the root above
// one, only these four keys are read, and no value is kept or printed. test/support/corpus.mjs says what each pnpm does.
const NPMRC_LOCK_KEYS = ['lockfile', 'package-lock', 'lockfile-dir', 'git-branch-lockfile'];
function pnpmLockUnsettled(r, root, dir) {
  if (!r.isFile(root, path.posix.join(dir, 'pnpm-lock.yaml'))) return false;
  const elsewhere = at => typeof at === 'string' && at !== '' && path.posix.normalize(`${at}/`) !== './';
  return [...new Set([dir, ''])].some(folder => {
    const own = pnpmWorkspace(r, path.join(root, folder)), rc = {};
    for (const line of (r.text(path.join(root, folder, '.npmrc')) ?? '').split(/\r?\n/)) {
      const at = line.indexOf('='), key = (at < 0 ? line : line.slice(0, at)).trim();
      if (NPMRC_LOCK_KEYS.includes(key)) rc[key] = at < 0 ? 'true' : line.slice(at + 1).split(/[;#]/)[0].trim().replace(/^(['"])(.*)\1$/, '$2');
    }
    return own.lockfile === false || !['true', '', undefined].includes(rc.lockfile ?? rc['package-lock'])
      || elsewhere(own.lockfileDir) || elsewhere(rc['lockfile-dir'])
      || ((own.gitBranchLockfile === true || !['false', '', undefined].includes(rc['git-branch-lockfile']))
        && r.names(path.join(root, dir)).some(name => /^pnpm-lock\..+\.yaml$/.test(name)));
  });
}
function installs(r, root, projects, memberOf, packages) {
  const found = [], unread = [];
  if (!packages.length) return { found, unread };
  // A pnpm lockfile lists the projects it installs (its importers), so that decides whether the root one installs a
  // workspace member, whatever setting keeps them apart; any other root lockfile installs every member. pnpm may write
  // two documents to the file, its own install first, each with importers.
  const importers = folder => new Set([...`${r.text(path.join(root, folder, 'pnpm-lock.yaml')) ?? ''}\n`
    .matchAll(/^importers:[ \t]*\r?\n((?:[ \t].*\r?\n|\r?\n)*)/gm)]
    .flatMap(block => [...block[1].matchAll(/^ {2}(?! )['"]?([^'"\r\n]+?)['"]?:/gm)].map(m => m[1])));
  const others = LOCK_FILES.some(file => file !== 'pnpm-lock.yaml' && r.isFile(root, file)), listed = importers('');
  const shared = dir => others || listed.has(dir);
  // A lockfile inside another nested project may be that project's leftover: it is read only at the top of one. Where
  // the outer lockfile does not list the folder either, nothing says which one installs it.
  const holding = lockFolders(r, root), folders = holding.filter(dir => memberOf(dir) !== true || !shared(dir));
  const own = folders.filter(dir => !folders.some(folder => dir.startsWith(`${folder}/`)));
  // Where the root's lockfiles do not show that they install a member (an empty yarn.lock, a binary bun.lockb, an npm one
  // that does not list it), the member's own lockfile is read as well. That only adds what it lists: the root lockfile
  // still answers for the member. Yarn 1 names no members, so any package in its lockfile counts for all of them.
  const yarnLock = r.text(path.join(root, 'yarn.lock')) ?? '', bunLock = r.text(path.join(root, 'bun.lock')) ?? '', npmRoot = npmLockfile(r, root);
  const covers = dir => (npmRoot.settles && isMap(npmRoot.lock?.packages) && Object.hasOwn(npmRoot.lock.packages, dir))
    || bunLock.split('\n').some(line => line.trim().startsWith(`"${dir}": {`))
    || (/^__metadata:/m.test(yarnLock) ? ['"', ',', "'"].some(end => yarnLock.includes(`@workspace:${dir}${end}`)) : /^[^\s#].*:\r?$/m.test(yarnLock));
  const unproven = holding.filter(dir => !folders.includes(dir) && !listed.has(dir) && !covers(dir));
  const inner = own.flatMap(top => folders.filter(dir => dir.startsWith(`${top}/`) && !importers(top).has(dir.slice(top.length + 1))));
  const all = [...projects, ...[...own, ...inner].filter(dir => !projects.some(project => project.dir === dir))
    .map(dir => ({ dir, manifest: r.json(path.join(root, dir, 'package.json')) ?? {} }))];
  const known = new Set();
  // from is null where no lockfile installs a project, and a folder may be named null.
  const answered = (from, name) => from !== null && known.has(`${from}\0${name}`);
  const passedOver = new Set();
  const cannotTell = (name, where, why) => {
    if (!unread.some(entry => entry.package === name && entry.where === where)) unread.push({ package: name, where, ...(why ? { why } : {}) });
  };
  for (const dir of ['', ...own, ...unproven]) {
    if (pnpmLockUnsettled(r, root, dir)) passedOver.add(dir);
    for (const name of packages) {
      const { versions, local, settled } = installedBy(r, path.join(root, dir), name);
      if (local) cannotTell(name, dir || '.');
      // What an unsettled pnpm-lock.yaml gives is still listed, but it is no answer for a project that declares the package.
      if (local || (settled && !passedOver.has(dir))) known.add(`${dir}\0${name}`);
      for (const [source, list] of versions) for (const version of list) found.push({ package: name, version, where: dir || '.', source });
    }
  }
  for (const { dir, manifest, member } of all) {
    const where = dir || '.';
    // The folder whose lockfile installs this project: its own, else the root one for the root and a workspace member.
    const from = own.includes(dir) ? dir : !dir || ((member === true || member === null) && shared(dir)) ? '' : null;
    // What it declares: an alias under the package it installs, and a workspace: spec, the repo's own code, left out.
    const declares = new Set(['dependencies', 'devDependencies', 'optionalDependencies']
      .flatMap(key => Object.entries(isMap(manifest?.[key]) ? manifest[key] : {}))
      .filter(([, spec]) => typeof spec === 'string' && !spec.trim().startsWith('workspace:'))
      .map(([name, spec]) => (NPM_ALIAS.test(spec.trim()) ? /^npm:(@?[^@]+)/.exec(spec.trim())?.[1] : name)));
    for (const name of packages) if (declares.has(name) && !answered(from, name)) cannotTell(name, where, passedOver.has(from) ? 'pnpm-settings' : undefined);
    const engine = isMap(manifest?.devEngines) && isMap(manifest.devEngines.packageManager) ? manifest.devEngines.packageManager : {};
    for (const manager of PINNED_MANAGERS.filter(name => packages.includes(name))) {
      const declared = typeof manifest?.packageManager === 'string' && manifest.packageManager.startsWith(`${manager}@`) ? ['packageManager', manifest.packageManager.slice(manager.length + 1)]
        : engine.name === manager && typeof engine.version === 'string' ? ['devEngines.packageManager', engine.version] : null;
      if (!declared) continue;
      const version = declared[1].trim().replace(/\+.*$/, '');
      if (FULL_VERSION.test(version)) found.push({ package: manager, version, where, source: `package.json ${declared[0]}` });
      else if (!answered(from, manager)) cannotTell(manager, where, 'no-exact-version');
    }
  }
  return { found, unread };
}

// The advisories: block: each installed version inside a range a published advisory affects, worst first, and each
// declared package no version could be read for. It reports what the files resolve and the condition the advisory sets;
// it never says a repo is safe, raises no question and changes no exit code.
export function advisories(catalogue, facts) {
  const rows = advisoryRows(catalogue), { found = [], unread = [] } = facts.stack.versions?.installs ?? {};
  const affected = found.flatMap(install => rows.filter(row => row.package === install.package).flatMap(row => {
    const range = row.ranges.find(({ introduced, fixed }) => compareVersions(install.version, introduced) >= 0 && compareVersions(install.version, fixed) < 0);
    return range ? [{ ...install, fixed: range.fixed, id: row.id, severity: row.severity, condition: row.condition, option: row.option }] : [];
  }));
  const rank = entry => SEVERITIES.indexOf(entry.severity);
  const key = entry => [entry.package, entry.where, entry.source ?? '', entry.version ?? '', entry.id ?? ''].join('\0');
  const byKey = (a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
  return { affected: affected.sort((a, b) => rank(a) - rank(b) || byKey(a, b)), could_not_tell: unread.sort(byKey) };
}

// One reader for every lockfile question in a scan, so each lockfile is read and parsed once.
function lockReader(r) {
  const once = read => { const seen = new Map(); return file => { if (!seen.has(file)) seen.set(file, read(file)); return seen.get(file); }; };
  return { ...r, text: once(r.text), json: once(r.json) };
}
// What a lockfile gives a project for a dependency under the name its manifest uses, as { name, version }, or null. The
// project is `rel` inside the lockfile's folder ('' for the folder itself). A nested copy another package needs is never
// returned. installedBy above answers for every copy, and it alone decides which sources are a registry release.
const resolution = text => { const m = /^(@?[^@]+)@(.+)$/.exec(text ?? ''); return m && { name: m[1], version: m[2] }; };
const DIRECT = {
  npm(lock) {
    return ({ rel, key }) => {
      if (!isMap(lock?.packages)) {
        const version = rel === '' && isMap(lock?.dependencies) ? lock.dependencies[key]?.version : undefined;
        return typeof version !== 'string' ? null : version.startsWith('npm:') ? resolution(version.slice(4)) : { name: key, version };
      }
      // As Node looks it up: the project's own node_modules, then each folder above it.
      for (let dir = rel; ; dir = dir.includes('/') ? path.posix.dirname(dir) : '') {
        const entry = lock.packages[`${dir ? `${dir}/` : ''}node_modules/${key}`];
        if (isMap(entry)) return typeof entry.version === 'string' ? { name: entry.name ?? key, version: entry.version } : null;
        if (!dir) return null;
      }
    };
  },
  bun(text) {
    const entries = new Map([...text.matchAll(/^\s*"([^"\n]+)":\s*\[\s*"([^"\n]+)"/gm)].map(m => [m[1], m[2]]));
    // A member's own copy is keyed by the member's package name; a member with no name cannot be looked up.
    return ({ rel, key, project }) => (rel && !project ? null : resolution((rel && entries.get(`${project}/${key}`)) || entries.get(key)));
  },
  pnpm(text) {
    // importers: <project>: <group>: <key>: version:, or the same from <group> in an older single-project lockfile.
    const entries = new Map(), at = [];
    for (const line of text.split(/\r?\n/)) {
      const m = /^((?: {2})*)(['"]?)([^\s'"].*?)\2:(?: +(.*))?$/.exec(line);
      if (!m) continue;
      at.length = m[1].length / 2;
      at.push(m[3]);
      const [project, group, key, field] = at[0] === 'importers' ? at.slice(1) : ['.', ...at];
      if (field === 'version' && at.length === (at[0] === 'importers' ? 5 : 3) && DEPENDENCY_GROUPS.includes(group))
        entries.set(`${project}\0${key}`, (m[4] ?? '').replace(/^(['"])(.*)\1$/, '$2').replace(/\(.*$/, ''));
    }
    return ({ rel, key }) => {
      const version = entries.get(`${rel || '.'}\0${key}`);
      return version === undefined ? null : /^\d/.test(version) ? { name: key, version } : resolution(version.replace(/^\//, ''));
    };
  },
  yarn(text) {
    const entries = new Map();
    let block = [];
    for (const line of text.split(/\r?\n/)) {
      if (/^\S/.test(line)) block = line.endsWith(':') ? line.slice(0, -1).split(/,\s*/).map(entry => entry.replace(/^"|"$/g, '')) : [];
      const version = /^ {2}version:?\s+"?([^"\s]+)"?\s*$/.exec(line);
      if (version) for (const entry of block) entries.set(entry, version[1]);
    }
    return ({ key, spec, name }) => {
      const version = entries.get(`${key}@${spec}`) ?? entries.get(`${key}@npm:${spec}`);
      return version === undefined ? null : { name, version };
    };
  },
};
const DEPENDENCY_GROUPS = ['dependencies', 'devDependencies', 'optionalDependencies'];
// What each project resolves of the packages it declares itself, for the gains: { package, version, where }. seen is
// installs()' answer, which says where each lockfile is read and what it installs. A package with a copy from a file, git
// or tarball source, or with a lockfile that does not settle the project's own copy, is left out: nothing is guessed.
function directInstalls(locks, root, projects, { found, unread }, packages) {
  const out = [];
  if (!packages.length) return out;
  const readers = new Map();
  const reader = (dir, source) => {
    const file = path.join(root, dir, source);
    if (!readers.has(file)) readers.set(file, source.endsWith('.json') ? DIRECT.npm(locks.json(file))
      : DIRECT[{ 'bun.lock': 'bun', 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn' }[source]](locks.text(file) ?? ''));
    return readers.get(file);
  };
  const nested = lockFolders(locks, root).filter(dir => !projects.some(project => project.dir === dir))
    .map(dir => ({ dir, manifest: locks.json(path.join(root, dir, 'package.json')) ?? {} }));
  const add = entry => { if (!out.some(o => o.package === entry.package && o.version === entry.version && o.where === entry.where)) out.push(entry); };
  for (const { dir, manifest, member } of [...projects, ...nested]) {
    const where = dir || '.';
    // An exact packageManager (or devEngines.packageManager) version declares the package manager, as installs() reads pnpm.
    const engine = isMap(manifest.devEngines) && isMap(manifest.devEngines.packageManager) ? manifest.devEngines.packageManager : {};
    for (const name of packages) {
      const stated = typeof manifest.packageManager === 'string' && manifest.packageManager.startsWith(`${name}@`) ? manifest.packageManager.slice(name.length + 1)
        : engine.name === name && typeof engine.version === 'string' ? engine.version : '';
      const version = stated.trim().replace(/\+.*$/, '');
      if (FULL_VERSION.test(version)) add({ package: name, version, where });
    }
    const home = found.some(entry => entry.where === where && !entry.source.startsWith('package.json ')) ? where : member === true ? '.' : null;
    if (home === null) continue;
    // Lockfiles of two package managers in one folder: one is a leftover, and nothing here says which.
    if (new Set([...LOCKFILES, ['npm-shrinkwrap.json', 'npm']].filter(([file]) => locks.isFile(root, path.posix.join(home, file))).map(([, manager]) => manager)).size > 1) continue;
    for (const [key, raw] of DEPENDENCY_GROUPS.flatMap(group => Object.entries(isMap(manifest[group]) ? manifest[group] : {}))) {
      const spec = typeof raw === 'string' ? raw.trim() : 'workspace:';
      const name = NPM_ALIAS.test(spec) ? /^npm:(@?[^@]+)/.exec(spec)?.[1] : key;
      if (spec.startsWith('workspace:') || !packages.includes(name)) continue;
      const copies = found.filter(entry => entry.package === name && entry.where === home && !entry.source.startsWith('package.json '));
      if (unread.some(entry => entry.package === name && (entry.where === home || entry.where === where))) continue;
      const own = [...new Set(copies.map(copy => copy.source))].map(source => {
        const direct = reader(home, source)({ rel: home === where ? '' : dir, key, spec, name, project: manifest.name });
        const version = direct?.name === name ? direct.version.replace(/^v/, '').replace(/\+.*$/, '') : null;
        return copies.some(copy => copy.source === source && copy.version === version) ? version : null;
      });
      if (!own.includes(null)) for (const version of own) add({ package: name, version, where });
    }
  }
  return out;
}
// The gains of eng scan --leverage: one entry per package a project declares and resolves below a gain row's release, with
// the versions behind and the folders that resolve them, and every row above one of them, oldest first.
function gains(catalogue, facts) {
  // A project that declares two copies of one package, the newer under an alias (`npm:typescript@7`), has the newer one.
  const all = facts.stack.versions?.direct ?? [], rows = gainRows(catalogue);
  const direct = all.filter(install => !all.some(other => other.package === install.package && other.where === install.where && compareVersions(other.version, install.version) > 0));
  return [...new Set(rows.map(row => row.package))].sort().flatMap(name => {
    const installs = direct.filter(install => install.package === name);
    const isBehind = row => install => compareVersions(install.version, row.since) < 0;
    const above = rows.filter(row => row.package === name && installs.some(isBehind(row)))
      .filter((row, i, all) => all.findIndex(other => other.since === row.since && other.gain === row.gain) === i)
      .sort((a, b) => compareVersions(a.since, b.since));
    if (!above.length) return [];
    const behind = installs.filter(isBehind(above.at(-1)));
    const installed = [...new Set(behind.map(install => install.version))].sort(compareVersions)
      .map(version => ({ version, where: behind.filter(install => install.version === version).map(install => install.where).sort() }));
    return [{ package: name, installed, rows: above.map(({ since, gain, source, option }) => ({ since, gain, source, option })) }];
  });
}

// The static tools whose config can sit unused: each is wired when a command runs it, as the command word itself (after
// npx, bunx, a package manager's exec, or a node_modules/.bin/ path), never as an argument (`echo fallow`) or prose.
const WIRED_TOOLS = {
  eslint: words => words[0] === 'eslint' || (words[0] === 'next' && words[1] === 'lint'),
  biome: words => words[0] === 'biome',
  fallow: words => words[0] === 'fallow',
};
// A command is shell text (split into segments and words) or, from a non-shell process call, its argument words as
// passed (spawnSync('npx', ['fallow'])), never re-split, so one argument stays one word.
const commandHeads = command => (Array.isArray(command) ? [runnerStripped([...command])] : commandWords(command))
  .filter(words => words.length).map(words => [path.posix.basename(words[0]), ...words.slice(1)]);
const runs = (tool, commands) => commands.some(command => commandHeads(command).some(WIRED_TOOLS[tool]));
// Each segment's words as written, after any NAME=value prefix: `bun test` and `node --test` keep their runner word.
const rawWords = text => shellSegments(text).map(segment => {
  while (segment.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(segment[0].text) && segment[0].quotedAt > segment[0].text.indexOf('=')) segment.shift();
  return segment.map(word => word.text);
}).filter(words => words.length);
// `bun test`, and `node` with --test among the options before its first argument (`node app.mjs --test` passes --test
// to the app).
const bunTest = text => rawWords(text).some(words => words[0] === 'bun' && words[1] === 'test');
// Node options read before the script: an option that takes its value as the next word consumes it, `--` or the first
// operand ends them, and -e/-p (code on the command line) leave no test run.
const NODE_VALUE_OPTIONS = new Set(['--import', '--require', '-r', '--loader', '--experimental-loader', '--env-file', '--conditions',
  '-C', '--test-name-pattern', '--test-skip-pattern', '--test-reporter', '--test-reporter-destination', '--test-concurrency',
  '--test-timeout', '--test-shard', '--input-type', '--title', '--max-old-space-size', '--stack-size', '--watch-path', '--inspect-port']);
const nodeTest = text => rawWords(text).some(words => {
  if (words[0] !== 'node') return false;
  for (let i = 1; i < words.length; i++) {
    const word = words[i];
    if (word === '--test') return true;
    // `-` alone is the stdin script operand: what follows is its arguments.
    if (word === '--' || word === '-' || !word.startsWith('-') || ['-e', '--eval', '-p', '--print'].includes(word)) return false;
    if (NODE_VALUE_OPTIONS.has(word)) i++;
  }
  return false;
});
// One forward pass over source text that knows strings: `code` is the text with comments dropped (// and /* */ for a
// JS-like program, # for Python, Ruby and TOML), and `masked` is the same text, position for position, with every
// string's contents blanked, so a search on it never matches inside a string. A comment marker inside a string is
// text. A triple-quoted string (Python, TOML) runs to its closing triple. Each character is visited once.
function lex(text, hash) {
  const code = [], masked = [];
  // The last stretch of code kept, for regexCanStart; `seen` once any code is kept.
  let tail = '', seen = false;
  const keep = (chunk, mask) => { code.push(chunk); masked.push(mask); tail = (tail + chunk).slice(-64); if (/\S/.test(chunk)) seen = true; };
  const n = text.length;
  const skipTo = (from, mark) => { const at = text.indexOf(mark, from); return at < 0 ? n : at; };
  for (let i = 0; i < n;) {
    const c = text[i];
    if (!hash && c === '/' && text[i + 1] === '/') { i = skipTo(i, '\n'); continue; }
    if (!hash && c === '/' && text[i + 1] === '*') { const end = skipTo(i + 2, '*/'); i = end < n ? end + 2 : n; continue; }
    if (hash && c === '#') { i = skipTo(i, '\n'); continue; }
    // A JS regex literal, where an expression can start (after punctuation or a keyword such as return): its body is
    // blanked like a string's, so /spawnSync("fallow")/ runs nothing. It ends at an unescaped / outside a [...] class
    // on the same line within 400 characters; one that does not is left as code, so each / costs bounded time.
    if (!hash && c === '/' && regexCanStart(tail, seen)) {
      let j = i + 1, inClass = false;
      const limit = Math.min(n, i + 400);
      for (; j < limit && text[j] !== '\n'; j++) {
        if (text[j] === '\\') { j++; continue; }
        if (text[j] === '[') inClass = true;
        else if (text[j] === ']') inClass = false;
        else if (text[j] === '/' && !inClass) break;
      }
      if (j < limit && text[j] === '/') {
        const literal = text.slice(i, j + 1);
        keep(literal, `/${literal.slice(1, -1).replace(/[^\n]/g, ' ')}/`);
        i = j + 1;
        continue;
      }
    }
    if (c === '"' || c === "'" || c === '`') {
      let j;
      if (hash && c !== '`' && text.startsWith(c.repeat(3), i)) { const end = skipTo(i + 3, c.repeat(3)); j = end < n ? end + 3 : n; }
      else {
        j = i + 1;
        while (j < n && text[j] !== c && (c === '`' || text[j] !== '\n')) j += text[j] === '\\' ? 2 : 1;
        j = Math.min(j + 1, n);
      }
      const literal = text.slice(i, j);
      keep(literal, literal.length < 2 ? literal : literal[0] + literal.slice(1, -1).replace(/[^\n]/g, ' ') + literal.at(-1));
      i = j;
      continue;
    }
    keep(c, c);
    i++;
  }
  return { code: code.join(''), masked: masked.join('') };
}
// Whether a / starts a regex rather than dividing: the code so far ends (spaces aside) in punctuation that takes an
// operand, or a keyword that does, or there is no code yet. Reads only the kept tail, so it costs constant time.
function regexCanStart(tail, seen) {
  const end = tail.trimEnd();
  if (!end) return !seen;
  if (/[(,=:[!&|?{};+\-*%<>~^]$/.test(end)) return true;
  return /(?:^|[^\w$.])(?:return|typeof|case|in|of|void|yield|await|delete|throw|new|else|do)$/.test(end);
}
const jsCode = text => lex(text, false).code;
const hashCode = text => lex(text, true).code;
const lexOf = (name, text) => lex(text, /\.(?:py|rb)$/.test(name));
// A TOML table header line, lexed: { array, keys } with each dotted key segment unquoted, or { keys: null } for a
// header it cannot read (which then matches no table); null for a line that is no header. Brackets and dots inside
// quotes are blanked in the masked text, so they never end a segment.
function tomlHeader({ code, masked }) {
  const m = /^[ \t]*(\[\[?)(.*?)(\]\]?)[ \t]*\r?$/.exec(masked);
  if (!m) return /^[ \t]*\[/.test(masked) ? { keys: null } : null;
  const array = m[1] === '[[';
  if (array !== (m[3] === ']]')) return { keys: null };
  const start = masked.indexOf(m[1]) + m[1].length;
  const keys = [];
  let from = start;
  const end = start + m[2].length;
  for (let i = start; i <= end; i++) {
    if (i < end && masked[i] !== '.') continue;
    const raw = code.slice(from, i).trim();
    const quoted = /^"([^"]*)"$|^'([^']*)'$/.exec(raw);
    if (quoted) keys.push(quoted[1] ?? quoted[2]);
    else if (/^[A-Za-z0-9_-]+$/.test(raw)) keys.push(raw);
    else return { array, keys: null };
    from = i + 1;
  }
  return { array, keys };
}
// A program runs a command through a process call, found outside strings and comments: a shell call (exec, execSync,
// execaCommand, os.system, system, or subprocess with a string) runs its string as shell text; any other (spawn,
// execFile, execa, Bun.spawn, subprocess with a list) runs its program and argument array word for word. A zx template
// ($`fallow check`) is shell text. A string anywhere else (a log line, a message) runs nothing.
const CALL = /(?:^|[^\w.$])(spawn|spawnSync|exec|execSync|execFile|execFileSync|execa|execaSync|execaCommand|execaCommandSync|Bun\.spawn|Bun\.spawnSync|subprocess\.(?:run|call|check_call|check_output|Popen)|os\.system|system)\s*\(/g;
const SHELL_CALLS = new Set(['exec', 'execSync', 'execaCommand', 'execaCommandSync', 'os.system', 'system']);
const MAX_ARG = 2000;
// The literal string starting at `at` (whose masked text is blanked between its quotes): its text and end, or null
// for a template that substitutes a value (`${...}`).
function stringAt({ code, masked }, at) {
  const c = code[at];
  if (c !== '"' && c !== "'" && c !== '`') return null;
  let end = at + 1;
  while (end < masked.length && masked[end] !== c) end++;
  const value = code.slice(at + 1, end);
  return c === '`' && value.includes('${') ? null : { value, end: end + 1 };
}
// Whether the expression that began at a literal is complete at `end`: what follows (spaces aside) closes the
// argument, so `"fallow" + suffix` is no literal command. A lookahead that runs out on spaces short of the text's end
// fails closed.
const completeAt = (masked, end) => {
  const rest = masked.slice(end, end + 64);
  if (/^\s*[,)\]}]/.test(rest)) return true;
  return rest.trim() === '' && end + rest.length >= masked.length;
};
// The argument at `at` in lexed source: a complete string literal's text, or an array literal's elements, where an
// element that is not a complete string literal is UNKNOWN in its place ([printer, "fallow"] runs no fallow); else
// null.
function argAt(source, at) {
  const { code, masked } = source;
  while (at < code.length && /\s/.test(code[at])) at++;
  if (code[at] !== '[') {
    const literal = stringAt(source, at);
    return literal && completeAt(masked, literal.end) ? literal : null;
  }
  const values = [];
  let depth = 0, start = at + 1, end = at;
  const element = (from, to) => {
    let i = from;
    while (i < to && /\s/.test(code[i])) i++;
    if (i >= to) return;
    const literal = stringAt(source, i);
    values.push(literal && masked.slice(literal.end, to).trim() === '' ? literal.value : UNKNOWN);
  };
  for (; end < masked.length && end - at < MAX_ARG; end++) {
    const ch = masked[end];
    if (ch === '[' || ch === '(' || ch === '{') depth++;
    else if (ch === ']' || ch === ')' || ch === '}') { if (--depth === 0) break; }
    else if (ch === ',' && depth === 1) { element(start, end); start = end + 1; }
  }
  if (masked[end] !== ']' || depth !== 0) return null;
  element(start, end);
  return completeAt(masked, end + 1) ? { values, end: end + 1 } : null;
}
function callArgs(source, name, at) {
  const first = argAt(source, at);
  if (!first) return null;
  if (first.values) return first.values;
  const comma = /^\s*,/.exec(source.masked.slice(first.end, first.end + 64));
  const second = comma ? argAt(source, first.end + comma[0].length) : null;
  if (SHELL_CALLS.has(name) || (name.startsWith('subprocess.') && !second?.values)) return first.value;
  return [first.value, ...(second?.values ?? [])];
}
// The index of the ) closing the call whose ( is at `paren`, within MAX_ARG characters of masked text; else -1.
function callEnd(masked, paren) {
  let depth = 0;
  for (let i = paren; i < masked.length && i - paren < MAX_ARG; i++) {
    if (masked[i] === '(') depth++;
    else if (masked[i] === ')' && --depth === 0) return i;
  }
  return -1;
}
function processCommands(source) {
  const out = [];
  for (const m of source.masked.matchAll(CALL)) {
    const command = callArgs(source, m[1], m.index + m[0].length);
    if (command !== null) out.push(command);
  }
  for (const m of source.masked.matchAll(/\$`/g)) {
    const template = stringAt(source, m.index + 1);
    if (template?.value !== undefined) out.push(template.value);
  }
  return out;
}
// The commit-status route only: repos/<owner>/<repo>/statuses/<sha>, in a path or URL. A deployment's statuses
// (repos/<owner>/<repo>/deployments/<id>/statuses) are not one. Split once, so a long word costs linear time.
const statusRoute = word => {
  const parts = word.split('/');
  const repos = parts.indexOf('repos');
  // A variable may stand for owner/repo together (repos/$REPO/statuses/$SHA).
  const at = parts[repos + 3] === 'statuses' ? repos + 3 : parts[repos + 2] === 'statuses' && /^(?:\$|\u0000|\{)/.test(parts[repos + 1] ?? '') ? repos + 2 : -1;
  return repos >= 0 && at > 0 && (parts[at + 1] ?? '') !== '';
};
// A command that posts a commit status: `gh api` with a POST method or a state field, or curl sending data with POST,
// each with a /statuses/ endpoint among its words. Printing the endpoint (echo, a log line) posts nothing.
function postsStatus(command) {
  return commandHeads(command).some(words => {
    // The command first, then its endpoint.
    const isGh = words[0] === 'gh' && words[1] === 'api', isCurl = words[0] === 'curl';
    if (!isGh && !isCurl) return false;
    const endpoint = words.some(statusRoute);
    if (!endpoint) return false;
    const has = (flags, value) => words.some((word, i) => flags.includes(word) && (value === undefined || value.test(words[i + 1] ?? '')))
      || words.some(word => flags.some(flag => word.startsWith(`${flag}=`) && (value === undefined || value.test(word.slice(flag.length + 1)))));
    const method = has(['-X', '--method', '--request'], /^POST$/i) || words.includes('-XPOST');
    const otherMethod = has(['-X', '--method', '--request'], /^(?!POST$)/i) || words.some(word => /^-X(?!POST$)./i.test(word));
    if (otherMethod) return false;
    if (isGh) return method || has(['-f', '-F', '--field', '--raw-field'], /^state=/);
    // curl -G (or --get) sends its data as a query string on a GET.
    if (words.includes('-G') || words.includes('--get')) return false;
    return method || has(['-d', '--data', '--data-raw', '--data-binary', '--json']);
  });
}
// A program's own status calls, found outside strings: an Octokit createCommitStatus(...), PyGithub's
// .create_status(...), octokit.request('POST /repos/.../statuses/...'), a requests/httpx post or a fetch with method
// POST to a /statuses/ URL.
function callsStatus(source) {
  const { code, masked } = source;
  if (/(?:^|[^\w$])createCommitStatus\s*\(|\.create_status\s*\(/.test(masked)) return true;
  for (const m of masked.matchAll(/(?:^|[^\w$])(request|requests\.post|httpx\.post|fetch)\s*\(/g)) {
    const first = argAt(source, m.index + m[0].length);
    if (first?.value === undefined || !statusRoute(first.value.trim().split(/\s+/).at(-1))) continue;
    // fetch's options are read only inside the same call's parentheses.
    const end = m[1] === 'fetch' ? callEnd(masked, m.index + m[0].length - 1) : -1;
    if (m[1] === 'request' ? /^POST\s/.test(first.value)
      : m[1] !== 'fetch' || (end > 0 && /method\s*:\s*['"]POST['"]/i.test(code.slice(first.end, end)))) return true;
  }
  return false;
}
// The scripts in scripts/ and bin/ that post a commit status, each read as text and never run.
function statusScripts(r, root) {
  const out = [];
  let reads = 0;
  for (const dir of RUNNER_DIRS) {
    if (!r.isDir(root, dir)) continue;
    for (const name of r.names(path.join(root, dir))) {
      if (reads >= MAX_RUNNER_FILES) break;
      // A dotfile (an env file above all), a name that speaks of secrets, or any name that is not a known script format
      // is never opened.
      const shell = SHELL_SCRIPT.test(name);
      if (name.startsWith('.') || secretName(name) || (!shell && !CODE_SCRIPT.test(name)) || !r.isFile(root, `${dir}/${name}`)) continue;
      reads++;
      const text = r.smallText(path.join(root, dir, name)) ?? '';
      // A shell script's command lines, or a program's process calls; status: whether one of them, or the program's own
      // API call, posts a commit status.
      const source = shell ? null : lexOf(name, text);
      // A shell script is read whole, so a multiline quoted argument or a continuation stays one command.
      const commands = shell ? [text] : processCommands(source);
      const status = commands.some(postsStatus) || (source !== null && callsStatus(source));
      if (status) out.push(`${dir}/${name}`);
    }
  }
  return out;
}
// The static tools present by config or package that no package.json script or lint-staged entry runs.
// Only those are read: a workflow step, Makefile, justfile, hook or other script that runs a tool is not seen.
function unwiredTools(present, commandTexts) {
  return Object.keys(WIRED_TOOLS).filter(tool => present.includes(tool) && !runs(tool, commandTexts) && !wrapped(tool, commandTexts));
}
// A script that hands a tool to a program of the repo's own, by its name (`node scripts/fallow-ratchet.mjs`) or as its
// argument (`bun scripts/check.ts fallow`, `bash scripts/gate.sh "$dir/osv-scanner"`). The program is not read, and its own test file is no run of the tool.
const PROGRAM = /\.(?:[cm]?[jt]s|sh|py)$/, PROGRAM_TEST = /\.(?:test|spec)\.[^.]+$/;
const wrapped = (tool, texts) => texts.some(text => rawWords(text).some(words => {
  const at = words.findIndex(word => PROGRAM.test(word));
  if (at < 0 || at > 2 || PROGRAM_TEST.test(words[at]) || (at > 0 && !/^(?:node|bun|tsx|deno|bash|sh|zsh|python3?)$/.test(words[0]))) return false;
  return path.posix.basename(words[at]).split(/[-_.]/).includes(tool) || words.slice(at + 1).some(word => path.posix.basename(word) === tool);
}));
// The merge gates beside a GitHub Actions PR workflow: a local conductor's check graph, Buildkite, a pre-push hook file
// (found by name, never opened), simple-git-hooks in package.json,
// and (read only when there is no PR workflow) a script in scripts/ or bin/ that posts commit statuses.
function otherGates(r, root, pkg, infraFound, prWorkflow, lazyRunnerTexts) {
  const gates = [];
  if (infraFound.includes('.ci/checks.json')) gates.push('.ci/checks.json');
  if (infraFound.includes('.buildkite/')) gates.push('.buildkite/');
  for (const file of PRE_PUSH_FILES) if (r.isFile(root, file)) gates.push(file);
  if (isMap(pkg['simple-git-hooks']) && Object.hasOwn(pkg['simple-git-hooks'], 'pre-push')) gates.push('package.json simple-git-hooks (pre-push)');
  if (!prWorkflow)
    for (const where of lazyRunnerTexts()) gates.push(`${where} (commit status)`);
  return [...new Set(gates)];
}
// What is left of eng as a repo dependency: the package in a manifest, or a legacy `eng gate` (0.x) in a package script or
// a workflow step. eng is a machine tool with no gate command, and runs on latest.
function legacyEng(manifests, scriptsByWhere) {
  const depends = manifests.some(manifest => DEPENDENCY_GROUPS.some(group => isMap(manifest[group]) && Object.hasOwn(manifest[group], ENG_PACKAGE)));
  const out = depends ? [`package.json: ${ENG_PACKAGE} dependency`] : [];
  for (const [where, list] of scriptsByWhere)
    if (list.some(text => commandWords(text).some(words => words[0] === 'eng' && words[1] === 'gate'))) out.push(`${where}: eng gate`);
  return out;
}
// How many minor releases a recorded eng.version is behind this eng, or null when it is not a release version.
function minorsBehind(pin) {
  const at = semver(pin), now = semver(ENG_VERSION);
  if (!at || !now) return null;
  if (at[0] !== now[0]) return at[0] < now[0] ? Infinity : 0;
  return Math.max(0, now[1] - at[1]);
}

// Everything the scanner knows about a repo, read once. The working directory is the repo: eng asks no git for a root.
// advised: the npm packages the advisories: block asks about (advisoryRows), and gained: those a gain names (gainRows);
// with none it reads no lockfile for them.
export function collectFacts(root, io = fs, advised = [], gained = []) {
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
  // The members a package manager installs from the root lockfile: those the declared workspace patterns name. The
  // apps/ and packages/ folders join members by layout below, but only a declared member shares the root's lockfile,
  // its dependencies and its configs.
  // Each folder found is matched against every pattern (`apps/*`, `apps/**`, `packages/*/*`), and a negated one
  // (`!apps/standalone`, `!apps/*-legacy`, `!**/legacy`) takes it back out. memberOf is true or false, or null when a
  // pattern the scanner cannot read (braces, classes, extglobs) could decide it; versionSettled then needs both what
  // the root lockfile resolves and what the folder declares to settle.
  // Membership follows the package manager that owns the root lockfile: pnpm (pnpm-lock.yaml) reads only
  // pnpm-workspace.yaml, the others (package-lock.json, yarn.lock, bun.lock) only package.json `workspaces`. With no
  // pnpm-workspace.yaml there is one set of rules. Otherwise, when the lockfile does not settle which manager installs
  // (none, or both kinds), a folder is a member only where both sets agree, and unknown where they differ. Both sets
  // still find folders above.
  const ruleSet = list => {
    const strings = list.filter(p => typeof p === 'string' && p.trim());
    const includes = strings.filter(p => !p.trim().startsWith('!')).map(globMatcher);
    const exclusions = strings.filter(p => p.trim().startsWith('!')).map(p => globMatcher(p.trim().slice(1)));
    // Each matcher answers true, false or null (unknown); an exclusion that matches wins, and an unknown on either
    // side leaves the folder unknown unless something certain decides it.
    return dir => {
      const out = exclusions.map(matcher => matcher.test(dir));
      if (out.includes(true)) return false;
      const into = includes.map(matcher => matcher.test(dir));
      if (into.includes(true)) return out.includes(null) ? null : true;
      return into.includes(null) ? null : false;
    };
  };
  const byWorkspaces = ruleSet(monorepo ? workspaces : []);
  const byPnpm = ruleSet(monorepo && pnpmWorkspace ? pnpmWorkspacePatterns(r, root) : []);
  const pnpmLock = r.isFile(root, 'pnpm-lock.yaml');
  const otherLock = ['package-lock.json', 'yarn.lock', 'bun.lock', 'bun.lockb', 'npm-shrinkwrap.json'].some(file => r.isFile(root, file));
  const memberOf = !pnpmWorkspace || (otherLock && !pnpmLock) ? byWorkspaces
    : pnpmLock && !otherLock ? byPnpm
    : dir => { const a = byPnpm(dir), b = byWorkspaces(dir); return a === b ? a : null; };
  if (monorepo && apps) patterns.push('apps/*');
  if (monorepo && packages) patterns.push('packages/*');
  const members = [...new Set(memberDirs(r, root, patterns))].sort().slice(0, 200);
  const runtimeDirs = RUNTIME_DIRS.filter(dir => r.isDir(root, dir));
  const folderDirs = runtimeDirs.filter(dir => !members.includes(dir));
  const memberPackages = members.map(member => r.json(path.join(root, member, 'package.json')) ?? {});
  const memberNames = new Set(memberPackages.map(member => member.name).filter(name => typeof name === 'string'));
  // A JS project of its own outside the workspace members: a top-level runtime folder (web/, server/) or, in a repo
  // that declares no workspace, an apps/<name>/ folder, each with its own package.json. Its dependencies and scripts
  // count like a member's.
  const appDirs = apps && !monorepo ? r.entries(path.join(root, 'apps')).filter(entry => entry.isDirectory()).map(entry => `apps/${entry.name}`) : [];
  const ownDirs = [...new Set([...folderDirs, ...appDirs])].filter(dir => !members.includes(dir) && r.isFile(root, `${dir}/package.json`)).sort();
  const ownPackages = ownDirs.map(dir => r.json(path.join(root, dir, 'package.json')) ?? {});
  // The pooled manifests, as on main: the root and the workspace members (a project of its own feeds no detection).
  const manifests = [pkg, ...memberPackages];
  // Each JS project with its folder: the root, each workspace member, each project of its own.
  const projects = [{ dir: '', manifest: pkg }, ...members.map((dir, i) => ({ dir, manifest: memberPackages[i], member: memberOf(dir) })),
    ...ownDirs.map((dir, i) => ({ dir, manifest: ownPackages[i] }))];
  const union = (rootNames, memberKey) => [...new Set([...rootNames,
    ...memberPackages.flatMap(member => isMap(member[memberKey]) ? Object.keys(member[memberKey]) : [])])]
    .filter(name => !memberNames.has(name)).sort();
  const dependencies = union(rootDependencies, 'dependencies');
  const devDependencies = union(rootDevDependencies, 'devDependencies');
  const config = readConfig(r, root);
  const layout = layoutFacts(r, root, members);
  // Infra files at the root and in each workspace member, as on main: a project of its own feeds no detection.
  const found = [...new Set([...infra(r, root), ...members.flatMap(member => infra(r, path.join(root, member), `${member}/`)),
    ...convexCrons(r, root, layout)])].sort();
  const allDeps = new Set([...dependencies, ...devDependencies]);
  const corroborated = corroboratedDependencies(manifests, memberNames);
  const pm = packageManager(r, root, pkg);
  const python = pythonFacts(r, root);
  // Vite+ inline tests and lint: the package itself, or a `vp test` / `vp check` script in the root or a member package.
  const scripts = manifests.flatMap(manifest =>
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
  const appOwn = ownDirs.filter(dir => dir.startsWith('apps/'));
  const configFilesIn = (pattern, folderPattern) => [...configFiles(r, root, pattern),
    ...inDirs([...members, ...appOwn], pattern), ...inDirs(folderDirs, folderPattern)].sort();
  // verification/ and each folder in it, at the root and in each member or JS project folder.
  const verificationDirs = ['', ...members, ...ownDirs].flatMap(base => {
    const dir = base ? `${base}/verification` : 'verification';
    return r.isDir(root, dir) ? [dir, ...r.entries(path.join(root, dir)).filter(entry => entry.isDirectory()).map(entry => `${dir}/${entry.name}`)] : [];
  });
  const inlineVitest = configFilesIn(/^vite\.config\./, /^vite\.config\./)
    // A config whose name speaks of secrets (vite.config.secrets.ts) is never opened.
    .filter(file => !secretName(path.basename(file)) && VITEST_IMPORT.test(r.text(path.join(root, file)) ?? ''));
  // In a subfolder of a repo the trunk is the repo's, and so are the workflows and the skill folders where the folder
  // has none of its own. A folder with its own eng.config.yml is a scope of its own and takes only the trunk, so no
  // record starts to drift on the repo's files. A root workflow's command may run in any folder, so it names no test
  // runner here.
  const home = gitHome(r, root), within = path.relative(home, path.resolve(root)).split(path.sep).join('/');
  const inherits = Boolean(within) && !config.present, rootWorkflows = inherits && !r.isDir(root, '.github/workflows');
  const workflowList = workflows(r, rootWorkflows ? home : root);
  const commandTexts = [...scripts, ...(rootWorkflows ? [] : workflowList.flatMap(workflow => workflow.live))];
  const testConfigs = [...configFilesIn(/^(?:vitest(?:\..+)?|jest)\.config\./, VITEST_CONFIG),
    ...inDirs(verificationDirs, VITEST_CONFIG), ...inlineVitest, ...(vpTest ? ['vp-test'] : []),
    ...(commandTexts.some(bunTest) ? ['bun-test'] : []),
    ...(commandTexts.some(nodeTest) ? ['node-test'] : []), ...python.test_configs];
  const e2eConfigs = [...configFilesIn(/^(?:playwright|cypress)\.config\.|^e2e(?:\..+)?\.config\./, /^(?:playwright|e2e(?:\..+)?)\.config\./),
    ...inDirs(verificationDirs, E2E_CONFIG)];
  if (r.isDir(root, 'tools/e2e')) e2eConfigs.push('tools/e2e/');
  // The e2e runner as on main: the root's verification/ folders and the runtime folders, each owned by the deepest
  // workspace member that holds it, else the root.
  const rootVerification = verificationDirs.filter(dir => dir === 'verification' || dir.startsWith('verification/'));
  const e2eRunner = e2eRunnerEvidence(r, root, pkg, members, memberPackages, [...rootVerification, ...folderDirs]);
  const agents = r.bytes(path.join(root, 'AGENTS.md'));
  // The scripts in scripts/ and bin/, read once and only when no PR workflow makes other gates a question.
  let runnerCache = null;
  const lazyRunnerTexts = () => (runnerCache ??= statusScripts(r, root));
  // lint-staged maps globs to a command or a list of them.
  const lintStaged = isMap(pkg['lint-staged']) ? Object.values(pkg['lint-staged']).flat().filter(text => typeof text === 'string') : [];
  const staticPresent = [...STATIC_TOOLS.filter(present(r, root, allDeps)).map(([id]) => id), ...(vpCheck ? ['vp-check'] : []),
    ...python.static_tools].sort();
  const unwired = unwiredTools(staticPresent, [...scripts, ...lintStaged]);
  const prWorkflow = workflowList.some(workflow => workflow.on.some(trigger => PR_TRIGGERS.includes(trigger)));
  const ownSkills = skillDirectories(r, root), skillHome = inherits && !ownSkills.skill_dirs.length ? home : root;
  const skills = skillHome === root ? ownSkills : skillDirectories(r, home);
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
  // Advisories and gains ask in one pass, so each lockfile is read once; the advisories see only the packages they name.
  const locks = lockReader(r);
  const seen = installs(locks, root, projects, memberOf, [...new Set([...advised, ...gained])].sort());
  // Packages of the JS projects no root lockfile installs: a runtime or app folder, or one with a lockfile of its own. They
  // only wake an undecided area, as file hints that name the folder.
  const nestedDeps = [...new Set([...ownDirs, ...lockFolders(r, root).filter(dir => !members.includes(dir))])].sort().flatMap(dir => {
    const manifest = r.json(path.join(root, dir, 'package.json')) ?? {};
    return [...new Set(['dependencies', 'devDependencies'].flatMap(key => isMap(manifest[key]) ? Object.keys(manifest[key]) : []))].sort()
      .map(name => ({ dir, name, dev: !(isMap(manifest.dependencies) && Object.hasOwn(manifest.dependencies, name)) }));
  });
  const advisedOnly = list => list.filter(entry => advised.includes(entry.package));
  // A Blood repo, by its package.blood, workspace.blood or any other .blood file at the root.
  const blood = r.names(root).find(name => name.endsWith('.blood') && r.isFile(root, name));
  const facts = {
    repo: {
      has_eng_config: config.present,
      eng_version_pin: config.pin,
      // How many minor releases the pin is behind this eng (null with no pin or no release version), and the
      // top-level keys of an eng.config.yml that is another tool's file (null when it is a record or absent).
      eng_version_behind: config.pin === null ? null : minorsBehind(config.pin),
      foreign_config: config.foreign,
      legacy_eng: legacyEng(manifests, [['package.json scripts', scripts],
        ...(rootWorkflows ? [] : workflowList.map(workflow => [`.github/workflows/${workflow.file}`, workflow.live]))]),
      git: gitFacts(r, home),
      // Only in a subfolder of a git repo: where the repo's root is, and what beside the trunk was read there.
      ...(within ? { git_root: path.relative(path.resolve(root), home).split(path.sep).join('/'),
        from_git_root: [...(rootWorkflows && workflowList.length ? ['workflows'] : []), ...(skillHome !== root && skills.skill_dirs.length ? ['skill folders'] : [])] } : {}),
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
        ...(blood ? { blood } : {}),
      },
      dependencies,
      dev_dependencies: devDependencies,
      corroborated_dependencies: corroborated,
      ...(nestedDeps.length ? { nested_dependencies: nestedDeps } : {}),
      // installs and direct (not enumerable: the report prints only what an advisory or a gain matches): versions per
      // lockfile, and what each project resolves of a package it declares itself.
      versions: unprinted(versionFacts(r, root, projects), { installs: { found: advisedOnly(seen.found), unread: advisedOnly(seen.unread) },
        direct: directInstalls(locks, root, projects, seen, gained) }),
      // detect (not enumerable, so the facts keep their shape): the Python facts detection reads, as on main.
      python: Object.defineProperty({ present: python.present, declared: python.declared, pyproject: python.pyproject, dependencies: python.dependencies,
        runtime_dependencies: python.runtime_dependencies, uv_lock: python.uv_lock, sources: python.sources, scripts: python.scripts },
        'detect', { value: python.detect }),
      gems: gems(r.text(path.join(root, 'Gemfile'))),
      infra: found,
      marker_dirs: markerDirs,
      html_entries: HTML_ENTRIES.filter(file => r.isFile(root, file)),
      secrets: secrets.secrets,
      env_files: secrets.env_files,
      scripts: rootScripts,
      js_dirs: jsDirs,
    },
    verification: {
      tsconfig_strict: statedStrict.includes(false) ? false : statedStrict.length ? true : null,
      tsconfig_extends: strictExtends,
      static_tools: staticPresent,
      // A static tool present by config or package that no package.json script or lint-staged entry runs.
      static_unwired: unwired,
      test_configs: [...new Set(testConfigs)].sort(),
      e2e_configs: [...new Set(e2eConfigs)].sort(),
      e2e_runner: [...new Set(e2eRunner)].sort(),
      tla_files: tlaFiles(r, root),
      agents_md_lines: lines(agents?.toString('utf8') ?? null),
      agents_md_bytes: agents?.length ?? null,
      claude_md: r.fileOrLink(root, 'CLAUDE.md'),
      skills_dir: skills.skill_dirs.length > 0,
      ...skills,
      ...agentSkills(r, skillHome, skills.skill_dirs),
      scheduled_verification: scheduledVerification,
      security_tools: securityTools(r, root, pkg, workflowList),
      ratchet_files: [...new Set([...['', ...members].flatMap(dir => RATCHET_FILES.filter(name => r.isFile(root, dir ? `${dir}/${name}` : name))
        .map(name => (dir ? `${dir}/${name}` : name))), ...python.ratchet_files])],
    },
    delivery: {
      workflows: workflowList,
      // pr_gate: a GitHub Actions workflow on a PR trigger. other_gates: every other merge gate the files show.
      pr_gate: prWorkflow,
      other_gates: otherGates(r, root, pkg, found, prWorkflow, lazyRunnerTexts),
      buildkite: found.includes('.buildkite/'),
      release_tooling: RELEASE_TOOLS.filter(present(r, root, allDeps)).map(([id]) => id),
      release_workflows: workflowList.filter(workflow => workflow.release).map(workflow => workflow.file),
      tag_trigger: workflowList.some(workflow => workflow.tags),
      // A pre-0.30 record with no decision yet: the first scan is a baseline pass, not a flood of gaps.
      record: { decisions: config.decisions, old_shape: config.oldShape,
        baseline_pass: config.oldShape.length > 0 && Object.keys(config.decisions).length === 0 },
    },
  };
  facts.repo.shape = repoShape(config.shape);
  unprinted(facts.delivery, { leads: workflowLeads(workflowList, rootWorkflows ? projects.map(project => ({ ...project, dir: path.posix.join(within, project.dir) })) : projects) });
  return facts;
}

// The repo's shape: as recorded (shape: in eng.config.yml), else app. It is never inferred from the files: a repo reads
// as app, and is asked every question, until its record says otherwise. A recorded value outside SHAPES reads as app
// and is drift (questions()).
function repoShape(recorded) {
  if (recorded === null) return { value: 'app', source: 'default' };
  return SHAPES.includes(recorded) ? { value: recorded, source: 'recorded' } : { value: 'app', source: 'invalid', recorded };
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

// [area, option ID or null, fact source, matchers, 'hint' or 'detail'?]. A null ID rebuts not-applicable without choosing a catalogue
// option. A 'hint' row (new in 0.63.0) only wakes its area and shows as a file hint: it never rebuts not-applicable, so
// no record drifts on it.
const DETECTORS = [
  ...Object.entries(PACKAGE_MANAGER_OPTIONS).map(([manager, id]) => ['package_manager', id, 'manager', [manager]]),
  ['data', 'convex', 'infra', [/(?:^|\/)convex(?:\/|\.json)$/]],
  ['data', 'convex', 'deps', ['convex']],
  ['hosting', 'railway', 'infra', [/^railway\./]],
  ['hosting', 'vercel', 'infra', ['vercel.json']],
  ['web_ui', 'astro', 'deps', ['astro']],
  // Signals new in 0.63.0 are hints: they name no option and rebut no not-applicable, so no record drifts on them. SvelteKit
  // by its package or a svelte.config.* only wakes the web UI area.
  ['web_ui', null, 'deps', ['@sveltejs/kit'], 'hint'],
  ['web_ui', null, 'infra', [/(?:^|\/)svelte\.config\.[^/ ]+$/], 'hint'],
  // Drizzle (it drives Postgres, SQLite and MySQL) only shows the data area; it names no option.
  ['data', null, 'deps', ['drizzle-orm'], 'hint'],
  ['data', null, 'infra', [/(?:^|\/)drizzle\.config\.[^/ ]+$/], 'hint'],
  ['release_cutting', 'changesets-semver', 'release', ['changesets']],
  // What shows a repo releases: a release tool, a tag trigger, or a workflow named for it or that creates a GitHub Release.
  ['release_cutting', null, 'release_evidence', [/./], 'hint'],
  ['static_analysis', 'vp-check-fallow', 'tools', ['fallow']],
  ['static_analysis', 'taste-engines', 'tools', ['eslint', 'biome']],
  ['verification', 'e2e-runner', 'e2e_runner', [/./]],
  ['edge', null, 'infra', [/(?:^|\/)cloudflare\.config\.ts$/, /(?:^|\/)wrangler(?:\.[^./]+)*\.(?:toml|jsonc?)$/, 'functions/']],
  // 0.65.0 split native_terminal into mobile, desktop and terminal_ui. These rows only wake an undecided area as file
  // hints and never rebut a recorded not-applicable; none names an option, so nothing new drifts a record.
  ['mobile', null, 'dirs', ['apps/mobile/', 'apps/mobile-nitro/'], 'hint'],
  ['mobile', null, 'deps', ['expo', 'nitro-ui-renderer', 'nitro-ui-cli', 'nitro-ui-core'], 'hint'],
  ['desktop', null, 'dirs', ['src-tauri/'], 'hint'],
  ['desktop', null, 'deps', ['electron', 'tauri', '@tauri-apps/cli', '@tauri-apps/api'], 'hint'],
  ['terminal_ui', null, 'deps', ['@opentui/core', '@opentui/react', '@opentui/solid'], 'hint'],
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
  // R2 through its Convex component or a Wrangler bucket binding, or an S3 client (it may talk to R2, a Railway bucket
  // or S3 itself), only shows the area applies; none names an option, and only @aws-sdk/client-s3 (as in 0.62.1) rebuts
  // not-applicable.
  ['object_storage', null, 'deps', ['@convex-dev/r2'], 'hint'],
  ['object_storage', null, 'infra', [/ \(r2_buckets\)$/], 'hint'],
  // aws4fetch signs any AWS request (SES, SQS), so it is no storage evidence on its own.
  ['object_storage', null, 'deps', ['@aws-sdk/client-s3']],
  ['object_storage', null, 'deps', ['@aws-sdk/lib-storage', '@aws-sdk/s3-request-presigner', 'minio'], 'hint'],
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
  // `ai` among the devDependencies alone serves tests, evals or a build script, not the product.
  ['ai_llm', null, 'runtime_deps', ['ai']],
  ['ai_llm', null, 'deps', ['@convex-dev/ai-budget']],
  ['agent_sandboxes', 'microvm-sandboxes', 'deps', ['e2b', '@e2b/code-interpreter']],
  ['agent_sandboxes', 'cloudflare-codemode-dynamic-workers', 'deps', ['@cloudflare/codemode']],
  ['agent_sandboxes', 'psychoscript', 'deps', ['psychoscript']],
  ['agent_sandboxes', 'tanstack-ai-isolate', 'deps', [/^@tanstack\/ai-isolate(?:-|$)/, '@tanstack/ai-code-mode']],
  // Only the MCP server package is evidence of an agent surface. The 1.x `@modelcontextprotocol/sdk` holds client and
  // server alike, so it is only a hint below, and TanStack Intent also reads the skills a repo's dependencies ship, so
  // it wakes nothing.
  ['agent_surface', null, 'deps', ['@modelcontextprotocol/server']],
  // Beside an OAuth package for MCP, it shows the remote server option.
  ['agent_surface', 'mcp-server-stateless-oauth', 'mcp_oauth', ['server+oauth']],
  // 0.64.0: these may sit in a client or an auth server with no MCP surface of its own, so they wake an undecided area
  // as file hints and never rebut a recorded not-applicable. Effect's McpServer ships inside `effect` itself, which
  // shows nothing about an agent surface, so no package row stands for it.
  ['agent_surface', null, 'deps', ['@modelcontextprotocol/sdk', '@better-auth/mcp', '@better-auth/cimd', '@cloudflare/workers-oauth-provider'], 'hint'],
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
  ['supply_chain', 'trivy', 'security', [/: trivy$/]],
  ['supply_chain', 'osv-scanner', 'osv', [/: osv-scanner$/]],
  ['supply_chain', 'bun-supply-chain-defaults', 'osv', [/: bun supply-chain settings$/]],
  // 0.70.0: what shows a repo serves the public internet: a hosting file, a web framework or a sign-in library. Like
  // every hint it only wakes the area. A shape in MUTED_HINTS never wakes it.
  ['edge_and_abuse', null, 'infra', [/^railway\./, 'vercel.json', /(?:^|\/)cloudflare\.config\.ts$/, /(?:^|\/)wrangler(?:\.[^./]+)*\.(?:toml|jsonc?)$/, 'functions/'], 'hint'],
  ['edge_and_abuse', null, 'deps', ['next', 'nuxt', 'astro', '@sveltejs/kit', /^@remix-run\/(?:react|node|serve)$/, '@tanstack/react-start', 'express', 'fastify', 'hono',
    '@convex-dev/auth', 'better-auth', '@convex-dev/better-auth', /^@clerk\//, /^@workos-inc\/authkit-/, '@convex-dev/workos-authkit',
    '@azure/functions', '@azure/msal-browser', '@azure/msal-react'], 'hint'],
  ['edge_and_abuse', null, 'python', ['django', 'fastapi', 'flask', 'starlette', 'litestar'], 'hint'],
  ['edge_and_abuse', null, 'gems', ['rails'], 'hint'],
  // 0.71.0: the design areas ask about one thing, a web UI, so they wake together. MUTED_HINTS covers them too.
  ...DESIGN_AREAS.flatMap(area => [
    [area, null, 'deps', WEB_UI_DEPS, 'hint'],
    [area, null, 'infra', [/(?:^|\/)svelte\.config\.[^/ ]+$/], 'hint'],
    [area, null, 'html', [/./], 'hint'],
  ]),
  // A 'detail' row never wakes its area: a scraper has Playwright too. It only joins the file hints of one already asked.
  ['primitives_and_tokens', null, 'deps', ['tailwindcss'], 'detail'],
  ['visual_verification', null, 'deps', ['playwright', '@playwright/test', 'e2e', '@e2e-dev/web'], 'detail'],
  // And what shows agents work in the repo, or that it serves or runs them.
  ['agent_trust', null, 'agents', [/./], 'hint'],
  ['agent_trust', null, 'deps', [/^@modelcontextprotocol\//, '@convex-dev/agent', '@cloudflare/ai-chat'], 'hint'],
  ['agent_trust', null, 'corroborated', ['agents'], 'hint'],
  // A non-web Python repo whose production installs nothing known names the stdlib language option. uv is named by
  // the package manager fact, which takes uv.lock only in a repo with no JS toolchain.
  ['language', 'python-stdlib', 'python_shape', ['stdlib-only']],
  ['language', null, 'blood', [/./], 'hint'],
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
// project (package.json or lockfile) in a workspace member or top-level runtime folder. A root tsconfig.json (the
// typescript static tool) also shows JS (languages()), so a Go or Python repo with TypeScript beside it keeps the JS areas.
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
// What a language settles by itself, so a repo in it has nothing to pick: shown in a native block, never a question.
const NATIVE = {
  blood: { errors: 'Blood puts each failure in the function\'s type (`fails { E }`), and the compiler refuses a call that neither handles nor passes it on' },
};
// Python shows when a manifest or script block declares it, or when only .py files do (present).
export const pythonShown = stack => Boolean(stack.python.present ?? stack.python.declared);
// A Python repo, as a shift scoped to Python reads it: Python declared (a manifest, a script block or uv.lock), or .py
// files in a repo with no JS toolchain. A JS repo's stray helper script does not make it one.
export const pythonRepo = stack => Boolean(stack.python.declared || stack.python.uv_lock || (pythonShown(stack) && noJs(stack)));
// The languages the files show, by the names an option's applies_to uses. An empty repo, greenfield included, shows none.
export function languages({ stack, verification }) {
  const shown = { js: !noJs(stack) || verification.static_tools.includes('typescript'), python: pythonShown(stack),
    rust: stack.runtimes.rust, go: stack.runtimes.go, blood: stack.runtimes.blood };
  return LANGUAGES.filter(language => shown[language]);
}
// Settings for one package manager: nothing a repo on the other one can use. A repo that shows neither sees both, and one
// on npm or yarn sees pnpm's, since pnpm is the default to move to.
const MANAGER_SETTINGS = { 'pnpm-supply-chain-defaults': 'pnpm', 'bun-supply-chain-defaults': 'bun' };
function managed({ stack: { package_manager: pm } }) {
  const shown = new Set([pm.id, pm.lockfile_tool, ...(pm.lockfiles ?? []).map(file => LOCKFILES.find(([name]) => name === file)?.[1])].filter(Boolean));
  return option => {
    const needs = MANAGER_SETTINGS[option.id];
    return !needs || !shown.size || shown.has(needs) || (needs === 'pnpm' && !shown.has('bun'));
  };
}
// Whether an option is for this repo: its package manager, and one of its languages.
function fitting(facts) {
  const spoken = languages(facts), manages = managed(facts);
  return option => speaks(option, spoken) && manages(option);
}
// Whether an option is for one of these languages. With none shown, or none stated, it is for any repo.
const speaks = (option, spoken) => !spoken.length || !option.applies_to || option.applies_to.some(language => spoken.includes(language));
// A repo in other languages with no JS toolchain is not asked an area whose every default and proven option is for a
// language it does not show, until the files show the area or the record names it, and its questions list no such option.
// The language area is always asked: it is where a language the catalogue lacks is recorded.
const offLanguage = (area, spoken) => area.id !== 'language' && area.options.some(option => SETTLED.has(option.state))
  && !area.options.some(option => SETTLED.has(option.state) && speaks(option, spoken));
// Unknown runtime dependencies (an include, dynamic dependencies, setup.py or setup.cfg, a requirements/ folder) could
// hide a web framework, so such a repo keeps its questions.
export function nonWebPython(stack) {
  return pythonShown(stack) && noJs(stack) && Array.isArray(stack.python.runtime_dependencies)
    && !stack.python.dependencies.some(name => PYTHON_WEB.includes(name));
}
// Quieting a Python repo's web and app areas needs more: Python declared by a manifest or a script block, not .py files
// alone, and no Go or Rust server beside it, since a helper script does not make a repo non-web.
export const quietPythonRepo = stack => nonWebPython(stack) && Boolean(stack.python.declared) && !stack.runtimes.go && !stack.runtimes.rust;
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
  // Every source that names an option reads what main read: the Python manifests (stack.python.detect; facts built by
  // hand fall back to stack.python) and every static tool present, run by a script or not. A signal new in 0.63.0 only
  // shows its area applies.
  const py = stack.python.detect ?? stack.python;
  const pythonOnly = py.declared && noJs(stack);
  const deps = [...stack.dependencies, ...stack.dev_dependencies];
  // ci_runners recorded under its current key or its 0.x key, as a decision or in the pre-0.30 stack.defaults shape.
  const undecided = area => !Object.hasOwn(delivery.record.decisions, area);
  const runnerKeys = ['ci_runners', ...Object.keys(RENAMED_AREAS).filter(key => RENAMED_AREAS[key] === 'ci_runners')];
  const sources = {
    manager: [stack.package_manager.id],
    deps,
    runtime_deps: stack.dependencies,
    corroborated: stack.corroborated_dependencies ?? [],
    infra: stack.infra,
    dirs: stack.marker_dirs,
    html: stack.html_entries ?? [],
    python: py.dependencies,
    python_shape: pythonOnly && Array.isArray(py.runtime_dependencies) && py.runtime_dependencies.length === 0
      && !py.dependencies.some(name => PYTHON_WEB.includes(name)) ? ['stdlib-only'] : [],
    python_static: pythonOnly && ['ruff', 'ty', 'shellcheck'].every(tool => verification.static_tools.includes(tool))
      ? ['ruff+ty+shellcheck'] : [],
    python_proof: pythonOnly && py.dependencies.includes('pytest') && py.dependencies.includes('hypothesis')
      ? ['pytest+hypothesis'] : [],
    conductor: stack.infra.includes('.ci/checks.json') && (recordedIds(delivery.record.decisions.ci_runners).includes('local-webhook-dag')
      || !runnerKeys.some(key => Object.hasOwn(delivery.record.decisions, key)
        || delivery.record.old_shape.some(entry => !entry.legacy && entry.key === key))) ? ['.ci/checks.json'] : [],
    gems: stack.gems,
    blood: stack.runtimes.blood ? [stack.runtimes.blood] : [],
    release: delivery.release_tooling,
    release_evidence: releaseEvidence(delivery),
    tools: verification.static_tools,
    e2e_runner: verification.e2e_runner,
    pstack: verification.repo_pstack_skills,
    secrets: stack.secrets,
    security: verification.security_tools,
    // New in 0.73.1 and named only while the area is undecided, so no record drifts on them.
    osv: undecided('supply_chain') ? verification.security_tools : [],
    mcp_oauth: undecided('agent_surface') && deps.includes('@modelcontextprotocol/server')
      && ['@better-auth/mcp', '@better-auth/cimd', '@cloudflare/workers-oauth-provider'].some(name => deps.includes(name)) ? ['server+oauth'] : [],
    agents: [...(verification.agents_md_lines != null ? ['AGENTS.md'] : []), ...(verification.claude_md ? ['CLAUDE.md'] : []), ...(verification.skill_dirs ?? [])],
    verify: [...verification.repo_verify_skills, ...verification.repo_formal_verify_skills,
      ...verification.scheduled_verification.map(file => `.github/workflows/${file}`)],
  };
  const options = new Map(), evidence = new Map(), hints = new Map(), details = new Map();
  const add = (map, area, values) => {
    if (!map.has(area)) map.set(area, new Set());
    for (const value of values) map.get(area).add(value);
  };
  for (const [area, option, source, matchers, hint] of DETECTORS) {
    const found = matchers.flatMap(matcher => sources[source]
      .filter(value => typeof matcher === 'string' ? value === matcher : matcher.test(value)));
    const into = option ? options : hint === 'detail' ? details : hint ? hints : evidence;
    if (found.length) add(into, area, option ? [option] : found);
    if (source !== 'deps' && source !== 'runtime_deps') continue;
    const inside = (stack.nested_dependencies ?? []).filter(({ name, dev }) => !(dev && source === 'runtime_deps')
      && matchers.some(matcher => typeof matcher === 'string' ? name === matcher : matcher.test(name))).map(({ dir, name }) => `${dir}: ${name}`);
    if (inside.length) add(into === details ? details : hints, area, inside);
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
  return { options, evidence, hints, details, outside };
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

// Whether a shift concerns this repo: one scoped to Python (applies_to: python) wakes nothing where no Python shows,
// and one a version settles (settled_by: {package, at_least}) wakes nothing once the lockfile, else every declared
// spec, already holds that version or later. Either way the record keeps its reviewed_epoch, so the shift wakes it as
// soon as the files change.
const shiftApplies = (shift, facts) => !(shift.applies_to === 'python' && !pythonRepo(facts.stack))
  && !(shift.settled_by && versionSettled(facts.stack.versions, shift.settled_by.package, shift.settled_by.at_least));

// The shifts since the record's reviewed_epoch that wake one of its ids and concern this repo. A shift with no wakes
// list wakes every record except not-applicable.
function pendingShifts(area, recorded, facts) {
  const reviewed = recorded.reviewed_epoch ?? 1, ids = recordedIds(recorded);
  return area.shifts.map((shift, i) => ({ ...shift, epoch: i + 2 }))
    .filter(shift => shift.epoch > reviewed && (shift.wakes ? ids.some(id => shift.wakes.includes(id)) : ids.some(id => id !== NOT_APPLICABLE))
      && shiftApplies(shift, facts))
    .map(({ epoch, release, note }) => ({ epoch, release, note }));
}

function revisit(area, recorded, facts) {
  const shifts = pendingShifts(area, recorded, facts);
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

// What shows a repo cuts releases: its release tools, a workflow that runs on a tag or is named for a release or publish,
// and one that creates a GitHub Release. Nothing else wakes delivery/release_cutting, an optional area.
function releaseEvidence({ workflows, release_tooling, release_workflows = [] }) {
  return [...new Set([
    ...release_tooling,
    ...workflows.filter(workflow => workflow.tags || /publish|release/i.test(workflow.file))
      .map(workflow => `.github/workflows/${workflow.file}`),
    // A workflow that creates a GitHub Release (gh release create, a release action) is release evidence by any name.
    ...release_workflows.map(file => `.github/workflows/${file}`),
  ])];
}

// An undecided question the record already answers: a Convex data choice settles its database.
const followsRecord = (area, facts) => {
  const decisions = facts.delivery.record.decisions;
  return area.id === 'database' && decisions.data?.choice === 'convex';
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

// The record as the current areas read it: an answer under a retired key that says everything the new areas ask is
// carried over, so a release that renames, splits or folds an area raises no drift for a repo whose answer still holds.
//   renamed   the whole record moves, when it is a valid answer there and the new key is empty
//   split     not-applicable with a reason answers every new area that has no record of its own. Picks move to the area
//             each now lives in, when every one has such an area (parts). A pick that named a bundle does not: it
//             never said which of its surfaces the repo has
//   folded    nothing is left to move: the area it folded into is answered, and already lists the old picks. Two
//             outside-catalogue records may name different tools, so one never stands for the other
//   dropped   the question is gone, so any record there is settled, whatever it says
// Anything less stays under its old key and raises drift, as before. Running it twice changes nothing.
export function carryOver(catalogue, facts) {
  const decisions = facts.delivery.record.decisions, next = { ...decisions }, carried = [];
  const answered = key => isRecorded(decisions[key]) && hasReason(decisions[key]);
  const at = target => `${target.domain}/${target.id}`;
  const folds = new Map();
  for (const [key, record] of Object.entries(decisions)) {
    if (findArea(catalogue, key)) continue;
    if (droppedArea(key)) {
      delete next[key];
      carried.push({ key, answer: recordedIds(record).join(', '), into: [] });
      continue;
    }
    if (!isMap(record)) continue;
    const pick = Object.hasOwn(record, 'choices') ? null : record.choice;
    const renamed = renamedArea(key) && findArea(catalogue, renamedArea(key));
    const split = splitArea(key), folded = foldedArea(key) && findArea(catalogue, foldedArea(key));
    if (renamed) {
      const ids = recordedIds(record);
      const valid = hasReason(record) && isRecorded(record) && !choicesProblem(renamed, record) && !stampProblem(renamed, record)
        && (pick === NOT_APPLICABLE || (pick === OUTSIDE_CHOICE && hasUsing(record)) || ids.every(id => renamed.options.some(option => option.id === id)));
      if (!valid || Object.hasOwn(decisions, renamed.id)) continue;
      next[renamed.id] = record;
      delete next[key];
      carried.push({ key, answer: ids.join(', '), into: [at(renamed)] });
    } else if (split) {
      const targets = split.into.map(id => findArea(catalogue, id)).filter(Boolean);
      if (!hasReason(record)) continue;
      if (pick === NOT_APPLICABLE) {
        if (!targets.every(target => !Object.hasOwn(decisions, target.id) || answered(target.id))) continue;
        const open = targets.filter(target => !Object.hasOwn(decisions, target.id));
        for (const target of open) next[target.id] = { choice: NOT_APPLICABLE, reason: record.reason };
        delete next[key];
        carried.push({ key, answer: NOT_APPLICABLE, into: open.map(at) });
        continue;
      }
      // Every pick must have a home, and an area already recorded must already list the picks that are its own.
      const ids = recordedIds(record), home = target => ids.filter(id => split.parts[target.id].includes(id));
      if (!split.parts || !ids.length || choicesProblem({ domain: split.domain, id: key, multi: true }, record) || !ids.every(id => SPLIT_PICKS[key].includes(id))) continue;
      const taking = targets.filter(target => home(target).length);
      const open = taking.filter(target => !Object.hasOwn(decisions, target.id));
      if (taking.some(target => stampProblem(target, record) || (!open.includes(target) && (!answered(target.id)
        || !home(target).every(id => recordedIds(decisions[target.id]).includes(id)))))) continue;
      // An old pick that is only experimental says nothing about the default its new area asks for, so the pick moves
      // and the question stays open (carried_trial). An area with no default that fits has nothing left to ask.
      const fits = fitting(facts), stateOf = (target, id) => target.options.find(option => option.id === id)?.state;
      const trials = open.filter(target => home(target).every(id => stateOf(target, id) === 'experimental')
        && target.options.some(option => option.state === 'default' && fits(option)));
      for (const target of open) next[target.id] = { ...record, choice: null, choices: home(target), ...(trials.includes(target) ? { carried_trial: true } : {}) };
      delete next[key];
      carried.push({ key, answer: ids.join(', '), into: open.map(at), ...(trials.length ? { still_asked: trials.map(at) } : {}) });
    } else if (folded) folds.set(folded, [...(folds.get(folded) ?? []), key]);
  }
  for (const [target, keys] of folds) {
    const listed = recordedIds(decisions[target.id]);
    const moved = key => (decisions[key].choice === NOT_APPLICABLE && !Object.hasOwn(decisions[key], 'choices'))
      || (recordedIds(decisions[key]).length > 0 && recordedIds(decisions[key]).every(id => id !== OUTSIDE_CHOICE && listed.includes(id)));
    if (!answered(target.id)) continue;
    for (const key of keys.filter(moved)) {
      delete next[key];
      carried.push({ key, answer: recordedIds(decisions[key]).join(', '), into: [] });
    }
  }
  if (!carried.length) return { facts, carried };
  return { facts: { ...facts, delivery: { ...facts.delivery, record: { ...facts.delivery.record, decisions: next } } }, carried };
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
const NO_DECISION = 'no decision recorded';
export function questions(catalogue, scanned) {
  const { facts } = carryOver(catalogue, scanned);
  const { options: detected, evidence: rebuttal, hints, details, outside } = detections(facts);
  // What wakes an area and shows as file hints: the 0.62.1 evidence and the 0.63.0 hints. Only the evidence rebuts
  // not-applicable.
  const applicability = new Map(rebuttal);
  const shape = facts.repo.shape ?? { value: 'app', source: 'default' };
  for (const [area, found] of hints) if (!MUTED_HINTS[area]?.has(shape.value)) applicability.set(area, new Set([...(applicability.get(area) ?? []), ...found]));
  const decisions = facts.delivery.record.decisions;
  const oldShape = facts.delivery.record.old_shape;
  const oldAreas = legacyAreas(oldShape);
  const quietPython = quietPythonRepo(facts.stack);
  const spoken = languages(facts), fits = fitting(facts), manages = managed(facts), nonJs = spoken.length > 0 && !spoken.includes('js');
  const quietShape = SHAPE_QUIET[shape.value] ?? SHAPE_QUIET.app;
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
      // As in 0.62.1: a GitHub Release workflow (release_workflows) keeps an undecided area asked, but rebuts nothing.
      const evidence = area.id === 'release_cutting' ? releaseEvidence({ ...facts.delivery, release_workflows: [] })
        : [...seen, ...(rebuttal.get(area.id) ?? []), ...[...(outside.get(area.id) ?? [])].map(name => `${name} (outside catalogue)`)];
      if (evidence.length) drift = `recorded ${NOT_APPLICABLE} disagrees with the files: ${evidence.join(', ')}`;
    } else if (shown) {
      const problems = [];
      for (const id of ids) {
        const chosen = area.options.find(option => option.id === id);
        const renamed = renamedOption(area.id, id), moved = movedOption(area.id, id);
        if (!chosen) problems.push(`recorded ${id} is not in standard/${area.domain}/${area.id}.json${renamed ? `; the 0.x id ${id} is now ${renamed}` : ''}${moved ? `; ${moved[1]} moved ${id} to ${moved[0]}: record it under decisions.${moved[0].split('/')[1]} instead` : ''}`);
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
      const shifted = revisit(area, shown, facts);
      if (shifted) out.push(shifted);
    }
    if (recordedOutside) continue;
    if (notApplicable) {
      if (drift || hasReason(shown)) continue;
      out.push({ ...question('undecided', area, shown, `recorded ${NOT_APPLICABLE} has no reason`), matched: false });
      continue;
    }
    if (hasReason(shown) && !shown.carried_trial) continue;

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
    // And for an area whose options are all for languages the repo does not show.
    if (nonJs && offLanguage(area, spoken) && !hint && recorded === null) continue;
    // And for the app areas a non-app shape (recorded, or a static Astro site) has no use for.
    if (quietShape.has(area.id) && !hint && recorded === null) continue;
    const filesShown = [...new Set([...(hint?.files ?? []), ...(details.get(area.id) ?? [])])];
    const shownHint = filesShown.length ? { options: [], ...hint, files: filesShown } : hint;
    const why = !shown ? NO_DECISION : shown.carried_trial ? `${ids.join(', ')}, carried over, is only experimental, so the default is still unanswered` : `recorded ${ids.join(', ')} has no reason`;
    // matched: the files already show one of the area's options, so the answer is likely a confirm-and-record, not a gap.
    if (area.options.length)
      out.push({ ...question('undecided', { ...area, options: area.options.filter(option => (nonJs ? fits : manages)(option) || seen.has(option.id)) }, shown, why, shownHint), matched: seen.size > 0 });
  }

  // Retired keys folded into one area raise one drift together, so the migration reads as one move.
  const folds = new Map();
  for (const key of Object.keys(decisions)) {
    if (findArea(catalogue, key)) continue;
    if (splitArea(key)) {
      out.push(splitRecord(catalogue, key, decisions));
      continue;
    }
    const folded = foldedArea(key), target = folded && findArea(catalogue, folded);
    if (target) {
      if (!folds.has(target)) folds.set(target, []);
      folds.get(target).push(key);
      continue;
    }
    const renamed = renamedArea(key);
    out.push(unknownKey(catalogue, key, `decisions.${key} is not an area in standard/<domain>/<area>.json${renamed ? `; the 0.x area ${key} is now ${renamed}: move it to decisions.${renamed}` : ''}`));
  }
  for (const [target, keys] of folds) out.push(foldedRecord(target, keys, decisions));

  if (shape.source === 'invalid')
    out.push({ domain: 'record', area: 'shape', question: 'What shape is this repo?', kind: 'drift',
      note: `shape: ${shape.recorded} is not one of ${SHAPES.join(', ')}; eng scan reads it as app until it is fixed`, options: [], recorded: null });
  if (oldShape.length) out.push(legacyRecord(catalogue, oldShape));
  return out;
}

// One drift for the retired keys 0.60.0 folded into one area: what moves (catalogue picks only, into the area's
// choices), what has nothing to carry over (not-applicable, or no option of the area), and whether the area still
// needs an answer. An area already recorded with a reason is never sent back to be answered.
function foldedRecord(target, keys, decisions) {
  const at = `${target.domain}/${target.id}`;
  const moves = [], drops = [];
  for (const key of keys) {
    const picks = recordedIds(decisions[key]).filter(id => target.options.some(option => option.id === id));
    if (picks.length) moves.push(`list ${picks.join(', ')} (from decisions.${key}) in decisions.${target.id}.choices`);
    else drops.push(`decisions.${key}${decisions[key]?.choice === NOT_APPLICABLE ? ' (not-applicable: nothing to carry over)' : ''}`);
  }
  const current = decisions[target.id];
  const answered = isRecorded(current) && hasReason(current);
  const steps = [
    ...(moves.length ? [`${moves.join('; ')}, beside any pick it already holds (one list, replacing a choice: there), keeping each reason`] : []),
    `delete ${keys.map(key => `decisions.${key}`).join(' and ')}`,
    ...(answered ? [] : [`then answer decisions.${target.id}, which is still undecided`]),
  ];
  const plural = keys.length > 1;
  return {
    domain: target.domain,
    area: keys.join('+'),
    question: target.question,
    kind: 'drift',
    note: `decisions.${keys.join(' and decisions.')} ${plural ? 'are not areas' : 'is not an area'} in standard/<domain>/<area>.json: 0.60.0 folded ${plural ? 'them' : 'it'} into ${at}, a checklist whose options now include ${plural ? 'their' : 'its'} old ones${drops.length && !moves.length ? `, and ${plural ? 'they hold' : 'it holds'} none of them` : ''}${answered ? `; decisions.${target.id} is already recorded` : ''}: ${steps.join(', ')}`,
    options: target.options.map(option => ({ id: option.id, state: option.state })),
    recorded: null,
    retired: keys,
    folded_into: at,
  };
}

// One drift for a key a release split into several areas: the pick each old option became in each new area, recorded only
// for the surfaces the repo has; not-applicable carries over to all of them, and an area already recorded with a reason
// is never sent back to be answered.
function splitRecord(catalogue, key, decisions) {
  const split = splitArea(key);
  const targets = split.into.map(id => findArea(catalogue, id)).filter(Boolean);
  const and = list => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list.join(''));
  const old = decisions[key];
  const picks = recordedIds(old);
  const open = targets.filter(target => !(isRecorded(decisions[target.id]) && hasReason(decisions[target.id])));
  const keys = list => and(list.map(target => `decisions.${target.id}`));
  const answered = targets.filter(target => !open.includes(target));
  // A pick that kept its id (parts) goes to its own area, even one already recorded that does not list it yet. A bundle's
  // pick goes only to an area still open.
  const lists = target => answered.includes(target) ? recordedIds(decisions[target.id]) : [];
  const maps = (split.parts ? targets : open).map(target => [target, [...new Set(picks.map(id => splitInto(split, id)?.[target.id]).filter(id => id && !lists(target).includes(id)))]])
    .filter(([, ids]) => ids.length);
  const homeless = split.parts ? picks.filter(id => ![NOT_APPLICABLE, OUTSIDE_CHOICE].includes(id) && !SPLIT_PICKS[key].includes(id)) : [];
  const steps = [];
  if (open.length && old?.choice === NOT_APPLICABLE) steps.push(`record choice: not-applicable under ${keys(open)}, keeping its reason`);
  else if (open.length && old?.choice === OUTSIDE_CHOICE)
    steps.push(`record choice: outside-catalogue with its using and reason under whichever of ${keys(open)} it covers, and not-applicable under the others`);
  else if (maps.length && split.parts)
    steps.push(`list ${and(maps.map(([target, ids]) => `${ids.join(', ')} in decisions.${target.id}.choices`))}, each with a reason`);
  else if (maps.length)
    steps.push(`record ${and(maps.map(([target, ids]) => `decisions.${target.id}: ${ids.join(' or ')}`))} (from ${picks.filter(id => Object.hasOwn(split.options, id)).join(', ')}) for each surface the repo has, keeping its reason, and not-applicable for a surface it lacks`);
  else if (open.length) steps.push(`answer ${keys(open)}, or record not-applicable for a surface the repo lacks`);
  if (homeless.length) steps.push(`drop ${homeless.join(', ')}, which no area has`);
  steps.push(`delete decisions.${key}`);
  const at = targets.map(target => `${target.domain}/${target.id}`);
  return {
    domain: targets[0]?.domain ?? null,
    area: key,
    question: split.question,
    kind: 'drift',
    note: `decisions.${key} is not an area in standard/<domain>/<area>.json: ${split.release} split it into ${and(at)}${answered.length ? `; ${keys(answered)} ${answered.length > 1 ? 'are' : 'is'} already recorded` : ''}: ${steps.join(', then ')}`,
    // An outside-catalogue answer names none of the new areas' options, and each open area is asked with its own.
    options: old?.choice === OUTSIDE_CHOICE ? [] : targets.flatMap(target => target.options.map(option => ({ id: option.id, state: option.state }))),
    recorded: null,
    retired: [key],
    split_into: at,
  };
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
      const named = raisedQuestion.split_into?.map(at => at.split('/')[1]) ?? [raisedQuestion.folded_into?.split('/')[1] ?? renamedArea(raisedQuestion.area) ?? raisedQuestion.area];
      if (raisedQuestion.domain === area.domain && named.includes(area.id))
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

// The areas a scan needs beyond the ones every repo is asked about: those the files show, those the record names (under
// a current or a retired key), and those whose advisories or gains name a package the repo installs.
function namedAreas(store, facts) {
  const { record } = facts.delivery, { installs, direct = [] } = facts.stack.versions ?? {};
  const keys = [...Object.values(detections(facts)).flatMap(found => [...found.keys()]),
    ...[...Object.keys(record.decisions), ...record.old_shape.map(entry => entry.key)]
      .flatMap(key => [key, ...(Object.hasOwn(CARRY_OVER, key) ? CARRY_OVER[key] : [])])];
  return [...keys, ...(installs?.found ?? []).flatMap(entry => store.holding('advisory', entry.package)),
    ...direct.flatMap(entry => store.holding('gain', entry.package))];
}

// The languages that settle an area by themselves, for each such area the record leaves open.
function native(catalogue, facts) {
  return languages(facts).flatMap(language => Object.entries(NATIVE[language] ?? {})
    .map(([id, note]) => ({ area: findArea(catalogue, id), note }))
    .filter(({ area }) => area && !languages(facts).includes('js') && !Object.hasOwn(facts.delivery.record.decisions, area.id))
    .map(({ area, note }) => ({ domain: area.domain, area: area.id, language, note })));
}

// What eng scan --context adds, so one call starts a review: for each undecided area the picks that fit the repo's
// languages (each default, and each detected option, with its when; the proven ones by id), and the tools the files or
// the record show whose traps are worth a look. Each why, contract, trap and pointer is one catalogue call away.
function contextOf(catalogue, facts, raised) {
  const { options: detected } = detections(facts), fits = fitting(facts), picks = {}, trapped = [];
  for (const { domain, area: id } of raised.filter(q => q.kind === 'undecided')) {
    const area = findArea(catalogue, id);
    if (area?.domain !== domain) continue;
    const settled = area.options.filter(option => SETTLED.has(option.state) && (fits(option) || detected.get(id)?.has(option.id)));
    const full = settled.filter(option => option.state === 'default' || detected.get(id)?.has(option.id));
    picks[id] = { full: full.map(option => ({ id: option.id, state: option.state, when: option.when })),
      // An area with nothing settled says so, and names what is being tried.
      ...(settled.length ? {} : { trying: area.options.filter(option => option.state === 'experimental' && fits(option)).map(option => option.id) }),
      proven: settled.filter(option => !full.includes(option)).map(option => option.id) };
  }
  for (const area of catalogue.areas) {
    const recorded = facts.delivery.record.decisions[area.id];
    const ids = [...(detected.get(area.id) ?? []), ...recordedIds(recorded),
      ...(recorded?.carried_trial ? area.options.filter(option => option.state === 'default' && fits(option)).map(option => option.id) : [])];
    for (const option of area.options) if (option.how?.traps.length && ids.includes(option.id)) trapped.push(`${area.domain}/${area.id}/${option.id}`);
  }
  return { picks, trapped };
}

// What eng catalogue --traps --here asks a repo: whether an option is for its stack (fits), and whether its files install a
// version a row is about (has). A row is {package}, with ranges: when only those versions count. Only a lockfile that was
// read can say a package is not there, and a declared package with no version read, or a pnpm with no version stated,
// counts as there; so does a Bun repo's Bun.
export function repoReach(root, packages, io = fs) {
  const facts = collectFacts(root, io, packages), r = reader(io), { found, unread } = facts.stack.versions.installs;
  const locks = facts.stack.package_manager.lockfiles, text = file => (r.text(path.join(root, file)) ?? '').trim();
  const reads = [...locks, 'npm-shrinkwrap.json'].some(file => file !== 'bun.lockb' && text(file)) && !locks.includes('bun.lockb') && !pnpmLockUnsettled(r, root, '');
  const usesBun = [facts.stack.package_manager.id, facts.stack.package_manager.lockfile_tool].includes('bun');
  const usesPnpm = r.isFile(root, 'pnpm-workspace.yaml') || ['', ...lockFolders(r, root)].some(dir => r.isFile(root, path.join(dir, 'pnpm-lock.yaml')));
  // Node.js and Bun are programs, not packages a lockfile settles: every version the files state must rule a trap out.
  const workflows = path.join(root, facts.repo.git_root ?? '', '.github', 'workflows');
  const stated = packages.some(name => RUNTIMES.includes(name))
    ? statedRuntimes(r, root, [...sourceFolders(r, root), ...(facts.repo.git_root ? [facts.repo.git_root] : [])], r.names(workflows).filter(name => /\.ya?ml$/.test(name)).map(name => path.join(workflows, name))) : {};
  return { fits: fitting(facts), has: ({ package: name, ranges }) => {
    const versions = found.filter(install => install.package === name).map(install => install.version);
    const installed = versions.some(version => !ranges || ranges.some(({ introduced, fixed }) => (introduced === undefined || compareVersions(version, introduced) >= 0) && compareVersions(version, fixed) < 0));
    if (RUNTIMES.includes(name) && (name === 'node' || usesBun || facts.stack.runtimes.bun || stated.bun.length))
      // A range in packageManager is one of the stated versions, so mayRun() weighs it.
      return installed || unread.some(entry => entry.package === name && entry.why !== 'no-exact-version') || mayRun(stated[name], ranges);
    return installed || !reads || unread.some(entry => entry.package === name) || (name === 'pnpm' && usesPnpm && !versions.length);
  } };
}

// home is where the machine's harness skill roots live (os.homedir(), which reads HOME); it feeds only `machine`, never
// a question, so the same repo raises the same questions on every machine. today (YYYY-MM-DD) feeds only the advisory
// recheck_due block and --rethink, never a question; with none, nothing ages.
// source is the catalogue's store, from which a scan opens only the area files it needs, or a whole loaded catalogue; both
// give the same report (test/store.test.mjs).
export function scan(root, source = openStore(), io = fs, allPointers = false, home = os.homedir(), today = null, withRethink = false, withContext = false) {
  const store = source.select ? source : null;
  const packages = store ? ['advisory', 'gain'].map(store.packages) : [advisoryRows, gainRows].map(rows => [...new Set(rows(source).map(row => row.package))].sort());
  const facts = collectFacts(root, io, ...packages);
  const catalogue = store ? store.select([...store.asked(), ...namedAreas(store, facts)]) : source;
  const { facts: read, carried } = carryOver(catalogue, facts);
  const raised = questions(catalogue, facts);
  const due = recheckDue(catalogue, read, raised, today);
  const settled = native(catalogue, read);
  return {
    nearest_config: nearestConfig(root, io), machine: { pstack: machinePstack(home, io) }, facts, questions: raised,
    experimental: experimental(catalogue, read),
    superseded: superseded(catalogue, read), outside_catalogue: outsideCatalogue(catalogue, read), pointers: pointers(catalogue, raised, read, allPointers),
    recheck_due: due, advisories: advisories(catalogue, facts), carried_over: carried,
    leverage: { workflow_leads: facts.delivery.leads, gains: gains(catalogue, facts) },
    ...(withRethink ? { rethink: rethink(catalogue, read, raised, due) } : {}),
    ...(settled.length ? { native: settled } : {}), ...(withContext ? { context: contextOf(catalogue, read, raised) } : {}),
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

// A workflow's runner as the report shows it: an expression is a choice made at run time, so its text says nothing here.
const runnerText = labels => [...new Set(labels.map(label => (label.includes('${{') ? 'dynamic' : label)))].join(', ');

const short = sha => (sha ? sha.slice(0, 12) : 'no commit');
const gitText = git => {
  const at = git.branch ? `branch ${git.branch} at ${short(git.head)}` : git.detached ? `detached HEAD at ${short(git.head)}` : 'HEAD unreadable';
  if (!git.trunk) return `git: ${at}; no origin/main or origin/master ref, so trunk is unchecked`;
  if (git.matches_trunk) return `git: ${at}; matches ${git.trunk} as of the last fetch`;
  return `git: ${at}; warning: HEAD differs from ${git.trunk} at ${short(git.trunk_head)} (as of the last fetch): verify against trunk before reporting a gap as current`;
};

// eng.config.yml on the repo: line. eng runs on latest and a repo never pins it, so a recorded eng.version selects
// nothing: a pin up to STALE_MINORS behind reads as informational, one further behind as stale. Another tool's file is
// named as such, with its keys.
const STALE_MINORS = 10;
const configText = repo => {
  if (!repo.has_eng_config) return 'no';
  if (repo.foreign_config) return `foreign (top-level keys ${repo.foreign_config.join(', ')}: another tool's file, not an eng-standard record, so eng scan reads no decisions from it)`;
  const pin = repo.eng_version_pin;
  if (!pin) return 'yes';
  const behind = repo.eng_version_behind;
  if (behind === null || behind === undefined || behind < STALE_MINORS)
    return `yes (eng.version ${pin}, informational: eng runs on latest, so the pin selects nothing and can be dropped)`;
  return `yes (eng.version ${pin} is stale, ${behind === Infinity ? 'a major release' : `${behind} minor releases`} behind eng ${ENG_VERSION}: drop it; eng is a machine tool kept on latest, never pinned per repo)`;
};
const shapeText = shape => !shape || (shape.value === 'app' && shape.source === 'default') ? ''
  : shape.source === 'invalid' ? `; shape ${shape.recorded} (not a shape; read as app)`
  : `; shape ${shape.value}`;
const pythonText = python => {
  if (!pythonShown({ python })) return 'no';
  if (python.declared || python.uv_lock || !python.sources?.length) return 'yes';
  return `yes (${python.sources.join(', ')}, no manifest)`;
};
// The PR gate as the files show it: a GitHub Actions PR workflow, else any other merge gate, else none.
const gateText = delivery => {
  const others = delivery.other_gates ?? [];
  if (delivery.pr_gate) return 'yes';
  return others.length ? `no GitHub Actions PR workflow (other gates: ${others.join(', ')})` : 'none found';
};

const pstackText = pstack => !pstack ? 'not checked'
  : `${pstack.found.length}/${PSTACK_SKILLS.length} core skills in user skill folders (${[
    ...(pstack.roots.length ? [pstack.roots.join(', ')] : []),
    ...(pstack.missing.length ? [`missing ${pstack.missing.join(', ')}`, 'plugin installs not checked'] : [])].join('; ')})`;

// The mechanic skill in the package this scanner ships in; printed only in the human report, never in --json.
const MECHANIC = fileURLToPath(new URL('../skills/eng-mechanic/SKILL.md', import.meta.url));

// The report's first lines: what the files state about the repo, its stack, its checks and its delivery.
// Workflows on a schedule that name no verification, so "none" is not read as nothing scheduled.
const otherScheduled = ({ verification, delivery }) => {
  const rest = delivery.workflows.filter(workflow => workflow.on.includes('schedule') && !verification.scheduled_verification.includes(workflow.file)).map(workflow => workflow.file);
  return rest.length ? ` (other scheduled workflows: ${rest.join(', ')})` : '';
};
function reportHead(result, root) {
  const { facts } = result;
  const repo = facts.repo, stack = facts.stack, check = facts.verification, delivery = facts.delivery;
  const pm = stack.package_manager;
  const pythonDeps = stack.python.dependencies.length;
  const strict = check.tsconfig_strict === null && check.tsconfig_extends.length
    ? `unknown (extends ${check.tsconfig_extends.join(', ')})`
    : value(check.tsconfig_strict);
  return [
    `eng scan: ${root}`,
    ...(result.nearest_config ? [`note: no eng.config.yml here; the nearest is ${result.nearest_config}. Run eng scan from ${path.dirname(result.nearest_config)} to scan that repo.`] : []),
    `repo: eng.config.yml ${configText(repo)}${shapeText(repo.shape)}; workspace ${repo.workspace.monorepo ? `monorepo${repo.workspace.members.length ? ` (${repo.workspace.members.join(', ')})` : ''}` : 'single'}${repo.layout.dirs.length ? `; layout ${repo.layout.dirs.join(', ')}` : ''}${repo.layout.convex_functions.length ? `; Convex functions ${repo.layout.convex_functions.join(', ')}` : ''}${repo.layout.convex_unresolved?.length ? `; Convex paths not followed ${repo.layout.convex_unresolved.join(', ')}` : ''}`,
    ...(repo.legacy_eng?.length ? [`eng: ${repo.legacy_eng.join(', ')}: eng is a machine tool kept on latest, with no gate command; remove each and run the repo's own check`] : []),
    ...(repo.git ? [gitText(repo.git)] : []),
    ...(repo.git_root ? [`subfolder: ${['trunk', ...repo.from_git_root].join(', ')} read from the git root at ${repo.git_root}; everything else is this folder alone`] : []),
    `stack: package manager ${value(pm.id)}${pm.lockfile ? ` (${pm.lockfile})` : ''}; node ${value(stack.runtimes.node)}; rust ${stack.runtimes.rust ? 'yes' : 'no'}${stack.runtimes.blood ? '; blood yes' : ''}; python ${pythonText(stack.python)}; dependencies ${stack.dependencies.length + stack.dev_dependencies.length + pythonDeps}${pythonDeps ? ` (${pythonDeps} python)` : ''}; infra ${stack.infra.length ? stack.infra.join(', ') : 'none'}${stack.secrets?.length ? `; secrets ${stack.secrets.join(', ')}` : ''}${stack.env_files?.length ? `; env files ${stack.env_files.join(', ')} (names only)` : ''}`,
    `verification: tsconfig strict ${strict}; static ${check.static_tools.map(tool => (check.static_unwired?.includes(tool) ? `${tool} (config only, not run by a package script)` : tool)).join(', ') || 'none'}; test configs: ${check.test_configs.join(', ') || 'none'}; e2e ${check.e2e_configs.join(', ') || 'none'}; .tla ${check.tla_files.length}; AGENTS.md ${value(check.agents_md_lines)} lines${check.agents_md_bytes === null ? '' : ` (${(check.agents_md_bytes / 1000).toFixed(1)} KB)`}; CLAUDE.md ${check.claude_md ? 'yes' : 'no'}; skill dirs ${check.skill_dirs.map(dir => !check.skill_dir_counts || !(dir in check.skill_dir_counts) ? dir : `${dir} (${check.skill_dir_counts[dir] ?? 'not counted'})`).join(', ') || 'none'}${check.skill_dirs_fragmented ? ' (fragmented)' : ''}${check.ratchet_files?.length ? `; ratchet baselines ${check.ratchet_files.join(', ')}` : ''}`,
    `pstack: ${pstackText(result.machine?.pstack)}${check.repo_pstack_skills.length ? `; vendored ${check.repo_pstack_skills.join(', ')}` : ''}; repo verify skills ${check.repo_verify_skills.join(', ') || 'none'}; formal verify skills ${check.repo_formal_verify_skills.join(', ') || 'none'}; scheduled verification ${check.scheduled_verification.join(', ') || 'none'}${otherScheduled(result.facts)}`,
    `delivery: workflows ${delivery.workflows.map(w => `${w.file}${w.runs_on.length ? ` [${runnerText(w.runs_on)}]` : ''} on ${w.on.join(', ') || 'none'}`).join(', ') || 'none'}; PR gate ${gateText(delivery)}; .buildkite ${delivery.buildkite ? 'yes' : 'no'}; release ${[...delivery.release_tooling, ...(delivery.release_workflows ?? []).map(file => `${file} (GitHub Release workflow)`)].join(', ') || 'none'}; decisions ${Object.keys(delivery.record.decisions).length}`,
  ];
}

// The report. With result.context (eng scan --context) each undecided area shows the picks that fit in place of every
// option, the leverage leads print in full, and one line naming the trap lookup replaces the pointers.
export function summary(result, root, showLeverage = false) {
  const { facts, questions: raised, experimental: trying = [], superseded: archived = [], outside_catalogue: outside = [], pointers: used, recheck_due: due = [], carried_over: carried = [], context } = result;
  const { affected = [], could_not_tell: unread = [] } = result.advisories ?? {};
  const { delivery } = facts;
  const out = reportHead(result, root);
  // Known advisories come first: they are the one block that can be urgent. --context always says what was checked, so
  // none found never reads as not checked, nor as a full audit.
  if (context || affected.length || unread.length) {
    out.push('', `advisories: ${affected.length} affected${unread.length ? `, ${unread.length} could not tell` : ''} (curated subset; run osv-scanner for full lockfile CVEs; not counted in questions).`);
    for (const entry of affected)
      out.push(`  ${entry.package} ${entry.version} (${entry.where === '.' ? '' : `${entry.where}/`}${entry.source}): ${entry.id}, ${entry.severity}, fixed in ${entry.fixed}; ${entry.condition}`);
    for (const entry of unread)
      out.push(`  ${entry.package} (${entry.where === '.' ? '' : `${entry.where}/`}package.json): could not tell; ${entry.why === 'pnpm-settings' ? 'pnpm settings (lockfile, lockfileDir or gitBranchLockfile) may pass over its pnpm-lock.yaml' : entry.why === 'no-exact-version' ? 'its packageManager or devEngines names no exact version' : 'no lockfile gives a registry version (none, or a file or git source)'}, so check it against the advisories yourself`);
  }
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
    // With no matched area but file hints on some, the one block says so; with neither, it reads as before.
    if (kindName === 'undecided' && !group.some(q => q.matched) && group.some(q => q.detected))
      return [[`undecided, no option matched (file hints) (${group.length}):`, group]];
    if (kindName !== 'undecided' || !group.some(q => q.matched)) return [[`${kindName}:`, group]];
    return [[`undecided, files already show an option (${group.filter(q => q.matched).length}): confirm in the code, then record`, group.filter(q => q.matched)],
      [`undecided, ${group.some(q => !q.matched && q.detected) ? 'no option matched (file hints)' : 'nothing detected'} (${group.filter(q => !q.matched).length}):`, group.filter(q => !q.matched)]];
  });
  for (const [header, group] of blocks) {
    if (!group.length) continue;
    out.push(header);
    for (const q of group) {
      const found = [...(q.detected?.options ?? []), ...(q.detected?.outside_catalogue ?? []).map(name => `${name} (outside catalogue)`)];
      const seen = [...(found.length ? [`detected: ${found.join(', ')}`] : []),
        ...(q.detected?.files.length ? [`files: ${q.detected.files.join(', ')}`] : [])];
      const notes = [...(context && q.note === NO_DECISION ? [] : [q.note]), ...seen];
      out.push(`  ${q.domain ? `${q.domain}/` : ''}${q.area}: ${q.question}${q.multi && context ? ' (a checklist)' : ''}${notes.length ? ` (${notes.join('; ')})` : ''}`);
      const pick = context && q.kind === 'undecided' ? context.picks[q.area] : null;
      if (pick) {
        for (const option of pick.full) out.push(`    ${option.id} [${option.state}]: ${option.when}`);
        if (pick.proven.length) out.push(`    proven: ${pick.proven.join(', ')}`);
        if (pick.trying?.length) out.push(`    no default yet; experimental: ${pick.trying.join(', ')}`);
      } else if (q.options.length) out.push(`    options${q.multi ? ' (a checklist: record choices: [every id it runs])' : ''}: ${q.options.map(option => `${option.id} ${option.state}`).join(', ')}`);
    }
  }
  if (result.native) {
    out.push('', `native: ${result.native.length} (the language settles it; nothing to record).`);
    for (const entry of result.native) out.push(`  ${entry.domain}/${entry.area}: ${entry.note}`);
  }
  if (carried.length) {
    const unanswered = carried.some(entry => entry.still_asked);
    out.push('', `carried over: ${carried.length} (${unanswered ? '' : 'nothing to answer; '}tidy up when you next edit eng.config.yml).`);
    for (const entry of carried)
      out.push(`  decisions.${entry.key}${entry.answer ? ` (${entry.answer})` : ''}: ${entry.into.length ? `still answers ${entry.into.join(', ')}; move it there${entry.still_asked ? `, and answer the default ${entry.still_asked.join(', ')} still asks about` : ''}`
        : droppedArea(entry.key) ? 'the standard no longer asks this; delete it' : 'the area it folded into is answered; delete it'}`);
  }
  for (const [name, list] of [['experimental', trying], ['superseded', archived]]) {
    if (!list.length) continue;
    out.push('', `${name}: ${list.length}.`);
    for (const entry of list)
      out.push(`  ${entry.domain}/${entry.area}/${entry.choice}: ${entry.note}`);
  }
  if (outside.length) {
    // --context names the areas alone; a reason prints in full once its review is due, and always in eng scan.
    const late = new Set(due.filter(entry => entry.state === OUTSIDE_CHOICE).map(entry => `${entry.domain}/${entry.area}`));
    out.push('', `outside-catalogue: ${outside.length}${context ? ` (reasons: eng scan): ${outside.map(entry => `${entry.domain}/${entry.area}`).join(', ')}` : ''}.`);
    for (const entry of context ? outside.filter(entry => late.has(`${entry.domain}/${entry.area}`)) : outside)
      out.push(`  ${entry.domain}/${entry.area}: using ${entry.using} (${entry.reason})`);
  }
  if (due.length) {
    out.push('', `recheck due: ${due.length} (advisory; not counted in questions).`);
    for (const entry of due)
      out.push(`  ${entry.domain}/${entry.area}/${entry.choice} (${entry.state}): reviewed ${entry.reviewed_on}, ${entry.days} days ago; recheck_when: ${entry.recheck_when ?? 'Not stated in the catalogue.'}`);
  }
  if (context) {
    // The bare form covers the same options (lib/cli.mjs), so the line stays short however many the repo shows.
    if (context.trapped.length) out.push('', 'traps: eng catalogue --traps --here');
    out.push('', 'more: eng catalogue <domain>/<area>[/<option>] ... --guide for why, guide, contract and pointers; eng catalogue --failures for the failure modes to grade.');
  } else {
    out.push('', `pointers: ${used.length}.`);
    for (const pointer of used)
      out.push(`  ${pointer.domain}/${pointer.area}/${pointer.option} (${pointer.state}): ${pointerText(pointer.pointers)}`);
  }
  const { workflow_leads: leads = [], gains: behind = [] } = result.leverage ?? {};
  const counted = `leverage: ${leads.length} workflow leads, ${behind.length} upgrade gains`;
  const fullLeads = context ? leads.length + behind.length > 0 : showLeverage;
  // --context says so when it found none, so that never reads as not checked.
  if (context && !fullLeads) out.push('', `${counted}.`);
  if (!context && !showLeverage && leads.length + behind.length) out.push('', `${counted} (run eng scan --leverage)`);
  // A cold agent that sees open questions finds the playbook that answers them, in this install of eng-standard.
  if (raised.length || due.length || affected.length) out.push('', `mechanic: read ${MECHANIC} before answering these questions.`);
  if (result.rethink) out.push('', ...rethinkText(result.rethink));
  if (fullLeads) out.push('', `${counted}. Leads to check against CI run history, never changes to make automatically.`, ...leverageText(leads, behind));
  return out.map(escapeLine).join('\n');
}

// eng scan --context --json: the same projection as one document, with each undecided area's picks on its question.
export function contextJson(result, root) {
  const { questions: raised, context: { picks, trapped }, experimental, superseded: archived, outside_catalogue: outside, recheck_due: due, advisories: known, carried_over: carried, leverage } = result;
  const asked = raised.map(({ options, ...q }) => (q.kind === 'undecided' && picks[q.area] ? { ...q, defaults: picks[q.area].full, proven: picks[q.area].proven, ...(picks[q.area].trying ? { experimental: picks[q.area].trying } : {}) } : { ...q, options }));
  return { version: 1, eng: ENG_VERSION, repo: reportHead(result, root), advisories: known, questions: asked, native: result.native ?? [], carried_over: carried, experimental, superseded: archived,
    outside_catalogue: outside, recheck_due: due, traps: trapped, leverage };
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

function leverageText(leads, behind) {
  const out = [];
  if (leads.length) out.push('workflow leads:');
  for (const { kind, where, seen } of leads)
    out.push(`  ${kind} ${where.map(({ workflow, jobs }) => `${workflow} (${jobs.join(', ')})`).join(', ')}: ${seen}`);
  // since is where a gain arrived, and that release may since have an advisory of its own.
  if (behind.length) out.push('upgrade gains (upgrade to the latest stable release, not to the since version):');
  for (const { package: name, installed, rows } of behind) {
    const head = `  ${name} ${installed.map(({ version, where }) => `${version} (${where.join(', ')})`).join(', ')}:`;
    // A row some of the listed versions already have says which ones it is for.
    const lines = rows.map(row => {
      const missing = installed.map(({ version }) => version).filter(version => compareVersions(version, row.since) < 0);
      return `since ${row.since}${missing.length < installed.length ? ` (for ${missing.join(', ')})` : ''}, ${row.gain} ${row.source}`;
    });
    out.push(...(lines.length === 1 ? [`${head} ${lines[0]}`] : [head, ...lines.map(line => `    ${line}`)]));
  }
  return out;
}

// The line parsers, for the property tests in test/parsers-property.test.mjs only: no command imports them.
export const internals = { tomlLine, tomlCode, tomlTable, tableOrChild, tomlString, gems, shellSegments, bech32Data, sshValid,
  specFloor, atLeast, pep723, DETECTORS };
