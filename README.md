# @slayteksystems/eng-standard v0

The Slaytek Systems engineering standard, published under the MIT license ([LICENSE](LICENSE)). Changes land through
the maintainers, so pull requests are closed with a pointer to Issues: report a trap or advisory, stale guidance, or a
new option there, with primary-source links.

eng-standard is a curated, primary-sourced standard for agentic software engineering: what to build with, how a repo
proves its own shape, and how code ships, each choice with live upstream pointers. It is not a starter template and
generates no code. A repo that deliberately uses tools the standard does not carry records `choice: outside-catalogue`
with `using:` and `reason:` for that area, and the standard treats that as a reasoned answer, not a gap to fix.

## Quick start

You need Node 18 or later with npm. No GitHub login or token: the repo and its Releases are public.

1. Fetch the installer, read it, run it. It puts `eng` and `eng-machine-install` in `~/.local/bin` and installs the
   newest release under `~/.local/lib/eng-standard`:

   ```sh
   curl -fsS -H 'Accept: application/vnd.github.raw' \
     -o install-eng.sh 'https://api.github.com/repos/Slaytek-Systems/eng-standard-releases/contents/machine/install.sh?ref=main'
   less install-eng.sh && sh install-eng.sh
   export PATH="$HOME/.local/bin:$PATH"   # and the same line in your shell profile
   ```

   With gh or a token instead, and every option: [docs/lifecycle.md](docs/lifecycle.md#install).
2. In a repo, run `eng scan`. It reads the repo's files and changes none of them. (The installed `eng` also checks for a
   newer release in the background whenever its cached answer, kept beside the releases, is missing or over a day old;
   `CI=true` or `ENG_NO_UPDATE_NOTIFIER=1` turns that off.) `eng catalogue --summary` prints the standard, one line per option.
3. Later, `eng-machine-install latest` updates to the newest release and removes the older ones. Installed eng before
   0.49.0? Run `install.sh` once more first: an older `eng-machine-install` keeps no `current` link (below).

**The mechanic skill.** `eng scan` judges nothing; an agent does, with
[skills/eng-mechanic/SKILL.md](skills/eng-mechanic/SKILL.md). While questions remain, `eng scan` ends with a
`mechanic:` line naming the installed copy, so an agent can read it without any setup. Neither installer creates,
edits or links anything in an agent harness folder (`~/.agents`, `~/.claude`, `~/.codex` and the like), and both refuse
a `--bin` or release folder inside one: if you want the skill invocable by name, link it yourself. Link through
`~/.local/lib/eng-standard/current/skills/eng-mechanic`: `current` always points at the newest installed release, so
the link survives updates, while a link into a numbered release folder breaks when `latest` removes it. One layout:

```sh
mkdir -p ~/.agents/skills ~/.claude/skills
ln -s ~/.local/lib/eng-standard/current/skills/eng-mechanic ~/.agents/skills/eng-mechanic   # the source of truth
ln -s ~/.agents/skills/eng-mechanic ~/.claude/skills/eng-mechanic                         # Claude Code
```

Codex reads user skills from `~/.agents/skills` ([Codex skills](https://developers.openai.com/codex/skills)); Claude
Code reads personal skills from `~/.claude/skills` ([Claude Code skills](https://code.claude.com/docs/en/skills)). Both
follow a symlinked skill folder. Another harness: check its own docs for where it reads user skills.

## Why eng exists

eng installs a seasoned engineer's day-one instincts in a repo: the things a veteran sets up by default that most
agents and newer engineers don't. Models don't reliably know or apply how strong teams build, and most of that practice
is private. Without it, agents guess, and people can't tell good work from broken work, so they can't trust it.

eng does two things. It scans a repo's files against the standard's three domain graphs and raises the questions the
evidence supports: an area left undecided, a legacy tool with a migration trigger, or a recorded choice the files
disagree with. It also prints those graphs, so an agent can read the question, the options, each option's state and the
live upstream pointers.

eng never runs a check or a command. If eng vanished, the repo should still build, deploy and run its checks.

## The standard

The 3-domain decision graph ships as three files, one schema:

- [standard/stack.yml](standard/stack.yml): what a repo builds with.
- [standard/verification.yml](standard/verification.yml): how a repo enforces trust in its own shape.
- [standard/delivery.yml](standard/delivery.yml): how code moves from idea to production.

Each area asks one question and holds its options. Every option carries an `id`, a `state` (`adopted`, `bake-off`,
`watchlist` or `rejected`), a `when`, a `why`, a `signal`, live `pointers` (docs, `llms.txt`, skills, tooling, muse
repos) and a `recheck_when`; a `migrate_when` marks a brownfield trigger. An adopted option can carry `how`: its
wiring `contract`, version-anchored `traps`, the `verified_on` day both were checked live, and an optional `guide`
command that fetches the upstream agent guide.

Beside the graph, [standard/failure-modes.yml](standard/failure-modes.yml) lists the ways coding agents degrade a repo
(pattern copying, defensive slop, vacuous checks, test bloat, ambient authority, suppression rot, stale docs and
unbounded context), each with the sensor that catches it, a prose guide until a sensor exists, the options that cover
it and its sources. `eng catalogue --failures` prints it.

## The decisions record

One file, `eng.config.yml`, holds the repo's own choices. `decisions` maps an area id to the option id chosen and the
reason it was chosen:

```yaml
decisions:
  package_manager:
    choice: pnpm-viteplus
    reason: "one lockfile across the workspace; catalogs keep versions aligned"
  hosting:
    choice: railway
    reason: "the team already runs every service here"
```

A recorded choice with a reason stays silent unless drift fires: a file states a different option for that area
unambiguously, or the standard rejects or lacks the choice. A tool's presence alone is never a verdict. `eng scan`
writes nothing; the agent judges and the repo's lead records the choice.

## The Master Mechanic skill

`eng scan` reports only what files state; it judges nothing. The judgment is an agent's job, and
[skills/eng-mechanic/SKILL.md](skills/eng-mechanic/SKILL.md) tells the agent how to do it: run `eng scan` and
`eng catalogue --summary`, measure what the scan cannot see in the code, grade each failure mode from
`eng catalogue --failures` as wall, prose-only or uncovered, then set a new repo up to the adopted picks
([greenfield.md](skills/eng-mechanic/greenfield.md)) or write an existing repo's verdict as a few big, measured
architectural calls ([brownfield.md](skills/eng-mechanic/brownfield.md)). It ships in every release, under `skills/`
in the installed package; to invoke it by name, link it into a harness's skills folder yourself (see Quick start).

Whether an agent that follows the skill actually avoids its traps is measured, not assumed. `evals/` holds four
synthetic repos (a brownfield repo whose record overclaims, a Python CLI the catalogue does not cover, a single Convex
app wired into its tools' documented traps, and an empty repo with a multi-app brief), each with a prompt and a
deterministic grader that reads the verdict block the agent ends its report with. `node scripts/eval-mechanic.mjs --dry-run` calls no model: it checks each fixture's `eng scan`
questions and proves every grader passes a golden report and fails each planted failure. Without `--dry-run` it runs a
real agent CLI (`--runner codex`, `claude` or `custom --cmd <template>`) on a temp copy of each fixture, one at a time,
and prints a pass or fail per check. It runs from a clone after `npm ci` and adds no dependency. `npm test` runs only the
offline part. The `eng` CLI never reads either folder.

## Start here

How to install, keep current and remove the standard, with the checks for each: [docs/lifecycle.md](docs/lifecycle.md).
A machine installs eng once and always runs the newest release; `eng-machine-install latest` updates it. A repo's
`eng.config.yml` records its decisions, never a release to run.
Once a repo removes any legacy `@slayteksystems/eng-standard` dependency, app installs never fetch this repo.

## Commands

`eng --help` lists the two commands. `eng <command> --help` prints one command's usage and runs nothing.

| Command | Does |
|---|---|
| `eng --version` / `eng -V` | print the release, `X.Y.Z`, and exit 0. The direct CLI (`bin/eng.mjs`) reads no config; the installed `eng` launcher reads `eng.config.yml` first to pick a release |
| `eng scan [--json] [--all-pointers] [--rethink]` | read this repo's deterministic facts in four blocks: `repo` (config presence and an informational `eng.version`, workspace shape and one-level `members`), `stack` (package manager, runtimes, root and member dependency names, infra files, secret-store markers, dotenv file names only, script names), `verification` (tsconfig strictness folded across members and the top-level `web/`, `convex/`, `app/`, `server/` and `api/` folders, static tools, test and e2e configs, `e2e_runner` evidence (a registry `@e2e-dev/*` package, or the registry `e2e` package beside a runnable `e2e.config.*` or a `.e2e/` folder in the same package, where a member with no `e2e` of its own uses the root's; never a bare `e2e` or a workspace, path or alias spec to another package; the full rule is in [docs/lifecycle.md](docs/lifecycle.md#scanning-a-repo-eng-scan)), `.tla` files, `AGENTS.md` lines, `CLAUDE.md`, skill folders, repo verify, formal verify and vendored PStack skills, scheduled verification workflows) and `delivery` (workflow files with their `runs-on` values and `on` triggers, a PR gate, `.buildkite/`, release tooling, the decisions record). It then raises `questions` against the three graphs (undecided areas, migration triggers, drift, and `revisit` when an area's epoch has risen past the record's `reviewed_epoch` through a shift that wakes its pick), lists any recorded `watchlist` or `bake-off` pick in its own block (the pick itself is not a question; a missing reason or drift in that record still is), lists every `choice: outside-catalogue` record (an area the repo runs with tools the catalogue does not carry, with `using:` and `reason:`) in an `outside-catalogue` block, and lists the live `pointers` for every option detected, recorded or named by a migrate question; `--all-pointers` lists every option a question names. A checklist area (`stack/secrets`, `verification/security`, `verification/verification`, `delivery/ci_gate`) records `choices: [...]`; an advisory `recheck due:` block lists a watchlist, bake-off or outside-catalogue pick whose `reviewed_on` is over 182 days old, never counted as a question; `--rethink` adds a block of every reasoned record beside the area's adopted options; an undecided question shows what the scan already detected for it, including a framework the catalogue does not cover yet (`next (outside catalogue)`); while questions or rechecks remain, the report ends with a `mechanic:` line naming the installed mechanic skill; a folder with no `eng.config.yml` gets a note naming the nearest one in a parent folder, up to the git root (a `.git` entry, checked by name). A `pstack:` line counts PStack's six core skills in this machine's user skill folders under `HOME` (names and root labels only; plugin installs are not checked; it never raises a question). `--json` prints one compact `{nearest_config, machine, facts, questions, watchlist, bake_off, outside_catalogue, pointers, recheck_due}` document, plus `rethink` with `--rethink`. It runs no check or command, asks git and the network nothing, reads config and manifest files only, and writes nothing |
| `eng catalogue [domain\|area\|domain/area ...] [--json\|--summary]`, `eng catalogue <domain>/<area>/<option> [--json]`, `eng catalogue --failures [--json]` | print the 3-domain graph: every area's question and each option's id, state, when, why, how contract (where the option has a how) and live pointers. Name one or more domains or areas to narrow it, for example `eng catalogue stack/data stack/auth verification/errors`. Overlapping selections appear once. Name one option in full, for example `eng catalogue verification/verification/e2e-runner`, to print only that option's fields: its state, name, area question, when, why, how (guide, contract, each trap and verified_on), migrate_when, pointers and recheck_when, as far as it has them (`--json`: `{version, domain, area, option}`). `--summary` prints one line per option, `<domain>/<area>/<id> [<state>] — <when>`. `--json` prints the same graph as one document; `--json` and `--summary` are exclusive. `--failures` prints the failure-mode registry, [standard/failure-modes.yml](standard/failure-modes.yml): each way coding agents degrade a repo, the sensor that catches it, the prose guide until one exists, the options that cover it, its sources and `verified_on` (`--json`: `{version, failure_modes}`); it refuses `--summary` and any target. It reads the bundled `standard/*.yml` and nothing in the repo |
