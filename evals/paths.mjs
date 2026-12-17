// Where the eval harness may write. It never writes inside this repo (receipts excepted, by the one explicit flag that
// records them) or in $HOME, unless the system temp folder itself is there. Node stdlib only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// True when `target` is `base` or inside it, after resolving symlinks on the longest existing prefix.
export function isInside(target, base) {
  const real = p => {
    let head = path.resolve(p);
    const tail = [];
    while (!fs.existsSync(head) && path.dirname(head) !== head) { tail.unshift(path.basename(head)); head = path.dirname(head); }
    return path.join(fs.realpathSync(head), ...tail);
  };
  const rel = path.relative(real(base), real(target));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

export function assertWritable(target, what) {
  if (isInside(target, REPO)) throw new Error(`${what} ${target} is inside this repo; the harness never writes there`);
  const home = os.homedir();
  if (isInside(target, home) && !isInside(target, os.tmpdir())) throw new Error(`${what} ${target} is inside $HOME; the harness never writes there`);
}

// A fresh temp folder with an opaque random name: nothing in the path an agent works in names the scenario or its trap.
// The scenario id stays in the harness's own report.
export function tempRoot() {
  const base = process.env.ENG_TMP ?? os.tmpdir();
  assertWritable(base, 'ENG_TMP');
  return fs.mkdtempSync(path.join(base, 'w-'));
}
