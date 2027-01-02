// 0.71.0 added the design/ domain: three optional checklists about a web UI. They wake together on files that show one, stay silent
// everywhere else, and hold practices and checks, never a house look. 0.72.0 added creative_tools, which no file ever wakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadCatalogue } from '../lib/catalogue.mjs';
import { SHAPES, scan } from '../lib/scan.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CATALOGUE = loadCatalogue();
const DESIGN = CATALOGUE.areas.filter(area => area.domain === 'design');
const WEB_DESIGN = DESIGN.filter(area => area.id !== 'creative_tools');
const AREAS = ['primitives_and_tokens', 'interaction_and_a11y', 'visual_verification'];
const DEFAULTS = ['semantic-tokens-tailwind', 'headless-aria-six-states', 'playwright-visual-mirrors'];
const json = value => JSON.stringify(value);
const pkg = (...names) => ({ 'package.json': json({ name: 'synthetic', private: true, dependencies: Object.fromEntries(names.map(name => [name, '^1.0.0'])) }) });

function scratch(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'design-domain-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}
const asked = (t, files) => scan(scratch(t, files), CATALOGUE).questions.filter(q => q.domain === 'design').map(q => q.area);
const context = (dir, ...args) => {
  const run = spawnSync(process.execPath, [path.join(ROOT, 'bin/eng.mjs'), 'scan', '--context', ...args], { cwd: dir, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
};

const WEB = {
  'React with Vite': { ...pkg('react', 'react-dom', 'vite', 'tailwindcss', '@tailwindcss/vite'), 'index.html': '<!doctype html><title>Synthetic</title>\n' },
  SvelteKit: { ...pkg('svelte', '@sveltejs/kit'), 'svelte.config.js': 'export default {};\n' },
  Astro: pkg('astro'),
  'Next.js': pkg('next', 'react', 'react-dom'),
  Vue: pkg('vue'),
  'a web app in a workspace': { 'package.json': json({ name: 'synthetic', private: true, workspaces: ['apps/*'] }), 'apps/web/package.json': json({ name: 'web', dependencies: { 'react-dom': '^19.0.0' } }) },
  'plain HTML': { 'index.html': '<!doctype html><title>Synthetic</title>\n', 'style.css': ':root { --color-ink: black }\n' },
  'a server with a static page': { ...pkg('hono'), 'public/index.html': '<!doctype html><title>Synthetic</title>\n' },
};
const NO_WEB = {
  empty: {},
  'an Ink CLI': pkg('react', 'ink'),
  'a terminal UI on Solid': pkg('solid-js', '@opentui/solid'),
  'an Effect CLI': pkg('effect'),
  'a Hono backend': pkg('hono', 'drizzle-orm'),
  'an Express backend': pkg('express'),
  'a React Native app': pkg('react', 'react-native', 'expo'),
  'a library': pkg('zod'),
  docs: { 'README.md': '# Synthetic\n', 'docs/guide.md': '# Guide\n' },
  Blood: { 'package.blood': '', 'src/main.blood': 'fn main() {}\n' },
  Python: { 'pyproject.toml': '[project]\nname = "synthetic"\ndependencies = ["fastapi"]\n', 'app.py': 'print(1)\n' },
  Rust: { 'Cargo.toml': '[package]\nname = "synthetic"\nversion = "0.1.0"\n', 'src/main.rs': 'fn main() {}\n' },
  Go: { 'go.mod': 'module example.com/synthetic\n\ngo 1.26\n', 'main.go': 'package main\n\nfunc main() {}\n' },
};

test('the domain holds four optional checklists; each but the creative tools has one default', () => {
  assert.deepEqual(DESIGN.map(area => [area.id, area.multi, area.optional]), [...AREAS, 'creative_tools'].map(id => [id, true, true]));
  assert.deepEqual(WEB_DESIGN.map(area => area.options.filter(option => option.state === 'default').map(option => option.id)), DEFAULTS.map(id => [id]));
});

test('a web UI wakes all three areas, in eng scan and in --context, inside the context budget', t => {
  for (const [name, files] of Object.entries(WEB)) {
    assert.deepEqual(asked(t, files), AREAS, name);
    const text = context(scratch(t, files));
    for (const [i, area] of AREAS.entries()) assert.ok(text.includes(`design/${area}`) && text.includes(DEFAULTS[i]), `${name}: --context names ${area} and its default`);
    assert.doesNotMatch(text, /creative_tools|bloodshot/, `${name}: the creative tools are looked up, never asked about`);
    assert.ok(Buffer.byteLength(text) < 20480, `${name}: --context is ${Buffer.byteLength(text)} bytes`);
  }
});

test('a repo with no web UI hears nothing about design, in eng scan or in --context', t => {
  for (const [name, files] of Object.entries(NO_WEB)) {
    assert.deepEqual(asked(t, files), [], name);
    for (const args of [[], ['--json']]) assert.doesNotMatch(context(scratch(t, files), ...args), /design\/|"design"|primitives_and_tokens|interaction_and_a11y|visual_verification|creative_tools/, name);
  }
});

test('a tool, library or docs repo stays silent whatever its files show, until it records a design area', t => {
  const quiet = ['cli-ops', 'library-plugin', 'docs'];
  for (const shape of SHAPES) for (const [name, files] of Object.entries(WEB))
    assert.deepEqual(asked(t, { ...files, 'eng.config.yml': `shape: ${shape}\n` }), quiet.includes(shape) ? [] : AREAS, `${shape}: ${name}`);
  const recorded = decision => scan(scratch(t, { ...WEB.Vue, 'eng.config.yml': json({ shape: 'library-plugin', decisions: { visual_verification: decision } }) }), CATALOGUE).questions.filter(q => q.domain === 'design');
  assert.deepEqual(recorded({ choices: ['no-such-tool'], reason: 'synthetic' }).map(q => [q.area, q.kind]), [['visual_verification', 'drift']]);
  assert.deepEqual(recorded({ choices: ['playwright-visual-mirrors', 'axe-playwright-a11y'], reason: 'synthetic' }).map(q => q.kind), ['drift'], 'axe lives in interaction_and_a11y');
});

test('a recorded pick or a not-applicable settles a design area', t => {
  const decisions = { primitives_and_tokens: { choices: ['semantic-tokens-tailwind', 'good-css'], reason: 'synthetic' }, interaction_and_a11y: { choices: ['headless-aria-six-states'], reason: 'synthetic' }, visual_verification: { choice: 'not-applicable', reason: 'synthetic' } };
  const result = scan(scratch(t, { ...WEB.SvelteKit, 'eng.config.yml': json({ decisions }) }), CATALOGUE);
  assert.deepEqual(result.questions.filter(q => q.domain === 'design'), []);
  assert.deepEqual(result.experimental.map(entry => entry.area), ['primitives_and_tokens']);
});

// What a pick must be: something a repo runs or keeps, tried here before it is the default, and never a look.
test('no design option sets a look, and an untried tool says what would settle it', () => {
  for (const area of DESIGN) for (const option of area.options) {
    const where = `${area.id}/${option.id}`;
    if (option.state === 'experimental') assert.match(option.recheck_when, /\b(?:drop it|blocks a real)\b/, `${where}: a result that would end the trial`);
    if (option.how) assert.doesNotMatch(option.how.contract, /\b(?:beautiful|elegant|modern|premium|minimalist|on-brand|tasteful)\b|#[0-9a-f]{3,8}\b/i, `${where}: no taste in a contract`);
  }
});

// Tailwind and a browser test runner say how a web UI is built, so they show beside its question, but a scraper or an email
// template has them too, so they wake nothing.
test('tailwindcss and a browser test runner show on an area already asked, and never wake one', t => {
  const files = (...names) => Object.fromEntries(scan(scratch(t, pkg(...names)), CATALOGUE).questions.filter(q => q.domain === 'design').map(q => [q.area, q.detected.files]));
  assert.deepEqual(files('react-dom', 'tailwindcss', 'playwright', '@e2e-dev/web'), {
    primitives_and_tokens: ['react-dom', 'tailwindcss'], interaction_and_a11y: ['react-dom'], visual_verification: ['react-dom', 'playwright', '@e2e-dev/web'] });
  assert.deepEqual(files('tailwindcss', 'playwright', '@playwright/test', 'e2e', '@e2e-dev/web', 'hono'), {});
});

// A workbench to look up, not a question: files that name the tools themselves raise nothing, and --find still reaches them.
test('only a record wakes the creative tools, and a lookup finds them', t => {
  const named = { ...pkg('react-dom', 'bleed', 'baku', 'bloodshot'), 'art/poster.bleed': '', 'art/scene.blend': '', 'film/main.blood': 'fn main() {}\n', 'package.blood': '' };
  assert.deepEqual(asked(t, named), AREAS);
  const record = choices => scan(scratch(t, { 'eng.config.yml': json({ decisions: { creative_tools: { choices, reason: 'synthetic' } } }) }), CATALOGUE);
  const settled = record(['bleed', 'baku']);
  assert.deepEqual([settled.questions.filter(q => q.domain === 'design'), settled.experimental.map(entry => entry.area)], [[], ['creative_tools', 'creative_tools']]);
  assert.deepEqual(record(['blender']).questions.filter(q => q.domain === 'design').map(q => [q.area, q.kind]), [['creative_tools', 'drift']]);
  const find = spawnSync(process.execPath, [path.join(ROOT, 'bin/eng.mjs'), 'catalogue', '--find', 'film'], { encoding: 'utf8' });
  assert.match(find.stdout, /^design\/creative_tools\/bloodshot \[experimental\]/m);
});
