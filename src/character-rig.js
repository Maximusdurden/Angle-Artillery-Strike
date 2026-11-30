(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CharacterRig = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function create(P) {
    const planck = P;
    const Vec2 = P.Vec2;
    const FIXED_DT = 1 / 50;
    const GRAVITY = 10;

    function rotateLocal(point, angle) {
  return Vec2(
    point.x * Math.cos(angle) - point.y * Math.sin(angle),
    point.x * Math.sin(angle) + point.y * Math.cos(angle)
  );
}

    const TORSO_HALF_WIDTH = 0.17;
const TORSO_HALF_HEIGHT = 0.29;
const HIP_X = 0.105;
const HIP_Y = -0.25;
const UPPER_LENGTH = 0.41;
const LOWER_LENGTH = 0.34;
const UPPER_HALF_WIDTH = 0.075;
const LOWER_HALF_WIDTH = 0.06;
const FOOT_HALF_LENGTH = 0.09;
const FOOT_HALF_HEIGHT = 0.03;

// Ground steeper than the ankle limit cannot be laid flat on, so standing on it
// is legal terrain rather than a fallen foot. The ankle joint limit is 0.6 rad.
const STEEP_SLOPE_LIMIT = 34 * Math.PI / 180;
// How far a foot's support normal may disagree with the local terrain slope
// before the contact is treated as the foot wedged on an edge rather than
// resting on the surface.
const SUPPORT_NORMAL_TOLERANCE = 20 * Math.PI / 180;

// Takeoff impulse applied to every rig body during a jump extension, and
// the floor on swing-foot stride. Both were previously read from optional
// walker properties that nothing ever set.
const JUMP_LAUNCH_DELTA_V = 2.4;
const MINIMUM_WALKING_STRIDE = 0.22;
// A swing advances the stance by one stride, so the gait cannot sustain more
// than stride / swingDuration. Walking is capped below that so the feet always
// keep up with the hull; at the full ceiling the hull slides out from under
// the feet and the step count collapses from ~23 to 2.
const GAIT_SPEED_SAFETY = 0.6;

// A column carved through to the world floor reports a sentinel height, so
// the rig must ask whether ground exists before using a sample. Holes are
// skipped rather than treated as the lowest ground: an empty column under
// one foot must not drag the whole pelvis reference down to the floor.
function groundPresent(walker, x) {
  return walker.hasGround ? walker.hasGround(x) : true;
}

function lowestGround(walker, heightAt, xs) {
  let lowest = null;
  for (const x of xs) {
    if (!groundPresent(walker, x)) continue;
    const y = heightAt(x);
    if (lowest === null || y < lowest) lowest = y;
  }
  return lowest;
}

    function createStanceRig(world, startX, heightAt, terrainAngleAt, stanceHalfWidth = 0.12, pelvisRatio = 0.95, terrainTiltBlend = 0, stanceCenterBlend = 0, ankleLimit = 0.6, bendMode = "side", highSideBend = 0.4, lowSideBend = 1, collisionGroup = -1) {
  // Start the torso aligned with the local terrain frame; the feet independently
  // align to the surface normal through their ankle joints.
  const initialTerrainAngle = terrainAngleAt(startX) * terrainTiltBlend;
  const stanceCenterX = startX - HIP_Y * Math.sin(initialTerrainAngle) * stanceCenterBlend;
  const initialFootY = Math.min(
    heightAt(stanceCenterX - stanceHalfWidth) + FOOT_HALF_HEIGHT * 2,
    heightAt(stanceCenterX + stanceHalfWidth) + FOOT_HALF_HEIGHT * 2
  );
  const pelvisTargetY = initialFootY +
    pelvisRatio * (UPPER_LENGTH + LOWER_LENGTH);
  const hull = world.createDynamicBody({
    position: Vec2(startX, pelvisTargetY - HIP_Y * Math.cos(initialTerrainAngle)),
    angle: initialTerrainAngle,
    linearDamping: 0.08,
    angularDamping: 0.08,
    allowSleep: false,
      bullet: true,
    userData: { part: "torso" }
  });
  hull.createFixture({
    shape: new planck.Box(TORSO_HALF_WIDTH, TORSO_HALF_HEIGHT),
    density: 1.5,
    friction: 0.18,
    restitution: 0,
    filterGroupIndex: collisionGroup
  });

  const makeUpperBodyPart = (name, localCenter, halfWidth, halfHeight, density, circle = false, sensor = false) => {
    const center = hull.getWorldPoint(Vec2(localCenter[0], localCenter[1]));
    const body = world.createDynamicBody({
      position: center,
      angle: initialTerrainAngle,
      linearDamping: 0.08,
      angularDamping: 0.08,
      allowSleep: false,
      bullet: true,
      userData: { part: name }
    });
    body.createFixture({
      shape: circle ? new planck.Circle(halfWidth) : new planck.Box(halfWidth, halfHeight),
      density,
      friction: sensor ? 0.18 : 0.35,
      restitution: 0,
      isSensor: sensor,
      filterGroupIndex: collisionGroup
    });
    return body;
  };
  const head = makeUpperBodyPart("head", [0, 0.47], 0.135, 0.135, 1.05, true);
  const leftUpperArm = makeUpperBodyPart("left-upper-arm", [-0.17, 0.03], 0.065, 0.19, 0.8);
  const leftLowerArm = makeUpperBodyPart("left-lower-arm", [-0.17, -0.33], 0.055, 0.17, 0.8, false, true);
  const rightUpperArm = makeUpperBodyPart("right-upper-arm", [0.17, 0.03], 0.065, 0.19, 0.8);
  const rightLowerArm = makeUpperBodyPart("right-lower-arm", [0.17, -0.33], 0.055, 0.17, 0.8, false, true);

  // planck's revolute limit is a soft constraint: a motor driving hard into a
  // stop overshoots it by a couple of degrees before the solver pulls it back.
  // The upper-body joints get a margin so a limb cannot visibly poke through the
  // torso. The legs deliberately do NOT: the ankle needs its full range to keep
  // the foot flat while walking, and tightening it measurably destabilises the
  // gait (torso tilt at 1.8 s went from 20 degrees to 49).
  const LIMIT_MARGIN = 0.04;
  const limit = (lower, upper) => [lower + LIMIT_MARGIN, upper - LIMIT_MARGIN];

  const makeUpperJoint = (bodyA, bodyB, anchorA, anchorB, lowerAngle, upperAngle, maxTorque) => {
    const [lower, upper] = limit(lowerAngle, upperAngle);
    const joint = world.createJoint(planck.RevoluteJoint({
      localAnchorA: Vec2(anchorA[0], anchorA[1]),
      localAnchorB: Vec2(anchorB[0], anchorB[1]),
      enableMotor: true,
      enableLimit: true,
      lowerAngle: lower,
      upperAngle: upper,
      maxMotorTorque: maxTorque,
      referenceAngle: 0,
      collideConnected: false
    }, bodyA, bodyB));
    return joint;
  };
  const upperJoints = {
    neck: makeUpperJoint(hull, head, [0, 0.29], [0, -0.18], -0.8, 0.8, 1),
    leftShoulder: makeUpperJoint(hull, leftUpperArm, [-0.17, 0.22], [0, 0.19], -2.35, 1.5, 1),
    leftElbow: makeUpperJoint(leftUpperArm, leftLowerArm, [0, -0.19], [0, 0.17], -2.45, 2.45, 0.8),
    rightShoulder: makeUpperJoint(hull, rightUpperArm, [0.17, 0.22], [0, 0.19], -1.5, 2.35, 1),
    rightElbow: makeUpperJoint(rightUpperArm, rightLowerArm, [0, -0.19], [0, 0.17], -2.45, 2.45, 0.8)
  };

  const legs = [];
  const highSide = heightAt(startX - stanceHalfWidth) >= heightAt(startX + stanceHalfWidth) ? -1 : 1;
  for (const side of [-1, 1]) {
    const targetX = stanceCenterX + side * stanceHalfWidth;
    const ankleTarget = Vec2(targetX, heightAt(targetX) + FOOT_HALF_HEIGHT * 2);
    const actualHip = hull.getWorldPoint(Vec2(side * HIP_X, HIP_Y));
    const hipWorld = actualHip;
    const bend = bendMode === "same-positive" ? 1 : bendMode === "same-negative" ? -1 : bendMode === "slope-adaptive" ? (side === highSide ? highSideBend : lowSideBend) : side;
    const solution = legIK(hipWorld, ankleTarget, UPPER_LENGTH, LOWER_LENGTH, bend);

    const upperAngle = solution.thighDir + Math.PI / 2;
    const upperAnchorOffset = rotateLocal(Vec2(0, UPPER_LENGTH / 2), upperAngle);
    const upper = world.createDynamicBody({
      position: Vec2(hipWorld.x - upperAnchorOffset.x, hipWorld.y - upperAnchorOffset.y),
      angle: upperAngle,
      linearDamping: 0.08,
      angularDamping: 0.08,
      allowSleep: false,
      bullet: true,
      userData: { part: side < 0 ? "left-upper-leg" : "right-upper-leg" }
    });
    upper.createFixture({
      shape: new planck.Box(UPPER_HALF_WIDTH, UPPER_LENGTH / 2),
      density: 1.15,
      friction: 0.2,
      restitution: 0,
      filterGroupIndex: collisionGroup
    });

    const hip = world.createJoint(planck.RevoluteJoint({
      localAnchorA: Vec2(side * HIP_X, HIP_Y),
      localAnchorB: Vec2(0, UPPER_LENGTH / 2),
      enableMotor: true,
      enableLimit: true,
      lowerAngle: -1.25,
      upperAngle: 1.25,
      maxMotorTorque: 18,
      referenceAngle: 0,
      collideConnected: false
    }, hull, upper));

    const kneeWorld = upper.getWorldPoint(Vec2(0, -UPPER_LENGTH / 2));
    const lowerAngle = upperAngle - solution.kneeRel;
    const lowerAnchorOffset = rotateLocal(Vec2(0, LOWER_LENGTH / 2), lowerAngle);
    const lower = world.createDynamicBody({
      position: Vec2(kneeWorld.x - lowerAnchorOffset.x, kneeWorld.y - lowerAnchorOffset.y),
      angle: lowerAngle,
      linearDamping: 0.08,
      angularDamping: 0.08,
      allowSleep: false,
      bullet: true,
      userData: { part: side < 0 ? "left-lower-leg" : "right-lower-leg" }
    });
    lower.createFixture({
      shape: new planck.Box(LOWER_HALF_WIDTH, LOWER_LENGTH / 2),
      density: 1.1,
      friction: 0.2,
      restitution: 0,
      filterGroupIndex: collisionGroup
    });

    const knee = world.createJoint(planck.RevoluteJoint({
      localAnchorA: Vec2(0, -UPPER_LENGTH / 2),
      localAnchorB: Vec2(0, LOWER_LENGTH / 2),
      enableMotor: true,
      enableLimit: true,
      lowerAngle: bend < 0 ? -0.25 : -2.2,
      upperAngle: bend < 0 ? 2.2 : 0.25,
      maxMotorTorque: 18,
      referenceAngle: 0,
      collideConnected: false
    }, upper, lower));

    const footAngle = terrainAngleAt(targetX);
    const ankleAnchor = lower.getWorldPoint(Vec2(0, -LOWER_LENGTH / 2));
    const footAnchorOffset = rotateLocal(Vec2(0, FOOT_HALF_HEIGHT), footAngle);
    const foot = world.createDynamicBody({
      position: Vec2(ankleAnchor.x - footAnchorOffset.x, ankleAnchor.y - footAnchorOffset.y),
      angle: footAngle,
      linearDamping: 0.08,
      angularDamping: 0.08,
      allowSleep: false,
      bullet: true,
      userData: { part: side < 0 ? "left-foot" : "right-foot" }
    });
    foot.createFixture({
      shape: new planck.Box(FOOT_HALF_LENGTH, FOOT_HALF_HEIGHT),
      density: 0.65,
      friction: 0.9,
      restitution: 0,
      filterGroupIndex: collisionGroup
    });

    const ankle = world.createJoint(planck.RevoluteJoint({
      localAnchorA: Vec2(0, -LOWER_LENGTH / 2),
      localAnchorB: Vec2(0, FOOT_HALF_HEIGHT),
      enableMotor: true,
      enableLimit: true,
      lowerAngle: -ankleLimit,
      upperAngle: ankleLimit,
      maxMotorTorque: 4,
      referenceAngle: 0,
      collideConnected: false
    }, lower, foot));

    legs.push({
      side, bend, upper, lower, foot, hip, knee, ankle,
      upperLength: UPPER_LENGTH, lowerLength: LOWER_LENGTH,
      targetX
    });
  }

  const bodies = [
    hull, head, leftUpperArm, leftLowerArm, rightUpperArm, rightLowerArm,
    ...legs.flatMap(leg => [leg.upper, leg.lower, leg.foot])
  ];
  const joints = [
    ...Object.values(upperJoints),
    ...legs.flatMap(leg => [leg.hip, leg.knee, leg.ankle])
  ];
  const byName = {
    torso: { body: hull },
    head: { body: head },
    "left-upper-arm": { body: leftUpperArm },
    "left-lower-arm": { body: leftLowerArm },
    "right-upper-arm": { body: rightUpperArm },
    "right-lower-arm": { body: rightLowerArm }
  };
  const pieces = [
    { name: "torso", body: hull, halfWidth: TORSO_HALF_WIDTH, halfHeight: TORSO_HALF_HEIGHT },
    { name: "head", body: head, halfWidth: 0.135, halfHeight: 0.135, circle: true },
    { name: "left-upper-arm", body: leftUpperArm, halfWidth: 0.065, halfHeight: 0.19 },
    { name: "left-lower-arm", body: leftLowerArm, halfWidth: 0.055, halfHeight: 0.17 },
    { name: "right-upper-arm", body: rightUpperArm, halfWidth: 0.065, halfHeight: 0.19 },
    { name: "right-lower-arm", body: rightLowerArm, halfWidth: 0.055, halfHeight: 0.17 }
  ];
  for (const leg of legs) {
    const prefix = leg.side < 0 ? "left" : "right";
    byName[`${prefix}-upper-leg`] = { body: leg.upper };
    byName[`${prefix}-lower-leg`] = { body: leg.lower };
    byName[`${prefix}-foot`] = { body: leg.foot };
    pieces.push(
      { name: `${prefix}-upper-leg`, body: leg.upper, halfWidth: UPPER_HALF_WIDTH, halfHeight: UPPER_LENGTH / 2 },
      { name: `${prefix}-lower-leg`, body: leg.lower, halfWidth: LOWER_HALF_WIDTH, halfHeight: LOWER_LENGTH / 2 },
      { name: `${prefix}-foot`, body: leg.foot, halfWidth: FOOT_HALF_LENGTH, halfHeight: FOOT_HALF_HEIGHT }
    );
  }
  const jointMap = {
    ...upperJoints,
    leftHip: legs[0].hip,
    leftKnee: legs[0].knee,
    leftAnkle: legs[0].ankle,
    rightHip: legs[1].hip,
    rightKnee: legs[1].knee,
    rightAnkle: legs[1].ankle
  };
  return {
    hull,
    torso: hull,
    head,
    upperJoints,
    jointMap,
    byName,
    pieces,
    bodies,
    joints,
    legs,
    stanceTargets: [stanceCenterX - stanceHalfWidth, stanceCenterX + stanceHalfWidth],
    stanceHalfWidth,
    pelvisRatio,
    // Fall detection compares each foot's support normal against the local
    // terrain slope, so the rig carries the slope function it was built with.
    terrainAngleAt,
    terrainTiltBlend,
    stanceCenterBlend,
    mode: "active",
    stiffness: 1,
    stableTime: 0,
    walkDirection: 0,
    walkSpeed: 1.2,
    walkingPelvisRatio: 0.84,
    nextSwingIndex: 0,
    jumpPhase: "idle",
    jumpElapsed: 0,
    jumpAirborne: false,
    jumpLandContactTime: 0,
    jumping: false,
    limpElapsed: 0,
    falling: false,
    recovering: false,
    recoveryElapsed: 0,
    recoveryStableTime: 0,
    recoverySettleTime: 0,
    recoveryGroundTime: 0,
    noContactTime: 0,
    outsideSupportTime: 0,
    fallReason: null,
    hit(dv = Vec2(0, 0), targetBody = this.hull, impactPoint = null) {
      this.mode = "limp";
      this.stiffness = 0;
      this.falling = false;
      this.recovering = false;
      this.recoverySettleTime = 0;
      this.recoveryGroundTime = 0;
      this.walkDirection = 0;
      this.jumpPhase = "idle";
      this.jumpAirborne = false;
      this.jumpLandContactTime = 0;
      this.jumping = false;
      this.fallReason = "hit";
      for (const joint of this.joints) {
        joint.setMotorSpeed(0);
        joint.setMaxMotorTorque(0);
      }
      const mass = targetBody.getMass();
      targetBody.applyLinearImpulse(
        Vec2(dv.x * mass, dv.y * mass),
        impactPoint || targetBody.getWorldCenter(),
        true
      );
    }
  };
}

    // Release every joint motor. A limp rig must be genuinely limp: leaving the
    // motors energised holds the body in whatever pose it was last driven into,
    // which is why a killed worm used to freeze standing at attention.
    function releaseMotors(rig) {
      for (const joint of rig.joints) {
        joint.setMotorSpeed(0);
        joint.setMaxMotorTorque(0);
      }
    }

    // Undo the kinematic walking state. Walking pins the hull's rotation and turns
    // the feet into sensors; both are released by the stance controller, which stops
    // being called the moment a rig goes limp or dies. Without this a worm killed
    // mid-stride freezes standing at attention with non-colliding feet, and a blast
    // cannot tumble it.
    function releaseWalking(rig) {
      if (!rig || !rig.hull) return;
      if (rig.hull.isFixedRotation()) rig.hull.setFixedRotation(false);
      for (const leg of rig.legs) {
        const fixture = leg.foot.getFixtureList();
        if (fixture.isSensor()) fixture.setSensor(false);
      }
    }

    function isGroundContact(body) {
    for (let edge = body.getContactList(); edge; edge = edge.next) {
    if (edge.contact.isTouching()) {
      const a = edge.contact.getFixtureA().getBody();
      const b = edge.contact.getFixtureB().getBody();
      if ((a === body && b.isStatic()) || (b === body && a.isStatic())) return true;
    }
  }
  return false;
}

function footContactNormals(foot, terrainAngleAt) {
  const normals = [];
  const center = foot.getWorldCenter();
  const footAngle = foot.getAngle();
  // Half the foot's vertical extent, so a contact on the sole still counts.
  const downwardReach =
    Math.abs(Math.sin(footAngle)) * FOOT_HALF_LENGTH +
    Math.abs(Math.cos(footAngle)) * FOOT_HALF_HEIGHT;
  const slope = terrainAngleAt ? Math.abs(terrainAngleAt(foot.getPosition().x)) : 0;
  for (let edge = foot.getContactList(); edge; edge = edge.next) {
    const contact = edge.contact;
    if (!contact.isTouching()) continue;
    const fixtureA = contact.getFixtureA();
    const fixtureB = contact.getFixtureB();
    const bodyA = fixtureA.getBody();
    const bodyB = fixtureB.getBody();
    if (bodyA !== foot && bodyB !== foot) continue;
    const other = bodyA === foot ? bodyB : bodyA;
    if (!other.isStatic()) continue;
    const manifold = contact.getWorldManifold(null);
    if (!manifold?.normal) continue;

    // Only contacts at or below the top of the foot can be carrying it. A foot
    // jammed against the vertical wall of a fresh crater, or caught under an
    // overhang, touches on its toe or its upper surface; those are collisions,
    // not the ground the worm stands on. manifold.pointCount, not points.length,
    // is authoritative: the unused slot is left at (0, 0), which would otherwise
    // always satisfy a "below the foot" test.
    const count = manifold.pointCount ?? (manifold.points || []).length;
    const points = manifold.points || [];
    let supported = count === 0;
    for (let i = 0; i < count && i < points.length; i++) {
      const point = points[i];
      const y = point ? (point.y ?? point.getY?.()) : undefined;
      if (typeof y === "number" && y <= center.y + downwardReach) { supported = true; break; }
    }
    if (!supported) continue;

    const sign = bodyA === foot ? -1 : 1;
    const nx = manifold.normal.x * sign;
    const ny = manifold.normal.y * sign;
    if (ny <= 0) continue;

    // A real support normal is perpendicular to the surface under the foot, so it
    // should agree with the terrain slope. A normal that disagrees with the
    // terrain by a wide margin is the foot wedged on an edge or a wall, which is
    // a collision rather than a badly-placed foothold. Comparing against the
    // slope rather than a fixed vertical limit is what lets a worm stand legally
    // on a steep hillside while still catching a foot caught on a crater lip.
    const normalAngle = Math.atan2(Math.abs(nx), ny);
    if (Math.abs(normalAngle - slope) > SUPPORT_NORMAL_TOLERANCE) continue;

    normals.push(Vec2(nx, ny));
  }
  return normals;
}

function rigSupportBounds(walker) {
  const planted = walker.legs.filter(leg => isGroundContact(leg.foot));
  if (!planted.length) return null;
  const bounds = planted.map(leg => {
    const foot = leg.foot;
    const angle = foot.getAngle();
    const halfSpan = Math.abs(Math.cos(angle)) * FOOT_HALF_LENGTH +
      Math.abs(Math.sin(angle)) * FOOT_HALF_HEIGHT;
    return {
      min: foot.getPosition().x - halfSpan,
      max: foot.getPosition().x + halfSpan
    };
  });
  // The two committed stance targets define the support envelope while a
  // foot is transferring. They are fixed landing/stance locations, not a
  // continuously chasing COM target; include them alongside actual contact
  // patches so single-support gait phases are not mistaken for a fall.
  for (const targetX of walker.stanceTargets) {
    bounds.push({ min: targetX - FOOT_HALF_LENGTH, max: targetX + FOOT_HALF_LENGTH });
  }
  return {
    min: Math.min(...bounds.map(bound => bound.min)),
    max: Math.max(...bounds.map(bound => bound.max))
  };
}

function updateRigFallState(walker, deltaTime = FIXED_DT, jumping = false) {
  if (walker.mode === "limp") {
    walker.limpElapsed += deltaTime;
    walker.stiffness = 0;
    return { mode: walker.mode, stiffness: walker.stiffness, reason: walker.fallReason };
  }

  const normals = walker.legs.flatMap(leg =>
    footContactNormals(leg.foot, walker.terrainAngleAt));
  const badContact = normals.some(normal => {
    // footContactNormals has already agreed each contact with the local terrain,
    // so what is left is a genuine foothold. It is still a fall if the surface is
    // too steep for the ankle to lie flat on.
    const angleFromVertical = Math.atan2(Math.abs(normal.x), normal.y);
    return angleFromVertical > 50 * Math.PI / 180;
  });
  const contacts = walker.legs.map(leg => isGroundContact(leg.foot));
  const anyContact = contacts.some(Boolean);
  walker.noContactTime = anyContact || jumping ? 0 : walker.noContactTime + deltaTime;

  const support = rigSupportBounds(walker);
  const centerX = getRigCenterOfMassX(walker);
  // A moving biped can briefly project its COM beyond the planted foot while
  // transferring weight. Judge the predicted COM over the fall-detection
  // horizon so a corrective step that is already carrying it back is not
  // misclassified as an unrecoverable fall.
  const predictedCenterX = centerX + walker.hull.getLinearVelocity().x * 0.25;
  const outsideSupport = support !== null &&
    (predictedCenterX < support.min - 0.04 || predictedCenterX > support.max + 0.04);
  // An intentional jump has no planted support while airborne. Do not
  // interpret the expected COM/support separation as an uncontrolled fall.
  walker.outsideSupportTime = jumping
    ? 0
    : (outsideSupport ? walker.outsideSupportTime + deltaTime : 0);

  const torsoTilt = Math.abs(wrapAngle(walker.hull.getAngle()));
  let reason = null;
  if (badContact) reason = "foot-normal";
  else if (torsoTilt > Math.PI / 3) reason = "torso-tilt";
  else if (walker.outsideSupportTime > 0.25) reason = "outside-support";
  else if (!jumping && walker.noContactTime > 0.3) reason = "no-foot-contact";

  if (reason && !walker.falling) {
    walker.falling = true;
    walker.fallReason = reason;
    walker.limpElapsed = 0;
  }
  if (walker.falling) {
    walker.limpElapsed += deltaTime;
    walker.stiffness = Math.max(0, 1 - walker.limpElapsed / 0.1);
    if (walker.stiffness <= 0) walker.mode = "limp";
  }
  return { mode: walker.mode, stiffness: walker.stiffness, reason: walker.fallReason };
}

function hasRigGroundContact(walker) {
  return walker.bodies.some(body => {
    for (let edge = body.getContactList(); edge; edge = edge.next) {
      if (!edge.contact.isTouching()) continue;
      const a = edge.contact.getFixtureA().getBody();
      const b = edge.contact.getFixtureB().getBody();
      if ((a === body && b.isStatic()) || (b === body && a.isStatic())) return true;
    }
    return false;
  });
}

function rigIsStable(walker) {
  const support = rigSupportBounds(walker);
  if (!support || !walker.legs.some(leg => isGroundContact(leg.foot))) return false;
  // Stable means the main mass is upright, supported, and no longer moving
  // fast enough to make a turn unsafe. Arms and free limbs may still settle;
  // requiring every segment to be nearly motionless caused false lockouts.
  if (Math.abs(wrapAngle(walker.hull.getAngle())) > 0.35) return false;
  const hullVelocity = walker.hull.getLinearVelocity();
  if (hullVelocity.length() > 1.3 || Math.abs(walker.hull.getAngularVelocity()) > 2) return false;
  const centerX = getRigCenterOfMassX(walker);
  if (centerX < support.min - 0.04 || centerX > support.max + 0.04) return false;
  return walker.legs.some(leg => isGroundContact(leg.foot) &&
    leg.foot.getLinearVelocity().length() < 1.5 &&
    Math.abs(leg.foot.getAngularVelocity()) < 2.5
  );
}

function recoveryAssistForce(mass, heightError, gravity = GRAVITY, hasFootContact = true) {
  if (!hasFootContact) return 0;
  return Math.max(0, Math.min(1.3 * mass * gravity, heightError * mass * 8));
}


    function legIK(hip, foot, upperLength, lowerLength, bend = 1) {
  const dx = foot.x - hip.x;
  const dy = foot.y - hip.y;
  const rawDistance = Math.hypot(dx, dy);
  const minDistance = Math.abs(upperLength - lowerLength) + 1e-6;
  const maxDistance = (upperLength + lowerLength) * 0.999;
  const distance = Math.max(minDistance, Math.min(rawDistance, maxDistance));
  const direction = Math.atan2(dy, dx);
  const hipCos = Math.max(-1, Math.min(1,
    (upperLength * upperLength + distance * distance - lowerLength * lowerLength) /
    (2 * upperLength * distance)
  ));
  const kneeCos = Math.max(-1, Math.min(1,
    (upperLength * upperLength + lowerLength * lowerLength - distance * distance) /
    (2 * upperLength * lowerLength)
  ));
  const hipOffset = Math.acos(hipCos);
  const kneeInterior = Math.acos(kneeCos);
  return {
    thighDir: direction + bend * hipOffset,
    kneeRel: bend * (Math.PI - kneeInterior),
    distance: rawDistance
  };
}

function wrapAngle(angle) {
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
}

function driveJoint(joint, target, kp, wMax, tauMax, stiffness) {
  const error = wrapAngle(target - joint.getJointAngle());
  joint.setMotorSpeed(Math.max(-wMax, Math.min(wMax, kp * error)));
  joint.setMaxMotorTorque(tauMax * stiffness);
}

    function getRigCenterOfMassX(walker) {
  const bodies = walker.bodies ?? [walker.hull, ...walker.legs.flatMap(leg => [leg.upper, leg.lower, leg.foot])];
  let weightedX = 0;
  let totalMass = 0;
  for (const body of bodies) {
    const mass = body.getMass();
    weightedX += body.getWorldCenter().x * mass;
    totalMass += mass;
  }
  return totalMass > 0 ? weightedX / totalMass : walker.hull.getPosition().x;
}

    function requestJump(walker) {
      if (walker.mode !== "active" || walker.jumpPhase !== "idle") return false;
      if (walker.swingIndex !== undefined && walker.swingIndex !== null) return false;
      if (!walker.legs.every(leg => isGroundContact(leg.foot))) return false;
      walker.jumpPhase = "crouch";
      walker.jumpElapsed = 0;
      walker.jumpAirborne = false;
      walker.jumpLandContactTime = 0;
      walker.jumping = true;
      walker.walkDirection = 0;
      walker.swingIndex = null;
      walker.swingTime = 0;
      walker.swingAirborne = false;
      return true;
    }

    function stanceController(walker, heightAt, terrainAngleAt, stiffness = 1, balanceKp = 1.5, balanceKd = 0.06, ankleTorqueMax = 1.5, stepReach = 0.18, stepLookahead = 0.25, hipTorqueMax = 4, kneeTorqueMax = 4, swingHeight = 0.12, swingDuration = 0.2, stanceTorqueScale = 1, hipHeightBlend = 1, upperBodyTorqueScale = 1) {
  const { hull, legs } = walker;
  const centerX = getRigCenterOfMassX(walker);
  const predictedCenterX = centerX + hull.getLinearVelocity().x * stepLookahead;
  const halfStance = walker.stanceHalfWidth ?? 0.12;
  if (!walker.stanceTargets) {
    walker.stanceTargets = [centerX - halfStance, centerX + halfStance];
  }
  // Support is determined by feet that are actually touching terrain,
  // not by planned foot locations. A swing target is assigned once and held
  // until that foot lands, so it cannot chase the torso every physics step.
  const contacts = legs.map(leg => isGroundContact(leg.foot));
  if (walker.jumpPhase !== "idle") {
    walker.jumpElapsed += FIXED_DT;
    if (walker.jumpPhase === "crouch" && walker.jumpElapsed >= 0.12) {
      walker.jumpPhase = "extend";
      walker.jumpElapsed = 0;
    } else if (walker.jumpPhase === "extend" && walker.jumpElapsed >= 0.1) {
      // The knee motors create the crouch-to-extension motion. Apply the
      // resulting ground-reaction impulse coherently to every rig body so
      // the articulated character launches as one assembly rather than
      // stretching the torso away from its limbs.
      for (const body of walker.bodies) {
        body.applyLinearImpulse(
          Vec2(0, body.getMass() * JUMP_LAUNCH_DELTA_V),
          body.getWorldCenter(),
          true
        );
      }
      walker.jumpPhase = "air";
      walker.jumpElapsed = 0;
    } else if (walker.jumpPhase === "air") {
      if (!contacts.some(Boolean)) walker.jumpAirborne = true;
      if (walker.jumpAirborne && contacts.some(Boolean)) {
        // Preserve the first planted foot's actual landing point and bring the
        // other foot underneath the moving pelvis. Reusing takeoff coordinates
        // can leave both feet reaching behind the body after a long jump.
        // Hold both feet at their actual horizontal positions for the
        // landing phase. The swing foot may still be behind the pelvis after
        // flight; forcing it to a nominal stance offset can make the target
        // unreachable and leave the torso to collapse onto the terrain.
        walker.stanceTargets = walker.legs.map(leg => leg.foot.getPosition().x);
        walker.jumpPhase = "land";
        walker.jumpElapsed = 0;
        walker.jumpLandContactTime = 0;
      }
    } else if (walker.jumpPhase === "land") {
      walker.jumpLandContactTime = contacts.every(Boolean)
        ? walker.jumpLandContactTime + FIXED_DT
        : 0;
      if (walker.jumpLandContactTime >= 0.1) {
        walker.jumpPhase = "idle";
        walker.jumpElapsed = 0;
        walker.jumpAirborne = false;
        walker.jumpLandContactTime = 0;
        walker.jumping = false;
      }
    }
  }

  // During landing, keep an unplanted foot over its current horizontal
  // position and lower it toward the terrain. Once planted, its x target is
  // held, so the second foot can find support without dragging the first.
  if (walker.jumpPhase === "land") {
    for (let i = 0; i < legs.length; i++) {
      if (!contacts[i]) walker.stanceTargets[i] = legs[i].foot.getPosition().x;
    }
  }

  const walkDirection = Math.sign(walker.walkDirection || 0);
  // Walking is driven kinematically. A force-driven hull cannot walk: the
  // planted foot has friction 0.9 and the leg motors are velocity servos, so
  // the stance leg brakes the hull as hard as the walk force pushes it. The
  // measured ceiling for any force or velocity servo was ~0.2 u/s against a
  // 3.4 u/s target. Instead the hull is translated directly and the legs are
  // posed to follow it, which is also how the original game reads on screen.
  //
  // This must be false whenever the rig is not actively walking under its own
  // power. A limp or tumbling rig keeps its last walkDirection, and if the
  // kinematic state were derived from that alone the corpse would stay pinned
  // upright and its feet would stay non-colliding — a worm killed mid-stride
  // would freeze standing at attention, and a blast would not tumble it.
  const walkingNow = walkDirection !== 0 &&
    walker.jumpPhase === "idle" &&
    walker.mode === "active" &&
    !walker.falling;
  // Feet become sensors while walking so they cannot anchor the hull. They
  // still report contacts, which is all the gait needs to sequence steps. This
  // is tied to walkingNow, not to walkDirection: a jump keeps the feet solid so
  // the rig can land on them, and a corpse needs them solid to rest on.
  for (const leg of legs) {
    const fixture = leg.foot.getFixtureList();
    if (fixture.isSensor() !== walkingNow) fixture.setSensor(walkingNow);
  }
  // The hull is held upright while walking. Translating it directly leaves
  // nothing to resist the reaction torque from the swinging legs, so the torso
  // rotated steadily to ~1.1 rad and tripped the torso-tilt fall check. The
  // legs still drive to their IK targets, which is what keeps the pose; only
  // the hull's rotation is pinned.
  if (hull.isFixedRotation() !== walkingNow) hull.setFixedRotation(walkingNow);
  if (walkingNow) {
    const terrainAngle = terrainAngleAt(hull.getPosition().x);
    const tangent = Vec2(Math.cos(terrainAngle), Math.sin(terrainAngle));
    // The hull cannot outrun the legs. Each swing advances the stance by one
    // stride, so the gait tops out near stride / swingDuration; commanding more
    // than that just slides the hull out from under the feet, which showed up
    // as 2-3 swings instead of 23. Cap the commanded speed at a fraction of
    // that ceiling so the feet always keep up.
    const gaitCeiling = GAIT_SPEED_SAFETY * MINIMUM_WALKING_STRIDE / swingDuration;
    const speed = walkDirection * Math.min(walker.walkSpeed || 3.4, gaitCeiling);
    // Set the velocity rather than teleporting the hull: fall detection and
    // the stance controller both read getLinearVelocity(), and a teleport
    // leaves it at zero, which reads as a rig that is not moving.
    hull.setLinearVelocity(Vec2(tangent.x * speed, tangent.y * speed));
  }

  if (walker.swingIndex !== undefined && walker.swingIndex !== null) {
    walker.swingTime = (walker.swingTime || 0) + FIXED_DT;
    if (!contacts[walker.swingIndex]) walker.swingAirborne = true;
    // A swing must always be able to finish. If the foot never registers a
    // contact the swing used to hang forever, and because the lift is
    // sin(progress * PI) with progress clamped at 1, the foot was then held at
    // zero lift and could never touch down. The timeout breaks that deadlock.
    const swingExpired = walker.swingTime > swingDuration * 3;
    if ((walker.swingAirborne && contacts[walker.swingIndex] && walker.swingTime > 0.1) || swingExpired) {
      walker.swingIndex = null;
      walker.swingTime = 0;
      walker.swingAirborne = false;
    }
  }
  if (walker.swingIndex === undefined || walker.swingIndex === null) {
    if (walkDirection && walker.jumpPhase === "idle" && contacts.some(Boolean)) {
      let swingIndex = walker.nextSwingIndex ?? 0;
      if (!contacts[swingIndex]) swingIndex = 1 - swingIndex;
      if (contacts[swingIndex]) {
        // The hull is driven at a fixed speed while walking, so the stride is
        // simply the step reach. It must never scale with measured speed: that
        // made the gait self-locking, because a stopped rig placed its next
        // foot exactly where it already stood and could never start again.
        const stride = Math.max(stepReach, MINIMUM_WALKING_STRIDE);
        walker.swingIndex = swingIndex;
        walker.swingTime = 0;
        walker.swingAirborne = false;
        walker.stanceTargets[swingIndex] = predictedCenterX + walkDirection * stride;
        walker.nextSwingIndex = 1 - swingIndex;
      }
    } else if (!walkDirection && walker.jumpPhase === "idle") {
      const planted = legs
        .map((leg, i) => contacts[i] ? leg.foot : null)
        .filter(foot => foot !== null);
      if (planted.length) {
        const bounds = planted.map(foot => {
          const angle = foot.getAngle();
          const halfSpan = Math.abs(Math.cos(angle)) * FOOT_HALF_LENGTH +
            Math.abs(Math.sin(angle)) * FOOT_HALF_HEIGHT;
          return {
            min: foot.getPosition().x - halfSpan,
            max: foot.getPosition().x + halfSpan
          };
        });
        const minFootX = Math.min(...bounds.map(bound => bound.min));
        const maxFootX = Math.max(...bounds.map(bound => bound.max));
        // An idle balancing step must move BOTH targets together. Moving only
        // one foot leaves the stance wider than stanceHalfWidth and the rig
        // tips over on the uneven legs it just created.
        if (predictedCenterX < minFootX - 0.04) {
          walker.swingIndex = 0;
          walker.swingTime = 0;
          walker.swingAirborne = false;
          walker.stanceTargets[0] = predictedCenterX - halfStance;
          walker.stanceTargets[1] = predictedCenterX + halfStance;
        } else if (predictedCenterX > maxFootX + 0.04) {
          walker.swingIndex = 1;
          walker.swingTime = 0;
          walker.swingAirborne = false;
          walker.stanceTargets[0] = predictedCenterX - halfStance;
          walker.stanceTargets[1] = predictedCenterX + halfStance;
        }
      }
    }
  }
  const footTargets = walker.stanceTargets.map((x, i) => {
    if (walker.jumpPhase === "air") {
      return {
        x: hull.getPosition().x + legs[i].side * 0.12,
        y: hull.getPosition().y - 0.42
      };
    }
    const swing = walker.swingIndex === i;
    const progress = swing ? Math.min(1, (walker.swingTime || 0) / swingDuration) : 0;
    const lift = swing ? Math.sin(progress * Math.PI) * swingHeight : 0;    // A column carved through has no surface. Hold the last known height for
    // this foot rather than inventing a target at the world floor.
    if (!groundPresent(walker, x)) {
      walker.lastFootY = walker.lastFootY || [];
      return { x, y: (walker.lastFootY[i] ?? hull.getPosition().y) + lift };
    }
    const y = heightAt(x) + FOOT_HALF_HEIGHT * 2;
    walker.lastFootY = walker.lastFootY || [];
    walker.lastFootY[i] = y;
    return { x, y: y + lift };
  });
  const terrainReferenceAngle = terrainAngleAt(hull.getPosition().x) * (walker.terrainTiltBlend ?? 0);
  const walking = walkDirection !== 0 && walker.jumpPhase === "idle";
  const pelvisRatio = walking
    ? (walker.walkingPelvisRatio ?? 0.82)
    : (walker.pelvisRatio ?? 0.95);
  const pelvisGround = lowestGround(walker, heightAt, walker.stanceTargets);
  const pelvisTargetY = (pelvisGround === null
    ? hull.getPosition().y
    : pelvisGround + FOOT_HALF_HEIGHT * 2) + pelvisRatio * (UPPER_LENGTH + LOWER_LENGTH);
  const hipTargets = [];
  const kneeTargets = [];
  const ankleTargets = [];
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    const target = footTargets[i];
    const swing = walker.swingIndex === i;
    const legStiffness = stiffness * (swing ? 1 : stanceTorqueScale);
    const terrainAngle = terrainAngleAt(target.x);
    // Keep the swing lift calculated above. The IK target is the ankle joint
    // anchor (the top of the foot), so its planted height is surface + 2h.
    const actualHip = hull.getWorldPoint(Vec2(leg.side * HIP_X, HIP_Y));
    // Keep the IK target tied to the stance pelvis-height reference.
    const virtualHipY = pelvisTargetY + leg.side * HIP_X * Math.sin(hull.getAngle());
    const hipWorld = Vec2(
      actualHip.x,
      actualHip.y + (virtualHipY - actualHip.y) * hipHeightBlend
    );
    const ankleTarget = Vec2(target.x, target.y);
    const solution = legIK(hipWorld, ankleTarget, leg.upperLength, leg.lowerLength, leg.bend);

    // Box long axes point down at body angle zero. Convert the IK's
    // mathematical +X segment direction into Planck body/joint angles.
    const upperBodyAngle = solution.thighDir + Math.PI / 2;
    const lowerBodyAngle = solution.thighDir - solution.kneeRel + Math.PI / 2;
    // Joint-only torso stabilization: positive torso angle/velocity biases
    // both hip targets so their motor reaction applies counter-torque to hull.
    const torsoTilt = wrapAngle(hull.getAngle() - terrainReferenceAngle);
    // Keep balance feedback corrective but bounded. Large torso angles
    // during a jump landing must not rotate the thighs sideways and prevent
    // the feet from reaching the ground.
    // Hip motors counter-rotate the torso through their reaction torque.
    // Keep this feedback deliberately modest so the stance controller settles
    // instead of continually hunting around its target.
    const rawBalanceCorrection =
      balanceKp * torsoTilt + balanceKd * hull.getAngularVelocity();
    const balanceCorrection = walker.jumpPhase === "idle"
      ? rawBalanceCorrection
      : Math.max(-0.35, Math.min(0.35, rawBalanceCorrection));
    const hipTarget = wrapAngle(
      upperBodyAngle - hull.getAngle() + balanceCorrection
    );
    let kneeTarget = wrapAngle(lowerBodyAngle - upperBodyAngle);
    let kneeTorque = kneeTorqueMax;
    let hipTorque = hipTorqueMax;
    if (walker.jumpPhase === "crouch") {
      kneeTarget = wrapAngle(kneeTarget + leg.bend * 0.5);
    } else if (walker.jumpPhase === "extend") {
      kneeTarget = leg.bend * 0.02;
      kneeTorque = kneeTorqueMax * 2;
    } else if (walker.jumpPhase === "air") {
      kneeTarget = wrapAngle(kneeTarget + leg.bend * 0.4);
    } else if (walker.jumpPhase === "land") {
      // Recover to the normal IK extension after the first contact rather
      // than holding the knees in a permanently deep landing crouch.
      kneeTorque = kneeTorqueMax * 1.5;
      hipTorque = hipTorqueMax * 2;
    }
    hipTargets.push(hipTarget);
    kneeTargets.push(kneeTarget);
    // While walking the hull is translated directly, so the legs must keep
    // driving to their IK targets or the pose collapses. They are what holds
    // the figure together against the hull's fixed rotation.
    driveJoint(leg.hip, hipTarget, 13, 4, hipTorque, legStiffness);
    driveJoint(leg.knee, kneeTarget, 15, 5, kneeTorque, legStiffness);

    const desiredFootAngle = terrainAngle;
    const ankleTargetAngle = wrapAngle(desiredFootAngle - leg.lower.getAngle());
    ankleTargets.push(ankleTargetAngle);
    driveJoint(leg.ankle, ankleTargetAngle, 12, 3, ankleTorqueMax, legStiffness);
  }

  // Keep the head and arms in a neutral, articulated carry pose. These joints
  // use the same bounded motor driver as the lower body.
  for (const [name, joint] of Object.entries(walker.upperJoints ?? {})) {
    const torque = (name === "neck" ? 1 : name.includes("Shoulder") ? 0.9 : 0.7) * upperBodyTorqueScale;
    driveJoint(joint, 0, 8, 4, torque, stiffness);
  }

  return {
    targets: footTargets,
    contacts: legs.map(leg => isGroundContact(leg.foot)),
    hipTargets,
    kneeTargets,
    ankleTargets,
    hipAngles: legs.map(leg => leg.hip.getJointAngle())
  };
}

    return {
      createStanceRig,
      stanceController,
      requestJump,
      updateRigFallState,
      rigIsStable,
      recoveryAssistForce,
      hasRigGroundContact,
      footContactNormals,
      rigSupportBounds,
      getRigCenterOfMassX,
      wrapAngle,
      legIK,
      driveJoint,
      isGroundContact,
      releaseMotors,
      releaseWalking,
      constants: {
        torsoHalfWidth: TORSO_HALF_WIDTH,
        torsoHalfHeight: TORSO_HALF_HEIGHT,
        hipX: HIP_X,
        hipY: HIP_Y,
        upperLength: UPPER_LENGTH,
        lowerLength: LOWER_LENGTH,
        footHalfLength: FOOT_HALF_LENGTH,
        footHalfHeight: FOOT_HALF_HEIGHT
      }
    };
  }

  return { create };
});
