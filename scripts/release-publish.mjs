#!/usr/bin/env node
// Publishes the GitHub Release for the tag release-tag.mjs created. Run by .github/workflows/ci.yml (job release-tag,
// the step after release-tag.mjs) with GH_TOKEN = the job's GITHUB_TOKEN. Rule: releasePlan in lib/release.mjs. Only
// when vX.Y.Z names this commit; an existing Release is left alone and only a missing asset is uploaded, never replaced.
//   node scripts/release-publish.mjs [--sha <commit>] [--dry-run]
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { releaseAssetNames, releasePlan, tagCommit } from '../lib/release.mjs';

const a = process.argv.slice(2), dry = a.includes('--dry-run');
const R = process.env.GITHUB_REPOSITORY || 'Slaytek-Systems/eng-standard-releases';
const fail = m => { console.error(`release-publish: ${m}`); process.exit(1); };
const run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8' });
const why = r => (r.stderr || r.stdout || r.error?.message || '').trim();
const git = (...g) => { const r = run('git', g); return r.status === 0 ? r.stdout.trim() : null; };
const gh = (...g) => { const r = run('gh', g); if (r.status !== 0) fail(`gh ${g.slice(0, 2).join(' ')} failed: ${why(r)}`); return r.stdout; };
const ghJson = p => JSON.parse(gh('api', p));

const sha = git('rev-parse', a.includes('--sha') ? a[a.indexOf('--sha') + 1] : 'HEAD');
if (!sha) fail('cannot resolve the commit');
let version = null;
try { version = JSON.parse(git('show', `${sha}:package.json`) ?? 'null')?.version ?? null; } catch {}
const tag = `v${version}`;
const tagSha = tagCommit(ghJson(`repos/${R}/git/matching-refs/tags/${tag}`), tag, s => ghJson(`repos/${R}/git/tags/${s}`).object.sha);
// The tag endpoint returns only a published Release; a draft for the tag shows only in the list (every page is read).
let release = null;
if (tagSha) {
  const r = run('gh', ['api', `repos/${R}/releases/tags/${tag}`]);
  if (r.status === 0) release = { assets: (JSON.parse(r.stdout).assets ?? []).map(({ id, name, state }) => ({ id, name, state })) };
  else if (!/HTTP 404/.test(why(r))) fail(`cannot read the ${tag} Release: ${why(r)}`);
  else if (gh('api', '--paginate', `repos/${R}/releases?per_page=100`, '--jq', `.[] | select(.draft and .tag_name == ${JSON.stringify(tag)}) | .id`).trim()) release = { draft: true };
}
const d = releasePlan({ version, sha, tagSha, release });
(d.action === 'error' ? console.error : console.log)(`release-publish: ${d.action} ${d.tag}: ${d.why}${d.upload.length ? ` (${d.upload.join(', ')})` : ''}`);
if (d.action === 'error') process.exit(1);
if (!['create', 'upload'].includes(d.action) || dry) process.exit(0);

const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'eng-release-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));  // fail() exits too, so not try/finally
const { tarball, checksum } = releaseAssetNames(version), file = path.join(dir, tarball), sumFile = path.join(dir, checksum);
const download = n => { const r = run('gh', ['release', 'download', tag, '-R', R, '-p', n, '-D', dir]); if (r.status !== 0 || !fs.existsSync(path.join(dir, n))) fail(`cannot download ${n}: ${why(r)}`); };
// A Release that has the tarball but not its checksum gets the checksum of that tarball, not of a rebuilt archive.
if (d.tarball === 'download') download(tarball);
else { const r = run('git', ['archive', '--format=tar.gz', `--prefix=eng-standard-${version}/`, '-o', file, sha]); if (r.status !== 0) fail(`cannot build ${tarball}: ${why(r)}`); }
const hex = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
if (d.checksum === 'match') {
  download(checksum);
  const want = fs.readFileSync(sumFile, 'utf8').trim();  // the whole record, so a wrong name fails as sha256sum -c would
  if (want !== `${hex}  ${tarball}`) fail(`the rebuilt ${tarball} (sha256 ${hex}) does not match ${checksum} on the Release (${JSON.stringify(want.slice(0, 200))}); delete ${checksum} by hand and re-run`);
} else fs.writeFileSync(sumFile, `${hex}  ${tarball}\n`);
// Created with no files, so gh publishes at once and makes no draft; then one upload at a time, tarball first, so an
// interrupted run leaves the tarball without its checksum, never the reverse. --latest marks this release the repo's
// Latest (2 Dec 2026: the 0.x line is the live line again; the 1.x line is withdrawn).
if (d.action === 'create') gh('release', 'create', tag, '-R', R, '--verify-tag', '--latest', '--title', tag, '--notes',
  `eng-standard ${version}. Changes: CHANGELOG.md at ${tag}. Install with machine/install.sh (docs/lifecycle.md, Install), which checks the .sha256 before it unpacks anything.`);
for (const n of d.upload) gh('release', 'upload', tag, '-R', R, path.join(dir, n));
console.log(`release-publish: ${d.action === 'create' ? 'created the Release' : 'uploaded to'} ${tag} with ${d.upload.join(', ')} (sha256 ${hex})`);
