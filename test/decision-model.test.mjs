// The decision model, checked against a reference written from `eng scan --help` rather than from lib/scan.mjs: every
// combination of area shape (single or checklist, optional or not, quiet in a non-web Python repo or not), option state,
// what the files detect, record shape and review stamps, epoch and shifts, and the clock, enumerated in full. Each case
// runs questions(), recheckDue() and rethink() on one synthetic area and compares the result with the reference. The
// named laws (drift preempts revisit, a valid outside-catalogue record never drifts, an optional area is silent without
// evidence or a record, not-applicable drifts exactly when evidence exists, recheck is monotonic in the clock, rethink
// partitions every reasoned record) are asserted on their own as well, so a failure names the law it breaks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { collectFacts, questions, recheckDue, rethink } from '../lib/scan.mjs';
import { memfs } from './support/memfs.mjs';

const NA = 'not-applicable', OUTSIDE = 'outside-catalogue', C = 'zz-manual', GHOST = 'zz-ghost';

// The area ids the scanner detects by fixed rules, with the dependency (or secrets marker) that shows each signal.
// A and B are options a dependency names, evidence shows the area applies without naming an option, outside is a
// framework the catalogue does not carry, and quiet marks an area a non-web Python repo leaves silent.
const PROFILES = [
  { id: 'auth', A: ['convex-auth', '@convex-dev/auth'], B: ['better-auth', 'better-auth'], quiet: true },
  { id: 'billing', A: ['autumn', 'autumn-js'], B: ['polar-mor', '@polar-sh/sdk'], evidence: { deps: 'stripe' } },
  { id: 'web_ui', A: ['astro', 'astro'], B: ['zz-b', null], outside: 'next', quiet: true },
  { id: 'backend', A: ['zz-a', null], B: ['zz-b', null], outside: 'express', quiet: true },
  { id: 'secrets', A: ['varlock', 'varlock'], B: ['dotenvx', '@dotenvx/dotenvx'], evidence: { secrets: '.sops.yaml' } },
  // An area whose every option is for JS/TS: quiet in a Rust repo with no JS toolchain, asked in an empty one.
  { id: 'errors', A: ['zz-a', null], B: ['zz-b', null], quietJs: true },
];
const signals = profile => [
  ...(profile.A[1] ? ['A'] : []), ...(profile.B[1] ? ['B'] : []),
  ...(profile.evidence ? ['evidence'] : []), ...(profile.outside ? ['outside'] : []),
];
const subsets = list => list.reduce((all, item) => [...all, ...all.map(set => [...set, item])], [[]]);

const deepFreeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
};

// Record shapes, as eng.config.yml states them under decisions.<area>, and as the reference reads them.
const RECORDS = (A, B) => [
  { yaml: null },
  { yaml: { choice: A, reason: 'r' } },
  { yaml: { choice: A } },
  { yaml: { choice: A, reason: '  ' } },
  { yaml: A },
  { yaml: { choice: B, reason: 'r' } },
  { yaml: { choice: C, reason: 'r' } },
  { yaml: { choice: GHOST, reason: 'r' } },
  { yaml: { choice: NA, reason: 'r' } },
  { yaml: { choice: NA } },
  { yaml: { choice: OUTSIDE, using: 'tool', reason: 'r' } },
  { yaml: { choice: OUTSIDE, reason: 'r' } },
  { yaml: { choice: OUTSIDE, using: 'tool' } },
  { yaml: { choice: OUTSIDE, using: ' ', reason: 'r' } },
  { yaml: { choices: [A], reason: 'r' } },
  { yaml: { choices: [A, B], reason: 'r' } },
  { yaml: { choices: [A, B] } },
  { yaml: { choices: [C], reason: 'r' } },
  { yaml: { choices: [A, A], reason: 'r' } },
  { yaml: { choices: [NA], reason: 'r' } },
  { yaml: { choices: [OUTSIDE], using: 'tool', reason: 'r' } },
  { yaml: { choices: [], reason: 'r' } },
  { yaml: { choices: 'nope', reason: 'r' } },
  { yaml: { choice: A, choices: [A], reason: 'r' } },
  { yaml: { reason: 'r' } },
];

// Each distinct eng.config.yml is read once, through the real reader, so the record shape is exactly what scan sees.
const memo = new Map();
const recordFor = (areaId, yaml) => {
  const key = JSON.stringify([areaId, yaml]);
  if (!memo.has(key)) {
    const config = yaml === null ? { decisions: {} } : { decisions: { [areaId]: yaml } };
    const facts = collectFacts('/r', memfs({ '/r/eng.config.yml': JSON.stringify(config) }));
    memo.set(key, deepFreeze(facts.delivery.record));
  }
  return memo.get(key);
};
const BASE = deepFreeze(collectFacts('/r', memfs({ '/r': { dir: true } })));

function factsFor(profile, detected, quiet, record) {
  const deps = [];
  const secrets = [];
  if (detected.includes('A')) deps.push(profile.A[1]);
  if (detected.includes('B')) deps.push(profile.B[1]);
  if (detected.includes('outside')) deps.push(profile.outside);
  if (detected.includes('evidence')) {
    if (profile.evidence.deps) deps.push(profile.evidence.deps);
    else secrets.push(profile.evidence.secrets);
  }
  const python = quiet && !profile.quietJs
    ? { declared: true, pyproject: true, dependencies: [], runtime_dependencies: [], uv_lock: false }
    : BASE.stack.python;
  const runtimes = quiet && profile.quietJs ? { ...BASE.stack.runtimes, rust: true } : BASE.stack.runtimes;
  return deepFreeze({ ...BASE, stack: { ...BASE.stack, dependencies: deps.sort(), secrets, python, runtimes }, delivery: { ...BASE.delivery, record } });
}

const optionList = (profile, stateA) => [
  { id: profile.A[0], state: stateA === 'rejected+migrate' ? 'rejected' : stateA,
    ...(stateA === 'rejected+migrate' ? { migrate_when: 'later' } : {}), ...(stateA === 'superseded' ? { superseded_by: [profile.B[0]] } : {}) },
  { id: profile.B[0], state: 'default' },
  { id: C, state: 'default' },
].map(option => ({ when: 'w', ...(profile.quietJs ? { applies_to: ['js'] } : {}), why: 'y', pointers: {}, recheck_when: null, ...option }));

const areaFor = (profile, { multi, optional, stateA, epoch = 1, shifts = [] }) => deepFreeze({
  domain: 'stack', id: profile.id, question: `Which ${profile.id}?`, multi, optional, epoch, shifts,
  options: optionList(profile, stateA),
});

const validDay = text => {
  const m = typeof text === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(t);
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? t / 86400000 : null;
};

// The reference: the questions one area raises, read from the help text's rules, as sorted "kind[:option]" strings.
// shapeQuiet: the repo's shape has no use for this area (0.63.0), so it is silent like an optional one.
function reference(area, detected, quiet, yaml, shapeQuiet = false) {
  const ids = new Set(area.options.map(o => o.id));
  const seen = new Set(area.options.filter((o, i) => detected.includes(i === 0 ? 'A' : i === 1 ? 'B' : 'none')).map(o => o.id));
  const evidence = detected.includes('evidence') || detected.includes('outside');
  const hint = seen.size > 0 || evidence;
  const present = yaml !== null;
  const rec = typeof yaml === 'string' ? { choice: yaml } : yaml ?? {};
  const hasChoices = present && Object.hasOwn(rec, 'choices');
  const choice = typeof rec.choice === 'string' && rec.choice ? rec.choice : null;
  const recorded = Boolean(choice) || hasChoices;
  const picks = Array.isArray(rec.choices) ? rec.choices.filter(x => typeof x === 'string') : choice ? [choice] : [];
  const reasoned = recorded && typeof rec.reason === 'string' && rec.reason.trim() !== '';
  const using = typeof rec.using === 'string' && rec.using.trim() !== '';
  const out = [];

  let drift = false;
  if (hasChoices) {
    const list = rec.choices;
    drift = !area.multi || Object.hasOwn(rec, 'choice') || !Array.isArray(list) || !list.length
      || list.includes(NA) || list.includes(OUTSIDE) || new Set(list).size !== list.length;
  }
  if (!drift && recorded) {
    if (choice === OUTSIDE && !hasChoices) drift = !using || !reasoned;
    else if (choice === NA && !hasChoices) drift = seen.size > 0 || evidence;
    else {
      const bad = picks.some(id => !ids.has(id) || area.options.find(o => o.id === id).state === 'rejected');
      const unlisted = [...seen].filter(id => !picks.includes(id));
      drift = bad || (unlisted.length > 0 && (area.multi || !seen.has(picks[0])));
    }
  }
  if (present && typeof yaml === 'object') {
    if (Object.hasOwn(rec, 'reviewed_epoch')) {
      const e = rec.reviewed_epoch;
      if (!Number.isInteger(e) || e < 1 || e > area.epoch) drift = true;
    }
    if (Object.hasOwn(rec, 'reviewed_on') && validDay(rec.reviewed_on) === null) drift = true;
  }
  if (drift) out.push('drift');
  else if (reasoned) {
    const reviewed = rec.reviewed_epoch ?? 1;
    const woken = area.shifts.some((shift, i) => i + 2 > reviewed
      && (shift.wakes ? picks.some(id => shift.wakes.includes(id)) : picks.some(id => id !== NA)));
    if (woken) out.push('revisit');
  }
  const outsideRecord = choice === OUTSIDE && !hasChoices, naRecord = choice === NA && !hasChoices;
  if (outsideRecord) return out.sort();
  if (naRecord) {
    if (!drift && !reasoned) out.push('undecided');
    return out.sort();
  }
  if (reasoned) return out.sort();
  for (const option of area.options)
    if (option.state === 'rejected' && seen.has(option.id)) out.push(`migrate:${option.id}`);
  if (drift) return out.sort();
  const silent = !hint && !present && (area.optional || shapeQuiet || (quiet && ['auth', 'web_ui', 'backend', 'errors'].includes(area.id)));
  if (!silent) out.push(`undecided${seen.size ? ':matched' : ''}`);
  return out.sort();
}

const actual = (raised, area) => raised.filter(q => q.area === area.id).map(q => q.kind === 'migrate'
  ? `migrate:${/^files show ([^:]+):/.exec(q.note)[1]}` : q.kind === 'undecided' && q.matched ? 'undecided:matched' : q.kind).sort();

test('questions() matches the reference on every area shape, option state, detection, record and Python shape', () => {
  let cases = 0;
  for (const profile of PROFILES)
    for (const multi of [false, true])
      for (const optional of [false, true])
        for (const stateA of ['default', 'proven', 'experimental', 'superseded', 'rejected', 'rejected+migrate']) {
          const area = areaFor(profile, { multi, optional, stateA });
          const catalogue = { areas: [area] };
          for (const quiet of profile.quiet || profile.quietJs ? [false, true] : [false])
            // A non-web Python repo has no JS dependency, so no dependency-shown signal reaches it.
            for (const detected of subsets(signals(profile)).filter(set => !quiet || set.every(s => s === 'evidence' && profile.evidence?.secrets)))
              for (const { yaml } of RECORDS(profile.A[0], profile.B[0])) {
                const facts = factsFor(profile, detected, quiet, recordFor(profile.id, yaml));
                const raised = questions(catalogue, facts);
                const got = actual(raised, area);
                const want = reference(area, detected, quiet, yaml);
                assert.deepEqual(got, want, JSON.stringify({ profile: profile.id, multi, optional, stateA, quiet, detected, yaml }));
                const kinds = new Set(raised.map(q => q.kind));
                // Drift preempts revisit.
                assert.ok(!(kinds.has('drift') && kinds.has('revisit')));
                // A valid outside-catalogue record never drifts, whatever the files show.
                if (yaml?.choice === OUTSIDE && !yaml.choices && yaml.using?.trim() && yaml.reason?.trim()) assert.equal(raised.length, 0);
                // An optional area with no evidence and no record says nothing.
                if (optional && !detected.length && yaml === null) assert.equal(raised.length, 0);
                // not-applicable with a reason drifts exactly when the files show the area applies.
                if (yaml?.choice === NA && yaml.reason && !yaml.choices) assert.equal(kinds.has('drift'), detected.length > 0);
                cases++;
              }
        }
  assert.ok(cases >= 14000, `only ${cases} cases`);
});

test('revisit and stamps: every epoch, shift, wakes list and reviewed_epoch/reviewed_on shape matches the reference', () => {
  const SHIFTS = [
    { epoch: 1, shifts: [] },
    { epoch: 2, shifts: [{ release: '0.50.0', note: 'n' }] },
    { epoch: 2, shifts: [{ release: '0.50.0', note: 'n', wakes: ['A'] }] },
    { epoch: 2, shifts: [{ release: '0.50.0', note: 'n', wakes: ['B'] }] },
    { epoch: 3, shifts: [{ release: '0.50.0', note: 'n', wakes: ['B'] }, { release: '0.51.0', note: 'm', wakes: ['A'] }] },
  ];
  const EPOCHS = [undefined, 1, 2, 3, 0, 1.5, '2'];
  const DAYS = [undefined, '2026-01-10', '2024-02-29', '2025-02-29', '2026-1-10', 20260110];
  let cases = 0;
  for (const profile of PROFILES.filter(p => ['auth', 'secrets'].includes(p.id)))
    for (const multi of [false, true])
      for (const shape of SHIFTS) {
        const shifts = shape.shifts.map(s => s.wakes ? { ...s, wakes: s.wakes.map(w => (w === 'A' ? profile.A[0] : profile.B[0])) } : s);
        const area = areaFor(profile, { multi, optional: false, stateA: 'default', epoch: shape.epoch, shifts });
        for (const detected of [[], ['A']])
          for (const base of [{ choice: profile.A[0], reason: 'r' }, { choice: profile.B[0], reason: 'r' }, { choice: NA, reason: 'r' },
            { choice: OUTSIDE, using: 't', reason: 'r' }, { choices: [profile.A[0], profile.B[0]], reason: 'r' }, { choice: profile.A[0] }])
            for (const epoch of EPOCHS)
              for (const day of DAYS) {
                const yaml = { ...base, ...(epoch === undefined ? {} : { reviewed_epoch: epoch }), ...(day === undefined ? {} : { reviewed_on: day }) };
                const facts = factsFor(profile, detected, false, recordFor(profile.id, yaml));
                const raised = questions({ areas: [area] }, facts);
                assert.deepEqual(actual(raised, area), reference(area, detected, false, yaml), JSON.stringify({ profile: profile.id, multi, shape, detected, yaml }));
                const kinds = raised.map(q => q.kind);
                assert.ok(!(kinds.includes('drift') && kinds.includes('revisit')));
                cases++;
              }
      }
  assert.ok(cases > 4000, `only ${cases} cases`);
});

const dayText = n => new Date(n * 86400000).toISOString().slice(0, 10);

test('recheckDue: exactly the reasoned, unasked experimental, superseded and outside-catalogue picks more than 182 days old, monotonic in the day', () => {
  const REVIEWED = '2026-01-10', reviewedDay = validDay(REVIEWED);
  let cases = 0;
  for (const profile of PROFILES.filter(p => ['billing', 'secrets'].includes(p.id)))
    for (const multi of [false, true])
      for (const stateA of ['default', 'proven', 'experimental', 'superseded', 'rejected'])
        for (const shifted of [false, true]) {
          const area = areaFor(profile, { multi, optional: false, stateA, epoch: shifted ? 2 : 1, shifts: shifted ? [{ release: '0.50.0', note: 'n' }] : [] });
          const catalogue = { areas: [area] };
          for (const detected of [[], ['B']])
            for (const base of [{ choice: profile.A[0], reason: 'r' }, { choice: profile.A[0] }, { choice: NA, reason: 'r' },
              { choice: OUTSIDE, using: 't', reason: 'r' }, { choice: OUTSIDE, reason: 'r' }, { choices: [profile.A[0], profile.B[0]], reason: 'r' },
              { choice: GHOST, reason: 'r' }])
              for (const day of [undefined, REVIEWED, 'bad']) {
                const yaml = { ...base, ...(day ? { reviewed_on: day } : {}) };
                const facts = factsFor(profile, detected, false, recordFor(profile.id, yaml));
                const raised = questions(catalogue, facts);
                const asked = raised.some(q => q.kind !== 'revisit');
                const reasoned = typeof yaml.reason === 'string';
                const picks = yaml.choices ?? [yaml.choice];
                const stateOf = id => area.options.find(o => o.id === id)?.state ?? id;
                let before = [];
                assert.deepEqual(recheckDue(catalogue, facts, raised, null), []);
                assert.deepEqual(recheckDue(catalogue, facts, raised, '2026-13-01'), []);
                for (let offset = 170; offset <= 200; offset++) {
                  const today = dayText(reviewedDay + offset);
                  const due = recheckDue(catalogue, facts, raised, today);
                  const want = day === REVIEWED && reasoned && !asked && offset > 182
                    ? picks.filter(id => ['experimental', 'superseded', OUTSIDE].includes(stateOf(id))).map(id => ({
                      domain: 'stack', area: area.id, choice: id, state: stateOf(id), reviewed_on: REVIEWED,
                      due_on: dayText(reviewedDay + 183), days: offset, recheck_when: area.options.find(o => o.id === id)?.recheck_when ?? null }))
                    : [];
                  assert.deepEqual(due, want, JSON.stringify({ profile: profile.id, multi, stateA, shifted, detected, yaml, offset }));
                  // Monotonic: a pick due on one day is due on the next.
                  for (const pick of before) assert.ok(due.some(d => d.choice === pick.choice), `recheck went backwards at +${offset}`);
                  before = due;
                  cases++;
                }
              }
        }
  assert.ok(cases > 5000, `only ${cases} cases`);
});

test('rethink: every reasoned, unasked record lands in exactly one group, revisit and not-applicable once per area', () => {
  let cases = 0;
  for (const profile of PROFILES.filter(p => ['billing', 'secrets'].includes(p.id)))
    for (const multi of [false, true])
      for (const stateA of ['default', 'proven', 'experimental', 'superseded', 'rejected'])
        for (const shifted of [false, true]) {
          const area = areaFor(profile, { multi, optional: false, stateA, epoch: shifted ? 2 : 1, shifts: shifted ? [{ release: '0.50.0', note: 'n' }] : [] });
          const catalogue = { areas: [area] };
          for (const detected of [[], ['B']])
            for (const yaml of [null, { choice: profile.A[0], reason: 'r', reviewed_on: '2026-01-10' }, { choice: profile.A[0] },
              { choice: NA, reason: 'r' }, { choice: OUTSIDE, using: 't', reason: 'r', reviewed_on: '2026-01-10' },
              { choices: [profile.A[0], profile.B[0]], reason: 'r', reviewed_on: '2026-01-10' }, { choice: GHOST, reason: 'r' }])
              for (const today of [null, '2026-03-01', '2026-12-17']) {
                const facts = factsFor(profile, detected, false, recordFor(profile.id, yaml));
                const raised = questions(catalogue, facts);
                const due = recheckDue(catalogue, facts, raised, today);
                const groups = rethink(catalogue, facts, raised, due);
                const where = JSON.stringify({ profile: profile.id, multi, stateA, shifted, detected, yaml, today });
                assert.deepEqual(Object.keys(groups).sort(), ['not_applicable', 'recheck_due', 'revisit', 'settled', 'standing']);
                const asked = raised.some(q => q.kind !== 'revisit');
                const revisited = raised.some(q => q.kind === 'revisit');
                const reasoned = typeof yaml?.reason === 'string';
                const picks = yaml ? (yaml.choices ?? [yaml.choice]) : [];
                const stateOf = id => area.options.find(o => o.id === id)?.state ?? id;
                const count = (group, id) => groups[group].filter(e => (id === undefined ? true : e.choice === id)).length;
                if (!reasoned || asked) {
                  assert.equal(Object.values(groups).flat().length, 0, where);
                } else if (revisited || picks[0] === NA) {
                  assert.equal(groups[revisited ? 'revisit' : 'not_applicable'].length, 1, where);
                  assert.equal(groups.standing.length + groups.settled.length, 0, where);
                  assert.deepEqual(groups.recheck_due.map(e => e.choice).sort(), due.map(d => d.choice).sort(), where);
                } else {
                  assert.equal(groups.revisit.length + groups.not_applicable.length, 0, where);
                  for (const id of picks) {
                    const group = ['default', 'proven'].includes(stateOf(id)) ? 'settled' : due.some(d => d.choice === id) ? 'recheck_due' : 'standing';
                    for (const other of ['settled', 'recheck_due', 'standing']) assert.equal(count(other, id), other === group ? 1 : 0, `${where} ${id}`);
                  }
                  assert.equal(groups.settled.length + groups.recheck_due.length + groups.standing.length, picks.length, where);
                }
                cases++;
              }
        }
  assert.ok(cases > 1000, `only ${cases} cases`);
});

// Contract drift, checked against a reference written from `eng scan --help`: a recorded option whose contract the facts
// can check drifts exactly when the files contradict it. Every subset of the layout folders, every Convex functions
// placement and AGENTS.md lengths around the ceiling, for each such option recorded alone, beside a manual pick, and as a
// record with no reason.
const LAYOUT = ['apps/', 'apps/web/', 'packages/', 'packages/backend/', 'packages/domain/', 'src/'];
const FUNCTIONS = [[], ['convex/'], ['src/convex/'], ['packages/backend/convex/'], ['packages/backend/convex/', 'apps/web/convex/']];
const LINES = [null, 0, 199, 200, 201, 5000];
const CONTRACT_AREAS = [
  { id: 'prose', picks: ['short-agents-md'] },
  { id: 'boundaries', picks: ['single-convex-app-layout', 'canonical-layout'] },
];
const contractDrift = (pick, dirs, functions, lines) => {
  if (pick === 'short-agents-md') return lines !== null && lines > 200;
  if (pick === 'single-convex-app-layout')
    return !['apps/web/', 'packages/backend/', 'packages/domain/'].every(d => dirs.includes(d)) || functions.some(f => !f.startsWith('packages/backend/'));
  if (pick === 'canonical-layout') return !['apps/', 'packages/'].every(d => dirs.includes(d));
  return false;
};

test('contract drift matches the reference on every layout, Convex functions placement and AGENTS.md length', () => {
  let cases = 0;
  for (const { id, picks } of CONTRACT_AREAS) {
    const area = deepFreeze({ domain: 'verification', id, question: `Which ${id}?`, multi: false, optional: false, epoch: 1, shifts: [],
      options: [...picks, C].map(option => ({ id: option, state: 'default', when: 'w', why: 'y', pointers: {}, recheck_when: null })) });
    for (const pick of [...picks, C])
      for (const reason of ['r', null])
        for (const dirs of subsets(LAYOUT))
          for (const functions of FUNCTIONS)
            for (const lines of LINES) {
              const record = recordFor(id, reason ? { choice: pick, reason } : { choice: pick });
              const facts = deepFreeze({ ...BASE, repo: { ...BASE.repo, layout: { dirs, convex_functions: functions } },
                verification: { ...BASE.verification, agents_md_lines: lines }, delivery: { ...BASE.delivery, record } });
              const kinds = questions({ areas: [area] }, facts).map(q => q.kind);
              const want = contractDrift(pick, dirs, functions, lines);
              assert.equal(kinds.includes('drift'), want, JSON.stringify({ pick, reason, dirs, functions, lines }));
              cases++;
            }
  }
  assert.ok(cases >= 10000, `only ${cases} cases`);
});

// 0.63.0, from the help text: a shape other than app leaves the app areas it has no use for silent until the files show
// one of them or the record names it. The quiet sets, written out here rather than read from lib/scan.mjs.
const APP = ['backend', 'data', 'database', 'system_of_record', 'business_logic', 'auth', 'email'];
const SHAPE_REF = {
  app: [], 'static-site': APP, docs: [...APP, 'boundaries', 'data_shape', 'errors'],
  'library-plugin': [...APP, 'web_ui', 'hosting', 'environments', 'observability', 'pre_prod_gates'], 'cli-ops': [...APP, 'web_ui', 'hosting'],
};

test('shape: every shape, area shape, detection and record matches the reference, and quiet is only silence', () => {
  let cases = 0;
  for (const [shape, quietAreas] of Object.entries(SHAPE_REF))
    for (const profile of PROFILES)
      for (const multi of [false, true])
        for (const optional of [false, true]) {
          const area = areaFor(profile, { multi, optional, stateA: 'default' });
          for (const detected of subsets(signals(profile)))
            for (const { yaml } of RECORDS(profile.A[0], profile.B[0])) {
              const base = factsFor(profile, detected, false, recordFor(profile.id, yaml));
              const facts = deepFreeze({ ...base, repo: { ...base.repo, shape: { value: shape, source: 'recorded' } } });
              const raised = questions({ areas: [area] }, facts);
              const shapeQuiet = quietAreas.includes(profile.id);
              assert.deepEqual(actual(raised, area), reference(area, detected, false, yaml, shapeQuiet),
                JSON.stringify({ shape, profile: profile.id, multi, optional, detected, yaml }));
              // Quiet is silence, never a verdict: a shape changes nothing once the files or the record speak.
              if (detected.length || yaml !== null) {
                const app = questions({ areas: [area] }, deepFreeze({ ...base, repo: { ...base.repo, shape: { value: 'app', source: 'default' } } }));
                assert.deepEqual(actual(raised, area), actual(app, area), 'a shape only quiets an area with no evidence and no record');
              }
              cases++;
            }
        }
  assert.ok(cases >= 5000, `only ${cases} cases`);
});

// 0.63.0, from the help text: a shift with applies_to: python wakes only a Python repo (Python declared by a manifest, a
// script block or uv.lock, or .py files with no JS toolchain), and one with settled_by sleeps once the lockfile's
// resolved versions, else every declared spec's floor, hold that version. Either way the stamp is untouched.
const PYTHONS = {
  none: { present: false, declared: false, uv_lock: false },
  declared: { present: true, declared: true, uv_lock: false },
  uvlock: { present: true, declared: false, uv_lock: true },
  'files, no JS': { present: true, declared: false, uv_lock: false },
  'files beside JS': { present: true, declared: false, uv_lock: false, js: true },
};
const VERSIONS = {
  none: {}, 'declared ^1.48.0': { declared: ['^1.48.0'], resolved: [] }, 'declared ^1.22.0': { declared: ['^1.22.0'], resolved: [] },
  'declared latest': { declared: ['latest'], resolved: [] }, 'locked 1.50.1': { declared: ['^1.22.0'], resolved: ['1.50.1'] },
  'locked 1.40.0 under ^1.48.0': { declared: ['^1.48.0'], resolved: ['1.40.0'] }, 'locked 1.49.0 and 1.47.0': { declared: ['^1.0.0'], resolved: ['1.47.0', '1.49.0'] },
  'declared prerelease': { declared: ['1.48.0-rc.1'], resolved: [] },
  // Per project: each project is settled on its own evidence, and every one must be.
  'two projects, both settled': { declared: ['^1.22.0', '^1.49.0'], resolved: ['1.50.0'],
    projects: [{ where: '.', declared: ['^1.22.0'], resolved: ['1.50.0'] }, { where: 'apps/x', declared: ['^1.49.0'], resolved: [] }] },
  'two projects, one behind': { declared: ['^1.22.0'], resolved: ['1.50.0'],
    projects: [{ where: '.', declared: ['^1.22.0'], resolved: ['1.50.0'] }, { where: 'apps/x', declared: ['^1.22.0'], resolved: [] }] },
  'one project, nothing readable': { declared: ['latest'], resolved: [], projects: [{ where: '.', declared: ['latest'], resolved: [] }] },
};
const pythonRepoRef = py => py.declared || py.uv_lock || (py.present && !py.js);
const settledRef = v => {
  const floor = spec => /^[\^~]?(\d+)\.(\d+)\.(\d+)$/.exec(spec);
  const ok = text => { const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(text); return Boolean(m) && (Number(m[1]) > 1 || (Number(m[1]) === 1 && Number(m[2]) >= 48)); };
  if (!v.declared) return false;
  if (v.projects) return v.projects.every(project => settledRef(project));
  if (v.resolved.length) return v.resolved.every(ok);
  return v.declared.every(spec => floor(spec) && ok(spec.replace(/^[\^~]/, '')));
};

test('shift scope: applies_to and settled_by wake exactly the repos the reference says, and never touch drift or stamps', () => {
  const SCOPES = [{}, { applies_to: 'python' }, { settled_by: { package: 'convex', at_least: '1.48.0' } },
    { applies_to: 'python', settled_by: { package: 'convex', at_least: '1.48.0' } }];
  let cases = 0;
  const profile = PROFILES.find(p => p.id === 'auth');
  for (const scope of SCOPES)
    for (const wakes of [undefined, [OUTSIDE], [profile.A[0]]])
      for (const [pyName, py] of Object.entries(PYTHONS))
        for (const [vName, versions] of Object.entries(VERSIONS)) {
          const shift = { release: '0.50.0', note: 'n', ...(wakes ? { wakes } : {}), ...scope };
          const area = areaFor(profile, { multi: false, optional: false, stateA: 'default', epoch: 2, shifts: [shift] });
          for (const base of [{ choice: profile.A[0], reason: 'r' }, { choice: OUTSIDE, using: 't', reason: 'r' }, { choice: NA, reason: 'r' }])
            for (const epoch of [undefined, 1, 2]) {
              const yaml = { ...base, ...(epoch === undefined ? {} : { reviewed_epoch: epoch }) };
              const f = factsFor(profile, [], false, recordFor(profile.id, yaml));
              const { js, ...python } = py;
              const facts = deepFreeze({ ...f, stack: { ...f.stack, dependencies: js ? ['zz-js'] : [],
                python: { ...f.stack.python, ...python }, versions: vName === 'none' ? {} : { convex: versions } } });
              const kinds = questions({ areas: [area] }, facts).map(q => q.kind);
              const awake = (epoch ?? 1) < 2 && (wakes ? wakes.includes(base.choice) : base.choice !== NA)
                && (!scope.applies_to || pythonRepoRef(py)) && (!scope.settled_by || vName === 'none' || !settledRef(versions));
              assert.deepEqual(kinds, awake ? ['revisit'] : [], JSON.stringify({ scope, wakes, pyName, vName, yaml }));
              cases++;
            }
        }
  assert.ok(cases >= 2500, `only ${cases} cases`);
});
