// A synthetic repo for in-memory scans: a pnpm workspace with Convex, Astro, Stripe, Express, Clerk and Varlock, Python
// and Rust manifests, a Gemfile, two workflows, AGENTS.md with a CLAUDE.md link, a skill folder, env files holding canary
// values that must never be read, git refs, and one PStack skill under HOME. Every name and host is invented.
export const ROOT = '/work/app';
export const HOME = '/home/someone';
export const ENV_CANARIES = ['canary-env-secret-value', 'canary-env-local-value', 'canary-scripts-env-value', 'canary-scripts-creds-value',
  'canary-hidden-py-value', 'canary-secret-script-value'];
const yaml = s => s;
export const FIXTURE = {
  [`${ROOT}/package.json`]: JSON.stringify({ name: 'app', private: true, packageManager: 'pnpm@10.0.0', workspaces: ['apps/*'],
    dependencies: { convex: '^1.0.0', astro: '^5.0.0', stripe: '^1.0.0', express: '^5.0.0' }, devDependencies: { eslint: '^9.0.0', varlock: '^1.0.0' },
    scripts: { test: 'vitest run', secrets: 'varlock run -- node x.js' }, engines: { node: '>=22' } }),
  [`${ROOT}/pnpm-lock.yaml`]: 'lockfileVersion: 9.0\n',
  [`${ROOT}/pnpm-workspace.yaml`]: 'packages:\n  - apps/*\n',
  [`${ROOT}/apps/web/package.json`]: JSON.stringify({ name: 'web', dependencies: { '@clerk/nextjs': '^6.0.0' } }),
  [`${ROOT}/apps/web/tsconfig.json`]: JSON.stringify({ compilerOptions: { strict: true } }),
  [`${ROOT}/tsconfig.json`]: JSON.stringify({ compilerOptions: { strict: true } }),
  [`${ROOT}/vitest.config.ts`]: 'export default {}\n',
  [`${ROOT}/playwright.config.ts`]: 'export default {}\n',
  [`${ROOT}/pyproject.toml`]: '[project]\nname = "x"\ndependencies = ["requests>=2", "duckdb"]\n\n[tool.ruff]\nline-length = 100\n',
  [`${ROOT}/Cargo.toml`]: '[package]\nname = "x"\n\n[[bin]]\nname = "x"\n',
  [`${ROOT}/Gemfile`]: "source 'https://rubygems.example'\ngem 'rails', '~> 8.0'\n",
  [`${ROOT}/eng.config.yml`]: yaml('eng: 0.56.1\ndecisions:\n  data:\n    choice: convex\n    reason: the app lives in Convex\n  billing:\n    choice: not-applicable\n    reason: no billing\n  secrets:\n    choices: [varlock]\n    reason: one schema\n  hosting:\n    choice: outside-catalogue\n    using: a static host\n    reason: test\n    reviewed_on: "2025-01-01"\n'),
  [`${ROOT}/.github/workflows/ci.yml`]: 'name: ci\non: [pull_request]\njobs:\n  test:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/checkout@v4\n      - run: pnpm test\n',
  [`${ROOT}/.github/workflows/release.yml`]: 'name: release\non:\n  push:\n    tags: ["v*"]\npermissions:\n  id-token: write\njobs:\n  ship:\n    runs-on: blacksmith-4vcpu-ubuntu-2404\n    steps:\n      - run: varlock run -- echo ok\n',
  [`${ROOT}/AGENTS.md`]: '# Agents\n\nRun the tests.\n',
  [`${ROOT}/CLAUDE.md`]: { link: 'AGENTS.md' },
  [`${ROOT}/skills/verify-app/SKILL.md`]: '---\nname: verify-app\n---\n',
  [`${ROOT}/.claude/skills`]: { link: '../skills' },
  [`${ROOT}/.env`]: 'API_TOKEN=canary-env-secret-value\n',
  [`${ROOT}/.env.local`]: 'API_TOKEN=canary-env-local-value\n',
  [`${ROOT}/.env.example`]: 'API_TOKEN=\n',
  [`${ROOT}/.env.schema`]: '# @required\nAPI_TOKEN=\n',
  // 0.63.0 reads scripts/ as text, but never a dotfile there.
  [`${ROOT}/scripts/.env`]: 'API_TOKEN=canary-scripts-env-value\n',
  // Nor a name that is no script format (a credentials export), nor a hidden .py file.
  [`${ROOT}/scripts/credentials`]: 'export API_TOKEN=canary-scripts-creds-value\n',
  // Nor a script whose name speaks of secrets.
  [`${ROOT}/scripts/credentials.sh`]: 'export API_TOKEN=canary-secret-script-value\n',
  [`${ROOT}/scripts/.local.py`]: '# /// script\n# dependencies = ["canary-hidden-py-value"]\n# ///\n',
  [`${ROOT}/scripts/lint.sh`]: '#!/bin/sh\neslint .\n',
  [`${ROOT}/scripts/fetch.py`]: '# /// script\n# dependencies = ["httpx"]\n# ///\nimport httpx\n',
  [`${ROOT}/.sops.yaml`]: 'creation_rules:\n  - age: age1notarealrecipient\n',
  [`${ROOT}/convex/schema.ts`]: 'export default {}\n',
  [`${ROOT}/spec/Model.tla`]: '---- MODULE Model ----\n====\n',
  [`${ROOT}/.git/HEAD`]: 'ref: refs/heads/main\n',
  [`${ROOT}/.git/refs/heads/main`]: `${'a'.repeat(40)}\n`,
  [`${ROOT}/.git/refs/remotes/origin/main`]: `${'b'.repeat(40)}\n`,
  [`${ROOT}/.git/config`]: '[remote "origin"]\n\turl = https://git.example/app.git\n',
  [`${HOME}/.claude/skills/poteto-mode/SKILL.md`]: '---\nname: poteto-mode\n---\n',
};
