# Greenfield: set a new repo up to the default picks

The goal is a first commit that already looks like a veteran's repo. Every wall that can be mechanical is mechanical before anyone
writes a line of prose about it.

## 1. Find the repo's shape

Most `when` branches turn on a few facts about the product. Read them from the brief, the user, or any code that
exists. Ask only what you cannot infer, in one round:

- Is it a JS/TS app, a Rust core, or something else? (`stack/language`)
- How many product apps: one, or several (web, mobile, desktop, marketing)? Is there a deployed server API of its own?
- Do multiple users need to see changes to shared state in under a second, or does the app need live updates only for
  team dashboards, multi-source reporting or history on a seconds-to-minutes cadence? Is the domain heavy relational,
  such as ERP? Offline writes? (`stack/data`)
- Does it have users who sign in? A native or terminal surface? An edge workload?
- Is it hosted? Does it publish versions? How high are the stakes (pre-pilot, paid SaaS, regulated)?

## 2. Pick per area

Run `eng scan --context` for every area a new repo is asked about, and `eng catalogue --areas` for the `[optional]` ones the
brief needs. For each, take the `default` option whose `when` matches the shape; a checklist
area takes every match, as `choices` with one reason. An empty repo has nothing to measure yet, so run
`eng catalogue <option> ... --guide`, then `--traps`, for the picks you will wire and open their pointers before you scaffold. Key forks:

- `stack/data`: a heavy relational, multi-table domain such as ERP or reporting picks `stack/data/postgres-drizzle`,
  even when the app is live and multi-user. Otherwise an app where multiple users need to see changes to shared state
  in under a second picks `stack/data/convex`. Otherwise, an app that needs live updates only for team dashboards,
  multi-source reporting or history on a seconds-to-minutes cadence picks `stack/data/postgres-drizzle`, as does a
  standard non-reactive app. Offline writes as a hard need match no default option: "Not stated in the catalogue."
- `stack/web_ui`: a static or content-first marketing site picks `stack/web_ui/astro` and
  `stack/hosting/cloudflare-static`; a product web app picks `stack/web_ui/react-vite-tanstack`.
- `verification/boundaries`: one product app on Convex picks `verification/boundaries/single-convex-app-layout`. More
  than one product app, or a web app with its own server API, picks `verification/boundaries/canonical-layout`.
- `stack/backend`: a Convex backend that adopts Effect picks `stack/backend/convex-effect-adapter`; any other backend
  picks `stack/backend/effect-better-auth`.
- `delivery/pre_prod_gates`: the tier whose `when` matches the stakes.
- `stack/system_of_record`: `stack/system_of_record/one-system-of-record` from the start. Name the owning store for each
  fact before the second store exists.

Record every default whose `when` fits in `eng.config.yml` too, not only the forks above:
`verification/static_analysis`, `verification/check`, `verification/verification`, `verification/codebase`,
`security/supply_chain`, `security/app_and_ci` and `delivery/ci_gate`.

A `proven` option goes in when the user names it or its `when` fits better than the default's. An `experimental` option goes in only for a head-to-head build the user wants, never where a default fits; a `superseded` one never does.
An area with no options gets "Not stated in the catalogue." and your labelled judgment.

## 3. Wire it, in trust-pyramid order

The catalogue's order is code, checks, verification, then a little prose (`verification/human_review`). Build in that
order. Open each tool's `pointers` before you touch it and scaffold with its official CLI.

For an exact-pinned library such as Effect 4, read the installed copy before you write against it: open its `.d.ts` in
`node_modules` beside the lockfile version. Memory and current docs describe other versions; the pin is what runs.

1. **Walls in the code.** Strict types, the layout from `verification/boundaries`, boundary lint rules, shared
   contracts per `verification/data_shape`. Every wall in the first commit; greenfield has no baseline to suppress.

   `verification/boundaries/canonical-layout` is this tree. One Convex app drops to `apps/web` plus `packages/{backend,domain}`,
   per `verification/boundaries/single-convex-app-layout`, and runs its Convex commands from `packages/backend`, where `convex.json` lives.

   ```text
   apps/web  apps/server  apps/mobile  apps/desktop  apps/marketing
   packages/contracts  packages/shared  packages/client  packages/db  packages/ui
   infra/
   scripts/  oxlint-plugin/
   docs/
   eng.config.yml
   ```

   The repo-owned plugin is one rule and one fixture, so a cold agent can raise a wall without inventing an API. The
   wall is data; the next wall is one more entry in `WALLS`. `@example/db` is the package name of `packages/db`. Run the
   check on that fixture before anything else: a rule that does not fail it is prose with a filename.

   ```js
   // oxlint-plugin/boundary.js
   const WALLS = [{ spec: /^@example\/db(\/|$)/, only: /^(?:apps\/server|packages\/db)\// }];

   export default {
     meta: { name: 'repo-boundary' },
     rules: {
       'db-import-only-in-server': {
         create: context => {
           const check = node => {
             const spec = node.source?.value;
             const file = context.filename.replace(/\\/g, '/').replace(/^.*?\/(?=(?:apps|packages)\/)/, '');
             for (const wall of WALLS)
               if (typeof spec === 'string' && wall.spec.test(spec) && !wall.only.test(file))
                 context.report({ node, message: `only apps/server and packages/db may reach ${spec}` });
           };
           return { ImportDeclaration: check, ExportNamedDeclaration: check, ExportAllDeclaration: check };
         },
       },
     },
   };
   ```

   ```json
   { "jsPlugins": ["./oxlint-plugin/boundary.js"], "rules": { "repo-boundary/db-import-only-in-server": "error" }, "ignorePatterns": ["oxlint-plugin/fixtures/**"] }
   ```

   ```ts
   // oxlint-plugin/fixtures/packages/ui/src/card.ts: this import has to fail the proof config, or the wall is not there yet
   import { schema } from '@example/db';
   ```

   `.oxlintrc.json` ignores the fixture, so full-repo `oxlint` and `vp check` stay green. `ignorePatterns` beats `--no-ignore`,
   so `.oxlintrc.proof.json` is the same file without them, and `oxlint -c .oxlintrc.proof.json oxlint-plugin/fixtures/`
   must report the boundary error. The ESM plugin needs `"type": "module"` in the root `package.json`.
2. **Ratchets and static analysis.** `verification/codebase` and `verification/static_analysis`: counts that only go
   down, dead-code and cycle checks, the repo-owned lint plugin.
3. **One check command and the gate.** `verification/check`, then `delivery/ci_gate` running it plus the tests on every
   PR. `stack/secrets`, `stack/agent_surface`, `delivery/ci_gate`, `verification/codebase`, `verification/verification` and every `security/` and `design/` area are checklists: record every option that fits as `choices: [...]`. `delivery/ci_runners`: pick the default runner whose `when` matches the account, OS and job-minutes (publish
   jobs may still need GitHub-hosted), and record it with a reason.
4. **Runtime proof.** `verification/verification`: in-process proof and `e2e-runner` in the same gate; one real journey passes first.
   For `verification/agent_workflow/pstack-verification-loop`, install PStack if the harness lacks it (the `pstack:` line
   skips plugin installs; `poteto-help` orients). `create-verification-skill` writes the repo-local `verify-<app>` skill; schedule
   it and `maintain-verification-skill` daily or weekly. Where concurrency, retries, state machines or a costly
   invariant live, add `create-formal-verification-skill`, then `maintain-formal-verification-skill` on that cadence.
5. **Delivery.** `delivery/environments`, `delivery/pre_prod_gates`, `delivery/release_cutting` if it publishes,
   `delivery/observability` before the first user, `delivery/reversibility` and `delivery/review_triage` for the first PR.
6. **Prose last.** `verification/prose`: `AGENTS.md` holds the one command that proves a change and only traps an agent
   has actually hit (none yet is fine), never a repo overview or file catalogue; `CLAUDE.md` contains `@AGENTS.md`; one `skills/` folder.
   A rule that repeats becomes a check or hook, then leaves the prose.

## 4. Record and prove

Scaffold proof and runtime proof answer different questions, so keep them apart and report each.
- Record every picked area under `decisions.<area>` in `eng.config.yml`, with a reason that names this repo's shape.
- **Scaffold proof.** The scaffold files parse and `eng scan` reports no `migrate` or `drift`. Record reasoned
  `not-applicable` choices. Explain any remaining `undecided` areas. Grade each entry of `eng catalogue --failures` as wall (seen to fail), prose-only or uncovered, and name every uncovered one.
- **Runtime proof.** Install from the lockfile in a clean checkout, open the first PR and watch the gate run the check,
  the tests and one real journey. A skipped check is not green, and a scaffold that parses proves nothing about the
  installed dependency graph or the PR gate.

## Report

Keep it to one screen:
```markdown
## Shape
<one paragraph: language, apps, live/multi-user, hosting, stakes>

## Picks
| Area | Choice | State | Why it fits this repo |

## Wired
<walls, ratchets, gate, runtime proof, delivery, prose: each with the file or check that proves it>

## Not applicable / not stated in the catalogue
<area: one line each, with your labelled judgment where you have one>

## Proof
<check command output, first PR's gate result, eng scan question counts>
```
