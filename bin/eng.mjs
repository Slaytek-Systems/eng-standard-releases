#!/usr/bin/env node
// eng: the Slaytek Systems engineering standard. It scans a repo's files against the three domain graphs, and prints
// those graphs. It runs no check, command, git read or network read, and parses no source code.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOMAINS, loadCatalogue, findArea, findOption, unknownTarget, unknownOption, optionLines, listedOptionLines, loadFailureModes, failureLines } from '../lib/catalogue.mjs';
import { scan, summary, escapeLine } from '../lib/scan.mjs';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// eng --version and -V: this release's X.Y.Z from its own package.json, before anything reads a config, so it answers in any
// folder, with a missing or broken eng.config.yml too. Adopter resolvers use it to tell which release runs.
if (['--version', '-V'].includes(process.argv[2])) {
  console.log(JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8')).version);
  process.exit(0);
}
const ROOT = process.cwd();
// A usage error, or a graph eng cannot read: one line on stderr and exit 2. Exit 1 stays free for a repo that breaks
// its own record, so it is never a catch-all.
const usage = (m) => { console.error(`eng: ${m}`); process.exit(2); };

const [cmd, ...a] = process.argv.slice(2);

// eng scan: the repo's deterministic facts, the questions they raise against standard/*.yml, and the live pointers.
// It runs no check or command, runs no git command, asks the network nothing, and writes no file.
function scanCmd() {
  const usageLine = 'usage: eng scan [--json] [--all-pointers] [--rethink]';
  for (const word of a) {
    if (['--json', '--all-pointers', '--rethink'].includes(word)) continue;
    if (word.startsWith('-')) usage(`scan: unknown flag ${JSON.stringify(word)} (${usageLine})`);
    usage(usageLine);
  }
  try {
    // Today's local date reaches only the advisory recheck block and --rethink; the questions never read it.
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const r = scan(ROOT, undefined, undefined, a.includes('--all-pointers'), undefined, today, a.includes('--rethink'));
    console.log(a.includes('--json')
      ? JSON.stringify({ nearest_config: r.nearest_config, machine: r.machine, facts: r.facts, questions: r.questions, watchlist: r.watchlist, bake_off: r.bake_off, outside_catalogue: r.outside_catalogue, pointers: r.pointers, recheck_due: r.recheck_due, ...(r.rethink ? { rethink: r.rethink } : {}) })
      : summary(r, ROOT));
  } catch (e) {
    usage(escapeLine(String(e?.message ?? e)));
  }
}

const CATALOGUE_USAGE = 'catalogue [domain|area|domain/area ...] [--json|--summary] | catalogue <domain>/<area>/<option> [--json] | catalogue --failures [--json]';

function catalogueCmd() {
  const usageLine = `usage: eng ${CATALOGUE_USAGE}`;
  const targets = [];
  for (const word of a) {
    if (word === '--json' || word === '--summary' || word === '--failures') continue;
    if (word.startsWith('-')) usage(`catalogue: unknown flag ${JSON.stringify(word)} (${usageLine})`);
    targets.push(word);
  }
  if (a.includes('--json') && a.includes('--summary')) usage(`catalogue: --json and --summary are exclusive (${usageLine})`);
  if (a.includes('--failures') && a.includes('--summary')) usage(`catalogue: --failures and --summary are exclusive (${usageLine})`);
  if (a.includes('--failures') && targets.length) usage(`catalogue: --failures takes no domain, area or option (${usageLine})`);
  try {
    const catalogue = loadCatalogue();
    // The failure-mode registry: each agent failure mode with its sensor, its prose guide and the options that cover it.
    if (a.includes('--failures')) {
      const { failure_modes } = loadFailureModes(catalogue);
      if (a.includes('--json')) {
        console.log(JSON.stringify({ version: 1, failure_modes }, null, 2));
        return;
      }
      const out = [`eng catalogue: ${failure_modes.length} failure modes.`];
      for (const entry of failure_modes) out.push('', ...failureLines(entry));
      console.log(out.map(escapeLine).join('\n'));
      return;
    }
    // One option, named in full: just its when, why, how, pointers and recheck_when, so an agent can look up a single id.
    if (targets.some(target => target.split('/').length > 2)) {
      if (targets.length !== 1) usage(`catalogue: an option lookup takes exactly one <domain>/<area>/<option> (${usageLine})`);
      if (a.includes('--summary')) usage(`catalogue: --summary lists many options; an option lookup is already one (${usageLine})`);
      const found = findOption(catalogue, targets[0]);
      if (!found) usage(unknownOption(catalogue, targets[0]));
      const { area, option } = found;
      if (a.includes('--json')) {
        console.log(JSON.stringify({ version: 1, domain: area.domain, area: area.id, option }, null, 2));
        return;
      }
      console.log(optionLines(area, option).map(escapeLine).join('\n'));
      return;
    }
    const selected = new Set();
    for (const target of targets) {
      if (DOMAINS.includes(target)) {
        for (const area of catalogue.areas) if (area.domain === target) selected.add(area);
        continue;
      }
      const area = target.includes('/')
        ? catalogue.areas.find(({ domain, id }) => `${domain}/${id}` === target)
        : findArea(catalogue, target);
      if (!area) usage(unknownTarget(catalogue, target));
      selected.add(area);
    }
    const areas = targets.length ? catalogue.areas.filter(area => selected.has(area)) : catalogue.areas;
    if (a.includes('--json')) {
      const domains = {};
      for (const { domain, id } of areas) {
        const node = catalogue.domains[domain];
        domains[domain] ??= { ...node, areas: {} };
        domains[domain].areas[id] = node.areas[id];
      }
      console.log(JSON.stringify({ version: 1, domains }, null, 2));
      return;
    }
    if (a.includes('--summary')) {
      const out = [`eng catalogue: ${areas.reduce((n, x) => n + x.options.length, 0)} options in ${areas.length} areas.`];
      let domain;
      for (const x of areas) {
        if (x.domain !== domain) {
          domain = x.domain;
          out.push(`${domain}:`);
        }
        if (!x.options.length) out.push(`${x.domain}/${x.id} (no options)`);
        for (const option of x.options) out.push(`${x.domain}/${x.id}/${option.id} [${option.state}] — ${option.when}`);
      }
      console.log(out.map(escapeLine).join('\n'));
      return;
    }
    const singleArea = targets.length === 1 && !DOMAINS.includes(targets[0]) ? areas[0].id : null;
    const title = singleArea ?? targets.join(', ');
    const out = [title ? `eng catalogue: ${title}.` : `eng catalogue: ${areas.length} areas in ${DOMAINS.length} domains.`];
    let domain;
    for (const x of areas) {
      if (x.domain !== domain) {
        domain = x.domain;
        if (!singleArea) out.push(`${domain}:`);
      }
      out.push(`  ${x.id}: ${x.question}${x.multi ? ' (a checklist: record choices: [every id it runs])' : ''}${x.epoch > 1 ? ` (epoch ${x.epoch})` : ''}`);
      x.shifts.forEach((shift, i) => out.push(`    shift ${i + 2} (${shift.release}): ${shift.note}${shift.wakes ? ` (wakes ${shift.wakes.join(', ')})` : ''}`));
      if (!x.options.length) out.push('    no options');
      for (const option of x.options) out.push(...listedOptionLines(option));
    }
    console.log(out.map(escapeLine).join('\n'));
  } catch (e) {
    usage(escapeLine(String(e?.message ?? e)));
  }
}

// The hallway: every public command, its usage, and what runs it. --help prints this table.
const COMMANDS = [
  ['scan', 'scan [--json] [--all-pointers] [--rethink]', 'read this repo\'s deterministic facts (repo, stack, verification, delivery), the questions they raise against standard/stack.yml, standard/verification.yml and standard/delivery.yml (undecided areas, migration triggers, drift, and revisit: a catalogue area whose epoch rose past the record\'s reviewed_epoch, absent = 1, through a shift that wakes its pick; drift wins over revisit, and a record states reviewed_epoch and reviewed_on (YYYY-MM-DD) under decisions.<area>), and the live pointers for every option the repo detects, records or a migrate question names; a recorded watchlist or bake-off pick is listed in its own watchlist or bake-off block (the pick itself is not a question; a missing reason or drift in that record still is), a choice: outside-catalogue record (on its own as choice, also in a checklist area, with using: what the repo runs and reason: why it stays outside) is listed in an outside-catalogue block, never contradicted by the files, and is drift only when using or reason is missing or blank, when it sits inside choices: [...], or when the record also states choices, and a checklist area records every option it runs as choices: [...]. An undecided question shows any option or file the scan already detected for it, and any framework outside the catalogue (next, nuxt, remix, express, fastify, hono, django, fastapi, rails) as <name> (outside catalogue), which never blocks; and a folder with no eng.config.yml gets a note naming the nearest one in a parent folder, up to the git root (a .git entry, checked by name). --all-pointers lists every option a question names, undecided ones included. A pstack: line counts PStack\'s six core skills in this machine\'s user skill folders (~/.codex/skills, ~/.claude/skills, ~/.agents/skills, ~/.cursor/skills under HOME), by name only and not plugin installs, and lists the repo\'s own verify and formal verify skills and scheduled verification workflows; the machine check never raises a question. The verification: line names each repo skill folder with how many skills it holds (folders, or in-repo links, with a SKILL.md; (not counted) for a folder that does not resolve inside the repo), and (fragmented) when the skills live in more than one folder instead of links to one. A recheck due: block lists each watchlist, bake-off or outside-catalogue pick whose reviewed_on is more than 182 days before today; it is advisory, never counted in questions, and a record with no reviewed_on never ages. While questions or rechecks remain, the report ends with a mechanic: line naming the installed skills/eng-mechanic/SKILL.md. --rethink adds a rethink: block that lists every reasoned record as revisit, recheck due, standing (a watchlist, bake-off or outside-catalogue pick not yet due), not-applicable or settled, each beside the area\'s adopted options with their when, why and pointers; it changes no question and no exit code. --json prints {nearest_config, machine, facts, questions, watchlist, bake_off, outside_catalogue, pointers, recheck_due} as one compact document, plus rethink with --rethink. A git: line reads HEAD against origin/HEAD, origin/main or origin/master from ref files (.git/HEAD, a linked worktree\'s gitdir, loose refs and packed-refs) and warns when they differ. The verification: line lists ratchet baselines (eslint-suppressions.json, oxlint-suppressions.json, .betterer.results, .basedpyright/baseline.json). Undecided areas whose files already show an option print first, in their own block, and each undecided question carries matched in --json; a pre-0.30 record with no decisions gets a baseline pass: line. It runs no check or command, runs no git command, asks the network nothing, reads config, manifest and git ref files only, and writes nothing', scanCmd],
  ['catalogue', CATALOGUE_USAGE, 'print the 3-domain decision graph: every area\'s question (with its epoch and each shift\'s release and note once an area has had a paradigm shift), and each option\'s id, state, when, why and live pointers. Name one or more domains (stack, verification, delivery) or areas, bare or as domain/area the way eng scan prints them, to narrow it. Name one option in full, <domain>/<area>/<option> as --summary prints it, to print only that option: its state, name, area question, when, why, how (its guide command, wiring contract, version-anchored traps and verified_on day), migrate_when, pointers and recheck_when, as far as it has them; with --json, {version, domain, area, option}. Look an unfamiliar id up this way rather than guessing what it is. --summary prints one line per option, `<domain>/<area>/<id> [<state>] — <when>`, for scanning the whole graph cheaply. --json prints the same graph as one document. --failures prints the failure-mode registry (standard/failure-modes.yml): each agent failure mode with the sensor that catches it, the prose guide to use until a sensor exists, the options that cover it (covered_by), its sources and verified_on day; with --json, {version, failure_modes}. --json and --summary are exclusive, and so are --failures and --summary; --failures takes no domain, area or option. It reads the bundled standard/*.yml and nothing in the repo', catalogueCmd],
];
const found = COMMANDS.find(([n]) => n === cmd);
// Help never runs the command: `eng <cmd> --help`, `-h` (before any `--`, whose tail belongs to the command eng runs) and `eng help <cmd>`.
const engOpts = a.includes('--') ? a.slice(0, a.indexOf('--')) : a;
const helpFor = cmd === 'help' ? COMMANDS.find(([n]) => n === a[0]) : found && engOpts.some(x => x === '--help' || x === '-h') ? found : null;
if (helpFor) console.log(`usage: eng ${helpFor[1]}\n\n  ${helpFor[2]}`);
else if (found) found[3]();
else {
  if (cmd && !['--help', '-h', 'help'].includes(cmd)) console.error(`eng: unknown command ${JSON.stringify(cmd)}`);
  console.log(`eng: the Slaytek Systems engineering standard. It scans a repo against the standard's three domain graphs.\n\n${COMMANDS.map(([, u, w]) => `  eng ${u}\n      ${w}`).join('\n')}\n\nOptions:\n  --version, -V\n      print this release, X.Y.Z, and exit 0; reads no config`);
  process.exit(cmd && !['--help', '-h', 'help'].includes(cmd) || (cmd === 'help' && a[0]) ? 2 : 0);
}
