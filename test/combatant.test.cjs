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
