# Brownfield: the architect's verdict

The goal is the review a principal engineer writes from inside the repo: a short verdict, then a few big calls, each a
decisive end state backed by numbers you measured, in landing order. A plan someone can execute, not a list of findings.

## The altitude bar

- **Calls, not patches.** A call changes where something lives, who owns it, or what model the code runs on. "Rename
  this", "add a null check", "split this file" and lint findings are never a headline: only evidence under a call, or nothing.
- **The evidence sets the count.** Usually 3 to 7 calls; one is right when one change resolves the evidence. Never add
  a call to fill a quota; more than 7 means you are listing findings: group related differing default areas under one.
- **Decisive.** Each call states one end state. "They are bets, not options." No menus, no "consider".
- **Measured.** Every claim has a count, a `path:line` or a `git log` figure you re-measured yourself; an earlier number is a lead.
- **Two tiers.** Never pitch a stack rewrite at the weight of a security fix.
  - **Tier 1, the safety floor: fix now.** Exploitable advisories and version traps, missing secrets scanning, broken
    CI gates, unguarded data-loss or auth holes, and a `rejected` option whose `why` is a security or data-loss hazard.
    Blast radius never excuses these.
  - **Tier 2, stack, layout and paradigm shifts: an opt-in bet.** A package-manager, monorepo-layout or paradigm rewrite
    across working code. Default to a *Keep* line with its reopening trigger, recording the pick by its option id, or as
    `choice: outside-catalogue` with `using:` only for a tool the catalogue lacks; a layout no option names records nothing.
    Make it a call only when a `migrate_when` trigger fired, measured pain argues for it, or the owner asks. Any other
    `rejected` option in use is a Tier 2 removal call, never a keep.

## Diagnostic instincts

- **Measure what hurts first**, before any rewrite: CI duration, build and boot friction, test and eval reliability, version age and ownership sprawl.
- **Stale baseline or wrong architecture.** A stack that fits but is stale or uninstrumented gets the latest release and a
  clean baseline, then a re-measure. One that is wrong even at latest gets a rebuild onto the standard's pick and a swap at verified parity.
- **Latest X, never stale X.** Before a Move or Stay call on a framework divergence, read X's live releases and docs,
  then weigh latest X, a rebuild onto the standard's Y, and current X as it is. A stale X against the current Y is no call.
- **Two-sided calls, no rubber stamps.** Never record a legacy or divergent choice to reach `questions: 0`, and never
  push the standard by rote. Each major divergence is a call before hygiene. A `rejected` pattern's call is removal,
  citing the catalogue's `why`. A framework that is neither a default nor a fitting proven option gets "Move to Y because ..." or "Stay on X over Y because ...",
  citing a measured repo fact and a live upstream one.

## 1. Work in four passes, and read the graph

0. **Preflight.** Read the scan's `git:` line. When HEAD differs from `origin/<default>`, say so at the top and check
   each gap against trunk (`git log HEAD..origin/<default>`, the file on trunk) so a fix trunk already holds is not a
   current gap. Keep local install drift (stale `node_modules` against the lockfile) out of the calls: it is a reinstall.
   A `baseline pass:` line, or an `undecided, files already show an option` block, marks confirm-and-record areas, not gaps.
1. **Inventory.** `eng scan` (its `advisories:` block first: each is a Tier 1 candidate once its condition holds in the code), `eng catalogue --areas`, `eng catalogue --summary`, then step 2. Take each count the scan prints; never count by hand.
2. **Domain sweeps**, stack, then verification, then delivery: `eng catalogue <domain>`. For each default or proven tool
   the repo runs whose option has `how:`, run `eng catalogue <domain>/<area>/<option>` and open every file its `how.contract`
   and each `how.traps` entry touch (config, workflows, the code that calls the tool). A trap hit is evidence for a call,
   and a *Traps checked* line naming the file that causes it (the script or workflow passing a flag, the env file).
3. **Failure modes.** `eng catalogue --failures`; grade every entry wall, ratchet, prose-only or uncovered, with evidence.
4. **Synthesis, then a second read.** Write the document (step 5), then reread it fresh and read-only: no *Record as-is*
   line overclaims, every failure mode has a row, and every installed tool with `how:` has a *Traps checked* line.

**Record as-is only on a full match.** An undecided area goes under *Record as-is in `eng.config.yml`* only when the
code, layout and enforcement already satisfy a default or proven option's `name` and its `how.contract` where it has
one, never because its `when` fits. A flat `src/convex/` is not `verification/boundaries/single-convex-app-layout`, which needs `apps/web`,
`packages/backend` and `packages/domain`. Workflow YAML alone is not `delivery/ci_gate/github-gate`, which needs an
active ruleset or branch protection rule. A partial match differs from that option: a call or a named step.
Reopen any recorded decision whose `reason:` or choice the files contradict (a suppression with no reason under
`repo-walls-ratchets`, an oversized `AGENTS.md` under `short-agents-md`): call it a revisit and cite the evidence. A
reason after `--` on the suppression itself (`// oxlint-disable-next-line <rule> -- <reason>`) is a stated reason. Never
keep a default or proven tool as-is when its code breaks the option's `how.contract` (`.filter().collect()` on Convex is a Tier 1
fix), and run `eng catalogue verification/boundaries` before calling a layout unlisted.
An option eligible to record (never `rejected`) that the repo fully meets is recorded even when a call improves it.

## 2. Measure what the scan cannot see

Read-only. Nothing installed, built or run. Note the branch, how far it has diverged from trunk, and the commit you
measured at; pin that commit and say so if the product moves faster than you can measure. Never print an `.env*`
line; count its traps (a bare `KEY=`, per the option's `how.traps`) for each schema key with `grep -cxE 'KEY=[[:space:]]*'
.env.local`, a number that is a lead, not a finding (a multiline value can match). Measure at least these:

| Look for | Measure |
|---|---|
| Ownership lines | Each core entity: which stores hold it, which code writes it, any id that points into another database |
| Runtime sprawl | Every place that makes business decisions: app functions, route handlers, SQL functions, automation platforms, ops scripts. Count each |
| Hand-built distribution | Mirrors, leases, backoff timers, quarantine, shadow comparisons, sync crons between stores |
| Error model | `throw new Error` against typed errors, bare `catch {`, clients matching on error message text |
| Effect and validation model | How many schema or validation systems; retry policy as per-file constants; where config is read |
| Domain shape | Flat folders by file count, largest modules by lines, exported functions with no caller, status flags patched from many places |
| Process bloat | Files under `docs/`, agent and harness folders, `AGENTS.md` lines with no observed failure behind them or that a check could enforce, its commit count, the most-changed files in `git log` |
| Verification wiring | Which tests and e2e suites CI actually runs; checks that pin a count instead of a behaviour; for each repo-owned wall, the fixture or test that shows it fail, or none (then its call's first proof step plants a violation and watches the wall fail) |
| CI and loop work | If the scan prints `leverage:`, run `eng scan --leverage`. Its leads are Tier 2 at most, under the proof gate; report one that fails it at most as what past runs cost, never as a saving or a call. Each upgrade gain gets a call or *Keep* line naming both versions and the vendor's claim. From existing history, never a benchmark loop: **Cash** (billed minutes, price), **Capacity** (summed job-minutes, CPU-seconds and peak RAM per run) and **Wait** (median push-to-verdict minutes). With no history, write "CI cost unmeasured". Minutes a past run took are measured; a call's build time is an estimate and stays out |
| Failure modes | Each entry of `eng catalogue --failures`: wall (a repo check catches it and was seen to fail), ratchet (a wall on every new line beside a tracked legacy baseline that only shrinks, such as the scan's `ratchet baselines`, with the check that rejects growth seen to fail), prose-only (a rule in `AGENTS.md` or review only) or uncovered. In a read-only audit, a committed test that makes the growth check fail (cited `path:line`) counts as seen to fail. Every uncovered one lands in a call or under **Stop now** |
| Dead references | Commands, scripts or tools the docs name that no longer exist |
| Verification loop | The scan's `pstack:` line: repo `verify-*` and formal verify skills, and whether a schedule runs them and `maintain-verification-skill`. Open each skill and check its feature map against the app's current routes and commands |

**Free baseline scanners.** Step 2 runs none. For a number reading cannot give, name one as a call's proof step, or run them as a step of their own if the lead asks:

| Gap | Scanner | Catalogue |
|---|---|---|
| Dead code, import cycles, duplication | Fallow | `verification/static_analysis/vp-check-fallow` |
| CI workflow security | zizmor | `verification/security/zizmor-workflow-scan` |
| Secrets in git history, with live validation | betterleaks | `verification/security/secrets-history-scan` |
| Install-time supply chain | Socket Firewall Free (`sfw`) or Aikido Safe Chain | `verification/security/install-firewall` |
| Repo-wide dependency, code, secrets and IaC scan | Aikido free tier | `verification/security/aikido-platform` |
| Convex deployment health: OCC conflict retries and permanent failures, transactions near or over the 16 MiB read and 32,000-document scan caps | `npx --no-install convex insights --json --deployment-name <name>`, naming the existing Cloud deployment (the fetch reads health data over a fixed recent window; `--details`) | `stack/data/convex` |

`convex insights` runs only where `convex` is installed, the reviewer is logged in (`npx convex login`) and the deployment is on Convex Cloud: the CLI refuses a deploy or project key (exit 1, before it fetches insights), but a deployment's deploy key in `CONVEX_DEPLOY_KEY` (production or dev) set beside `CONVEX_OVERRIDE_ACCESS_TOKEN` fetches insights for the key's deployment and ignores the named one, so unset `CONVEX_DEPLOY_KEY` first; without `--deployment-name` (bare, or with `--prod`), resolving credentials can call Convex's provisioning endpoint; and a self-hosted backend has no insights data. Where any of that fails, record "deployment health unmeasured"; never count it as a pass.

## 3. Turn measurements into calls

Group the evidence by the end state it argues for. Each group is a call. Map it to the catalogue by naming the area and
the default option it lands on (`stack/system_of_record/one-system-of-record`, `stack/business_logic/versioned-domain-code`,
`verification/boundaries`, where one product app on Convex picks `verification/boundaries/single-convex-app-layout`, and
more than one product app, or a web app with its own server API, picks `verification/boundaries/canonical-layout`, and so
on). A call with no catalogue home goes in the gaps section as your labelled judgment.

`verification/agent_workflow/pstack-verification-loop` lands as a call or named step whenever agents build the repo.
End state: PStack is in the agents' harness (the `pstack:` line counts skill folders only, so check for a plugin;
`poteto-help` orients); a working `verify-<app>` skill drives the real app (kept, or made with `create-verification-skill`)
and runs with `maintain-verification-skill` daily or weekly; where concurrency, retries, state machines or a costly
invariant live, `create-formal-verification-skill` adds a formal check `maintain-formal-verification-skill` maintains.

**Outside the catalogue.** For `X (outside catalogue)` or any unlisted stack, say plainly: "It looks like you're using
X. The standard has no catalogue data on X yet. You can keep X (`choice: outside-catalogue`, `using: X`, a reason and
recheck trigger), or here is what the standard suggests for this kind of app and the measured blast radius of a parallel rebuild + parity swap."
Never block on X or invent a rule for it. A kept X goes in catalogue gaps with that reason and trigger, never as `choice: X` (drift).

List every area where the repo's current choice is neither the default nor a proven option whose `when` fits. A full
match of a fitting proven option is no gap: record it as-is. Each other one lands as a
call, a named step in the sequence (last where the port should be last), or a Tier 2 *Keep* line. Never drop one silently.
A kept working pick is recorded by its own option id, never the default target's; silence is no keep. An undecided
area the repo's shape rules out (`stack/billing` for a tool that takes no payments) gets a *Not applicable* line.

Every call has:
- **Tier.** 1 or 2, per the altitude bar. Tier 1 calls come first.
- **End state.** What is true when it is done. Concrete enough that a builder knows when to stop.
- **Why.** The measured evidence. Lead with the number that would surprise the owner.
- **Kills.** What gets deleted: services, tables, scripts, folders, findings from any earlier review it resolves.
- **Blast radius & mode.** The files, modules and routes it touches (counted), the order it lands in, and the mode:
  `in-place`, or `parallel rebuild + parity swap` (build the clean replacement beside the legacy code with PStack and
  the repo's verification skill, prove full parity, then cut over and delete the legacy code in one wave).
- **Proof gate** (when the call is a bet). The smallest build that proves it first, and the only allowed retreat.
  A performance call also needs all of: its step is 25%+ of the loop; it saves 2+ minutes of median
  wait or $50/mo; it pays back 3x its cost, counted in runs; and planted bugs still fail the checks after it.
  At most one per audit unless the owner wants more. "No breakthrough found" is valid.

## 4. Sequence: order by what makes the next call cheaper

0. **Tier 1 floor first,** in-place, before any Tier 2 call.
1. **Subtract and instrument first.** Delete process bloat, dead code and uncalled functions; wire observability.
2. **Ownership next.** One system of record, then logic into versioned domain code with its data, one flow at a time.
3. **Models with ownership.** Error, effect and domain models convert in the change that moves each module, once.
4. **UI and framework ports last**, so a port never carries code that is about to die.

**Slow CI or a slow loop** is a Tier 2 call, after every Tier 1 one. Take the first that works: delete the work, stop
repeating it, use the native tool's feature, compress tests (planted bugs still fail), replace the tool, buy a faster runner.

## 5. Deliver: this template, with the verdict under 200 words and the whole document under about 3,000

```markdown
# <repo>: the architect's verdict

Read-only review of <repo> on branch `<branch>`, at `<sha>` (`<behind>` commits behind and `<ahead>` ahead of `<trunk>`). Every number below was measured with <tools>. Nothing was installed or run.

## The verdict
<One paragraph. What the product is, what is structurally wrong, the two or three numbers that prove it, the one
thing that is good. End with: "My calls are below. They are bets, not options.">

## Call 1 (Tier 1). <The end state, as one sentence.>
<**End state.**, **Why.** (counts, `path:line`), **Kills.** and **Blast radius & mode.**, each as step 3 defines it.>

## The sequence
<Numbered steps. Each names its calls, its mode and what it deletes.>

## Record as-is in `eng.config.yml`
<One line per undecided area whose code, layout and enforcement meet a default or proven option's name and how.contract, with the evidence.>

## Keep (Tier 2)
<One line per working pick that is neither a default nor a fitting proven option, with no trigger fired: the record, the measured reason, the reopening trigger.>

## Traps checked
<One line per installed tool with `how:`: its option, then each trap hit (`path:line`) or clear, with the files read.>

## Failure modes
| id | grade | evidence |
|---|---|---|
<One row per `eng catalogue --failures` entry, none skipped: wall, ratchet, prose-only or uncovered, with `path:line` or the check.>

## Not applicable
<One line per undecided area this repo has no use for, as `<domain>/<area>`, with the measured reason; never one line for several.>

**Stop now.** <Bullets: what nobody adds from here on, each enforceable by a check where possible.>

## Where the catalogue is wrong or silent
<Area by area. "Not stated in the catalogue." plus your labelled judgment. These are proposals for eng-standard.>
```

Deliver the full verdict document in one pass. In the decision-recording follow-up, walk the lead through it one call at a time.
Read each option's full `why` and get the lead's answer before the next call. Record each accepted call under `decisions.<area>`
with the evidence as its `reason`, each inapplicable area the lead accepts as `choice: not-applicable`, with its reason,
and each kept stack the catalogue lacks as `choice: outside-catalogue` with `using:` (what it runs) and `reason:`. Never
record an option the repo does not run in full, such as `vp-check-fallow` without Vite+ or `typescript-effect` for plain TS.

**Revisit, recheck and rethink.** `revisit` (a shift since the record's `reviewed_epoch`) and `recheck due:` (its
`recheck_when` is the note) take one path: read the shift notes, the default options' `why` and live `pointers` (an
outside X's live releases too), and measure the default `when` against the code. No fit: **keep**, with a `reason`
naming the fact that holds and the shift weighed. Same family (Effect v3 to v4): an **in-place** call. A new model: a
**two-sided call** per step 3. A tool the catalogue now carries: its id, no `using`. Stamp `reviewed_epoch` and
`reviewed_on` when the lead accepts, never without a measured reason. A **rethink pass** (`eng scan --rethink`, on
request) takes each revisit, recheck-due and standing entry this way, re-measures each not-applicable area, and reopens
settled picks only on contrary measurements.

## Example call (synthetic: the repo, paths and numbers are invented; keep client data out of shared examples)

> ## Call 2 (Tier 2). Postgres owns every invoice. The search index becomes a copy that one writer rebuilds.
>
> **End state.** An invoice is one Postgres row. One worker writes the search index from it and nothing else writes
> the index. `billing-sync` and both reconciliation crons are gone.
>
> **Why.** Invoices have three writers now: `api/` (9 update sites), `worker/` (4) and `billing-sync/` (6), found
> with `rg -c "invoices.update"`. One checkout handler reads status from the index, not the database
> (`api/src/pay.ts:40-52`). The catalogue rejects `stack/system_of_record/two-stores-shared-ownership`.
>
> **Kills.** `billing-sync/` (2,140 lines), two crons, the `invoice_conflicts` table. **Blast radius & mode.** 19 update
> sites in 3 services; in-place, after Call 1 deletes the dead admin service.
