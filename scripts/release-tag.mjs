#!/usr/bin/env node
// Tags a release. Run by .github/workflows/ci.yml (job release-tag) on main after `test` passes, from main's code, with
// GH_TOKEN = the job's GITHUB_TOKEN. Rule: lib/release.mjs. Never moves or deletes a tag. The remote tag is read through
// gh api with that token, not git ls-remote over https, which needs credentials for a private repo (27 Nov 2026: a
// private repo's main went red without them).
//   node scripts/release-tag.mjs [--sha <commit>] [--dry-run]
import { spawnSync } from 'node:child_process';
import { releaseTag, tagCommit } from '../lib/release.mjs';

const a = process.argv.slice(2), dry = a.includes('--dry-run');
const R = process.env.GITHUB_REPOSITORY || 'Slaytek-Systems/eng-standard-releases';
const git = (...g) => { const r = spawnSync('git', g, { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null; };
const versionAt = rev => { const t = git('show', `${rev}:package.json`); try { return t ? JSON.parse(t).version : null; } catch { return null; } };

const sha = git('rev-parse', a.includes('--sha') ? a[a.indexOf('--sha') + 1] : 'HEAD');
if (!sha) { console.error('release-tag: cannot resolve the commit'); process.exit(1); }
const version = versionAt(sha);
const ghJson = p => { const r = spawnSync('gh', ['api', p], { encoding: 'utf8' }); if (r.status !== 0) { console.error(`release-tag: cannot read remote tags: ${(r.stderr || r.stdout || r.error?.message || '').trim()}`); process.exit(1); } return JSON.parse(r.stdout); };
const tagSha = tagCommit(ghJson(`repos/${R}/git/matching-refs/tags/v${version}`), `v${version}`, s => ghJson(`repos/${R}/git/tags/${s}`).object.sha);
const prev = versionAt(`${sha}^`);
// The v0.x.y tags matter only for a step down from 1.x (lib/release.mjs), so they are read only then.
const zeroTags = /^[1-9]\d*\./.test(prev ?? '') ? ghJson(`repos/${R}/git/matching-refs/tags/v0.`).map(r => String(r?.ref).replace(/^refs\/tags\/v/, '')) : undefined;
const d = releaseTag({ version, prev, sha, tagSha, zeroTags });
console.log(`release-tag: ${d.action} ${d.tag}: ${d.why}`);
if (d.action === 'error') process.exit(1);
if (d.action !== 'create' || dry) process.exit(0);
const p = spawnSync('gh', ['api', `repos/${R}/git/refs`, '-f', `ref=refs/tags/${d.tag}`, '-f', `sha=${sha}`], { encoding: 'utf8' });
if (p.status !== 0) { console.error(`release-tag: could not create ${d.tag}: ${(p.stderr || p.stdout).trim()}`); process.exit(1); }
console.log(`release-tag: created ${d.tag} at ${sha}`);
