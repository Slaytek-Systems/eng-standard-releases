// eng in this process: main() from lib/cli.mjs with a spawned eng's result shape, so a test that reads what eng prints
// needs no Node start per assertion. `catalogue` is a loadCatalogue() result, which no command changes
// (test/cli-flags.test.mjs runs them all on a frozen one). bin/eng.mjs itself (exit code, stdout against stderr, HOME,
// no writes) is tested by the spawns that stay.
import { main } from '../../lib/cli.mjs';

export const engIn = catalogue => (cwd, ...args) => {
  const out = [], err = [];
  const status = main(args, { cwd, catalogue, out: text => out.push(`${text}\n`), err: text => err.push(`${text}\n`) });
  return { status, stdout: out.join(''), stderr: err.join('') };
};
