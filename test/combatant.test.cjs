"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Planck = require("planck");
const CharacterRig = require("../src/character-rig.js").create(Planck);
const ActiveCharacter = require("../src/sim/active-character.js");
const Combatant = require("../src/sim/combatant.js");

const settingsForX = () => ({
  stanceHalfWidth: 0.12, pelvisRatio: 0.95,
  bendMode: "side", highSideBend: 0.4, lowSideBend: 1,
  stepReach: 0.12, stepLookahead: 0.25,
  swingHeight: 0.12, swingDuration: 0.2,
  hipHeightBlend: 1, upperBodyTorqueScale: 0.1
});

function seeded(seed) {
  return () => {
    seed |= 0;
    seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function makeActor(seed = 1) {
  const random = seeded(seed);
  const world = new Planck.World({ gravity: Planck.Vec2(0, -10) });
  const ground = world.createBody({ userData: { kind: "terrain" } });
  ground.createFixture({
    shape: new Planck.Chain([
      Planck.Vec2(8, 0), Planck.Vec2(-8, 0)
    ]),
    friction: 0.95
  });
  const actor = Combatant.create(Planck, world, CharacterRig, {
    ActiveCharacter, x: (random() - 0.5) * 4,
    heightAt: () => 0,
    terrainAngleAt: () => 0,
    settingsForX,
    collisionGroup: -1,
    team: 0, number: 1, worldWidth: 16,
    isOccupied: () => false
  });
  return { world, actor, random };
}

function countDynamicBodies(world) {
  let count = 0;
  for (let body = world.getBodyList(); body; body = body.getNext()) {
    if (body.isDynamic()) count++;
  }
  return count;
}

function countJoints(world) {
  let count = 0;
  for (let joint = world.getJointList(); joint; joint = joint.getNext()) count++;
  return count;
}

test("a combatant is one articulated ragdoll from spawn, with no single-body mode", () => {
  const { world, actor } = makeActor(11);
  assert.ok(actor.rig, "combatant should own a rig at spawn");
  assert.equal(actor.rig.bodies.length, 12);
  assert.equal(countDynamicBodies(world), 12);
  assert.equal(countJoints(world), 11);
  assert.equal(actor.mode, "standing");
  assert.equal(typeof actor.enterRagdoll, "undefined",
    "the two-mode handoff should be gone");
});

test("a blast knocks the rig over and it gets itself back up", () => {
  const { world, actor } = makeActor(22);
  for (let i = 0; i < 50; i++) {
    actor.update(1 / 50, 0);
    world.step(1 / 50, 60, 20);
  }
  assert.equal(actor.mode, "standing");

  actor.applyBlast(Planck.Vec2(actor.rig.hull.getPosition().x, 0.3), 11, 2.6);
  assert.equal(actor.mode, "tumbling");

  let recovered = false;
  for (let i = 0; i < 400; i++) {
    actor.update(1 / 50, 0);
    world.step(1 / 50, 60, 20);
    if (actor.mode === "standing" && !actor.recovering) { recovered = true; break; }
  }
  assert.equal(recovered, true, "rig never recovered from the blast");
  assert.ok(Math.abs(actor.rig.hull.getAngle()) < 0.2,
    "recovered but not upright: " + (actor.rig.hull.getAngle() * 180 / Math.PI).toFixed(1) + " degrees");
  // Still exactly one rig, never duplicated or replaced by a single body.
  assert.equal(actor.rig.bodies.length, 12);
  assert.equal(countDynamicBodies(world), 12);
});

test("50 seeded explosions all end standing upright", () => {
  const failures = [];
  for (let seed = 1; seed <= 50; seed++) {
    const { world, actor, random } = makeActor(seed);
    for (let i = 0; i < 10; i++) {
      actor.update(1 / 50, 0);
      world.step(1 / 50, 60, 20);
    }
    actor.applyBlast(
      Planck.Vec2(actor.rig.hull.getPosition().x,
        actor.rig.hull.getPosition().y - random() * 0.8),
      6 + random() * 18, 2.6
    );
    for (let i = 0; i < 500; i++) {
      actor.update(1 / 50, 0);
      world.step(1 / 50, 60, 20);
      if (actor.mode === "standing" && !actor.recovering) break;
    }
    const tilt = Math.abs(actor.rig.hull.getAngle());
    if (actor.mode !== "standing" || actor.recovering || tilt > 0.5 || countDynamicBodies(world) !== 12) {
      failures.push({ seed, mode: actor.mode, recovering: actor.recovering,
        tilt: Number((tilt * 180 / Math.PI).toFixed(1)), bodies: countDynamicBodies(world) });
    }
    actor.destroy();
  }
  assert.deepEqual(failures, []);
});

// Walking pins the hull's rotation and turns the feet into sensors. Both are
// released by the stance controller, which stops being called the moment a rig
// goes limp or dies. A worm killed mid-stride used to freeze standing at
// attention with non-colliding feet — the exact defect Sprint 3 fixed.
test("a combatant killed mid-stride goes limp instead of freezing at attention", () => {
  const upright = [];
  for (let seed = 1; seed <= 6; seed++) {
    const { world, actor } = makeActor(seed);
    for (let i = 0; i < 40; i++) {
      actor.update(1 / 50, 1);
      world.step(1 / 50, 180, 60);
    }
    actor.kill();
    for (let i = 0; i < 120; i++) {
      actor.update(1 / 50, null);
      world.step(1 / 50, 180, 60);
    }
    const rig = actor.rig;
    if (Math.abs(rig.hull.getAngle()) < 0.5) upright.push(seed);
    assert.equal(rig.hull.isFixedRotation(), false,
      `seed ${seed}: a corpse kept its rotation pinned`);
    assert.deepEqual(rig.legs.map(leg => leg.foot.getFixtureList().isSensor()), [false, false],
      `seed ${seed}: a corpse kept non-colliding feet`);
    actor.destroy();
  }
  assert.deepEqual(upright, [], "corpses killed mid-stride were still standing");
});

// A blast must tumble a walking rig. beginTumble sets the rig limp, but the
// stance controller kept running and re-pinned the hull every tick, so the
// torso stayed rigidly upright through the whole explosion.
test("a blast tumbles a walking combatant as hard as a standing one", () => {
  const spin = (walking) => {
    const { world, actor } = makeActor(3);
    for (let i = 0; i < 40; i++) {
      actor.update(1 / 50, walking ? 1 : 0);
      world.step(1 / 50, 180, 60);
    }
    const position = actor.rig.hull.getPosition();
    actor.applyBlast(Planck.Vec2(position.x + 0.4, position.y), 4, 2.5);
    let peak = 0;
    for (let i = 0; i < 60; i++) {
      actor.update(1 / 50, walking ? 1 : 0);
      world.step(1 / 50, 180, 60);
      peak = Math.max(peak, Math.abs(actor.rig.hull.getAngularVelocity()));
    }
    actor.destroy();
    return peak;
  };
  const standing = spin(false);
  const walking = spin(true);
  assert.ok(standing > 1, `a standing rig barely spun: ${standing.toFixed(2)} rad/s`);
  assert.ok(walking > standing * 0.5,
    `a walking rig was held upright through the blast: ${walking.toFixed(2)} vs ${standing.toFixed(2)} rad/s`);
});

// Sensor feet cannot be pushed out by the solver, so they must never be active
// while the rig is airborne or landing. requestJump clears walkDirection, so a
// jump cannot reach the walking branch by itself; this asserts the invariant
// directly, because the sensor state is what decides whether the rig can land.
test("feet are solid whenever the rig is not walking under its own power", () => {
  const { world, actor } = makeActor(5);
  const rig = actor.rig;
  const sensors = () => rig.legs.map(leg => leg.foot.getFixtureList().isSensor());
  for (let i = 0; i < 60; i++) {
    actor.update(1 / 50, 0);
    world.step(1 / 50, 180, 60);
  }
  assert.deepEqual(sensors(), [false, false], "an idle rig had sensor feet");

  for (let i = 0; i < 20; i++) {
    actor.update(1 / 50, 1);
    world.step(1 / 50, 180, 60);
  }
  assert.deepEqual(sensors(), [true, true], "a walking rig did not get sensor feet");

  // Every non-walking state must restore solid feet, or the rig cannot land,
  // cannot rest as a corpse, and cannot be pushed out of the terrain.
  for (const phase of ["crouch", "extend", "air", "land"]) {
    rig.jumpPhase = phase;
    actor.update(1 / 50, 1);
    world.step(1 / 50, 180, 60);
    assert.deepEqual(sensors(), [false, false],
      `feet stayed sensors during the ${phase} jump phase`);
  }
  // Walk again, then stop. This is the walk -> stop transition, which is the
  // path that used to leave the feet non-colliding forever.
  rig.jumpPhase = "idle";
  for (let i = 0; i < 20; i++) {
    actor.update(1 / 50, 1);
    world.step(1 / 50, 180, 60);
  }
  assert.deepEqual(sensors(), [true, true], "a walking rig did not get sensor feet");
  actor.update(1 / 50, null);
  world.step(1 / 50, 180, 60);
  assert.deepEqual(sensors(), [false, false], "feet stayed sensors after walking stopped");
  actor.destroy();
});

// Releasing the movement key is the most common exit from walking. Clearing
// walkDirection alone left the hull pinned and the feet non-colliding, so the
// rig sank into a permanent crouch with no tumble and no recovery.
test("releasing the movement key releases the walking state", () => {
  const pinned = [];
  const sensor = [];
  const collapsed = [];
  for (let seed = 1; seed <= 6; seed++) {
    const { world, actor } = makeActor(seed);
    for (let i = 0; i < 40; i++) {
      actor.update(1 / 50, 1);
      world.step(1 / 50, 180, 60);
    }
    const headBefore = actor.rig.head.getPosition().y;
    for (let i = 0; i < 400; i++) {
      actor.update(1 / 50, null);
      world.step(1 / 50, 180, 60);
    }
    const rig = actor.rig;
    if (rig.hull.isFixedRotation()) pinned.push(seed);
    if (rig.legs.some(leg => leg.foot.getFixtureList().isSensor())) sensor.push(seed);
    if (headBefore - rig.head.getPosition().y > 0.15) collapsed.push(seed);
    actor.destroy();
  }
  assert.deepEqual(pinned, [], "the hull stayed pinned after the key was released");
  assert.deepEqual(sensor, [], "the feet stayed sensors after the key was released");
  assert.deepEqual(collapsed, [], "the rig sank into a crouch after the key was released");
});

// walkingNow requires mode "active" and not falling. A rig that has stumbled is
// still holding a direction, and without that gate it would keep its hull pinned
// and its feet non-colliding while it is supposed to be going limp.
test("a stumbling rig releases the walking state instead of staying pinned", () => {
  const { world, actor } = makeActor(2);
  const rig = actor.rig;
  for (let i = 0; i < 40; i++) {
    actor.update(1 / 50, 1);
    world.step(1 / 50, 180, 60);
  }
  assert.equal(rig.hull.isFixedRotation(), true, "a walking rig was not pinned");
  // Force the stumble the fall detector would report, without going through
  // beginTumble, so the stance controller is the only thing that can release it.
  rig.falling = true;
  actor.update(1 / 50, 1);
  world.step(1 / 50, 180, 60);
  assert.equal(rig.hull.isFixedRotation(), false,
    "a falling rig kept its hull pinned");
  assert.deepEqual(rig.legs.map(leg => leg.foot.getFixtureList().isSensor()), [false, false],
    "a falling rig kept non-colliding feet");
  actor.destroy();
});
