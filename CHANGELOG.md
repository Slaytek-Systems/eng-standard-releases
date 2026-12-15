# Changelog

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
