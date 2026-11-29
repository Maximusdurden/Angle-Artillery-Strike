# Physics harness

## Current architecture

The headless Planck.js harness contains two separate physics experiments:

1. **Reference locomotion model** — a port of the lower-body control pattern from Gymnasium's Box2D BipedalWalker. It is retained as a known-good motor/gait reference and runs the existing seeded slope and uneven-terrain locomotion cases.
2. **Character-proportion stance rig** — a separate upright torso with two upper legs, two lower legs, and two articulated feet. Its dimensions and joint limits are based on the production ragdoll geometry in `src/character-rig.js`. It uses the shared joint driver, two-bone IK, terrain-derived pelvis target height, planted foot targets, contact-aware support checks, and a lifted swing target when the center of mass leaves the support interval.

The stance rig has six revolute joints: hips, knees, and ankles. The ankle limits are ±0.6 radians and the feet use high friction. All motor commands pass through the same bounded, stiffness-scaled joint driver:

```js
function driveJoint(j, target, kp, wMax, tauMax, stiffness) {
  const err = wrapAngle(target - j.getJointAngle());
  j.setMotorSpeed(Math.max(-wMax, Math.min(wMax, kp * err)));
  j.setMaxMotorTorque(tauMax * stiffness);
}
```

Because this is a velocity servo, it overshoots. That is why the production rig runs no joint drive at all while idle — see "Fall detection and recovery" below.

The two-bone IK solver clamps unreachable targets and has geometry tests for both bend directions. A separate Planck test verifies the revolute-motor sign convention. A regression test also verifies that a swing foot retains its computed lift; a previous assignment accidentally flattened the target back to planted height.

## Upright stance results

**The character-proportion stance rig now uses a torso target upright relative to gravity.** The 20° and 35° slope cases do not tilt the torso to match the terrain.

The key corrections were:

- Use the same knee-bend direction for the common leg posture, with a slope-adaptive bend on the high-side leg at 20°. This keeps the initial ankle joint angles inside the existing ±0.6-radian limits.
- Base balance on the actual planted foot contact-patch bounds rather than treating each foot as a point.
- Predict center-of-mass motion when deciding when to take a corrective step, then place the swing foot ahead of the predicted COM.
- Blend the live hip anchor with the pelvis-height reference. The 35° case uses a 0.8 blend.
- Use 6 Nm hip and knee motor limits for this test rig; ankle torque remains 1.5 Nm. All six motors still use the shared bounded joint driver.

The headless Planck acceptance tests now cover eight fixed seeds on flat, 20°, and 35° terrain. Flat and 20° cases maintain support for the full three seconds with no airtime. The 20° high-side bend is adapted to keep both initial ankle angles within ±0.6 radians.

The 35° full-body case maintains an upright torso (under 10° maximum tilt) and at least 2.9 seconds of support in each three-second run. Its tested configuration uses 0.1× upper-body motor torque while the hips and knees retain 6 Nm limits; this avoids the head and arms overpowering the stance controller. Brief contact-transfer gaps total no more than 0.06 seconds in a run, below the 0.3-second no-contact threshold intended to trigger limp. This is a controlled dynamic stance, not a perfectly motionless two-foot pose.

## Fall detection and recovery

The rig has an explicit `active` / `limp` mode and a stiffness value shared by every joint motor.

- A direct hit immediately sets stiffness to zero and applies the requested velocity change to the torso.
- A foot support normal that disagrees with the local terrain slope by more than 20° is treated as the foot wedged on an edge rather than resting on the surface, and is discarded. A surviving support normal steeper than 50° from vertical begins a 100 ms stiffness fade.
- Predicted COM outside the support envelope for more than 250 ms begins the same fade. A committed corrective swing-foot landing patch is included during a step so normal single-support transfers are not mistaken for a fall.
- No foot contact for more than 300 ms triggers a fall only when the rig is not intentionally jumping.
- Torso tilt beyond 60° triggers the fall fade.

**Recovery is a rebuild, not a motor.** A collapsed rig is physically tangled — the twelve bodies pass through each other because every joint uses `collideConnected: false` — and cannot stand itself back up. A righting torque alone failed 0/5. `Combatant.rightRig()` instead destroys the rig and rebuilds it in a clean stance at a standable position, which is what Worms does when it snaps a worm to its standing pose. Stiffness then ramps from 0 to 1 over 550 ms.

Two earlier mechanisms were removed and should not be reintroduced:

- **`updateRigRecovery`** and its capped upward assist force. Replaced by the rebuild.
- **Idle joint drive.** The rig is perfectly stable with no joint drive at all and destabilises with any, because `driveJoint` is a velocity servo that overshoots. Driving the legs at idle produced 65 tipovers where 12 occurred with them off. Joints are driven only while the player is deliberately walking.

The 50° case remains outside the stance controller's stable envelope. The reference gait controller and the character-proportion stance rig are separate experiments; passing one does not imply the other is stable.

A bilateral diagnostic confirms that the rig's initial geometry and a free-flight physics step are mirror-symmetric. The harness simplifies collinear terrain samples before creating connected Planck chains, matching the production terrain contour simplification. A 60-step settling diagnostic remains available for spawn initialization.

## Reference locomotion cases

Reference implementation:
https://github.com/Farama-Foundation/Gymnasium/blob/main/gymnasium/envs/box2d/bipedal_walker.py

The reference model uses a hull, upper/lower leg segments, revolute hip/knee motors, a three-phase gait heuristic, normalized joint feedback, a 50 Hz fixed timestep, and a high solver iteration budget (180 velocity / 60 position iterations). It is designed for forward locomotion, not static standing.

The existing locomotion suite runs three-second cases on 0°, 20°, 35°, and 50° downhill slopes. Eight fixed seeds vary the spawn offset and initial upper-leg angle, for 32 physical runs total. The 0°, 20°, and 35° cases are also repeated on gently uneven deterministic terrain for 24 additional runs. A repeatability test runs the same seed twice and compares physical metrics.

- 0°, 20°, and 35° locomotion cases must remain physically upright and accumulate at least 1.5 seconds of ground-supported time, measured relative to the terrain normal.
- 50° must exceed the controlled locomotion envelope through excessive downhill speed or prolonged airtime.
- Uneven 0°, 20°, and 35° cases must remain upright and accumulate at least 1.5 seconds of ground-supported time.

The 50° test measures loss of controlled gait, not a completed knockdown animation. The uneven profile is a smooth analytic surface represented by short Planck edge segments; it does not yet test abrupt cliffs, craters, or terrain destruction.

## Running

Requires Node 24 and the pinned Planck.js dependency.

```sh
npm install
npm test
```

GitHub Actions is the authoritative execution environment when local dependency installation is unavailable. The suite currently contains 107 tests. It covers reference locomotion, rig structure and motor coverage, IK geometry, motor-sign verification, swing-clearance regression, bilateral symmetry, spawn settling, repeatable flat/20°/35° upright stance acceptance across eight fixed seeds, flat-ground articulated walking, the complete jump/landing cycle, fall-trigger thresholds, corpse limpness and freezing, upper-body joint limits, the always-on ragdoll state machine, stick-figure geometry (each bone drawn at its body, a collapsed rig detected, the head large enough for a face), the pause gate, every difficulty knob, option persistence, and the cartoon-damage effects. The 35° acceptance allows up to 0.06 seconds of cumulative no-foot-contact time in a three-second run.

## Scope and next steps

The shared `src/character-rig.js` module drives both the headless harness and the browser game. Real Planck tests validate alternating physical walking steps and the complete crouch/extend/air/land jump cycle, including a two-foot planted landing with the torso returned upright.

Production characters spawn with twelve articulated bodies and eleven driven joints, and stay that way for their whole life. There is no capsule-to-ragdoll swap: the single-body `active` mode and the `enterRagdoll` handoff were deleted in Sprint 2. Blast impulses act on the existing rig. Movement uses alternating physical foot placement and a bounded tangent force; jumping uses a crouch, motor-driven extension, a coherent whole-rig launch impulse, tucked airtime, and a contact-aware landing phase.

Turn gating requires 80 ms of active stability before locomotion unlocks. A turn change waits for all rigs to settle, capped at 1.25 s so a pile of knocked-down ragdolls cannot hold the next player's turn hostage. Spawn positions reject terrain grades over 35° and settle for 12 physics steps before the first frame.

The production integration is syntax-checked and exercised in a VM-based browser-entry smoke test with the real Planck engine and TerrainSystem. The test confirms eight combatants are created as 96 articulated bodies and 88 joints before the first animation frame. The shared rig is also headlessly tested with eight simultaneous spawns. Flat-ground walking is validated; uphill walking on a 20° slope is not yet validated, even though static upright stance on that slope passes. This does not replace visual or interactive browser testing.

### Known limitation

Rigs stand reliably but settle into a slump: the torso folds over its own legs rather than sitting plumb. Tilt against vertical is a median 6.4° (p90 21.4°); the torso-to-legs angle is 16.9° mean. Every candidate fix was measured and rejected — the balance torque limit is never reached, quadrupling hull mass doubles tipovers, hull angular damping has no effect, and balancing on the hips reaches 0.2° tilt at three times the tipover rate. This is cosmetic and is logged rather than fixed.

Note that **tilt against the local terrain slope is the wrong metric** for this rig. The balance target is deliberately true vertical, so measuring against the slope penalises the rig for doing what it was designed to do.
