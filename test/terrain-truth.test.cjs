"use strict";

// Sprint 1 gate: the physics mask is the single source of truth for terrain,
// and the lethal boundary agrees with the terrain's actual extent.

const test = require("node:test");
const assert = require("node:assert/strict");
const planck = require("planck");
const fs = require("node:fs");
const vm = require("node:vm");

// Boots the real browser entry point (index.html script order) in a VM with a
// stub canvas, then returns the window.__game test hook. The world is rebuilt
// from a fixed seed because the entry point otherwise seeds from Math.random.
const TEST_SEED = 20261128;

function bootGame() {
  const elements = new Map();
  const makeElement = id => ({
    id,
    value: id === "angle" ? "45" : id === "power" ? "100" : "",
    textContent: "", disabled: false, style: {},
    addEventListener() {},
    setPointerCapture() {},
    getBoundingClientRect() { return { width: 1200, height: 675, left: 0, top: 0 }; }
  });
  const context2d = { setTransform() {} };
  const canvas = makeElement("game");
  canvas.width = 0;
  canvas.height = 0;
  canvas.clientHeight = 675;
  canvas.getContext = () => context2d;
  const document = {
    body: { classList: { toggle() {} } },
    getElementById(id) {
      if (id === "game") return canvas;
      if (!elements.has(id)) elements.set(id, makeElement(id));
      return elements.get(id);
    },
    addEventListener() {}
  };
  const window = {
    planck,
    CharacterRig: require("../src/character-rig.js"),
    ActiveCharacter: require("../src/sim/active-character.js"),
    Combatant: require("../src/sim/combatant.js"),
    devicePixelRatio: 1,
    addEventListener() {}
  };
  const context = vm.createContext({
    window, document, performance: { now: () => 0 },
    requestAnimationFrame() {}, console, Date
  });
  for (const path of ["src/terrain.js", "src/character-rig.js",
    "src/sim/active-character.js", "src/sim/combatant.js", "src/main.js"]) {
    vm.runInContext(fs.readFileSync(path, "utf8"), context, { filename: path });
  }
  assert.ok(window.__game, "browser entry point did not expose the test hook");
  window.__game.setSeed(TEST_SEED);
  window.__game.createWorld();
  return window.__game;
}

// The top solid cell in a mask column, expressed as a world Y surface.
function maskSurface(terrain, x) {
  const column = Math.min(terrain.columns - 1, Math.max(0, Math.floor(x / terrain.cellSize)));
  for (let y = terrain.rows - 1; y >= 0; y--) {
    if (terrain.mask[y * terrain.columns + column] === 1) {
      return terrain.originY + (y + 1) * terrain.cellSize;
    }
  }
  return null;
}

test("surfaceAt matches the mask after a carve and changes from its pre-carve value", () => {
  const game = bootGame();
  const terrain = game.terrainSystem;
  const x = 12;
  const before = terrain.surfaceAt(x);
  assert.notEqual(before, null, "seeded terrain should have ground at x=12");
  assert.equal(before, maskSurface(terrain, x));

  const removed = terrain.carveCircle(x, before - 0.6, 1.7);
  assert.ok(removed > 0, "carve should remove cells");

  const after = terrain.surfaceAt(x);
  assert.equal(after, maskSurface(terrain, x), "surfaceAt must agree with the mask");
  assert.ok(after < before, `surface should drop after carving; was ${before}, now ${after}`);
});

test("surfaceAt returns null through a column carved to the world floor", () => {
  const game = bootGame();
  const terrain = game.terrainSystem;
  const x = 9;
  // A shaft wide and deep enough to remove the whole column.
  terrain.carveCircle(x, 0, 8);
  assert.equal(terrain.surfaceAt(x), null);
  assert.equal(maskSurface(terrain, x), null);
  assert.equal(game.hasGround(x), false);
  // heightAt falls back to the floor for aim code, which must not be phantom.
  assert.equal(game.heightAt(x), game.worldFloor);
});

test("combatant survives standing on a deep crater floor", () => {
  const game = bootGame();
  const terrain = game.terrainSystem;
  const character = game.characters[0];
  const x = character.body.getPosition().x;

  // Carve a column from just above the surface down to y = -1.2: below the old
  // y < 0 death plane, but still with solid terrain beneath it.
  const top = terrain.surfaceAt(x) + 0.5;
  const bottom = -1.2;
  terrain.carveCircle(x, (top + bottom) / 2, (top - bottom) / 2);
  game.rebuildTerrain();

  const floor = terrain.surfaceAt(x);
  assert.notEqual(floor, null, "crater floor should still be solid");
  assert.ok(floor <= bottom + 0.1, `crater floor should be deep; got ${floor}`);
  assert.ok(floor < 0, "crater floor should be below y=0");

  character.body.setTransform(planck.Vec2(x, floor + 0.2), 0);
  character.body.setLinearVelocity(planck.Vec2(0, 0));
  game.tick(100);

  assert.equal(character.eliminated, false, "combatant died on solid crater floor");
  assert.ok(character.body.getPosition().y > game.worldFloor,
    "combatant fell through the crater floor");
});

test("combatant dies below the world floor but not at the old y<0 plane", () => {
  const game = bootGame();
  const terrain = game.terrainSystem;
  const character = game.characters[0];

  // The floor is the terrain's own bottom, not a separate constant.
  assert.equal(terrain.originY, game.worldFloor,
    "terrain origin and the lethal boundary must be the same value");

  // Between the old rule (y < 0) and the real floor: must survive. This is the
  // assertion that distinguishes the two rules.
  character.body.setTransform(planck.Vec2(6, -0.5), 0);
  game.checkBoundaries();
  assert.equal(character.eliminated, false, "killed at y=-0.5, above the world floor");

  // Below the real floor: must die.
  character.body.setTransform(planck.Vec2(6, game.worldFloor - 0.5), 0);
  game.checkBoundaries();
  assert.equal(character.eliminated, true, "survived below the world floor");
});

test("shot fired from a deep crater does not detonate in the shooter's pit", () => {
  const game = bootGame();
  const terrain = game.terrainSystem;
  const shooter = game.activeCharacter;
  const startX = shooter.body.getPosition().x;

  // Carve a pit whose floor is below the old hard-coded -0.5 projectile limit.
  const surface = terrain.surfaceAt(startX);
  const top = surface + 0.6;
  const bottom = -1.6;
  terrain.carveCircle(startX, (top + bottom) / 2, (top - bottom) / 2);
  game.rebuildTerrain();
  const floor = terrain.surfaceAt(startX);
  assert.ok(floor < -0.5, `pit floor should be below -0.5; got ${floor}`);

  shooter.body.setTransform(planck.Vec2(startX, floor + 0.06), 0);
  shooter.body.setLinearVelocity(planck.Vec2(0, 0));
  const healthBefore = shooter.health;

  // Fire almost straight up so the shot leaves the pit mouth instead of
  // immediately hitting the pit's own side wall.
  game.setAim(90, 90);
  game.fire();
  assert.ok(game.projectile, "shot was not created");
  const muzzleY = game.projectile.getPosition().y;
  assert.ok(muzzleY < -0.5, `muzzle should start below -0.5; got ${muzzleY}`);

  // Two ticks is enough for the old hard-coded rule to fire; the shot must
  // still be in flight and the shooter must be unharmed.
  game.tick(2);
  assert.ok(game.projectile, "projectile detonated instantly in the shooter's own pit");
  assert.equal(shooter.health, healthBefore, "shooter damaged itself on launch");
  game.tick(20);
  assert.ok(game.projectile, "shot did not clear the pit");
});

test("terrain slope follows a synthetic ramp instead of quantizing to a step function", () => {
  // Exercises TerrainSystem directly so the slope estimator is tested against
  // a known ground truth. A two-point difference across sub-cell spacing
  // reports only {0, +/-cliff} here and fails every tolerance below.
  const loadTerrainSystem = () => {
    const windowStub = {};
    const context = vm.createContext({ window: windowStub, console, Date });
    vm.runInContext(fs.readFileSync("src/terrain.js", "utf8"), context, { filename: "src/terrain.js" });
    return windowStub.TerrainSystem;
  };
  const TS = loadTerrainSystem();

  const makeRamp = (degrees, span = 24) => {
    const slope = Math.tan(degrees * Math.PI / 180);
    const profile = [];
    for (let i = 0; i < 121; i++) {
      profile.push(3.55 + slope * ((i / 120) * span - span / 2));
    }
    return profile;
  };

  for (const degrees of [2, 5, 10, 20, 35]) {
    const world = new planck.World({ gravity: planck.Vec2(0, -10) });
    const terrain = new TS(planck, world, 24, 16.5, 0.05, -3, makeRamp(degrees));
    for (let x = 3; x < 21; x += 0.5) {
      const measured = terrain.terrainAngleAt(x) * 180 / Math.PI;
      assert.ok(Math.abs(measured - degrees) < 3,
        `a ${degrees} degree ramp measured ${measured.toFixed(1)} degrees at x=${x}`);
    }
  }

  // Flat ground must read flat.
  const world = new planck.World({ gravity: planck.Vec2(0, -10) });
  const flat = new TS(planck, world, 24, 16.5, 0.05, -3, new Array(121).fill(3.55));
  for (let x = 3; x < 21; x += 0.5) {
    assert.ok(Math.abs(flat.terrainAngleAt(x)) < 0.01, "flat ground reported a slope");
  }

  // A step cliff must still read steep, and must stay localized. An over-wide
  // window smooths the cliff away and smears it across many samples; these two
  // assertions pin the window size from above.
  const cliffProfile = [];
  for (let i = 0; i < 121; i++) cliffProfile.push(i < 60 ? 5.5 : 2.5);
  const cliffWorld = new planck.World({ gravity: planck.Vec2(0, -10) });
  const cliff = new TS(planck, cliffWorld, 24, 16.5, 0.05, -3, cliffProfile);
  let cliffPeak = 0;
  let steepSamples = 0;
  for (let x = 10.5; x <= 13.5; x += 0.25) {
    const angle = Math.abs(cliff.terrainAngleAt(x) * 180 / Math.PI);
    if (angle > cliffPeak) cliffPeak = angle;
    if (angle > 50) steepSamples++;
  }
  assert.ok(cliffPeak > 65,
    `a 3-unit step cliff measured only ${cliffPeak.toFixed(1)} degrees; the slope window is too wide`);
  assert.ok(steepSamples <= 5,
    `the cliff smeared across ${steepSamples} samples; the slope window is too wide`);

  // A column carved through to the floor genuinely has no surface, and must not
  // fabricate a cliff down to the world floor.
  flat.carveCircle(12, 3.55, 9);
  assert.equal(flat.surfaceAt(12), null, "the column should be a hole");
  assert.equal(flat.terrainAngleAt(12), 0, "a hole should read flat, not a cliff");
});

test("muzzle lift uses live terrain, not the pre-crater surface", () => {
  const game = bootGame();
  const terrain = game.terrainSystem;
  const shooter = game.activeCharacter;
  const startX = shooter.body.getPosition().x;
  const phantom = terrain.surfaceAt(startX);
  assert.notEqual(phantom, null);

  // Carve the shooter's own column into a deep pit, then stand them on its
  // floor so the muzzle lift is the term that decides the launch height.
  const top = phantom + 0.5;
  const bottom = phantom - 2.2;
  terrain.carveCircle(startX, (top + bottom) / 2, (top - bottom) / 2);
  game.rebuildTerrain();
  const live = terrain.surfaceAt(startX);
  assert.ok(live < phantom - 1.5, `terrain under shooter should have dropped; ${live} vs ${phantom}`);

  shooter.body.setTransform(planck.Vec2(startX, live + 0.05), 0);
  shooter.body.setLinearVelocity(planck.Vec2(0, 0));

  // Horizontal shot: the body offset is a constant 0.62 horizontally and
  // 0.05 vertically, so the lift clamp is what sets the launch height.
  game.setAim(0, 60);
  game.fire();
  assert.ok(game.projectile, "shot was not created");
  const muzzleY = game.projectile.getPosition().y;

  // The old code clamped to heightAt() + 0.18 where heightAt() still reported
  // the pre-crater surface: a launch 2.2 units above the actual ground.
  assert.ok(muzzleY < live + 0.5,
    `muzzle used phantom terrain: muzzleY=${muzzleY} phantom=${phantom} live=${live}`);
});
