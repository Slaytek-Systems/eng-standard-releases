// Seeded property testing with no dependency: a mulberry32 generator, a few value generators that know how to shrink,
// and forAll, which runs a property on generated values and, on a failure, shrinks it to a small counterexample and
// reports the seed that replays it. Every run is deterministic: the same seed draws the same values.

export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)), pick: list => list[Math.floor(next() * list.length)] };
}

// A generator is { draw(r), shrink(value) }: shrink yields simpler candidates, smallest steps last.
export const gen = {
  // A string of up to max pieces, each piece drawn from the alphabet (a list of characters or tokens).
  string(alphabet, max = 60) {
    return {
      draw: r => Array.from({ length: r.int(0, max) }, () => r.pick(alphabet)).join(''),
      *shrink(text) {
        for (let size = Math.floor(text.length / 2); size >= 1; size = Math.floor(size / 2))
          for (let i = 0; i + size <= text.length; i += size) yield text.slice(0, i) + text.slice(i + size);
      },
    };
  },
  // Lines joined by \n, each line drawn from a generator: shrinks by dropping lines, then shrinking one line.
  lines(line, max = 12) {
    return {
      draw: r => Array.from({ length: r.int(0, max) }, () => line.draw(r)).join('\n'),
      *shrink(text) {
        const parts = text.split('\n');
        for (let i = 0; i < parts.length; i++) yield [...parts.slice(0, i), ...parts.slice(i + 1)].join('\n');
        for (let i = 0; i < parts.length; i++)
          for (const smaller of line.shrink(parts[i])) yield [...parts.slice(0, i), smaller, ...parts.slice(i + 1)].join('\n');
      },
    };
  },
  oneOf(...generators) {
    return { draw: r => r.pick(generators).draw(r), *shrink(value) { for (const g of generators) yield* g.shrink(value); } };
  },
  constant(value) { return { draw: () => value, *shrink() {} }; },
};

// Runs prop on runs values drawn from g. prop throws (an assert) or returns false to fail. A failure shrinks greedily,
// at most 2,000 steps, and throws with the seed, the run and the smallest failing value.
export function forAll(g, prop, { seed = 0x5eed, runs = 200 } = {}) {
  const r = rng(seed);
  const fails = value => {
    try { return prop(value) === false ? new Error('property returned false') : null; } catch (e) { return e; }
  };
  for (let run = 0; run < runs; run++) {
    let value = g.draw(r);
    let error = fails(value);
    if (!error) continue;
    for (let steps = 0, improved = true; improved && steps < 2000;) {
      improved = false;
      for (const candidate of g.shrink(value)) {
        if (++steps >= 2000) break;
        const e = fails(candidate);
        if (e) { value = candidate; error = e; improved = true; break; }
      }
    }
    throw new Error(`property failed (seed ${seed}, run ${run}) on ${JSON.stringify(value)}: ${error.message}`);
  }
}
