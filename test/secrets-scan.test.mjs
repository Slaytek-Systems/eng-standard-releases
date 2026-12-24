// stack/secrets detections: file names, manifest scripts and workflow steps only. No value is read out: a dotenv file
// is listed by name and never opened, and a .sops.yaml is parsed only for an age recipient. Every fixture is synthetic,
// and every "secret" below is an invented marker string that must never reach any output.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import YAML from 'yaml';
import { collectFacts, questions } from '../lib/scan.mjs';
import { loadCatalogue } from '../lib/catalogue.mjs';
import { engIn } from './support/eng-cli.mjs';
import { forAll } from './support/property.mjs';

// Synthetic public recipients, correctly encoded (Bech32 checksum, SSH wire format) over counting bytes; no key exists.
const AGE_A = 'age1qqqsyqcyq5rqwzqfpg9scrgwpugpzysnzs23v9ccrydpk8qarc0savhh7m';
const AGE_B = 'age1v3jkvemgd94xkmrddehhqutjwd682anh0puh57mu04l8lqyps2psm0jf5a';
const AGE_PLUGIN = 'age1synthetic1qqqsyqcyq5rqwuj8w3m';
const SSH_ED25519 = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f';
const SSH_MISMATCH = 'ssh-ed25519 AAAAB3NzaC1yc2EAAAAgAAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=';
const SSH_RSA = 'ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAAAggDFAwoRGB8mLTQ7QklQV15lbHN6gYiPlp2kq7K5wMfO1dzj6vH4/wYNFBsiKTA3PkVMU1phaG92fYSLkpmgp661vMPK0djf5u30+wIJEBceJSwzOkFIT1ZdZGtyeYCHjpWco6qxuL/GzdTb4unw9/4FDBMaISgvNj1ES1JZYGdudQE=';
// Each refused by ssh-keygen -l: an inner length past the blob, a trailing byte, a 31-byte key, a truncated exponent,
// a 1017-bit modulus, a negative exponent.
const SSH_RSA_PADDED_E = 'ssh-rsa AAAAB3NzaC1yc2EAAAAEAAEAAQAAAIIAxQMKERgfJi00O0JJUFdeZWxzeoGIj5adpKuyucDHztXc4+rx+P8GDRQbIikwNz5FTFNaYWhvdn2Ei5KZoKeutbzDytHY3+bt9PsCCRAXHiUsMzpBSE9WXWRrcnmAh46VnKOqsbi/xs3U2+Lp8Pf+BQwTGiEoLzY9REtSWWBnbnUB';
const SSH_BROKEN = ["ssh-rsa AAAAB3NzaC1yc2EAAAABgAAAAIIAxQMKERgfJi00O0JJUFdeZWxzeoGIj5adpKuyucDHztXc4+rx+P8GDRQbIikwNz5FTFNaYWhvdn2Ei5KZoKeutbzDytHY3+bt9PsCCRAXHiUsMzpBSE9WXWRrcnmAh46VnKOqsbi/xs3U2+Lp8Pf+BQwTGiEoLzY9REtSWWBnbnUB", "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4feA==", "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAHwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", "ssh-rsa AAAAB3NzaC1yc2EAAAADAQ==", "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAAAgQABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4fICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj9AQUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVpbXF1eX2BhYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5ent8fX5/gA=="];
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const ENG = path.join(ROOT, 'bin/eng.mjs');
const CATALOGUE = loadCatalogue();
const eng = engIn(CATALOGUE);
const TMP = [];
after(() => { for (const dir of TMP) fs.rmSync(dir, { recursive: true, force: true }); });
const HOME = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-home-'));
TMP.push(HOME);
process.env.HOME = HOME;
const MARK = 'SYNTHETIC-VALUE-must-not-print';

function scratch(files = {}) {
  const dir = fs.mkdtempSync(path.join(process.env.ENG_TMP ?? os.tmpdir(), 'eng-secrets-'));
  TMP.push(dir);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}
const pkg = (fields = {}) => `${JSON.stringify({ name: 'secrets-fixture', ...fields }, null, 2)}\n`;
const secretsQuestion = dir => questions(CATALOGUE, collectFacts(dir)).find(q => q.area === 'secrets');
const detected = dir => secretsQuestion(dir)?.detected?.options ?? [];

test('stack/secrets is a checklist area: a fresh repo gets one undecided question listing every option', () => {
  const q = secretsQuestion(scratch());
  assert.equal(q.kind, 'undecided');
  assert.equal(q.multi, true);
  assert.equal(q.question, 'How does this repo store credentials, deliver them to trusted workloads, and give agents scoped access?');
  assert.equal(q.options.length, 14);
});

test('each store is detected by its own file, package or command, at the root and in a workspace member', () => {
  const cases = [
    [{ '.env.schema': `# @required\nAPI_KEY=${MARK}\n` }, ['varlock']],
    [{ 'package.json': pkg({ devDependencies: { varlock: '^1.26.0' } }) }, ['varlock']],
    [{ 'package.json': pkg({ dependencies: { '@varlock/bitwarden-plugin': '^2.0.4' } }) }, ['varlock']],
    [{ 'package.json': pkg({ scripts: { dev: 'varlock run -- node server.js' } }) }, ['varlock']],
    [{ 'package.json': pkg({ scripts: { deploy: 'varlock-wrangler deploy' } }) }, ['varlock']],
    [{ 'package.json': pkg({ scripts: { agent: 'varlock proxy run -- node agent.js' } }) }, ['varlock-credential-proxy']],
    [{ '.infisical.yaml': 'workspaceId: synthetic\n' }, ['infisical']],
    [{ '.infisical.json': '{}\n' }, ['infisical']],
    [{ 'package.json': pkg({ dependencies: { '@infisical/sdk': '^5.3.1' } }) }, ['infisical']],
    [{ 'doppler.yaml': 'setup:\n  project: synthetic\n' }, ['doppler']],
    [{ '.sops.yaml': `creation_rules:\n  - path_regex: secrets/.*\n    age: ${AGE_A}\n` }, ['sops-age']],
    [{ '.sops.yml': `creation_rules:\n  - key_groups:\n      - age:\n          - ${AGE_B}\n` }, ['sops-age']],
    [{ 'package.json': pkg({ devDependencies: { '@dotenvx/dotenvx': '^2.38.2' } }) }, ['dotenvx']],
    [{ 'package.json': pkg({ scripts: { dev: 'op run --environment synthetic-env -- node server.js' } }) }, ['onepassword-environments']],
    [{ 'package.json': pkg({ workspaces: ['apps/*'] }), 'apps/web/package.json': pkg({ name: 'web' }), 'apps/web/.env.schema': 'A=\n' }, ['varlock']],
  ];
  for (const [files, expected] of cases)
    assert.deepEqual(detected(scratch(files)), expected, JSON.stringify(Object.keys(files)));
});

test('near misses detect nothing: other dotenv names, SOPS without age, op run without --environment, a word inside another', () => {
  for (const files of [
    { '.env.example': 'A=\n', '.env.sample': 'A=\n', '.env.template': 'A=\n' },
    { 'package.json': pkg({ scripts: { dev: 'op run -- node server.js', lint: 'novarlock check', note: 'echo varlockish' } }) },
    { 'package.json': pkg({ dependencies: { 'varlock-like': '1.0.0', '@dotenvx/other': '1.0.0' } }) },
    { '.sops.yaml': 'creation_rules:\n  - kms: arn:aws:kms:example\n' },
    { '.sops.yaml': 'creation_rules:\n  - age: ""\n' },
    { '.sops.yaml': ': not yaml [\n' },
  ]) assert.deepEqual(detected(scratch(files)), [], JSON.stringify(files));
  const unknownBackend = secretsQuestion(scratch({ '.sops.yaml': 'creation_rules:\n  - kms: arn:aws:kms:example\n' }));
  assert.deepEqual(unknownBackend.detected, { options: [], files: ['.sops.yaml'] }, 'SOPS with no age recipient is evidence, backend unknown');
});

test('ci-oidc needs id-token: write in the job that runs a recognised federation step', () => {
  const workflow = doc => ({ '.github/workflows/deploy.yml': YAML.stringify(doc) });
  const step = { uses: 'aws-actions/configure-aws-credentials@0123456789abcdef0123456789abcdef01234567', with: { 'role-to-assume': 'arn:aws:iam::000000000000:role/synthetic' } };
  const job = extra => ({ 'runs-on': 'ubuntu-latest', steps: [step], ...extra });
  assert.deepEqual(detected(scratch(workflow({ on: 'push', permissions: { 'id-token': 'write' }, jobs: { deploy: job() } }))), ['ci-oidc']);
  assert.deepEqual(detected(scratch(workflow({ on: 'push', jobs: { deploy: job({ permissions: { 'id-token': 'write', contents: 'read' } }) } }))), ['ci-oidc']);
  assert.deepEqual(detected(scratch(workflow({ on: 'push', permissions: 'write-all', jobs: { deploy: job() } }))), ['ci-oidc']);
  assert.deepEqual(detected(scratch(workflow({ on: 'push', jobs: { deploy: job() } }))), [], 'no id-token: write');
  assert.deepEqual(detected(scratch(workflow({ on: 'push', permissions: { 'id-token': 'write' }, jobs: { deploy: job({ permissions: { contents: 'read' } }) } }))), [],
    'a job\'s own permissions replace the workflow\'s');
  assert.deepEqual(detected(scratch(workflow({ on: 'push', permissions: { 'id-token': 'write' }, jobs: { deploy: { 'runs-on': 'ubuntu-latest', steps: [{ run: 'echo deploy' }] } } }))), [],
    'id-token: write alone proves no federation');
  const facts = collectFacts(scratch(workflow({ on: 'push', permissions: { 'id-token': 'write' }, jobs: { deploy: job() } })));
  assert.deepEqual(facts.stack.secrets, ['.github/workflows/deploy.yml: id-token write + aws-actions/configure-aws-credentials']);
  const opStep = workflow({ on: 'push', jobs: { run: { 'runs-on': 'ubuntu-latest', steps: [{ run: 'op run --environment synthetic -- ./deploy.sh' }] } } });
  assert.deepEqual(detected(scratch(opStep)), ['onepassword-environments'], 'a workflow run step counts too');
  assert.deepEqual(Object.keys(facts.delivery.workflows[0]).sort(), ['file', 'on', 'runs_on', 'tags'], 'workflow facts keep their shape');
});

test('a checklist record must list every detected store, and a not-applicable record drifts on a store file', () => {
  const files = { '.env.schema': 'A=\n', 'doppler.yaml': 'setup: {}\n' };
  const record = decisions => scratch({ ...files, 'eng.config.yml': YAML.stringify({ decisions }) });
  const raised = dir => questions(CATALOGUE, collectFacts(dir)).filter(q => q.area === 'secrets');
  assert.deepEqual(raised(record({ secrets: { choices: ['varlock', 'doppler'], reason: 'measured: schema plus a doppler trial' } })), []);
  const partial = raised(record({ secrets: { choices: ['varlock'], reason: 'measured' } }));
  assert.deepEqual(partial.map(q => q.kind), ['drift']);
  assert.match(partial[0].note, /the files show doppler, which choices does not list/);
  assert.match(raised(record({ secrets: { choice: 'not-applicable', reason: 'no credentials' } }))[0].note,
    /recorded not-applicable disagrees with the files: (?:varlock, doppler|doppler, varlock)/);
});

// eng runs no git, so it cannot tell a tracked .env from an ignored local one. A dotenv file is listed by name, raises
// no question, and its contents never reach any output.
test('dotenv files are presence only: named, never opened, never a question, symlinks skipped', () => {
  const dir = scratch({
    '.env': `API_KEY=${MARK}\n`, '.env.local': `TOKEN=${MARK}\n`, '.env.keys': `DOTENV_PRIVATE_KEY=${MARK}\n`,
    '.env.production': `DB=${MARK}\n`, '.env.example': 'API_KEY=\n', '.env.schema': `# @sensitive\nAPI_KEY=${MARK}\n`,
    'outside.txt': `${MARK}\n`,
  });
  fs.symlinkSync('outside.txt', path.join(dir, '.env.development'));
  const facts = collectFacts(dir);
  assert.deepEqual(facts.stack.env_files, ['.env', '.env.keys', '.env.local', '.env.production']);
  assert.deepEqual(facts.stack.secrets, ['.env.schema']);
  const without = scratch({ '.env.schema': 'API_KEY=\n' });
  assert.deepEqual(questions(CATALOGUE, facts), questions(CATALOGUE, collectFacts(without)), 'a dotenv file never changes a question');
  // Real processes, so a value written straight to either stream is seen too, not only what main() hands back.
  const [report] = [['scan'], ['scan', '--json'], ['scan', '--rethink', '--all-pointers']].map(args => {
    const r = spawnSync(process.execPath, [ENG, ...args], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!r.stdout.includes(MARK) && !r.stderr.includes(MARK), `eng ${args.join(' ')} prints no value`);
    return r;
  });
  assert.match(report.stdout,
    /; secrets \.env\.schema; env files \.env, \.env\.keys, \.env\.local, \.env\.production \(names only\)$/m);
  assert.match(eng(scratch(), 'scan').stdout, /^stack: .*; infra none$/m,
    'a repo with neither prints the stack line as before');
});

// Review round 1: every federation action also takes a static secret, and a step in that mode is not federation.
test('ci-oidc counts a federation action only in its federated mode', () => {
  const run = (uses, inputs) => detected(scratch({ '.github/workflows/deploy.yml': YAML.stringify({
    on: 'push', permissions: { 'id-token': 'write' }, jobs: { deploy: { 'runs-on': 'ubuntu-latest', steps: [{ uses, with: inputs }] } } }) }));
  const federated = [
    ['aws-actions/configure-aws-credentials@v5', { 'role-to-assume': 'arn:aws:iam::000000000000:role/synthetic', 'aws-region': 'us-east-1' }],
    ['google-github-actions/auth@v3', { workload_identity_provider: 'projects/0/locations/global/workloadIdentityPools/p/providers/q' }],
    ['azure/login@v2', { 'client-id': 'synthetic', 'tenant-id': 'synthetic', 'subscription-id': 'synthetic' }],
    ['hashicorp/vault-action@v3', { method: 'jwt', role: 'synthetic', url: 'https://vault.example.com' }],
    ['pypa/gh-action-pypi-publish@release/v1', {}],
    ['aws-actions/configure-aws-credentials@v5', { 'role-to-assume': 'arn:aws:iam::0:role/r', 'force-skip-oidc': false }],
    ['aws-actions/configure-aws-credentials@v5', { 'role-to-assume': 'arn:aws:iam::0:role/r', 'force-skip-oidc': 'false' }],
    ['azure/login@v2', { 'client-id': 'a', 'tenant-id': 'b', 'auth-type': 'SERVICE_PRINCIPAL' }],
    ['hashicorp/vault-action@v3', { Method: 'JWT', role: 'synthetic', url: 'https://vault.example.com' }],
  ];
  for (const [uses, inputs] of federated) assert.deepEqual(run(uses, inputs), ['ci-oidc'], uses);
  const staticKeys = [
    ['aws-actions/configure-aws-credentials@v5', { 'aws-access-key-id': '${{ secrets.K }}', 'aws-secret-access-key': '${{ secrets.S }}', 'role-to-assume': 'arn:aws:iam::0:role/r' }],
    ['aws-actions/configure-aws-credentials@v5', { 'role-to-assume': 'arn:aws:iam::0:role/r', 'force-skip-oidc': true }],
    ['aws-actions/configure-aws-credentials@v5', { 'aws-region': 'us-east-1' }],
    ['google-github-actions/auth@v3', { credentials_json: '${{ secrets.GCP_KEY }}' }],
    ['google-github-actions/auth@v3', { workload_identity_provider: 'projects/0/x', credentials_json: '${{ secrets.GCP_KEY }}' }],
    ['azure/login@v2', { creds: '${{ secrets.AZURE }}' }],
    ['azure/login@v2', { 'client-id': 'a', 'tenant-id': 'b', 'client-secret': '${{ secrets.S }}' }],
    ['hashicorp/vault-action@v3', { method: 'token', token: '${{ secrets.VAULT }}' }],
    ['pypa/gh-action-pypi-publish@release/v1', { password: '${{ secrets.PYPI }}' }],
    // An opt-out set by an expression is not known to be off; a private-key JWT is not GitHub's token.
    ['aws-actions/configure-aws-credentials@v5', { 'role-to-assume': 'arn:aws:iam::0:role/r', 'force-skip-oidc': '${{ true }}' }],
    ['aws-actions/configure-aws-credentials@v5', { 'role-to-assume': 'arn:aws:iam::0:role/r', 'force-skip-oidc': '${{ inputs.skip }}' }],
    ['aws-actions/configure-aws-credentials@v5', { 'role-to-assume': 'arn:aws:iam::0:role/r', 'role-chaining': true }],
    ['hashicorp/vault-action@v3', { method: 'jwt', role: 'synthetic', jwtPrivateKey: '${{ secrets.SYNTHETIC_KEY }}' }],
    ['azure/login@v2', { 'client-id': 'a', 'tenant-id': 'b', 'auth-type': 'IDENTITY' }],
    // An action reads inputs case-insensitively, so a differently cased key is the same input; two spellings of one
    // input leave the step unclassified.
    ['hashicorp/vault-action@v3', { method: 'jwt', role: 'synthetic', jwtprivatekey: '${{ secrets.SYNTHETIC_KEY }}' }],
    ['aws-actions/configure-aws-credentials@v5', { 'role-to-assume': 'arn:aws:iam::0:role/r', 'FORCE-SKIP-OIDC': true }],
    ['google-github-actions/auth@v3', { workload_identity_provider: 'projects/0/x', CREDENTIALS_JSON: '${{ secrets.GCP_KEY }}' }],
    ['aws-actions/configure-aws-credentials@v5', { 'role-to-assume': 'arn:aws:iam::0:role/a', 'Role-To-Assume': 'arn:aws:iam::0:role/b' }],
  ];
  for (const [uses, inputs] of staticKeys) assert.deepEqual(run(uses, inputs), [], `${uses} ${Object.keys(inputs).join(',')}`);
});

// 0.61.0: create-github-app-token 3.5.0 federates when private-key is empty (actions/create-github-app-token main.js at
// v3.5.0): client-id is required, app-id alone is refused, enterprise is refused, and a tag before v3.5.0 has no OIDC.
const appTokenRun = (uses, inputs, permissions = { 'id-token': 'write' }) => detected(scratch({ '.github/workflows/app.yml': YAML.stringify({
  on: 'push', permissions, jobs: { bot: { 'runs-on': 'ubuntu-latest', steps: [{ uses, with: inputs }] } } }) }));
test('ci-oidc counts create-github-app-token only in its federated mode', () => {
  const SHA = '0123456789abcdef0123456789abcdef01234567';
  const federated = [
    ['actions/create-github-app-token@v3', { 'client-id': '${{ vars.APP_CLIENT_ID }}' }],
    ['actions/create-github-app-token@v3.5.0', { 'client-id': 'Iv23synthetic', owner: 'example-org' }],
    ['actions/create-github-app-token@v3.6', { 'client-id': 'Iv23synthetic', repositories: 'a\nb' }],
    ['actions/create-github-app-token@v4', { 'client-id': 'Iv23synthetic' }],
    [`actions/create-github-app-token@${SHA}`, { 'client-id': 'Iv23synthetic', 'permission-contents': 'read' }],
    ['actions/create-github-app-token@main', { 'client-id': 'Iv23synthetic' }],
    ['Actions/Create-GitHub-App-Token@v3', { 'Client-ID': 'Iv23synthetic' }],
    ['actions/create-github-app-token@v3', { 'client-id': 'Iv23synthetic', 'app-id': '123', 'private-key': '' }],
    ['actions/create-github-app-token@v3.4.0-beta', { 'client-id': 'Iv23synthetic' }],
    ['actions/create-github-app-token@v3.5.0-beta', { 'client-id': 'Iv23synthetic' }],
  ];
  for (const [uses, inputs] of federated) assert.deepEqual(appTokenRun(uses, inputs), ['ci-oidc'], `${uses} ${JSON.stringify(inputs)}`);
  const not = [
    ['actions/create-github-app-token@v3', { 'client-id': 'Iv23synthetic', 'private-key': '${{ secrets.APP_PRIVATE_KEY }}' }],
    ['actions/create-github-app-token@v3', { 'app-id': '123' }],
    ['actions/create-github-app-token@v3', {}],
    ['actions/create-github-app-token@v3', { 'client-id': 'Iv23synthetic', enterprise: 'example-enterprise' }],
    ['actions/create-github-app-token@v3.4.0', { 'client-id': 'Iv23synthetic' }],
    ['actions/create-github-app-token@v3.4', { 'client-id': 'Iv23synthetic' }],
    ['actions/create-github-app-token@v2', { 'client-id': 'Iv23synthetic' }],
    ['actions/create-github-app-token@v1.12.0', { 'client-id': 'Iv23synthetic' }],
    // Review round 1: a v3.0.0 prerelease still requires app-id and private-key.
    ['actions/create-github-app-token@v3.0.0-beta.6', { 'client-id': 'Iv23synthetic' }],
    ['actions/create-github-app-token@v3', { 'client-id': 'Iv23synthetic', 'PRIVATE-KEY': '${{ secrets.K }}' }],
    ['actions/create-github-app-token@v3', { 'client-id': 'a', 'CLIENT-ID': 'b' }],
    ['example/create-github-app-token@v3', { 'client-id': 'Iv23synthetic' }],
  ];
  for (const [uses, inputs] of not) assert.deepEqual(appTokenRun(uses, inputs), [], `${uses} ${JSON.stringify(inputs)}`);
  assert.deepEqual(appTokenRun('actions/create-github-app-token@v3', { 'client-id': 'Iv23synthetic' }, { contents: 'read' }), [],
    'without id-token: write the job cannot request the token');
});

// The same rule as a property: over generated inputs and refs, the scan agrees with an oracle that holds no rule of its
// own for refs. Its table is upstream's: each tag's action.yml read on 19 Dec 2026, true where private-key documents
// OIDC mode. The refs past it (a SHA, a branch, a later version) follow the release notes' promise of what comes next.
const UPSTREAM_OIDC = {
  'v3.5.0': true, 'v3.5.0-beta': true, 'v3.4.0': false, 'v3.4.0-beta': true, 'v3.3.0': false, 'v3.2.0': false, 'v3.1.1': false,
  'v3.1.0': false, 'v3.0.0': false, 'v3.0.0-beta.6': false, 'v3.0.0-beta.1': false, 'v3': true, 'v2.2.2': false, 'v2.0.0': false,
  'v2': false, 'v1': false, main: true, '0123456789abcdef0123456789abcdef01234567': true, 'v3.5.1': true, 'v3.6.0-beta': true, 'v4': true,
};
test('create-github-app-token federation agrees with an oracle of the action as upstream tags it', () => {
  const VALUES = [undefined, '', '  ', 'Iv23synthetic', '${{ vars.ID }}', '${{ secrets.KEY }}', false];
  const REFS = Object.keys(UPSTREAM_OIDC);
  const draw = r => {
    const inputs = {};
    for (const key of ['client-id', 'app-id', 'private-key', 'enterprise', 'owner']) {
      const value = r.pick(VALUES);
      if (value !== undefined) inputs[key] = value;
    }
    return { ref: r.pick(REFS), inputs };
  };
  // The action reads every input as a string, so a YAML false is the text "false", which is set.
  const set = v => v !== undefined && String(v).trim() !== '';
  const oracle = ({ ref, inputs }) => {
    const hasOidc = UPSTREAM_OIDC[ref];
    return set(inputs['client-id']) && !set(inputs['private-key']) && !set(inputs.enterprise) && hasOidc;
  };
  forAll({ draw, *shrink() {} }, c =>
    assert.deepEqual(appTokenRun(`actions/create-github-app-token@${c.ref}`, c.inputs), oracle(c) ? ['ci-oidc'] : [], JSON.stringify(c)),
  { seed: 61, runs: 150 });
});

test('a tool counts only as the command a segment runs, and op run options end at --', () => {
  const scripts = commands => detected(scratch({ 'package.json': pkg({ scripts: Object.fromEntries(commands.map((c, i) => [`s${i}`, c])) }) }));
  for (const command of ['npx varlock run -- node a.js', 'FOO=1 pnpm exec varlock load', 'bunx --bun varlock run -- x', 'build && varlock run -- node a.js', 'yarn varlock load',
    'FOO="two words" npx varlock run -- example', "X=1 Y='a b' varlock load", '"varlock" run', 'echo $(varlock load)',
    'echo "$(varlock load)"', 'x=`varlock load`', 'FOO=$(cat f) varlock run', '(varlock run)', 'echo $( (varlock load) )',
    // 0.37.1: a parenthesis quoted or inside a substitution in arithmetic does not close it, and a command
    // substitution inside arithmetic still runs.
    `echo "$(( $(printf %s '(' >/dev/null; printf 1) + 1 ))"; varlock load`, "echo $(( ')' + 1 )); varlock load",
    'echo $(( "(" )); varlock load', 'echo $(( $(varlock load) + 1 ))', 'echo $(( `varlock load` ))', 'echo $(( $((1+2)) * 2 )); varlock run'])
    assert.deepEqual(scripts([command]), ['varlock'], command);
  for (const command of ['echo varlock', 'node scripts/varlock.js', 'op run -- node script.js --environment test', 'grep varlock README.md',
    "printf '%s\\n' 'text; varlock run -- example'", 'echo "a | varlock run"', 'echo a\\; varlock run', 'echo hi # ; varlock run',
    '"FOO"=1 varlock run', 'op run -- node a.js "--environment"',
    // A substitution stands for an unknown value in the enclosing word, and its own quotes are its own.
    'echo $(printf ok) varlock run', 'echo `printf ok` varlock run', `echo "$(printf 'x; varlock run')"`, 'echo "a $(echo "b; varlock run") c"',
    // Arithmetic expansion names variables, not commands.
    'echo "$((varlock + 1))"', 'echo $(( (varlock) * 2 ))'])
    assert.deepEqual(scripts([command]), [], command);
  assert.deepEqual(scripts(['op run --environment=synthetic -- node a.js']), ['onepassword-environments']);
  assert.deepEqual(scripts(['op run "--environment" synthetic -- node a.js']), ['onepassword-environments'], 'quotes are removed as the shell does');
});

test('a SOPS file counts as age only with a well-formed recipient, and a YAML alias cycle cannot stop the scan', () => {
  const sops = text => detected(scratch({ '.sops.yaml': text }));
  assert.deepEqual(sops(`creation_rules:\n  - age: ${AGE_A}, ${AGE_B}\n`), ['sops-age'], 'a comma-separated recipient string');
  assert.deepEqual(sops(`creation_rules:\n  - age: ${AGE_PLUGIN}\n`), ['sops-age'], 'a plugin recipient');
  assert.deepEqual(sops(`creation_rules:\n  - age: ${SSH_ED25519} dev@example.com\n`), ['sops-age'], 'an SSH recipient');
  assert.deepEqual(sops(`creation_rules:\n  - age: ${SSH_RSA}\n`), ['sops-age'], 'an SSH RSA recipient');
  assert.deepEqual(sops(`creation_rules:\n  - age: ${SSH_RSA_PADDED_E}\n`), ['sops-age'], 'ssh-keygen takes a zero-padded exponent too');
  // A checksum that holds is not enough: a native recipient carries exactly a 32-byte key, and an SSH blob parses to
  // its last byte.
  for (const bad of ['age19l388n', ...SSH_BROKEN]) assert.deepEqual(sops(`creation_rules:\n  - age: "${bad}"\n`), [], bad);
  // Shape is not enough: a broken checksum, a character outside Bech32, an SSH blob of another key type, a placeholder.
  for (const bad of [`${AGE_A.slice(0, -1)}q`, 'age1ooo', 'AGE1' + AGE_A.slice(4), `${AGE_A},age1bad`, 'ssh-ed25519 ***', SSH_MISMATCH, 'ssh-ed25519 AAAAC3synthetic'])
    assert.deepEqual(sops(`creation_rules:\n  - age: "${bad}"\n`), [], bad);
  assert.deepEqual(sops('creation_rules:\n  - age: not-a-recipient\n'), [], 'a malformed recipient is backend unknown');
  assert.deepEqual(sops('creation_rules:\n  - age: &a [*a]\n'), [], 'an alias cycle is backend unknown, not a crash');
  assert.deepEqual(sops('creation_rules:\n  - key_groups: &g [{ age: *g }]\n'), []);
  assert.deepEqual(secretsQuestion(scratch({ '.sops.yaml': 'creation_rules:\n  - age: &a [*a]\n' })).detected, { options: [], files: ['.sops.yaml'] });
});

// A recording reader proves the dotenv files are never opened, not merely that their values never print.
test('the scan opens no dotenv file: a recording reader sees no read of one', () => {
  const dir = scratch({ '.env': `A=${MARK}\n`, '.env.local': `B=${MARK}\n`, '.env.keys': `C=${MARK}\n`, '.env.schema': 'A=\n', '.sops.yaml': 'creation_rules: []\n' });
  const reads = [];
  const io = { ...fs, readFileSync: (file, ...rest) => { reads.push(path.relative(dir, String(file))); return fs.readFileSync(file, ...rest); } };
  const facts = collectFacts(dir, io);
  assert.deepEqual(facts.stack.env_files, ['.env', '.env.keys', '.env.local']);
  assert.deepEqual(reads.filter(file => /(?:^|\/)\.env/.test(file)), [], 'no .env file, .env.schema included, is read');
  assert.ok(reads.includes('.sops.yaml'), 'the reader did record reads');
});

// Review round 4: substitutions nest to a fixed depth. A script nested deeper is left unread, and the scan, with every
// other script and every question, still completes.
test('a deeply nested script cannot stop the scan, and a shallow nest is still read', () => {
  const deep = `${'$('.repeat(5000)}x${')'.repeat(5000)}`;
  const shallow = `${'$('.repeat(30)}varlock load${')'.repeat(30)}`;
  for (const arithmetic of [`${'$(('.repeat(5000)}1${'))'.repeat(5000)}`, `${'$(( $('.repeat(3000)}x${') ))'.repeat(3000)}`])
    assert.deepEqual(detected(scratch({ 'package.json': pkg({ scripts: { arithmetic, other: 'varlock run' } }) })), ['varlock'], 'nested arithmetic shares the cap');
  // The boundary is the same for both kinds: 32 nested expansions are read, 33 leave the script unread.
  const nest = (open, close, n) => `${open.repeat(n)}1${close.repeat(n)}; varlock load`;
  const one = script => detected(scratch({ 'package.json': pkg({ scripts: { script } }) }));
  // Mixed nesting counts the same: one arithmetic expansion around 31 command substitutions is 32 levels, around 32 it
  // is 33; so is a backtick inside arithmetic inside 31 command substitutions.
  assert.deepEqual(one(`$(( ${'$(echo '.repeat(31)}1${')'.repeat(31)} )); varlock load`), ['varlock'], '1 + 31 mixed');
  assert.deepEqual(one(`$(( ${'$(echo '.repeat(32)}1${')'.repeat(32)} )); varlock load`), [], '1 + 32 mixed');
  assert.deepEqual(one(`${'$(echo '.repeat(30)}$(( \`echo 1\` ))${')'.repeat(30)}; varlock load`), ['varlock'], '30 + 1 + backtick');
  assert.deepEqual(one(`${'$(echo '.repeat(31)}$(( \`echo 1\` ))${')'.repeat(31)}; varlock load`), [], '31 + 1 + backtick');
  for (const [open, close] of [['$(( ', ' ))'], ['$(echo ', ')']]) {
    assert.deepEqual(one(nest(open, close, 32)), ['varlock'], `32 × ${open}`);
    assert.deepEqual(one(nest(open, close, 33)), [], `33 × ${open}`);
  }
  assert.deepEqual(detected(scratch({ 'package.json': pkg({ scripts: { deep } }) })), []);
  assert.deepEqual(detected(scratch({ 'package.json': pkg({ scripts: { deep, other: 'npx varlock run -- node a.js' } }) })), ['varlock']);
  assert.deepEqual(detected(scratch({ 'package.json': pkg({ scripts: { shallow } }) })), ['varlock']);
  const dir = scratch({ 'package.json': pkg({ scripts: { deep } }) });
  const r = spawnSync(process.execPath, [ENG, 'scan', '--json'], { cwd: dir, env: { ...process.env, HOME: dir }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(JSON.parse(r.stdout).questions.length > 0);
});
