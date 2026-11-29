(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.Effects = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Cartoon damage. Nothing upsetting is drawn anywhere in this game at any
  // difficulty — that is a design constraint, not a setting. What a hit produces
  // instead is a puff of dust and a wobble, which is what makes a hit read as a
  // hit to a six-year-old without being upsetting.
  const PUFF_SECONDS = 0.55;
  const WOBBLE_SECONDS = 0.7;
  const WOBBLE_AMPLITUDE = 0.16;

  function create() {
    const puffs = [];
    const wobbles = new Map();
    let clock = 0;
    let serial = 0;

    // A puff is a handful of circles thrown outward from the impact point. The
    // spread is derived from a counter rather than Math.random so a replay of
    // the same shot looks the same.
    function puff(x, y, options = {}) {
      const count = options.count ?? 7;
      const radius = options.radius ?? 0.42;
      const seed = ++serial;
      const motes = [];
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2 + seed * 0.7;
        const speed = radius * (0.55 + ((seed * (i + 3)) % 7) / 12);
        motes.push({
          dx: Math.cos(angle) * speed,
          dy: Math.sin(angle) * speed * 0.75 + 0.18,
          size: radius * (0.34 + ((seed + i) % 5) / 14)
        });
      }
      puffs.push({ x, y, motes, age: 0, life: PUFF_SECONDS });
      return puffs[puffs.length - 1];
    }

    function wobble(character) {
      if (!character) return;
      wobbles.set(character, { age: 0, life: WOBBLE_SECONDS });
    }

    function update(dt) {
      clock += dt;
      for (let i = puffs.length - 1; i >= 0; i--) {
        puffs[i].age += dt;
        if (puffs[i].age >= puffs[i].life) puffs.splice(i, 1);
      }
      for (const [character, state] of wobbles) {
        state.age += dt;
        if (state.age >= state.life) wobbles.delete(character);
      }
    }

    // Screen-space rotation applied to a combatant's whole figure. A wobble is
    // a damped cosine, so it starts at full amplitude the instant the hit lands
    // and settles to nothing. A sine would start at zero, which means the frame
    // the player is looking at — the impact — shows no wobble at all.
    function wobbleAngle(character) {
      const state = wobbles.get(character);
      if (!state) return 0;
      const progress = state.age / state.life;
      const decay = 1 - progress;
      return Math.cos(progress * Math.PI * 6) * WOBBLE_AMPLITUDE * decay * decay;
    }

    function draw(context, worldToScreen, scale) {
      for (const puff of puffs) {
        const progress = puff.age / puff.life;
        const alpha = Math.max(0, 1 - progress);
        const spread = 1 + progress * 1.6;
        context.save();
        context.globalAlpha = alpha;
        context.fillStyle = "#fff6e0";
        for (const mote of puff.motes) {
          const point = worldToScreen(
            puff.x + mote.dx * spread,
            puff.y + mote.dy * spread
          );
          context.beginPath();
          context.arc(point.x, point.y, Math.max(1.5, mote.size * scale * (1 - progress * 0.4)), 0, Math.PI * 2);
          context.fill();
        }
        context.restore();
      }
    }

    return {
      puff, wobble, update, draw, wobbleAngle,
      get puffs() { return puffs; },
      get clock() { return clock; },
      clear() { puffs.length = 0; wobbles.clear(); }
    };
  }

  return { create, PUFF_SECONDS, WOBBLE_SECONDS };
});
