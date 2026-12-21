// The scan's line parsers under seeded property tests: each is total (any text in, a value out, never a throw), stays
// linear on adversarial input, and agrees with an independent reference: Python's tomllib for the TOML lexer and the
// Cargo [[bin]] check, BIP-173 for Bech32, the SSH wire format for keys, the shell's quoting rules for script
// segments, and the 0.56.1 Gemfile reader for gems. Seeds are fixed, so every run draws the same values.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { internals as p, collectFacts } from '../lib/scan.mjs';
import { memfs } from './support/memfs.mjs';
import { gen, forAll, rng } from './support/property.mjs';

const NOISE = ['a', 'z', '0', ' ', '\t', '\n', '\r', '"', "'", '`', '\\', '#', '[', ']', '{', '}', '(', ')', '$', '=', ';', '&', '|',
  '.', ',', '-', '1', ' ', '\u0000', 'é', '"""', "'''", '$(', '$((', '[[bin]]', '[tool.ty]', 'gem ', '=begin', '=end', 'age1', 'ssh-rsa '];

test('every parser is total: random text never throws and always returns its shape', () => {
  forAll(gen.string(NOISE, 80), text => {
    const line = p.tomlLine(text);
    assert.ok(Array.isArray(line.strings) && typeof line.close === 'boolean');
    const code = p.tomlCode(text);
    // The lexer blanks, never moves: same length, newlines where they were.
    assert.equal(code.length, text.length);
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') assert.equal(code[i], '\n');
    assert.equal(typeof p.tableOrChild(text, 'tool.ty'), 'boolean');
    const value = p.tomlString(text, '', 'k');
    assert.ok(value === null || typeof value === 'string');
    assert.ok(Array.isArray(p.gems(text)));
    assert.equal(typeof p.cargoBin(text), 'boolean');
    const segments = p.shellSegments(text);
    assert.ok(Array.isArray(segments) && segments.every(words => words.length && words.every(word => typeof word.text === 'string')));
    const bech = p.bech32Data(text);
    assert.ok(bech === null || Array.isArray(bech.words));
    assert.equal(typeof p.sshValid(text), 'boolean');
  }, { seed: 1, runs: 1500 });
});

// Each input is about half a megabyte of the worst repetition found for its parser, run in a worker. A linear parser reads
// each in well under a second; a quadratic one needs minutes (gems took 6 s at 128K lines before 0.56.2, so its 512K-line
// input would take about a minute and a half). The worker gets 30 s for all of them, a margin no runner pause or CPU throttle
// comes near, and is stopped at the limit, so a regression fails in 30 s instead of hanging.
const ADVERSARIAL = `
const { parentPort, workerData } = require('node:worker_threads');
import(workerData).then(({ internals: p }) => {
  const N = 1 << 19;
  const cases = [
    ['gems =begin', () => p.gems('=begin\\n'.repeat(N))],
    ['gems =end then CR =begins', () => p.gems('=end' + '\\r=begin'.repeat(N / 7))],
    ['gems blocks', () => p.gems('=begin\\nx\\n=end\\n'.repeat(N / 13))],
    ['gems gem(', () => p.gems('gem(' + '#c\\n'.repeat(N / 3))],
    ['tomlCode quotes', () => p.tomlCode('"""'.repeat(N / 3))],
    ['tomlCode escapes', () => p.tomlCode('"""' + '\\\\'.repeat(N))],
    ['tableOrChild dots', () => p.tableOrChild('[tool.ty' + '.a'.repeat(N / 2), 'tool.ty')],
    ['tomlString', () => p.tomlString('k = "' + ' '.repeat(N), '', 'k')],
    ['cargoBin', () => p.cargoBin('"""'.repeat(N / 3))],
    ['shellSegments $(', () => p.shellSegments('$('.repeat(N / 2))],
    ['shellSegments backticks', () => p.shellSegments('"\\\`'.repeat(N / 2))],
    ['shellSegments arithmetic', () => p.shellSegments('$((' + "'".repeat(N))],
    ['bech32Data', () => p.bech32Data('age1' + 'q'.repeat(N))],
    ['sshValid', () => p.sshValid('ssh-rsa ' + 'A'.repeat(N))],
    ['tomlLine', () => p.tomlLine('"\\\\'.repeat(N / 2))],
  ];
  const times = {};
  for (const [name, run] of cases) { const start = Date.now(); run(); times[name] = Date.now() - start; }
  parentPort.postMessage(times);
});
`;
test('every parser stays linear on adversarial input', async () => {
  const worker = new Worker(ADVERSARIAL, { eval: true, workerData: new URL('../lib/scan.mjs', import.meta.url).href });
  let timer;
  const times = await Promise.race([
    new Promise((resolve, reject) => { worker.once('message', resolve); worker.once('error', reject); }),
    new Promise(resolve => { timer = setTimeout(() => resolve(null), 30000); }),
  ]);
  clearTimeout(timer);
  await worker.terminate();
  assert.ok(times, 'the adversarial inputs took more than 30 s: a parser has gone superlinear');
  assert.equal(Object.keys(times).length, 15);
});

// The 0.56.1 Gemfile reader, kept as the reference for what gems() returns: 0.56.2 only made it linear.
const gemsReference = text => {
  const code = (text ?? '').replace(/^=begin(?=[ \t\f\v\r]|$)[\s\S]*?^=end(?=[ \t\f\v\r]|$)[^\n]*/gm, '');
  return [...new Set([...code.matchAll(/^[ \t]*gem(?:[ \t]+|[ \t]*\((?:\s|#[^\n]*\n)*)['"]([A-Za-z0-9._-]+)['"]/gm)].map(m => m[1].toLowerCase()))].sort();
};
test('gems() returns what the 0.56.1 reader returned, on generated Gemfiles', () => {
  const line = gen.string(['gem ', 'gem(', "'rails'", '"Pg"', "'x-y.z'", '=begin', '=begin ', '=end', '=end\t', '=begin-note', '#', ' ', '\t',
    '\n', ',', "'~> 8.0'", '(', ')', 'source ', '\r\n', '\r', '\u2028', '\u2029', '# note'], 8);
  forAll(gen.lines(line, 14), text => assert.deepEqual(p.gems(text), gemsReference(text)), { seed: 2, runs: 3000 });
});

test('shellSegments: plain words split on separators; quoted separators and names stay text; deep nesting is left unread', () => {
  const word = gen.string(['a', 'b', 'x', '1', '-', '_', '.', '/'], 6);
  const r = rng(3);
  for (let run = 0; run < 400; run++) {
    const segments = Array.from({ length: r.int(1, 4) }, () => Array.from({ length: r.int(1, 4) }, () => word.draw(r) || 'w'));
    const sep = r.pick([';', '&&', '||', '|', '\n', ' & ']);
    const text = segments.map(words => words.join(' ')).join(sep);
    assert.deepEqual(p.shellSegments(text).map(words => words.map(w => w.text)), segments, text);
    // Quoting a whole segment makes it one word, separators and all.
    const quoted = `'${segments.map(words => words.join(' ')).join(sep)}'`;
    assert.deepEqual(p.shellSegments(quoted).map(words => words.map(w => w.text)), [[quoted.slice(1, -1)]]);
  }
  assert.deepEqual(p.shellSegments('$('.repeat(40)), []);
  assert.deepEqual(p.shellSegments('echo "a;b" c').map(w => w.map(x => x.text)), [['echo', 'a;b', 'c']]);
});

// BIP-173, written from the spec: the checksum polymod and the encoder.
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const polymod = values => {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >>> i) & 1) chk ^= GEN[i];
  }
  return chk >>> 0;
};
const expand = hrp => [...[...hrp].map(c => c.charCodeAt(0) >> 5), 0, ...[...hrp].map(c => c.charCodeAt(0) & 31)];
const encode = (hrp, words) => {
  const mod = polymod([...expand(hrp), ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  const checksum = Array.from({ length: 6 }, (_, i) => (mod >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...words, ...checksum].map(w => CHARSET[w]).join('')}`;
};
test('bech32Data decodes every BIP-173 encoding and rejects every single-character change', () => {
  const r = rng(4);
  for (let run = 0; run < 300; run++) {
    const hrp = r.pick(['age', 'age1yubikey', 'age1tag', 'age1se']);
    const words = Array.from({ length: r.int(0, 60) }, () => r.int(0, 31));
    const text = encode(hrp, words);
    assert.deepEqual(p.bech32Data(text), { hrp, words }, text);
    const at = r.int(hrp.length + 1, text.length - 1);
    const swapped = CHARSET[(CHARSET.indexOf(text[at]) + r.int(1, 31)) % 32];
    assert.equal(p.bech32Data(text.slice(0, at) + swapped + text.slice(at + 1)), null);
    assert.equal(p.bech32Data(text.toUpperCase()), null);
  }
});

const blob = fields => Buffer.concat(fields.flatMap(f => { const n = Buffer.alloc(4); n.writeUInt32BE(f.length); return [n, f]; })).toString('base64');
test('sshValid takes exactly well-formed ed25519 and 1024-bit-or-more RSA blobs', () => {
  const r = rng(5);
  const bytes = n => Buffer.from(Array.from({ length: n }, () => r.int(0, 255)));
  for (let run = 0; run < 200; run++) {
    const key = bytes(32);
    assert.equal(p.sshValid(`ssh-ed25519 ${blob([Buffer.from('ssh-ed25519'), key])} c@example.test`), true);
    assert.equal(p.sshValid(`ssh-ed25519 ${blob([Buffer.from('ssh-ed25519'), key.subarray(0, 31)])}`), false);
    assert.equal(p.sshValid(`ssh-rsa ${blob([Buffer.from('ssh-ed25519'), key])}`), false);
    const bits = r.int(1000, 1100);
    const modulus = Buffer.concat([Buffer.from([0]), bytes(Math.ceil(bits / 8))]);
    modulus[1] = (modulus[1] | 0x80) >> ((8 - (bits % 8 || 8)));
    const e = Buffer.from([1, 0, 1]);
    const exact = modulus.subarray(1).length * 8 - Math.clz32(modulus[1]) + 24;
    assert.equal(p.sshValid(`ssh-rsa ${blob([Buffer.from('ssh-rsa'), e, modulus])}`), exact >= 1024, `${exact} bits`);
    // A trailing byte, a cut blob or a negative mpint is refused.
    assert.equal(p.sshValid(`ssh-rsa ${Buffer.concat([Buffer.from(blob([Buffer.from('ssh-rsa'), e, modulus]), 'base64'), Buffer.from([0])]).toString('base64')}`), false);
    assert.equal(p.sshValid(`ssh-rsa ${Buffer.from(blob([Buffer.from('ssh-rsa'), e, modulus]), 'base64').subarray(0, 40).toString('base64')}`), false);
    assert.equal(p.sshValid(`ssh-rsa ${blob([Buffer.from('ssh-rsa'), Buffer.from([0x81]), modulus])}`), false);
  }
});

// Valid TOML fragments, each harmless on its own, many hiding a header-like line in a string or comment.
const FRAGMENTS = [
  k => `${k} = "plain"`,
  k => `${k} = "has # hash and [tool.ty]"`,
  k => `${k} = 'lit # [tool.ty]'`,
  k => `${k} = "esc \\" quote [[bin]]"`,
  k => `${k} = """\n[tool.ty]\n[[bin]]\n"""`,
  k => `${k} = """\n\\"""\n[tool.ty]\n"""`,
  k => `${k} = '''\n# """\n[tool.ty]\n'''`,
  k => `${k} = """a""""`,
  k => `${k} = """a"""""`,
  k => `${k} = '''a'''''`,
  k => `${k} = """\\\n  [tool.ty]"""`,
  k => `${k} = { a = "[tool.ty]" }`,
  k => `${k} = [\n  "x",\n  # [tool.ty]\n  "[[bin]]",\n]`,
  () => '# [tool.ty]',
  () => '# """',
  () => "# '''",
  () => '',
  () => '[tool.ty]',
  () => '[ tool.ty ]',
  () => '[tool.ty.environment]',
  () => '[[tool.ty.overrides]]',
  () => '[tool.tyx]',
  () => '[tool.other]',
  () => '[tool]',
  () => '[[bin]]',
  () => '[[ bin ]]',
  () => '[["bin"]]',
  () => "[['bin']]",
  () => '[[bin]] # a target',
  () => '[bin2]',
  () => '[package]',
  () => '[tool.pytest.ini_options]',
  () => '[ tool.pytest.ini_options ] # pytest',
  k => `${k} = '''\n[tool.pytest.ini_options]\n'''`,
  () => 'baseline = "ty-baseline.json"',
  () => "baseline = 'other.json' # kept",
  k => `${k} = """\nbaseline = "masked.json"\n"""`,
];
const python = spawnSync('python3', ['-I', '-c', 'import tomllib'], { encoding: 'utf8' });
test('tableOrChild, tomlTable, tomlString and cargoBin agree with Python tomllib on generated TOML', { skip: python.status !== 0 && 'python3 with tomllib is not installed' }, () => {
  const r = rng(6);
  const docs = Array.from({ length: 1500 }, () => {
    let n = 0;
    return Array.from({ length: r.int(1, 7) }, () => r.pick(FRAGMENTS)(`k${n++}`)).join('\n');
  });
  const script = [
    'import json, sys, tomllib',
    'out = []',
    'for doc in json.load(sys.stdin):',
    '    try:',
    '        d = tomllib.loads(doc)',
    '    except tomllib.TOMLDecodeError:',
    '        out.append(None); continue',
    '    ty = isinstance(d.get("tool"), dict) and "ty" in d["tool"]',
    '    tool = d.get("tool") if isinstance(d.get("tool"), dict) else {}',
    '    pytest = isinstance(tool.get("pytest"), dict) and "ini_options" in tool["pytest"]',
    '    ty_table = tool.get("ty") if isinstance(tool.get("ty"), dict) else {}',
    '    base = ty_table.get("baseline") if isinstance(ty_table.get("baseline"), str) else None',
    '    out.append({"ty": ty, "bin": isinstance(d.get("bin"), list), "pytest": pytest, "baseline": base})',
    'print(json.dumps(out))',
  ].join('\n');
  const result = spawnSync('python3', ['-I', '-c', script], { input: JSON.stringify(docs), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const truth = JSON.parse(result.stdout);
  let valid = 0;
  truth.forEach((t, i) => {
    if (!t) return;
    valid++;
    assert.equal(p.tableOrChild(docs[i], 'tool.ty'), t.ty, `tool.ty in ${JSON.stringify(docs[i])}`);
    assert.equal(p.cargoBin(docs[i]), t.bin, `[[bin]] in ${JSON.stringify(docs[i])}`);
    assert.equal(p.tomlTable(docs[i], 'tool.pytest.ini_options'), t.pytest, `pytest in ${JSON.stringify(docs[i])}`);
    assert.equal(p.tomlString(docs[i], 'tool.ty', 'baseline'), t.baseline, `baseline in ${JSON.stringify(docs[i])}`);
  });
  assert.ok(valid > 500, `only ${valid} valid documents`);
});

test('the e2e runner counts only a registry e2e package beside its own config, on generated manifests', () => {
  const r = rng(7);
  const SPECS = [['^1.2.0', true], ['latest', true], ['npm:e2e@^1', true], ['npm:other@1', false], ['file:../e2e', false],
    ['github:o/e2e', false], ['./e2e.tgz', false], ['https://e2e.example/e2e.tgz', false], ['workspace:*', false], ['~/e2e', false]];
  for (let run = 0; run < 150; run++) {
    const [spec, registry] = r.pick(SPECS);
    const where = r.pick(['dependencies', 'devDependencies', null]);
    const config = r.pick(['e2e.config.ts', 'e2e.ci.config.mjs', 'e2e.config.json', null]);
    const spec2 = { '/r/package.json': JSON.stringify(where ? { [where]: { e2e: spec } } : {}) };
    if (config) spec2[`/r/${config}`] = 'export default {}\n';
    const runner = collectFacts('/r', memfs(spec2)).verification.e2e_runner;
    const want = Boolean(where && registry && config && config !== 'e2e.config.json');
    assert.equal(runner.includes('e2e'), want, JSON.stringify({ spec, where, config, runner }));
  }
});

// 0.63.0: the version readers a shift's settled_by trusts. atLeast agrees with SemVer precedence on release versions
// (a prerelease below its release), specFloor reads every lower-bound spelling as the version it names and gives up on
// anything it cannot bound, and the lockfile readers return exactly the versions each format resolves.
const version = { draw: r => `${r.int(0, 3)}.${r.int(0, 60)}.${r.int(0, 12)}${r.next() < 0.2 ? `-rc.${r.int(0, 3)}` : ''}`, *shrink() {} };
const pair = { draw: r => [version.draw(r), version.draw(r)], *shrink() {} };
const parts = v => { const [core, pre] = v.split('-'); return [...core.split('.').map(Number), pre ?? null]; };
const refAtLeast = (a, b) => {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  if (x[3] === null) return true;
  if (y[3] === null) return false;
  return x[3] === y[3] ? true : null;
};

test('atLeast follows SemVer precedence, and is total on any text', () => {
  forAll(pair, ([a, b]) => {
    assert.equal(p.atLeast(a, b), refAtLeast(a, b), `${a} >= ${b}`);
    assert.equal(p.atLeast(a, a), true);
    if (p.atLeast(a, b) === false) assert.equal(p.atLeast(b, a), true, 'antisymmetric');
  }, { seed: 63, runs: 3000 });
  forAll(gen.string(NOISE, 20), text => {
    const got = p.atLeast(text, '1.48.0');
    assert.ok(got === null || typeof got === 'boolean');
  }, { seed: 64, runs: 1000 });
  for (const leading of ['01.2.3', '1.02.3', '1.2.03']) assert.equal(p.atLeast(leading, '1.0.0'), null, leading);
  // Fixed answers, written from the SemVer 2.0.0 precedence rules rather than the code: numbers compare as numbers, a
  // prerelease sits below its release, build metadata is ignored, and two different prereleases of one release are
  // unknown (null) by this reader's contract, so neither settles a threshold.
  for (const [a, b, want] of [['1.10.0', '1.9.0', true], ['2.0.0', '10.0.0', false], ['1.48.0', '1.48.0', true], ['v1.48.0', '1.48.0', true],
    ['1.48.0+build.7', '1.48.0', true], ['1.48.0', '1.48.0-rc.1', true], ['1.48.0-rc.1', '1.48.0', false], ['1.48.0-rc.1', '1.48.0-rc.1', true],
    ['1.0.0-alpha', '1.0.0-beta', null], ['1.0.0-beta', '1.0.0-alpha', null], ['1.0.0-rc.2', '1.0.0-rc.10', null], ['1.49.0-rc.1', '1.48.0', true],
    ['1.47.9', '1.48.0-rc.1', false], ['1.48', '1.48.0', null], ['', '1.0.0', null]])
    assert.equal(p.atLeast(a, b), want, `${a} >= ${b}`);
  forAll(pair, ([a, b]) => {
    const [x, y] = [`${a.split('-')[0]}-alpha.1`, `${a.split('-')[0]}-beta.2`];
    assert.equal(p.atLeast(x, y), null, 'two prereleases of one release');
    assert.equal(p.atLeast(b.split('-')[0], `${b.split('-')[0]}-rc.0`), true);
  }, { seed: 69, runs: 500 });
});

test('specFloor reads each lower-bound spelling as its version and never guesses past one', () => {
  forAll(pair, ([a, b]) => {
    for (const op of ['', '^', '~', '>=', '=', 'v', '>= ']) assert.equal(p.specFloor('pkg', `${op}${a}`), a, `${op}${a}`);
    assert.equal(p.specFloor('pkg', `npm:pkg@^${a}`), a);
    assert.equal(p.specFloor('pkg', `npm:other@^${a}`), null, 'an alias to another package');
    assert.equal(p.specFloor('pkg', `>=${a} <${b}`), a);
    assert.equal(p.specFloor('pkg', `<${b} >=${a}`), a, 'order does not matter');
    // Two lower bounds: the higher one holds.
    const higher = refAtLeast(a, b) === false ? b : refAtLeast(a, b) === true ? a : null;
    if (higher) assert.equal(p.specFloor('pkg', `>=${a} >=${b}`), higher);
    assert.equal(p.specFloor('pkg', `^${a} || ^${b}`), null);
    assert.equal(p.specFloor('pkg', `>${a}`), null, 'an exclusive bound is not read as one');
    assert.equal(p.specFloor('pkg', `${a} - ${b}`), a, 'a hyphen range');
  }, { seed: 65, runs: 1500 });
  for (const spec of ['latest', '*', '', 'workspace:^', 'file:../x', 'github:o/r', 'https://x.example/p.tgz', '<2.0.0'])
    assert.equal(p.specFloor('pkg', spec), null, spec);
  assert.equal(p.specFloor('pkg', '1.x'), '1.0.0');
  assert.equal(p.specFloor('pkg', '^1.48'), '1.48.0');
  forAll(gen.string(['^', '~', '>', '<', '=', ' ', '|', '1', '.', '4', '8', 'x', '-', 'a', 'npm:', '@'], 16), text => {
    const floor = p.specFloor('pkg', text);
    // A floor is always a version atLeast can compare, at or above 0.0.0 (or a prerelease of one).
    assert.ok(floor === null || /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(floor), String(floor));
  }, { seed: 66, runs: 2000 });
});

test('the lockfile readers return exactly the versions each format resolves, beside other packages', () => {
  const versions = { draw: r => [...new Set(Array.from({ length: r.int(1, 3) }, () => version.draw(r)))], *shrink() {} };
  forAll(versions, list => {
    const want = [...list].sort();
    const pkg = JSON.stringify({ name: 'app', dependencies: { convex: '*', 'convex-helpers': '*' } });
    const formats = {
      'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: Object.fromEntries([['', {}], ['node_modules/convex-helpers', { version: '9.9.9' }],
        ...list.map((v, i) => [i ? `node_modules/x${i}/node_modules/convex` : 'node_modules/convex', { version: v }])]) }),
      'bun.lock': `{\n  "packages": {\n    "convex-helpers": ["convex-helpers@9.9.9", "", {}],\n${list.map((v, i) => `    "${i ? `x${i}/` : ''}convex": ["convex@${v}", "", {}, "sha512-x"],`).join('\n')}\n  }\n}\n`,
      'pnpm-lock.yaml': `lockfileVersion: '9.0'\npackages:\n  convex-helpers@9.9.9:\n    resolution: {}\n${list.map(v => `  convex@${v}:\n    resolution: {}\n`).join('')}snapshots:\n${list.map(v => `  convex@${v}(react@19.0.0):\n    dependencies: {}\n`).join('')}`,
      'yarn.lock': `"convex-helpers@^9.0.0":\n  version "9.9.9"\n\n${list.map((v, i) => `"convex@^${i}.0.0", convex@~${i}:\n  version "${v}"\n  resolved "https://registry.example/convex-${v}.tgz"\n`).join('\n')}`,
    };
    for (const [file, text] of Object.entries(formats)) {
      const facts = collectFacts('/r', memfs({ '/r/package.json': pkg, [`/r/${file}`]: text }));
      assert.deepEqual(facts.stack.versions.convex.resolved, want, file);
    }
  }, { seed: 67, runs: 300 });
});

test('pep723 reads a closed script block and nothing else, on any text', () => {
  // No carriage return: the reference splits on \n alone, while pep723 also reads \r\n line ends (checked below).
  const noise = gen.string(NOISE.filter(piece => piece !== '\r'), 12);
  assert.equal(p.pep723('# /// script\r\n# dependencies = []\r\n# ///\r\n'), 'dependencies = []');
  forAll(gen.lines(gen.oneOf(noise, gen.constant('# /// script'), gen.constant('# ///'), gen.constant('# dependencies = ["a"]'), gen.constant('#'))), text => {
    const block = p.pep723(text);
    if (block === null) return;
    const lines = text.split('\n');
    const start = lines.indexOf('# /// script');
    assert.ok(start >= 0);
    const end = lines.indexOf('# ///', start + 1);
    assert.ok(end > start, 'a block needs its closing line');
    assert.equal(block, lines.slice(start + 1, end).map(line => line.slice(2)).join('\n'));
  }, { seed: 68, runs: 2000 });
  // Recognition: a block built from known parts (noise before, comment lines inside, the closing line, noise after) is
  // always found, and its body is exactly the lines put in, without their "# " prefix.
  const before = gen.lines(gen.oneOf(noise, gen.constant('print(1)'), gen.constant('# a comment')));
  const inside = gen.lines(gen.oneOf(gen.constant('# dependencies = ["a"]'), gen.constant('#'), gen.constant('# requires-python = ">=3.12"'), gen.constant('# x = 1')));
  forAll({ draw: r => [before.draw(r), inside.draw(r), before.draw(r)], *shrink() {} }, ([head, body, tail]) => {
    const headLines = head.split('\n').filter(line => !/^# \/\/\/ script\s*$/.test(line));
    const bodyLines = body ? body.split('\n') : [];
    const text = [...headLines, '# /// script', ...bodyLines, '# ///', ...tail.split('\n')].join('\n');
    assert.equal(p.pep723(text), bodyLines.map(line => line.slice(2)).join('\n'), text);
  }, { seed: 70, runs: 1500 });
});
