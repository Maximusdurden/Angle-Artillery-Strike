# Angle Artillery Strike

**Play it now: https://maximusdurden.github.io/Angle-Artillery-Strike/**

A browser-based 2D artillery tactics game built around **articulated ragdoll physics** and **stick-figure combatants**, in the spirit of Worms.

The distinguishing feature is the physics: every combatant is a twelve-body articulated ragdoll for its entire life. It is not a capsule that swaps to a ragdoll when hit. It stands, walks, jumps, gets blasted apart limb by limb, tumbles, and gets back up — and it is drawn as a line stick figure.

The game is plain static files, so it runs straight from GitHub Pages with no build step. Every push to `main` republishes it.

## Project status

**Playable.** The ragdoll, terrain, ballistics, damage, turn rotation, stick-figure art, pause menu and difficulty options all work. What is still missing is the match around them: no wind, no weapon selection, no ammo, no win condition.

| Working | Not built yet |
|---|---|
| Always-on 12-body ragdoll per combatant | Wind |
| Stick-figure rendering with reactive faces | Weapon variety and ammo |
| Destructible terrain (occupancy grid + chain fixtures) | Water and drowning |
| Projectile ballistics with blast falloff | Win condition and match flow |
| Direct-hit regions (head / chest / legs) and splash damage | Camera follow, audio, AI |
| Turn rotation with settle-before-advance | Roster draft |
| Corpses that go limp, settle and freeze | |
| Pause menu with Easy / Normal / Hard, persisted | |
| Cartoon damage: dust puff and wobble, never anything upsetting | |
| Deterministic simulation: a seed fully determines a match | |

Known defects are listed under [Known limitations](#known-limitations) rather than hidden.

## Running it

**Online:** https://maximusdurden.github.io/Angle-Artillery-Strike/ — nothing to install.

**Locally:**

```sh
npm install
npm test          # 126 tests, ~100 s
```

Then open `index.html` in a modern browser. An internet connection is required on first load so the pinned Planck.js physics library can come from jsDelivr.

### Publishing

`.github/workflows/pages.yml` publishes `index.html`, `styles.css` and `src/` to GitHub Pages on every push to `main`. There is no build step — the game is plain static files and Planck comes from a CDN — so the workflow only copies those paths into the artifact. Tests, docs and `node_modules` are deliberately left off the public site.

### Controls

| Input | Action |
|---|---|
| `A` / `D` or `←` / `→` | Walk |
| `W` / `↑` / `Space` | Jump |
| `Enter` | Fire |
| Aim angle / Power sliders | Set the shot |
| **Aim: Pullback** | Switch to drag-to-aim, which hides the sliders |
| **End turn** | Pass to the next combatant |
| `Escape` | Pause and open the menu |

Touch controls mirror the keyboard: hold-buttons for walking and jumping, and a pullback aim mode for dragging a shot.

## How the art works

**The figure is drawn from the physics bodies, not from a skeleton.** Each of the twelve bodies becomes one rounded bone along its own long axis, so when the ragdoll tumbles you can see every limb rotate independently. Drawing a joint-to-joint skeleton instead would hide exactly the thing the ragdoll exists to show.

**The head is drawn larger than its physics body.** The physical head is a 0.135-unit circle, which is a 13px dot at the game's default zoom — too small for a face. It is drawn at 1.35× so two eyes and a mouth fit, and the eyes are the whole reason to draw a head at all.

**The torso is a line, not a slab.** A stick figure's body is close to its limbs in weight. Drawing the torso as a thick rounded block turns the figure into a blob and hides the arms behind it.

**The face is the state indicator.** A standing combatant has open eyes; a tumbling one has X eyes; a dead one has closed eyes and a small frown. This is the cheapest change that makes a stick figure read as alive, and it gives the corpse state a visual identity instead of a grey tint alone.

**Every colour lives in `src/palette.js`.** Team colours, the downed palette, sky, terrain, aim, projectile and puff. Scattering hex literals through the renderer is how a prototype ends up with four slightly different blues.

## How the options work

**Three difficulties, not a toggle.** Easy, Normal and Hard are a table in `src/options.js`, and every value in that table is consumed by the game:

| Knob | Easy | Normal | Hard |
|---|---|---|---|
| Blast radius (reach) | 3.1 | 2.6 | 2.2 |
| Carve radius | 1.5 | 1.7 | 1.8 |
| Damage scale | 0.75 | 1.0 | 1.15 |
| Knockback scale | 0.7 | 1.0 | 1.25 |
| Falls off the map | rescued | eliminated | eliminated |

**Reach and strength are separate knobs.** The blast radius controls how far a hit *counts*; the knockback scale controls how hard it *shoves*. Tying the shove's falloff to the blast radius made Easy knock combatants harder than Hard at close range, because a wider radius means a larger falloff term — the opposite of what the setting promises.

**The choice is persisted and untrusted.** It is written to `localStorage` and read back on load. A browser in private mode throws on access and a hand-edited value can name a difficulty that does not exist; both fall back to Normal.

**Pausing stops the clock without desyncing it.** The frame loop skips the accumulator entirely while paused and resets it on resume, so a menu left open for a minute does not fast-forward a minute of physics when it closes. Held input is dropped on pause so a key released behind the menu cannot leave a combatant walking.

## How the physics works

This is the part worth reading, because the obvious approach does not work.

**Every combatant is one articulated rig, always.** Twelve bodies — torso, head, two upper arms, two lower arms, and per leg an upper, lower and foot — joined by eleven revolute joints. There is no single-body mode and no ragdoll handoff. A hit is an impulse, not a state change.

**Idle means no joint drive.** This is the single most important finding in the project. The rig is perfectly stable with *no* joint drive at all, and **any** leg drive destabilises it, because the joint driver is a velocity servo that overshoots and injects energy every tick. Driving the legs at idle produced 65 tipovers where 12 occurred with them off. Joints are driven only while the player is deliberately walking.

**Walking is kinematic, not force-driven.** The hull is translated directly and its rotation is pinned; the legs are driven to their IK targets so the pose holds together. A force-driven hull cannot walk at all — see the Walking section above for the measurements.

**The balance target is true vertical, not the terrain normal.** The rig is built upright with each foot placed independently by the terrain height function, so on a hill the stance straddles the slope while the body stays plumb. Pointing the balance torque at the slope angle instead asks the torso to lean while the legs are built straight, and the two fight until the rig topples.

**Recovery is a rebuild, not a motor.** A collapsed rig is physically tangled — the twelve bodies pass through each other — and cannot get up. Righting torque alone failed 0/5. Recovery rebuilds the rig in a clean stance at a standable position, which is also what Worms does when it snaps a worm to its standing pose.

**Fall detection compares each foot's support normal against the local terrain slope.** A foot resting against the vertical wall of a freshly carved crater reports a near-sideways normal. Treating that as a fall produced 1118 false tumbles per 40 combatant-minutes; comparing against the slope brought it to 1.

**Corpses are converted to static bodies once settled.** planck's `Contact.update` wakes any body with a touching contact on every step, and a corpse always touches the ground, so `setAwake(false)` cannot hold one down. Static bodies are not integrated and generate no solver work. Four corpses cost +4.1 ms/step before this and +1.3 ms/step after.

### Measured behaviour

| Metric | Value |
|---|---|
| Seeds ending all-standing after 60 s idle | 20 / 20 |
| Tipovers across 20 seeds × 60 s idle | 16 (0.8 per seed) |
| Worst single-tick displacement while idle | < 0.3 units |
| Blast recovery | 24 / 24 upright, 6 strengths × 4 seeds |
| Walking, flat ground | 0.32 units/s, 23–24 alternating steps in 6 s, stays upright |
| Walking, real terrain | 0.15 units/s mean over 20 seeds; 14 of 20 tumble within 6 s |
| Physics per frame, 8 driven rigs | 6.3 ms |
| Physics per frame, 8 rigs + 4 corpses | 7.6 ms |

### Walking

Walking was not fragile, it was structurally impossible, and it is now fixed on flat ground. Three separate defects were measured:

1. **Stride self-lock.** The stride was scaled by the measured speed, so a stopped rig placed its next foot exactly where it already stood (0.0001 units) and could never restart.
2. **Swing deadlock.** The swing lift is `sin(progress × π)` with `progress` clamped at 1, so once a swing overran its duration the lift was zero forever. A foot that never registered a contact hung the swing indefinitely.
3. **The legs braked the hull.** The walk force cap had literally no effect — 0.035 units/s at 0.3×, 1× and 3× gravity, and a hard position teleport only reached 0.221 units/s. The planted foot (friction 0.9) plus the velocity-servo leg motors anchored the hull as hard as the walk force pushed it.

Walking is now kinematic: the hull is translated along the terrain tangent, the feet become sensors so they cannot anchor, and the hull's rotation is pinned. Pinning rotation is what makes it work — without it the reaction torque from the swinging legs rotated the torso to 1.1 rad and tripped the torso-tilt fall check. The leg motors stay driven; they are what holds the pose together.

The kinematic state is released the moment the rig stops walking under its own power. It has to be: `walkDirection` survives a kill and a blast, so deriving the pinned hull and the sensor feet from it alone left a worm killed mid-stride frozen at attention and made a walking rig immune to explosions.

The commanded speed is capped at `0.6 × stride / swingDuration`. One swing advances the stance by one unit of stride, so the gait cannot sustain more than that; above it the hull slides out from under the feet and the step count collapses. In production `walkSpeed` is 0.45 against a ceiling of 0.66, so the cap does not engage — it is a guard for anyone who raises the speed.

### Known limitation: walking on real terrain

The 0.32 units/s figure is a flat-ground lab measurement. The game's terrain is bumpy, and a player gets roughly half that and usually a tumble: across 20 seeds the mean is 0.15 units/s, only 3 reach 0.25, and 14 tumble within 6 s. The median spawn slope is 12.7° and only one seed in twenty spawns under 1.5°.

The mechanism is that the hull is driven along a straight tangent while the terrain curves away beneath it, so the feet lose contact and the rig slides. The failure threshold is low: 5° uphill goes limp at tick 64, and even the flattest spawn in twenty tumbles at tick 148. Downhill is much better than uphill — at 11° downhill is the fastest walking in the whole sweep.

Holding the hull at terrain height, aligning the spawn to the terrain, sensor-ing the lower legs, raising the walking pelvis, and increasing foot friction were all measured and all made it worse or had no effect. This is the highest-priority physics item.

### Known limitation: the slump

Rigs stand reliably but settle into a slump — the torso folds over its own legs rather than sitting plumb. Tilt against vertical is a median 6.4° (p90 21.4°); the torso-to-legs angle is 16.9° mean.

Every candidate fix was measured and rejected: the balance torque limit is never reached (0.09 demanded against a limit of 2.51), quadrupling hull mass doubles tipovers, hull angular damping has no effect at any value, and balancing on the hips reaches 0.2° tilt at three times the tipover rate.

This is cosmetic. Worms stand, do not fall, and do not teleport. It is logged rather than fixed.

## Known limitations

| Limitation | Severity | Detail |
|---|---|---|
| **Walking on real terrain** | **Real defect** | Flat ground walks at 0.32 units/s; in-game the mean is 0.15 and 14 of 20 seeds tumble within 6 s. Highest-priority physics item. |
| The slump | Cosmetic | Rigs stand but fold over their own legs. Median 6.4° tilt against vertical. |
| No win condition | Missing feature | Turn rotation exists; the match never ends. |

## Architecture

```
index.html              markup and control surface
styles.css              layout, landscape-first
src/palette.js          every colour the game draws, in one place
src/options.js          difficulty table, localStorage persistence
src/effects.js          cartoon damage: dust puffs and wobbles
src/terrain.js          TerrainSystem: occupancy grid, chain fixtures, surfaceAt, terrainAngleAt
src/character-rig.js    the 12-body / 11-joint rig, stance controller, fall detection
src/render-character.js the stick-figure renderer, including the face
src/main.js             wiring: the game loop and the glue between the modules below

src/sim/rng.js          seeded random stream; the only module allowed to be non-deterministic
src/sim/math.js         angle wrapping, clamp, lerp, falloff
src/sim/terrain-gen.js  height profile generation and spawn placement
src/sim/projectile.js   muzzle position, bounds, owner lookup
src/sim/combatant.js    one combatant: state machine, balance, blast, recovery, corpse

src/game/damage.js      damage, knockback and hit classification
src/game/match.js       turn order and the turn state machine
src/game/roster.js      building and maintaining the roster of combatants

src/view/camera.js      world-to-screen projection and camera height
src/view/renderer.js    sky, aim, projectile, damage popups, fallen banner
src/view/dom.js         resolves every element the game touches
src/view/test-hook.js   the window.__game surface the tests drive
src/view/bindings.js    all DOM event wiring
src/input.js            held-input state and the tap-vs-hold rule

test/                   node --test suite
```

The split is deliberate: `src/sim` and `src/game` are headless and must never
reach into `src/view`, so the physics can be tested without a canvas and a
rendering change can never alter the simulation. `src/main.js` is wiring only.

`src/sim/active-character.js` is a legacy single-body character. It is no longer used by the game but is still required by three test files; deciding whether it is a test fixture or should be deleted is an open task.

### Determinism

A match is fully determined by its seed. `src/sim/rng.js` owns the only
`Math.random()` call in the codebase, and it is used solely to *choose* a seed;
everything after that draws from the seeded stream. `test/game/architecture.test.cjs`
enforces this by scanning `src/sim` and `src/game` for clock reads and unseeded
randomness, and `test/game/determinism.test.cjs` replays the same seed several
times and requires every run to agree exactly.

This is not theoretical. The module split introduced a real non-determinism bug:
the roster captured the `characters` array by value, so once `createWorld`
reassigned it the occupancy check was reading the *previous* world's combatants,
whose bodies had been destroyed. A rig recovering from a tumble then landed on a
different x on different runs. The fix is that the roster reads the live list
through a getter. The determinism test fails without it.

### Testing

`npm test` runs 135 tests with `node --test` in about 70 seconds.
`npm run test:fast` runs the 24 that need no long physics soak, in about 2.5
seconds — use it while iterating.

Two things about the suite are worth knowing:

- **`test/browser-harness.cjs`** boots the real `src/main.js` inside a VM against a *recording* 2D canvas context, so rendering can be asserted on without a browser. `bootGame({ seed, storage })` returns `{ game, context2d, storage, difficultyButtons }`; `context2d.strokes` holds the paint state at each stroke. Pass a `storage` from `createStorage()` to test persistence across a reload.
- **Every assertion is mutation-verified.** Five separate vacuous tests have been caught this way — one reimplemented the formula it was testing, another counted joint dots instead of eyes. If you cannot name the mutation that breaks a test, the test is not finished. The determinism test above was itself mutation-verified by reintroducing the captured-array bug and confirming it fails.

## Documentation

- [Game Design Brief](docs/GAME_DESIGN.md) — product direction, match structure, combat
- [Technical Plan](docs/TECHNICAL_PLAN.md) — technology choices and terrain approach
- [Physics Harness](docs/PHYSICS_TESTING.md) — the headless locomotion and stance experiments

## License

MIT. See [LICENSE](LICENSE).
