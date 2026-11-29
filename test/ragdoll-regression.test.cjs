"use strict";

// Regression tests for the four defects the Sprint 2 audit reproduced. Each one
// failed against the pre-fix code, and each is written so that reverting the fix
// makes it fail again.

const test = require("node:test");
const assert = require("node:assert/strict");
const { bootGame } = require("./browser-harness.cjs");

test("character.body follows the live rig across a rebuild instead of freezing", () => {
  const { game } = bootGame({ seed: 7 });

  for (const character of game.characters) {
    const accessor = Object.getOwnPropertyDescriptor(character, "body");
    assert.ok(accessor.get, "body must be an accessor, not a copied value");
    assert.equal(character.body, character.rig.hull);
  }

  // A rebuild destroys the hull and creates a new one. The old code copied the
  // first hull into a plain value, so body stayed behind as a ghost.
  const victim = game.characters[0];
  const originalHull = victim.body;
  victim.applyBlast(victim.rig.hull.getPosition(), 14, 2.6);
  game.tick(400);

  assert.equal(victim.mode, "standing", "the combatant did not recover");
  assert.notEqual(victim.body, originalHull, "body still points at the destroyed hull");
  assert.equal(victim.body, victim.rig.hull, "body does not track the rebuilt hull");
});

test("a combatant knocked out of the world is eliminated", () => {
  const { game } = bootGame({ seed: 15 });

  // Launch one combatant far below the world floor and let the boundary check
  // run. This is the consumer that a frozen ghost body silently broke.
  const victim = game.characters[0];
  victim.body.setPosition({ x: 4, y: game.worldFloor - 8 });
  game.checkBoundaries();

  assert.equal(victim.eliminated, true, "a combatant below the floor was not eliminated");
});

test("a disabled driver leaves stableTime unset, which this suite must catch", () => {
  // Guard against the specific regression: stableTime only ever being created by
  // main.js's stability loop. The audit found 4 of 8 combatants sitting at NaN
  // because the initial value was missing, which silently disabled canMove().
  // combatant.update() must not depend on an external writer for it.
  const { game } = bootGame({ seed: 3 });
  for (const character of game.characters) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(character, "stableTime"),
      "stableTime is missing from the combatant state, so main.js starts from undefined"
    );
    assert.equal(typeof character.stableTime, "number");
  }
});

test("stableTime accumulates so locomotion can unlock", () => {
  const { game } = bootGame({ seed: 3 });

  for (const character of game.characters) {
    assert.ok(Number.isFinite(character.stableTime),
      `stableTime was ${character.stableTime}, which makes canMove() permanently false`);
  }

  // A grounded, settled combatant must actually accrue stillness. NaN and
  // undefined both silently fail every comparison in canMove().
  game.tick(120);
  const settled = game.characters.filter(character => character.mode === "standing");
  assert.ok(settled.length > 0, "no combatant settled, so this test cannot check accrual");
  for (const character of settled) {
    assert.ok(Number.isFinite(character.stableTime) && character.stableTime > 0,
      `stableTime did not accumulate (${character.stableTime}) for a settled combatant`);
  }
});

test("a corpse does not push a living combatant around", () => {
  const { game } = bootGame({ seed: 11 });

  // In planck two bodies only skip collision when their filter group indices are
  // equal and non-zero; different indices collide as normal. Give every corpse
  // the same index and no living rig may share it, or "a corpse should not shove
  // the living" is silently false.
  const corpse = game.characters[0];
  const living = game.characters[1];
  corpse.kill();

  const groups = set => new Set(
    [...set].flatMap(body => {
      const found = [];
      for (let fixture = body.getFixtureList(); fixture; fixture = fixture.getNext()) {
        found.push(fixture.getFilterGroupIndex());
      }
      return found;
    })
  );

  const corpseGroups = groups(corpse.rig.bodies);
  const livingGroups = groups(living.rig.bodies);
  assert.equal(corpseGroups.size, 1, "a corpse's bodies should share one filter group");
  const corpseGroup = [...corpseGroups][0];
  assert.notEqual(corpseGroup, 0, "group 0 is 'no filtering', which still collides");
  for (const group of livingGroups) {
    assert.notEqual(group, corpseGroup,
      "a living combatant shares the corpse filter group, so they still collide");
  }

  // And the behaviour it exists for: a corpse dropped on a living rig must not
  // displace it.
  const before = living.rig.stanceTargets[0];
  corpse.body.setPosition({ x: living.body.getPosition().x, y: living.body.getPosition().y + 1.2 });
  game.tick(120);
  const offset = Math.abs(living.body.getPosition().x - before);
  assert.ok(offset < 0.6,
    `the corpse displaced the living rig by ${offset.toFixed(2)} units`);
});

test("eight combatants survive 40 seconds of idle across 5 seeds", () => {
  // Measured budget. With the lateral hold in place these five seeds produce 2
  // tipovers in total across 40 combatant-minutes; removing the hold takes it to
  // 12. A per-seed threshold was too loose to catch that, so aggregate instead.
  const TIPOVER_BUDGET = 4;
  let totalTipovers = 0;
  const failures = [];

  for (let seed = 1; seed <= 5; seed++) {
    const { game } = bootGame({ seed });
    const hulls = game.characters.map(character => character.rig.hull);
    const previous = game.characters.map(character => character.mode);

    for (let i = 0; i < 2000; i++) {
      game.tick(1);
      game.characters.forEach((character, index) => {
        if (character.rig.hull !== hulls[index]) {
          hulls[index] = character.rig.hull;
          return;
        }
        if (character.mode === "tumbling" && previous[index] !== "tumbling") totalTipovers++;
        previous[index] = character.mode;
      });
    }

    const notStanding = game.characters.filter(character => character.mode !== "standing");
    if (notStanding.length > 0) {
      failures.push({ seed, modes: notStanding.map(character => character.mode) });
    }
  }

  assert.deepEqual(failures, [],
    `combatants were not on their feet at the end: ${JSON.stringify(failures)}`);
  assert.ok(totalTipovers <= TIPOVER_BUDGET,
    `${totalTipovers} tipovers across 5 seeds exceeds the budget of ${TIPOVER_BUDGET}`);
});

test("idle combatants do not teleport", () => {
  const { game } = bootGame({ seed: 4 });
  const previous = game.characters.map(character => character.rig.hull.getPosition().x);
  let worst = 0;

  for (let i = 0; i < 1500; i++) {
    game.tick(1);
    game.characters.forEach((character, index) => {
      const x = character.rig.hull.getPosition().x;
      const jump = Math.abs(x - previous[index]);
      if (jump > worst) worst = jump;
      previous[index] = x;
    });
  }

  assert.ok(worst < 0.3,
    `an idle combatant jumped ${worst.toFixed(2)} units in one tick`);
});

test("a knocked-down combatant recovers and can act again", () => {
  const { game } = bootGame({ seed: 6 });
  const victim = game.characters[2];

  victim.applyBlast(victim.rig.hull.getPosition(), 12, 2.6);
  assert.equal(victim.mode, "tumbling");

  let recovered = false;
  for (let i = 0; i < 500 && !recovered; i++) {
    game.tick(1);
    if (victim.mode === "standing") recovered = true;
  }

  assert.ok(recovered, "the combatant never got back up");
  assert.equal(victim.mode, "standing");
  assert.equal(victim.eliminated, false);
  assert.ok(victim.hasRig, "recovery left the combatant without a rig");
});
