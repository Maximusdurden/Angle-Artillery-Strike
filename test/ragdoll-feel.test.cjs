"use strict";

// Sprint 3: ragdoll feel. These pin the behaviours that make a tumble read as a
// body rather than as a bag of sticks, and they are written against the rig
// directly so a rebuild cannot mask what is being measured.

const test = require("node:test");
const assert = require("node:assert/strict");
const planck = require("planck");
const Rig = require("../src/character-rig.js").create(planck);
const { bootGame } = require("./browser-harness.cjs");

function freeRig() {
  const world = new planck.World({ gravity: planck.Vec2(0, -10) });
  const ground = world.createBody();
  ground.createFixture({
    shape: new planck.Edge(planck.Vec2(-20, 0), planck.Vec2(20, 0)),
    friction: 0.95
  });
  const rig = Rig.createStanceRig(world, 0, () => 0, () => 0);
  return { world, rig };
}

test("the torso is the heaviest piece so it leads a tumble", () => {
  const { rig } = freeRig();
  const masses = rig.pieces.map(piece => ({ name: piece.name, mass: piece.body.getMass() }));
  const torso = masses.find(piece => piece.name === "torso");
  const heaviest = masses.reduce((a, b) => (b.mass > a.mass ? b : a));

  assert.equal(heaviest.name, "torso", `the heaviest piece was ${heaviest.name}`);
  // A torso that is merely the heaviest is not enough; it has to dominate, or
  // limbs swing the body instead of trailing it.
  const total = masses.reduce((sum, piece) => sum + piece.mass, 0);
  assert.ok(torso.mass / total > 0.3,
    `the torso is only ${(100 * torso.mass / total).toFixed(1)}% of the rig`);
});

test("in free fall the torso is not held up by the lighter limbs", () => {
  const { world, rig } = freeRig();
  const drop = 6;
  for (const piece of rig.pieces) {
    const position = piece.body.getPosition();
    piece.body.setPosition(planck.Vec2(position.x, position.y + drop));
    piece.body.setLinearVelocity(planck.Vec2(0, 0));
    piece.body.setAngularVelocity(0);
  }

  const landed = new Map();
  for (let tick = 0; tick < 400 && landed.size < rig.pieces.length; tick++) {
    world.step(1 / 50, 180, 60);
    for (const piece of rig.pieces) {
      if (landed.has(piece.name)) continue;
      const half = piece.halfHeight ?? 0.1;
      if (piece.body.getPosition().y - half <= 0.02) landed.set(piece.name, tick);
    }
  }

  assert.ok(landed.has("torso"), "the torso never reached the ground");
  const torso = landed.get("torso");

  // The feet start below the torso in a standing pose, so they legitimately land
  // first. What must not happen is a light limb holding the torso up: the arms
  // start level with the torso and must not beat it to the ground by more than a
  // few ticks. Measured: 2 ticks, which is the arm's own half-height.
  for (const name of ["left-lower-arm", "right-lower-arm", "left-upper-arm", "right-upper-arm"]) {
    if (!landed.has(name)) continue;
    assert.ok(landed.get(name) >= torso - 4,
      `${name} landed at tick ${landed.get(name)}, well before the torso at ${torso}`);
  }
});

test("a blast drops drive stiffness to zero within one tick", () => {
  const { game } = bootGame({ seed: 5 });
  game.tick(200);
  const victim = game.characters[0];
  assert.equal(victim.mode, "standing");

  victim.applyBlast(victim.rig.hull.getPosition(), 12, 2.6);
  assert.equal(victim.stiffness, 0, "stiffness was not zeroed by the blast itself");
  game.tick(1);
  assert.equal(victim.stiffness, 0, "stiffness recovered within one tick of the impact");
  assert.equal(victim.mode, "tumbling");
});

test("a settled corpse is frozen so it stops costing solver time", () => {
  const { game } = bootGame({ seed: 1 });
  game.tick(200);
  const victim = game.characters[0];
  victim.kill();

  let frozenAt = -1;
  for (let tick = 0; tick < 900; tick++) {
    game.tick(1);
    if (victim.corpseFrozen) { frozenAt = tick; break; }
  }

  assert.ok(frozenAt >= 0, "the corpse never froze");
  // A frozen corpse is made static: planck wakes any body with a touching
  // contact every step, so sleeping cannot hold it down.
  assert.equal(victim.rig.bodies.filter(body => body.isDynamic()).length, 0,
    "a frozen corpse still has dynamic bodies");
  for (const body of victim.rig.bodies) {
    assert.equal(body.getLinearVelocity().length(), 0);
    assert.equal(body.getAngularVelocity(), 0);
  }

  // And it must actually stop moving.
  const before = victim.rig.bodies.map(body => body.getPosition().y);
  game.tick(100);
  const after = victim.rig.bodies.map(body => body.getPosition().y);
  assert.ok(before.every((y, index) => Math.abs(y - after[index]) < 1e-6),
    "a frozen corpse still moved");
});

test("a corpse stays down and never re-enters a driven state", () => {
  const { game } = bootGame({ seed: 9 });
  game.tick(200);
  const victim = game.characters[0];
  victim.kill();

  for (let tick = 0; tick < 400; tick++) {
    game.tick(1);
    assert.equal(victim.mode, "down", `the corpse left the down state at tick ${tick}`);
    assert.equal(victim.eliminated, true);
  }
});

test("upper-body joints cannot visibly overshoot their intended range", () => {
  const { world, rig } = freeRig();
  // The declared limits carry a margin, so the *observed* angle must stay inside
  // the pose the rig is meant to allow, not inside the tightened declaration.
  const intended = {
    neck: 0.8,
    leftShoulder: 2.35,
    rightShoulder: 2.35,
    leftElbow: 2.45,
    rightElbow: 2.45
  };

  for (const [name, joint] of Object.entries(rig.jointMap)) {
    if (!(name in intended) || !joint.getJointAngle) continue;
    for (const direction of [1, -1]) {
      joint.setMotorSpeed(direction * 20);
      for (let i = 0; i < 100; i++) world.step(1 / 50, 180, 60);
      const angle = Math.abs(joint.getJointAngle());
      assert.ok(angle <= intended[name] + 1e-6,
        `${name} reached ${angle.toFixed(3)} rad, past its intended ${intended[name]}`);
    }
    joint.setMotorSpeed(0);
  }
});

test("no body teleports during a tumble", () => {
  const { game } = bootGame({ seed: 12 });
  game.tick(200);
  const victim = game.characters[0];
  victim.applyBlast(victim.rig.hull.getPosition(), 16, 2.6);

  const previous = new Map(victim.rig.bodies.map(body => [body, body.getPosition()]));
  let worst = 0;
  for (let tick = 0; tick < 300; tick++) {
    game.tick(1);
    for (const body of victim.rig.bodies) {
      const before = previous.get(body);
      if (!before) continue;
      const now = body.getPosition();
      const jump = Math.hypot(now.x - before.x, now.y - before.y);
      if (jump > worst) worst = jump;
      previous.set(body, { x: now.x, y: now.y });
    }
  }

  // A 16 u/s blast moves a body at most ~0.32 units per 1/50 s tick. Anything
  // far beyond that is a teleport, not physics.
  assert.ok(worst < 1.0, `a body jumped ${worst.toFixed(2)} units in one tick`);
});
