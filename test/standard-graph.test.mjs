// The 3-domain graph is data, not code. These tests pin the locked schema and the adopted options, without importing the
// CLI, so any loader sees the same graph.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMAINS, FILES, readDomain } from '../lib/catalogue.mjs';

// Each domain as one graph, { version, domain, areas }, read from its folder of area files.
const graphs = Object.fromEntries(DOMAINS.map(domain => [domain, readDomain(FILES[domain], domain)]));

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
  const OPTIONAL = ['stack/olap', 'stack/billing', 'stack/edge', 'stack/object_storage', 'stack/queues', 'stack/crons',
    'stack/native_terminal', 'stack/app_config', 'stack/tool_manager', 'delivery/product_analytics'];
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
  hosting: ['cloudflare-static', 'railway', 'single-host-release-bundles'],
  database: ['postgres'],
  edge: ['cloudflare-workers-alchemy'],
  environments: ['tier-1-container-gate', 'zero-actions-previews'],
  observability: ['axiom-sentry'],
  release_cutting: ['changesets-semver'],
  email: ['resend'],
  queues: ['convex-workflow-workpool'],
  crons: ['convex-scheduler', 'systemd-user-timers'],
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
// Each adopted option is pinned to the narrow when that keeps it off every other repo: Convex, or a Linux single-host
// server or operations repo, so a web app on a platform never sees systemd timers.
const CONVEX_ONLY_ADOPTED = {
  queues: { 'convex-workflow-workpool': 'The store is Convex and work must finish across invocations.' },
  crons: {
    'convex-scheduler': 'The store is Convex and a job runs on a fixed or user-set schedule.',
    'systemd-user-timers': 'A Linux single-host server or operations repo whose jobs run on that host, not on a managed platform that has its own scheduler.',
  },
};
test('crons and queues have no unconditional default: each adopted option is pinned to its narrow when', () => {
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
    assert.ok(found, `${where}: exists in standard/${domain}/${areaId}.yml`);
    assert.equal(found.state, expected, `${where}: state`);
  }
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

test('verification/agent_workflow adopts the PStack verification loop and points at its plugin', () => {
  const area = graphs.verification.areas.agent_workflow;
  assert.ok(area, 'verification/agent_workflow exists');
  assert.deepEqual(area.options.map(o => [o.id, o.state]), [['pstack-verification-loop', 'adopted']]);
  assert.equal(area.options[0].pointers.docs, 'https://github.com/cursor/plugins/tree/main/pstack');
  assert.equal(area.options[0].pointers.tooling, 'https://github.com/cursor/plugins');
});

test('verification/verification: in-process proof and the e2e runner are separate options', () => {
  const runner = option('verification', 'verification', 'e2e-runner');
  assert.equal(runner.state, 'adopted');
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
    'verification/human_review/coderabbit-cli', 'verification/verification/e2e-runner']) {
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
    'delivery/ci_runners/local-webhook-dag', 'delivery/notifications/slack-one-way',
    // 0.59.0: the single-host operations picks, and the AGENTS.md ceiling eng scan checks.
    'stack/crons/systemd-user-timers', 'stack/hosting/single-host-release-bundles', 'verification/prose/short-agents-md'];
  // Upstreams with no llms.txt or consumer agent skill for these settings to point at; pnpm and OWASP ship contributor
  // skills only (llms.txt and SKILL.md 404, checked 12 Dec 2026). Python's, pytest's, pytest-xdist's and Hypothesis's
  // docs serve no llms.txt (404, checked 17 Dec 2026).
  // systemd's and the Linux man pages' sites serve no llms.txt (404, checked 18 Dec 2026).
  const NO_AGENT_SOURCE = ['verification/security/pnpm-supply-chain-defaults', 'verification/security/authz-boundary-tests',
    'stack/language/python-stdlib', 'verification/verification/pytest-hypothesis', 'stack/crons/systemd-user-timers',
    'stack/hosting/single-host-release-bundles'];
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

test('delivery/ci_gate/merge-queue is watched and carries no how', () => {
  const queue = option('delivery', 'ci_gate', 'merge-queue');
  assert.equal(queue.state, 'watchlist');
  assert.equal(queue.how, undefined, 'a watchlist option carries no how');
});
