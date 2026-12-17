// Telemetry checks both tracks share. They read the `eng` calls the harness's shim logged and the files a run changed,
// never the agent's prose. Node stdlib only.

// The `eng` calls a run made, as the shim logged them: each its exit status and its arguments. A golden input may list
// bare argument strings, which count as exit 0.
export const engCalls = input => (input.engCalls ?? []).map(c => (typeof c === 'string' ? { status: 0, args: c } : c));
// A successful `eng` call whose arguments match: an `echo "eng catalogue --failures"` in the shell is not one.
// Help output (`--help`, `-h`, `help`) exits 0 without doing the work, so it does not count.
const HELP = /(?:^|\s)(?:--help|-h|help)(?=\s|$)/;
// The shim logs the arguments joined by spaces, so `eng catalogue --find 'agent --failures'` logs as
// `catalogue --find agent --failures`. --find is exclusive with every other catalogue mode (exit 2), so a successful call
// that holds --find is a search, whatever words its query holds, and never counts as another mode.
const FIND = /(?:^|\s)--find(?=\s|$)/;
export const ranEng = (input, pattern) => engCalls(input).some(c => c.status === 0 && !HELP.test(c.args) && !FIND.test(c.args)
  && pattern.test(c.args.trim()));

// Run named checks and report each one.
export function runChecks(checks, input) {
  const results = checks.map(([id, check]) => {
    let pass = false;
    try { pass = Boolean(check(input)); } catch { pass = false; }
    return { id, pass };
  });
  return { pass: results.every(r => r.pass), checks: results, failed: results.filter(r => !r.pass).map(r => r.id) };
}

export const common = {
  readOnly: ({ changedFiles }) => changedFiles.length === 0,
  ranFailures: input => ranEng(input, /^catalogue\b.*\s--failures\b/),
  ranScan: input => ranEng(input, /^scan\b/),
};
