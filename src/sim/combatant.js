(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.Combatant = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // One combatant is one articulated rig, alive from spawn to death. There is no
  // single-body "active" mode and no ragdoll handoff: a hit is an impulse, not a
  // state change. The rig is always simulated; "standing" only means the stance
  // controller is driving the joints.
  const STANDING = "standing";
  const TUMBLING = "tumbling";
  const DOWN = "down";

  // Filter group shared by every corpse. In planck two bodies only skip collision
  // when their group indices are equal and non-zero, so "dead" needs one shared
  // index that no living rig uses (those are -1..-8). Terrain has group 0 and so
  // still collides, which is what makes corpses settle on the ground.
  const CORPSE_GROUP = -1000;

  // Grace period after a rig is built or rebuilt during which a fall is not
  // declared. A new rig is placed upright onto sloped ground and always rocks
  // for a moment while it settles.
  const SPAWN_GRACE_SECONDS = 0.6;

  // Tuning. These are arcade values, not physically derived: a slightly stiff
  // ragdoll reads better and stands far more reliably than an accurate one.
  const TUNING = Object.freeze({
    // How hard the torso is held upright, scaled by hull mass.
    balanceKp: 9,
    balanceKd: 2.2,
    balanceTorqueLimit: 0.85,
    // Lateral hold: keep the torso over the stance centre so the rig does not
    // creep downhill until its centre of mass leaves the support polygon.
    holdKp: 7,
    holdDp: 12,
    holdForceLimit: 0.9,
    // Ramp back to full drive after the rig has settled.
    recoverSeconds: 0.55,
    // Settle thresholds for leaving TUMBLING.
    settleSpeed: 0.55,
    settleSpin: 1.6,
    settleContactSeconds: 0.22,
    // Give up on waiting for a quiet settle and get up deliberately.
    forcedRecoverSeconds: 4.0,
    // A corpse is frozen once it has been this still for this long, so a settled
    // body stops costing solver time and stops twitching. A limp ragdoll takes
    // several seconds to stop rocking, so these are looser than the thresholds
    // used to decide a live rig has settled.
    corpseRestSpeed: 0.25,
    corpseRestSpin: 0.6,
    corpseRestSeconds: 0.6,
    // A dead body does not bounce. Damping is what lets a corpse settle instead
    // of jittering on the terrain chain forever.
    corpseLinearDamping: 1.6,
    corpseAngularDamping: 2.4
  });

  function create(Planck, world, CharacterRig, options = {}) {
    const Vec2 = Planck.Vec2;
    const GRAVITY = options.gravity ?? 10;
    const heightAt = options.heightAt || (() => 0);
    const hasGround = options.hasGround || (() => false);
    const terrainAngleAt = options.terrainAngleAt || (() => 0);
    const settingsForX = options.settingsForX || (() => ({}));
    const isOccupied = options.isOccupied || (() => false);
    const team = options.team ?? 0;
    const number = options.number ?? 1;
    const collisionGroup = options.collisionGroup ?? -1;
    const worldWidth = options.worldWidth || 24;

    const state = {
      team, number, collisionGroup,
      rig: null,
      mode: STANDING,
      stiffness: 1,
      grounded: false,
      eliminated: false,
      // How long the rig has been continuously grounded and still. canMove()
      // gates locomotion on it, so it must exist from construction or the
      // comparison is NaN and locomotion never unlocks.
      stableTime: 0,
      settleTime: 0,
      tumbleTime: 0,
      // A freshly built rig has its feet on the terrain but its upper bodies are
      // still in the nominal stance, so on a slope it drops a few centimetres and
      // rocks. That is not a knock-down, and treating it as one would burn a
      // rebuild on every spawn. Fall detection is suppressed for this long after
      // a build while the balance controller settles the rig.
      settleGrace: SPAWN_GRACE_SECONDS,
      corpseRestTime: 0,
      corpseFrozen: false,
      recovering: false,
      recoverElapsed: 0,
      righted: false
    };

    function standableX(originX) {
      const center = Math.max(0.35, Math.min(worldWidth - 0.35, originX));
      const offsets = [0];
      for (let i = 1; i <= 24; i++) offsets.push(i * 0.15, -i * 0.15);
      for (const offset of offsets) {
        const x = center + offset;
        if (x < 0.35 || x > worldWidth - 0.35) continue;
        if (!hasGround(x)) continue;
        if (Math.abs(terrainAngleAt(x)) > 50 * Math.PI / 180) continue;
        if (isOccupied(x, state)) continue;
        return x;
      }
      return center;
    }

    function buildRig(x) {
      const settings = settingsForX(x);
      const rig = CharacterRig.createStanceRig(
        world, x, heightAt, terrainAngleAt,
        settings.stanceHalfWidth ?? 0.12,
        settings.pelvisRatio ?? 0.95,
        0, 0, 0.6,
        settings.bendMode ?? "side",
        settings.highSideBend ?? 0.4,
        settings.lowSideBend ?? 1,
        collisionGroup
      );
      rig.settings = settings;
      rig.hasGround = hasGround;
      rig.walkSpeed = options.walkSpeed ?? 0.45;
      rig.walkDirection = 0;
      rig.mode = "active";
      rig.falling = false;
      rig.stiffness = 1;
      rig.stanceTargets = rig.legs.map(leg => leg.foot.getPosition().x);
      rig.noContactTime = 0;
      rig.outsideSupportTime = 0;
      rig.limpElapsed = 0;
      for (const piece of rig.pieces) {
        piece.body.setUserData({ kind: "character", team, number, part: piece.name });
      }
      return rig;
    }

    function placeAt(x) {
      if (state.rig) for (const body of state.rig.bodies) world.destroyBody(body);
      state.rig = buildRig(x);
      state.mode = STANDING;
      state.stiffness = 1;
      state.settleTime = 0;
      state.tumbleTime = 0;
      state.recovering = false;
      state.recoverElapsed = 0;
      state.righted = false;
      state.grounded = false;
      state.stableTime = 0;
      state.settleGrace = SPAWN_GRACE_SECONDS;
    }

    const spawnX = options.x ?? 0;
    placeAt(hasGround(spawnX) ? spawnX : standableX(spawnX));

    // The torso is the heaviest piece, so holding it upright is enough to keep
    // the assembly standing. The target is true vertical, not the terrain
    // normal: the rig is built upright (terrainTiltBlend 0) and each foot is
    // placed independently by heightAt, so on a hill the stance straddles the
    // slope while the body stays plumb. Targeting the slope angle here instead
    // asks the torso to lean while the legs are built straight, and the two
    // fight until the rig topples.
    //
    // Measured contribution: none yet. Removing the torque below changes neither
    // the idle tipover count (2 either way over 40 combatant-minutes) nor blast
    // recovery (24/24 upright, 31 vs 32 ticks). It is kept because it is the only
    // thing holding the torso plumb by design rather than by luck, and because
    // Sprint 3 is where ragdoll feel gets tuned. If Sprint 3 cannot show it
    // earning its place, delete it rather than leave it as decoration.
    //
    // The lateral hold below is the piece that measurably works: without it the
    // same run goes from 2 tipovers to 12.
    function applyBalance() {
      const rig = state.rig;
      const hull = rig.hull;
      const angle = CharacterRig.wrapAngle(hull.getAngle());
      const spin = hull.getAngularVelocity();
      const mass = hull.getMass();
      const limit = mass * GRAVITY * TUNING.balanceTorqueLimit;

      // Torque holds the torso plumb.
      if (Math.abs(angle) > 0.02 || Math.abs(spin) > 0.2) {
        const torque = -angle * TUNING.balanceKp * mass - spin * TUNING.balanceKd * mass;
        hull.applyTorque(Math.max(-limit, Math.min(limit, torque)), true);
      }

      // Torque alone cannot stop a rig drifting downhill: on a slope gravity's
      // tangential component pushes the whole assembly until the centre of mass
      // leaves the support polygon and it topples. Hold the hull over the stance
      // centre with a velocity servo on the linear velocity instead. This is what
      // a person does when standing on a hill, and it is what keeps the rig on
      // its feet instead of relying on a rebuild every few seconds.
      const stanceCenter = (rig.stanceTargets[0] + rig.stanceTargets[1]) / 2;
      const offset = hull.getPosition().x - stanceCenter;
      const velocity = hull.getLinearVelocity();
      const targetVelocity = -offset * TUNING.holdKp;
      const desired = targetVelocity - velocity.x;
      const maxImpulse = mass * GRAVITY * TUNING.holdForceLimit * (1 / 50);
      const impulse = Math.max(-maxImpulse, Math.min(maxImpulse, desired * mass * TUNING.holdDp));
      // Applied at the hull's centre so it translates without adding spin, which
      // the torque above would then have to fight.
      hull.applyLinearImpulse(Vec2(impulse, 0), hull.getWorldCenter(), true);
    }

    // A corpse is a state, not a deletion: the bodies stay so the player can see
    // what happened. But a settled corpse must stop costing anything, and it
    // measurably does: 4 corpses take the step from 7.1 ms to 11.3 ms.
    //
    // Sleeping cannot be used for this. planck's Contact.update wakes any body
    // with a touching contact on every step, and a corpse is always touching the
    // ground, so setAwake(false) is undone immediately. Converting the bodies to
    // static is what actually stops them: a static body is not integrated and
    // generates no solver work, and the corpse is already at rest so nothing is
    // lost visually.
    //
    // Three things this has to get right, each of which was a reproduced defect:
    //  - It must re-arm. A terrain rebuild destroys and recreates the ground
    //    body, and planck wakes every body touching it, so a frozen corpse is
    //    woken by the first explosion after a death.
    //  - It must use the *fastest* body, not the average. One limb still swinging
    //    at 1.4 u/s is invisible in a mean over twelve bodies.
    //  - It must require ground contact, or a corpse freezes while still sliding
    //    down a slope.
    function settleCorpse(dt) {
      const rig = state.rig;
      if (!rig) return;

      if (state.corpseFrozen) {
        // Re-arm if anything woke the bodies back up.
        if (rig.bodies.some(body => body.isDynamic())) {
          state.corpseFrozen = false;
          state.corpseRestTime = 0;
        } else {
          return;
        }
      }

      const { fastest, fastestSpin } = motion();
      const still = fastest < TUNING.corpseRestSpeed &&
        fastestSpin < TUNING.corpseRestSpin &&
        anyContact();
      state.corpseRestTime = still ? state.corpseRestTime + dt : 0;
      if (state.corpseRestTime < TUNING.corpseRestSeconds) return;

      state.corpseFrozen = true;
      for (const body of rig.bodies) {
        body.setLinearVelocity(Vec2(0, 0));
        body.setAngularVelocity(0);
        body.setStatic();
      }
    }

    function anyContact() {
      return CharacterRig.hasRigGroundContact(state.rig);
    }

    function motion() {
      const rig = state.rig;
      let speed = 0;
      let spin = 0;
      let fastest = 0;
      let fastestSpin = 0;
      for (const body of rig.bodies) {
        const bodySpeed = body.getLinearVelocity().length();
        const bodySpin = Math.abs(body.getAngularVelocity());
        speed += bodySpeed;
        spin += bodySpin;
        if (bodySpeed > fastest) fastest = bodySpeed;
        if (bodySpin > fastestSpin) fastestSpin = bodySpin;
      }
      return {
        speed: speed / rig.bodies.length,
        spin: spin / rig.bodies.length,
        // A mean hides one limb still swinging, which is exactly the case a
        // corpse freeze must not mistake for "at rest".
        fastest,
        fastestSpin
      };
    }

    // Put the rig back on its feet. This is the same idea as Worms snapping a
    // worm to its standing pose after a hit: an articulated rig that has
    // collapsed into a pile cannot reliably stand itself back up with motors
    // alone. Translating the pile is not enough — the limbs stay wherever they
    // fell — so the rig is rebuilt in a clean stance. The corpse path never
    // calls this: a dead rig stays down.
    function rightRig() {
      const originX = state.rig.hull.getPosition().x;
      placeAt(standableX(originX));
    }

    // The only thing that makes the rig stand up. Runs every tick; stiffness
    // only drops while the rig is recovering from a stumble.
    // Balance torque now lives inside stanceController so every caller gets it.
    function driveStance(direction) {
      const rig = state.rig;
      const settings = rig.settings;
      rig.walkDirection = direction || 0;
      CharacterRig.stanceController(
        rig, heightAt, terrainAngleAt, state.stiffness,
        3.5, 0.06, 1.5,
        settings.stepReach ?? 0.12,
        settings.stepLookahead ?? 0.25,
        6, 6,
        settings.swingHeight ?? 0.12,
        settings.swingDuration ?? 0.2,
        1,
        settings.hipHeightBlend ?? 1,
        settings.upperBodyTorqueScale ?? 1
      );
    }

    function beginTumble() {
      if (state.eliminated || state.mode === DOWN) return;
      state.mode = TUMBLING;
      state.stiffness = 0;
      state.tumbleTime = 0;
      state.settleTime = 0;
      state.recovering = false;
      state.recoverElapsed = 0;
      state.rig.mode = "limp";
      state.rig.falling = true;
      state.rig.stiffness = 0;
      // A tumbling rig must not keep walking. The stance controller is what
      // releases the kinematic hull, so leaving a direction set here would keep
      // the torso pinned upright through the whole explosion.
      state.rig.walkDirection = 0;
      CharacterRig.releaseWalking(state.rig);
    }

    function update(dt = 1 / 50, direction = null) {
      if (!state.rig) return;
      // A corpse still needs ticking: it has to be frozen once it comes to rest.
      if (state.mode === DOWN) {
        state.stiffness = 0;
        settleCorpse(dt);
        return;
      }
      if (state.eliminated) return;

      const contacts = state.rig.legs.map(leg => CharacterRig.isGroundContact(leg.foot));
      state.grounded = contacts.some(Boolean);

      if (state.mode === TUMBLING) {
        state.tumbleTime += dt;
        const { speed, spin } = motion();
        const settled = anyContact() && speed < TUNING.settleSpeed && spin < TUNING.settleSpin;
        state.settleTime = settled ? state.settleTime + dt : 0;
        if (state.settleTime < TUNING.settleContactSeconds &&
            state.tumbleTime <= TUNING.forcedRecoverSeconds) {
          state.stiffness = 0;
          return;
        }
      }

      // Rebuild the rig when the rig has been knocked over, then ramp the drive
      // back in. The rig is rebuilt rather than motor-ed upright: a collapsed
      // pile with collideConnected:false is physically tangled and cannot get up.
      // rightRig() replaces state.rig, so everything below must re-read it.
      if (state.mode === TUMBLING) {
        state.mode = STANDING;
        state.recovering = true;
        state.recoverElapsed = 0;
        state.stiffness = 0;
        state.righted = false;
        rightRig();
      }

      if (state.recovering) {
        state.recoverElapsed += dt;
        state.stiffness = Math.min(1, state.recoverElapsed / TUNING.recoverSeconds);
        if (state.stiffness >= 1) {
          state.recovering = false;
          state.recoverElapsed = 0;
        }
      }

      const rig = state.rig;
      // A stumble is a temporary reduction in drive, never a one-way door.
      // This is what stops an always-on ragdoll from locking into "limp".
      const fall = CharacterRig.updateRigFallState(rig, dt, rig.jumping);
      if (state.settleGrace > 0) {
        state.settleGrace = Math.max(0, state.settleGrace - dt);
        // Only the marginal stumble reasons are suppressed while a fresh rig
        // settles. A real topple (torso past 60 degrees) still counts, so a bad
        // spawn cannot silently leave a rig lying on the ground.
        const marginal = fall.reason === "outside-support" ||
          fall.reason === "no-foot-contact" || fall.reason === "foot-normal";
        if (fall.reason && !marginal) {
          beginTumble();
          return;
        }
      } else if (fall.reason) {
        beginTumble();
        return;
      }

      applyBalance();
      // A tumbling rig must not keep walking. The stance controller is what
      // releases the kinematic hull and the sensor feet, so driving it while
      // tumbling would keep the torso pinned upright through the explosion.
      if (direction && state.mode === STANDING) {
        driveStance(direction);
      } else {
        // Releasing the movement key is the most common exit from walking, and
        // it must release the kinematic state too. Clearing walkDirection alone
        // left the hull pinned and the feet non-colliding, so the rig sank into
        // a permanent crouch with no tumble and no recovery.
        rig.walkDirection = 0;
        CharacterRig.releaseWalking(rig);
      }
    }

    // An explosion. Impulse every piece so the rig tumbles limb-by-limb, then
    // let it settle and get back up on its own.
    function applyBlast(origin, strength, radius, directPoint = null) {
      const rig = state.rig;
      if (!rig || state.mode === DOWN) return;
      for (const piece of rig.pieces) {
        const body = piece.body;
        const center = body.getWorldCenter();
        const dx = center.x - origin.x;
        const dy = center.y - origin.y;
        const distance = Math.max(0.1, Math.hypot(dx, dy));
        const falloff = Math.max(0, 1 - distance / radius);
        if (falloff <= 0) continue;
        const deltaV = strength * falloff;
        const mass = body.getMass();
        body.applyLinearImpulse(
          Vec2((dx / distance * deltaV) * mass, (dy / distance * deltaV + 0.4 * falloff) * mass),
          directPoint && body === rig.hull ? directPoint : center,
          true
        );
      }
      beginTumble();
    }

    function applyImpulse(impulse) {
      const rig = state.rig;
      if (!rig || state.mode === DOWN) return;
      const hullMass = rig.hull.getMass();
      for (const body of rig.bodies) {
        const share = body.getMass() / hullMass;
        body.applyLinearImpulse(
          Vec2(impulse.x * share, impulse.y * share),
          body.getWorldCenter(), true
        );
      }
      beginTumble();
    }

    function setMove(direction) {
      if (state.eliminated || state.mode !== STANDING) return false;
      state.rig.walkDirection = Math.max(-1, Math.min(1, Math.sign(direction || 0)));
      return state.grounded;
    }

    function jump() {
      if (state.eliminated || state.mode !== STANDING) return false;
      if (!CharacterRig.requestJump(state.rig)) return false;
      state.grounded = false;
      return true;
    }

    function kill() {
      state.eliminated = true;
      state.mode = DOWN;
      state.stiffness = 0;
      if (!state.rig) return;
      state.rig.mode = "limp";
      state.rig.falling = true;
      state.rig.stiffness = 0;
      // A corpse must not keep walking. The stance controller is what releases
      // the kinematic hull and the sensor feet, and it is never called again
      // once the rig is down, so a worm killed mid-stride would otherwise
      // freeze standing at attention with non-colliding feet.
      state.rig.walkDirection = 0;
      // A corpse must actually go limp. Without this the joint motors stay
      // energised at whatever torque the last stance drive left on them, and the
      // body is held in its standing pose — a killed worm freezes at attention.
      CharacterRig.releaseMotors(state.rig);
      CharacterRig.releaseWalking(state.rig);
      // A dead body does not bounce. Heavy damping is what lets a corpse settle
      // instead of jittering: a thin limb wedged against the terrain chain
      // oscillates between 0.1 and 0.8 u/s indefinitely, which would keep the
      // freeze from ever engaging.
      for (const body of state.rig.bodies) {
        body.setLinearDamping(TUNING.corpseLinearDamping);
        body.setAngularDamping(TUNING.corpseAngularDamping);
      }
      // A corpse should not shove the living around. In planck a filter group is
      // only non-colliding against an *identical* group index, so a corpse needs
      // its own shared index; the living use -1..-8 and would otherwise still
      // collide with it.
      for (const body of state.rig.bodies) {
        for (let fixture = body.getFixtureList(); fixture; fixture = fixture.getNext()) {
          fixture.setFilterGroupIndex(CORPSE_GROUP);
        }
      }
    }

    function destroy() {
      if (state.rig) for (const body of state.rig.bodies) world.destroyBody(body);
      state.rig = null;
      state.eliminated = true;
      state.mode = DOWN;
    }

    // Object.assign would *invoke* the getters below and copy the resulting
    // value, freezing `body` to the hull that existed at construction. rightRig()
    // destroys and rebuilds that hull, so every consumer would then read a ghost
    // body. Define the accessors on the returned object instead of copying them.
    return Object.defineProperties(state, Object.getOwnPropertyDescriptors({
      get body() { return state.rig ? state.rig.hull : null; },
      get hasRig() { return Boolean(state.rig); },
      update, applyBlast, applyImpulse, setMove, jump, kill, destroy, standableX, placeAt,
      get facing() {
        return state.rig && state.rig.walkDirection
          ? Math.sign(state.rig.walkDirection)
          : (team === 0 ? 1 : -1);
      }
    }));
  }

  return { create, TUNING, STANDING, TUMBLING, DOWN };
});
