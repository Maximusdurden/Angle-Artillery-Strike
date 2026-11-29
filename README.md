# Angle Artillery Strike

A browser-based 2D artillery tactics game built around **articulated ragdoll physics** and **stick-figure combatants**, in the spirit of Worms.

The distinguishing feature is the physics: every combatant is a twelve-body articulated ragdoll for its entire life. It is not a capsule that swaps to a ragdoll when hit. It stands, walks, jumps, gets blasted apart limb by limb, tumbles, and gets back up — and it is drawn as a line stick figure.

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

Known defects are listed under [Known limitations](#known-limitations) rather than hidden.

## Running it

```sh
npm install
npm test          # 107 tests, ~75 s
```

Then open `index.html` in a modern browser. An internet connection is required on first load so the pinned Planck.js physics library can come from jsDelivr.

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
| Walking | ~0.4 units/s, but the rig goes limp after ~1–2.5 s of continuous walking |
| Physics per frame, 8 driven rigs | 6.3 ms |
| Physics per frame, 8 rigs + 4 corpses | 7.6 ms |

### Known limitation: walking is fragile

Continuous walking destabilises the rig. Measured on flat ground, the bare rig covers 1.92 units in 5 s (0.38 units/s, close to Worms' 0.34) but goes limp at tick 127 — about 2.5 s — with `torso-tilt`. The production rig's settings are worse: it goes limp at tick 52, about 1 s, with `no-foot-contact`.

Short taps work, which is why the game is playable, but holding a direction for more than a second or two will drop the worm. This is a real defect, not cosmetic, and it is the highest-priority item for the next physics sprint. It is documented here rather than quietly omitted because the earlier "0.37 units/s" figure was measured over a window that ended before the fall.

### Known limitation: the slump

Rigs stand reliably but settle into a slump — the torso folds over its own legs rather than sitting plumb. Tilt against vertical is a median 6.4° (p90 21.4°); the torso-to-legs angle is 16.9° mean.

Every candidate fix was measured and rejected: the balance torque limit is never reached (0.09 demanded against a limit of 2.51), quadrupling hull mass doubles tipovers, hull angular damping has no effect at any value, and balancing on the hips reaches 0.2° tilt at three times the tipover rate.

This is cosmetic. Worms stand, do not fall, and do not teleport. It is logged rather than fixed.

## Known limitations

| Limitation | Severity | Detail |
|---|---|---|
| **Walking is fragile** | **Real defect** | Holding a direction destabilises the rig after ~1–2.5 s. Short taps work. Highest-priority physics item. |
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
src/sim/combatant.js    one combatant: state machine, balance, blast, recovery, corpse
src/render-character.js the stick-figure renderer, including the face
src/main.js             game loop, pause, ballistics, damage, turn rotation
test/                   node --test suite
```

`src/sim/active-character.js` is a legacy single-body character. It is no longer used by the game but is still required by three test files; deciding whether it is a test fixture or should be deleted is an open task.

### Testing

`npm test` runs 107 tests with `node --test`. Two things about the suite are worth knowing:

- **`test/browser-harness.cjs`** boots the real `src/main.js` inside a VM against a *recording* 2D canvas context, so rendering can be asserted on without a browser. `bootGame({ seed, storage })` returns `{ game, context2d, storage, difficultyButtons }`; `context2d.strokes` holds the paint state at each stroke. Pass a `storage` from `createStorage()` to test persistence across a reload.
- **Every assertion is mutation-verified.** Two separate vacuous tests have been caught this way — one reimplemented the formula it was testing, another counted joint dots instead of eyes. If you cannot name the mutation that breaks a test, the test is not finished.

## Documentation

- [Game Design Brief](docs/GAME_DESIGN.md) — product direction, match structure, combat
- [Technical Plan](docs/TECHNICAL_PLAN.md) — technology choices and terrain approach
- [Physics Harness](docs/PHYSICS_TESTING.md) — the headless locomotion and stance experiments

## License

MIT. See [LICENSE](LICENSE).
