#!/bin/sh
# Bootstrap eng on a machine (Eng Manager decision, 28 Nov 2026). It puts the launcher
# (eng) and the installer (eng-machine-install) into a folder, by default ~/.local/bin, then installs a release with
# that installer: the newest by default.
#   sh install.sh [--bin DIR] [X.Y.Z | latest]
# Run from a checkout or an unpacked Release (machine/install.sh), it copies the eng and eng-machine-install beside it.
# Run on its own, it reads both from main through the API: with gh when gh is logged in, else with GH_TOKEN or
# GITHUB_TOKEN. With neither, it reads a public repo without credentials and takes both from the release it installs,
# its eng-standard-X.Y.Z.tar.gz checked against the .sha256 first, never from main. docs/lifecycle.md, Install.
# It writes only the --bin folder and, through eng-machine-install, the release cache: never an agent harness folder.
set -eu
repo=Slaytek-Systems/eng-standard-releases
export GH_HOST=github.com
die() { echo "install.sh: $*" >&2; exit 1; }
bin=$HOME/.local/bin
if [ "${1:-}" = --bin ]; then [ -n "${2:-}" ] || die "--bin needs a folder"; bin=$2; shift 2; fi
# A relative folder that starts with - would read as an option to mkdir and mktemp.
case $bin in -*) bin=./$bin ;; esac
# Refuses a --bin inside an agent harness folder before writing anything.
# Matt's rule: eng never writes in an agent harness folder (~/.agents, ~/.claude, ~/.codex, ~/.cursor, ~/.gemini,
# ~/.config/opencode, ~/.pi), whatever path names it, a symlink included. Prints the folder and exits 3 when it is one.
# shellcheck disable=SC2016 # JavaScript source.
harness_js='
const fs = require("fs"), path = require("path");
// The physical path, as the kernel walks it: each existing part is resolved (symlinks followed) before the next, so a
// `..` after a symlink leaves the folder the link points at. Parts that do not exist yet are joined as written.
// strict, for the folder eng will write: refused, because mkdir would not reach the folder checked, are a `..` after a
// part that does not exist (mkdir folds it, and a symlink after it is then followed unchecked) and a symlink that points
// nowhere (mkdir would make its target). Not strict, for finding where a harness folder is: a symlink that points
// nowhere is followed to where it points, so that place is guarded too, and a `..` after a missing part is folded.
const physical = (p, strict, depth = 0) => {
  let at = fs.realpathSync.native(p.startsWith("/") ? "/" : process.cwd()), missing = false;
  const refuse = why => { process.stderr.write(`refusing ${p}: ${why}; name the folder without it\n`); process.exit(4); };
  const parts = p.split("/");
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part === "" || part === ".") continue;
    if (part === "..") { if (missing && strict) refuse("a .. after a folder that does not exist"); at = path.dirname(at); continue; }
    const next = path.join(at, part);
    if (!missing) {
      try { at = fs.realpathSync.native(next); continue; } catch {}
      // lstat throws, not returns undefined, for a part under a regular file (ENOTDIR). While finding a harness folder,
      // that part does not exist either. Any other error (EACCES and the like), or any error on the folder eng will
      // write, still stops the check: what cannot be inspected is never assumed safe.
      let link = false;
      try { link = fs.lstatSync(next, { throwIfNoEntry: false })?.isSymbolicLink() ?? false; }
      catch (e) { if (strict || e.code !== "ENOTDIR") throw e; }
      if (link) {
        if (strict) refuse(`${next} is a symlink to a folder that does not exist`);
        // The target of the link as written, after the folder it sits in: never path.resolve, which would fold a `..` in the
        // target before a symlink ahead of it is followed. The walk resolves it part by part instead.
        const raw = fs.readlinkSync(next), from = raw.startsWith("/") ? raw : `${at}/${raw}`;
        if (depth < 40) return physical([from, ...parts.slice(i + 1)].join("/"), false, depth + 1);
      }
      missing = true;
    }
    at = next;
  }
  return at;
};
// The harness folder a path lands in, as "~/.claude", or "". Each folder counts as written under $HOME, under the
// physical HOME, and as resolved from there part by part (HOME + "/" + the folder, never path.join, which would fold a
// `..` in HOME before a symlink in it is followed), so a ~/.claude that links to a dotfiles folder still guards that
// folder, even when the link points nowhere yet.
const harnessOf = (given, home) => {
  const target = physical(given, true), real = physical(home, false);
  for (const d of [".agents", ".claude", ".codex", ".cursor", ".gemini", ".config/opencode", ".pi"])
    for (const dir of new Set([path.join(path.resolve(home), d), path.join(real, d), physical(`${home}/${d}`, false), physical(`${real}/${d}`, false)]))
      if (target === dir || target.startsWith(dir + path.sep)) return path.join("~", d);
  return "";
};
'
if inside=$(NODE_OPTIONS="" node --no-warnings -e "$harness_js"'
const out = harnessOf(process.argv[1], process.argv[2]); if (out) { process.stdout.write(out); process.exit(3); }' -- "$bin" "$HOME"); then :
else [ "$inside" ] && die "refusing to install into $bin: it is inside $inside, an agent harness folder, and eng never writes there; pick another --bin"
  die "could not check $bin; nothing installed"
fi
# The release cache eng-machine-install will write, checked here too, so a refusal comes before this script writes.
cache=${ENG_MACHINE_ROOT:-$HOME/.local/lib/eng-standard}
case $cache in -*) cache=./$cache ;; esac
if inside=$(NODE_OPTIONS="" node --no-warnings -e "$harness_js"'
const out = harnessOf(process.argv[1], process.argv[2]); if (out) { process.stdout.write(out); process.exit(3); }' -- "$cache" "$HOME"); then :
else [ "$inside" ] && die "refusing to install into $cache: it is inside $inside, an agent harness folder, and eng never writes there; set ENG_MACHINE_ROOT to another folder"
  die "could not check $cache; nothing installed"
fi
[ $# -le 1 ] || { echo "usage: sh install.sh [--bin DIR] [X.Y.Z | latest]" >&2; exit 2; }
# CDPATH is cleared: with it set, cd may print the folder (captured here) or pick a folder of the same name elsewhere.
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
tmp='' t='' want=''
# One cleanup for both modes, also on INT and TERM, which dash would otherwise end without the EXIT trap.
trap 'rm -rf "$tmp"; [ -z "$t" ] || rm -f "$t"' EXIT; trap 'exit 130' INT; trap 'exit 143' TERM
if [ -f "$here/eng" ] && [ -f "$here/eng-machine-install" ]; then src=$here
else
  tmp=$(mktemp -d); src=$tmp
  if command -v gh >/dev/null 2>&1 && gh auth token --hostname github.com >/dev/null 2>&1; then
    for f in eng eng-machine-install; do
      gh api -H 'Accept: application/vnd.github.raw' "repos/$repo/contents/machine/$f?ref=main" > "$src/$f" || die "could not read machine/$f from $repo through gh; nothing installed"
    done
  elif [ -n "${GH_TOKEN:-}${GITHUB_TOKEN:-}" ]; then
    # The token comes from the environment, never a command line or the output. ENG_GITHUB_API_URL is for the tests.
    # shellcheck disable=SC2016 # JavaScript source: its ${...} are template literals, not shell expansions.
    NODE_OPTIONS="" node --no-warnings -e '
      const fs = require("fs"), [repo, dir] = process.argv.slice(1), token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
      const base = (process.env.ENG_GITHUB_API_URL || "https://api.github.com").replace(/\/+$/, "");
      (async () => { for (const f of ["eng", "eng-machine-install"]) {
        let r; try { r = await fetch(`${base}/repos/${repo}/contents/machine/${f}?ref=main`, { redirect: "error", headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw", "User-Agent": "eng-install" } }); }
        catch (e) { console.error(`install.sh: cannot reach ${new URL(base).origin}: ${e.cause?.code || e.message}`); process.exit(1); }
        if (!r.ok) { console.error(`install.sh: could not read machine/${f} from ${repo}: HTTP ${r.status}; nothing installed`); process.exit(1); }
        fs.writeFileSync(`${dir}/${f}`, await r.text());
      } })();' -- "$repo" "$src" || exit 1
  else
    # No credentials: only a public repo can be read, and nothing is taken from main. The two scripts come out of the
    # release's own asset, eng-standard-X.Y.Z.tar.gz, checked against its .sha256 before it is unpacked, the same check
    # eng-machine-install makes. latest is the newest v0.x.y tag. It prints X.Y.Z, the release the scripts came from;
    # eng-machine-install then installs that release, and for latest still prunes the older ones.
    # shellcheck disable=SC2016 # JavaScript source: its ${...} are template literals, not shell expansions.
    want=$(NODE_OPTIONS="" node --no-warnings -e '
      const fs = require("fs"), crypto = require("crypto"), [repo, dir, asked] = process.argv.slice(1);
      const base = (process.env.ENG_GITHUB_API_URL || "https://api.github.com").replace(/\/+$/, "");
      const hint = " (read without credentials: for a private repo, log gh in or set GH_TOKEN or GITHUB_TOKEN)";
      const die = m => { console.error(`install.sh: ${m}; nothing installed`); process.exit(1); };
      const get = async (url, accept) => {
        try { return await fetch(url, { headers: { Accept: accept, "User-Agent": "eng-install", "X-GitHub-Api-Version": "2022-11-28" } }); }
        catch (e) { die(`cannot reach ${new URL(url).origin}: ${e.cause?.code || e.message}`); }
      };
      const json = async (url, what) => { const r = await get(url, "application/vnd.github+json"); if (!r.ok) die(`could not read ${what}: HTTP ${r.status}${hint}`); return [await r.json(), r]; };
      // The same versions eng-machine-install accepts: latest, X.Y.Z or vX.Y.Z, and never a 1.x release.
      let v = asked.replace(/^v/, "");
      if (v !== "latest" && !/^\d+\.\d+\.\d+$/.test(v)) { console.error("usage: sh install.sh [--bin DIR] [X.Y.Z | latest]"); process.exit(2); }
      if (v !== "latest" && !v.startsWith("0.")) die(`${v} is withdrawn: the 1.x line is withdrawn; pin a 0.x release`);
      (async () => {
        await json(`${base}/repos/${repo}`, repo);
        if (v === "latest") {
          const names = [];
          for (let url = `${base}/repos/${repo}/tags?per_page=100`; url;) {
            const [page, r] = await json(url, `the tags of ${repo}`);
            names.push(...page.map(t => t.name));
            url = /<([^>]+)>;\s*rel="next"/.exec(r.headers.get("link") || "")?.[1];
          }
          const key = n => n.slice(1).split(".").map(BigInt);
          const newer = (a, b) => { const [x, y] = [key(a), key(b)]; return x[1] > y[1] || (x[1] === y[1] && x[2] > y[2]); };
          const top = names.filter(n => /^v0\.\d+\.\d+$/.test(n)).reduce((best, n) => (!best || newer(n, best) ? n : best), "");
          if (!top) die(`found no v0.X.Y tag on ${repo}`);
          v = top.slice(1);
        }
        const [rel] = await json(`${base}/repos/${repo}/releases/tags/v${v}`, `the v${v} Release of ${repo}`);
        const tarball = `eng-standard-${v}.tar.gz`, sum = `${tarball}.sha256`;
        const asset = n => (rel.assets || []).find(a => a.name === n && a.state === "uploaded");
        if (!asset(tarball) || !asset(sum)) die(`the v${v} Release has no ${tarball} and ${sum} to check; without credentials nothing else is installed`);
        const bytes = async n => {
          const r = await get(`${base}/repos/${repo}/releases/assets/${asset(n).id}`, "application/octet-stream");
          if (!r.ok) die(`could not download ${n}: HTTP ${r.status}`);
          return Buffer.from(await r.arrayBuffer());
        };
        const data = await bytes(tarball), record = (await bytes(sum)).toString("utf8").trim();
        const hex = crypto.createHash("sha256").update(data).digest("hex");
        if (record !== `${hex}  ${tarball}`) die(`${tarball} (sha256 ${hex}) does not match ${sum} on the v${v} Release`);
        fs.writeFileSync(`${dir}/release.tar.gz`, data);
        process.stdout.write(v);
      })();' -- "$repo" "$tmp" "${1:-latest}") || exit
    mkdir "$tmp/x"
    tar -xzf "$tmp/release.tar.gz" -C "$tmp/x" || die "could not unpack the v$want Release; nothing installed"
    src="$tmp/x/eng-standard-$want/machine"
    for f in eng eng-machine-install; do [ -f "$src/$f" ] || die "the v$want Release holds no machine/$f; nothing installed"; done
  fi
  for f in eng eng-machine-install; do
    head -n 1 "$src/$f" | grep -q '^#!/bin/sh' || die "machine/$f from $repo is not a shell script; nothing installed"
  done
fi
mkdir -p "$bin" || die "could not make $bin; nothing installed"
# Checked again now it exists, so the folder the copies go to is the folder checked.
if inside=$(NODE_OPTIONS="" node --no-warnings -e "$harness_js"'
const out = harnessOf(require("fs").realpathSync.native(process.argv[1]), process.argv[2]); if (out) { process.stdout.write(out); process.exit(3); }' -- "$bin" "$HOME"); then :
else [ "$inside" ] && die "refusing to install into $bin: it is inside $inside, an agent harness folder, and eng never writes there; pick another --bin"
  die "could not check $bin; nothing installed"
fi
for f in eng eng-machine-install; do
  # A copy to a file of its own beside the target, then one rename(2), so a running eng never reads half a file, two
  # runs never share a staging file, and a folder at the target fails instead of taking the file inside it.
  t=$(mktemp "$bin/.$f.XXXXXX") || die "could not write in $bin"
  if ! { cp "$src/$f" "$t" && chmod 0755 "$t"; }; then die "could not write $bin/$f"; fi
  node -e 'require("fs").renameSync(process.argv[1], process.argv[2])' "$t" "$bin/$f" 2>/dev/null || die "could not replace $bin/$f (is it a folder?)"
  t=
done
echo "eng and eng-machine-install installed in $bin"
case ":$PATH:" in *":$bin:"*) ;; *) echo "install.sh: $bin is not on PATH. Put it there ahead of anything else named eng" >&2 ;; esac
# Without credentials, latest installs the release these scripts came from: a tag pushed since is not picked again.
asked=${1:-latest}
if [ -n "$want" ] && [ "${asked#v}" = latest ]; then "$bin/eng-machine-install" latest "$want"
else "$bin/eng-machine-install" "$asked"; fi
