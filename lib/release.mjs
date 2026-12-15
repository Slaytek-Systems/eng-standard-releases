// Release tags (Matt, 3 Nov 2026). A release is the main commit that changed package.json's version. Once that commit's
// ci run is green, scripts/release-tag.mjs tags it vX.Y.Z. A tag is created once and never moved or deleted. Pure.
const SEMVER = /^\d+\.\d+\.\d+$/;
const parts = v => v.split('.').map(Number);
const cmp = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };

// The 1.x line is withdrawn (Matt's decision, 2 Dec 2026): only a 0.x version is tagged
// or published, so a stray 1.x version edit never cuts a release.
const WITHDRAWN = v => parts(v)[0] !== 0 && `${v} is not a 0.x version: the 1.x line is withdrawn (Matt's decision, 2 Dec 2026), so no 1.x release is cut`;

// version: package.json at the commit; prev: at its first parent (null when there is none); tagSha: the commit the tag
// vX.Y.Z already names, or null; zeroTags: the versions of the existing v0.x.y tags, read only for a decrease from 1.x.
// Returns { action: create | exists | skip | error, tag, why }.
export function releaseTag({ version, prev, sha, tagSha, zeroTags }) {
  const tag = `v${version}`;
  if (!SEMVER.test(String(version))) return { action: 'error', tag, why: `package.json version ${version} is not X.Y.Z` };
  if (WITHDRAWN(version)) return { action: 'skip', tag, why: WITHDRAWN(version) };
  if (tagSha) return tagSha === sha ? { action: 'exists', tag, why: `${tag} already names ${sha.slice(0, 12)}` }
    : { action: 'skip', tag, why: `${tag} already names ${tagSha.slice(0, 12)}; a tag is never moved` };
  if (prev === version) return { action: 'skip', tag, why: `not a release commit: version is still ${version}` };
  if (prev && SEMVER.test(prev) && cmp(version, prev) < 0) {
    // 2 Dec 2026: going from 1.x back to a 0.x above every 0.x tag is the return to the 0.x line, a release. Any other
    // decrease stays a revert: it gets no tag, and v<prev> stays.
    if (parts(prev)[0] !== 0) {
      if (!Array.isArray(zeroTags)) return { action: 'error', tag, why: `${prev} -> ${version} needs the existing v0.x.y tags to decide` };
      const top = zeroTags.filter(v => SEMVER.test(v) && parts(v)[0] === 0).sort(cmp).at(-1);
      if (!top || cmp(version, top) > 0) return { action: 'create', tag, why: `release commit: ${prev} -> ${version} (back to the 0.x line, above v${top ?? 'none'})` };
      return { action: 'skip', tag, why: `${prev} -> ${version} is not above the newest 0.x tag v${top}; no tag` };
    }
    return { action: 'skip', tag, why: `version went back from ${prev} to ${version} (a revert); no tag, and ${`v${prev}`} stays` };
  }
  return { action: 'create', tag, why: `release commit: ${prev ?? 'none'} -> ${version}` };
}

// The commit a tag names, from GitHub's matching-refs reply (a list of { ref, object: { sha, type } } whose refs start
// with the tag's), or null when the tag does not exist. An annotated tag names a tag object: deref(sha) reads its commit.
export function tagCommit(refs, tag, deref) {
  const r = (Array.isArray(refs) ? refs : []).find(x => x?.ref === `refs/tags/${tag}`);
  if (!r) return null;
  return r.object?.type === 'tag' ? deref(r.object.sha) : r.object?.sha ?? null;
}

// GitHub Release for a tag (Eng Manager, 28 Nov 2026). Each new vX.Y.Z gets a Release with two assets: the tag's source
// tree (git archive) and its sha256. Installers download them through the API: gh, a token, or no credentials for a public repo.
export const releaseAssetNames = version => {
  const tarball = `eng-standard-${version}.tar.gz`;
  return { tarball, checksum: `${tarball}.sha256` };
};

// tagSha: the commit vX.Y.Z names, or null. release: null when the tag has no Release; { draft: true } for a draft; else
// { assets: [{ id, name, state }] }. Never edits a Release or replaces an asset. Returns { action: create | upload | none |
// skip | error, tag, upload, tarball, checksum, why }: upload is the asset names to add, tarball first, one at a time;
// tarball says where the hashed tarball comes from (build: git archive; download: the one on the Release); checksum
// says whether to write a new .sha256 (write) or require the one on the Release to match the rebuilt tarball (match).
export function releasePlan({ version, sha, tagSha, release }) {
  const tag = `v${version}`, { tarball: T, checksum: C } = releaseAssetNames(version);
  const out = (action, why, upload = [], tarball = 'build', checksum = 'write') => ({ action, tag, upload, tarball, checksum, why });
  if (!SEMVER.test(String(version))) return out('error', `package.json version ${version} is not X.Y.Z`);
  if (WITHDRAWN(version)) return out('skip', WITHDRAWN(version));
  if (!tagSha) return out('skip', `${tag} does not exist; only a tagged release commit gets a Release`);
  if (tagSha !== sha) return out('skip', `${tag} names ${tagSha.slice(0, 12)}, not ${sha.slice(0, 12)}`);
  if (!release) return out('create', `${tag} has no Release`, [T, C]);
  if (release.draft) return out('error', `${tag} has a draft Release, which this job never makes; publish or delete it by hand and re-run`);
  const mine = (release.assets ?? []).filter(x => x.name === T || x.name === C);
  const broken = mine.find(x => x.state !== 'uploaded');
  if (broken) return out('error', `the ${tag} Release has ${broken.name} in state ${broken.state}, not uploaded (an upload that failed); delete it by hand (gh api -X DELETE repos/{owner}/{repo}/releases/assets/${broken.id}) and re-run`);
  const have = new Set(mine.map(x => x.name));
  if (have.has(T) && have.has(C)) return out('none', `the ${tag} Release has both assets`);
  if (have.has(T)) return out('upload', `the ${tag} Release lacks ${C}`, [C], 'download');
  if (have.has(C)) return out('upload', `the ${tag} Release lacks ${T}; it is rebuilt and uploaded only if it matches ${C}`, [T], 'build', 'match');
  return out('upload', `the ${tag} Release has neither asset`, [T, C]);
}
