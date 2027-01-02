// eng: the Slaytek Systems engineering standard. It scans a repo's files against the five domain graphs, and prints
// those graphs. It runs no check, command, git read or network read, and parses no source code. bin/eng.mjs runs
// main with the process's arguments, folder, HOME and clock; a test runs it with its own, in process.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOMAINS, catalogueFor, selectAreas, findOption, unknownOption, optionLines, listedOptionLines, loadFailureModes, failureLines, guideJson, guideLines, pickOptions, omittedOptions, omittedLines, trapsJson, trapsLines, trapless, packagesIn, picksHere, leftLine, bothJson, bothLines, areaLines, areaJson, summaryLines, findOptions } from './catalogue.mjs';
import { contextJson, repoReach, scan, summary, escapeLine } from './scan.mjs';
import { readSnapshot, sinceJson, sinceLines } from './since.mjs';
import { loadYaml } from './yaml.mjs';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// A usage error's exit, thrown to main so no command calls process.exit.
class Exit { constructor(code) { this.code = code; } }

// Runs one eng command line (argv without node and the script) and returns its exit code. Output goes through out and
// err, one call per line block, each without its trailing newline.
// A test may also hand in the catalogue, loaded once, and the reader scan uses (default node:fs).
export function main(argv, { cwd = process.cwd(), home = os.homedir(), now = new Date(),
  out = text => console.log(text), err = text => console.error(text), catalogue, io } = {}) {
  // eng --version and -V: this release's X.Y.Z from its own package.json, before anything reads a config, so it answers
  // in any folder, with a missing or broken eng.config.yml too. Adopter resolvers use it to tell which release runs.
  if (['--version', '-V'].includes(argv[0])) {
    out(JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8')).version);
    return 0;
  }
  try {
    return run(argv, { cwd, home, now, out, err, catalogue, io });
  } catch (e) {
    if (e instanceof Exit) return e.code;
    throw e;
  }
}

function run(argv, { cwd: ROOT, home, now, out, err, catalogue: loaded, io }) {
  // A usage error, or a graph eng cannot read: one line on stderr and exit 2. Exit 1 stays free for a repo that breaks
  // its own record, so it is never a catch-all.
  const usage = (m) => { err(`eng: ${m}`); throw new Exit(2); };

  const [cmd, ...a] = argv;

  // eng scan: the repo's deterministic facts, the questions they raise against standard/<domain>/<area>.json, and the live pointers.
  // It runs no check or command, runs no git command, asks the network nothing, and writes no file.
  function scanCmd() {
    const usageLine = 'usage: eng scan [--context] [--json] [--all-pointers] [--rethink] [--leverage] | scan --since <file> [--json]';
    let since = null;
    for (let i = 0; i < a.length; i++) {
      const word = a[i];
      if (word === '--since') {
        since = a[++i];
        if (since === undefined || since.startsWith('-')) usage(`scan: --since takes a file saved from eng scan --context --json (${usageLine})`);
        continue;
      }
      if (['--context', '--json', '--all-pointers', '--rethink', '--leverage'].includes(word)) continue;
      if (word.startsWith('-')) usage(`scan: unknown flag ${JSON.stringify(word)} (${usageLine})`);
      usage(usageLine);
    }
    const context = a.includes('--context') || since !== null;
    for (const other of ['--all-pointers', '--rethink', '--leverage']) if (since !== null && a.includes(other)) usage(`scan: --since and ${other} are exclusive (${usageLine})`);
    for (const other of ['--all-pointers', '--rethink']) if (context && a.includes(other)) usage(`scan: --context and ${other} are exclusive (${usageLine})`);
    loadYaml();  // outside the try: an install without the package crashes (exit 1), and is never a usage error
    try {
      // Today's local date reaches only the advisory recheck block and --rethink; the questions never read it.
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const before = since === null ? null : readSnapshot(path.resolve(ROOT, since), since, io);
      const r = scan(ROOT, loaded, io, a.includes('--all-pointers'), home, today, a.includes('--rethink'), context);
      if (before) return out(a.includes('--json') ? JSON.stringify(sinceJson(before, contextJson(r, ROOT), since), null, 2) : sinceLines(before, contextJson(r, ROOT), since).map(escapeLine).join('\n'));
      if (context && a.includes('--json')) return out(JSON.stringify(contextJson(r, ROOT), null, 2));
      out(a.includes('--json')
        ? JSON.stringify({ nearest_config: r.nearest_config, machine: r.machine, facts: r.facts, questions: r.questions, experimental: r.experimental, superseded: r.superseded, outside_catalogue: r.outside_catalogue, pointers: r.pointers, recheck_due: r.recheck_due, advisories: r.advisories, carried_over: r.carried_over, ...(r.native ? { native: r.native } : {}), ...(r.rethink ? { rethink: r.rethink } : {}), ...(a.includes('--leverage') ? { leverage: r.leverage } : {}) })
        : summary(r, ROOT, a.includes('--leverage')));
    } catch (e) {
      if (e instanceof Exit) throw e;
      usage(escapeLine(String(e?.message ?? e)));
    }
  }

  const CATALOGUE_USAGE = 'catalogue [domain|area|domain/area ...] [--json | --areas [--json] | --find <query> [--json] | --summary [--all]] | catalogue <area|domain/area|domain/area/option> ... [--guide] [--traps [--here]] [--json] | catalogue --traps --here [--json] | catalogue <domain>/<area>/<option> ... [--json] | catalogue --failures [--json]';

  // The catalogue's modes. Each one names what picks it, whether --json applies and whether it takes targets; a run
  // picks at most one (--guide and --traps alone go together), and none is the listing. --all belongs to --summary alone.
  const CATALOGUE_MODES = {
    areas: { by: '--areas', json: true, targets: true },
    find: { by: '--find', json: true, targets: true },
    summary: { by: '--summary', json: false, targets: true },
    guide: { by: '--guide', json: true, targets: true },
    traps: { by: '--traps', json: true, targets: true },
    failures: { by: '--failures', json: true, targets: false },
    option: { by: 'an option lookup', json: true, targets: true },
    listing: { by: 'the listing', json: true, targets: true },
  };

  function catalogueCmd() {
    const usageLine = `usage: eng ${CATALOGUE_USAGE}`;
    const bad = m => usage(`catalogue: ${m} (${usageLine})`);
    const targets = [];
    const picked = [];
    const flags = new Set();
    let query;
    for (let i = 0; i < a.length; i++) {
      const word = a[i];
      const mode = Object.keys(CATALOGUE_MODES).find(m => CATALOGUE_MODES[m].by === word);
      if (mode) {
        if (!picked.includes(mode)) picked.push(mode);
        if (mode === 'find') {
          query = a[++i];
          if (query === undefined || query.trim() === '' || query.startsWith('-')) bad('--find takes a query, e.g. --find postgres');
        }
      } else if (['--json', '--all', '--here'].includes(word)) flags.add(word);
      else if (word.startsWith('-')) bad(`unknown flag ${JSON.stringify(word)}`);
      else targets.push(word);
    }
    const pulls = picked.includes('guide') || picked.includes('traps');
    const both = picked.length === 2 && picked.includes('guide') && picked.includes('traps');
    if (!pulls && targets.some(target => target.split('/').length > 2)) picked.push('option');
    if (picked.length > 1 && !both) bad(`${CATALOGUE_MODES[picked[0]].by} and ${CATALOGUE_MODES[picked[1]].by} are exclusive`);
    const mode = picked[0] ?? 'listing';
    const spec = CATALOGUE_MODES[mode];
    if (flags.has('--json') && !spec.json) bad(`--json and ${spec.by} are exclusive`);
    if (flags.has('--all') && mode !== 'summary') bad('--all goes only with --summary');
    if (flags.has('--here') && !picked.includes('traps')) bad('--here goes only with --traps');
    if (targets.length && !spec.targets) bad(`${spec.by} takes no domain, area or option`);
    if (mode === 'option' && targets.some(target => target.split('/').length < 3)) bad('an option lookup takes only full <domain>/<area>/<option> ids');
    const here = flags.has('--here');
    if (pulls && !targets.length && !here) bad(`${spec.by} takes at least one area or option`);
    if (pulls && targets.some(target => DOMAINS.includes(target))) bad(`${spec.by} takes areas and options, never a whole domain: for the verification area, name verification/verification`);
    const json = flags.has('--json');
    const print = lines => out(lines.map(escapeLine).join('\n'));
    if (here) loadYaml();
    try {
      // --here alone asks about what this repo runs: the options the traps: line of eng scan --context names.
      if (here && !targets.length) targets.push(...scan(ROOT, loaded, io, false, home, null, false, true).context.trapped);
      const catalogue = loaded ?? catalogueFor(targets);
      // The failure-mode registry: each agent failure mode with its sensor, its prose guide and the options that cover it.
      if (mode === 'failures') {
        const { failure_modes } = loadFailureModes(catalogue);
        if (json) return out(JSON.stringify({ version: 1, failure_modes }, null, 2));
        return print([`eng catalogue: ${failure_modes.length} failure modes.`, ...failure_modes.flatMap(entry => ['', ...failureLines(entry)])]);
      }
      // Options named in full: just their when, why, how, pointers and recheck_when, so an agent can look up the ids it needs.
      if (mode === 'option') {
        const found = [...new Set(targets)].map(target => findOption(catalogue, target) ?? usage(unknownOption(catalogue, target)));
        const entries = found.map(({ area, option }) => ({ domain: area.domain, area: area.id, option }));
        if (json) return out(JSON.stringify(targets.length === 1 ? { version: 1, ...entries[0] } : { version: 1, options: entries }, null, 2));
        return print(found.flatMap(({ area, option }, i) => [...(i ? [''] : []), ...optionLines(area, option)]));
      }
      if (pulls) {
        const all = pickOptions(catalogue, targets), omitted = omittedOptions(catalogue, targets, all);
        const { picks, left } = here ? picksHere(all, repoReach(ROOT, packagesIn(all), io)) : { picks: all };
        const [by, asJson, asLines] = both ? ['--guide --traps', bothJson, bothLines] : mode === 'guide' ? [spec.by, guideJson, guideLines] : [spec.by, trapsJson, trapsLines];
        if (json) return out(JSON.stringify({ version: 1, options: asJson(picks), ...(mode === 'traps' && !both ? { no_traps: trapless(picks) } : {}), omitted, ...(here ? { left_out: left } : {}) }, null, 2));
        return print([`eng catalogue ${by}${here ? ' --here' : ''}: ${asJson(picks).length} options.`, ...(targets.length ? [] : ['no tool this repo\'s files or record show has a trap or advisory in this release']), ...asLines(picks), ...omittedLines(omitted), ...(here ? [leftLine(left)] : [])]);
      }
      const areas = selectAreas(catalogue, targets);
      if (mode === 'areas') {
        if (json) return out(JSON.stringify({ version: 1, areas: areas.map(areaJson) }, null, 2));
        return print(areaLines(areas));
      }
      if (mode === 'find') {
        const matches = findOptions(areas, query);
        if (json) return out(JSON.stringify({ version: 1, query, matches }, null, 2));
        if (!matches.length) return print([`eng catalogue: no option matches "${query}".`]);
        return print([`eng catalogue: ${matches.length} options match "${query}".`,
          ...matches.map(m => `${m.domain}/${m.area}/${m.id} [${m.state}] — ${m.when}`)]);
      }
      if (mode === 'summary') return print(summaryLines(areas, flags.has('--all')));
      if (json) {
        const domains = {};
        for (const { domain, id } of areas) {
          const node = catalogue.domains[domain];
          domains[domain] ??= { ...node, areas: {} };
          domains[domain].areas[id] = node.areas[id];
        }
        return out(JSON.stringify({ version: 1, domains }, null, 2));
      }
      const singleArea = targets.length === 1 && !DOMAINS.includes(targets[0]) ? areas[0].id : null;
      const title = singleArea ?? targets.join(', ');
      const listing = [title ? `eng catalogue: ${title}.` : `eng catalogue: ${areas.length} areas in ${DOMAINS.length} domains.`];
      let domain;
      for (const x of areas) {
        if (x.domain !== domain) {
          domain = x.domain;
          if (!singleArea) listing.push(`${domain}:`);
        }
        listing.push(`  ${x.id}: ${x.question}${x.multi ? ' (a checklist: record choices: [every id it runs])' : ''}${x.optional ? ' [optional]' : ''}${x.epoch > 1 ? ` (epoch ${x.epoch})` : ''}`);
        x.shifts.forEach((shift, i) => {
          const scope = [...(shift.wakes ? [`wakes ${shift.wakes.join(', ')}`] : []), ...(shift.applies_to ? [`only where ${shift.applies_to} shows`] : []),
            ...(shift.settled_by ? [`settled by ${shift.settled_by.package} ${shift.settled_by.at_least} or later`] : [])];
          listing.push(`    shift ${i + 2} (${shift.release}): ${shift.note}${scope.length ? ` (${scope.join('; ')})` : ''}`);
        });
        if (!x.options.length) listing.push('    no options');
        for (const option of x.options) listing.push(...listedOptionLines(option));
      }
      print(listing);
    } catch (e) {
      if (e instanceof Exit) throw e;
      usage(escapeLine(String(e?.message ?? e)));
    }
  }

  // The hallway: every public command, its usage, and what runs it. --help prints this table.
  const COMMANDS = [
    ['scan', 'scan [--context] [--json] [--all-pointers] [--rethink] [--leverage] | scan --since <file saved from eng scan --context --json> [--json]', 'read this repo\'s deterministic facts (repo, stack, verification, delivery), the questions they raise against the catalogue, one JSON file per area in standard/stack/, standard/verification/, standard/delivery/, standard/security/ and standard/design/ (undecided areas, migration triggers, drift, and revisit: a catalogue area whose epoch rose past the record\'s reviewed_epoch, absent = 1, through a shift that wakes its pick; drift wins over revisit, and a record states reviewed_epoch and reviewed_on (YYYY-MM-DD) under decisions.<area>), and the live pointers for every option the repo detects, records or a migrate question names; a recorded experimental pick is listed in an experimental block, and a recorded superseded pick, or one the files show in an area with no reasoned record, in a superseded block naming what superseded it (neither is a question; a missing reason or drift in that record still is, and only a rejected option the files show raises migrate); a record under an area 0.60.0 folded away (state_machines, garbage_collection: now verification/codebase) or 0.65.0 split in three (native_terminal: now stack/mobile, stack/desktop and stack/terminal_ui, with the pick each old option became) or naming an option a release moved (coderabbit-cli, now delivery/review_triage; tanstack-ai, now stack/ai_llm; psychoscript, now stack/agent_sandboxes) is drift that says where it went, unless its answer carries over, a choice: outside-catalogue record (on its own as choice, also in a checklist area, with using: what the repo runs and reason: why it stays outside) is listed in an outside-catalogue block, never contradicted by the files, and is drift only when using or reason is missing or blank, when it sits inside choices: [...], or when the record also states choices, and a checklist area records every option it runs as choices: [...]. An undecided question shows any option or file the scan already detected for it, and any framework outside the catalogue (next, nuxt, remix, express, fastify, hono, django, fastapi, rails, langchain) as <name> (outside catalogue), which never blocks; and a folder with no eng.config.yml gets a note naming the nearest one in a parent folder, up to the git root (a .git entry, checked by name). --all-pointers lists every option a question names, undecided ones included. A pstack: line counts PStack\'s six core skills in this machine\'s user skill folders (~/.codex/skills, ~/.claude/skills, ~/.agents/skills, ~/.cursor/skills under HOME), by name only and not plugin installs, and lists the repo\'s own verify and formal verify skills and scheduled verification workflows; the machine check never raises a question. The verification: line names each repo skill folder with how many skills it holds (folders, or in-repo links, with a SKILL.md; (not counted) for a folder that does not resolve inside the repo), and (fragmented) when the skills live in more than one folder instead of links to one. A recheck due: block lists each experimental, superseded or outside-catalogue pick whose reviewed_on is more than 182 days before today; it is advisory, never counted in questions, and a record with no reviewed_on never ages. An advisories: block comes first, before the questions: each version a lockfile resolves (at the root, or in a project up to three folders down with a lockfile of its own; pnpm and Bun from an exact packageManager) that a published advisory in the catalogue affects, with the fixed version, the advisory id and the condition that exposes a repo, and could not tell for a declared package no lockfile gives a version for; it is not a question, changes no exit code, and knows only the curated advisories this release shipped with, so run osv-scanner for every CVE in a lockfile; --context prints the line even at 0 affected. A carried over: block names each retired or renamed area key whose answer still holds (a renamed key\'s valid record, a split key\'s not-applicable, a folded key whose area is answered and lists its picks), which raises no drift. While questions or rechecks remain, the report ends with a mechanic: line naming the installed skills/eng-mechanic/SKILL.md. --rethink adds a rethink: block that lists every reasoned record as revisit, recheck due, standing (an experimental, superseded or outside-catalogue pick not yet due), not-applicable or settled (a default or proven pick), each beside the area\'s default options with their when, why and pointers; it changes no question and no exit code. --context is the one call to start a review from: the same facts and questions, and under each undecided area every default option that fits the repo\'s languages, and each one the files show, with its when, the proven ones by id, the leverage leads in full, and, where a tool the repo shows has traps, a traps: line with the command that prints them (eng catalogue --traps --here), in place of the pointers; with --json, the same as one document; it excludes --all-pointers and --rethink. --since <file> reads a document saved earlier from eng scan --context --json and prints only what was added, removed or changed since, each on one line; eng stores nothing, so the caller keeps the file; with --json, {version, since, changes: [{section, change, text, was}]}; it implies --context, and excludes --all-pointers, --rethink and --leverage. --json prints {nearest_config, machine, facts, questions, experimental, superseded, outside_catalogue, pointers, recheck_due, advisories, carried_over} as one compact document, plus rethink with --rethink and leverage with --leverage. When the workflows or lockfiles show a lead, one leverage: line counts them; --leverage prints them last, as leads to check against CI run history and never changes to make automatically: workflow leads (shards, a PR workflow no newer push cancels, pull_request beside an unfiltered push, jobs with no timeout-minutes, a dependency install repeated across jobs, eslint and oxlint both run) and upgrade gains (a package a project declares whose lockfile resolves it below the version the catalogue\'s gains: row names, with the vendor\'s claim and source). A lead is never a question, drift or an exit code. A git: line reads HEAD against origin/HEAD, origin/main or origin/master from ref files (.git/HEAD, a linked worktree\'s gitdir, loose refs and packed-refs) and warns when they differ. The verification: line lists ratchet baselines (eslint-suppressions.json, oxlint-suppressions.json, .betterer.results, .basedpyright/baseline.json, ty-baseline.json, and the file a root ty.toml, else pyproject.toml [tool.ty], names as its baseline). An optional area (marked [optional] in eng catalogue, such as stack/olap) raises no question until the files show one of its options, other evidence for it or a framework outside the catalogue, or eng.config.yml records anything under decisions.<area>; from then on it is asked, drifts and lists pointers like any other area. The same silence holds, in a Python, Rust, Go or Blood repo (pyproject.toml or another Python manifest, Cargo.toml, go.mod, a .blood file at the root) with no JS toolchain and no root tsconfig.json, for an area whose every default and proven option is for a language the repo does not show (applies_to, such as verification/boundaries and stack/backend), stack/language aside; its other questions leave such options out. A native: block names what the language settles (Blood: verification/errors). A recorded option whose contract the facts can check drifts when the files contradict it: short-agents-md when AGENTS.md is over 200 lines; single-convex-app-layout without apps/web/, packages/backend/ and packages/domain/, or with Convex functions (a convex.json functions path, or a bare convex/ folder, followed through links inside the repo) outside packages/backend/, or behind a linked convex.json or a link that leaves the repo; canonical-layout without apps/ and packages/. The repo: line lists those layout folders and where each Convex project keeps its functions, when there are any. Undecided areas whose files already show an option print first, in their own block, and each undecided question carries matched in --json; a pre-0.30 record with no decisions gets a baseline pass: line; when an unmatched undecided area prints file hints, that block is headed "no option matched (file hints)". eng is a machine tool kept on latest: eng.version in eng.config.yml selects nothing, so the repo: line calls it informational and droppable, and stale when it is 10 or more minor releases behind; a script or workflow that still runs the retired gate subcommand is named on an eng: line. An eng.config.yml whose top-level keys hold no eng-standard key (eng, decisions, stack, project, shape, or a pre-0.30 key) is another tool\'s file: the repo: line says foreign and no decision is read from it. An optional top-level shape: (app, the default; static-site; cli-ops; library-plugin; docs) quiets the areas that shape has no use for (backend, data, database, system_of_record, business_logic, auth and email on all four non-app shapes, more on docs, library-plugin and cli-ops) until their files show something or a record names them; the shape is never inferred from files (a repo reads as app until its record names another), and a shape outside the list is drift. A catalogue shift scoped to Python (applies_to: python) wakes only a repo with a Python manifest, uv.lock, or .py files and no JS toolchain, and one a version settles (settled_by) wakes nothing once, in every project that declares the package, the versions its lockfile resolves, else its declared specs\' floors, are at least that version (where pnpm\'s settings may pass over that pnpm-lock.yaml, both must be). Python shows from a manifest, uv.lock, a PEP 723 # /// script header, or .py files up to three folders deep (test_*.py and conftest.py as a test suite; a hidden file never counts). ESLint, Biome and fallow config that no package.json script or lint-staged entry runs as a command (not as an argument or a mention) is listed as (config only, not run by a package script), a label only: the tool stays evidence and still names its option, and a workflow step, Makefile, justfile, hook or other script is not read for it. Every rule that names an option, and every fact it reads, is as in 0.62.1, so nothing new drifts a record: SvelteKit (@sveltejs/kit or a svelte.config), Drizzle (drizzle-orm or a drizzle.config), and @convex-dev/r2, a nonempty r2_buckets binding outside comments, an S3 client, the MCP SDK and OAuth packages, and the mobile, desktop and terminal UI folders and packages (expo, NitroUI, electron, Tauri, OpenTUI) only wake an undecided area as file hints and never rebut a recorded not-applicable; a Wrangler or Vite config whose name speaks of secrets is never opened. The delivery: line names a tag-triggered or release-creating workflow as a GitHub Release workflow (it keeps an undecided delivery/release_cutting asked, and rebuts no not-applicable), and with no GitHub Actions PR workflow it names the other gates it finds (.ci/checks.json, .buildkite/, a pre-push hook file found by name and never opened, simple-git-hooks, a script that posts a commit status) rather than saying none. It runs no check or command, runs no git command, asks the network nothing, reads config, manifest, lockfile and git ref files, and as plain text shell, JS/TS, Python or Ruby scripts in scripts/ and bin/ when there is no GitHub Actions PR workflow, to find one that posts a commit status (never a dotfile, a name that speaks of secrets such as credentials.sh, or any other file) and the PEP 723 header of a .py file at the root or in scripts/, bin/ or tools/, and writes nothing', scanCmd],
    ['catalogue', CATALOGUE_USAGE, 'print the 5-domain decision graph: every area\'s question (with its epoch and each shift\'s release and note once an area has had a paradigm shift, and [optional] on a workload-scoped area), and each option\'s id, state, when, why and live pointers. Name one or more domains (stack, verification, delivery, security, design) or areas, bare or as domain/area the way eng scan prints them, to narrow it; the same targets narrow --areas, --find and --summary. --areas prints one line per area, `<domain>/<area> — <question> (<n> default, <n> proven, <n> experimental, <n> superseded, <n> rejected)` with zero counts left out, [optional] on an optional area and (no default yet) on one with options but no default; with --json, {version, areas: [{domain, area, question, optional, multi, epoch, counts}]}. --find <query> prints every option whose domain, area id, area question, option id, name, when and why hold each word of the query, any case, as `<domain>/<area>/<id> [<state>] — <when>`; no match is exit 0; with --json, {version, query, matches: [{domain, area, id, state, when}]}. --summary prints a full `<domain>/<area>/<id> [default] — <when>` line for each default option and one short line per area naming its proven options, `<domain>/<area> proven: <ids>` ((no default yet) before proven: when the area has no default), and leaves experimental, superseded and rejected options out, saying so in its last line, so the first read stays on what to run; --summary --all prints the full line for every option instead. An optional area\'s summary lines carry [optional]: it is workload-scoped, and eng scan asks nothing about it until the repo\'s files show one of its options or other evidence for it, or eng.config.yml records anything under decisions.<area>. Name one option in full, <domain>/<area>/<option> as --summary prints it, to print only that option: its state, name, area question, when, why, how (on a default or proven option: its guide command, wiring contract, version-anchored traps and verified_on day), advisories (id, severity, package, affected ranges and condition), gains (on a default or proven option: package, since, the vendor\'s claim and its source), superseded_by (on a superseded option), migrate_when (on a rejected option), pointers and recheck_when, as far as it has them; with --json, {version, domain, area, option}. Look an unfamiliar id up this way rather than guessing what it is. --json prints the same graph as one document. --guide prints the why, guide, contract and pointers of each area or option named, and --traps only the traps and advisories, for any number of them in one call, and both together print each option\'s guide, then its traps: an area gives its default and proven options, or its experimental ones when it has neither, with the options it leaves out named on the last line, an option named in full is shown in any state, and a whole domain is refused; with --json, {version, options, omitted}, plus no_traps with --traps alone. --here, only with --traps, reads this repo\'s manifests and lockfiles as eng scan does and leaves out an option for another stack, and each advisory and trap about a package or version the repo does not install; what it cannot tell stays, and its last line counts what it left out (left_out with --json). With no area or option named, it covers every tool the files or the record show. A trap about Node.js or Bun itself goes only when each version the repo states (package.json, version files, workflows, Dockerfiles) rules it out. --failures prints the failure-mode registry (standard/failure-modes.json): each agent failure mode with the sensor that catches it, the prose guide to use until a sensor exists, the options that cover it (covered_by), its sources and verified_on day; with --json, {version, failure_modes}. --areas, --find, --summary, --guide, --traps, --failures and an option lookup are exclusive, but for --guide with --traps; --json goes with any of them but --summary; --all goes only with --summary; --here goes only with --traps; --failures takes no domain, area or option. A broken combination, or --find with no query, is a one-line usage error, exit 2. It reads the bundled standard/ folder (one file per area, standard/<domain>/<area>.json) and, but for --here, nothing in the repo', catalogueCmd],
  ];
  const found = COMMANDS.find(([n]) => n === cmd);
  // Help never runs the command: `eng <cmd> --help`, `-h` (before any `--`, whose tail belongs to the command eng runs) and `eng help <cmd>`.
  const engOpts = a.includes('--') ? a.slice(0, a.indexOf('--')) : a;
  const helpFor = cmd === 'help' ? COMMANDS.find(([n]) => n === a[0]) : found && engOpts.some(x => x === '--help' || x === '-h') ? found : null;
  if (helpFor) out(`usage: eng ${helpFor[1]}\n\n  ${helpFor[2]}`);
  else if (found) found[3]();
  else {
    const unknown = cmd && !['--help', '-h', 'help'].includes(cmd);
    if (unknown) err(`eng: unknown command ${JSON.stringify(cmd)}`);
    out(`eng: the Slaytek Systems engineering standard. It scans a repo against the standard's five domain graphs.\n\n${COMMANDS.map(([, u, w]) => `  eng ${u}\n      ${w}`).join('\n')}\n\nOptions:\n  --version, -V\n      print this release, X.Y.Z, and exit 0; reads no config`);
    return unknown || (cmd === 'help' && a[0]) ? 2 : 0;
  }
  return 0;
}
