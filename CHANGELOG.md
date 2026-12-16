# Changelog

## 0.55.0 (16 Dec 2026)

The catalogue reads widest first. `eng catalogue --areas` prints one line per area with its question and
option counts, `--find <query>` lists the options that match every word of the query, and `--summary` now
prints adopted options in full plus one index line per area for the rest (`--summary --all` prints everything).
Areas can be `optional`: `eng scan` asks about one only once the repo's files show an option or the record has an
entry for it. New: an optional `stack/olap` area with `clickhouse`, `duckdb-motherduck` and `timescaledb` on the
watchlist, and `stack/database/planetscale-postgres` as a bake-off. `stack/data/convex` names its maintained components and adds two traps. No existing option changes state.

## 0.54.0 (15 Dec 2026)

Brownfield audits get clearer first passes. `eng scan` prints a `git:` line that warns when HEAD differs from
`origin/main` (read from ref files only, no git command), lists suppression and baseline files such as
`oxlint-suppressions.json` as `ratchet baselines`, prints undecided areas whose files already show an option in their
own block (`matched` in `--json`), and adds a `baseline pass:` line for a pre-0.30 record with no decisions. The
eng-mechanic skill adds a preflight step, splits brownfield calls into Tier 1 (the safety floor, fixed now) and Tier 2
(stack, layout and paradigm rewrites, an opt-in bet), and grades a baselined, shrinking wall as `ratchet`. A sixth
eval, `brownfield-rewrite-trap`, checks all three. No catalogue option changes state.

## 0.53.2 (15 Dec 2026)

Four catalogue updates, checked live on 15 Dec 2026; no option changes state and no epoch moves.
`split-build-oidc-publish` has a new trap: trusted publishing proves which workflow published, not that anyone reviewed
the tagged commit (GHSA-997x-r2vh-w8r5), so restrict every tag the publish workflow accepts with a ruleset.
`agent-trust-boundary` says to resolve symlinks before a protected-path check (Zed GHSA-v428-q8gr-cfpg). `effect-tsgo`
notes `@effect/tsgo` 0.78.0 and Effect diagnostics as `effecttsgo/*` Oxlint rules. `rune` records that on 15 Dec 2026
OpenCode's `dev` desktop feed served OpenCode Desktop (Rune) for 20 macOS, Windows and Linux targets, while `latest`
still served Electron 2.5.1.

## 0.53.1 (15 Dec 2026)

The `convex` trap now also covers logged-in local deployments last started by `convex` 1.15.0 to 1.40.x
(GHSA-x7w9-v9f4-288p). The fix for all three local-deployment advisories is the same: update to `convex` 1.48.0 or
later, then rerun `npx convex dev` in each project before using its local deployment again. For a logged-in
deployment still on the old hardcoded secret, that rerun also replaces its credentials. The README's Quick start
names the systems the installer runs on: macOS, Linux, or Windows (WSL).

## 0.53.0 (15 Dec 2026)

A new README: what the scan and the catalogue are for, a prompt to hand a coding agent, a Quick start that saves
and reads the installer before running it, and how to read a scan, with dark and light visuals in `.github/assets/`.
`llms.txt` at the root is the agents' entry point, and `AGENTS.md` now opens with a pointer to it. The installer is
unchanged: it still checks each release archive against its published SHA-256 checksum before unpacking it.

## 0.52.0 (15 Dec 2026)

The first public snapshot of eng-standard: the catalogue (`standard/`), `eng scan` and `eng catalogue`, the eng-mechanic
skill, the docs, the evals and the tests, under the MIT license. Earlier releases were private, and their history is
not published.
