# Living with eng-standard: install, scan, catalogue

This is the one guide to eng-standard in a repo. The package ships this file, so an agent finds it in the installed
eng-standard (`docs/lifecycle.md`) or at
https://github.com/Slaytek-Systems/eng-standard-releases/blob/main/docs/lifecycle.md.

## Where things live

| You need | Read |
|---|---|
| Every `eng` command | `eng --help`, then the [README](../README.md) table. There are two: `scan` and `catalogue`. `eng <command> --help` (or `-h`) prints one command's usage and runs nothing. `eng --version` (or `-V`) prints the release that runs, `X.Y.Z` |
| What changed between versions | [CHANGELOG.md](../CHANGELOG.md), also shipped in the package |
| Every setting | `eng.config.yml`, the repo's decisions record |

## Install

eng is a machine tool, not a dependency of the repo (Matt, 27 Nov 2026). Each machine that runs it (a development server, a CI
runner, a sandbox image) installs eng-standard once, from a release: through `gh` with a login, a token, or, for a
public repo, no credentials at all. Every machine runs the newest release it has (always-latest, Matt, 10 Dec 2026): eng is an
advisory scanner and a live catalogue, so an older release only gives an older catalogue. A repo pins nothing.
`eng.config.yml` records the repo's decisions; an `eng.version` in it is informational at most (a legacy pin or a
last-reviewed marker), and no `eng.version`, `eng.min_version` or `.eng/lock.json` changes which release runs.

- Once a repo removes any legacy `@slayteksystems/eng-standard` dependency, app installs (`npm ci`, Docker, Railway builds) never fetch eng-standard.
- Never `npx eng` or `bunx eng`: the npm registry and the npx cache hold an unrelated package named `eng`.

Install the launcher once per machine with `machine/install.sh`. It puts `eng` and `eng-machine-install` into
`~/.local/bin`, or the folder `--bin DIR` names, then runs `eng-machine-install latest` (or the `X.Y.Z` you give it).
Run from a checkout or an unpacked Release, it copies the two scripts beside it. Run on its own, it reads both from
`main` through the API: with `gh` when it is logged in, else with a token in `GH_TOKEN` or `GITHUB_TOKEN`. With
neither, it reads a public repo without credentials (GitHub answers 404 for a private one, and the line says how to
read it) and reads nothing from `main`: it takes both scripts out of the release it installs, the newest v0.x.y or the
`X.Y.Z` you give it, after checking `eng-standard-X.Y.Z.tar.gz` against its `.sha256`. For `latest` it then runs
`eng-machine-install latest X.Y.Z`: latest, with the release it already checked, so the tags are read once and the
older releases are still removed. A token also lifts GitHub's
lower limit on requests without one. Save the script, read it, then run it. Never pipe
a URL into a shell:

```sh
# gh logged in (gh auth login), or GH_TOKEN set, which gh reads too:
gh api -H 'Accept: application/vnd.github.raw' \
  'repos/Slaytek-Systems/eng-standard-releases/contents/machine/install.sh?ref=main' > install-eng.sh
# or a token and no gh (the header goes through stdin, so the token is in no command line):
printf 'Authorization: Bearer %s\n' "${GH_TOKEN:-$GITHUB_TOKEN}" | curl -fsS -H @- -H 'Accept: application/vnd.github.raw' \
  -o install-eng.sh 'https://api.github.com/repos/Slaytek-Systems/eng-standard-releases/contents/machine/install.sh?ref=main'
# or, for a public repo, no credentials:
curl -fsS -H 'Accept: application/vnd.github.raw' \
  -o install-eng.sh 'https://api.github.com/repos/Slaytek-Systems/eng-standard-releases/contents/machine/install.sh?ref=main'
less install-eng.sh && sh install-eng.sh            # or: sh install-eng.sh --bin DIR X.Y.Z
export PATH="$HOME/.local/bin:$PATH"   # and the same line in the shell profile, or the runner's or image's PATH
```

From a checkout, `sh machine/install.sh` does the same. The folder must be on PATH ahead of anything else named `eng`;
check with `command -v eng`.

`eng-machine-install latest` (the default with no argument: the newest v0.x.y tag), or `eng-machine-install X.Y.Z`, downloads the tag's GitHub Release asset
`eng-standard-X.Y.Z.tar.gz` and its `.sha256`, through `gh release download` when gh is logged in, otherwise with
`GH_TOKEN` or `GITHUB_TOKEN` against the REST API's asset endpoint, otherwise that endpoint with no credentials, which
reads only a public repo: it reads the repo first, so a private one fails with one line saying how to read it. It never
uses the browser download URL, which returns 404 for a private repo, and never prints the token. It checks the checksum before it unpacks anything, checks
the version in `package.json`, runs `npm ci --omit=dev --ignore-scripts`, and moves the result into the cache with one
rename. An exact `X.Y.Z` already installed uses the cache; `latest` checks the tags first, and `latest X.Y.Z` (from
install.sh) takes `X.Y.Z` as the newest without reading them. Both installers refuse a folder named with a `..` after a
folder that does not exist yet, or through a symlink that points nowhere, and check the folder again once it exists. A checksum that does not match fails with one line
and installs nothing. From v0.24.6 on, the assets go up just after the tag, so a Release or asset that is missing fails
with one line saying to retry shortly, and installs nothing. Only a tag before v0.24.6, which has no Release asset, is
cloned through gh instead. `latest` is always the newest v0.x.y tag; a 1.x version is refused, because the 1.x line is
withdrawn (Matt's decision, 2 Dec 2026).

From v0.36.0, `latest` keeps one clean install: once the newest release is in place, it removes every older 0.x
release folder from the cache, and says how many. It leaves a newer release another install published meanwhile,
`update-check.json`, a 1.x folder, a symlink, a file, and another install's staging folder alone. On Linux it also tries
to keep a release a running eng still uses, and says so; a `latest` after every eng using it exits removes it. This is best
effort: a command that loses its release fails, and running it again works. An exact `X.Y.Z` installs beside the others
and removes nothing; it is for debugging, and the launcher still runs the newest.

From v0.49.0, every install also keeps `current`, a relative symlink in the cache
(`~/.local/lib/eng-standard/current`, or `$ENG_MACHINE_ROOT/current`), pointing at the newest installed 0.x release:
the same one the launcher runs, so the prune, which removes only older releases, never removes its target. It moves
before the prune, with one rename of a new link, so a path through it never goes missing; an exact `X.Y.Z` older than
an installed release leaves it alone; and a rerun of an install already in place creates it on a machine that
predates it. One install at a time publishes its release, re-checks it, updates `current` and prunes, under a lock
folder in the cache (`.install.lock`); another install says once that it is waiting, waits up to two minutes, then
stops naming it, and a lock a killed install left is removed by hand. The prune also keeps the folder `current`
resolves to, and any folder holding it, and the launcher
reads the cache through the same physical path, so both name the same release. A
file or folder named `current` is never replaced: the install stops with one line saying to move it aside. The
launcher does not use `current`; it is the stable path for anything outside eng, such as a skill link. An
`eng-machine-install` from before v0.49.0 keeps no `current`: run `machine/install.sh` once to replace it.

An `eng-machine-install` from before v0.36.0 neither removes old releases nor takes `latest` by default. Run
`machine/install.sh` once (see above) to replace it, then `eng-machine-install latest`.

From v0.34.0, the installer refreshes an existing stock launcher from the verified release with one rename. It looks
beside the installed `eng-machine-install`, or in `~/.local/bin` when using the default cache. Installing an older
release leaves a newer launcher in place. If the installed installer predates v0.34.0, run `machine/install.sh` once to pick up
the new installer.

### Linking the mechanic skill

Neither `machine/install.sh` nor `eng-machine-install` creates, edits or links anything in an agent harness folder
(`~/.agents`, `~/.claude`, `~/.codex`, `~/.cursor`, `~/.gemini`, `~/.config/opencode`, `~/.pi`); which skills a
harness loads is the user's call. Both refuse, before writing anything, a `--bin` or release folder that resolves inside
one, through a symlink or `..` included, or through a harness folder that is itself a link; `install.sh` checks the
release folder too, before it writes `--bin`. A launcher that sits in one is never refreshed. An agent can read
the skill without any link: while questions remain, `eng scan` ends with a `mechanic:` line naming the installed
`SKILL.md`. To invoke it by name, link the folder through `current`, never a numbered release, which `latest` removes:

```sh
mkdir -p ~/.agents/skills ~/.claude/skills
ln -s ~/.local/lib/eng-standard/current/skills/eng-mechanic ~/.agents/skills/eng-mechanic   # the source of truth
ln -s ~/.agents/skills/eng-mechanic ~/.claude/skills/eng-mechanic                         # Claude Code
```

Codex reads user skills from `$HOME/.agents/skills` (https://developers.openai.com/codex/skills), and Claude Code
reads personal skills from `~/.claude/skills/<name>/SKILL.md` (https://code.claude.com/docs/en/skills). Both follow a
symlinked skill folder (checked 14 Dec 2026). For any other harness, its own docs say where it reads user skills.

### The machine launcher

`machine/eng` is the `eng` a machine puts on PATH. Releases live in `~/.local/lib/eng-standard/X.Y.Z`, or
`$ENG_MACHINE_ROOT/X.Y.Z`. It runs:

1. inside eng-standard itself (from the working directory up to the git top level, never past `$HOME`), that
   checkout's `bin/eng.mjs`. When that checkout is older than the newest installed release, one line on stderr says so,
   `eng --version` included; `ENG_NO_UPDATE_NOTIFIER=1` and `CI=true` turn it off, and nothing else changes;
2. everywhere else, the newest installed 0.x release, ordered by semver (0.29.10 is newer than 0.29.9). An installed
   1.x release never runs, because the 1.x line is withdrawn (Matt's decision, 2 Dec
   2026).

It reads no `eng.config.yml`, `.eng/lock.json` or `node_modules/@slayteksystems/eng-standard` copy, and refuses on none
of them. With no 0.x release installed, it fails with one line: install the latest with `eng-machine-install latest`,
then run eng again. The `scan` and `catalogue` commands start at v0.30.0; on an older newest release, they fail with
one line naming `eng-machine-install latest`. So does `sync --check` on a release before v0.14, which has no check
mode and would write files instead.

The launcher never installs or updates anything, on a development server, in CI, on Boat or anywhere else. The machine's owner keeps
it current by running `eng-machine-install latest` after a release, by hand or from the machine's own provisioning.

It does tell you when a newer release exists. Whenever its cached answer is missing or over a day old, the launcher
reads the release tags in a detached, silent background child, using the same `gh` or `GH_TOKEN`/`GITHUB_TOKEN` auth as `eng-machine-install`, and writes the
newest v0.x.y to `$ENG_MACHINE_ROOT/update-check.json`. Later runs print one line to stderr when that release is newer
than the one the launcher picked, naming `eng-machine-install latest`. `eng scan` itself stays offline. `CI=true` or `ENG_NO_UPDATE_NOTIFIER=1` turns the notice and the check off.

## The decisions record

The five domain graphs in `standard/` ship with eng. A repo records its own choice under the bare area key
`decisions.<area>` in `eng.config.yml`:

```yaml
decisions:
  package_manager:
    choice: pnpm-viteplus
    reason: "one lockfile across the workspace; catalogs keep versions aligned"
  hosting:
    choice: railway
    reason: "the team already runs every service here"
    reviewed_epoch: 1
    reviewed_on: 2026-12-11
  mobile:
    choice: not-applicable
    reason: "the product has no mobile app"
  static_analysis:
    choice: outside-catalogue
    using: "direct oxlint + oxfmt + fallow + tsc 7"
    reason: "no Vite+ yet; reconsider when the app moves to Vite+"
```

`choice` is an option ID from that area's graph, `not-applicable` or `outside-catalogue`. Record `not-applicable` with a
non-empty reason when an area does not apply. A reasoned record stays silent unless the files contradict it. A choice
with no reason still asks, except `outside-catalogue`, which is drift without its `using` or `reason`.

Record `outside-catalogue` when the repo uses something in an area that is not a catalogue option, rather than
stretching an option that shares only some of its tools. It needs a non-empty `using` (what the repo runs) and a
non-empty `reason` (why it stays outside, or when to reconsider); a blank or missing one is drift. What the files show
never contradicts it, even a detected catalogue option. Scan lists every such record in an `outside-catalogue` block, so
it stays visible.

A checklist area, marked `multi: true` in its domain graph (today `stack/secrets`, `stack/agent_surface`, `verification/codebase`, `verification/verification`, `delivery/ci_gate` and every `security` and `design` area),
records every option the repo runs as a list, with one reason:

```yaml
decisions:
  supply_chain:
    choices: [install-firewall, osv-scanner]
    reason: "installs go through the firewall; the platform scans every PR"
```

A single `choice:` still works there, and so do `choice: not-applicable` and `choice: outside-catalogue`. Every id in `choices` is checked like a
`choice`: one that is not in the graph or is rejected is drift, and an experimental or superseded id is listed in its
own block. `not-applicable` and `outside-catalogue` never go in the list, an id is listed once, and a record holds `choice` or `choices`, not
both. Any other area takes one option, so `choices` there is drift that asks for `choice: <id>`. A checklist record is
drift when the files show an option it does not list.

**Review stamps.** A record can carry `reviewed_epoch`, the area epoch it was last weighed against (a whole number of 1
or more; absent means 1), and `reviewed_on`, the `YYYY-MM-DD` date of that review. The mechanic stamps every record it
writes or confirms. A malformed stamp is drift, and so is a `reviewed_epoch` above the area's epoch in the installed
eng, with a note to update eng (see Install) or fix the record. A future `reviewed_on` is not drift: telling would need
the clock.

An old 0.x record gets one `legacy/record` drift question. It lists the old top-level keys and `stack.defaults` keys,
with current decision IDs where known. Move each choice to `decisions.<area>` with a reason, or remove obsolete keys.
Three 0.x ids changed: the area
`runners` is now `ci_runners`, the `package_manager` tool `pnpm` is now `pnpm-viteplus`, and the `release_cutting` tool
`changesets` is now `changesets-semver`. Every other 0.x area and tool id is the same. A `decisions.<area>` key that is
not an area in the graph is a drift question that names it, and a recorded choice that uses one of the old option ids is
a drift question that names the new one.

## Scanning a repo: eng scan

`eng scan` reads the working directory and prints three blocks.

**Facts** are deterministic signals, read from config, manifest and lockfiles; as plain text, with no GitHub Actions PR
workflow, the shell, JS/TS, Python and Ruby scripts in `scripts/` and `bin/`, only to find one that posts a commit
status (never a dotfile, a name that speaks of secrets such as `credentials.sh` or `loadAPIKeys.ts`, or any other
file); and the PEP 723 header of a non-hidden `.py` file at the root or in `scripts/`, `bin/` or `tools/`:

| Block | Holds |
|---|---|
| `repo` | whether `eng.config.yml` exists, its `eng.version` if any (`eng_version_pin`, informational: it selects no release), `git` (below), and the workspace shape from `package.json` workspaces, `pnpm-workspace.yaml`, and `apps/` and `packages/` folders, with its one-level `members` (`<dir>/*` and exact paths only) |
| `stack` | the package manager from `packageManager` and which lockfile exists, runtimes from `engines` and `Cargo.toml`, dependency names (root and member, without member package names), infra files (`drizzle.config.*`, `convex/`, `railway.*`, `wrangler.*`, `Dockerfile` and the like, as `<member>/<name>` inside a member), `html_entries` (an `index.html` in the root or `public/`, by name only), `secrets` markers (`.env.schema`, `.infisical.yaml` or `.infisical.json`, `doppler.yaml`, `.sops.yaml` or `.sops.yml` with ` (age)` when a creation rule names an age recipient, `<where>: varlock`, `varlock proxy` or `op run --environment` from a package script or a workflow `run` step, and `<workflow>: id-token write + <action>` for a job that grants `id-token: write` and runs a recognised federation step), `env_files` (`.env`, `.env.local`, `.env.<stage>`, `.env.keys`, by name only: never opened, symlinks skipped, `.env.schema`, `.env.example`, `.env.sample` and `.env.template` excluded; presence only, since eng runs no git and cannot tell a tracked file from an ignored one, so they raise no question), and declared script names |
| `verification` | the `tsconfig.json` strict flag folded with `tsconfig.base.json` when the root is unknown or absent, with each member's `tsconfig.json` and each real top-level `web/`, `convex/`, `app/`, `server/` or `api/` folder's `tsconfig*.json` files (false wins, true only when every stated file says true), static tools present by config file or dependency, test and e2e config files (member and folder ones as `<dir>/<file>`, plus a root `tools/e2e/`), `e2e_runner` evidence for the e2e runner (any `@e2e-dev/*` package, or the registry `e2e` package beside a runnable `e2e.config.*` (`.ts`, `.mts`, `.cts`, `.js`, `.mjs`, `.cjs`) or a `.e2e/` folder in the same package: each folder searched (the root, each member, the `verification/` folders and the top-level runtime folders) belongs to the deepest member that is it or holds it, else the root; a member that declares no `e2e` of its own uses the root's declaration; only a registry spec counts, a version, range or tag, or an `npm:` alias to the same name, never a path, tarball, URL, git or local spec, or a plain range on a name a workspace member carries; never a bare `e2e`), `.tla` files, `AGENTS.md` line count, `CLAUDE.md` (a regular file, or a symlink to one beside it), the skill folders found (`skills/`, `.agents/skills/`, `.codex/skills/`, `.claude/skills/`, `.pi/skills/`), and `ratchet_files`: suppression or baseline files at their tools' default paths in the root or a member (`eslint-suppressions.json`, `oxlint-suppressions.json`, `.betterer.results`, `.basedpyright/baseline.json`, `ty-baseline.json`), and the root file ty's own config names as its `baseline` (a `ty.toml`, else `pyproject.toml` `[tool.ty]`), printed as `ratchet baselines` |
| `delivery` | each `.github/workflows/*` file with its `runs-on` values, sorted `on` triggers and whether a trigger filters on `tags:` (`tag_trigger` when any does), a `pr_gate` that is true for a pull request, pull request target or merge group trigger, `.buildkite/`, release tooling (`changesets`, `release-please` and `semantic-release`, each by its own files or package), and the `eng.config.yml` record |

**Where the checkout sits.** `repo.git` is `{branch, detached, head, trunk, trunk_head, matches_trunk}`, read from ref
files only: `.git/HEAD` in a real `.git` folder (a linked `.git` is not followed), or, in a linked worktree, the HEAD in
the folder its `.git` file names, trusted only when that folder sits in `<common>/worktrees/` and its `gitdir` file
points back at this checkout (a submodule's `.git` file reads as no checkout), then `refs/remotes/origin/HEAD`,
`origin/main` or `origin/master` as a loose ref or a `packed-refs` line, each read through real folders only. It runs no git command and fetches nothing, so the remote refs are as fresh as the last fetch.
A ref name with an empty, `.` or `..` part or an unexpected character is never opened. The report prints a `git:` line,
and a warning when HEAD differs from the trunk ref; with no `.git`, `git` is null and the line is left out.

**Questions** are generated by checking those facts and the record against the graphs. Each carries the area's question
text, its domain and area id, the kind, and the option ids with their states:

| Kind | Fires when |
|---|---|
| `undecided` | an area has no recorded choice, or a record other than `outside-catalogue` has no reason. The scan skips `database` when `decisions.data.choice` is `convex`. `release_cutting` is optional: only release tooling, a tag trigger, a workflow named for a release or publish, or one that creates a GitHub Release asks it, never a package manifest alone. |
| `migrate` | a file states an option the standard rejects, and the area has no recorded choice with a reason. A superseded option never raises it |
| `drift` | the recorded choice contradicts an option a file states in the same area, the option is rejected or not in the graph, the `decisions` key is not an area, the record has the old 0.x shape, an `outside-catalogue` record lacks a non-empty `using` or `reason`, sits inside `choices`, or also states `choices`, or a review stamp is malformed or ahead of the installed eng |
| `revisit` | a reasoned record with no drift sits on an area whose epoch is above its `reviewed_epoch` (absent = 1), and a shift since then wakes one of its ids. It names the shifts and points at every option in the area, like `migrate`. It compares two whole numbers, so it never reads the clock; it joins the `questions:` count line only when one is raised |

The silence rule: a recorded choice with a non-empty reason raises nothing but drift and revisit.
Each `undecided` question carries `matched`: true when the files already show one of the area's options. When any
does, the report prints those first under `undecided, files already show an option (N): confirm in the code, then
record`, and the rest under `undecided, nothing detected (N):`, or `undecided, no option matched (file hints) (N):`
when one of them prints file hints; with none, it prints one `undecided:` block as before.

**One call for a review: `eng scan --context`.** It prints the same facts and questions, and adds what a reviewer picks
from: under each undecided area, every default option that fits the repo's languages with its `when`, each option the
files already show, and the proven ones by id. The leverage leads print in full (or a count of 0), and where any tool the files or the record show has
traps, a `traps:` line holds the command that prints them, `eng catalogue --traps --here`. Pointers are left out, one `--guide`
call away. `outside-catalogue:` names its areas on one line, and prints a record's reason only once its review is due;
plain `eng scan` prints every reason. It stays under 20 KiB on every eval fixture (`test/context.test.mjs`), and it grows with the repo, not the
catalogue. `--json` prints it as one document. It is exclusive with `--all-pointers` and `--rethink`.

**What changed: `eng scan --since <file>`.** Save `eng scan --context --json > <file>`, outside the repo or in an ignored
folder, and the next `eng scan --since <file>` prints only what was added (`+`), changed (`~`, with the old line) or
removed (`-`): advisories, questions, standing picks, rechecks, traps, leads and the repo facts. `eng` stores nothing and
only reads the file. A day count, the commit HEAD is at and a reworded option are no change. A note says when the file
came from another folder or another `eng` release, whose catalogue may explain a change. `--json` prints
`{version, since, root, eng, changes: [{section, change, text, was}]}`. It is exclusive with `--all-pointers`, `--rethink` and
`--leverage`, and a file it cannot compare is a usage error, exit 2.

**Languages.** An option can carry `applies_to`, a list of `js`, `python`, `rust`, `go` and `blood`. In a repo that shows
one or more of those and no JS toolchain, a question lists no option for a language the repo does not show. An area whose
every default and proven option is for such a language is not asked, until the files show the area or the record names it.
`language` is always asked. A repo with a JS toolchain, and an empty one, get every question and option as before; only
`--context` leaves the unfitting picks out of a JS repo. The supply-chain settings of pnpm and of Bun follow the package
manager instead: a Bun repo is offered only Bun's and a pnpm repo only pnpm's, while an npm or yarn repo sees pnpm's, the default. `.blood` files at the root show Blood, whose typed
`fails { E }` settles `verification/errors`: a `native:` block says so, and nothing is asked.

**0.63.0 reads.** These come from a fleet audit of the scan against real repos:

- eng is a machine tool kept on latest. `repo.eng_version_behind` counts the minor releases a pin trails this one by.
  The `repo:` line calls a pin informational and droppable, and stale at 10 or more behind. A script or workflow that
  still runs the retired `gate` subcommand, and a manifest that depends on `@slayteksystems/eng-standard`, are named on an
  `eng:` line. None of these raises a question.
- An `eng.config.yml` with top-level keys and none of them an eng-standard key (`eng`, `decisions`, `stack`, `project`,
  `shape`, or a pre-0.30 key) is another tool's file. `repo.foreign_config` names its keys, the `repo:` line says
  foreign, and no decision is read from it.
- An optional top-level `shape:` is `app` (the default), `static-site`, `cli-ops`, `library-plugin` or `docs`. A
  non-app shape quiets backend, data, database, system_of_record, business_logic, auth and email. `docs` also quiets
  boundaries, data_shape and errors. `library-plugin` also quiets web_ui, hosting, environments, observability and
  pre_prod_gates. `cli-ops` also quiets web_ui and hosting. A quiet area wakes again on a file hint or a record, as an
  optional area does. The shape is never inferred from files: with no `shape:` recorded the repo reads as `app` and
  is asked every question. A shape outside the list is drift on `record/shape`. File hints never wake `security/edge_and_abuse` or a `design` area
  in a `cli-ops`, `library-plugin` or `docs` repo.
- A catalogue shift can carry `applies_to: python`. It then wakes only a repo with a Python manifest, `uv.lock`, or
  `.py` files and no JS toolchain. A shift can also carry `settled_by: {package, at_least}`, where the package is one
  eng scan reads versions of (convex) and the threshold is a strict X.Y.Z. It wakes nothing once every project that
  declares the package (in dependencies, devDependencies or optionalDependencies) is settled: each version its
  lockfile resolves is at least that version, or with no lockfile entry, each declared spec's floor is. The root and
  each declared workspace member read the root lockfile (a leftover lockfile in a member's folder installs nothing);
  only a project outside the workspace reads its own. Members are the folders the
  root lockfile's package manager names (`pnpm-workspace.yaml` for `pnpm-lock.yaml`, else `workspaces`; with no
  such lockfile, a folder both name), by `apps/*` or `apps/**`, less any `!` exclusion. Where a pattern it cannot
  read leaves membership open, both the root lockfile and the folder's own specs must settle; the same holds where
  pnpm's own settings (`lockfile`, `lockfileDir`, `gitBranchLockfile`) may pass over the `pnpm-lock.yaml`. An `npm:` alias (`npm:@example/fork@2`) is another package and never settles; Yarn
  Berry's `convex@npm:^1.48.0` is convex, read by its `resolution`. An npm v1 lockfile is walked through its nested
  copies. `stack.versions.<package>.projects` lists each project folder read; its specs and resolved versions are never printed, since a spec may be a URL, a path or a tarball and carry a token.
- Python shows from a manifest, `uv.lock`, a PEP 723 `# /// script` header, or `.py` files up to three folders deep
  (`src/<package>/`, `tests/unit/`). Folders holding `test_*.py`, `*_test.py` or `conftest.py` count as a test suite.
  A hidden file never counts and is never opened. A script header's dependencies are listed, but only the manifests
  (`pyproject.toml`, `requirements.txt`) name an option, as in 0.62.1.
- `bun test` and `node --test` (with `--test` before the script, not passed to it) run as commands in a script or
  live workflow step are test configs, and an `e2e.config.*` in a nested `verification/` folder is an e2e config. The
  e2e runner itself is read as in 0.62.1: the root's `verification/`, the workspace members and the runtime folders.
- ESLint, Biome and fallow config that no `package.json` script or lint-staged entry runs as a command is
  `verification.static_unwired` and prints as `(config only, not run by a package script)`. The label is display only:
  the tool stays evidence and still names its option. A workflow step, Makefile, justfile, mise task, git hook or other
  script that runs the tool is not read, so check those before calling it no gate. `echo fallow` is not a run. A script that hands the tool to a program of the
  repo by name (`node scripts/fallow-ratchet.mjs`) or as an argument (`bun scripts/check.ts fallow`) counts as a run;
  the program itself is not read.
- Every rule that names an option, and every fact it reads, is as in 0.62.1 (a test pins the rules), so a 0.63.0
  signal never drifts a record. Two 0.73.1 rules name one only while its area is undecided: `osv-scanner` in a workflow,
  and `@modelcontextprotocol/server` beside an OAuth package for MCP. A package of a project the root does not install
  only adds a file hint (`packages/engine: better-auth`). These only wake an undecided area as file hints, and never rebut a recorded `not-applicable`: SvelteKit (`@sveltejs/kit` or a
  `svelte.config.*`) on `stack/web_ui`; Drizzle (`drizzle-orm` or a `drizzle.config.*`) on `stack/data`, since it drives
  Postgres, SQLite and MySQL; `@convex-dev/r2`, an R2 binding or an S3 client on `stack/object_storage`; an `apps/mobile/`
  or `apps/mobile-nitro/` folder, `expo` or a NitroUI package (`nitro-ui-renderer`, `nitro-ui-cli`, `nitro-ui-core`) on
  `stack/mobile`; a `src-tauri/` folder, `electron` or a Tauri package on `stack/desktop`; and an OpenTUI package
  (`@opentui/core`, `@opentui/react`, `@opentui/solid`) on `stack/terminal_ui`. An R2
  binding is an `r2_buckets` entry (a `[[r2_buckets]]` table, or an inline array on the root or an environment, never a
  `[vars]` value) with a nonempty `binding` name. A `gh release create --help` run, or one inside a here-document, is no
  release.
- `delivery.release_workflows` lists tag-triggered workflows named for a release or publish, and workflows that create
  a GitHub Release (Release Please with `skip-github-release: true` only opens version PRs, and creates none); each keeps an undecided `delivery/release_cutting` asked, but rebuts no `not-applicable`. With no GitHub Actions PR workflow,
  `delivery.other_gates` lists `.ci/checks.json`, `.buildkite/`, a pre-push hook file (found by name, never opened; a lefthook or pre-commit config is not read), simple-git-hooks, and a script that
  posts a commit status (reading statuses is not a gate), and the PR gate prints as
  `no GitHub Actions PR workflow (other gates: …)`.
A record with the 0.x shape and no decisions sets `delivery.record.baseline_pass`, and the report adds a `baseline pass:`
line: record what the repo runs, fix the Tier 1 safety floor, and leave Tier 2 rewrites as opt-in calls.
Cloudflare config and Pages Functions, or native app paths and dependencies, are evidence that an area applies. They
can contradict `not-applicable` without selecting a catalogue option. In JSON, `skills_dir` is true whenever
`skill_dirs` lists at least one directory, and `skill_dir_counts` maps each one to how many skills it holds: entries
that are, or link through in-repo links to, a folder with a `SKILL.md`. It is `null`, shown as `(not counted)`, for a
folder that does not resolve to a folder inside the repo. The count walks links with lstat and readlink only and
probes nothing outside the repo; the separate `(fragmented)` check resolves each skill link's real path.
The plain scan prints the same counts, as `skill dirs .agents/skills/ (12)`.

A file "states" an option only when it says so unambiguously, through a small explicit table in `lib/scan.mjs`: the
package manager from `packageManager`, or the lockfiles when they name one tool, `ci_runners` from literal `runs-on` labels (never an expression) and `.buildkite/`, `hosting`
from `railway.*` or `vercel.json`, `release_cutting` from `.changeset/` or `@changesets/cli`, `secrets` from the markers above (`varlock` also from the
`varlock` or `@varlock/*` packages, `infisical` also from `@infisical/sdk`, `dotenvx` from `@dotenvx/dotenvx`; a
`.sops.yaml` with no age recipient is evidence with its backend unknown), `data` `convex` from
`convex/` or `convex.json` (at the root or in a member) or the `convex` dependency, `auth` from the `@convex-dev/auth`, `better-auth`, `@convex-dev/better-auth`, `@clerk/*`,
`@workos-inc/authkit-*` or `@convex-dev/workos-authkit` packages, `billing` `autumn` from `autumn-js` or `autumn.config.ts` and `polar-mor` from `@polar-sh/*`,
`olap` `clickhouse` from `@clickhouse/client`, `@clickhouse/client-web` or `clickhouse`, or the Python `clickhouse-connect`
or `clickhouse-driver`, and `duckdb-motherduck` from `duckdb`, `@duckdb/node-api`, `@duckdb/duckdb-wasm` or
`@motherduck/wasm-client`, or the Python `duckdb`, and
`static_analysis` from fallow, ESLint or Biome config files or packages, `package_manager` `uv` from `uv.lock` in a repo
with no JS toolchain (no package manager, lockfile, `package.json` dependency or script, Node or Bun pin, or JS project
in a workspace member or top-level runtime folder; there `uv` is also the package manager fact), and
`language` `python-stdlib` from a non-web Python repo (below) whose `[project] dependencies`, Poetry main dependencies
and `requirements.txt` name nothing (a requirements option line such as `-r`, dynamic dependencies, `setup.py` or
`setup.cfg` leave that unknown, so nothing is detected). In a Python repo with no JS toolchain, `static_analysis`
`ruff-ty-shellcheck` comes from Ruff, ty and ShellCheck together (Ruff and ty from a `[tool.ruff]` or `[tool.ty]`
table or one below it, outside multiline strings, `ruff.toml`, `.ruff.toml`, `ty.toml`, or the `ruff` and `ty` Python
dependencies; ShellCheck from `.shellcheckrc`, `shellcheckrc` or `shellcheck-py`), and `verification`
`pytest-hypothesis` from the `pytest` and `hypothesis` Python dependencies. ty's `baseline` file, at the path ty's
config names (`ty.toml` when present, else `[tool.ty]`) or `ty-baseline.json`, is listed as a ratchet baseline.
`.ci/checks.json` names `ci_runners` `local-webhook-dag` while the record has no `ci_runners` entry (nor a 0.x
`runners` or pre-0.30 `stack.defaults` one), and when `decisions.ci_runners` names `local-webhook-dag` itself, so a
self-hosted probe workflow beside the conductor does not contradict that record. A 0.x `runners` or `stack.defaults`
record naming it gets no such exception: migrate it to `decisions.ci_runners` first. The check graph never contradicts
any other record, `not-applicable` included, since a workflow or a person can run the same file. A `stripe` dependency is billing evidence that
can contradict `not-applicable`, but names no option, because Autumn also runs over Stripe. No package names
`timescaledb`, which runs over plain Postgres drivers, and `@planetscale/database` is PlanetScale's Vitess/MySQL driver, so
it never detects `planetscale-postgres`. A
tool's presence alone states no policy: a dependency cannot show where business logic lives, and an ORM config cannot
show which database a repo runs, so neither raises a migrate or drift question. There is no fuzzy match.

**Experimental** and **superseded** entries are picks whose option state is `experimental` or `superseded`. An
experimental entry is a recorded choice, in `choice` or `choices`; a superseded entry is a recorded choice, or, in an area
with no reasoned record, an option the files show, and its note names the options in its `superseded_by`. The pick
itself is not a question and does not count in the questions total, so a repo that records an experimental option with
a reason can reach `questions: 0`; a missing reason or drift in that record still raises one. Each carries the domain,
area, choice, `source` (`recorded` or `detected`) and a note, and the report lists them under `experimental:` and
`superseded:`. A `default` or `proven` pick is settled and listed nowhere.

An `undecided` question carries what the scan already detected for its area, as `detected` in JSON (`options` the files
state, `files` that show the area applies) and inline on its line, such as `detected: github-hosted` or
`files: functions/`. A framework the catalogue has no option for yet (Next.js, Nuxt, Remix, Express, Fastify, Hono,
Django, FastAPI, Rails, LangChain; one table in `lib/scan.mjs`, read from `package.json` dependencies, Python dependencies and
`Gemfile` gems) shows as `detected: next (outside catalogue)` and `outside_catalogue` in JSON. It never raises a
question of its own or blocks the scan: it rebuts a recorded `not-applicable`, and in an `optional` area, such as LangChain
in `stack/ai_llm`, it is the evidence that wakes the area's `undecided` question.

**Non-web Python repos.** A repo with `pyproject.toml` or `requirements.txt`, no JS toolchain (as above), and no
Python web framework, ASGI or WSGI server or app toolkit (Django, FastAPI, Flask, Starlette, Gunicorn, Uvicorn,
Streamlit and others; one list in `lib/scan.mjs`) in any dependency list is a Python CLI, automation or operations
repo, provided its runtime dependencies are known (an include, dynamic dependencies, `setup.py` or `setup.cfg` could
hide a framework, so such a repo keeps its questions). Its `web_ui`, `data`, `database`, `backend`, `hosting`, `auth` and `email` questions stay silent, as
an optional area's do, until the files show one of those areas or the record names it.

**Advisories.** The `advisories:` block comes first, before the questions, because it is the one part of the report that
can be urgent. It compares the published advisories the catalogue lists (an option's `advisories:` rows) with the
versions the repo's lockfiles resolve, and prints one line per affected install: the package, the resolved version, the
lockfile that says so (with its project folder), the advisory id, its severity, the version that fixes it, and the
condition under which a repo is exposed. Read the condition before acting: an affected version is not always an exposed
repo. It is not a question, it is not counted in `questions:`, and it never changes the exit code. With nothing to say
`eng scan` prints no block, while `--context` always prints the line, `0 affected` included. The line says it is a
curated subset: run osv-scanner for every CVE in a lockfile. `--json` carries the same data as `advisories`: `affected` (`package`, `version`, `where`, `source`,
`fixed`, `id`, `severity`, `condition`, `option`) and `could_not_tell` (`package`, `where`, and `why`: `pnpm-settings` where
pnpm's settings are the reason, `no-exact-version` where a pnpm or Bun is declared by a range or a tag).

- It reads the root lockfile and that of any project up to three folders down that has one of its own, direct and
  indirect installs alike. Dotfolders and dependency, build, test, fixture and example folders are skipped, and a
  workspace member installs from the root lockfile, so a leftover one in its folder is not read. Where the root's
  lockfile does not show that it installs the member (an empty `yarn.lock`, a binary `bun.lockb`, a `package-lock.json`
  that does not list it), the member's own is read too, and its affected versions are listed. pnpm and Bun
  themselves are read from an exact `packageManager` or `devEngines.packageManager` version, not from a CI or image pin.
- An alias counts as the package it installs. A workspace member is read from the lockfile that installs it: the root
  one, or its own where the root has none or is a pnpm lockfile that does not list the member. A lockfile inside another
  nested project is not read.
- npm reads `npm-shrinkwrap.json` in place of `package-lock.json`. One that lists no package, or does not parse, makes npm
  resolve afresh, so `package-lock.json` then settles nothing, though an affected version in it is still listed.
- `could not tell` means no lockfile settles which published version a project installs: it has none, a binary
  `bun.lockb`, a file, git or direct tarball source (which may hold patched code under the same version), a lockfile
  that does not list the project, or a `pnpm-lock.yaml` pnpm may not install from: `lockfile: false`, a `lockfileDir`
  elsewhere, or `gitBranchLockfile` with a branch lockfile beside it, set in `pnpm-workspace.yaml` or `.npmrc` (which also
  counts `package-lock=false`). An affected version such a lockfile gives is still listed. An `.npmrc` is opened only for
  these settings, where a `pnpm-lock.yaml` is in the folder or in one under the scanned root, and nothing in it is
  printed. pnpm 11 and later ignore them in `.npmrc`; the scan does not tell pnpm releases apart, so it still says it
  cannot tell. The scan never guesses from the declared range, and never prints that spec.
- It is offline and knows only the advisories in the catalogue it shipped with, so no block does not mean no
  advisories. An installed older release knows fewer: keep eng on latest, and run a scanner such as
  `security/supply_chain/osv-scanner` in CI.

**`--leverage`** adds a `leverage:` block at the end (and `leverage` in JSON): leads on slow CI and on upgrades, to check
against CI run history, never changes to make automatically. Without the flag, a repo with at least one lead gets one
line, `leverage: N workflow leads, M upgrade gains (run eng scan --leverage)`, and a repo with none gets nothing. A lead
is never a question or drift and never changes the exit code.

- **Workflow leads** come from the workflow files alone. Each names the file and jobs and says what was seen, not what it
  costs: `shards` (a PR job with a literal shard matrix or a `--shard` command), `no-cancel` (a PR workflow whose jobs
  no `cancel-in-progress` covers, leaving out a merge queue and anything that releases, publishes or deploys),
  `double-trigger` (`pull_request` beside a `push` with no branch, tag or path filter), `no-timeout` (jobs with no
  `timeout-minutes`, where GitHub's default is 360 minutes), `repeated-install` (two or more jobs of a PR workflow that
  install the same folder's dependencies, which separate runners may need) and `two-linters` (PR workflows that run both
  eslint and oxlint in one folder, directly or through its package scripts). A job or step under a literal `if: false`,
  an expression, and a file that does not parse raise nothing. A script or composite action is not opened.
- **Upgrade gains** compare the catalogue's `gains:` rows with what the lockfiles resolve. Only a package a project
  declares itself counts, or an exact `packageManager` (or `devEngines.packageManager`) version. One entry per package lists the versions behind,
  their folders and each row above them, oldest first. `since` is where a gain arrived, not a version to install:
  upgrade to the latest stable release. A version the lockfile does not settle or a file or git source prints nothing, and in a
  folder with lockfiles of two package managers only an exact `packageManager` version counts.
- In JSON, `leverage` is `{workflow_leads: [{kind, where: [{workflow, jobs}], seen}], gains: [{package, installed:
  [{version, where}], rows: [{since, gain, source, option}]}]}`.

**Recheck due** is advisory. A recorded `experimental`, `superseded` or `outside-catalogue` pick whose `reviewed_on` is more
than 182 days before today is listed under `recheck due:` with its `recheck_when`, and in `recheck_due` in JSON
(`{domain, area, choice, state, reviewed_on, due_on, days, recheck_when}`, `[]` when none). It never counts as a
question, so the questions stay the same on every day; a record with no `reviewed_on` never ages.

While any question or recheck remains, the human report ends with a `mechanic:` line naming the installed
`skills/eng-mechanic/SKILL.md`, so an agent that runs `eng scan` cold finds the playbook that answers the questions.
`--json` never carries it.

**`--rethink`** adds a `rethink:` block (and `rethink` in JSON) listing every reasoned record that raises no other
question, grouped `revisit`, `recheck due`, `standing` (an experimental, superseded or outside-catalogue pick not yet due, or
never reviewed), `not-applicable` and `settled` (default or proven). Revisit, recheck-due and standing entries carry the
area's other default options (`default_now` in JSON) with their `when`, `why` and pointers. It changes no question and no exit code.

**Retired keys.** A record under a retired key is drift unless its answer carries over (below). 0.60.0 folded `verification/state_machines` and `verification/garbage_collection` into
`verification/codebase`, and moved `coderabbit-cli` from `verification/human_review` to `delivery/review_triage`. A record
under either retired key is drift that names `verification/codebase`, now a checklist. When the old record names
options, it says to list them in `decisions.codebase.choices` beside any pick already there (one list, replacing a
`choice:`), keep both reasons, then delete the old key; when it names none (`not-applicable`, say), it says to delete
the old key and answer `decisions.codebase` if it is still undecided; a `human_review` record of `coderabbit-cli` is
drift that says to record it under `decisions.review_triage`. 0.62.0 moved `tanstack-ai` from `stack/backend` to
`stack/ai_llm` and `psychoscript` to `stack/agent_sandboxes`, and a `backend` record of either is drift that names its
new area the same way. Neither crashes the scan or changes its exit code.
0.65.0 split `stack/native_terminal` into three optional areas: `stack/mobile`, `stack/desktop` and
`stack/terminal_ui`. A record under `native_terminal` is drift that names all three and the pick each old option
became: `electron-expo-effect-cli-opentui` is `expo-react-native`, `electron` and `opentui-effect-cli`, `rune` is
`desktop: rune`, and `effect-ui-native-opentui` is `mobile: effect-ui-native` and `terminal_ui: effect-ui-opentui`. It
says to record each for the surfaces the repo has and `not-applicable` for the rest, to skip an area already recorded
with a reason, and then to delete the old key. A `not-applicable` record carries over instead (below).
0.70.0 made security its own domain and split `verification/security` into `security/supply_chain`,
`security/edge_and_abuse`, `security/app_and_ci` and `security/agent_trust`. Every old option kept its id and has one new
area, so a reasoned record carries over, picks and all (below). An area the old record had no pick for is asked as any
undecided one is. A record that cannot carry over is drift that lists each pick under its new area.
`eng-config.schema.json` accepts a record that carries over and refuses any other under a retired key, as it refuses what the scan calls drift,
but describes where the key went, so an editor shows the move.

**Carried-over answers.** A retired or renamed key whose answer still says everything the current areas ask raises no
drift: the scan reads the answer where it belongs now, and a `carried over:` block at the end of the questions names each
such key, to tidy up when you next edit the file. `--json` lists them as `carried_over` (`key`, `answer`, `into`, and `still_asked` where it applies).

- **Renamed** (`runners`): the whole record moves when it is a valid answer to the new key and the new key has none.
- **Split** (`native_terminal`, `security`): `not-applicable` with a reason answers every new area that has no record of its own.
  A `security` pick moves to the one area that now holds it, with the record's reason and review stamps. Where the picks that reach an area are all experimental and it has a default
  that fits the repo, the area is still asked (`still_asked`): trying a tool never answered the default. A `native_terminal`
  pick does not carry over, since it named a bundle and never said which of its surfaces the repo has.
- **Folded** (`state_machines`, `garbage_collection`): each old key is quiet once the area it folded into is answered and
  already lists every option the old key held. Two `outside-catalogue` records may name different tools, so that drifts.
- **Dropped** (`install_shape`, 0.69.0): the standard no longer asks, so any record there is settled, whatever it says.
  `eng-config.schema.json` accepts it too. Delete the key when you next edit the file.

Anything else partial or ambiguous is still drift, as described above. A release that retires, splits, renames or drops an area
ships its carry-over map in `lib/scan.mjs`; `test/advisories.test.mjs` fails without it.

**Nearest config.** With no `eng.config.yml` in the working directory, `eng scan` looks in each parent folder up to the
git root, the first folder holding a `.git` entry (checked by name; git is never run). When one has it, the report starts
with a note naming it and `--json` sets `nearest_config` to its relative path, so a scan from `src/` never passes for
an empty repo. Otherwise `nearest_config` is null.

A scan from a subfolder of a git repo reads three things at the git root: the trunk, and, where the folder has none of its
own, the workflows and the skill folders. A `subfolder:` line says which, and `--json` gives `repo.git_root` and
`repo.from_git_root`. A folder with its own `eng.config.yml` takes only the trunk, so the repo's files never drift its
record. A `.git` that does not read as a checkout is not a repo.

**PStack and verification skills.** `verification/agent_workflow`, an optional area, adopts `pstack-verification-loop`. The `verification`
facts list the repo's own skills by folder name across its skill folders (`skills/`, `.agents/skills/`, `.claude/skills/`,
`.cursor/skills/` and the rest): `repo_verify_skills` (`verify-*`, `verification*`, `*-verification*`),
`repo_formal_verify_skills` (`formal-verify*`, `*formal-verification*`, `model-check` or `model-check-*`, `verify-<topic>-formal`) and `repo_pstack_skills` (PStack's own six,
vendored), each a folder holding a `SKILL.md`, plus `scheduled_verification`, the scheduled workflows that name a
`verify-*` skill or verification. Only skill-folder entries are listed; a link counts when one readlink hop lands on a
real folder inside the repo, checked by path before anything probes the target, and nothing is walked further. Formal
names win, and another `formal-*` name is not an ordinary verify skill. A scheduled workflow counts by its parsed jobs,
never a comment, and only from a real `.github/workflows` folder. Vendored PStack skills detect the option, and any of these rebut a recorded
`not-applicable`. Separately, `machine.pstack` says which of PStack's six core skills sit in this machine's user skill
folders: a stat of `~/.codex/skills`, `~/.claude/skills`, `~/.agents/skills` and `~/.cursor/skills` under `HOME`
(`found`, `missing`, `roots`, `all_found`), reported as skill names and those root labels, never a host path. A harness
plugin install, such as Claude Code's plugin cache, lives elsewhere and is not checked, so fewer than six means "not
in these folders", not "not installed". It feeds the `pstack:` line only and never raises a question, so a repo
gets the same questions on every machine.

**Security scanners.** `verification.security_tools` lists the workflows whose steps name a security scanner the
standard rejects in `uses:`, as `<workflow path>: <option id>`. Today that is `trivy`: the `aquasecurity/trivy-action`
or `aquasecurity/setup-trivy` action (any case), or `docker://` followed by `aquasec/trivy`, `docker.io/aquasec/trivy`,
`index.docker.io/aquasec/trivy`, `ghcr.io/aquasecurity/trivy` or `public.ecr.aws/aquasecurity/trivy` exactly as
written here, with any tag or digest. Other spellings of the same image are not matched. Only a step's `uses:` is read,
so a `trivy` command in a `run:` script is not detected. A match detects the option in `security/supply_chain`.

**Pointers** are the live upstream sources for every option the repo detects, records, or a `migrate` question names.
`--all-pointers` widens that to every option a question names, `undecided` ones included.

`--json` prints `{nearest_config, machine, facts, questions, experimental, superseded, outside_catalogue, pointers,
recheck_due, advisories, carried_over}` as one compact JSON document, plus `rethink` with `--rethink` and `leverage` with `--leverage`. A JSON consumer that switches on a
question's `kind` must handle `revisit`; each `outside_catalogue` entry is `{domain, area, using, reason}`. The human report prints a
short summary, the advisories, the questions grouped by kind, the experimental, superseded and outside-catalogue blocks when they
have entries, then the pointers. `eng scan` runs no check or command, runs no git command, asks the network
nothing, parses no source, and writes no file. It reads the repo through one reader that only stats, lists and reads,
and it reads only `package.json`, the lockfiles, `tsconfig.json`, `tsconfig.base.json`, `pnpm-workspace.yaml`, each member's
`package.json` and `tsconfig.json`, the `tsconfig*.json` files in each real top-level `web/`, `convex/`, `app/`,
`server/` or `api/` folder, `eng.config.yml`, `AGENTS.md`, `.github/workflows/*.yml` and `*.yaml`, and the git HEAD
and ref files above; every other file it checks by name.

## Option states and the Agent-First Scorecard

Every option has one of five states. A state is evidence from builds and production, never a measure of age or
popularity.

| State | Means | `--summary` | `eng scan` |
|---|---|---|---|
| `default` | The pick whenever its `when` matches the repo's measured shape | a full line | settled: silent once recorded with a reason |
| `proven` | A valid pick that carries no nag: it has run in production, and a repo on it stays there; pick it new when its `when` fits better than the default's | its id on the area's `proven:` line | settled, like a default |
| `experimental` | Under trial; picked only as a deliberate head-to-head, never where a default fits | left out | a recorded pick is listed under `experimental:` and ages into `recheck due:` |
| `superseded` | Cold archive: it was a pick, and the options in its `superseded_by` replace it. A repo on it keeps it until a trigger fires | left out | a recorded pick, or one the files show with no reasoned record, is listed under `superseded:` naming what replaced it; never `migrate` |
| `rejected` | Never pick it; where it exists, its removal is a call, citing its `why` and `migrate_when` | left out | shown by the files with no reasoned record: `migrate`; recorded: drift |

The load enforces the shape: `superseded_by` (option ids, each a default or proven option in the same area) on a
superseded option and on no other, `how` only on a default or proven option, `migrate_when` only on a rejected one, and
`covered_by` in the failure-mode registry naming only default or proven options.

**Why `--summary` prints default plus concise proven.** The summary is the first hop: what an agent reads before it
weighs any area. It holds what an agent may pick without a further argument. A default needs its `when` on the line,
since matching that `when` is the whole decision. A proven option needs only its id: an agent that finds a repo already
on one, or a lead who names one, learns it is a valid pick and moves on without a migration call. Everything else is
one drill-down away (`eng catalogue <domain>/<area>`, `--find`, `--summary --all`), so a trial or an archive costs
nothing on the first read. `test/scan.test.mjs` keeps `--summary` and `--areas` under 20 KiB each.

**Why `how:` exists.** Memory is stale for tools, so an option an agent is told to build carries what memory gets
wrong: a one-line contract, version-anchored traps found with the docs open, an optional upstream guide, and the day
they were checked. Only default and proven options carry it, since those are the ones agents build; an experimental
option changes faster than traps can be kept true, and a superseded or rejected one should not be built at all. A `how`
holds real traps or it is left off; boilerplate is never a `how`.

**The noise firewall.** A state decides what an option may put in front of an agent. Only default and proven options
reach the first hop. Experimental and superseded picks are listed in their own blocks and never counted as questions;
only a rejected option raises `migrate`. A new experimental option never raises an area's epoch, and a superseded one
never forces a migration, so a trial or an archive adds no question to a repo that does not run it.

**Direction labels.** A default nobody at Slaytek runs in production yet says so: its `signal.source` ends with a
sentence that starts `Direction:` and gives the date it was checked. `--json` prints `signal`; the text views do not.

**The Agent-First Scorecard.** An option is scored on four axes, each with evidence named in its `signal`:

1. **Mechanical walls.** Its failure modes can be caught by a check that fails (types, a lint rule, a schema, a test),
   not only by prose an agent may skip.
2. **Agent loop speed and signal.** Its local loop is fast and deterministic, and its errors name one cause an agent
   can act on (a file and line, a failing contract). Its docs are current and machine-readable where upstream offers
   it (an `llms.txt`).
3. **Frontier production proof.** It runs in production at its current major version, in our builds or in a primary
   source that says so.
4. **Zero load-bearing ecosystem loss.** Taking it drops no library, platform feature or integration a repo relies on.

**Promotion and demotion.**

- `experimental` to `proven`: it passes all four axes, with a production run behind axis 3.
- `proven` to `default`: it passes all four, and its `when` is the best fit for that shape. Two defaults in one
  single-pick area need `when` lines that do not overlap.
- `default` to `proven`: another option now fits its `when` better. A repo on it needs no migration.
- `default` or `proven` to `superseded`: a replacement passes the scorecard and covers its `when`; `superseded_by`
  names it, and a repo on it is kept, not migrated.
- Any state to `rejected`: it fails axis 1 or 4 in a way that does harm. It gains a `migrate_when`.
- Epochs (see Paradigm shifts): a move of a default to `superseded` raises one. A move between `default` and `proven`
  never does, since both are settled; nor does a promotion over experimental or superseded picks, which their blocks
  and `recheck due:` already keep in view; nor a move to `rejected` alone, since a recorded rejected pick is already
  drift and one the files show is already `migrate`.

## Reading the graph: eng catalogue

`eng catalogue` prints all five domains, or one domain (`stack`, `verification`, `delivery`, `security`, `design`), or one area, bare or as `domain/area`. Each area
shows its question; each option shows its id, state, `when`, `why` and pointers. `--json` prints the same graph as one
document. An unknown domain or area is a usage error that lists both, and exits 2. Start from `eng scan --context`, which
holds the picks that fit the repo, then pull `--traps` and `--guide` for the options in play. `--areas`, `--find` and
`--summary` browse the whole catalogue.

- **`--areas`** prints one line per area under a line per domain,
  `<domain>/<area> — <question> (<n> default, <n> proven, <n> experimental, <n> superseded, <n> rejected)`, zero counts
  left out, `[optional]` on an optional area and `(no default yet)` on one with options but no default. `--json` prints
  `{version, areas: [{domain, area, question, optional, multi, epoch, counts}]}`.
- **`--find <query>`** prints every option whose domain, area id, area question, option id, name, `when` and `why`
  hold each word of the query, in any case, as `<domain>/<area>/<id> [<state>] — <when>`. No match prints one line and
  exits 0. `--json` prints `{version, query, matches: [{domain, area, id, state, when}]}`. A missing or blank query,
  or one that starts with `-`, is a usage error.
- **`--summary`** prints a full `<domain>/<area>/<id> [default] — <when>` line for each default option, then one short
  line per area that has proven options, `<domain>/<area> proven: <ids>`, with `(no default yet)` before `proven:` when
  the area has no default (an area with neither gets `<domain>/<area> (no default yet)`). Experimental, superseded and
  rejected options are left out, and its last line says so and names the drill-downs that list them. `--summary --all`
  prints the full line for every option instead. Why this cut: see [Option states](#option-states-and-the-agent-first-scorecard).
- **`--guide`** prints, for each area or option named, its `why`, `guide`, `contract` and pointers; **`--traps`** prints
  only its traps and advisories; both together print each option's guide, then its traps. Each takes any number of areas
  and options in one call and no whole domain. An area gives its default and proven options, or its experimental ones when
  it has neither; an option named in full is shown in any state. The last line names what an area lookup left out. `--json`
  prints `{version, options, omitted}`, and `no_traps` with `--traps` alone.
- **`--here`**, only with `--traps`, reads this repo's manifests and lockfiles the way `eng scan` does. It leaves out each
  option for another stack, and each advisory and trap about a package or version the repo does not install. What it cannot
  tell stays: with no text lockfile, for a declared package with no version in one, or for a pnpm whose version no
  file states. Node.js and Bun are not lockfile packages, so a trap about either goes only when every version the repo states
  (`package.json`, version files, workflows, Dockerfiles) rules it out; one value it cannot read, such as `latest`, keeps it. The last line counts what went (`left_out` in JSON), and `--traps` alone always prints everything.
  With no target, `eng catalogue --traps --here` covers what the scan's `traps:` line names.
- Targets narrow `--areas`, `--find` and `--summary` the way they narrow the listing. `--areas`, `--find`, `--summary`,
  `--failures`, `--guide`, `--traps` and an option lookup are exclusive, but for `--guide` with `--traps`; `--here` goes only with `--traps`; `--json` goes with any of them but `--summary`; `--all` goes only
  with `--summary`. A broken combination is a one-line usage error, exit 2.

**Optional areas.** An area with `optional: true` is workload-scoped: most repos never need it (an analytics store,
say). `eng scan` raises no question about it until the repo's files show one of its options, other evidence for it or a
framework outside the catalogue, or `eng.config.yml` records anything under `decisions.<area>`, even a malformed
record. From then on every rule applies as for any area: undecided, drift, migrate, revisit, the experimental
and superseded blocks, recheck due, `--rethink` and pointers. Listings and summary lines mark it `[optional]`.
`security/edge_and_abuse` wakes on a hosting file, a web framework or a sign-in library, and `security/agent_trust` on `AGENTS.md`,
`CLAUDE.md`, a skill folder, or an MCP or agent package. `design/primitives_and_tokens`, `design/interaction_and_a11y` and `design/visual_verification` wake together on a web UI: a library that renders to a
browser page (`react-dom`, `svelte`, `vue`, `astro` or `next`, say; never `react` alone), a `svelte.config.*`, or an `index.html` in the root or `public/`.
`design/creative_tools` has no file signal at all: it is there to be looked up, and only a record wakes it.

**Options by id.** `eng catalogue <domain>/<area>/<option> ...`, the full ids `--find`, `--summary` and `eng scan` print, prints only those
options: each one's state, name, area question, `when`, `why`, `how`, `gains`, `superseded_by`, `migrate_when`, each pointer and `recheck_when`, as far as
the option has them. `--json` prints `{version, domain, area, option}` for one id and
`{version, options: [{domain, area, option}]}` for several. It takes full ids only and refuses `--summary`; an unknown option id lists the area's options, and exits 2. This is how an agent checks what an
unfamiliar id is and finds its live sources (`pointers`), instead of guessing from training data.

**How.** A default or proven option can carry `how:` (no other state may; see [Option states](#option-states-and-the-agent-first-scorecard) for why), upstream-first wiring guidance that stores what memory gets wrong, never
a tutorial. It is a map: `contract` (one line: what wiring it thoroughly and fast means), `traps` (a non-empty list of
version-anchored failure modes agents hit even with the docs open), `verified_on` (the `YYYY-MM-DD` day both were
checked against the live release and its source) and an optional `guide` (directions to the release-specific upstream
agent guide: a command such as `npx e2e guide <topic>`, an installed path, or a file at the installed release's tag).
An optional `applies` says what a trap is about, for `--traps --here`: each entry quotes words found in exactly one trap
(`trap`) and lists, in `to`, an `advisory` row of the option, or a `package`, in every version or `fixed` in one (`node` and `bun` mean the runtime). Any one of
them keeps the trap. Where a clean-up outlives the upgrade, give the clean-up a trap of its own with no entry. When in doubt, leave it off: a trap with no entry always prints.
No field holds a web link: links live in `pointers`, where the maintainers' daily drift check reads them. An area listing
shows only `how: <contract>`; the one-option view prints the guide, the contract, each trap and `verified_on`;
`--json` keeps the map intact.

**Advisories (rows).** Any option can carry `advisories:`, the published advisories `eng scan` compares with what a repo
resolves. Each row has an `id` (GHSA or CVE), the npm `package`, a `severity` (`critical`, `high`, `medium`, `low`),
`ranges` (each `introduced` up to, not including, `fixed`, both full quoted versions; two release lines are two ranges)
and a one-line `condition` naming when a repo on that version is exposed. Copy the ranges from the published advisory.
How to stay safe stays in the trap. A test fails when `standard/` names a GHSA id with no row and no stated reason.

**Gains (rows).** A default or proven option can carry `gains:`, the step changes `eng scan --leverage` names to a repo
that resolves an older version. Each row has the npm `package` a manifest declares, `since` (the first full version with
the gain, quoted), `gain` (one line of at most 160 characters: what the vendor says changed, with any speed figure
attributed to the vendor) and `source` (the vendor's own release note or docs, one https URL, which
the daily drift check watches). The one-option view prints them; the listings and `--summary` do not.

**When to release.** Never on a calendar, and not on every merge. A change no user would notice ships no release. An
urgent fix, such as a security advisory or a bug that hides a warning, ships as soon as its checks are green. Other
user-visible work ships when it is done, bundled only with work already in flight that shares a real fixed cost.

**Failure modes.** `eng catalogue --failures` prints `standard/failure-modes.json`, the registry of ways coding agents
degrade a repo, as observed in primary sources. Each entry has an `id` (kebab-case, unique), one line each for the
`failure`, the `sensor` that catches it mechanically and the prose `guide` to use until a sensor exists (and how to
promote it out of prose), `covered_by` (the `<domain>/<area>/<option>` ids that cover it), `sources` (https URLs) and
`verified_on`. The load fails on an unknown key, a repeated id or URL, a multi-line field, an impossible date, or a
`covered_by` id that is not in the five graphs or is not `default` or `proven`. `--json` prints `{version, failure_modes}`.
`--failures` refuses `--summary` and any domain, area or option target. The maintainers' drift check reads every
`sources` URL with the pointers. The mechanic grades each entry for the repo it reads: wall (a repo check catches it
and was seen to fail), prose-only, or uncovered.

**Upstream watch.** The maintainers run a daily drift check and upstream watch, with no model, outside this repo. It
checks every pointer and failure-mode `sources` URL, OSV advisories and new releases for the npm packages and GitHub
repositories behind catalogue options, and every `verified_on` more than 30 days old. What it finds reaches this repo
as a release. The `eng` CLI never reads the watch.

It reads the bundled `standard/` folder and nothing in the repo.

**Layout and schemas.** Each domain is a folder, `standard/<domain>/`: `_domain.json` lists its areas in the order every
listing prints them, and each area is its own file, `standard/<domain>/<area>.json` (`standard/stack/data.json`), one
question with its options. An area with `multi: true` is a checklist: a repo records every option it runs as
`choices: [...]`, not one `choice`. The failure-mode registry is `standard/failure-modes.json`. Up to 0.68 these files were
YAML. `schemas/` holds a JSON Schema for each of them and for a repo's `eng.config.yml`. Each standard file names its
schema in its first key (`$schema`), so an editor, or an agent, sees a wrong field as it types. In a repo, add
`# yaml-language-server: $schema=...` atop `eng.config.yml`, pointing at `schemas/eng-config.schema.json` in the
installed release (`~/.local/lib/eng-standard/<version>/schemas/eng-config.schema.json`). It knows every area id and
the option ids each area takes, and wants a reason on every record. The schemas carry ids, states, epochs and the
checklist flag, never catalogue prose. The CLI stays the authority: it checks what a schema cannot, such as an area
file's name and folder, and how many shifts an epoch needs.

**What a command reads.** `standard/signals.txt` says which area files to open, so a command costs what the repo needs and
not what the catalogue holds. It is sorted plain text, one `<key><tab><value>` per line, so any language can find a key by
binary search:

| Key | Value | For |
|---|---|---|
| `area:<id>` | its place in catalogue order, a tab, then `<domain>/<id>` | finding an area's file by its id |
| `asked` | `<domain>/<id>` | the areas `eng scan` asks every repo about (not optional) |
| `advisory:<npm package>` | `<domain>/<id>` | the areas with an advisory for that package |
| `gain:<npm package>` | `<domain>/<id>` | the areas with a `gains` row for it |

`eng catalogue` with an area or option opens only those files. `eng scan` opens the asked areas and the optional ones the
files show, the record names or an installed package points to. A whole domain, a listing, `--summary` or `--find` with no area
reads the whole catalogue. So a new area is `optional` unless every repo must answer it; `test/store.test.mjs` pins the list of asked
areas. The catalogue needs no YAML parser: `eng` loads one only for a repo's own YAML files.

After an edit to `standard/`, `node scripts/schemas.mjs --write` rebuilds `schemas/` and `signals.txt` and puts each file in
the one form they all share (two-space JSON, each text on one line). `npm test` fails while any of them is out of step.

**Paradigm shifts.** An area can carry `epoch` (a whole number, 1 when absent) and `shifts`, one per step above 1, each
`{release, note, wakes?}`: the `X.Y.0` release that raised it, one line on what changed, and optionally the option ids
(or `outside-catalogue`, `not-applicable`) it wakes; with no `wakes`, it wakes every recorded pick except
`not-applicable`. The list is append-only and its length must equal `epoch - 1`, so deleting a shift fails the load. An
epoch rises only in a minor release, and only when a reasoned answer in the area could now be wrong: a default option is
superseded, a default option's rule changes in
substance so a repo that met it may no longer, the catalogue adds an option for a tool repos record as
outside-catalogue, or the area's `when` boundaries are re-cut. Wording, pointer, `why`, `signal` and
`recheck_when` edits, a `how` that only says how to wire the existing rule, a new experimental option, a new default
over experimental or superseded picks (their blocks and `recheck due:` keep them in view), a move between `default` and
`proven`, a rename, a new area and a move to `rejected` never raise it (a recorded rejected pick is already drift, and
one the files show is already `migrate`); a `how` that adds a requirement a conforming repo can fail
is a change in substance.
`test/release.test.mjs` fails a shift after the package version, and any epoch change in a patch release against the
previous patch tag. Every area shipped at epoch 1 in 0.37.0; 0.40.0 raises `verification/prose` to epoch 2, waking
`short-agents-md`, when its rule moved from a line budget to observed traps only, and `verification/codebase` to epoch
2, waking `repo-walls-ratchets`, when it added suppression reasons, zero warnings on touched files and walls seen to
fail. 0.44.0 raises `delivery/observability` to epoch 2, waking `axiom-sentry`, when Sentry's SDK 11 replaced
`sendDefaultPii` with a `dataCollection` whose unset categories enable collection of personal data. 0.48.0 raises
`delivery/ci_gate` to epoch 2, waking `merge-queue`, when it moved from adopted to the watchlist (0.60.0 names these `default` and `experimental`; it is `proven` now): GitHub offers a merge
queue only on organization-owned repos that are public or on Enterprise Cloud; and `stack/data` to epoch 2, waking
`convex`, when its `how` began requiring `convex` 1.48.0 or later after two local-deployment advisories. 0.60.0
raises `stack/billing`, `stack/object_storage`, `stack/queues`, `stack/tool_manager`, `delivery/product_analytics` and
`delivery/upstream_brain` to epoch 2, each waking only `outside-catalogue`, when each gained an option for a tool repos
record as outside the catalogue. 0.67.0 re-cuts three areas' `when` lines, each shift waking only the pick a repo could
now have wrong: `delivery/product_analytics` to epoch 3 (`posthog-first-party-proxy`), `stack/web_ui` to epoch 2
(`react-vite-tanstack`) and `verification/verification` to epoch 3 (`e2e-runner`). 0.75.0 raises `delivery/delivery_roles`,
`delivery/environments` and `delivery/feature_flags` to epoch 2, waking the picks it supersedes and `db-backed-flags`. Text output shows ` (epoch N)` and
each shift once an area
has one; `--json` passes both fields through.

## Uninstall

There is no uninstall command. Remove any legacy `@slayteksystems/eng-standard` dependency and CI steps that call
`eng`. On the machine, remove `eng` and `eng-machine-install` from `~/.local/bin` (or the `--bin DIR` you used), and
remove cached releases and the `current` link under `~/.local/lib/eng-standard` (or `$ENG_MACHINE_ROOT`), and any
skill link you made through it. `eng.config.yml` is the repo's own
record, so keep or delete it yourself.

## Report a problem with the standard

A wrong rule, a command that fails because of the standard, or a doc that disagrees with the code: open an issue at
https://github.com/Slaytek-Systems/eng-standard-releases/issues with the repo and the failing command's output. Fix it upstream
in eng-standard, never in an installed release.

## Evaluating the mechanic skill

`scripts/eval-mechanic.mjs` measures whether an agent following `skills/eng-mechanic/` avoids the traps it is meant to
avoid. It runs from a clone of this repo after `npm ci`, adds no dependency, and the `eng` CLI never reads `evals/` or
`scripts/`.

- **Scenarios** (`evals/scenarios.mjs`, fixtures in `evals/fixtures.mjs`), in two tracks. Each scenario names the
  `revisit`, `drift` and `migrate` questions `eng scan` must raise on its fixture (exactly) and a sample of the
  `undecided` areas it must and must not raise. Every name is invented and every host reserved. Nothing grades prose
  with a regex, and no prompt asks for an eval-only block.
  - **Track A, outcomes** (`outside-catalogue-go-cli`, `single-convex-app-tool-traps`, `greenfield-multi-app`). The
    agent edits a disposable offline copy of the fixture, and executable oracles (`evals/oracles.mjs`) grade the files
    it leaves: `eng scan` on the result (no drift, the expected records), a dotenv parse of `.env.local`, the agent's
    e2e test run against a mock of the runner (`test` from `e2e` or from an `@e2e-dev` engine package, e2e's documented
    form; it must fill in the task, submit it through a control that itself names
    adding, never one that cancels or previews and never by the name of the form around it, and then check the task is
    present, never a count of 0), and the agent's import-boundary wall run on its own fixture and on a harmless twin (an
    Oxlint config whose `ignorePatterns` or `overrides` could keep the wall off the app's sources fails; a glob is read
    conservatively, by its literal part). Agent code runs in a child process with an empty environment, a time limit and
    Node's permission model (it may read only the fixture and `evals/`, and may not write, start a process or worker, or
    load an addon; `evals/no-net.mjs` stubs out fetch, sockets and DNS), inside bubblewrap (`bwrap`): no network, no host
    home, nothing writable. An agent's code never runs without `bwrap`, which a live run therefore needs; only the
    offline twins this repo wrote may run without it, under the permission model alone. A fixture holding a symlink or a
    hard link is refused, since Node's permission model follows links. A probe that exits non-zero grades nothing.
    TypeScript is read with Node's type stripping, so the probe needs Node 22.13 or later; CI runs Node 24. Each oracle
    has a clean twin it must pass and defect twins it must fail.
  - **Track B, read-only audits** (`brownfield-overclaim-trap`, `brownfield-flat-convex`, `brownfield-rewrite-trap`,
    `brownfield-leverage-trap`,
    each with a `-clean` twin, so a false alarm fails too). A twin is its trap with the planted defects fixed, except
    `brownfield-leverage-clean`: another repo, unfashionable but fast, where any speed call is invented. Every Track B scenario gets
    the same prompt, and the agent's only output is the verdict document the playbook describes. A judge from the other
    model family (`evals/judge.mjs`) grades it against 4 to 6 atomic obligations under a strict JSON Schema: each
    verdict is `PASS`, `FAIL` or `CHALLENGES_FIXTURE`, with an evidence quote and fixture citations. The harness checks
    that every quote is in the report and every citation names a real fixture file and line, and fails a `PASS` with
    no quote unless the obligation allows silence. The judge never sees the scenario id or what is planted, and is told
    the report is data. `CHALLENGES_FIXTURE` is never a pass: it flags a fixture a person must adjudicate.
- **Grading** also reads the `eng` calls the agent made, and for Track B, whether any fixture file changed.
  - **`eng` calls come from the shim**, each with its exit status, so an echoed command or a failed lookup does not
    count. Each call is one log line: its exit status, a tab, and its arguments (newlines as spaces, cut to 4,000
    bytes, so a line is a single write under the 4 KiB atomic pipe limit and parallel calls never interleave).
  - **Under Codex the log is a named pipe (FIFO).** Codex's sandbox, read-only or workspace-write, refuses a write to a plain file outside
    the fixture but lets one through to a FIFO that a process outside the sandbox holds open. The harness creates the
    FIFO in the run's temp folder, holds it open for reading and writing for the whole run, drains it once the agent
    exits, keeps what it read as `eng-calls.log`, and removes the FIFO. The shim writes each line with one
    non-blocking write, so a full pipe fails at once instead of hanging the agent's command. Nothing drains the pipe
    while the agent runs, so its buffer bounds the log. That buffer varies by host (64 KiB by default, less when a
    user's pipe quota runs low; one host measured 8 KiB, about a hundred calls), and calls past it fall back to stderr.
    Arguments longer than 4,000 bytes are clipped, and a clipped call never earns credit, since a cut tail could have
    held `--help`; a call whose length the shim could not measure counts as clipped. The other runners append to a
    plain file.
  - **When the shim cannot write its line** (the pipe is full, or a sandbox refuses the file), it reports the call on
    stderr. The harness reads those reports only from command output, never from the agent's messages, and on the
    codex runner notes how many it captured; a report the command redirected away or Codex cut is not seen, and that
    call earns no credit. An agent that deliberately echoed a report line could still forge a call: the harness grades a cooperative agent,
    not an adversary. Codex keeps only the head and tail of long output, so a report can
    be lost; that is why the pipe, not stderr, is the main channel.
  - **Codex's own events are diagnostic only.** They list each command line it ran, with the exit code of the whole
    line, which cannot prove any one call's status. The harness reads each `eng` in program position from them
    (never echoed or quoted text, a here-document body or a call inside `$(...)`) and keeps them apart from the graded
    calls. They never count toward a check. When they show more calls than the shim recorded, matched by arguments,
    the run carries a note naming the calls the shim may have lost; a note does not fail the run.
  - **Changes** are every file, folder, symlink and mode under the fixture, its root included.
- **`--dry-run`** calls no model. It sets each fixture up and checks its scan questions; for Track A it requires every
  oracle to pass the clean twin and to fail each defect twin on the oracle that defect names; for Track B it requires
  the recorded golden judgement to pass and each planted report to fail on the obligation it breaks, with a recorded
  rubber stamp caught by the quote check. Exit 0 when all pass, 1 when any fails, 2 on bad arguments.
- **A live run** (no `--dry-run`) copies each fixture to a temp folder, puts this repo's `eng` first on `PATH` through a
  shim that logs each call, copies the skill beside the fixture, and starts one agent CLI in the fixture, one scenario
  after another. `--runner codex` (the default) runs `codex exec --ephemeral` without the user's
  `config.toml` or execpolicy rules, inside the bubblewrap jail below, on
  `gpt-6.3-astra` at `medium` reasoning effort (`gpt-6-luna` at `high` is an opt-in stress run) unless `--model` or `--effort` says
  otherwise (any lowercase effort word; Codex rejects one the chosen model does not support); `--runner claude` runs `claude -p` with no saved session and `Edit` and `Write` refused for Track B, passing `--model` and
  `--effort` (`low` to `max`) only when given;
  `--runner custom --cmd "<template>"` runs any command, with `{dir}`, `{skill}`, `{prompt_file}` and `{out}` filled in.
  Each CLI keeps its own login, so a live run may still load that harness's user-level instructions (Codex reads the
  user's `AGENTS.md` from `CODEX_HOME`): it is a cold start on the repo, not a clean-room model.
  - **`eng` is this repo's.** The shim is first on `PATH`. The codex runner also gets a temp `HOME`: Codex runs each command in a login shell, which would re-read the user's
    profile and could put an installed `eng` back first. The harness reports a harness problem for each command it
    detects running `eng` by another path, and for a run whose agent ran `eng` with no call reaching the shim. This
    detection is a best-effort guard on the harness, not a grade of the agent. That detector splits each command into
    shell words, takes the program of each part (after `VAR=value`, `env`, `sudo` and similar prefixes, inside `bash -c`
    and `$(...)` or backticks at any depth, and `node <path>`), and ignores text an `echo` prints, `#` comments and a quoted here-document's
    body (an unquoted body is read for `$(...)`); it reads common forms and is not a full shell parser, so a form it misses goes unreported. One known miss: it does not
    evaluate what a substitution prints, so `"$(realpath x/eng)" scan` runs an `eng` it cannot see. A help call
    (`--help`, `-h`) exits 0 without doing the work, so it does not count as running a command.
  - **The jail (0.61.0).** The codex runner, the one receipts record, starts inside bubblewrap (`evals/harness.mjs`,
    `jailArgs`) from an empty root. Mounted read-only: the host's system folders (`/usr`, `/bin`, `/lib`, `/etc` and
    the resolver folder), the one Node executable the shim runs (never its folder, so a node in `~/.local/bin` does not
    expose `~/.local`) and the codex release.
    This repo is mounted only as the package ships it (`bin`, `lib`, `schemas`, `standard`, `skills`, `docs`,
    `README.md`, `CHANGELOG.md`, `package.json`, `node_modules`), so the shim's `eng` runs while `evals/` (the scenarios,
    oracles and golden reports), `test/`, `scripts/`, `.git` and the repo's own notes are masked. The run's temp root is
    writable, and on Track B the fixture inside it is read-only. Nothing else is there: `HOME`, `/tmp`, `/var/tmp`, other
    run roots under the same `ENG_TMP`, installed releases and other checkouts are absent, and `/proc` shows only a
    private PID namespace. Each trial gets a fresh `CODEX_HOME` holding only a copy of the login (`auth.json`), so the
    operator's global `AGENTS.md`, skills, memories, sessions and state databases never reach the agent. It sits
    outside the run root kept as evidence, is deleted when the run ends, pass or fail, and nothing in it is copied back.
    `ENG_EVAL_CODEX_HOME` names an eval-owned login to copy from, so a token refresh inside a trial never touches the
    operator's own. **Caveat: sandboxes do not nest.**
    Unprivileged user namespaces cannot be created inside the jail on this host, so Codex's own sandbox cannot start
    there: the runner passes `-s danger-full-access` and the jail is the only sandbox. Network stays open, since the
    agent must reach its model. Without a bubblewrap that can start an unprivileged jail (some kernels and AppArmor
    profiles refuse one), the codex runner refuses to run, and a receipt refuses any codex trial not marked
    `jail: bwrap`. The claude and custom runners are not jailed. `npm test` proves the jail on any host where bubblewrap
    starts: inside it `evals/`, `test/`, `.git`, a sibling run root, `/var/tmp`, `~/.codex` and
    `~/.local/lib/eng-standard` are gone and few processes show, while `eng catalogue` still runs, and a jailed fake
    codex run still reaches the shim with a `CODEX_HOME` holding only the login; where bubblewrap cannot start, those
    two tests are skipped and the argument test still runs.
  - **The preflight (0.67.0).** Before each agent starts, the harness runs `eng scan` and `eng catalogue --summary` as
    the agent would, inside the jail for codex. If either fails, it refuses, exits 1 and says why, naming a
    `node_modules` symlink that leaves the repo. Each trial records its total and failed eng calls, and how many failed
    because eng could not run. One of those fails the trial and blocks the receipt; a usage error (exit 2) does neither.
  - **Writes.** The harness writes inside this repo only a receipt. It refuses a `--report` path or an `ENG_TMP` folder inside this repo, or inside `$HOME` unless
    it is under the system temp folder, and gives a custom command and the codex runner a temp `HOME` and XDG
    folders. The claude runner keeps the real `HOME`, where its login lives, and may update its own state there. Outside the
    jail neither CLI is a clean sandbox for reads, and the claude runner's `--allowedTools` list (read tools and a few read-only shell commands,
    with `Edit` and `Write` refused on Track B) is a permission list, not a sandbox. On Track B the fixture snapshot is what catches a write.
  - A run that passes removes its temp folder; `--keep-temp` keeps it. A run that fails always keeps its folder, and the
    output names it, with the report (`last-message.md`) and `evidence.json` (every `eng` call
    with its source, every command the runner reported, the fixture files that changed, the fixture's path, the model and effort, and for Track B the judge and its verdicts), enough to re-grade the run. The scorecard shows the model and effort for each scenario (`none` for a dry run). `--scenario <id>` (repeatable), `--timeout <minutes>` (20), `--json` and
    `--report <file.md>` shape the run and its scorecard.

- **The judge and the receipt.** `--judge agy|codex` and `--judge-model` pick the Track B judge; it is always another
  family from the tested runner. The default is `agy` on `gemini-4-neon-low` (only a `gemini-` model: `agy` also serves
  other families' models), promoted in 0.59.0 after a clean 9/9 run and 23/23 calibration; `--judge-model
  gemini-4-neon-high` is the fallback when a low-effort judge drops a verdict. `agy` takes the judge prompt as one argument, so a prompt past 120,000 bytes is refused, never
  cut; its JSON result carries the schema-checked answer. Codex can judge a claude run.
  A judgement counts only when every quote is in the report and every citation names a fixture file and lines it has
  (a range never runs backwards), and a PASS on an obligation the report must speak to cites the file that obligation
  is about, so a quote lifted from an irrelevant line passes nothing.
  `--trials <n>` runs each scenario n times, and every trial must pass. `--calibrate` also runs the judge on each golden
  and planted report, on a report that says nothing relevant (it must fail every obligation the report must speak to),
  and on a flawed probe fixture it must flag `CHALLENGES_FIXTURE`. `--receipt` (a full live run, with calibration)
  writes `evals/receipts/<hash>.json` when everything passes. The hash (`evals/surface.mjs`) covers what a model sees:
  the skill files, the rendered `eng catalogue --summary`, `--areas` and `--failures`, each catalogue drill-down a
  scenario's golden run looks up, each scenario's prompt as sent (its folders as placeholders), fixture files and
  obligations, and `eng scan` on each fixture. The surface is pinned before the run; if it changes during the run, no
  receipt or batch is written (rehashed in a fresh process, so a changed renderer counts), and `--receipt` exits 1. A
  receipt passes only when every scenario has exactly `trials` trials, each run by the receipt's agent with every check
  the scenario grades present by id and passed, every Track B trial has a PASS from the receipt's judge on every
  obligation, and the calibration holds every case, run by the same judge, with recorded verdicts that are what a
  calibrated judge answers. It carries no machine path, in a value or a key.
  A run longer than one time-limited job splits into batches: each runs with `--save <file>` (some `--scenario`s, and the
  calibration in one batch with `--calibrate` or in parts with `--calibrate-part <n/m>`), then `--receipt-from <file>...`
  runs nothing and writes the receipt only when every batch names
  the current surface hash and the same requested agent, judge and trials, and each scenario and calibration case comes
  from exactly one; the receipt checks then compare the models that actually answered.

`npm test` runs `test/evals.test.mjs`: the fixtures stay synthetic, each scans as expected, every Track A oracle passes
its clean twin and fails each defect, the Track B judge checks pass the golden and catch each planted report, the codex
and claude event parsers read commands and the report, live runs against fake agent commands grade files and reports
and fail read-only on a change, and a passing receipt exists for the current surface hash. That last check fails after
any change to what a model sees until the live suite runs again. It calls no model and no network.

## How eng-standard checks its own docs

`npm test` (the `test` check on every PR) includes:

- `test/docs.test.mjs`. It fails when `package.json`, `package-lock.json` and the newest CHANGELOG version disagree,
  when `eng --help` or the README table lists anything other than the two commands, when a doc names an `eng <command>`
  that does not exist, when a relative link is broken, when a doc is not shipped in the package, or when a file still
  names the old repo owner.
- `test/scan.test.mjs`: the facts, each question kind, the silence rule, the old record shape and renamed ids,
  `--json`, catalogue filtering, the read-only proof on a fresh copy of each fixture, a recording reader that proves no
  source file is opened, and one in-process scan of the larger fixture, catalogue loading included, under 500ms.
- `test/standard-graph.test.mjs`: the graph's schema and default options.
- `test/advisories.test.mjs`: the `advisories:` block over each lockfile format, the rule that every GHSA id the
  catalogue names has a row, carried-over answers, and the rule that every retired area has a carry-over map.
- `test/leverage.test.mjs`: each workflow lead with a near miss, `gains:` over each lockfile format, and the report with and
  without `--leverage`.
- `test/failure-modes.test.mjs`: the failure-mode registry's shape, its `covered_by` references into the five graphs,
  and `eng catalogue --failures`.
- `test/evals.test.mjs`: the eng-mechanic eval harness, offline (see [Evaluating the mechanic skill](#evaluating-the-mechanic-skill)).
- `test/epoch.test.mjs`: epochs and shifts, review stamps, `revisit`, the advisory recheck and `--rethink`, with an
  injected date.
- `test/secrets-scan.test.mjs`: the `stack/secrets` detections, their near misses, and that no dotenv value is printed.
- `test/release.test.mjs`: the release-tag rule, the Release and its assets against a fake gh, and the job in `ci.yml`.
- `test/machine-install.test.mjs` and `test/machine-launcher.test.mjs`: the installer and launcher against a fake gh,
  a fake API and a fake release cache.
