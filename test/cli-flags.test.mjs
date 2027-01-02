// The CLI's whole flag space, run in process: every sequence of up to three tokens over eng scan's and eng catalogue's
// alphabets exits 0, or exits 2 with exactly one stderr line and nothing on stdout. Never 1, never a stack trace or an
// uncaught throw; --json output that exits 0 is one JSON document; and every --find match resolves through its full
// <domain>/<area>/<option> lookup. The catalogue is loaded once and frozen, so a command that mutated it would throw.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { main } from '../lib/cli.mjs';
import { loadCatalogue } from '../lib/catalogue.mjs';
import { memfs } from './support/memfs.mjs';
import { FIXTURE, ROOT, HOME } from './support/fixture-repo.mjs';

const deepFreeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
};
const catalogue = deepFreeze(loadCatalogue());
const io = memfs(FIXTURE);

function eng(argv) {
  const out = [], err = [];
  let code;
  try {
    code = main(argv, { cwd: ROOT, home: HOME, now: new Date(2026, 11, 17), out: t => out.push(t), err: t => err.push(t), catalogue, io });
  } catch (e) {
    assert.fail(`eng ${argv.join(' ')} threw: ${e?.stack ?? e}`);
  }
  return { code, out: out.join('\n'), err };
}

const sequences = (alphabet, max) => {
  const all = [[]];
  for (let length = 1; length <= max; length++)
    for (const prefix of all.filter(seq => seq.length === length - 1)) for (const token of alphabet) all.push([...prefix, token]);
  return all;
};

function check(argv) {
  const { code, out, err } = eng(argv);
  const where = `eng ${argv.join(' ')}`;
  assert.ok(code === 0 || code === 2, `${where} exited ${code}`);
  for (const line of err) assert.doesNotMatch(line, /\n|^\s+at |Error:/, `${where}: ${line}`);
  if (code === 2) {
    assert.equal(err.length, 1, `${where}: ${err.length} stderr lines`);
    assert.match(err[0], /^eng: /, where);
    assert.equal(out, '', `${where} printed to stdout on a usage error`);
  } else {
    assert.equal(err.length, 0, `${where}: ${err.join(' | ')}`);
    assert.notEqual(out, '', `${where} printed nothing`);
  }
  const help = argv.some(t => t === '--help' || t === '-h');
  if (code === 0 && argv.includes('--json') && !help) JSON.parse(out);
  return { code, out };
}

test('eng scan: every flag sequence up to three tokens exits 0 or 2 with one stderr line, and --json is JSON', () => {
  const alphabet = ['--context', '--json', '--all-pointers', '--rethink', '--leverage', '--since', '--help', '-h', '--bogus', 'extra', '-'];
  let ok = 0;
  for (const seq of sequences(alphabet, 3)) if (check(['scan', ...seq]).code === 0) ok++;
  assert.ok(ok > 30, `${ok} sequences succeeded`);
});

test('eng catalogue: every flag sequence up to three tokens exits 0 or 2 with one stderr line, and --json is JSON', () => {
  const alphabet = ['--json', '--areas', '--find', 'convex', '--summary', '--all', '--failures', '--guide', '--traps', '--here', 'stack', 'stack/data', 'stack/data/convex', 'stack/data/nope', '--bogus', 'nope', '--help'];
  let ok = 0, usage = 0;
  for (const seq of sequences(alphabet, 3)) (check(['catalogue', ...seq]).code === 0 ? ok++ : usage++);
  assert.ok(ok > 100 && usage > 100, `${ok} ok, ${usage} usage errors`);
});

test('eng with no command, help, an unknown command and --version keep the same contract', () => {
  for (const argv of [[], ['--help'], ['-h'], ['help'], ['help', 'scan'], ['help', 'catalogue'], ['--version'], ['-V']])
    assert.equal(check(argv).code, 0, argv.join(' '));
  for (const argv of [['help', 'nope'], ['nope']]) {
    const { code, out, err } = eng(argv);
    assert.equal(code, 2);
    assert.ok(err.length <= 1 && out.includes('eng scan'), argv.join(' '));
  }
});

test('every --find match resolves through its full <domain>/<area>/<option> lookup', () => {
  for (const query of ['convex', 'postgres', 'ci', 'secret', 'e2e', 'python']) {
    const { code, out } = check(['catalogue', '--find', query, '--json']);
    assert.equal(code, 0);
    const { matches } = JSON.parse(out);
    for (const match of matches) {
      const id = `${match.domain}/${match.area}/${match.id}`;
      const lookup = check(['catalogue', id, '--json']);
      assert.equal(lookup.code, 0, id);
      const found = JSON.parse(lookup.out);
      assert.deepEqual([found.domain, found.area, found.option.id, found.option.state], [match.domain, match.area, match.id, match.state]);
    }
  }
});

// The process wrapper: a reader that closes its end early (`eng catalogue --json | head -1`) never turns exit 0 into an
// uncaught EPIPE and exit 1, nor a usage error's exit 2.
test('a closed stdout or stderr pipe leaves the exit code alone', async () => {
  const bin = fileURLToPath(new URL('../bin/eng.mjs', import.meta.url));
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  for (const [argv, closed, want] of [[['--version'], 'stdout', 0], [['catalogue', '--json'], 'stdout', 0], [['scan', '--bogus'], 'stderr', 2]]) {
    const child = spawn(process.execPath, [bin, ...argv], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    child[closed].destroy();
    child[closed === 'stdout' ? 'stderr' : 'stdout'].resume();
    const code = await new Promise(resolve => child.on('close', resolve));
    assert.equal(code, want, `eng ${argv.join(' ')} with ${closed} closed`);
  }
});
