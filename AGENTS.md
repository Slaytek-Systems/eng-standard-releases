Start with [llms.txt](llms.txt) for the agent workflow and [README.md](README.md#quick-start) for installation.
Run `eng scan` in the target repo, then follow the [mechanic skill](skills/eng-mechanic/SKILL.md) before proposing changes.

# eng-standard: agent rules for this repo

This repo is the package that ships the standard's three domain graphs and its `scan` and `catalogue` CLI. It does not
use them on itself. Its own settings live in the root `eng.config.yml`.

**Fixtures and examples are synthetic, never copied from a client repo** (Matt, 23 Nov 2026). Use invented names and
reserved hosts (example.com, example.net, example.org, `*.example`, `*.test`, `*.invalid`, `*.localhost`).

## Merge rule

- A PR merges when an independent review passes and every check on its exact head is green. A skipped check is not
  green. `.github/workflows/pr.yml` runs `test` on every PR; `.github/workflows/ci.yml` runs it on `main`, then tags
  the release.
- Squash-merge into `main`.
- Undo with `gh pr revert <n>`.
- Nobody bypasses anything, Matt included: no `--admin`, no `--no-verify`.
