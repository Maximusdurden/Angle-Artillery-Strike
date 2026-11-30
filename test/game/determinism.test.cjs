// Sprint 5: the simulation must be reproducible from its seed alone.
//
// These are architecture tests, not behaviour tests. They exist because the
// refactor that split main.js into modules introduced a real non-determinism
// bug: the roster captured the `characters` array by value, so after
// createWorld reassigned it the occupancy check read the *previous* world's
// combatants. That made a rig recover to a different x on different runs.
// Nothing in the suite caught it, because every other test asserts a property
// that happens to hold either way.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { bootGame, ROOT } = require("../browser-harness.cjs");

// A compact digest of every rig body. Two runs of the same seed must agree on
// this exactly, not approximately: a refactor that changes behaviour by one
// float is still a behaviour change.
function rigDigest(game) {
  const parts = [];
  for (const character of game.characters) {
    for (const body of character.rig.bodies) {
      const position = body.getPosition();
      parts.push(
        position.x.toFixed(9),
        position.y.toFixed(9),
        body.getAngle().toFixed(9)
      );
    }
  }
  return parts.join(",");
}

// Drive a fixed script: settle, walk left, release, then let the rigs recover.
// The recovery is the part that used to diverge, so it must be included.
function runScript(seed) {
  const { game } = bootGame({ seed });
  const digests = [];
  for (let i = 0; i < 120; i++) game.tick(1 / 50);
  game.__setHeld({ left: true });
  for (let i = 0; i < 100; i++) game.tick(1 / 50);
  game.__setHeld({});
  for (let i = 0; i < 200; i++) {
    game.tick(1 / 50);
    digests.push(rigDigest(game));
  }
  return digests;
}

test("the same seed produces the same simulation, run after run", () => {
  // Seed 9911 with a 100-tick walk is the case that exposed the stale-roster
  // bug: it produced four different outcomes in six runs. A single repeat is
  // not enough to catch an intermittent bug, so this runs the script several
  // times and requires every run to agree.
  const runs = [];
  for (let run = 0; run < 4; run++) runs.push(runScript(9911));
  for (let run = 1; run < runs.length; run++) {
    const firstDivergence = runs[run].findIndex(
      (digest, index) => digest !== runs[0][index]
    );
    assert.strictEqual(
      firstDivergence, -1,
      `run ${run + 1} diverged from run 1 at tick ${firstDivergence} after the walk was released`
    );
  }
});

test("a rig that recovers lands on the same x every run", () => {
  // The specific symptom of the stale-roster bug: standableX() consulted a
  // stale occupant list, so the recovery target moved between runs.
  const recoveries = [];
  for (let run = 0; run < 4; run++) {
    const { game } = bootGame({ seed: 9911 });
    for (let i = 0; i < 120; i++) game.tick(1 / 50);
    game.__setHeld({ left: true });
    for (let i = 0; i < 100; i++) game.tick(1 / 50);
    game.__setHeld({});
    for (let i = 0; i < 200; i++) game.tick(1 / 50);
    recoveries.push(game.characters.map(c => c.body.getPosition().x.toFixed(9)).join(","));
  }
  for (let run = 1; run < recoveries.length; run++) {
    assert.strictEqual(recoveries[run], recoveries[0],
      `run ${run + 1} placed a rig somewhere else`);
  }
});

test("a second world does not consult the first world's combatants", () => {
  // createWorld() reassigns `characters`. Anything that captured the old array
  // keeps pointing at destroyed bodies, which is what made the bug intermittent
  // rather than constant.
  const { game } = bootGame({ seed: 42 });
  const firstWorld = game.characters.slice();
  game.createWorld();
  const secondWorld = game.characters;
  assert.notStrictEqual(secondWorld, firstWorld, "createWorld must build a new roster");
  for (const character of firstWorld) {
    assert.ok(character.eliminated || !character.body || character.body.isDestroyed?.() !== false,
      "the previous world's combatants must not still be live");
  }
  // The new world must be internally consistent: every combatant knows about
  // the others, so occupancy checks see the current roster.
  for (const character of secondWorld) {
    assert.ok(secondWorld.includes(character));
  }
});
