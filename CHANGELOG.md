# Changelog

## 0.75.0 (2 Jan 2027)

A new delivery default. `delivery/delivery_roles/outcome-owner`: one owner carries each outcome to released, and changes merge on
required checks and evidence, with no required LLM review. `delivery/environments/deploy-every-merge`: a hosted app deploys each verified
merge, previews a new screen behind a permission, holds what cannot be undone switched off, and rolls a failed deploy back. Installed or
published software still cuts versions on judgment. `delivery/feature_flags/existing-permissions` is the first choice for showing a new
screen to some people. The options these replace are superseded: a repo on one keeps it, and `eng scan` asks once whether to move.
`eng scan` also warns about a vulnerable Bun pinned in `packageManager`. No `eng.config.yml` starts to drift.

## 0.74.1 (2 Jan 2027)

Better Auth on Convex gets its own trap: the built-in rate limiter is off there until you set `rateLimit.enabled`, and once on it
has no client address to trust, so count attempts per account. A second new trap says the limiter's database storage writes a row for each
random path under `/api/auth/`. `eng catalogue --traps --here` now reads the Bun and Node.js versions a repo states, in `package.json`,
version files, workflows and Dockerfiles, and drops a trap about either only when every one of them rules it out. `eng scan --context`
always prints its `leverage:` count. No `eng.config.yml` starts to drift.

## 0.74.0 (2 Jan 2027)

Two commands cut what an agent has to read on a repo it already knows. `eng catalogue --traps --here` prints only the traps and
advisories for the packages and versions your lockfiles install, and counts what it left out; what it cannot tell stays in, and plain
`--traps` still prints everything. `eng scan --since <file>` prints only what changed since a saved `eng scan --context --json`; `eng`
itself stores nothing. Bun repos get their own supply-chain entry, `security/supply_chain/bun-supply-chain-defaults` (proven), and are
no longer offered pnpm's settings. Check your units if you set a release age in both: Bun counts seconds and pnpm counts minutes.

## 0.73.1 (2 Jan 2027)

`eng scan` reads a repo more accurately. It no longer proposes TypeScript 7 where 7 is already installed under an alias, asks about
model calls because of a `devDependencies` entry, or calls a static tool unused when one of the repo's own programs runs it. It now sees
`osv-scanner` in a workflow, an MCP server beside an OAuth package, Azure Functions, and projects with a lockfile of their own. A scan
from a subfolder reads the trunk, workflows and skill folders from the git root, and says so. No `eng.config.yml` starts to drift.

## 0.73.0 (2 Jan 2027)

Fixes from daily use. `eng catalogue <area> --guide` and `--traps` no longer answer `0 options.` for an area whose options are all
experimental: they show those options, name any option they leave out, and work together in one call. Two critical Better Auth
advisories join the list (GHSA-965c-763c-88jm, fixed in 1.7.7, and GHSA-4wq4-2ppv-q3hg, fixed in 1.7.16), with a trap for rate limits
behind a proxy. `eng scan --context` is shorter and always says how many advisories it found, from a curated subset. An old
`decisions.security` record that carries only experimental picks into an area with a default now has that area's question asked again.

## 0.72.0 (2 Jan 2027)

A new place to look up creative tools: `design/creative_tools`. It lists three that people and agents can share for work outside
a repo's own code: `bleed` (a design canvas in the browser), `baku` (headless Blender) and `bloodshot` (films written in code). All three
are experimental, with no default, because nobody here has run them yet; each entry says what would promote it and what would drop it.
`eng scan` never asks about this area unless you record it, so look it up with `eng catalogue design/creative_tools`. The brownfield audit also
changes: a CI step that only repeats another step's work is now proposed for deletion without a payback calculation.

## 0.71.1 (2 Jan 2027)

If Fallow gates your pull requests, check this one. From Fallow 4.1.0 an unused file is a warning by default, so a change that only
adds one passes `fallow audit` with no config change on your side: it exits 1 on 4.0.1 and 0 on 4.2.0. Set `"unused-file": "error"` under
`rules`, beside `complexity`, or pass `--fail-on-findings`, which on 4.2.0 also fails on new default warnings such as `low-signal-test`.
The `vp-check-fallow` entry now says so. `psychoscript` names 0.23.0.

## 0.71.0 (2 Jan 2027)

Design is the fifth domain, for repos with a web UI: `design/primitives_and_tokens`, `design/interaction_and_a11y` and
`design/visual_verification`. Each holds practices and checks a repo can adopt, never a look. The defaults are semantic design tokens the
repo owns, an accessible headless library with every view tested in six states (empty, loading, error, long text, partial and success), and
changed screens rendered at desktop and phone width with layout checks that fail. axe and Chromatic are proven; good-css, Terrazzo with
Stylelint, good-a11y and Impeccable's detector are experimental, and each says what would settle it. `eng scan` asks about design only
when the files show a web UI, and never by file hints in a `cli-ops`, `library-plugin` or `docs` repo. If yours is a component library,
record `shape: library-plugin` to keep it quiet. `eng catalogue` also takes several option ids in one call.

## 0.70.0 (2 Jan 2027)

Security is now a domain of its own. `verification/security` is split into four checklists: `security/supply_chain`,
`security/edge_and_abuse`, `security/app_and_ci` and `security/agent_trust`. Every option keeps its id. If a script names
`verification/security/<option>`, change it to `security/<area>/<option>`; `eng catalogue security` now prints the whole domain.
Your `eng.config.yml` still counts: with a reason, each pick under `decisions.security` carries over to its new area, and `eng scan`
says where to move it. An area it had no pick for is asked as a new question. `edge_and_abuse` and `agent_trust` are asked only when a
repo's files show they apply. New and experimental: `swarm-resilience`, for sign-in guessing spread over thousands of addresses, with limits
that follow the account, a kept list of public addresses, and blocking that waits for nobody. Three new traps: a removed Railway domain is
free for anyone to claim, Better Auth has no limit per account on password sign-in, and an alert by itself blocks nothing.
`install-firewall` is offered only to repos with JavaScript, and `eng scan --context` names the experimental options of an area that has
no default yet.

## 0.69.0 (2 Jan 2027)

Breaking for links: every `standard/**/*.yml` catalogue file is now a `.json` file with the same content, so a link to a raw
YAML file there no longer resolves. Change its ending to `.json`. Your `eng.config.yml` stays YAML and needs no edit, and no existing
one starts to drift. New: `eng scan --context` starts a review in one call, with the facts and questions, the default options that fit
the repo, the leverage leads, and a ready-made command for the traps of the tools the repo runs. `eng catalogue <areas or options>
--guide` prints only the why, guide, contract and pointers, and `--traps` only the traps and advisories. Options can say which
languages they are for, so a Python, Rust, Go or Blood repo with no JavaScript toolchain is no longer offered JavaScript-only options,
or asked about areas that hold nothing else. A `.blood` file at the root shows a Blood repo, and its typed errors settle
`verification/errors`. Fewer questions: `stack/install_shape` is dropped, and `delivery/release_cutting`,
`verification/agent_workflow` and `delivery/notifications` are asked only when a repo's files show they apply. The release default is
now `semver-tags-on-judgment`, and `changesets-semver` moves to experimental. `eng` opens only the areas a command needs, so lookups
and scans are faster. In `eng scan --json`, `facts.delivery` no longer has `package_private`, `package_bin`, `package_exports` or
`cargo_bin`.

## 0.68.15 (1 Jan 2027)

Three traps on `pnpm-supply-chain-defaults`. On pnpm 12, a security override misses a transitive dependency installed under
an `npm:` alias, so the vulnerable copy can stay in the lockfile: check the lockfile after adding one, and override each alias by its
own name too. pnpm 12 also ignores `!` entries in `minimumReleaseAgeExclude` and `trustPolicyExclude`, so list exact versions instead
of a wildcard with exceptions. Both are fixed in pnpm 13, which is still an alpha. And a repo that vendors a fork's archive or pins its
release binary can verify the build attestation in CI with `gh attestation verify`, so a file built on someone's machine or from an
unmerged commit fails. No option is added or changes state.

## 0.68.14 (1 Jan 2027)

Security: pin pnpm 12.25.0 or later. pnpm 12.23.0 to 12.24.x can install different files from a crafted tarball than npm
does, so a review or malware scan done with npm-based tools can miss what pnpm installs, and integrity hashes do not catch it
(GHSA-fjv5-c46m-mwj3, high). `eng scan` warns on it when a repo pins or installs an affected pnpm. `blood`, an experimental option,
needs 0.0.30 or later, which closes ten new advisories, two of them critical: among them `sql.or_all` matching rows outside a tenant
check (GHSA-g7fm-gc7q-44g5) and `pkg/tls/awslc` accepting SHA-1 and short RSA certificates (GHSA-mq3g-3x9j-x2rh). Linux arm64 now needs
Clang 18 or later. `eng scan` cannot warn on Blood, so check `blood --version` yourself. No option is added or changes state.

## 0.68.13 (31 Dec 2026)

Security: `blood`, an experimental option, needs 0.0.27 or later. In 0.0.26 and earlier a fetched package that declares
no capabilities could use the consumer's through derived code (GHSA-cjp6-mwgm-9966, GHSA-2vp4-jg9f-vfq2), and a small protobuf message
with many map entries could stall a server until its bindings are regenerated (GHSA-xh9g-vrx9-f333). In 0.0.23 and earlier, building an
untrusted repository on macOS could load its library into the linker (GHSA-xwp3-m7f9-496g). `eng scan` cannot warn on these, because
Blood is a compiler on the machine and not an npm package: check `blood --version` yourself. Also: `agents` 0.39.0 removed
`agents/ai-chat-agent`, `agents/ai-react` and `agents/schedule`; Neon and Cloud SQL now ship BM25 ranking inside the Postgres database;
and a revoked Bitwarden access token can keep reading secrets for up to an hour in an open session, so rotate the secrets too. No option is
added or changes state.

## 0.68.12 (30 Dec 2026)

Security: Bun needs 1.4.5 or later, and every executable an older version compiled needs a rebuild. Four high advisories are
fixed in 1.4.4 or 1.4.5: an out-of-bounds write in the bundled brotli decoder, which `fetch` reaches by default
(GHSA-663w-cv8g-jj2p), two in HTTP/3 (GHSA-p268-p2w7-qr8x, GHSA-cf8x-9m69-3gg3), and bundled root certificates that trust compromised
intermediates (GHSA-26q8-h657-pf84). `eng scan` warns on them when a lockfile installs the npm `bun` package. It does not read a Bun
version from `packageManager`, a CI step, an image or the machine, so check `bun --version` and those pins yourself. Also: Parallel's
MCP server is now `https://mcp.parallel.ai/mcp`, its older Search MCP is legacy, and Exa's current search modes run from `lite` to
`deep`. The mechanic skill now says to report a CI lead too small to act on as what past runs cost, never as a saving. No option is added or
changes state.

## 0.68.11 (29 Dec 2026)

New security traps on three defaults, each from a December 2026 incident or advisory. `split-build-oidc-publish`: GitHub
withholds stored secrets from fork pull requests, not from a pull request on a branch of the same repository, so keep publish, signing
and deploy secrets only in protected environments; and give no pull request preview, and no push to a branch alone, a way to publish.
`ci-oidc`: a leaked GitHub App private key keeps working after the maintainer's account is revoked, so move organization-owned apps to
OIDC federation and delete the key. `mcp-server-stateless-oauth`: redact error results too, because raw stderr or an upstream error
body can put a token into the model's context (GHSA-wmqp-mjqx-wrvr). No option is added or changes state.

## 0.68.10 (29 Dec 2026)

Security: `blood`, an experimental option, needs 0.0.24 or later. In 0.0.23 and earlier `blood check` accepted safe
code that reads or frees memory it no longer owns (five high advisories). Only the latest release gets security fixes, and
`eng scan` cannot warn on it, because Blood is a compiler on the machine and not an npm package: check `blood --version`
yourself. `pnpm-supply-chain-defaults`: pnpm 12.31.0 is now npm `latest`, so pin it or later. `psychoscript` 0.22.0 and
`oxfmt` 0.85.0 are rechecked with no change in guidance. No option is added or changes state.

## 0.68.9 (27 Dec 2026)

Lessons from building a production MCP server. `mcp-server-stateless-oauth` gains six traps and a sharper contract: accept any
HTTPS client metadata document when users bring their own agents; recheck consent, expiry and permissions inside each write's
transaction; clear OAuth grants in stolen-device recovery and database restore; leave write consent unticked, even after Back or
Forward; keep tools few, refuse stale writes and confirm high-consequence changes on a signed page; and test every client you promise
before refusing older MCP revisions. The mechanic skill and `llms.txt` now say to run `eng catalogue --find <topic>` before designing
any new subsystem, because `eng scan` stays quiet on optional areas. No option is added or changes state.

## 0.68.8 (26 Dec 2026)

One new experimental option, `verification/security/unknown-path-shield`, for any repo that serves HTTP to the public
internet: refuse unknown paths from one route list generated by the build, at the edge and as the app's first check, before any session,
database, limiter or render. A miss gets a small constant 404 that leaves nothing behind, and the origin refuses traffic that skipped the
edge. It names the traps found in Better Auth, axum, Vercel and Cloudflare, and stays experimental until a production repo proves it.
`convex-scheduler`: cap the length of a cron string a user supplies, because `@convex-dev/crons` 0.2.4 uses a cron-parser with an open
advisory and no fixed release exists yet. No option changes state, and no repo gets a new question.

## 0.68.7 (26 Dec 2026)

Two refinements to defaults. `effect-vitest-e2e`: a fourth law shape, an exhaustive TypeScript search that calls the
shipped pure rules on every reachable state of a bounded model, with its limits: steps around the rules are still modelled by hand, and
the search must agree with TLC before it replaces a TLC gate. `pnpm-supply-chain-defaults`: let a security fix through
`minimumReleaseAge` early only for a high or critical advisory the repo is really exposed to, after checking the release and its diff,
and only as an exact version; `pnpm audit --fix` adds such exemptions by itself unless you pass
`--no-add-release-age-exclusions` (pnpm 12.23.0 or later). No option is added or changes state.

## 0.68.6 (25 Dec 2026)

Sharper verification guidance, each claim run on the current release, and one `eng scan` fix. `vp-check`:
`oxlint --threads` does not cap `oxlint-tsgolint`, so set `GOMAXPROCS` too, and `--type-check` checks a file under one
`tsconfig.json`, so plant an error for each program before you drop `tsc --noEmit`. `vp-check-fallow`: pass
`--fail-on-weakening` on the command line, since a change can delete the config key and turn its own gate off; ban replaced packages
with `bannedDependencies`, and have a person review a change that only removes a ban, because it passes. `effect-vitest-e2e`: pure
decision kernels, three law shapes (stateful model, seeded grammar fuzzer, parity of old and new), permission tables proved by types
and a law, and `isolate: false` for pure laws. `tear` stays experimental, with the traps one trial of 0.4.0 measured. `eng scan`: a
`pnpm-lock.yaml` that pnpm's settings may pass over no longer settles a catalogue shift alone, so a repo with such a setting can get
one new `revisit` question. `blood` stays experimental and needs 0.0.23 or later, which fixes three high advisories. No option is added or changes state.

## 0.68.5 (25 Dec 2026)

New traps on three defaults. `pnpm-supply-chain-defaults`: pnpm before 12.31.0 turns `minimumReleaseAge` off for a whole
package when the registry leaves out one version's date; 12.31.0 also adds `pnpm permissions check` for CI and `unused: prune` for
stale approvals, and npm still has it under `next-12`. `better-auth`: before 1.7.32 an Email OTP verification code can sign in to an
already verified account with no password or second factor, and `adapter.delete` with an empty `where` deletes every row; neither has
a published advisory, so `eng scan` does not warn on them. `split-build-oidc-publish`: the PyMilvus 3.0.6 incident, and why the
publish environment needs a human reviewer that administrators cannot bypass. `nitro-ui` is checked against 0.8.0. No option is
added or changes state.

## 0.68.4 (25 Dec 2026)

Security: `vite-plus` needs 1.12.0 or later, in the lockfile and for the global `vp` CLI. The `pnpm-viteplus` entry, the
default, said 1.11.1, which can still run an untrusted repository's code (GHSA-wjh6-3hx9-jchm). From 1.12.0 a registry mirror set in
`NPM_CONFIG_REGISTRY` does not reach Vite+'s package-manager downloads; use `VP_PM_REGISTRY` or `~/.npmrc`. `eng scan` warns on
that advisory, and on two for repos still on pnpm 10 or 11, fixed in 10.34.10 and 11.28.5. The `mise` entry asks for 2026.12.17 or
later (GHSA-88vw-p7pp-r9v8). No option is added or changes state.

## 0.68.3 (25 Dec 2026)

Security: an app on Convex Auth v1 needs `@convex-dev/auth` 0.0.100 or later. The `convex-auth` entry said 0.0.99, which is
still open to account takeover. `eng scan` now warns on six more published advisories for the package, three of them critical, so an
app on 0.0.99 that passed the last scan is warned now. v2 is outside every affected range. For Svelte, Convex's docs now point to a
community adapter, `@mmailaender/convex-auth-svelte`: its v2 support is an alpha, and its stable release accepts only 0.0.87 of v1,
which is affected. `effect-tsgo` is checked against 0.80.0.

## 0.68.2 (24 Dec 2026)

The Fallow entry (`vp-check-fallow`) is for Fallow 4, whose new defaults let some gates pass that used to fail. On 4.0.0 a
change that only adds complexity passes `fallow audit` unless you set `complexity` to `error`, and `fallow dead-code` no longer
reports import cycles or boundary violations. The entry says how to migrate from Fallow 3 and how to check that every gate still
fails. Its commands were run on 3.59.1 and 4.0.0.

## 0.68.1 (24 Dec 2026)

`eng scan` no longer misses a security warning in several lockfile layouts. A `pnpm-lock.yaml` that pnpm's own settings may
pass over (`lockfile: false`, a `lockfileDir` elsewhere, a git branch lockfile) does not settle a version: the scan says
`could not tell`, with `why: pnpm-settings` in `--json`. To know this it opens `.npmrc` beside such a lockfile, reads four
lockfile settings and prints no value. An `npm-shrinkwrap.json` that lists no package or does not parse no longer hides
`package-lock.json`. A workspace member's own lockfile is read where the root's lockfiles do not show that they install the
member, and a folder named `null` no longer answers for a project without a lockfile. `microvm-sandboxes` stays the default
and names two published Firecracker escapes, CVE-2026-122192 and CVE-2026-99999, with their fixes. `blood` stays
experimental, with measured results from three command-line tools, the traps they met, and a narrower use: small offline
tools and agent hooks. The Fallow commands are for Fallow 3: stay on 3.59.1 until you migrate, since 4.0.0 renames commands and
turns some failures into warnings. Installing is a little faster.

## 0.68.0 (24 Dec 2026)

`eng scan --leverage` lists leads on slow CI and on upgrades. Workflow leads name sharded pull-request jobs,
pull-request workflows a newer push does not cancel, double push and pull-request triggers, jobs with no timeout, repeated
installs, and ESLint beside Oxlint. Each says what the workflow file shows, not what it costs, so check it against your CI
run history. Upgrade gains name a package you declare, or your exact `packageManager`, that resolves below a release its
vendor calls a step change, with the vendor's claim and source; upgrade to the latest stable release, not to the one the
gain arrived in. Without the flag, a repo with leads gets one line at the end of the report, and questions, drift, exit
codes and plain `--json` do not change. The mechanic treats these leads as optional work that needs proof, never as a
safety fix.

## 0.67.0 (24 Dec 2026)

SvelteKit is now a default, for an app already on it and for a new embed, small owned app or app with a tight
JS budget; `react-vite-tanstack` keeps new interactive product apps and apps already on React. `umami` and
`posthog-first-party-proxy` now split on feature flags and managed experiments, since Umami has opt-in session replay.
`e2e-runner` covers an app its users steer, not an HTTP API alone. A repo that recorded `react-vite-tanstack`,
`posthog-first-party-proxy` or `e2e-runner` is asked once to check that its pick still fits. Defaults the maintainers do
not yet run in production say so in `signal` (`--json`). Two failure modes are new: `runner-masking`, for more shards or
a bigger runner hiding repeated work, and `redundant-ci-work`. The mechanic measures CI work from run history and tries
the cheapest fix first.

## 0.66.0 (23 Dec 2026)

`eng scan` now warns on installed versions a published advisory affects. An `advisories:` block prints first:
the package, the version your lockfile resolves, the fixed version, the advisory id, its severity and the condition that
exposes a repo. It covers nested projects with a lockfile of their own, works offline, changes no exit code, and says
`could not tell` rather than guessing. It knows the advisories this release lists, for `vite`, `vite-plus`, `pnpm`,
`better-auth`, `@convex-dev/auth` and `convex`, so keep a dependency scanner in CI. An answer recorded under an area
key a release renamed, split or folded away no longer drifts when it still answers the new areas: `not-applicable`
under `native_terminal` now covers `mobile`, `desktop` and `terminal_ui`, and a `carried over:` block names what to
tidy up. `--json` gains `advisories` and `carried_over`. `stack/agent_sandboxes/psychoscript` is rechecked against
0.21.0.

## 0.65.3 (22 Dec 2026)

A security patch for `stack/auth/better-auth`: with the phone-number plugin, `better-auth` before 1.7.16
(and 1.8.0-beta.0 to beta.4) saves a phone number before anyone verifies it, so an attacker who saves a victim's number
receives the victim's sign-in (GHSA-q747-mqgr-4gh7, high, 22 Dec 2026). Require `better-auth` 1.7.16 or later, or
1.8.0-beta.5 on the beta line, and clear saved numbers that were never verified. `stack/ai_llm/cloudflare-agents-sdk`
is checked against `agents` 0.38, and its recovery trap is corrected: `AIChatAgent` recovery after an eviction is
always on in `@cloudflare/ai-chat` 0.13.0, and a turn that must not resume returns `{ continue: false }` from
`onChatRecovery`. `stack/package_manager/pnpm-viteplus` gains a trap for GHSA-jg5c-8mvg-5wph (critical): pnpm 12.0.0 to
12.9.x can let a dependency write files outside the store when `enableGlobalVirtualStore` is on, so pin pnpm 12.10.0 or
later. The upstream watch moves to `agents` 0.38.

## 0.65.2 (22 Dec 2026)

A catalogue refresh for `stack/language/blood`, which stays experimental. Blood published its compiler:
v0.0.19 (22 Dec 2026, MIT) is its first public pre-alpha, with a self-hosting compiler, standard library and
first-party packages in the repository and archives for macOS arm64 and Linux x86-64 and arm64. The option now
records what Blood offers (incremental checks and tests, services declared with `needs` and swapped in tests with
`provide`, shrinking property tests, a finite model checker, structured concurrency with a deterministic scheduler,
native UI, SQL and HTTP libraries, and a version-matched agent skill) and why it stays experimental, from the
project's own security policy: no backward compatibility before 1.0, known ownership-checker gaps, unaudited
cryptography and TLS, untrusted `.blood/` caches, `std.SecureMap` for untrusted keys, and archives to check against
`SHA256SUMS.txt`. New pointers lead to the agent skill, the security policy and the release. `anomalyco/blood`
joins the upstream watch.

## 0.65.1 (22 Dec 2026)

A security patch for `stack/package_manager/pnpm-viteplus`. Four high-severity Vite+ advisories (18 Dec
2026) let an untrusted repository run code through `vite-plus` 1.11.0 or earlier: a package-manager download from a
registry its `.npmrc` names (GHSA-9hp4-wvx6-pwcw), an unpinned download shared with the global `pnpm` shim
(GHSA-ff83-cvp9-h5h3), Tab completion running its `node_modules/vite-plus` (GHSA-h9gv-f842-2hfx), and `vp migrate`
or `vp --version` loading its `.pnp.cjs` (GHSA-w3fr-4c3g-xhw3). The floor rises from 1.5.1 to `vite-plus` 1.11.1,
in the lockfile and for the global `vp` CLI; from 1.11.1 a registry mirror set only in the project's `.npmrc` moves
to `~/.npmrc` or `NPM_CONFIG_REGISTRY` for that download. No area changes epoch and no scan rule changes.

## 0.65.0 (22 Dec 2026)

A minor release. `stack/native_terminal` is retired and split into three optional areas: `stack/mobile`
(`expo-react-native` default; `nitro-ui`, NitroUI from Margelo, and `effect-ui-native` experimental), `stack/desktop`
(`electron` default; `rune` experimental) and `stack/terminal_ui` (`opentui-effect-cli` default; `effect-ui-opentui`
experimental). A record under `native_terminal` is drift that names the pick each old option became in each new area,
and the config schema describes the move. `eng scan` treats mobile, desktop and terminal UI folders and packages
(Expo, NitroUI, Electron, Tauri, OpenTUI) as file hints only, so they wake an undecided area but never rebut
`not-applicable`. Every rule that names an option still reads what 0.62.1 read.

## 0.64.0 (21 Dec 2026)

A minor release. `stack/agent_surface` is rebuilt on the MCP 2026-07-28 revision and becomes a checklist
at epoch 2. `cli-json-codemode-mcp` splits into `cli-json-skills` (default) and `mcp-server-stateless-oauth` (default:
stateless Streamable HTTP, OAuth 2.1 with Protected Resource Metadata, Client ID Metadata Documents and audience-bound
tokens, gated in CI by the MCP conformance suite and authorization denial tests). `mcp-local-stdio` is proven and
`mcp-legacy-sse-dcr` is superseded. A record of the old option is listed as superseded and asked to revisit, never
drift. `eng scan` treats the MCP SDK and the Better Auth and Cloudflare OAuth packages as file hints only, so they wake
an undecided area but never rebut `not-applicable`.

## 0.63.0 (21 Dec 2026)

A minor release. A catalogue shift can now carry `applies_to: python` and `settled_by`: the four 0.56.0
Python shifts wake only a Python repo, and the `stack/data` Convex shift wakes nothing once the lockfile, else every
declared spec, is at 1.48.0 or later. `eng scan` now sees Python from `.py` files and PEP 723 headers, SvelteKit,
Drizzle, R2 and S3 storage as file hints that wake their area, nested e2e configs, `bun test` and `node --test`, and
GitHub Release workflows. Every rule that names an option reads what 0.62.1 read, so nothing new drifts a record. It
names the other gates of a repo with no PR workflow, labels ESLint, Biome and fallow config that no package script runs
as config only (the tool still counts), reports another tool's `eng.config.yml` as foreign, and groups records under
folded areas. An optional `shape:` (`app`, `static-site`, `cli-ops`, `library-plugin`,
`docs`), never inferred, quiets the areas a shape has no use for. eng runs on latest, so the scan calls an `eng.version` pin
droppable and a far older one stale. No area moves epoch.

## 0.62.1 (20 Dec 2026)

A patch release. `delivery/ci_runners/boat` now says its machines run only in European data centres,
with no US or Asia region, and points at its compliance page, instead of naming three countries. Three Railway
pointers in `stack/object_storage`, `delivery/environments` and `delivery/pre_prod_gates` follow the docs to their
new paths. No area moves epoch.

## 0.62.0 (20 Dec 2026)

A minor release. Five optional areas: `stack/ai_llm` (`effect-ai` and `convex-agent` default,
`vercel-ai-sdk` and `cloudflare-agents-sdk` proven, `tanstack-ai` experimental), `stack/agent_sandboxes`
(`microvm-sandboxes` default), `stack/agent_surface` (`cli-json-codemode-mcp` default), `stack/search`
(`postgres-search-pgvector` and `convex-search-rag` default, `typesense-meilisearch` proven) and
`delivery/feature_flags` (`db-backed-flags` default, `posthog-flags` proven). `tanstack-ai` and `psychoscript`
move out of `stack/backend`; a record of either there is drift that names the new area. Refreshes: TanStack Start
1.0, Effect 4 long-term support, tear 0.4.0, Aikido Zen Sidequest and Cloudflare AI Labyrinth, a budget rule for
browsing agents, expand-and-contract migrations and restore drills. Default and proven options now point only at
skills their vendors publish, and `agent-skill-integrity` and the mechanic skill say to install a skill only from its
vendor and read it first. No area moves epoch.

## 0.61.0 (19 Dec 2026)

A minor release. `stack/secrets/ci-oidc` now covers an organization-owned GitHub App as an OIDC
recipient: `actions/create-github-app-token` v3.5.0 or later, given `client-id` and no `private-key`, trades the job's
token for an installation token, and `eng scan` counts that step as federation only in that mode. New experimental
option `delivery/ci_runners/depot`, and Depot network policies join `delivery/ci_gate/ci-egress-firewall`.
`delivery/product_analytics` gets two defaults scoped by `when`, `umami` and `posthog-first-party-proxy` (with
cost traps in its `how`), so every area now has a default. Live eval runs of the codex runner start inside a
bubblewrap jail that hides the eval answers and any other copy of the standard; `docs/lifecycle.md` documents it and
its caveat that Codex's own sandbox cannot nest inside it. No area moves epoch.

## 0.60.0 (19 Dec 2026)

A minor release. Options now take one of five states: `default`, `proven`, `experimental`,
`superseded` and `rejected` (adopted is now default; each watchlist or bake-off option is now proven,
experimental or superseded). `eng catalogue --summary` prints default options in full and proven ones by id, and leaves
the rest to the drill-downs. `eng scan` lists recorded experimental picks under `experimental:`, and recorded or
detected superseded picks under `superseded:` with what replaced them; only a rejected option raises `migrate`. A
superseded option names its replacements in `superseded_by`, and `how:` is limited to default and proven options.
`verification/state_machines` and `verification/garbage_collection` fold into `verification/codebase`, now a
checklist, and
`coderabbit-cli` moves to `delivery/review_triage` as superseded: a record under an old key is drift that says where it
went, never a crash. `stack/research_tools` is optional. New options: Clerk Billing, Railway Buckets, Convex file
storage, Redis queues, mise, Umami and Notion; Bun 1.5 facts refresh the Bun entries. Six areas move to epoch 2, waking
only outside-catalogue records. `docs/lifecycle.md` documents the states and the Agent-First Scorecard.

## 0.59.1 (18 Dec 2026)

A patch. `eng scan` no longer raises false drift on `delivery/ci_runners` for a repo that records
`local-webhook-dag`, keeps `.ci/checks.json` and also has a `self-hosted` workflow: the check graph now names the
conductor under that record too, and still never contradicts any other record. Also: the eval probe accepts a file
whose name starts with `..`, one eval twin must fail exactly its own check, and a scan test no longer depends on the
host's temp folder. No option, area or state changes.

## 0.59.0 (18 Dec 2026)

A minor release. `eng scan` raises drift when a recorded contract disagrees with the repo: an
`AGENTS.md` over 200 lines under `verification/prose/short-agents-md`, and missing folders or Convex functions outside
`packages/backend/` under the layout options. Eight areas become optional and wake only when detected or recorded, with
new detectors for Convex crons, systemd user timers, Convex workflow and workpool, S3 clients and PostHog; the JS-only
areas stay quiet in a Python, Rust or Go repo. `stack/crons/systemd-user-timers` and
`stack/hosting/single-host-release-bundles` are adopted (both areas move to epoch 2),
`verification/security/uv-supply-chain-defaults` enters bake-off, and the new optional area `stack/tool_manager`
watches `anomalyco/thorn`. Also: a Node.js 26 `JSON.parse()` trap (26.15.1 or later in 26.x), new failure-mode
sources, stricter pointer validation, and the mirror drops its workflow for closing outside pull requests.

## 0.58.2 (18 Dec 2026)

A patch of security traps, each checked against its primary source.
`stack/edge/cloudflare-workers-alchemy` seals secret-bearing Alchemy state with client-side `StateEncryption` and a KMS
key from a separate admin-only stack, since the default Cloudflare state store hands secrets back to any holder of its
bearer token; `delivery/ci_gate/split-build-oidc-publish` adds that an environment with no branch rule, no required
reviewer and no custom protection rule lets a job on any branch read its secrets (Redis, 14 Dec 2026);
`delivery/ci_gate/ci-egress-firewall` notes that an egress allow list does not stop encoded secrets printed into a
public log (`bex-co/bex`, 15 Dec 2026); `stack/auth/convex-auth` sets a brownfield v1 floor of
`@convex-dev/auth` 0.0.99. No option is added or changes state.

## 0.58.1 (18 Dec 2026)

A patch that writes one principle into three adopted options: when a bug slips through, add a
deterministic check that makes its whole class impossible, not another review round.
`verification/codebase/repo-walls-ratchets` adds that reflex to its why and contract (a property or law test, a
stateful interleaving test, a formal invariant, an exhaustive type boundary or an AST lint rule, seen to fail against
the bug and kept in CI); `verification/human_review/human-review-lightest` covers human and LLM review alike, as one
light pass; `delivery/review_triage/review-triage` ties its single advisory pass to the same reflex. Text only: no
option is added or changes state.

## 0.58.0 (17 Dec 2026)

A minor release that gives each catalogue area its own file, `standard/<domain>/<area>.yml`, listed in order
by `standard/<domain>/_domain.yml`, and ships JSON Schemas in `schemas/` for the area, domain and failure-mode files
and for a repo's `eng.config.yml`. Every standard file names its schema on its first line, so an editor with the YAML
language server flags a wrong field as you type; add the same line atop your `eng.config.yml` (docs/lifecycle.md,
Layout and schemas). Every `eng catalogue` view and option lookup prints byte for byte as before; `eng scan`'s drift
note for an unknown option or area, and `eng --help`, now name the new files. The release gate also compares an
option's fields at every depth. No option changes state and no dependency is added.

## 0.57.0 (17 Dec 2026)

A minor release that rebuilds the mechanic evals on outcomes instead of wording; `eng` and the graph do not
change, and no dependency is added. Track A scenarios let the agent edit an offline copy of a fixture and grade the
files it leaves with executable oracles (`eng scan` on the result, a dotenv parse, its e2e test against a mock runner,
its import-boundary wall on its own fixture), each proven on a clean twin and defect twins; agent code runs under
Node's permission model inside bubblewrap, and CI now runs Node 24. Track B scenarios are
read-only audits graded by a blind judge from the other model family under a strict JSON Schema, with every quote and
citation checked, calibrated on golden, planted and flawed-probe reports; each trap fixture gains a clean twin. The
eval-only YAML block and every prose regex grader are gone. `npm test` now requires a live-run receipt for the hash of
everything a model sees; the first receipt is codex judged by Gemini. `brownfield.md` says `outside-catalogue` is for
a tool the catalogue lacks, never a folder layout, reopens a recorded decision the files contradict, and never keeps a
tool whose code breaks its `how.contract`; `greenfield.md` records every fitting adopted verification default.

## 0.56.2 (17 Dec 2026)

A patch that puts a deterministic safety net under `npm test` and fixes what it found. `eng scan` reads a
Gemfile of unterminated `=begin` lines in linear time, finds a TOML table header with spaces inside its brackets
(`[ tool.ty ]`), reads pytest's `pyproject.toml` tables outside comments and multiline strings, runs its machine
check through the reader it was given, and its help lists ty's baseline among the ratchet baselines. New tests check
the decision model against a reference written from `eng scan --help` on every combination of area shape, option
state, detection, record, stamps, shifts and day; run scan on an in-memory repo through an audited reader (reads only,
never a `.env` file) with metamorphic laws; property-test the line parsers, cross-checked with Python's `tomllib`;
and run every `eng scan` and `eng catalogue` flag sequence up to three tokens in process. `bin/eng.mjs` now runs
`main()` from `lib/cli.mjs`. No option changes state, no area changes epoch, and no dependency is added.

## 0.56.1 (17 Dec 2026)

A patch for Python and shell operations repos and a CRITICAL Vite advisory.
`stack/package_manager/pnpm-viteplus` gains a trap for GHSA-p4f5-76q4-ffq7: a Vite dev server exposed with
`--host` or `server.host` runs code sent in a request, so require `vite-plus` 1.5.1 or later (Vite 8.3.7, 8.2.6,
8.1.7, 7.3.8 or 6.4.6 or later on its line) and keep the dev server on loopback. `eng scan` now records `uv` as the
package manager fact when `uv.lock` is the only toolchain lockfile, counts a JS project in a workspace member or
runtime folder as a JS toolchain, names `delivery/ci_runners/local-webhook-dag` from `.ci/checks.json` while the
record has no `ci_runners` entry (never against a record), and sees Ruff, ty and ShellCheck in
`verification.static_tools` and ty's baseline in `verification.ratchet_files`. In a Python repo with no JS
toolchain, Ruff, ty and ShellCheck together name `ruff-ty-shellcheck`, and pytest with Hypothesis names
`pytest-hypothesis`. The seven options adopted in 0.56.0 gain `how:` contracts and traps checked against their live
sources, among them uv's `[build-system]` install and `--frozen` versus `--locked`, ty's first-party search roots,
ratchets that fail on a stale ceiling, pytest's `--import-mode=importlib` for test file names with an extra dot, and
webhook checks for private repos and same-repo heads made in code. `python-bash-check` keeps the full suite before
merge for hermetic repos only. No option changes state.

## 0.56.0 (16 Dec 2026)

A minor for Python and shell operations repos. New adopted options: `stack/language/python-stdlib`
(Python 3.12+ standard library scripts for CLI, automation and operations repos with no web UI),
`stack/package_manager/uv`, `verification/static_analysis/ruff-ty-shellcheck` (Ruff, ty and `shellcheck -S
error` behind JSON suppression ratchets), `verification/verification/pytest-hypothesis` (pytest-xdist capped at 4
workers on shared hosts), `verification/check/python-bash-check`, `delivery/ci_runners/local-webhook-dag` (a
local webhook conductor running each repo's `.ci/checks.json`, for trusted operations repos only) and
`delivery/notifications/slack-one-way`. `karva` joins the watchlist, and `hark` (Sidetone) leaves the
catalogue, so a repo that recorded it gets a drift question and re-picks. Those seven areas move to epoch 2, waking only `outside-catalogue` records. `eng scan`
detects `uv` from `uv.lock` in a repo with no JS toolchain, and a stdlib-only Python repo, and lists `.ci/checks.json`
under infra without letting it contradict a record. It keeps a non-web Python repo's web and app questions silent until its files or record raise them. The outside-catalogue eval is now a Go CLI.

## 0.55.1 (16 Dec 2026)

A patch for betterleaks 2 and moved sources. `verification/security/secrets-history-scan` now scans
staged changes by piping an uncolored `git diff --cached` into `betterleaks stdin --git-diff --redact`, as the hook
betterleaks ships does (v2 has no `git --pre-commit --staged`), adds `--include=merges` for merge patches, and
passes `--config` and `--ignore-file` explicitly, since v2 loads neither from the repo. Rune references follow the archived
opencode-rune repo to `packages/desktop` in anomalyco/opencode, and the TimescaleDB editions pointer follows Tiger
Data's new docs URL. No option changes state. Under Codex's read-only sandbox, the eval shim now logs each `eng`
call and its exit status to a FIFO the harness holds open, so a call recorded there survives Codex's cut of long
output. The FIFO's capacity varies by host; calls past it fall back to a stderr report, which counts only when it is
captured in command output, and the run notes those. A call whose arguments are clipped at 4,000 bytes never earns
credit. The codex runner defaults to `gpt-6-luna` at `high` effort, `--model` and `--effort` override it, and
the scorecard records both. The brownfield playbook now says an option the repo does not meet yet is never recorded,
a trap names the file that causes it, an `.env*` trap is checked by a line count that prints no line, a kept
working pick is recorded by its own option id, and each area the repo's shape rules out is recorded as not
applicable on its own line. The eval's verdict block maps the report's Record as-is, Keep and Not applicable lines to
picks, one entry per area, and each trap hit to a trap under the file that causes it. The single Convex app eval
fixture now has `packages/domain`, so it meets the layout it is graded on.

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
