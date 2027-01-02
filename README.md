<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/hero-dark.svg">
    <img src=".github/assets/hero-light.svg" width="880" alt="eng-standard — A senior engineer’s day-one instincts, written down for coding agents.">
  </picture>
</h1>

Your coding agent sees `catch { return [] }` in three places and adds a fourth.
Now a failed database query looks like a day with no sales.

Without a record of the decision, yesterday’s workaround becomes today’s convention.
Without a version check, the agent can recommend an API your last upgrade removed.

**eng-standard gives your agent a read-only repo scan and the engineering decisions behind what we ship
at [Slaytek Systems](https://github.com/Slaytek-Systems).** The scan flags drift. The catalogue explains
each choice, links to upstream docs and shows which releases have known traps.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/scan-dark.svg">
    <img src=".github/assets/scan-light.svg" width="880" alt="A scan flags a repo that records pnpm but uses Bun, and reopens its Convex decision after a security advisory.">
  </picture>
</p>

In this synthetic repo, the team chose Convex before an advisory landed. The updated catalogue
brings that decision back for review. The agent still has to check which release is installed.

## Hand it to your agent

Paste this into a coding agent with shell access from the repo you want reviewed.

```text
Review this repo using https://github.com/Slaytek-Systems/eng-standard-releases.
Leave the repo untouched. If Slaytek’s eng is missing, follow the README Quick start
to install it outside this repo. Save and inspect the script before running it.
Never pipe a download into a shell or use the unrelated npm package named eng.

From the repo root, run eng scan --context, then the command on its traps: line.
Read the SKILL.md on the mechanic: line, or use skills/eng-mechanic/SKILL.md
from the linked project. Follow its read-only review steps.

Check the source and installed versions against the catalogue’s upstream docs.
Lead with the most consequential finding. Cite file paths and lines, explain
what could go wrong, and tell me how to prove the fix. Wait for approval to edit.
```

## Quick start

You need Node.js 18 or later with npm, curl, and macOS, Linux, or Windows (WSL). No GitHub login required.
Install once per machine. The npm package named `eng` is unrelated.

**1. Save the installer and read it.** Use a fresh directory outside your repo.

```sh
eng_dir=$(mktemp -d) &&
  curl -fsSL -o "$eng_dir/install-eng.sh" \
    https://raw.githubusercontent.com/Slaytek-Systems/eng-standard-releases/main/machine/install.sh &&
  cat "$eng_dir/install-eng.sh"
```

**2. If the script looks right, run it in the same shell.** It checks the release archive
against its published SHA-256 checksum before unpacking it.

```sh
export PATH="$HOME/.local/bin:$PATH"
sh "${eng_dir:?}/install-eng.sh" && command -v eng
```

Before continuing, check that the path is `$HOME/.local/bin/eng`. Keep the `export` line in your shell profile.

**3. From your repo root, run your first scan.** No config file or skill setup required.

```sh
eng scan --context
```

`eng catalogue --find <topic>` searches every option, for example `eng catalogue --find postgres`.

To update the catalogue and remove older releases, run `eng-machine-install latest`.
See the [install guide](docs/lifecycle.md#install) for options, [skill linking](docs/lifecycle.md#linking-the-mechanic-skill)
and [uninstall](docs/lifecycle.md#uninstall).

## How to read a scan

- **Advisories** come first: versions your lockfiles resolve that a published advisory in the catalogue affects, with
  the fixed version and the condition that exposes you. An empty list is not a clean bill: the scan is offline and
  knows only the advisories it shipped with.
- **Undecided** means a choice or its reason is missing.
- **Migrate** means the files match a migration trigger and the repo gives no reason to keep the tool.
- **Drift** means the files disagree with the record, or the recorded choice is no longer valid.
- **Revisit** means new guidance may change a decision you already made.

The scanner reads configuration and manifests. It runs no project commands, reads no application source
and changes nothing in your repo. The [mechanic skill](skills/eng-mechanic/SKILL.md) tells the agent what to inspect next.

For example, `eng catalogue --failures` lists [common agent mistakes](standard/failure-modes.json).
For the empty sales report, ask the agent to find the test that distinguishes “no sales” from “query failed”
and show evidence that it fails when the distinction disappears.

## What we actually run

Here’s what I run in production at Slaytek Systems. TypeScript everywhere, with Effect in some services. SvelteKit
for most web apps. Convex when people need to see each other’s edits immediately, and Postgres with Drizzle for
relational data. Railway for hosting. New product web apps go on React, Vite and TanStack with Effect; the first one is
on staging.

I built [The Core](https://core-edge.slayteksystems.com/) so my agents and I can find the decision behind a PR.
If your team already keeps that history in Linear, GitHub Projects or Notion, keep it there.
I also built [Safe YOLO](https://github.com/Slaytek-Systems/safe-yolo) to block destructive actions
without making me approve every ordinary command. You can use eng-standard without either tool.

[Blood](https://blood-lang.org/) is `experimental` for me. I’m interested in typed effects in a systems language.
I reserve `default` for tools we ship with, and `proven` for ones that have shipped and stay a valid pick.
Some defaults are still a direction, not something we run in production yet. Their `signal` says “Direction:”, and
`eng catalogue <domain>/<area>/<option> --json` prints it.

Use what fits. Record your choices and reasons in [`eng.config.yml`](docs/lifecycle.md#the-decisions-record).
For a tool the catalogue doesn’t cover, set `choice: outside-catalogue` and say what you use (`using`) and why (`reason`).

## Commands

| Command | What it tells you |
|---|---|
| `eng scan [--context] [--json] [--all-pointers] [--rethink] [--leverage]` | [Which decisions need attention](docs/lifecycle.md#scanning-a-repo-eng-scan) and what raised each question. `eng scan --since <file>` prints only what changed since a saved scan. |
| `eng catalogue` | [When to use each option](docs/lifecycle.md#reading-the-graph-eng-catalogue), why, and where to check upstream guidance. Try `eng catalogue stack/data --guide`, or `--traps` for what breaks. |

Browse the catalogue by [stack](standard/stack/), [verification](standard/verification/), [delivery](standard/delivery/), [security](standard/security/) or [design](standard/design/), one file per area.

[MIT license](LICENSE) · [Changelog](CHANGELOG.md) · [Report an issue](https://github.com/Slaytek-Systems/eng-standard-releases/issues/new/choose)

Found stale advice, a version trap or a missing option? Open an issue with a primary source.
Maintainers land changes here. External pull requests close automatically.
