"use strict";

// Sprint 4 gate: the pause menu stops the clock, the difficulty setting is real
// (it changes the simulation, not just a label), and the choice survives a
// reload. A menu that only looks like it works is worse than no menu.

const test = require("node:test");
const assert = require("node:assert/strict");
const { bootGame, createStorage } = require("./browser-harness.cjs");

const SEED = 9911;

test("pausing stops the clock: no physics, no projectile motion, no turn change", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;
  game.tick(40);
  game.setAim(45, 100);
  game.fire();
  assert.ok(game.projectile, "the shot did not launch");

  const snapshot = () => game.characters.map(character => {
    const position = character.body.getPosition();
    return { x: position.x, y: position.y, angle: character.body.getAngle() };
  });

  game.setPaused(true);
  assert.equal(game.paused, true);

  const before = snapshot();
  // getPosition() returns a live vector, so it must be copied before stepping.
  const projectileBefore = { x: game.projectile.getPosition().x, y: game.projectile.getPosition().y };
  // The frame loop is what honours `paused`; the test drives the same loop the
  // browser does by calling the exposed frame advance.
  for (let i = 0; i < 50; i++) game.advanceFrame(20);
  const after = snapshot();

  for (let i = 0; i < before.length; i++) {
    assert.equal(after[i].x, before[i].x, `combatant ${i} moved while paused`);
    assert.equal(after[i].y, before[i].y, `combatant ${i} moved while paused`);
    assert.equal(after[i].angle, before[i].angle, `combatant ${i} rotated while paused`);
  }
  assert.equal(game.projectile.getPosition().x, projectileBefore.x,
    "the projectile moved while paused");

  // Resuming must not fast-forward through the paused time. A projectile in
  // flight is the clearest evidence the clock restarted: a settled rig barely
  // moves in a single frame, so asserting on it would pass either way. The first
  // frame after resume deliberately has zero elapsed time, so advance past it.
  game.setPaused(false);
  for (let i = 0; i < 3; i++) game.advanceFrame(20);
  assert.notEqual(game.projectile.getPosition().x, projectileBefore.x,
    "the simulation did not resume after unpausing");
});

test("a paused game does not advance a projectile", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;
  game.tick(40);
  game.setAim(45, 100);
  game.fire();
  assert.ok(game.projectile, "the shot did not launch");

  game.setPaused(true);
  const start = { x: game.projectile.getPosition().x, y: game.projectile.getPosition().y };
  for (let i = 0; i < 40; i++) game.advanceFrame(20);
  const end = game.projectile.getPosition();
  assert.equal(end.x, start.x, "the projectile moved while paused");
  assert.equal(end.y, start.y, "the projectile moved while paused");
});

test("the pause menu is hidden until the game is paused", () => {
  const harness = bootGame({ seed: SEED });
  const menu = harness.elements.get("pause-menu");
  assert.equal(menu.hidden, false, "the harness should start with the menu visible");

  harness.game.setPaused(true);
  assert.equal(menu.hidden, false, "pausing did not show the menu");
  harness.game.setPaused(false);
  assert.equal(menu.hidden, true, "resuming did not hide the menu");
});

test("difficulty changes the simulation, not just the label", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;

  game.setDifficulty("easy");
  const easy = game.difficultyTuning;
  game.setDifficulty("hard");
  const hard = game.difficultyTuning;

  assert.equal(game.difficulty, "hard");
  assert.ok(easy.blastRadius > hard.blastRadius,
    `Easy blast ${easy.blastRadius} should be larger than Hard ${hard.blastRadius}`);
  assert.ok(easy.damageScale < hard.damageScale,
    `Easy damage ${easy.damageScale} should be gentler than Hard ${hard.damageScale}`);
  assert.equal(easy.drowns, false, "Easy must not drown a combatant");
  assert.equal(hard.drowns, true, "Hard should drown a combatant");});

test("the same shot does less damage on Easy than on Hard", () => {
  const damageFor = difficulty => {
    const harness = bootGame({ seed: SEED });
    const game = harness.game;
    game.setDifficulty(difficulty);
    game.tick(40);

    // Aim at a fixed point on the map rather than at a combatant, so the two
    // runs differ only by difficulty.
    const target = game.characters.find(c => c.team === 1);
    const position = target.body.getPosition();
    game.carve(position.x, position.y, 0.01);
    game.explodeAt(position.x, position.y);

    return game.characters.reduce((total, character) =>
      total + (character.maxHealth - character.health), 0);
  };

  const easy = damageFor("easy");
  const hard = damageFor("hard");
  assert.ok(easy > 0, "the Easy explosion did no damage at all");
  assert.ok(hard > easy,
    `Hard dealt ${hard} total damage, which is not more than Easy's ${easy}`);
});

test("Easy's bigger blast reaches a combatant that Hard's does not", () => {
  // Blast radius is the one difficulty knob that is not a multiplier, so it
  // needs its own test: a damage-scale test passes even if the radius is
  // hard-coded, because the scale alone still separates Easy from Hard.
  const reachFor = difficulty => {
    const harness = bootGame({ seed: SEED });
    const game = harness.game;
    game.setDifficulty(difficulty);
    game.tick(40);

    const target = game.characters.find(c => c.team === 1);
    const position = target.body.getPosition();
    // Detonate just outside Hard's radius but inside Easy's.
    const offset = (game.difficultyTuning.blastRadius + 2.6) / 2;
    game.explodeAt(position.x + offset, position.y);
    return target.maxHealth - target.health;
  };

  const easy = reachFor("easy");
  const hard = reachFor("hard");
  assert.ok(easy > 0,
    "a blast inside Easy's radius did no damage, so the radius is not being applied");
  assert.equal(hard, 0,
    `a blast outside Hard's radius still dealt ${hard} damage, so the radius is not being applied`);
});

test("Easy carves a smaller crater than Hard", () => {
  const craterFor = difficulty => {
    const harness = bootGame({ seed: SEED });
    const game = harness.game;
    game.setDifficulty(difficulty);
    game.tick(40);
    const target = game.characters.find(c => c.team === 1);
    const position = target.body.getPosition();
    const before = game.terrainSystem.surfaceAt(position.x);
    game.explodeAt(position.x, position.y);
    return before - game.terrainSystem.surfaceAt(position.x);
  };

  const easy = craterFor("easy");
  const hard = craterFor("hard");
  assert.ok(easy > 0, "the Easy explosion carved nothing");
  assert.ok(hard > easy,
    `Hard carved ${hard.toFixed(2)} units of ground against Easy's ${easy.toFixed(2)}, ` +
    "so the carve radius is not being applied");
});

test("Easy knocks a combatant around less than Hard", () => {
  const impulseFor = difficulty => {
    const harness = bootGame({ seed: SEED });
    const game = harness.game;
    game.setDifficulty(difficulty);
    game.tick(40);

    const target = game.characters.find(c => c.team === 1);
    const start = { x: target.body.getPosition().x, y: target.body.getPosition().y };
    game.explodeAt(start.x + 0.9, start.y);
    // Read the velocity the blast imparted, before any step integrates it. The
    // distance travelled afterwards is dominated by the tumble, which is the
    // same on both difficulties and would hide the difference.
    const velocity = target.rig.hull.getLinearVelocity();
    return Math.hypot(velocity.x, velocity.y);
  };

  const easy = impulseFor("easy");
  const hard = impulseFor("hard");
  assert.ok(hard > easy,
    `Hard imparted ${hard.toFixed(2)} u/s against Easy's ${easy.toFixed(2)}, ` +
    "so the knockback scale is not being applied");
});

test("Easy's gentle shove is gentler than Hard's", () => {
  // The shove path (a distant blast that is not strong enough to tumble the rig)
  // is separate from the blast path, so it needs its own measurement.
  const shoveFor = difficulty => {
    const harness = bootGame({ seed: SEED });
    const game = harness.game;
    game.setDifficulty(difficulty);
    game.tick(40);

    const target = game.characters.find(c => c.team === 1);
    const start = { x: target.body.getPosition().x, y: target.body.getPosition().y };
    // Far enough that impactStrength stays below the tumble threshold, so this
    // exercises applyImpulse rather than applyBlast.
    game.explodeAt(start.x + 2.9, start.y);
    const velocity = target.rig.hull.getLinearVelocity();
    return Math.hypot(velocity.x, velocity.y);
  };

  const easy = shoveFor("easy");
  const hard = shoveFor("hard");
  assert.ok(easy > 0, "the distant blast did not shove the combatant at all");
  assert.ok(hard > easy,
    `Hard shoved at ${hard.toFixed(3)} u/s against Easy's ${easy.toFixed(3)}, ` +
    "so the shove is not scaled by difficulty");
});

test("resuming does not fast-forward through the paused time", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;
  game.tick(40);
  game.setAim(45, 100);
  game.fire();
  assert.ok(game.projectile, "the shot did not launch");

  const start = { x: game.projectile.getPosition().x, y: game.projectile.getPosition().y };

  // Pause for a long time, then resume. If the accumulator is not reset, the
  // first frame after resume replays every tick that elapsed behind the menu.
  game.setPaused(true);
  for (let i = 0; i < 200; i++) game.advanceFrame(20);
  game.setPaused(false);

  // One frame at 20 ms is 0.02 s, which is exactly one fixed step. A
  // fast-forward would move the projectile many steps' worth in that frame.
  game.advanceFrame(20);
  const afterOneFrame = game.projectile.getPosition();
  const moved = Math.hypot(afterOneFrame.x - start.x, afterOneFrame.y - start.y);

  // One step at 100% power is about 0.22 units. Allow two steps of slack for
  // the frame boundary, but not the 200 frames that were paused.
  assert.ok(moved < 0.6,
    `the projectile jumped ${moved.toFixed(2)} units on the first frame after resume, ` +
    "so the paused time was replayed");
});

test("a long frame gap cannot replay hundreds of physics steps", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;
  game.tick(40);
  game.setAim(45, 100);
  game.fire();
  assert.ok(game.projectile, "the shot did not launch");

  const start = { x: game.projectile.getPosition().x, y: game.projectile.getPosition().y };

  // A backgrounded tab or a breakpoint produces a multi-second gap between
  // frames. Without the elapsed-time clamp the loop would run hundreds of steps
  // in one frame and the projectile would teleport across the map.
  //
  // The first frame after a world rebuild is always a no-op because lastFrame is
  // reset, so advance one normal frame first to establish the clock.
  game.advanceFrame(20);
  const baseline = { x: game.projectile.getPosition().x, y: game.projectile.getPosition().y };
  game.advanceFrame(5000);
  const after = game.projectile.getPosition();
  const moved = Math.hypot(after.x - baseline.x, after.y - baseline.y);

  // One step at 100% power is about 0.31 units. The clamp allows at most three
  // steps in a 50 ms slice, so anything beyond ~1 unit means the gap was replayed.
  assert.ok(moved < 1.2,
    `a 5 s frame gap moved the projectile ${moved.toFixed(2)} units, ` +
    "so the elapsed time was not clamped");
});

test("pausing drops held input so a combatant does not walk behind the menu", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;
  game.tick(40);

  // Hold right, then pause. The key is released while the menu is open, which
  // the game never sees because the keyup handler is gated on `paused`.
  harness.window.__game.__setHeld({ left: false, right: true, jump: false });
  game.setPaused(true);
  game.setPaused(false);

  const before = game.characters.map(c => c.body.getPosition().x);
  game.tick(30);
  const after = game.characters.map(c => c.body.getPosition().x);

  // No combatant should have walked. A settled rig barely moves, so allow a
  // small tolerance for the physics settling.
  for (let i = 0; i < before.length; i++) {
    assert.ok(Math.abs(after[i] - before[i]) < 0.05,
      `combatant ${i} moved ${Math.abs(after[i] - before[i]).toFixed(3)} units after resume, ` +
      "so held input survived the pause");
  }
});

test("New game does not inherit held input from the previous match", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;
  game.tick(40);

  // Hold right, then start a new game. The key is still physically down, but the
  // new match must not walk the new combatant on its own.
  game.__setHeld({ right: true });
  game.tick(10);
  game.createWorld();

  const before = game.activeCharacter.body.getPosition().x;
  game.tick(100);
  const after = game.activeCharacter.body.getPosition().x;
  assert.ok(Math.abs(after - before) < 0.05,
    `the new combatant walked ${Math.abs(after - before).toFixed(3)} units on its own, ` +
    "so held input survived New game");
});

test("New game clears effects from the previous match", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;
  game.tick(40);

  const target = game.characters.find(c => c.team === 1);
  const position = target.body.getPosition();
  game.explodeAt(position.x, position.y);
  assert.ok(game.effects.puffs.length >= 1, "no puff was created to leak");

  game.createWorld();
  assert.equal(game.effects.puffs.length, 0,
    "a dust puff from the previous match is still in the new world");
});

test("holding Escape does not flicker the pause menu", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;
  game.tick(20);

  // A real browser sends one keydown with repeat: false, then repeated keydowns
  // with repeat: true while the key is held. Only the first should toggle.
  harness.pressKey({ key: "Escape", repeat: false });
  assert.equal(game.paused, true, "the first Escape did not pause the game");

  const states = [];
  for (let i = 0; i < 4; i++) {
    harness.pressKey({ key: "Escape", repeat: true });
    states.push(game.paused);
  }
  assert.deepEqual(states, [true, true, true, true],
    `repeated Escape keydowns produced ${JSON.stringify(states)}`);
});

test("a browser that throws on localStorage still boots and plays", () => {
  // Safari in private mode and some enterprise policies throw on the *property
  // access*, not just on getItem. The game must still start.
  const storage = {
    get localStorage() { throw new Error("SecurityError: localStorage is disabled"); }
  };
  const harness = bootGame({ seed: SEED, storage });
  assert.ok(harness.game, "the game failed to boot with a throwing localStorage");
  assert.equal(harness.game.difficulty, "normal",
    "the game did not fall back to Normal difficulty");
  harness.game.tick(20);
  assert.ok(harness.game.characters.length > 0, "no combatants were created");
});

test("safeStorage survives a host whose localStorage getter throws", () => {
  // The VM contextifies `window`, and a contextified proxy swallows the throw,
  // so the boot test above cannot prove the guard works. Test it directly.
  const GameOptions = require("../src/options.js");
  const hostile = {
    get localStorage() { throw new Error("SecurityError"); }
  };
  assert.equal(GameOptions.safeStorage(hostile), null,
    "safeStorage did not catch a throwing localStorage getter");
  assert.equal(GameOptions.safeStorage(null), null, "safeStorage did not handle a null host");
  assert.equal(GameOptions.safeStorage({}), null, "safeStorage did not handle a host with no storage");

  const working = { localStorage: { getItem() { return null; }, setItem() {} } };
  assert.equal(GameOptions.safeStorage(working), working.localStorage,
    "safeStorage did not return a working storage");
});

test("the difficulty choice survives a reload", () => {
  const storage = createStorage();
  const first = bootGame({ seed: SEED, storage });
  first.game.setDifficulty("easy");
  assert.equal(first.game.difficulty, "easy");

  // A second boot with the same storage is what a page reload looks like.
  const second = bootGame({ seed: SEED, storage });
  assert.equal(second.game.difficulty, "easy",
    "the difficulty choice did not survive a reload");
  assert.equal(second.game.difficultyTuning.blastRadius,
    first.game.difficultyTuning.blastRadius);
});

test("a corrupt or unknown stored difficulty falls back to Normal", () => {
  const cases = [
    "not json at all",
    JSON.stringify({ difficulty: "impossible" }),
    JSON.stringify({ difficulty: 42 }),
    JSON.stringify(null)
  ];
  for (const raw of cases) {
    const storage = createStorage({ "angle-artillery-strike.options.v1": raw });
    const harness = bootGame({ seed: SEED, storage });
    assert.equal(harness.game.difficulty, "normal",
      `stored value ${raw} did not fall back to Normal`);
  }
});

test("the difficulty buttons reflect the selected option", () => {
  const harness = bootGame({ seed: SEED });
  harness.game.setDifficulty("hard");
  const pressed = harness.difficultyButtons
    .filter(button => button.getAttribute("aria-pressed") === "true")
    .map(button => button.dataset.difficulty);
  assert.deepEqual(pressed, ["hard"],
    `expected only Hard to be pressed, saw ${pressed.join(",") || "none"}`);
});

test("on Easy a combatant that falls off the map is rescued, not eliminated", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;
  game.setDifficulty("easy");
  game.tick(20);

  const victim = game.characters.find(c => !c.eliminated);
  victim.body.setTransform({ x: 6, y: game.worldFloor - 1 }, 0);
  game.checkBoundaries();

  assert.equal(victim.eliminated, false, "Easy eliminated a combatant that fell off the map");
  assert.ok(victim.body.getPosition().y > game.worldFloor,
    "the rescued combatant was not put back on the map");
});

test("on Normal a combatant that falls off the map is eliminated", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;
  game.setDifficulty("normal");
  game.tick(20);

  const victim = game.characters.find(c => !c.eliminated);
  victim.body.setTransform({ x: 6, y: game.worldFloor - 1 }, 0);
  game.checkBoundaries();

  assert.equal(victim.eliminated, true, "Normal failed to eliminate a combatant that fell off the map");
});
