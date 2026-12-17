// The 3-domain graph is data, not code. These tests pin the locked schema and the adopted options, without importing the
// CLI, so any loader sees the same graph.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

const PKG = path.resolve(new URL('..', import.meta.url).pathname);
const read = file => YAML.parse(fs.readFileSync(path.join(PKG, file), 'utf8'));

const files = {
  stack: 'standard/stack.yml',
  verification: 'standard/verification.yml',
  delivery: 'standard/delivery.yml',
};
const graphs = Object.fromEntries(Object.entries(files).map(([domain, file]) => [domain, read(file)]));

const STATES = ['adopted', 'bake-off', 'watchlist', 'rejected'];
const POINTER_KEYS = ['docs', 'llms_txt', 'skill', 'tooling', 'muse'];
const OPTION_FIELDS = ['id', 'name', 'state', 'when', 'why', 'how', 'signal', 'pointers', 'recheck_when', 'migrate_when'];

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
  const CHECKLISTS = ['stack/secrets', 'verification/security', 'verification/verification', 'delivery/ci_gate'];
  // Workload-scoped areas: scan asks about them only once the repo's files show an option or the record decides one.
  const OPTIONAL = ['stack/olap'];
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

// The adopted option ids each area carries. These are the house picks the graph must keep.
const ADOPTED = {
  language: ['python-stdlib', 'typescript-effect'],
  web_ui: ['astro', 'react-vite-tanstack'],
  data: ['convex', 'postgres-drizzle'],
  backend: ['convex-effect-adapter', 'effect-better-auth'],
  system_of_record: ['one-system-of-record'],
  business_logic: ['versioned-domain-code'],
  native_terminal: ['electron-expo-effect-cli-opentui'],
  boundaries: ['canonical-layout', 'single-convex-app-layout'],
  data_shape: ['effect-schema-contracts'],
  auth: ['better-auth', 'clerk', 'convex-auth', 'workos-authkit'],
  billing: ['stripe-billing-entitlements'],
  codebase: ['repo-walls-ratchets'],
  static_analysis: ['ruff-ty-shellcheck', 'vp-check-fallow'],
  verification: ['e2e-runner', 'effect-vitest-e2e', 'pytest-hypothesis'],
  errors: ['effect-tagged-errors'],
  app_config: ['effect-config-schema'],
  secrets: ['bitwarden-secrets-manager', 'ci-oidc', 'platform-native-secrets', 'sops-age', 'varlock'],
  prose: ['short-agents-md'],
  human_review: ['human-review-lightest'],
  package_manager: ['pnpm-viteplus', 'uv'],
  check: ['python-bash-check', 'vp-check'],
  install_shape: ['one-standard-machine-tool'],
  ci_gate: ['github-gate', 'sha-pinned-zizmor', 'split-build-oidc-publish'],
  ci_runners: ['blacksmith', 'github-hosted', 'local-webhook-dag', 'namespace'],
  notifications: ['slack-one-way'],
  hosting: ['cloudflare-static', 'railway'],
  database: ['postgres'],
  edge: ['cloudflare-workers-alchemy'],
  environments: ['tier-1-container-gate', 'zero-actions-previews'],
  observability: ['axiom-sentry'],
  release_cutting: ['changesets-semver'],
  email: ['resend'],
  queues: ['convex-workflow-workpool'],
  crons: ['convex-scheduler'],
  reversibility: ['reversibility-classes'],
  security: ['authz-boundary-tests', 'pnpm-supply-chain-defaults', 'secrets-history-scan'],
  garbage_collection: [],
  test_policy: [],
};

test('each area pins the adopted option ids the table names', () => {
  for (const [area, expected] of Object.entries(ADOPTED)) {
    const found = areaInGraph(area);
    assert.ok(found, `${area}: area exists`);
    const adopted = found.node.options.filter(option => option.state === 'adopted').map(option => option.id).sort();
    assert.deepEqual(adopted, [...expected].sort(), `${area}: adopted options`);
  }
});

test('the errors and app_config adopted options state when they apply', () => {
  const when = (domain, areaId, optionId) => graphs[domain].areas[areaId].options.find(option => option.id === optionId).when;
  assert.equal(when('verification', 'errors', 'effect-tagged-errors'), 'Any JS/TS app or service.');
  assert.equal(when('stack', 'app_config', 'effect-config-schema'), 'Any JS/TS app or service.');
});

const option = (domain, areaId, optionId) =>
  graphs[domain].areas[areaId].options.find(candidate => candidate.id === optionId);

test('a static marketing site has its own adopted picks, told apart from the app picks', () => {
  const astro = option('stack', 'web_ui', 'astro');
  assert.equal(astro.state, 'adopted', 'web_ui/astro is adopted');
  assert.equal(astro.when, 'Static or content-first marketing site.');
  assert.ok(astro.pointers.docs.includes('https://docs.astro.build/'), 'web_ui/astro points at the live docs');

  const staticHost = option('stack', 'hosting', 'cloudflare-static');
  assert.equal(staticHost.state, 'adopted', 'hosting/cloudflare-static is adopted');
  assert.equal(staticHost.when, 'Static marketing site (such as Astro).');
  assert.ok(staticHost.pointers.docs.length >= 2, 'hosting/cloudflare-static points at static assets and builds');

  // A marketing site must not match both the static pick and the app pick, and vice versa.
  assert.doesNotMatch(option('stack', 'web_ui', 'react-vite-tanstack').when, /marketing site/i);
  assert.doesNotMatch(option('stack', 'hosting', 'railway').when, /marketing site/i);
});

test('delivery/environments follows the pre-prod gate tier the repo is on', () => {
  const when = id => option('delivery', 'environments', id).when;
  const tierOne = when('tier-1-container-gate');
  assert.match(tierOne, /delivery\/pre_prod_gates\/tier-1/, 'tier 1 takes the container gate');
  assert.match(tierOne, /disposable local or CI container/, 'the archetype is named in the when');
  assert.doesNotMatch(tierOne, /tier-2|tier-3/, 'the container option does not also claim tiers 2 and 3');
  assert.match(when('zero-actions-previews'), /delivery\/pre_prod_gates\/tier-2/);
  assert.match(when('zero-actions-previews'), /tier-3/);
  assert.match(option('delivery', 'pre_prod_gates', 'tier-1').name, /disposable local or CI container/);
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

// Crons and queues have no unconditional default. Each adopted option there is pinned with its exact `when`, so a
// widened condition, or a new adopted option, fails here until it is approved.
const CONVEX_ONLY_ADOPTED = {
  queues: { 'convex-workflow-workpool': 'The store is Convex and work must finish across invocations.' },
  crons: { 'convex-scheduler': 'The store is Convex and a job runs on a fixed or user-set schedule.' },
};
test('crons and queues have no unconditional default: each adopted option is pinned to its Convex-only when', () => {
  for (const [area, pinned] of Object.entries(CONVEX_ONLY_ADOPTED)) {
    const found = areaInGraph(area);
    assert.ok(found, `${area}: area exists`);
    const adopted = Object.fromEntries(found.node.options.filter(option => option.state === 'adopted').map(option => [option.id, option.when]));
    assert.deepEqual(adopted, pinned, `${area}: adopted options and their when, exactly`);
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

// Entries verified against live upstream sources on 8 Dec 2026. The state records the evidence, so a
// watchlist option never quietly reads as a house default and a bake-off never reads as settled.
const FRONTIER = {
  'stack/language/blood': 'watchlist',
  'stack/web_ui/effect-ui': 'bake-off',
  'stack/data/tanstack-db': 'bake-off',
  'stack/backend/psychoscript': 'bake-off',
  'stack/backend/tanstack-ai': 'watchlist',
  'stack/native_terminal/rune': 'watchlist',
  'stack/edge/voidzero-void': 'bake-off',
  'stack/object_storage/cloudflare-r2': 'bake-off',
  'stack/queues/cloudflare-queues': 'bake-off',
  'stack/queues/transactional-outbox-workflows': 'bake-off',
  'stack/crons/cloudflare-workers-crons': 'bake-off',
  'verification/static_analysis/effect-tsgo': 'bake-off',
  'verification/verification/tanstack-oracles': 'watchlist',
  'verification/verification/tear': 'watchlist',
  'verification/check/tanstack-intent': 'bake-off',
  'verification/check/ts-rust': 'watchlist',
  'verification/security/pnpm-supply-chain-defaults': 'adopted',
  'verification/security/secrets-history-scan': 'adopted',
  'verification/security/authz-boundary-tests': 'adopted',
  'verification/security/agent-skill-integrity': 'bake-off',
  'verification/security/zizmor-workflow-scan': 'bake-off',
  'delivery/ci_runners/vite-plus-remote-cache': 'watchlist',
  'delivery/product_analytics/posthog-first-party-proxy': 'bake-off',
  'delivery/product_analytics/openpanel': 'watchlist',
  'delivery/product_analytics/rybbit': 'watchlist',
  'verification/security/install-firewall': 'bake-off',
  'verification/security/aikido-platform': 'bake-off',
  'verification/security/opengrep': 'watchlist',
  'verification/security/sandchest': 'watchlist',
  'stack/billing/stripe-billing-entitlements': 'adopted',
  'stack/billing/autumn': 'bake-off',
  'stack/billing/polar-mor': 'watchlist',
  'stack/billing/metronome-orb': 'watchlist',
  'stack/billing/lago': 'rejected',
  'stack/auth/convex-auth': 'adopted',
  'stack/auth/better-auth': 'adopted',
  'stack/auth/clerk': 'adopted',
  'stack/auth/workos-authkit': 'adopted',
  'delivery/ci_gate/sha-pinned-zizmor': 'adopted',
  'delivery/ci_gate/split-build-oidc-publish': 'adopted',
  // 0.48.0: GitHub offers a merge queue only on organization-owned repos that are public or on Enterprise Cloud, and
  // no Slaytek build has run one, so it is on the watchlist.
  'delivery/ci_gate/merge-queue': 'watchlist',
  'delivery/ci_runners/github-hosted': 'adopted',
  'delivery/ci_runners/blacksmith': 'adopted',
  'delivery/ci_runners/namespace': 'adopted',
  // stack/secrets, researched 11 Dec 2026; varlock adopted on Matt's call.
  'stack/secrets/platform-native-secrets': 'adopted',
  'stack/secrets/ci-oidc': 'adopted',
  'stack/secrets/bitwarden-secrets-manager': 'adopted',
  'stack/secrets/varlock': 'adopted',
  // verification failure-mode options, researched live 11 Dec 2026; the two new areas adopt nothing.
  'verification/codebase/oxlint-anti-slop-rules': 'watchlist',
  'verification/codebase/doc-code-bidirectional-check': 'watchlist',
  'verification/garbage_collection/golden-principle-sweep': 'watchlist',
  'verification/test_policy/keep-bar-test-delta': 'bake-off',
  'verification/test_policy/full-coverage-floor': 'watchlist',
  'verification/test_policy/no-unit-tests-runtime-only': 'watchlist',
  'stack/secrets/sops-age': 'adopted',
  'stack/secrets/infisical': 'bake-off',
  'stack/secrets/doppler': 'bake-off',
  'stack/secrets/onepassword-environments': 'bake-off',
  'stack/secrets/dotenvx': 'bake-off',
  'stack/secrets/varlock-credential-proxy': 'bake-off',
  'stack/secrets/gondolin': 'bake-off',
  'stack/secrets/infisical-agent-vault': 'bake-off',
  'stack/secrets/onepassword-openshell': 'watchlist',
  'stack/secrets/plaintext-secret-files': 'rejected',
  // 0.55.0, researched live 16 Dec 2026: a managed Postgres host to trial, and an optional OLAP area that adopts nothing.
  'stack/database/planetscale-postgres': 'bake-off',
  'stack/olap/clickhouse': 'watchlist',
  'stack/olap/duckdb-motherduck': 'watchlist',
  'stack/olap/timescaledb': 'watchlist',
};

test('every frontier entry carries the evidence state the research recorded', () => {
  for (const [where, expected] of Object.entries(FRONTIER)) {
    const [domain, areaId, optionId] = where.split('/');
    const found = option(domain, areaId, optionId);
    assert.ok(found, `${where}: exists in standard/${domain}.yml`);
    assert.equal(found.state, expected, `${where}: state`);
  }
});

// Tear is a watchlist entry: its why must say what it does and keep each caveat that holds it back.
test('verification/verification/tear states its hosts and its pre-1.0 caveats', () => {
  const tear = option('verification', 'verification', 'tear');
  for (const fact of [/0\.3\.1/, /MIT/, /EffectHostScheduler/, /@anomaly\/tear-cloudflare/, /@anomaly\/tear-browser/, /`tpbt1_`/,
    /pre-1\.0/, /without compatibility shims/, /pin exact versions/, /Bun on PATH/, /MySQL, with no Postgres/, /document no external production use/])
    assert.match(tear.why.replace(/\s+/g, ' '), fact);
  // Tear's own CI passed on the v0.3.1 commit; its STATUS.md "No CI" line is stale, so the why must not repeat it.
  assert.doesNotMatch(tear.why.replace(/\s+/g, ' '), /no CI/i);
  assert.deepEqual(tear.pointers, { docs: 'https://github.com/anomalyco/tear', skill: 'https://github.com/anomalyco/tear/blob/dev/skills/tear/SKILL.md' });
});

test('the five areas that had no options now answer their question', () => {
  for (const [domain, areaId] of [
    ['stack', 'object_storage'],
    ['stack', 'queues'],
    ['stack', 'crons'],
    ['verification', 'security'],
    ['delivery', 'product_analytics'],
  ]) assert.ok(graphs[domain].areas[areaId].options.length > 0, `${domain}/${areaId}: populated`);
});

test('stack/native_terminal/rune names the framework, with its proof client kept as the muse', () => {
  const rune = option('stack', 'native_terminal', 'rune');
  assert.equal(rune.state, 'watchlist', 'a pre-release framework is not the default');
  assert.equal(rune.pointers.docs, 'https://github.com/anomalyco/rune', 'docs point at the framework, not the client');
  assert.ok([].concat(rune.pointers.muse).includes('https://github.com/anomalyco/opencode/tree/dev/packages/desktop'), 'the proof client is the muse');
  assert.ok(!JSON.stringify(rune.pointers).includes('opencode-rune'), 'the archived opencode-rune repo is no longer a pointer');
  assert.match(rune.why, /headless/, 'the agent-checkable headless mode is the draw');
  assert.match(rune.why, /crates\.io name `rune` belongs to a different/, 'the crates.io name collision is stated');
});

test('edge and static hosting point at the cf CLI beside Wrangler', () => {
  const CF = 'https://developers.cloudflare.com/cf/';
  const urls = pointers => [].concat(...Object.values(pointers));
  assert.ok(urls(option('stack', 'edge', 'cloudflare-workers-alchemy').pointers).includes(CF), 'edge/alchemy');
  assert.ok(urls(option('stack', 'edge', 'voidzero-void').pointers).includes(CF), 'edge/void');
  assert.ok(urls(option('stack', 'hosting', 'cloudflare-static').pointers).includes(CF), 'hosting/cloudflare-static');
});

test('web_ui/effect-ui names the effectcn component layer as a muse, with its snapshot state', () => {
  const ui = option('stack', 'web_ui', 'effect-ui');
  assert.ok([].concat(ui.pointers.muse).includes('https://github.com/Effect-TS/effectcn'), 'effectcn is a muse');
  assert.match(ui.signal.source, /effectcn at 0\.0\.0 on pkg\.pr\.new snapshots/, 'the snapshot-only state is dated');
});

// Security guidance here is defensive: controls a repo adds, never a case or payload that shows an attack.
test('security options stay defensive, with no exploit case or payload', () => {
  const OFFENSIVE = /\b(?:exploit|payload|shellcode|reverse shell|CVE-\d)/i;
  for (const entry of graphs.verification.areas.security.options)
    for (const key of ['name', 'when', 'why']) assert.doesNotMatch(entry[key], OFFENSIVE, `verification/security/${entry.id}: ${key}`);
});

// The four auth picks split on who holds the user list and which enterprise needs apply, so each when names the
// boundary the others defer to and a repo matches one of them.
test('stack/auth: the four adopted picks defer to one another on stated boundaries', () => {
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

test('delivery/ci_gate states no runner preference and ci_runners holds the adopted runners', () => {
  for (const text of strings(graphs.delivery.areas.ci_gate)) assert.doesNotMatch(text, /no house preference/i);
  assert.match(option('delivery', 'ci_runners', 'blacksmith').when, /up to about\s+15,000/);
  assert.match(option('delivery', 'ci_runners', 'namespace').when, /above about 15,000 4-vCPU x64 Linux job-minutes/, 'the same x64 Linux cutoff as Blacksmith');
  assert.match(option('delivery', 'ci_runners', 'blacksmith').why, /or at the closest available shape where their sizes differ/);
  assert.match(option('delivery', 'ci_runners', 'blacksmith').when, /other runner shapes: see why/);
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

// The why must stand on first principles: what each PStack skill does in the loop and what a decline must name, never
// "PStack is good" or a why that only repeats the option's name.
test('verification/agent_workflow adopts the PStack verification loop with a why that says what each skill does', () => {
  const area = graphs.verification.areas.agent_workflow;
  assert.ok(area, 'verification/agent_workflow exists');
  assert.equal(area.question, 'Which agent engineering skillset and verification-skill loop should this repo use?');
  assert.deepEqual(area.options.map(o => [o.id, o.state]), [['pstack-verification-loop', 'adopted']]);
  const loop = area.options[0];
  assert.equal(loop.pointers.docs, 'https://github.com/cursor/plugins/tree/main/pstack');
  assert.equal(loop.pointers.tooling, 'https://github.com/cursor/plugins');
  assert.match(loop.signal.source, /cursor\/plugins pstack v\d+\.\d+\.\d+ \(MIT, Lauren Tan\)/);
  for (const [skill, job] of [
    ['poteto-mode', /routes a task to a playbook/], ['poteto-help', /answers which skill fits/],
    ['create-verification-skill', /repo-local `verify-<app>` skill .*drives\s+the real app/s],
    ['maintain-verification-skill', /keeps the\s+feature map true/], ['create-formal-verification-skill', /model checker or verifier/],
    ['maintain-formal-verification-skill', /back in line after the code moves/]]) {
    assert.ok(loop.why.includes(`\`${skill}\``), `the why names ${skill}`);
    assert.match(loop.why, job, `the why says what ${skill} does`);
  }
  assert.match(loop.why, /daily or weekly/, 'the verification skill runs on an interval');
  assert.match(loop.why, /concurrency, retries, state machines/, 'formal verification is aimed where tests reach least');
  assert.match(loop.why, /not-applicable with a reason naming what replaces this loop/, 'a decline names its replacement');
  assert.doesNotMatch(loop.why, /\bPStack is (?:good|great|the best)|\bbest[- ]in[- ]class\b|\bindustry[- ]standard\b|\bbecause it is PStack\b/i);
});

const TIME_UNITS = /\b(?:days?|weeks?|months?|hours?)\b|week-?\d/i;

// An outbox records the job atomically with the commit; a retry after a crash runs it again, so delivery is at least
// once and each job is idempotent by its id, never exactly once (v0.35.7 review, planner 10 Dec 2026).
test('stack/queues/transactional-outbox-workflows promises at-least-once runs, idempotent by job id', () => {
  const outbox = option('stack', 'queues', 'transactional-outbox-workflows');
  assert.match(outbox.when, /recorded atomically with a database commit and run at least once \(idempotent by job id\)/);
  assert.doesNotMatch(`${outbox.when} ${outbox.why}`, /start exactly once|run exactly once/);
  assert.match(outbox.why, /each job must be idempotent by its job id/);
});

// Always-latest (Matt, 10 Dec 2026): eng.config.yml records decisions, never a runtime pin.
test('stack/install_shape/one-standard-machine-tool says eng runs the newest installed release and is never pinned', () => {
  const tool = option('stack', 'install_shape', 'one-standard-machine-tool');
  assert.match(tool.why, /always runs its newest\s+installed release: eng\.config\.yml records decisions, never a runtime pin/);
  assert.match(tool.why, /keeps it current with eng-machine-install latest/);
});

test('stack/backend/confect is a watchlist option whose why states the verified caveats', () => {
  const confect = option('stack', 'backend', 'confect');
  assert.equal(confect.state, 'watchlist');
  assert.equal(confect.pointers.docs, 'https://confect.dev/');
  assert.equal(confect.pointers.tooling, 'https://github.com/rjdellecese/confect');
  assert.match(confect.signal.source, /@confect\/core 11\.1\.0 \(ISC\)/);
  for (const [fact, pattern] of [
    ['one maintainer, not a Convex package', /One maintainer builds it \(ISC\); it is not a Convex package/],
    ['Effect 4 only', /Effect 4 only \(peer `effect` ~4\.2\.0\)/],
    ['major-version churn', /11 semver majors/],
    ['no component authoring', /cannot author Convex components\s+\(#646\)/],
    ['no Convex Auth', /does not support Convex Auth \(#250\)/],
    ['per-call and bundle cost, attributed', /`@confect\/server` 10\.3\.2[\s\S]*about 13 ms[\s\S]*430 KB \(#853\)/],
    ['context reuse residue, attributed', /10\.6\.0 with\s+`experimental_reuseContext`[\s\S]*empty warm query still cost a median 0\.7 ms more\s+than an empty plain Convex query \(#936\)/]])
    assert.match(confect.why, pattern, fact);
  assert.doesNotMatch(confect.recheck_when, TIME_UNITS, 'a recheck is an event, not a date');
});

test('the Effect + Convex whys say the validators are compiled, not duplicated, and where Effect runs', () => {
  const adapter = option('stack', 'backend', 'convex-effect-adapter');
  assert.match(adapter.why, /Rust core/);
  assert.match(adapter.why, /compiles each\s+Effect Schema's encoded side down to those validators/);
  assert.match(adapter.why, /`Schema\.TaggedError` maps to a stable code in `ConvexError\.data`/);
  assert.match(adapter.why, /without `vi\.mock`/);
  assert.match(adapter.why, /queries and mutations are deterministic\s+and cannot `fetch`/);
  assert.match(adapter.why, /actions, HTTP actions, Node actions and pure\s+`packages\/domain` modules/);
  assert.match(adapter.why, /`@convex-dev\/workflow`\s+or `@convex-dev\/workpool`/);
  assert.match(option('verification', 'data_shape', 'effect-schema-contracts').why, /not a second schema/);
  assert.match(option('verification', 'errors', 'effect-tagged-errors').why, /`ConvexError\.data`/);
  for (const [domain, area, id] of [['stack', 'backend', 'convex-effect-adapter'], ['stack', 'backend', 'confect'],
    ['verification', 'data_shape', 'effect-schema-contracts'], ['verification', 'errors', 'effect-tagged-errors']])
    assert.doesNotMatch(option(domain, area, id).recheck_when, TIME_UNITS, `${domain}/${area}/${id}: recheck_when`);
});

// Verified 9 Dec 2026 against GitHub and npm: Effect-TS/ui is archived and Effect UI ships in the effect package.
test('web_ui: good-css on both adopted picks, Effect UI points at the monorepo, UI SDK is watched', () => {
  for (const id of ['react-vite-tanstack', 'astro']) {
    const pick = option('stack', 'web_ui', id);
    assert.ok([].concat(pick.pointers.docs).includes('https://good-css.com/'), `${id}: good-css docs`);
    assert.ok([].concat(pick.pointers.llms_txt).includes('https://good-css.com/llms.txt'), `${id}: good-css llms.txt`);
  }
  const ui = option('stack', 'web_ui', 'effect-ui');
  const urls = [].concat(...Object.values(ui.pointers));
  assert.ok(!urls.includes('https://github.com/Effect-TS/ui'), 'the archived Effect-TS/ui repo is no pointer');
  assert.ok(urls.includes('https://github.com/Effect-TS/effect/tree/main/packages/effect/src/ui'), 'the monorepo source');
  assert.equal(ui.pointers.docs, 'https://ui.effect.website/');
  assert.equal(ui.recheck_when, 'Effect UI leaves @stability experimental.');
  const sdk = option('stack', 'web_ui', 'ui-sdk-behaviors');
  assert.equal(sdk.state, 'watchlist');
  assert.deepEqual(sdk.pointers, { docs: ['https://ui-sdk.dev/docs', 'https://ui-sdk.dev/docs/agents'], tooling: 'https://github.com/vercel-labs/ui' });
  for (const fact of [/no runtime dependencies/, /WAI-ARIA Authoring Practices/, /`@ui-sdk\/core\/agent`/, /overlaps Base UI/, /two primitive layers/, /Vercel Labs beta/])
    assert.match(sdk.why, fact);
  assert.equal(sdk.recheck_when, '@ui-sdk/core leaves beta, or a real repo proves it alongside or in place of Base UI.');
});

test('verification/human_review/coderabbit-cli is watched, with its free-plan limit stated', () => {
  const cli = option('verification', 'human_review', 'coderabbit-cli');
  assert.equal(cli.state, 'watchlist');
  assert.equal(cli.pointers.docs, 'https://docs.coderabbit.ai/cli');
  assert.match(cli.why, /free plan runs basic\s+static analysis with limited daily usage/);
  assert.match(cli.why, /`--agent` emits NDJSON events,\s+findings among them, and `--gate <severity>` fails the command when a finding meets that threshold/);
  assert.doesNotMatch(cli.recheck_when, TIME_UNITS);
});

test('verification/verification is a checklist: in-process proof and the e2e runner are separate lanes', () => {
  const runner = option('verification', 'verification', 'e2e-runner');
  assert.equal(runner.state, 'adopted');
  assert.deepEqual(runner.pointers, {
    docs: 'https://e2e.com/docs',
    llms_txt: 'https://e2e.com/llms.txt',
    skill: 'https://e2e.com/docs/coding-agents',
    tooling: 'https://github.com/e2e-inc/e2e',
    muse: 'https://github.com/e2e-inc/e2e-software-factory',
  });
  // Each cost carries the qualifier the bundled docs give it, never a blanket promise.
  for (const fact of [/pre-1\.0 \(0\.26\.1\), so pin an exact version/, /Node `\^22\.22\.3 \|\| >=24\.8\.0` or, for web tests,\s+Bun 1\.4\.3\+/,
    /its quickstart says to run inside WSL on Windows/, /With the built-in executor,\s+`agent\.assert`, `agent\.waitFor` and `agent\.extract` call the model on every run/,
    /recorded to\s+`\.e2e\/cache\/` in read-write mode only when a later check/, /read-only by default, replays with no model call only once matching recordings reach it: commit them, or restore them in CI/, /a step never recorded, or one with a gap or truncated\s+recording, still runs live/,
    /`<secret:name>` in the model's text input and in reports, but a value shown outside a secure field is\s+in screenshots/, /video masks nothing/,
    /experimental macOS-only engine/, /`decisionFilter\(\)`/, /`defineService`/, /`defineTool`/, /`e2e mcp`/, /`e2e explore`/, /`toHaveScreenshot`/])
    assert.match(runner.why, fact);
  assert.doesNotMatch(runner.recheck_when, TIME_UNITS);
  const inProcess = option('verification', 'verification', 'effect-vitest-e2e');
  assert.ok(![inProcess.pointers.docs].flat().some(url => url.includes('e2e.com')), 'the e2e runner has its own option');
  assert.doesNotMatch(inProcess.recheck_when, /TesterArmy/);
  assert.match(inProcess.why, /separate lane: e2e-runner/);
  const hidden = option('verification', 'verification', 'hidden-acceptance-tests');
  assert.equal(hidden.pointers.docs, 'https://factory.strongdm.ai/', 'e2e.com does not hide tests from a builder');
  assert.match(hidden.why, /often stored outside the codebase/);
  assert.match(hidden.why, /does not by itself stop a builder that can write there/);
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

// The 0.35.5 accuracy sweep: each correction is pinned to what its primary source says, so a stale copy-back fails.
test('catalogue facts match their sources: Effect v4 docs, pnpm defaults, lockfiles and the moved repos', () => {
  assert.equal(option('stack', 'app_config', 'effect-config-schema').pointers.docs, 'https://effect.website/docs/v4/configuration/');
  assert.equal(option('verification', 'data_shape', 'effect-schema-contracts').pointers.docs, 'https://effect.website/docs/v4/schema/introduction');
  assert.equal(option('verification', 'errors', 'effect-tagged-errors').pointers.docs, 'https://effect.website/docs/v4/error-management/expected-errors');
  const svelte = option('stack', 'web_ui', 'sveltekit');
  // The facts, not the sentence: scripts are linted, templates are not, and JS plugins do not run on Svelte.
  assert.match(svelte.why, /lints only the `<script>`\s+block/, 'scripts are linted');
  assert.match(svelte.why, /never its template/, 'templates are not');
  assert.match(svelte.why, /JS plugins[\s\S]*do not run on Svelte/, 'nor are JS plugins');
  const pnpm = option('verification', 'security', 'pnpm-supply-chain-defaults');
  assert.match(pnpm.why, /`trustPolicy` is `off` by default, so set `no-downgrade`/);
  assert.match(pnpm.why, /built-in 1440 minutes is non-strict/, 'the default window is not a hard gate');
  assert.match(pnpm.why, /`permissions\.<package>\.build` entry outranks it/);
  assert.match(pnpm.why, /`permissions\.<package>\.skills: false`/);
  assert.doesNotMatch(pnpm.why, /`permissions\.skills: false`/, 'the skills permission is per package');
  assert.match(option('verification', 'check', 'vp-check').why, /`lint\.options\.typeAware` and\s+`lint\.options\.typeCheck` are both on/);
  const rabbit = option('verification', 'human_review', 'coderabbit-cli');
  assert.match(rabbit.why, /CLI 0\.9\.7 or later, `coderabbit verify`/);
  assert.match(rabbit.signal.source, /still open beta/, 'the CLI docs still say open beta');
  assert.equal(option('verification', 'check', 'tanstack-intent').name.startsWith('`@tanstack/intent`'), true, 'tanstack-intent is a keyword, not the package');
  const pointers = Object.values(graphs).flatMap(graph => Object.values(graph.areas).flatMap(node => node.options.map(o => o.pointers)));
  assert.doesNotMatch(JSON.stringify(pointers), /woodruffw\/zizmor|docs\.anthropic\.com\/en\/docs\/claude-code|hark\.fyi|cli\/v10\//, 'no moved or retired pointer');
  const lock = option('delivery', 'ci_gate', 'sha-pinned-zizmor');
  assert.match(lock.why, /supersedes SHA pinning for repos that adopt it/);
  assert.match(lock.why, /Reusable workflow calls are not locked/);
  assert.match(lock.why, /called workflow itself must be onboarded to the lockfile in its own repository, or the caller's run is\s+blocked, whatever its pins/);
  assert.doesNotMatch(lock.why, /own repository must be onboarded too/, 'the called workflow is onboarded, not just its repository');
  assert.match(lock.why, /stays outside Require lockfile and pins every action by full SHA/, 'SHA-only is the route outside the policy');
  assert.doesNotMatch(option('delivery', 'observability', 'axiom-sentry').recheck_when, /Cloudflare observability billing/, 'no copy-pasted trigger');
  assert.equal(option('delivery', 'ci_runners', 'boat').pointers.docs, 'https://docs.boat.dev/ci');
  for (const id of ['stack/web_ui/react-vite-tanstack', 'stack/web_ui/sveltekit', 'stack/data/zero', 'stack/edge/cloudflare-workers-alchemy',
    'verification/static_analysis/vp-check-fallow', 'verification/verification/tanstack-oracles', 'delivery/ci_gate/sha-pinned-zizmor',
    'delivery/observability/axiom-sentry', 'delivery/observability/cloudflare-observability']) {
    const [domain, areaId, optionId] = id.split('/');
    assert.doesNotMatch(option(domain, areaId, optionId).recheck_when, CALENDAR, `${id}: recheck_when names no calendar time`);
  }
});

// A tool that hands real values to the process it launches delivers credentials; it does not contain them. Only the
// proxy and gateway options claim credential-blind use, and each states what it still needs.
test('stack/secrets: delivery tools claim no containment, and credential-blind options state their limits', () => {
  const secrets = id => option('stack', 'secrets', id);
  const app = option('stack', 'app_config', 'effect-config-schema');
  assert.equal(app.state, 'adopted', 'app_config keeps typed startup config beside the new area');
  const varlock = secrets('varlock').why;
  assert.match(varlock, /`varlock load --agent` prints JSON with sensitive values redacted/);
  assert.match(varlock, /`varlock run` hand real values to the caller\s+or child/);
  assert.match(varlock, /`run` redacts only piped or redirected output/);
  assert.match(varlock, /`__VARLOCK_ENV`/);
  assert.match(varlock, /Credential-blind egress is the separate `varlock proxy`/);
  assert.match(secrets('varlock').signal.source, /varlock 1\.26\.0/);
  assert.match(secrets('bitwarden-secrets-manager').why, /`bws run`\s+injects real values into the child process, so it delivers credentials and contains nothing/);
  assert.match(secrets('doppler').why, /`doppler run` hands the launched process\s+real values/);
  const proxy = secrets('varlock-credential-proxy').why;
  for (const limit of [/early preview/, /raises the bar rather than drawing a boundary/, /Default egress is permissive/, /macOS-only/, /response scrubbing does not contain/])
    assert.match(proxy, limit);
  assert.match(secrets('ci-oidc').why, /No static secret is a property of each job, not of\s+the repo/);
  for (const [id, node] of Object.entries({ varlock: secrets('varlock'), sops: secrets('sops-age'), dotenvx: secrets('dotenvx') }))
    assert.doesNotMatch(node.why, /agent (?:never|cannot) (?:sees?|reads?)|keeps? (?:secrets|credentials) (?:away )?from (?:the )?agents?/i, `${id}: no containment claim`);
});

// 0.39.0: how is upstream-first wiring guidance, written only after its option's primary sources are read live. It holds
// a stable contract, version-anchored traps and the day they were checked, plus an optional guide command; web links
// live in pointers, where the daily drift check watches them. Adding a how to another option changes this list on purpose.
test('the researched adopted options carry a structured how, checked live, with no web link', () => {
  const HOW = ['stack/language/typescript-effect', 'stack/secrets/varlock', 'verification/check/vp-check',
    'verification/static_analysis/vp-check-fallow', 'verification/verification/e2e-runner',
    'verification/agent_workflow/pstack-verification-loop', 'verification/codebase/repo-walls-ratchets',
    'stack/data/postgres-drizzle', 'stack/data/convex', 'stack/auth/better-auth', 'stack/web_ui/react-vite-tanstack',
    'stack/package_manager/pnpm-viteplus',
    'verification/security/pnpm-supply-chain-defaults', 'verification/security/secrets-history-scan',
    'verification/security/authz-boundary-tests', 'delivery/ci_gate/github-gate', 'delivery/ci_gate/sha-pinned-zizmor',
    'delivery/ci_gate/split-build-oidc-publish', 'stack/auth/workos-authkit',
    'stack/billing/stripe-billing-entitlements', 'stack/email/resend', 'stack/edge/cloudflare-workers-alchemy',
    'stack/hosting/railway', 'delivery/observability/axiom-sentry',
    // 0.56.1: the Python and operations picks adopted in 0.56.0.
    'stack/language/python-stdlib', 'stack/package_manager/uv', 'verification/static_analysis/ruff-ty-shellcheck',
    'verification/verification/pytest-hypothesis', 'verification/check/python-bash-check',
    'delivery/ci_runners/local-webhook-dag', 'delivery/notifications/slack-one-way'];
  // Upstreams with no llms.txt or consumer agent skill for these settings to point at; pnpm and OWASP ship contributor
  // skills only (llms.txt and SKILL.md 404, checked 12 Dec 2026). Python's, pytest's, pytest-xdist's and Hypothesis's
  // docs serve no llms.txt (404, checked 17 Dec 2026).
  const NO_AGENT_SOURCE = ['verification/security/pnpm-supply-chain-defaults', 'verification/security/authz-boundary-tests',
    'stack/language/python-stdlib', 'verification/verification/pytest-hypothesis'];
  const carried = [];
  eachOption(({ domain, area, option }) => {
    if (option.how === undefined) return;
    const where = `${domain}/${area}/${option.id}`;
    carried.push(where);
    assert.equal(option.state, 'adopted', `${where}: a how is wiring guidance for an adopted pick`);
    const { guide, contract, traps, verified_on: verifiedOn, ...rest } = option.how;
    assert.deepEqual(Object.keys(rest), [], `${where}: how holds guide, contract, traps and verified_on only`);
    assert.ok(isText(contract) && Array.isArray(traps) && traps.length && traps.every(isText), `${where}: contract and traps`);
    assert.match(verifiedOn, /^\d{4}-\d{2}-\d{2}$/, `${where}: verified_on`);
    for (const text of [guide, contract, ...traps].filter(Boolean))
      assert.doesNotMatch(text, /https?:\/\//, `${where}: links belong in pointers`);
    if (NO_AGENT_SOURCE.includes(where)) assert.ok(!option.pointers.llms_txt && !option.pointers.skill, `${where}: now has one`);
    else assert.ok(option.pointers.llms_txt || option.pointers.skill, `${where}: an upstream llms_txt or skill pointer`);
  });
  assert.deepEqual(carried.sort(), HOW.sort());
});

// 0.48.0: agents defaulted to GitHub's merge queue on repos whose plan has none. The plan limit leads the name and
// when, the gate's traps say what each plan allows, and the queue's why names the paths for a private repo.
test('delivery/ci_gate: merge-queue leads with GitHub plan eligibility, and github-gate says what each plan allows', () => {
  const queue = option('delivery', 'ci_gate', 'merge-queue');
  assert.equal(queue.state, 'watchlist');
  assert.equal(queue.how, undefined, 'a watchlist option carries no how');
  for (const key of ['name', 'when']) assert.match(queue[key], /organization-owned repos? that (?:are|is) public,? or private on GitHub Enterprise Cloud/, key);
  assert.match(queue.name, /never on a personal repo, or a private repo on GitHub Free or Team/);
  assert.match(queue.why, /no Slaytek build has run one/);
  assert.match(queue.why, /Graphite Merge Queue \(Graphite's\s+Team plan or above/);
  assert.match(queue.why, /serializes merges under `delivery\/ci_gate\/github-gate`/);
  assert.match(queue.why, /report on the queue's commit \(in GitHub\s+Actions, run on the `merge_group` event\)/, 'merge_group is the Actions trigger, not every CI');
  assert.match(queue.why, /A private repo on GitHub\s+Free can enforce neither: one lander merging at a time is a convention there/);
  for (const url of ['https://graphite.com/docs/graphite-merge-queue', 'https://graphite.com/pricing']) assert.ok(queue.pointers.docs.includes(url), url);
  const plan = option('delivery', 'ci_gate', 'github-gate').how.traps.find(t => t.startsWith('What the plan allows'));
  for (const fact of [/private\s+repos on GitHub Pro \(personal\), Team or Enterprise Cloud/, /a private repo on GitHub Free, personal or\s+organization, has neither/,
    /never on a personal repo or a private Free or Team organization repo/, /`delivery\/delivery_roles\/four-role-stateless-lander`/,
    /A private Free repo can enforce none of this: one\s+lander merging at a time is a convention there/])
    assert.match(plan, fact);
});

// 0.50.0: Blood stays on the watchlist with what its live site and repo state on 14 Dec 2026, in dated words only.
test('stack/language/blood: watchlist, grounded in the live site, and dated without relative time words', () => {
  const blood = option('stack', 'language', 'blood');
  assert.equal(blood.state, 'watchlist');
  assert.equal(blood.how, undefined);
  for (const fact of [/zero `unsafe`/, /refinement types/, /`needs`/, /`fails`/, /lexical ownership/, /`bgrep`, `bfd`, `bdu`, `bjq`, `bawk`/,
    /Windows x86_64/, /native code and WebAssembly/, /one-file\s+edit rechecked in 32 ms/, /cannot build and verify its own pilot/, /as of 14 Dec 2026, the compiler, the standard library source and the language\s+docs have not been released/])
    assert.match(blood.why, fact);
  assert.doesNotMatch(blood.name, /WebAssembly|wasm/i, 'the WebAssembly target is the homepage claim, attributed in why only');
  for (const text of [blood.name, blood.when, blood.why, blood.recheck_when])
    assert.doesNotMatch(text, /next week|placeholder|soon|\byet\b|in milliseconds/i, 'no relative time words, no stale or general claims');
  assert.deepEqual(blood.pointers, { docs: 'https://blood-lang.org/', llms_txt: 'https://blood-lang.org/llms.txt', tooling: 'https://github.com/anomalyco/blood' });
  assert.match(blood.signal.source, /^Live check 14 Dec 2026/);
});

// 0.48.0: two HIGH advisories let a website run code through an anonymous-mode `convex dev` before 1.48.0.
// 0.53.1: a third (GHSA-x7w9-v9f4-288p) covers logged-in local deployments on 1.15.0 to 1.40.x; 1.48.0 still fixes all three.
test('stack/data/convex: a trap names all three local-dev advisories and the fixed release', () => {
  const trap = option('stack', 'data', 'convex').how.traps.find(t => t.includes('GHSA-p8mc-r577-q897'));
  for (const fact of [/GHSA-x7w9-v9f4-288p/, /logged-in local deployment/, /1\.15\.0 to 1\.40\.x/, /1\.22\.0 to 1\.40\.x/, /1\.41\.0 to 1\.47\.x/, /GHSA-qw8j-4xj7-6f28/, /`convex` 1\.48\.0 or\s+later/, /[Cc]loud and self-hosted deployments are not affected/])
    assert.match(trap, fact);
});

// 0.56.1: a CRITICAL advisory lets a request run code on a network-exposed Vite dev server before vite-plus 1.5.1. The
// advisory names Vite 8.2.5 as fixed, but npm never published it; 8.2.6 is the first fixed 8.2 release.
test('stack/package_manager/pnpm-viteplus: a trap names the Vite dev server advisory and the fixed releases', () => {
  const trap = option('stack', 'package_manager', 'pnpm-viteplus').how.traps.find(t => t.includes('GHSA-p4f5-76q4-ffq7'));
  for (const fact of [/`--host` or `server.host`/, /`vite-plus` 1\.5\.1 or later/, /8\.3\.7,\s+8\.2\.6, 8\.1\.7, 7\.3\.8 or 6\.4\.6/, /8\.2\.5, which npm never\s+published/, /loopback/])
    assert.match(trap, fact);
});

// 0.53.2: four live-checked updates that change no state, add no option and bump no epoch.
test('0.53.2: the OIDC tag-push trap, the symlink-to-config check, the effecttsgo Oxlint rules and OpenCode on Rune', () => {
  const oidc = option('delivery', 'ci_gate', 'split-build-oidc-publish');
  const trap = oidc.how.traps.find(t => t.includes('GHSA-997x-r2vh-w8r5'));
  for (const fact of [/proves which workflow published, not that anyone reviewed/, /unsigned commits/, /no protection rules/, /every tag the publish workflow\s+accepts/, /required reviewers/])
    assert.match(trap, fact);
  const trust = option('verification', 'security', 'agent-trust-boundary');
  assert.equal(trust.state, 'bake-off');
  assert.match(trust.why, /resolve symlinks\s+first/);
  assert.match(trust.why, /GHSA-v428-q8gr-cfpg/);
  const tsgo = option('verification', 'static_analysis', 'effect-tsgo');
  assert.equal(tsgo.state, 'bake-off');
  assert.match(tsgo.why, /`effecttsgo\/\*` Oxlint rules/);
  assert.match(tsgo.signal.source, /0\.78\.0 \(13 Dec 2026\)/);
  assert.match(tsgo.signal.source, /recheck met 15 Dec 2026/);
  const rune = option('stack', 'native_terminal', 'rune');
  assert.equal(rune.state, 'watchlist');
  assert.match(rune.why, /`dev` desktop feed served Rune for 20 macOS,\s+Windows and Linux targets/);
  assert.match(rune.why, /`latest` still served Electron 2\.5\.1/);
  assert.match(rune.recheck_when, /crates\.io, or a Slaytek desktop trial/);
});

// 0.56.0: Python and shell operations repos get adopted picks, a local CI conductor and one-way Slack notices join
// delivery, and Sidetone (hark) leaves the catalogue.
test('0.56.0: Python ops picks, the local CI conductor scoped to trusted repos, Slack notices and Sidetone removed', () => {
  assert.match(option('stack', 'language', 'python-stdlib').when, /no web UI/);
  assert.match(option('stack', 'language', 'typescript-effect').when, /JS\/TS app/, 'TypeScript stays the app default');
  assert.equal(option('stack', 'package_manager', 'uv').pointers.docs, 'https://docs.astral.sh/uv/');
  const lint = option('verification', 'static_analysis', 'ruff-ty-shellcheck');
  for (const fact of [/`shellcheck -S error`/, /3\.43 GiB/, /100\s+KiB/, /suppressions are counted in a committed JSON/])
    assert.match(lint.why, fact);
  const proof = option('verification', 'verification', 'pytest-hypothesis');
  assert.match(proof.why, /capped at 4 \(`-n auto --maxprocesses 4`/);
  assert.match(option('stack', 'package_manager', 'uv').why, /`--no-dev`/, 'uv syncs the dev group by default');
  const karva = option('verification', 'verification', 'karva');
  assert.equal(karva.state, 'watchlist');
  assert.match(karva.why, /alpha/);
  const dag = option('delivery', 'ci_runners', 'local-webhook-dag');
  assert.match(dag.when, /never for public repos, forks or untrusted pull requests/);
  assert.match(dag.why, /verifies each webhook's signature/);
  assert.deepEqual(graphs.delivery.areas.notifications.options.map(o => o.id), ['slack-one-way'], 'hark is removed');
  assert.doesNotMatch(JSON.stringify(graphs), /sidetone/i, 'no Sidetone pointer or mention is left');
  assert.match(option('delivery', 'notifications', 'slack-one-way').why, /secret store, never in the repo/);
  assert.match(option('stack', 'language', 'blood').why, /only `bdu` runs in production/);
});
