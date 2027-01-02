// Which Node.js and Bun versions a repo's files say it runs, for eng catalogue --traps --here. A lockfile rarely installs
// either, so each place that states one is read: package.json, the version files, workflows and Dockerfiles. Text only, and
// one value nobody can read as versions means the answer is not known.
import path from 'node:path';
import { compareVersions } from './catalogue.mjs';

export const RUNTIMES = ['node', 'bun'];
const isMap = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const TOOL_NAMES = { node: 'node', nodejs: 'node', 'core:node': 'node', bun: 'bun', 'core:bun': 'bun' };
const unquoted = text => text.replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();

// Every version or range stated for each runtime in these folders and workflow files, as written.
export function statedRuntimes(r, root, folders, workflows) {
  const stated = { node: [], bun: [] };
  const add = (tool, text) => { if (TOOL_NAMES[tool]) stated[TOOL_NAMES[tool]].push(String(text ?? '').trim()); };
  const linesOf = file => (r.text(file) ?? '').split(/\r?\n/);
  for (const dir of folders) {
    const at = name => path.join(root, dir, name);
    const { engines, devEngines, packageManager } = r.json(at('package.json')) ?? {};
    for (const tool of RUNTIMES) if (isMap(engines) && Object.hasOwn(engines, tool)) add(tool, engines[tool]);
    for (const entry of isMap(devEngines) ? [devEngines.runtime, devEngines.packageManager].flat().filter(isMap) : []) add(entry.name, entry.version);
    if (typeof packageManager === 'string' && packageManager.startsWith('bun@')) add('bun', packageManager.slice(4).replace(/\+.*$/, ''));
    for (const [name, tool] of [['.node-version', 'node'], ['.nvmrc', 'node'], ['.bun-version', 'bun']]) if (r.text(at(name)) !== null) add(tool, unquoted(r.text(at(name))));
    for (const line of linesOf(at('.tool-versions'))) {
      const [tool, ...versions] = line.replace(/#.*$/, '').trim().split(/\s+/);
      for (const version of versions) add(tool, version);
    }
    for (const line of [...linesOf(at('mise.toml')), ...linesOf(at('.mise.toml'))]) {
      const pin = /^\s*(['"]?)([\w:]+)\1\s*=\s*(.+)$/.exec(line);
      if (pin) add(pin[2], unquoted(pin[3]));
    }
    for (const name of r.names(path.join(root, dir)).filter(name => /^(?:Dockerfile|Containerfile)(?:\.|$)|\.Dockerfile$/.test(name)))
      for (const line of linesOf(at(name))) {
        const image = /^\s*FROM\s+(?:--\S+\s+)*(?:\S+\/)?(node|bun)(?:[:@](\S*))?(?:\s|$)/i.exec(line);
        // The version a tag opens with: 24-slim, 1.4.5-alpine@sha256:... A digest alone, latest or lts says none.
        if (image) add(image[1].toLowerCase(), /^v?\d+(?:\.\d+){0,2}(?![\w.])/.exec(image[2] ?? '')?.[0]);
      }
  }
  for (const file of workflows)
    for (const line of linesOf(file)) {
      const pin = /^[\s-]*(['"]?)(node|bun)-version\1:(.*)$/.exec(line);
      if (pin) add(pin[2], unquoted(pin[3]));
    }
  return stated;
}

// The versions a range allows, as [from, below) pairs, below null where it is open; or null when the text is not a plain
// range of release versions (a tag, a variable, a list, a hyphen range or a prerelease).
export function spansOf(text) {
  const spans = [];
  for (const set of String(text).split('||')) {
    let from = '0.0.0', below = null;
    for (const part of set.trim().replace(/(>=|<=|[<>=^~])\s+/g, '$1').split(/\s+/)) {
      const m = /^(\^|~|>=|<=|>|<|=)?v?(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/.exec(part);
      if (!m) return null;
      const given = [m[2], m[3], m[4]].map(n => (n === undefined || /[xX*]/.test(n) ? null : Number(n)));
      const known = given.indexOf(null) < 0 ? 3 : given.indexOf(null), base = given.map((n, i) => (i < known ? n : 0));
      const bump = i => base.map((n, j) => (j < i ? n : j === i ? n + 1 : 0)).join('.');
      const low = base.join('.'), next = bump(known - 1);
      const first = base.slice(0, known).findIndex(n => n > 0);
      const [lo, hi] = { '^': [low, bump(first < 0 ? known - 1 : first)], '~': [low, bump(known > 1 ? 1 : 0)],
        '>=': [low, null], '>': [next, null], '<': [null, low], '<=': [null, next] }[m[1]] ?? [low, next];
      if (lo !== null && compareVersions(lo, from) > 0) from = lo;
      if (hi !== null && (below === null || compareVersions(hi, below) < 0)) below = hi;
    }
    spans.push([from, below]);
  }
  return spans;
}

// Whether any stated value allows a version in one of these ranges. Unreadable, or none stated: it may.
export const mayRun = (stated, ranges) => !stated.length || stated.some(text => {
  const spans = spansOf(text);
  return !spans || !ranges || spans.some(([from, below]) => ranges.some(({ introduced, fixed }) =>
    compareVersions(from, fixed) < 0 && (below === null || introduced === undefined || compareVersions(below, introduced) > 0)));
});
