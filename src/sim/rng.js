(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SimRng = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // The only randomness the simulation is allowed to use. Everything that
  // affects the world — terrain, spawn positions, turn order — draws from a
  // seeded stream, so a seed fully determines a match. Math.random() is banned
  // in src/sim and src/game and a test enforces it.
  function mulberry32(value) {
    let state = value >>> 0;
    return function () {
      let t = state += 0x6D2B79F5;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  // A seed for a fresh match. This is the one place allowed to be unpredictable,
  // because it is choosing which deterministic match to play, not simulating one.
  function randomSeed() {
    return Math.floor(Math.random() * 0x7fffffff) || 1;
  }

  // Fisher-Yates over a copy. Takes the stream explicitly so callers cannot
  // accidentally reach for a global one.
  function shuffle(values, random) {
    const result = values.slice();
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  return { mulberry32, randomSeed, shuffle };
});
