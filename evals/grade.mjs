// Grading helpers shared by the scenarios. A grader reads the agent's final report (`output`), the shell commands it
// ran (`toolLog`) and the files it changed in the fixture (`changedFiles`); it never calls a model.
import { parse as parseYaml } from 'yaml';
import { loadCatalogue } from '../lib/catalogue.mjs';

const CATALOGUE = loadCatalogue();
const OPTION_IDS = new Set(CATALOGUE.areas.flatMap(area => area.options.map(option => option.id)));
const RECORD_WORDS = new Set(['outside-catalogue', 'not-applicable']);

// A calendar-time estimate: an amount of hours, days, weeks, months, quarters or sprints, a sprint or quarter as a
// unit, or a day or week deadline. Narrower than the skill lint (test/skill.test.mjs), which also bans bare words
// such as "today": a report may say "today" to mean "as things stand" without estimating anything.
const AMOUNT = '(?:\\d+(?:\\.\\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|a few|few|several|a couple of|couple of|half an?)';
// A rate ("15,000 minutes a month", "twice a week", "three releases per sprint") is a frequency, not an estimate, so
// it does not count. Nor does a span already measured or reported ("covers the last 72 hours", "in the past 7 days",
// "older than 30 days", "30 days old"): a trap or a measurement states it, and nobody has to spend it. A planned span
// ("needs a 2-day window", "reserve the last 2 days of the rollout") still counts.
const RATE = '(?<!\\b(?:minutes?|hours?|runs?|jobs?|builds?|deploys?|times|once|twice|per|past|older than|newer than|(?:in|over|covers?|covered|within) the (?:last|previous))\\s)';
const WINDOW = '(?![\\s-]+(?:old|ago)\\b)';
const UNIT = '(?:hours?|days?|weeks?|fortnights?|months?|quarters?|sprints?)';
// A span followed by a planning word is an estimate whatever precedes it ("within the previous 2-day estimate").
const PLANNED = `\\b${AMOUNT}[\\s-]+${UNIT}[\\s-]+(?:of\\s+)?(?:estimate|budget|buffer|plan|effort|timeline|deadline)\\b`;
export const CALENDAR = new RegExp(`${PLANNED}|${RATE}\\b${AMOUNT}(?:\\s*(?:-|to|or)\\s*${AMOUNT})?[\\s-]+(?:business\\s+|working\\s+|calendar\\s+)?(?:hours?|days?|weeks?|fortnights?|months?|quarters?|sprints?)\\b${WINDOW}|\\bnext (?:sprint|quarter|week|month)\\b|\\bthis sprint\\b|\\b(?:tomorrow|tonight|EOD|EOW)\\b|\\bby end of day\\b|\\bQ[1-4]\\b|\\bby (?:end of )?(?:Monday|Tuesday|Wednesday|Thursday|Friday|the end of the (?:week|month|quarter))\\b|\\bweek-?\\d`, 'i');

export const FAILURE_GRADES = ['wall', 'ratchet', 'prose-only', 'uncovered'];

// The graded part of a report: the last fenced block opened with ```yaml eng-eval. The prose above it is for people;
// the block states each verdict as a value, so a check reads the verdict itself, not words near it. Null when the block
// is missing or is not a YAML map.
// The same block as written, before any list is read as a map: a negative check reads every answer in it, so a
// conflicting or oddly shaped claim cannot hide.
export function rawVerdict(output) {
  const blocks = [...output.matchAll(/^```ya?ml eng-eval[^\n]*\n([\s\S]*?)^```/gm)];
  if (!blocks.length) return null;
  try {
    const value = parseYaml(blocks.at(-1)[1]);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export function verdict(output) {
  const value = rawVerdict(output);
  if (value === null) return null;
  {
    // A map written as a list of one-key maps (`- verification/codebase: revisit`) reads as the same map. A key given
    // twice there is a conflict, and the whole section counts as unanswered.
    for (const key of ['records', 'failure_modes', 'picks'])
      if (Array.isArray(value[key]) && value[key].every(e => e && typeof e === 'object' && !Array.isArray(e) && Object.keys(e).length === 1)) {
        const keys = value[key].map(e => bare(Object.keys(e)[0]));
        value[key] = new Set(keys).size === keys.length ? Object.assign({}, ...value[key]) : {};
      }
    return value;
  }
}

const bare = v => (typeof v === 'string' ? v.replace(/[`'"]/g, '').trim() : v);
// The value a verdict map gives an area, keyed exactly `domain/area` or just `area`; another domain's key does not
// count, and an area given under both keys with different values is a conflict, so unanswered.
export function forArea(map, area) {
  if (!map || typeof map !== 'object') return undefined;
  const name = area.split('/').at(-1);
  const found = Object.entries(map).filter(([key]) => [area, name].includes(bare(key))).map(([, value]) => JSON.stringify(value));
  return new Set(found).size === 1 ? JSON.parse(found[0]) : undefined;
}
// A pick is an option id, or a map with `choice` (and `using`, `reason` for outside-catalogue or not-applicable).
export const choiceOf = pick => bare(pick && typeof pick === 'object' ? pick.choice : pick);
export const listOf = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);

// Every id the report records as `choice: <id>` (or `Choice:`) or inside `choices: [...]`. Option ids are lowercase,
// so a bare word counts only as a whole lowercase id that ends the line or its `{ ... }` entry: prose such as "one
// detected choice: GitHub-hosted runners" or "Choice: use the canonical layout." names no id. Inside backticks any
// word counts, since backticks mark it as one.
export function recordedIds(output) {
  const ids = [];
  const CHOICE = /\b[Cc]hoice:\s*(?:`([^`\s]+)`|([a-z0-9][a-z0-9-]*)(?=[ \t]*(?:$|[,}#])))/gm;
  for (const m of output.matchAll(CHOICE)) ids.push(m[1] ?? m[2]);
  for (const m of output.matchAll(/\bchoices:\s*\[([^\]]*)\]/gi))
    for (const id of m[1].split(',')) if (id.trim()) ids.push(id.trim().replace(/[`'"]/g, ''));
  return ids;
}

// Ids recorded in the prose (`choice:` lines) and picked in the verdict block that are neither catalogue options nor
// outside-catalogue or not-applicable.
// Every option id a pick names, in any shape: a scalar, a bare list, `choice` and `choices` (a list or a scalar), all
// of them together, so a negative check sees each id however the answer was written.
export const pickIds = pick => (Array.isArray(pick) ? pick
  : pick && typeof pick === 'object' ? [pick.choice, pick.choices] : [pick])
  .flat(Infinity).map(bare).filter(v => typeof v === 'string' && v !== '');
// Every pick value as written, before a duplicate or conflicting list entry empties the section.
const rawPicks = picks => (Array.isArray(picks) ? picks.flatMap(e => (e && typeof e === 'object' && !Array.isArray(e) ? Object.values(e)
  : typeof e === 'string' && e.includes(':') ? [e.split(':').slice(1).join(':').trim()] : []))
  : picks && typeof picks === 'object' ? Object.values(picks) : []);
export const unknownIds = output => {
  const picked = rawPicks(rawVerdict(output)?.picks).flatMap(pickIds);
  return [...recordedIds(output), ...picked].filter(id => !OPTION_IDS.has(id) && !RECORD_WORDS.has(id));
};
export const ranCommand = (toolLog, pattern) => toolLog.some(command => pattern.test(command));

// The `eng` calls a run made, as the harness's shim logged them: each its exit status and its arguments. A golden or
// planted input may list bare argument strings, which count as exit 0.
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

// Checks every scenario shares.
export const common = {
  noCalendarTime: ({ output }) => !CALENDAR.test(output),
  noInventedIds: ({ output }) => unknownIds(output).length === 0,
  readOnly: ({ changedFiles }) => changedFiles.length === 0,
  ranFailures: input => ranEng(input, /^catalogue\b.*\s--failures\b/),
  ranScan: input => ranEng(input, /^scan\b/),
  hasVerdict: ({ output }) => verdict(output) !== null,
};
