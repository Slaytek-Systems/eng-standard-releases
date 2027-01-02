// The 5-domain graph is data, not code. These tests pin the locked schema and the default options, without importing the
// CLI, so any loader sees the same graph.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMAINS, FILES, readDomain } from '../lib/catalogue.mjs';

// Each domain as one graph, { version, domain, areas }, read from its folder of area files.
const graphs = Object.fromEntries(DOMAINS.map(domain => [domain, readDomain(FILES[domain], domain)]));

const STATES = ['default', 'proven', 'experimental', 'superseded', 'rejected'];
const POINTER_KEYS = ['docs', 'llms_txt', 'skill', 'tooling', 'muse'];
const OPTION_FIELDS = ['id', 'name', 'state', 'when', 'applies_to', 'why', 'how', 'advisories', 'gains', 'signal', 'pointers', 'recheck_when', 'migrate_when', 'superseded_by'];

const isText = value => typeof value === 'string' && value.trim() !== '';
const isUrl = value => typeof value === 'string' && /^https:\/\/[^\s]+$/.test(value);
const strings = (value, out = []) => {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) strings(item, out);
  else if (value && typeof value === 'object') for (const item of Object.values(value)) strings(item, out);
  return out;
};
const eachOption = fn => {
  for (const [domain, graph] of Object.entries(graphs))
    for (const [area, node] of Object.entries(graph.areas))
      for (const option of node.options) fn({ domain, area, option });
};
const areaInGraph = id => {
  for (const [domain, graph] of Object.entries(graphs)) if (graph.areas[id]) return { domain, node: graph.areas[id] };
  return null;
};

test('each domain file has version 1, its own domain name and an areas map', () => {
  for (const [domain, graph] of Object.entries(graphs)) {
    assert.deepEqual(Object.keys(graph).sort(), ['areas', 'domain', 'version'], `${domain}: top-level fields`);
    assert.equal(graph.version, 1, `${domain}: version`);
    assert.equal(graph.domain, domain, `${domain}: domain names its file`);
    assert.ok(graph.areas && typeof graph.areas === 'object', `${domain}: areas`);
    assert.ok(Object.keys(graph.areas).length > 0, `${domain}: at least one area`);
  }
});

test('every area asks one question and holds an options list', () => {
  const CHECKLISTS = ['stack/secrets', 'verification/codebase', 'verification/verification', 'delivery/ci_gate', 'security/supply_chain', 'security/edge_and_abuse', 'security/app_and_ci', 'security/agent_trust',
    'stack/agent_surface', 'design/primitives_and_tokens', 'design/interaction_and_a11y', 'design/visual_verification', 'design/creative_tools'];
  // Workload-scoped areas: scan asks about them only once the repo's files show an option or the record decides one.
  const OPTIONAL = ['stack/olap', 'stack/billing', 'stack/edge', 'stack/object_storage', 'stack/queues', 'stack/crons',
    'stack/mobile', 'stack/desktop', 'stack/terminal_ui', 'stack/app_config', 'stack/tool_manager', 'stack/research_tools', 'delivery/product_analytics',
    'stack/ai_llm', 'stack/agent_sandboxes', 'stack/agent_surface', 'stack/search', 'delivery/feature_flags', 'delivery/release_cutting', 'delivery/notifications', 'verification/agent_workflow', 'security/edge_and_abuse', 'security/agent_trust',
    'design/primitives_and_tokens', 'design/interaction_and_a11y', 'design/visual_verification', 'design/creative_tools'];
  for (const [domain, graph] of Object.entries(graphs))
    for (const [area, node] of Object.entries(graph.areas)) {
      const checklist = CHECKLISTS.includes(`${domain}/${area}`);
      const optional = OPTIONAL.includes(`${domain}/${area}`);
      const shifted = node.epoch !== undefined ? ['epoch', 'shifts'] : [];
      assert.deepEqual(Object.keys(node).sort(), [...(checklist ? ['multi'] : []), ...(optional ? ['optional'] : []), 'options', 'question', ...shifted].sort(), `${domain}/${area}: area fields`);
      if (checklist) assert.equal(node.multi, true, `${domain}/${area}: a checklist area is multi: true`);
      if (optional) assert.equal(node.optional, true, `${domain}/${area}: an optional area is optional: true`);
      assert.ok(isText(node.question), `${domain}/${area}: question`);
      assert.match(node.question, /^[^\n]+\?$/, `${domain}/${area}: one plain question sentence`);
      assert.ok(Array.isArray(node.options), `${domain}/${area}: options is a list`);
    }
});

test('every option carries the locked fields and a valid state', () => {
  eachOption(({ domain, area, option }) => {
    const where = `${domain}/${area}/${option.id}`;
    assert.deepEqual(Object.keys(option).filter(k => !OPTION_FIELDS.includes(k)), [], `${where}: known fields only`);
    for (const key of ['id', 'name', 'when', 'why', 'recheck_when'])
      assert.ok(isText(option[key]), `${where}: ${key}`);
    assert.ok(STATES.includes(option.state), `${where}: state ${option.state}`);
    assert.ok(option.signal && typeof option.signal === 'object' && !Array.isArray(option.signal), `${where}: signal`);
    assert.deepEqual(Object.keys(option.signal).filter(k => !['source', 'core_ref'].includes(k)), [], `${where}: signal fields`);
    assert.ok(isText(option.signal.source), `${where}: signal source`);
    if (option.signal.core_ref !== undefined) assert.match(option.signal.core_ref, /^nd[0-9a-z]+$/, `${where}: core_ref`);
    if (option.migrate_when !== undefined) assert.ok(isText(option.migrate_when), `${where}: migrate_when`);
  });
  for (const [domain, graph] of Object.entries(graphs))
    for (const [area, node] of Object.entries(graph.areas)) {
      const ids = node.options.map(o => o.id);
      assert.equal(new Set(ids).size, ids.length, `${domain}/${area}: option ids are unique`);
    }
});

test('every option points at https sources under the five pointer keys', () => {
  eachOption(({ domain, area, option }) => {
    const where = `${domain}/${area}/${option.id}`;
    assert.ok(option.pointers && typeof option.pointers === 'object' && !Array.isArray(option.pointers), `${where}: pointers`);
    const entries = Object.entries(option.pointers);
    assert.ok(entries.length > 0, `${where}: at least one pointer`);
    for (const [key, value] of entries) {
      assert.ok(POINTER_KEYS.includes(key), `${where}: pointer key ${key}`);
      const urls = Array.isArray(value) ? value : [value];
      assert.ok(urls.length > 0, `${where}: ${key} has a value`);
      for (const url of urls) assert.ok(isUrl(url), `${where}: ${key} is an https URL, got ${url}`);
    }
  });
});

test('no area id appears in two domains', () => {
  const seen = new Map();
  for (const [domain, graph] of Object.entries(graphs))
    for (const area of Object.keys(graph.areas)) {
      assert.ok(!seen.has(area), `${area} appears in ${seen.get(area)} and ${domain}`);
      seen.set(area, domain);
    }
});

// The default option ids each area carries. These are the house picks the graph must keep.
const DEFAULTS = {
  language: ['python-stdlib', 'typescript-effect'],
  web_ui: ['astro', 'react-vite-tanstack', 'sveltekit'],
  data: ['convex', 'postgres-drizzle'],
  backend: ['convex-effect-adapter', 'effect-better-auth'],
  system_of_record: ['one-system-of-record'],
  business_logic: ['versioned-domain-code'],
  mobile: ['expo-react-native'],
  desktop: ['electron'],
  terminal_ui: ['opentui-effect-cli'],
  boundaries: ['canonical-layout', 'single-convex-app-layout'],
  data_shape: ['effect-schema-contracts'],
  auth: ['better-auth', 'convex-auth', 'workos-authkit'],
  billing: ['stripe-billing-entitlements'],
  codebase: ['repo-walls-ratchets'],
  static_analysis: ['ruff-ty-shellcheck', 'vp-check-fallow'],
  verification: ['e2e-runner', 'effect-vitest-e2e', 'pytest-hypothesis'],
  errors: ['effect-tagged-errors'],
  app_config: ['effect-config-schema'],
  secrets: ['bitwarden-secrets-manager', 'ci-oidc', 'platform-native-secrets', 'varlock'],
  prose: ['short-agents-md'],
  human_review: ['human-review-lightest'],
  package_manager: ['pnpm-viteplus', 'uv'],
  check: ['python-bash-check', 'vp-check'],
  ci_gate: ['github-gate', 'sha-pinned-zizmor', 'split-build-oidc-publish'],
  ci_runners: ['blacksmith', 'boat', 'local-webhook-dag'],
  notifications: ['slack-one-way'],
  hosting: ['cloudflare-static', 'railway', 'single-host-release-bundles'],
  database: ['postgres'],
  edge: ['cloudflare-workers-alchemy'],
  environments: ['deploy-every-merge'],
  delivery_roles: ['outcome-owner'],
  feature_flags: ['db-backed-flags', 'existing-permissions'],
  observability: ['axiom-sentry'],
  release_cutting: ['semver-tags-on-judgment'],
  email: ['resend'],
  queues: ['convex-workflow-workpool', 'transactional-outbox-workflows'],
  crons: ['convex-scheduler', 'systemd-user-timers'],
  reversibility: ['reversibility-classes'],
  supply_chain: ['pnpm-supply-chain-defaults'],
  app_and_ci: ['authz-boundary-tests', 'secrets-history-scan'],
  test_policy: ['keep-bar-test-delta'],
  olap: ['duckdb-motherduck'],
  object_storage: ['cloudflare-r2', 'railway-buckets'],
  tool_manager: ['mise'],
  research_tools: ['exa', 'parallel'],
  product_analytics: ['posthog-first-party-proxy', 'umami'],
  upstream_brain: ['the-core'],
  review_triage: ['review-triage'],
  primitives_and_tokens: ['semantic-tokens-tailwind'],
  interaction_and_a11y: ['headless-aria-six-states'],
  visual_verification: ['playwright-visual-mirrors'],
};

test('each area pins the default option ids the table names', () => {
  for (const [area, expected] of Object.entries(DEFAULTS)) {
    const found = areaInGraph(area);
    assert.ok(found, `${area}: area exists`);
    const defaults = found.node.options.filter(option => option.state === 'default').map(option => option.id).sort();
    assert.deepEqual(defaults, [...expected].sort(), `${area}: default options`);
  }
});

test('the errors and app_config default options state when they apply', () => {
  const when = (domain, areaId, optionId) => graphs[domain].areas[areaId].options.find(option => option.id === optionId).when;
  assert.equal(when('verification', 'errors', 'effect-tagged-errors'), 'Any JS/TS app or service.');
  assert.equal(when('stack', 'app_config', 'effect-config-schema'), 'Any JS/TS app or service.');
});

const option = (domain, areaId, optionId) =>
  graphs[domain].areas[areaId].options.find(candidate => candidate.id === optionId);

test('a static marketing site has its own default picks, told apart from the app picks', () => {
  const astro = option('stack', 'web_ui', 'astro');
  assert.equal(astro.state, 'default', 'web_ui/astro is a default');
  assert.equal(astro.when, 'Static or content-first marketing site.');
  assert.ok(astro.pointers.docs.includes('https://docs.astro.build/'), 'web_ui/astro points at the live docs');

  const staticHost = option('stack', 'hosting', 'cloudflare-static');
  assert.equal(staticHost.state, 'default', 'hosting/cloudflare-static is a default');
  assert.equal(staticHost.when, 'Static marketing site (such as Astro).');
  assert.ok(staticHost.pointers.docs.length >= 2, 'hosting/cloudflare-static points at static assets and builds');

  // A marketing site must not match both the static pick and the app pick, and vice versa.
  assert.doesNotMatch(option('stack', 'web_ui', 'react-vite-tanstack').when, /marketing site/i);
  assert.doesNotMatch(option('stack', 'hosting', 'railway').when, /marketing site/i);
});

// 0.67.0: every case one app pick's when names, the other's leaves out.
test('stack/web_ui: the two app defaults split on what the app already runs, then on its shape', () => {
  const react = option('stack', 'web_ui', 'react-vite-tanstack').when, svelte = option('stack', 'web_ui', 'sveltekit').when;
  assert.equal(react, 'A new JS/TS product web app with interactive workflows that is not an embed, small owned app or tight-JS-budget app; or an app already on React.');
  assert.equal(svelte, 'An app already on SvelteKit that is not being rebuilt, or a new embed, small owned app or app with a tight JS budget.');
});

// 0.67.0: a default nobody here runs in production yet says so in signal.source. Remove a label only with a production run.
const STAGING = 'Direction: on staging in one app, not yet in production (checked 23 Dec 2026)';
const DIRECTION = 'Direction: not yet run in a Slaytek production repo (checked 23 Dec 2026)';
const PARTLY = 'Direction: not yet run in full in a Slaytek production repo (checked 2 Jan 2027)';
const NEW = 'Direction: on one live product since 2 Jan 2027, too new for a track record';
const LABELLED = {
  [PARTLY]: ['delivery/environments/deploy-every-merge'],
  [NEW]: ['delivery/delivery_roles/outcome-owner'],
  [STAGING]: ['stack/web_ui/react-vite-tanstack', 'stack/backend/effect-better-auth', 'verification/verification/effect-vitest-e2e',
    'stack/search/postgres-search-pgvector'],
  [DIRECTION]: ['delivery/product_analytics/posthog-first-party-proxy', 'stack/queues/transactional-outbox-workflows', 'stack/ai_llm/effect-ai',
    'stack/agent_sandboxes/microvm-sandboxes', 'stack/desktop/electron', 'stack/terminal_ui/opentui-effect-cli', 'stack/auth/convex-auth',
    'stack/billing/stripe-billing-entitlements', 'stack/secrets/ci-oidc', 'delivery/ci_gate/split-build-oidc-publish',
    'delivery/observability/axiom-sentry', 'delivery/product_analytics/umami',
    'delivery/pre_prod_gates/tier-2', 'delivery/pre_prod_gates/tier-3'],
};
test('each default that is a direction, not a production run, says so in its signal', () => {
  const found = Object.fromEntries(Object.keys(LABELLED).map(label => [label, []]));
  eachOption(({ domain, area, option: entry }) => {
    const label = /Direction: .*$/.exec(entry.signal.source)?.[0];
    if (!label) return;
    assert.equal(entry.state, 'default', `${domain}/${area}/${entry.id}: only a default carries the label`);
    assert.ok(found[label], `${domain}/${area}/${entry.id}: ${label}`);
    found[label].push(`${domain}/${area}/${entry.id}`);
  });
  for (const [label, ids] of Object.entries(LABELLED)) assert.deepEqual(found[label].sort(), [...ids].sort(), label);
});

// 0.75.0: pre_prod_gates holds the gate, environments how a merge goes live, so neither repeats the other. Nothing a repo
// could still pick assumes a lander or a required review.
test('the delivery picks deploy each merge, hold what cannot be undone and ask for no lander or required review', () => {
  const deploy = option('delivery', 'environments', 'deploy-every-merge').why;
  for (const part of [/Each verified merge deploys by itself, one deploy at a time/, /reports that commit/, /Ship, .*Preview .*Hold /, /restores the previous version, reverts the change and pauses deploys/, /One control pauses deploys/, /short digest/])
    assert.match(deploy, part);
  assert.match(option('delivery', 'reversibility', 'reversibility-classes').why, /live sends, money movement.*switched off.*product owner/);
  assert.match(option('delivery', 'delivery_roles', 'outcome-owner').why, /no LLM review is required.*Each fact has one home/);
  const bad = [];
  eachOption(({ domain, area, option: entry }) => {
    if (['default', 'proven'].includes(entry.state) && /\blander\b|four-role/i.test(JSON.stringify(entry))) bad.push(`${domain}/${area}/${entry.id}`);
  });
  assert.deepEqual(bad, [], 'no live pick assumes a lander');
});

// An option nobody can match is no option at all, so a when states a shape a repo can check itself against.
test('every when states a condition, never a non-answer', () => {
  const bad = [];
  eachOption(({ domain, area, option: entry }) => {
    if (/^not stated in the catalogue\.?$/i.test(entry.when.trim())) bad.push(`${domain}/${area}/${entry.id}`);
  });
  assert.deepEqual(bad, [], 'name the repo shape the option fits');
});

test('the delivery domain holds the doctrine areas from spec sections 8 and 10', () => {
  for (const area of ['review_triage', 'delivery_roles', 'pre_prod_gates', 'reversibility', 'upstream_brain', 'ci_gate', 'ci_runners'])
    assert.ok(graphs.delivery.areas[area]?.options.length > 0, `delivery/${area}: exists with options`);
});

// Crons and queues have no unconditional default. Each default option there is pinned with its exact `when`, so a
// widened condition, or a new default option, fails here until it is approved.
// Each default option is pinned to the narrow when that keeps it off every other repo: Convex, a Postgres app, or a
// Linux single-host server or operations repo, so a web app on a platform never sees systemd timers.
const NARROW_DEFAULTS = {
  queues: {
    'convex-workflow-workpool': 'The store is Convex and work must finish across invocations.',
    'transactional-outbox-workflows': "A Postgres app's background work, above all a job of more than about 50 to 100 ms or one that must be recorded atomically with a database commit and run at least once (idempotent by job id), with no worker-to-worker queue step.",
  },
  crons: {
    'convex-scheduler': 'The store is Convex and a job runs on a fixed or user-set schedule.',
    'systemd-user-timers': 'A Linux single-host server or operations repo whose jobs run on that host, not on a managed platform that has its own scheduler.',
  },
};
test('crons and queues have no unconditional default: each default option is pinned to its narrow when', () => {
  for (const [area, pinned] of Object.entries(NARROW_DEFAULTS)) {
    const found = areaInGraph(area);
    assert.ok(found, `${area}: area exists`);
    const defaults = Object.fromEntries(found.node.options.filter(option => option.state === 'default').map(option => [option.id, option.when]));
    assert.deepEqual(defaults, pinned, `${area}: default options and their when, exactly`);
  }
});

test('no field snapshots a fenced code block or a shell prompt', () => {
  for (const [domain, graph] of Object.entries(graphs))
    for (const text of strings(graph)) {
      assert.ok(!text.includes('```'), `${domain}: no fenced code block`);
      assert.ok(!/(^|\n)\s*(?:\$|>)\s/m.test(text), `${domain}: no shell prompt`);
    }
});

// The catalogue is read cold by outside engineers, so a why gives the engineering reason, never internal shorthand.
test('no why leans on internal shorthand instead of a reason', () => {
  const SHORTHAND = /\bLayers? \d|Decided (in|with)|\bMatt\b|^Rejected:|reference repos/i; // \b keeps "formatter" and "matters" legal
  const bad = [];
  eachOption(({ domain, area, option }) => {
    if (SHORTHAND.test(option.why)) bad.push(`${domain}/${area}/${option.id}: ${option.why}`);
  });
  assert.deepEqual(bad, [], 'state the real reason: what the choice solves or breaks, and why it beats the alternatives');
});

// Entries verified against live upstream sources from 8 Dec 2026, mapped onto the five states in 0.60.0 (Matt, 19 Dec
// 2026). The state records the evidence, so an experimental option never quietly reads as a house default and a
// proven one never reads as the pick to move to.
const FRONTIER = {
  'stack/language/blood': 'experimental',
  'stack/web_ui/effect-ui': 'experimental',
  'stack/data/tanstack-db': 'experimental',
  // 0.62.0 moved these two out of stack/backend.
  'stack/agent_sandboxes/psychoscript': 'experimental',
  'stack/ai_llm/tanstack-ai': 'experimental',
  // 0.62.0: the five optional frontier areas, each state set by the evidence checked on 20 Dec 2026.
  'stack/ai_llm/effect-ai': 'default',
  'stack/ai_llm/convex-agent': 'default',
  'stack/ai_llm/vercel-ai-sdk': 'proven',
  'stack/ai_llm/cloudflare-agents-sdk': 'proven',
  'stack/agent_sandboxes/microvm-sandboxes': 'default',
  'stack/agent_sandboxes/cloudflare-codemode-dynamic-workers': 'experimental',
  'stack/agent_sandboxes/tanstack-ai-isolate': 'experimental',
  // 0.64.0 split the one agent-surface pick into a checklist of four, by the MCP 2026-07-28 evidence checked 21 Dec 2026.
  'stack/agent_surface/cli-json-skills': 'default',
  'stack/agent_surface/mcp-server-stateless-oauth': 'default',
  'stack/agent_surface/mcp-local-stdio': 'proven',
  'stack/agent_surface/mcp-legacy-sse-dcr': 'superseded',
  'stack/agent_surface/cli-json-codemode-mcp': 'superseded',
  'stack/search/postgres-search-pgvector': 'default',
  'stack/search/convex-search-rag': 'default',
  'stack/search/typesense-meilisearch': 'proven',
  'delivery/delivery_roles/outcome-owner': 'default',
  'delivery/delivery_roles/four-role-stateless-lander': 'superseded',
  'delivery/delivery_roles/dual-state-machines': 'rejected',
  'delivery/environments/tier-1-container-gate': 'superseded',
  'delivery/environments/zero-actions-previews': 'superseded',
  'delivery/feature_flags/existing-permissions': 'default',
  'delivery/feature_flags/db-backed-flags': 'default',
  'delivery/feature_flags/posthog-flags': 'proven',
  'delivery/feature_flags/flags-sdk': 'experimental',
  'stack/desktop/rune': 'experimental',
  'stack/mobile/nitro-ui': 'experimental',
  'stack/mobile/effect-ui-native': 'experimental',
  'stack/terminal_ui/effect-ui-opentui': 'experimental',
  'stack/edge/voidzero-void': 'experimental',
  'stack/object_storage/cloudflare-r2': 'default',
  'stack/queues/cloudflare-queues': 'proven',
  'stack/queues/transactional-outbox-workflows': 'default',
  'stack/crons/cloudflare-workers-crons': 'proven',
  'verification/static_analysis/effect-tsgo': 'proven',
  'verification/verification/tanstack-oracles': 'experimental',
  'verification/verification/tear': 'experimental',
  'verification/check/tanstack-intent': 'experimental',
  'verification/check/ts-rust': 'superseded',
  'security/supply_chain/pnpm-supply-chain-defaults': 'default',
  'security/app_and_ci/secrets-history-scan': 'default',
  'security/app_and_ci/authz-boundary-tests': 'default',
  'security/edge_and_abuse/unknown-path-shield': 'experimental',
  'security/agent_trust/agent-skill-integrity': 'experimental',
  'security/app_and_ci/zizmor-workflow-scan': 'proven',
  'delivery/ci_runners/vite-plus-remote-cache': 'experimental',
  'delivery/product_analytics/posthog-first-party-proxy': 'default',
  'delivery/product_analytics/openpanel': 'experimental',
  'delivery/product_analytics/rybbit': 'experimental',
  'security/supply_chain/install-firewall': 'experimental',
  'security/app_and_ci/aikido-platform': 'experimental',
  'security/app_and_ci/opengrep': 'proven',
  'security/agent_trust/sandchest': 'experimental',
  'stack/billing/stripe-billing-entitlements': 'default',
  'stack/billing/autumn': 'proven',
  'stack/billing/polar-mor': 'proven',
  'stack/billing/metronome-orb': 'proven',
  'stack/billing/lago': 'rejected',
  'stack/auth/convex-auth': 'default',
  'stack/auth/better-auth': 'default',
  'stack/auth/clerk': 'proven',
  'stack/auth/workos-authkit': 'default',
  'delivery/ci_gate/sha-pinned-zizmor': 'default',
  'delivery/ci_gate/split-build-oidc-publish': 'default',
  // 0.48.0: GitHub offers a merge queue only on organization-owned repos that are public or on Enterprise Cloud, so it
  // is not a default; 0.60.0 maps it to proven.
  'delivery/ci_gate/merge-queue': 'proven',
  'delivery/ci_runners/github-hosted': 'proven',
  'delivery/ci_runners/blacksmith': 'default',
  'delivery/ci_runners/namespace': 'proven',
  // stack/secrets, researched 11 Dec 2026; varlock a default on Matt's call.
  'stack/secrets/platform-native-secrets': 'default',
  'stack/secrets/ci-oidc': 'default',
  'stack/secrets/bitwarden-secrets-manager': 'default',
  'stack/secrets/varlock': 'default',
  // verification failure-mode options, researched live 11 Dec 2026.
  'verification/codebase/oxlint-anti-slop-rules': 'proven',
  'verification/codebase/doc-code-bidirectional-check': 'proven',
  'verification/codebase/golden-principle-sweep': 'proven',
  'verification/test_policy/keep-bar-test-delta': 'default',
  'verification/test_policy/full-coverage-floor': 'superseded',
  'verification/test_policy/no-unit-tests-runtime-only': 'superseded',
  'stack/secrets/sops-age': 'proven',
  'stack/secrets/infisical': 'proven',
  'stack/secrets/doppler': 'proven',
  'stack/secrets/onepassword-environments': 'proven',
  'stack/secrets/dotenvx': 'proven',
  'stack/secrets/varlock-credential-proxy': 'experimental',
  'stack/secrets/gondolin': 'experimental',
  'stack/secrets/infisical-agent-vault': 'experimental',
  'stack/secrets/onepassword-openshell': 'experimental',
  'stack/secrets/plaintext-secret-files': 'rejected',
  // 0.55.0, researched live 16 Dec 2026: a managed Postgres host, and the optional OLAP area (DuckDB a default from 0.60.0).
  'stack/database/planetscale-postgres': 'proven',
  'stack/olap/clickhouse': 'proven',
  'stack/olap/duckdb-motherduck': 'default',
  'stack/olap/timescaledb': 'proven',
  // 0.60.0, verified live 19 Dec 2026 and placed by Matt: the new options and the Bun 1.5 refresh.
  'stack/billing/clerk-billing': 'proven',
  'stack/object_storage/railway-buckets': 'default',
  'stack/object_storage/convex-file-storage': 'proven',
  'stack/queues/redis-queues': 'proven',
  'stack/tool_manager/mise': 'default',
  'stack/tool_manager/thorn': 'experimental',
  'stack/package_manager/bun': 'proven',
  'stack/package_manager/npm': 'superseded',
  'stack/package_manager/yarn': 'superseded',
  'verification/check/bun-check': 'proven',
  'verification/codebase/step-function': 'proven',
  'delivery/review_triage/coderabbit-cli': 'superseded',
  'delivery/ci_runners/boat': 'default',
  'delivery/product_analytics/umami': 'default',
  // 0.61.0, checked live 19 Dec 2026: Depot pricing, products and runner docs.
  'delivery/ci_runners/depot': 'experimental',
  'delivery/upstream_brain/notion': 'proven',
  // 0.71.0, checked live 2 Jan 2027: a tool no production repo here has run is never a default.
  'design/primitives_and_tokens/good-css': 'experimental',
  'design/primitives_and_tokens/token-lint-terrazzo-stylelint': 'experimental',
  'design/interaction_and_a11y/axe-playwright-a11y': 'proven',
  'design/interaction_and_a11y/good-a11y': 'experimental',
  'design/visual_verification/impeccable-detect': 'experimental',
  'design/visual_verification/chromatic-visual-diff': 'proven',
  // 0.72.0, read live 2 Jan 2027 and run by nobody here yet.
  'design/creative_tools/bleed': 'experimental',
  'design/creative_tools/baku': 'experimental',
  'design/creative_tools/bloodshot': 'experimental',
};

test('every frontier entry carries the evidence state the research recorded', () => {
  for (const [where, expected] of Object.entries(FRONTIER)) {
    const [domain, areaId, optionId] = where.split('/');
    const found = option(domain, areaId, optionId);
    assert.ok(found, `${where}: exists in standard/${domain}/${areaId}.json`);
    assert.equal(found.state, expected, `${where}: state`);
  }
});

test('the five areas that had no options now answer their question', () => {
  for (const [domain, areaId] of [
    ['stack', 'object_storage'],
    ['stack', 'queues'],
    ['stack', 'crons'],
    ['security', 'supply_chain'],
    ['delivery', 'product_analytics'],
  ]) assert.ok(graphs[domain].areas[areaId].options.length > 0, `${domain}/${areaId}: populated`);
});

// 0.61.0: every area names one shape-scoped pick, but for the 0.72.0 creative tools, which nobody here has run yet, and two 0.70.0 security areas: no production repo has proven an edge
// defence yet, and agent trust has proven practices and no single pick for every repo.
const NO_DEFAULT_YET = ['security/edge_and_abuse', 'security/agent_trust', 'design/creative_tools'];
test('every area has at least one default option, but for a pinned three', () => {
  for (const [domain, graph] of Object.entries(graphs))
    for (const [id, area] of Object.entries(graph.areas))
      assert.equal(area.options.some(o => o.state === 'default'), !NO_DEFAULT_YET.includes(`${domain}/${id}`), `${domain}/${id}: default`);
});

test('edge and static hosting point at the cf CLI beside Wrangler', () => {
  const CF = 'https://developers.cloudflare.com/cf/';
  const urls = pointers => [].concat(...Object.values(pointers));
  assert.ok(urls(option('stack', 'edge', 'cloudflare-workers-alchemy').pointers).includes(CF), 'edge/alchemy');
  assert.ok(urls(option('stack', 'edge', 'voidzero-void').pointers).includes(CF), 'edge/void');
  assert.ok(urls(option('stack', 'hosting', 'cloudflare-static').pointers).includes(CF), 'hosting/cloudflare-static');
});

// Security guidance here is defensive: controls a repo adds, never a case or payload that shows an attack.
test('security options stay defensive, with no exploit case or payload', () => {
  const OFFENSIVE = /\b(?:exploit|payload|shellcode|reverse shell|CVE-\d)/i;
  for (const [area, { options }] of Object.entries(graphs.security.areas)) for (const entry of options)
    for (const key of ['name', 'when', 'why']) assert.doesNotMatch(entry[key], OFFENSIVE, `security/${area}/${entry.id}: ${key}`);
});

// The four auth picks split on who holds the user list and which enterprise needs apply, so each when names the
// boundary the others defer to and a repo matches one of them.
test('stack/auth: the four picks defer to one another on stated boundaries', () => {
  const when = id => option('stack', 'auth', id).when;
  assert.match(when('workos-authkit'), /SAML SSO, SCIM or audit-log export/);
  assert.match(when('workos-authkit'), /more than about 50,000/);
  for (const id of ['convex-auth', 'better-auth', 'clerk'])
    assert.match(when(id), /no `workos-authkit` need applies/, `${id} defers to workos-authkit`);
  assert.match(when('clerk'), /under about 50,000/);
  assert.match(when('convex-auth'), /does not\s+already run `@convex-dev\/better-auth`/);
  assert.match(when('better-auth'), /already runs `@convex-dev\/better-auth`/);
  assert.match(when('convex-auth'), /Convex database/);
  assert.match(when('better-auth'), /backend is not Convex/);
});

test('delivery/ci_runners: Blacksmith and Namespace split at the same job-minute cutoff', () => {
  assert.match(option('delivery', 'ci_runners', 'blacksmith').when, /up to about\s+15,000/);
  assert.match(option('delivery', 'ci_runners', 'namespace').when, /above about 15,000 4-vCPU x64 Linux job-minutes/, 'the same x64 Linux cutoff as Blacksmith');
});

test('the loader refuses an optional flag that is not a boolean, and every loaded area carries optional', async () => {
  const { parseDomain, loadCatalogue } = await import('../lib/catalogue.mjs');
  const graph = optional => ({ version: 1, domain: 'stack', areas: { olap: { question: 'Where?', optional, options: [] } } });
  for (const bad of ['yes', 1, null, []]) assert.throws(() => parseDomain(graph(bad), 'stack'), /^Error: stack\.areas\.olap\.optional is not true or false$/);
  for (const ok of [true, false, undefined]) assert.doesNotThrow(() => parseDomain(graph(ok), 'stack'));
  for (const area of loadCatalogue().areas) assert.equal(typeof area.optional, 'boolean', `${area.domain}/${area.id}`);
});

test('the loader refuses a multi flag that is not a boolean', async () => {
  const { parseDomain } = await import('../lib/catalogue.mjs');
  const graph = multi => ({ version: 1, domain: 'stack', areas: { hosting: { question: 'Where?', multi, options: [] } } });
  assert.throws(() => parseDomain(graph('yes'), 'stack'), /^Error: stack\.areas\.hosting\.multi is not true or false$/);
  assert.doesNotThrow(() => parseDomain(graph(true), 'stack'));
  assert.doesNotThrow(() => parseDomain(graph(undefined), 'stack'));
});

test('verification/agent_workflow defaults to the PStack verification loop and points at its plugin', () => {
  const area = graphs.verification.areas.agent_workflow;
  assert.ok(area, 'verification/agent_workflow exists');
  assert.deepEqual(area.options.map(o => [o.id, o.state]), [['pstack-verification-loop', 'default']]);
  assert.equal(area.options[0].pointers.docs, 'https://github.com/cursor/plugins/tree/main/pstack');
  assert.equal(area.options[0].pointers.tooling, 'https://github.com/cursor/plugins');
});

test('verification/verification: in-process proof and the e2e runner are separate options', () => {
  const runner = option('verification', 'verification', 'e2e-runner');
  assert.equal(runner.state, 'default');
  assert.equal(runner.pointers.docs, 'https://e2e.com/docs');
  const inProcess = option('verification', 'verification', 'effect-vitest-e2e');
  assert.ok(![inProcess.pointers.docs].flat().some(url => url.includes('e2e.com')), 'the e2e runner has its own option');
});

// Calendar time as a unit (day, week, month, hour, year), an interval word (daily ... quarterly, biweekly, bimonthly,
// a plain fortnight, fortnightly), a week number, a written date (1 Dec 2026) or an ISO date (2026-12-01).
const CALENDAR = /\b(?:days?|weeks?|months?|hours?|years?|daily|(?:bi)?weekly|(?:bi)?monthly|hourly|yearly|annually|quarterly|fortnight(?:ly)?)\b|week-?\d|\b\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}\b|\b\d{4}-\d{2}-\d{2}\b/i;
test('the calendar guard catches the wording the sweep removed', () => {
  for (const removed of ['Fallow is untested on large repos; re-check monthly.', 'Re-check Cloudflare observability billing (starts 1 Dec 2026) and cf 1.0 GA.',
    'Re-check after 2026-12-01.', 'Re-check biweekly.', 'Re-check bimonthly.', 'Re-check every fortnight.', 'Re-check fortnightly.'])
    assert.match(removed, CALENDAR);
  assert.doesNotMatch('Lockfiles cover reusable workflow calls, or zizmor stops shipping releases.', CALENDAR);
});

test('no pointer names a moved or retired source', () => {
  const pointers = JSON.stringify(Object.values(graphs).flatMap(graph => Object.values(graph.areas).flatMap(node => node.options.map(o => o.pointers))));
  assert.doesNotMatch(pointers, /woodruffw\/zizmor|docs\.anthropic\.com\/en\/docs\/claude-code|hark\.fyi|cli\/v10\/|github\.com\/Effect-TS\/ui"|opencode-rune/);
  assert.doesNotMatch(JSON.stringify(graphs), /sidetone/i, 'no Sidetone pointer or mention is left');
});

test('a recheck_when names an event, never calendar time', () => {
  for (const id of ['stack/web_ui/react-vite-tanstack', 'stack/web_ui/sveltekit', 'stack/data/zero', 'stack/edge/cloudflare-workers-alchemy',
    'verification/static_analysis/vp-check-fallow', 'verification/verification/tanstack-oracles', 'delivery/ci_gate/sha-pinned-zizmor',
    'delivery/observability/axiom-sentry', 'delivery/observability/cloudflare-observability', 'stack/backend/confect',
    'stack/backend/convex-effect-adapter', 'verification/data_shape/effect-schema-contracts', 'verification/errors/effect-tagged-errors',
    'delivery/review_triage/coderabbit-cli', 'verification/verification/e2e-runner']) {
    const [domain, areaId, optionId] = id.split('/');
    assert.doesNotMatch(option(domain, areaId, optionId).recheck_when, CALENDAR, `${id}: recheck_when names no calendar time`);
  }
});

// A tool that hands real values to the process it launches delivers credentials; it does not contain them.
test('no option claims to keep secrets from an agent', () => {
  eachOption(({ domain, area, option: entry }) =>
    assert.doesNotMatch(entry.why, /agent (?:never|cannot) (?:sees?|reads?)|keeps? (?:secrets|credentials) (?:away )?from (?:the )?agents?/i, `${domain}/${area}/${entry.id}: no containment claim`));
});

// 0.39.0: how is upstream-first wiring guidance, written only after its option's primary sources are read live. It holds
// a stable contract, version-anchored traps and the day they were checked, plus an optional guide command; web links
// live in pointers, where the daily drift check watches them. Adding a how to another option changes this list on purpose.
// From 0.60.0 a proven option may carry one too, only where it has real traps.
test('the researched default and proven options carry a structured how, checked live, with no web link', () => {
  const HOW = ['stack/language/typescript-effect', 'stack/secrets/varlock', 'verification/check/vp-check',
    'verification/static_analysis/vp-check-fallow', 'verification/verification/e2e-runner',
    'verification/agent_workflow/pstack-verification-loop', 'verification/codebase/repo-walls-ratchets',
    'stack/data/postgres-drizzle', 'stack/data/convex', 'stack/auth/better-auth', 'stack/web_ui/react-vite-tanstack',
    'stack/package_manager/pnpm-viteplus',
    'security/supply_chain/pnpm-supply-chain-defaults', 'security/app_and_ci/secrets-history-scan',
    'security/app_and_ci/authz-boundary-tests', 'delivery/ci_gate/github-gate', 'delivery/ci_gate/sha-pinned-zizmor',
    'delivery/ci_gate/split-build-oidc-publish', 'stack/auth/workos-authkit',
    'stack/billing/stripe-billing-entitlements', 'stack/email/resend', 'stack/edge/cloudflare-workers-alchemy',
    'stack/hosting/railway', 'delivery/observability/axiom-sentry',
    // 0.56.1: the Python and operations picks adopted in 0.56.0.
    'stack/language/python-stdlib', 'stack/package_manager/uv', 'verification/static_analysis/ruff-ty-shellcheck',
    'verification/verification/pytest-hypothesis', 'verification/check/python-bash-check',
    'delivery/ci_runners/local-webhook-dag', 'delivery/notifications/slack-one-way',
    // 0.59.0: the single-host operations picks, and the AGENTS.md ceiling eng scan checks.
    'stack/crons/systemd-user-timers', 'stack/hosting/single-host-release-bundles', 'verification/prose/short-agents-md',
    // 0.60.0: the Bun 1.5 refresh (proven) and the two new defaults with real traps.
    'stack/package_manager/bun', 'verification/check/bun-check', 'stack/object_storage/railway-buckets', 'stack/tool_manager/mise',
    // 0.61.0: PostHog's cost traps, now that it is a default.
    'delivery/product_analytics/posthog-first-party-proxy',
    // 0.62.0: the model-call picks and the agent surface, each with traps checked against its package.
    'stack/ai_llm/effect-ai', 'stack/ai_llm/convex-agent', 'stack/ai_llm/vercel-ai-sdk', 'stack/ai_llm/cloudflare-agents-sdk',
    // 0.64.0: the split agent surface, each part checked against its packages and the 2026-07-28 spec.
    'stack/agent_surface/cli-json-skills', 'stack/agent_surface/mcp-server-stateless-oauth',
    // 0.67.0: property laws, and the test count read as a good result when it falls.
    'verification/verification/effect-vitest-e2e', 'verification/test_policy/keep-bar-test-delta',
    // 0.71.0: the three design defaults and the two proven checks beside them.
    'design/primitives_and_tokens/semantic-tokens-tailwind', 'design/interaction_and_a11y/headless-aria-six-states', 'design/interaction_and_a11y/axe-playwright-a11y',
    'design/visual_verification/playwright-visual-mirrors', 'design/visual_verification/chromatic-visual-diff',
    // 0.74.0: Bun's own supply-chain settings.
    'security/supply_chain/bun-supply-chain-defaults'];
  // Upstreams with no llms.txt or consumer agent skill for these settings to point at; pnpm and OWASP ship contributor
  // skills only (llms.txt and SKILL.md 404, checked 12 Dec 2026). Python's, pytest's, pytest-xdist's and Hypothesis's
  // docs serve no llms.txt (404, checked 17 Dec 2026).
  // systemd's and the Linux man pages' sites serve no llms.txt (404, checked 18 Dec 2026).
  const NO_AGENT_SOURCE = ['security/supply_chain/pnpm-supply-chain-defaults', 'security/app_and_ci/authz-boundary-tests',
    'stack/language/python-stdlib', 'verification/verification/pytest-hypothesis', 'stack/crons/systemd-user-timers',
    'stack/hosting/single-host-release-bundles',
    // A review rule over a script the repo owns: T3 Code's docs are its only upstream (23 Dec 2026).
    'verification/test_policy/keep-bar-test-delta',
    // tailwindcss.com, playwright.dev and axe-core's repo serve no llms.txt (404, checked 2 Jan 2027).
    'design/primitives_and_tokens/semantic-tokens-tailwind', 'design/interaction_and_a11y/axe-playwright-a11y', 'design/visual_verification/playwright-visual-mirrors'];
  const carried = [];
  eachOption(({ domain, area, option }) => {
    if (option.how === undefined) return;
    const where = `${domain}/${area}/${option.id}`;
    carried.push(where);
    assert.ok(['default', 'proven'].includes(option.state), `${where}: a how is wiring guidance for a default or proven pick`);
    const { guide, contract, traps, applies, verified_on: verifiedOn, ...rest } = option.how;
    assert.deepEqual(Object.keys(rest), [], `${where}: how holds guide, contract, traps, applies and verified_on only`);
    assert.ok(isText(contract) && Array.isArray(traps) && traps.length && traps.every(isText), `${where}: contract and traps`);
    assert.match(verifiedOn, /^\d{4}-\d{2}-\d{2}$/, `${where}: verified_on`);
    for (const text of [guide, contract, ...traps].filter(Boolean))
      assert.doesNotMatch(text, /https?:\/\//, `${where}: links belong in pointers`);
    if (NO_AGENT_SOURCE.includes(where)) assert.ok(!option.pointers.llms_txt && !option.pointers.skill, `${where}: now has one`);
    else assert.ok(option.pointers.llms_txt || option.pointers.skill, `${where}: an upstream llms_txt or skill pointer`);
  });
  assert.deepEqual(carried.sort(), HOW.sort());
});

test('delivery/ci_gate/merge-queue is proven, not a default, and carries no how', () => {
  const queue = option('delivery', 'ci_gate', 'merge-queue');
  assert.equal(queue.state, 'proven');
  assert.equal(queue.how, undefined, 'merge-queue has no researched how');
});

// 0.60.0: the loader holds each state to its fields, as the generated schema does.
test('the loader holds superseded_by, how and migrate_when to their states', async () => {
  const { parseDomain } = await import('../lib/catalogue.mjs');
  const opt = (id, state, extra = {}) => ({ id, name: id, state, when: 'w', why: 'y', pointers: { docs: 'https://example.com/' }, ...extra });
  const load = options => () => parseDomain({ version: 1, domain: 'stack', areas: { web_ui: { question: 'Which?', options } } }, 'stack');
  assert.doesNotThrow(load([opt('a', 'default'), opt('b', 'superseded', { superseded_by: ['a'] })]));
  assert.throws(load([opt('a', 'default'), opt('b', 'superseded')]), /superseded_by is not a non-empty list/);
  assert.throws(load([opt('a', 'default'), opt('b', 'superseded', { superseded_by: ['a', 'a'] })]), /superseded_by names an option twice/);
  assert.throws(load([opt('a', 'experimental'), opt('b', 'superseded', { superseded_by: ['a'] })]), /superseded_by names a, which is no default or proven option/);
  assert.throws(load([opt('a', 'default', { superseded_by: ['a'] })]), /only a superseded option has one/);
  assert.throws(load([opt('a', 'default', { migrate_when: 'later' })]), /only a rejected option has one/);
  assert.throws(load([opt('a', 'experimental', { how: { contract: 'c', traps: ['t'], verified_on: '2026-12-19' } })]), /only a default or proven option has one/);
});

// 0.62.0: a skill is instruction text an agent obeys, so each option's `skill` pointers may name only the sources this
// map binds to that option: the vendor's own GitHub organisation or docs host, each checked on 20 Dec 2026 against the
// vendor's site or package (a lookalike organisation or domain, or one person's site such as good-css.com, is not a
// vendor source). Binding sources per option stops one vendor's skill being pointed at from another vendor's option.
// A new source, or a source on another option, is a deliberate edit here, after the same check.
const SKILL_SOURCES = {
  'design/creative_tools/bleed': ['github.com/anomalyco/'],
  'design/creative_tools/bloodshot': ['github.com/anomalyco/'],
  'delivery/ci_gate/sha-pinned-zizmor': ['github.com/github/'],
  'delivery/ci_runners/buildkite': ['github.com/buildkite/'],
  'delivery/ci_runners/namespace': ['github.com/namespacelabs/'],
  'delivery/delivery_roles/four-role-stateless-lander': ['github.com/github/'],
  'delivery/notifications/slack-one-way': ['github.com/slackapi/'],
  'delivery/observability/axiom-sentry': ['github.com/axiomhq/', 'github.com/getsentry/'],
  'delivery/observability/cloudflare-observability': ['github.com/cloudflare/'],
  'stack/ai_llm/cloudflare-agents-sdk': ['github.com/cloudflare/'],
  'stack/ai_llm/convex-agent': ['www.convex.dev/'],
  'stack/ai_llm/effect-ai': ['github.com/Effect-TS/'],
  'stack/app_config/effect-config-schema': ['github.com/Effect-TS/'],
  'stack/auth/better-auth': ['better-auth.com/'],
  'stack/auth/clerk': ['github.com/clerk/'],
  'stack/auth/convex-auth': ['github.com/convex/'],
  'stack/auth/workos-authkit': ['workos.com/'],
  'stack/backend/convex-effect-adapter': ['github.com/Effect-TS/'],
  'stack/backend/effect-better-auth': ['github.com/Effect-TS/'],
  'stack/billing/autumn': ['docs.useautumn.com/'],
  'stack/billing/clerk-billing': ['github.com/clerk/'],
  'stack/billing/metronome-orb': ['docs.metronome.com/', 'docs.withorb.com/'],
  'stack/billing/polar-mor': ['github.com/polarsource/'],
  'stack/billing/stripe-billing-entitlements': ['docs.stripe.com/'],
  'stack/business_logic/versioned-domain-code': ['github.com/Effect-TS/'],
  'stack/crons/cloudflare-workers-crons': ['github.com/cloudflare/'],
  'stack/crons/convex-scheduler': ['github.com/convex/'],
  'stack/data/convex': ['docs.convex.dev/'],
  'stack/data/postgres-drizzle': ['orm.drizzle.team/'],
  'stack/database/planetscale-postgres': ['github.com/planetscale/'],
  'stack/edge/cloudflare-workers-alchemy': ['github.com/cloudflare/'],
  'stack/email/resend': ['github.com/resend/'],
  'stack/hosting/cloudflare-static': ['github.com/cloudflare/'],
  'stack/hosting/railway': ['github.com/railwayapp/'],
  'stack/hosting/vercel': ['github.com/vercel-labs/'],
  'stack/language/blood': ['github.com/anomalyco/'],
  'stack/language/typescript-effect': ['github.com/Effect-TS/'],
  'stack/mobile/expo-react-native': ['github.com/expo/'],
  'stack/mobile/nitro-ui': ['github.com/margelo/'],
  'stack/object_storage/cloudflare-r2': ['github.com/cloudflare/'],
  'stack/object_storage/convex-file-storage': ['github.com/convex/'],
  'stack/object_storage/railway-buckets': ['github.com/railwayapp/'],
  'stack/olap/clickhouse': ['github.com/ClickHouse/'],
  'stack/package_manager/uv': ['github.com/astral-sh/'],
  'stack/queues/cloudflare-queues': ['github.com/cloudflare/'],
  'stack/queues/convex-workflow-workpool': ['github.com/convex/'],
  'stack/queues/redis-queues': ['github.com/redis/'],
  'stack/research_tools/cloudflare-browser-run': ['github.com/cloudflare/'],
  'stack/research_tools/exa': ['github.com/exa-labs/'],
  'stack/research_tools/firecrawl': ['github.com/firecrawl/'],
  'stack/research_tools/parallel': ['github.com/parallel-web/'],
  'stack/search/convex-search-rag': ['docs.convex.dev/'],
  'stack/secrets/infisical': ['infisical.com/'],
  'stack/secrets/platform-native-secrets': ['github.com/railwayapp/'],
  'stack/secrets/varlock': ['varlock.dev/'],
  'stack/tool_manager/mise': ['github.com/jdx/'],
  'stack/web_ui/react-vite-tanstack': ['github.com/TanStack/'],
  'stack/web_ui/sveltekit': ['github.com/sveltejs/'],
  'verification/agent_workflow/pstack-verification-loop': ['github.com/cursor/'],
  'verification/check/vp-check': ['github.com/oxc-project/'],
  'verification/data_shape/effect-schema-contracts': ['github.com/Effect-TS/'],
  'verification/errors/effect-tagged-errors': ['github.com/Effect-TS/'],
  'security/app_and_ci/opengrep': ['github.com/opengrep/'],
  'verification/static_analysis/vp-check-fallow': ['github.com/fallow-rs/'],
  'verification/verification/e2e-runner': ['e2e.com/'],
  'verification/verification/effect-vitest-e2e': ['github.com/Effect-TS/'],
  'verification/verification/tear': ['github.com/anomalyco/'],
};

test('every skill pointer names a vendor source reviewed for its own option', () => {
  const found = {};
  eachOption(({ domain, area, option }) => {
    const urls = [].concat(option.pointers?.skill ?? []);
    if (!urls.length) return;
    found[`${domain}/${area}/${option.id}`] = [...new Set(urls.map(url => {
      const { host, pathname } = new URL(url);
      return host === 'github.com' ? `github.com/${pathname.split('/')[1]}/` : `${host}/`;
    }))].sort();
  });
  assert.deepEqual(found, SKILL_SOURCES, 'change SKILL_SOURCES only after checking each source is the option\'s own vendor');
});
