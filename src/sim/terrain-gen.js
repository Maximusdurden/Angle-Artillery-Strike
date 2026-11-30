(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SimTerrain = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Terrain *generation* and spawn placement. The destructible mask itself lives
  // in src/terrain.js, which owns the physics fixtures; this module only decides
  // what the ground looks like before anything is carved.

  const TERRAIN_SAMPLES = 121;
  const MIN_HEIGHT = 2.2;
  const MAX_HEIGHT = 5.2;
  const BASE_HEIGHT = 3.55;

  // A smoothed random height profile. The noise is a leaky integrator so
  // consecutive samples stay correlated and the result reads as hills rather
  // than static, then a 1-4-6-4-1 kernel removes the remaining jitter without
  // flattening the larger shapes.
  function generateProfile(random, samples = TERRAIN_SAMPLES) {
    const profile = [];
    let noise = 0;
    for (let i = 0; i < samples; i++) {
      noise = noise * 0.72 + (random() - 0.5) * 0.62;
      const x = i / (samples - 1);
      const broad = Math.sin(x * Math.PI * 2.1 + 0.4) * 0.78;
      const ridge = Math.sin(x * Math.PI * 4.7 + 1.7) * 0.28;
      profile.push(Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, BASE_HEIGHT + broad + ridge + noise)));
    }

    const source = profile.slice();
    const weights = [1, 4, 6, 4, 1];
    for (let i = 0; i < samples; i++) {
      let total = 0;
      let weightTotal = 0;
      for (let offset = -2; offset <= 2; offset++) {
        const sampleIndex = Math.max(0, Math.min(samples - 1, i + offset));
        const weight = weights[offset + 2];
        total += source[sampleIndex] * weight;
        weightTotal += weight;
      }
      profile[i] = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, total / weightTotal));
    }
    return profile;
  }

  // Spawn positions spread across a band, rejecting steep ground and keeping a
  // minimum separation. Falls back to a uniform sweep when rejection sampling
  // cannot place everyone, so a bad seed still produces a playable match.
  function teamPositions(random, minX, maxX, count, terrainAngleAt, options = {}) {
    const maxSlope = options.maxSlope ?? 35 * Math.PI / 180;
    const minSeparation = options.minSeparation ?? 1.35;
    const attempts = options.attempts ?? 700;
    const safeSlope = x => Math.abs(terrainAngleAt(x)) <= maxSlope;
    const positions = [];
    let tries = 0;
    while (positions.length < count && tries++ < attempts) {
      const candidate = minX + random() * (maxX - minX);
      if (safeSlope(candidate) && positions.every(x => Math.abs(x - candidate) >= minSeparation)) {
        positions.push(candidate);
      }
    }
    if (positions.length < count) {
      const candidates = Array.from({ length: 161 }, (_, index) =>
        minX + (index + 0.5) / 161 * (maxX - minX)
      ).filter(safeSlope);
      for (const candidate of shuffle(candidates, random)) {
        if (positions.length >= count) break;
        if (positions.every(x => Math.abs(x - candidate) >= minSeparation)) positions.push(candidate);
      }
    }
    return shuffle(positions, random);
  }

  function shuffle(values, random) {
    const result = values.slice();
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  return { TERRAIN_SAMPLES, generateProfile, teamPositions };
});
