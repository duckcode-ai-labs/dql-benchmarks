// Seeded random numbers. Every case is built from its own seed text, so the same
// seed rebuilds the same data on any machine with the same Node major version.
// Generated values are rounded before they are written, which keeps the output
// stable even if a math library differs in the last bit.

/** cyrb128: four 32-bit words from a string. */
export function hashSeed(text) {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4; h2 ^= h1; h3 ^= h1; h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

/** sfc32 generator seeded from text, with the draws the recipes need. */
export function createRng(seedText) {
  const seed = String(seedText);
  let [a, b, c, d] = hashSeed(seed);
  const next = () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 15; i++) next();
  let spare = null;
  const rng = {
    seed,
    uniform: next,
    between: (lo, hi) => lo + (hi - lo) * next(),
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (list) => list[Math.floor(next() * list.length)],
    chance: (p) => next() < p,
    /** Standard normal (Box-Muller). */
    normal() {
      if (spare !== null) { const value = spare; spare = null; return value; }
      let u = 0;
      while (u === 0) u = next();
      const v = next();
      const r = Math.sqrt(-2 * Math.log(u));
      spare = r * Math.sin(2 * Math.PI * v);
      return r * Math.cos(2 * Math.PI * v);
    },
    /** A standard normal draw cut at ±limit, redrawn until it falls inside. */
    truncatedNormal(limit) {
      for (;;) { const z = rng.normal(); if (Math.abs(z) <= limit) return z; }
    },
    /** A multiplier with mean 1 and log-scale spread sd. */
    lognormal: (sd) => Math.exp(sd * rng.normal() - (sd * sd) / 2),
    shuffle(list) {
      const out = [...list];
      for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
      return out;
    },
    /** An independent stream for one part of a recipe. */
    child: (label) => createRng(`${seed}/${label}`),
  };
  return rng;
}

export const round2 = (value) => Math.round(value * 100) / 100;
