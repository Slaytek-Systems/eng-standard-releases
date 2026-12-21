Start with [llms.txt](llms.txt) for the agent workflow and [README.md](README.md#quick-start) for installation.
Run `eng scan` in the target repo, then follow the [mechanic skill](skills/eng-mechanic/SKILL.md) before proposing changes.

# eng-standard: agent rules for this repo

This repo is the package that ships the standard's three domain graphs and its `scan` and `catalogue` CLI. It does not
use them on itself. Its own settings live in the root `eng.config.yml`.

**Fixtures and examples are synthetic, never copied from a client repo** (Matt, 23 Nov 2026). Use invented names and
reserved hosts (example.com, example.net, example.org, `*.example`, `*.test`, `*.invalid`, `*.localhost`).

## Merge rule

- Every PR merges only when every deterministic check on its exact head is green. A skipped check is not green.
  `.github/workflows/pr.yml` runs `test` on every PR; `.github/workflows/ci.yml` runs it on `main`, then tags the
  release.
- A catalogue or wisdom PR changes only `standard/*/*.yml`, `docs/`, `CHANGELOG.md` and the upstream watch list, with no
  JavaScript, scanner, exporter or workflow code. It needs no LLM code review: green checks merge it.
- Any other PR (code, scanner, exporter or workflow) also needs one light independent sanity pass, scoped only to
  (a) safety, privacy, read-only and public-leak boundaries and (b) crashes or false drift a real repo would hit, never
  contrived inputs. Two rounds at most: if round 2 still fails, simplify, cut or escalate; there is no round 3.
- Squash-merge into `main`.
- Undo with `gh pr revert <n>`.
- Nobody bypasses anything, Matt included: no `--admin`, no `--no-verify`.
