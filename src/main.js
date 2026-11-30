(() => {
  "use strict";

  const ViewDom = window.ViewDom;
  const ViewTestHook = window.ViewTestHook;
  const ViewBindings = window.ViewBindings;

  const dom = ViewDom.resolve(document);
  const canvas = dom.canvas;
  const ctx = canvas.getContext("2d");
  const statusEl = dom.status;
  const activeNameEl = dom.activeName;
  const seedLabel = dom.seedLabel;
  const angleInput = dom.angle;
  const powerInput = dom.power;
  const angleValue = dom.angleValue;
  const powerValue = dom.powerValue;
  const fireButton = dom.fire;
  const endTurnButton = dom.endTurn;
  const aimModeButton = dom.aimMode;
  const pauseButton = dom.pause;
  const pauseMenu = dom.pauseMenu;
  const resumeButton = dom.resume;
  const restartButton = dom.restart;
  const difficultyButtons = dom.difficultyButtons;
  if (!window.planck) {
    statusEl.textContent = "Physics library failed to load";
    statusEl.style.color = "#ff9b8f";
    return;
  }

  const P = window.planck;
  const V = P.Vec2;
  const CharacterRig = window.CharacterRig.create(P);
  const ActiveCharacter = window.ActiveCharacter;
  const Combatant = window.Combatant;
  const Palette = window.Palette;
  const RenderCharacter = window.RenderCharacter;
  const GameOptions = window.GameOptions;
  const Effects = window.Effects.create();
  const Rng = window.SimRng;
  const SimMath = window.SimMath;
  const SimTerrain = window.SimTerrain;
  const SimProjectile = window.SimProjectile;
  const GameDamage = window.GameDamage;
  const GameMatch = window.GameMatch;
  const GameRoster = window.GameRoster;
  const ViewCamera = window.ViewCamera;
  const ViewRenderer = window.ViewRenderer;
  const GameInput = window.GameInput;
  const WORLD_WIDTH = 24;
  const WORLD_HEIGHT = 13.5;
  const TERRAIN_SAMPLES = SimTerrain.TERRAIN_SAMPLES;
  // Bottom of the terrain mask and the only lethal vertical boundary. A
  // combatant standing on the floor of a deep crater is still on the map.
  const WORLD_FLOOR = -3;
  const FIXED_STEP = 1 / 50;
  const GRAVITY = 10;
  const POWER_100_SPEED = Math.sqrt(WORLD_WIDTH * GRAVITY);
  // How far an explosion's shove reaches. Deliberately independent of the
  // difficulty's blast radius: reach and strength are separate knobs, and tying
  // them together made Easy knock harder than Hard.
  const KNOCKBACK_REACH = GameDamage.KNOCKBACK_REACH;
  let world;
  let terrainSystem;
  let characters = [];
  let damagePopups = [];
  let activeIndex = 0;
  let aimMode = "pullback";
  let projectile = null;
  let projectileOwner = null;
  let projectilePrevious = null;
  let impactPoint = null;
  let projectileHit = null;
  let pendingImpact = false;
  let seed = 1;
  let held = GameInput.emptyHeld();
  let tapMoveDirection = 0;
  let tapMoveRemaining = 0;
  let activeAction = null;
  let pendingTurnChange = false;
  let turnTransitionElapsed = 0;
  let blockedTurnTime = 0;
  let activeCanActLastFrame = false;
  let jumpQueued = false;
  let jumpBufferTime = 0;
  let coyoteTime = 0;
  let lastFrame = 0;
  let accumulator = 0;
  let cameraY = 0;
  let canvasWidth = 0;
  let canvasHeight = 0;
  let pixelRatio = 1;
  let paused = false;
  let frameClock = 0;
  // Resolved once, through a guard: reading window.localStorage throws outright
  // in a browser with cookies blocked, and that must not stop the game booting.
  const storage = GameOptions.safeStorage(window);
  let options = GameOptions.read(storage);
  let difficulty = GameOptions.tuning(options.difficulty);

  // Seeded randomness and the seed chooser live in src/sim/rng.js, which is the
  // only module allowed to be non-deterministic (and only when picking a seed).
  const mulberry32 = Rng.mulberry32;
  const randomSeed = Rng.randomSeed;

  // Live terrain surface, read from the physics mask. A column carved through
  // to the floor reports WORLD_FLOOR so callers that only need "aim at the
  // bottom" stay well defined; callers that must reject a hole use hasGround().
  function heightAt(x) {
    const surface = terrainSystem ? terrainSystem.surfaceAt(x) : null;
    return surface === null ? WORLD_FLOOR : surface;
  }

  function hasGround(x) {
    return Boolean(terrainSystem) && terrainSystem.surfaceAt(x) !== null;
  }

  // Slope comes from the terrain itself. A hole has no slope, so it reports
  // flat rather than inventing a cliff down to the world floor.
  function terrainAngleAt(x) {
    return terrainSystem ? terrainSystem.terrainAngleAt(x) : 0;
  }

  function rigSettingsForX(x) {
    const angle = terrainAngleAt(x);
    const slope = Math.abs(angle) * 180 / Math.PI;
    if (slope > 25) {
      return {
        stanceHalfWidth: 0.1, pelvisRatio: 0.95,
        bendMode: angle < 0 ? "same-positive" : "same-negative",
        highSideBend: 1, lowSideBend: 1,
        stepReach: 0.34, stepLookahead: 0.36,
        hipHeightBlend: 0.8, swingHeight: 0.08,
        swingDuration: 0.2, upperBodyTorqueScale: 0.1
      };
    }
    if (slope > 1.5) {
      return {
        stanceHalfWidth: 0.1, pelvisRatio: 0.85,
        bendMode: "slope-adaptive",
        highSideBend: 0.4, lowSideBend: 1,
        stepReach: 0.12, stepLookahead: 0.41,
        hipHeightBlend: 1, swingHeight: 0.12,
        swingDuration: 0.2, upperBodyTorqueScale: 1
      };
    }
    return {
      stanceHalfWidth: 0.12, pelvisRatio: 0.95,
      bendMode: "side", highSideBend: 0.4, lowSideBend: 1,
      stepReach: 0.12, stepLookahead: 0.25,
      hipHeightBlend: 1, swingHeight: 0.12,
      swingDuration: 0.2, upperBodyTorqueScale: 1
    };
  }

  // Terrain shape and spawn placement are pure functions in src/sim/terrain-gen.js.
  const shuffle = Rng.shuffle;
  const generateTerrain = random => SimTerrain.generateProfile(random, TERRAIN_SAMPLES);
  const randomTeamPositions = (random, minX, maxX, count) =>
    SimTerrain.teamPositions(random, minX, maxX, count, terrainAngleAt);

  function rebuildTerrain() {
    terrainSystem.rebuildPhysics();
  }
  function makeCharacter(team, number, x) {
    return GameRoster.createCombatant({
      planck: P, world, CharacterRig, ActiveCharacter, Combatant, Palette,
      team, number, x, heightAt, hasGround, terrainAngleAt,
      settingsForX: rigSettingsForX, worldWidth: WORLD_WIDTH,
      getCharacters: () => characters
    });
  }

  function updateCharacterRigs() {
    for (const character of characters) {
      // Eliminated combatants are still ticked so their corpse can be frozen
      // once it settles; update() itself skips everything but that.
      const direction = character === activeCharacter()
        ? GameInput.requestedDirection(held,
          { direction: tapMoveDirection, remaining: tapMoveRemaining })
        : null;
      character.update(FIXED_STEP, direction);
    }
  }

  const updateRigStability = () =>
    GameRoster.updateStability(characters, CharacterRig, FIXED_STEP);

  const canAct = character => GameRoster.canAct(character, pendingTurnChange);

  const canMove = character =>
    GameRoster.canMove(character, { pendingTurnChange, projectile });
  function createWorld() {
    world = new P.World({ gravity: V(0, -GRAVITY) });
    world.setAllowSleeping(false);
    world.on("begin-contact", contact => {
      const bodyA = contact.getFixtureA().getBody();
      const bodyB = contact.getFixtureB().getBody();
      const a = bodyA.getUserData();
      const b = bodyB.getUserData();
      if (a?.kind === "projectile" || b?.kind === "projectile") pendingImpact = true;
    });
    const random = mulberry32(seed);
    const profile = generateTerrain(random);
    terrainSystem = new window.TerrainSystem(P, world, WORLD_WIDTH, WORLD_HEIGHT + 3, 0.05, WORLD_FLOOR, profile);
    rebuildTerrain();

    const bluePositions = randomTeamPositions(random, 0.9, 11.1, 4);
    const redPositions = randomTeamPositions(random, 12.9, 22.0, 4);
    const blueTeam = bluePositions.map((x, index) => makeCharacter(0, index + 1, x));
    const redTeam = redPositions.map((x, index) => makeCharacter(1, index + 1, x));
    const firstTeam = random() < 0.5 ? 0 : 1;
    characters = GameMatch.buildTurnOrder(
      firstTeam === 0 ? blueTeam : redTeam,
      firstTeam === 0 ? redTeam : blueTeam,
      random, shuffle
    );
    // Settle the freshly built rigs before the first frame is rendered.
    for (let step = 0; step < 12; step++) {
      characters.forEach(character => character.update(FIXED_STEP, 0));
      world.step(FIXED_STEP, 60, 20);
      updateRigStability();
    }
    damagePopups = [];
    activeIndex = 0;
    activeAction = null;
    pendingTurnChange = false;
    turnTransitionElapsed = 0;
    blockedTurnTime = 0;
    activeCanActLastFrame = false;
    projectile = null;
    projectileOwner = null;
    projectilePrevious = null;
    impactPoint = null;
    projectileHit = null;
    pendingImpact = false;
    cameraY = 0;
    // A new world must not inherit input or effects from the old one. A key held
    // when New game is pressed would otherwise walk the new combatant, and a
    // dust puff from the previous match would hang in the new sky.
    held = GameInput.emptyHeld();
    jumpQueued = false;
    jumpBufferTime = 0;
    coyoteTime = 0;
    tapMoveDirection = 0;
    tapMoveRemaining = 0;
    accumulator = 0;
    lastFrame = 0;
    Effects.clear();
    restoreActiveAim();
    updateHud();
    statusEl.textContent = "Physics running";
    statusEl.style.color = "#9fb0ba";
  }

  function activeCharacter() {
    return characters[activeIndex];
  }

  function updateHud() {
    const active = activeCharacter();
    activeNameEl.textContent = active ? (active.team === 0 ? "Blue" : "Red") + " " + active.number : "—";
    seedLabel.textContent = "Seed " + seed;
    fireButton.textContent = "Fire";
    fireButton.disabled = !canAct(active) || activeAction === "move" || activeAction === "attack" || Boolean(projectile);
  }

  function setAimLabels() {
    angleValue.value = angleInput.value + "°";
    powerValue.value = powerInput.value;
  }

  function isGrounded(character) {
    return character.rig
      ? character.rig.legs.some(leg => CharacterRig.isGroundContact(leg.foot))
      : false;
  }

  function moveActive() {
    const character = activeCharacter();
    if (!canMove(character) || activeAction === "attack") return;
    let direction = GameInput.requestedDirection(held,
      { direction: tapMoveDirection, remaining: tapMoveRemaining });
    const requestedDirection = direction;
    if (tapMoveRemaining > 0) {
      tapMoveRemaining = Math.max(0, tapMoveRemaining - FIXED_STEP);
      if (tapMoveRemaining === 0) tapMoveDirection = 0;
    }

    if (direction) {
      const position = character.body.getPosition();
      const blocked = characters.some(other => {
        if (other === character || other.eliminated) return false;
        const otherPosition = other.body.getPosition();
        const dx = otherPosition.x - position.x;
        const dy = Math.abs(otherPosition.y - position.y);
        return dx * direction > 0 && Math.abs(dx) < 0.58 && dy < 1.25;
      });
      if (blocked) direction = 0;
    }

    if ((requestedDirection || jumpBufferTime > 0) && activeAction !== "move") {
      activeAction = "move";
      statusEl.textContent = "Movement action — firing is locked until the next turn";
      updateHud();
    }

    character.setMove(direction, FIXED_STEP);
    const grounded = isGrounded(character);
    character.grounded = grounded;
    if (grounded) coyoteTime = 0.12;
    else coyoteTime = Math.max(0, coyoteTime - FIXED_STEP);

    if (jumpQueued) jumpBufferTime = 0.16;
    else jumpBufferTime = Math.max(0, jumpBufferTime - FIXED_STEP);

    if (jumpBufferTime > 0 && coyoteTime > 0) {
      if (character.jump()) {
        jumpBufferTime = 0;
        coyoteTime = 0;
        jumpQueued = false;
      }
    }
  }

  function fire() {
    const character = activeCharacter();
    if (!canAct(character) || projectile || activeAction === "move" || activeAction === "attack") return;
    activeAction = "attack";
    updateHud();
    const angle = Number(angleInput.value) * Math.PI / 180;
    const power = Number(powerInput.value) / 100;
    const muzzle = SimProjectile.muzzlePosition({
      position: character.body.getPosition(), angle, worldWidth: WORLD_WIDTH, heightAt
    });
    const { dx, dy } = muzzle;
    const start = V(muzzle.x, muzzle.y);
    const body = world.createBody({
      type: "dynamic",
      position: start,
      bullet: true,
      linearDamping: 0,
      userData: { kind: "projectile" }
    });
    const fixture = body.createFixture({
      shape: new P.Circle(0.105), density: 0.18, restitution: 0.18, friction: 0.2,
      // Negative group index disables collision with the firing character's
      // own articulated bodies, without making the shot ghost through others.
      filterGroupIndex: character.collisionGroup
    });
    fixture.setUserData({ kind: "projectile" });
    const speed = POWER_100_SPEED * power;
    body.setLinearVelocity(V(dx * speed, dy * speed));
    projectile = body;
    projectileOwner = character;
    projectilePrevious = V(start.x, start.y);
    impactPoint = null;
    projectileHit = null;
    pendingImpact = false;
    statusEl.textContent = "Projectile in flight — wait for impact, then end turn";
    fireButton.disabled = true;
  }

  function explode(explicitPoint = null) {
    if (!projectile && !explicitPoint) return;
    const currentPosition = projectile ? projectile.getPosition() : null;
    const point = explicitPoint || impactPoint || currentPosition;
    if (projectile) world.destroyBody(projectile);
    projectile = null;
    projectileOwner = null;
    projectilePrevious = null;
    impactPoint = null;
    const directHit = projectileHit;
    projectileHit = null;
    const radius = difficulty.carveRadius;
    const blastRadius = difficulty.blastRadius;
    const removedCells = terrainSystem.carveCircle(point.x, point.y, radius);
    rebuildTerrain();
    // Cartoon damage: a puff of dust, never anything upsetting. This is the only
    // visual an explosion produces, at every difficulty.
    Effects.puff(point.x, point.y, { radius: radius * 0.9 });
    const damageEvents = [];

    for (const character of characters) {
      if (character.eliminated) continue;
      const p = character.body.getPosition();
      const dx = p.x - point.x;
      const dy = p.y - point.y;
      const distance = Math.hypot(dx, dy);
      const isDirectTarget = directHit?.character === character;
      const damage = GameDamage.damageFor({
        direct: isDirectTarget ? directHit : null,
        distance, blastRadius, damageScale: difficulty.damageScale
      });

      if (damage > 0) {
        character.health = Math.max(0, character.health - damage);
        Effects.wobble(character);
        damageEvents.push({
          character, damage, direct: isDirectTarget,
          location: isDirectTarget ? directHit.location : "splash"
        });
        damagePopups.push({
          x: p.x, y: p.y + 0.9, damage, direct: isDirectTarget,
          expires: performance.now() + 1100
        });
      }

      // An explosion is an impulse to every piece of the one rig, not a state
      // change. The rig tumbles, settles, and gets itself back up.
      //
      // The impulse falloff uses a fixed reference distance, not the difficulty's
      // blast radius. A bigger blast radius on Easy is meant to make a near miss
      // still count as a hit; if the shove also fell off over that wider radius,
      // Easy would knock combatants *harder* than Hard at close range, which is
      // the opposite of what the setting promises. Reach and strength are
      // separate knobs: blastRadius controls reach, knockbackScale controls
      // strength.
      const { knockback, impactStrength } = GameDamage.knockbackFor({
        distance, knockbackScale: difficulty.knockbackScale
      });
      if (GameDamage.isBlastHit({ direct: isDirectTarget, impactStrength })) {
        const strength = GameDamage.blastStrength({
          direct: isDirectTarget, knockbackScale: difficulty.knockbackScale
        });
        character.applyBlast(point, strength, KNOCKBACK_REACH,
          isDirectTarget ? point : null);
      } else if (knockback > 0) {
        character.applyImpulse(V(dx / Math.max(0.1, distance) * knockback,
          dy / Math.max(0.1, distance) * knockback + 0.4));
      }

      if (character.health <= 0) {
        character.eliminated = true;
        character.kill();
      }
    }

    const damageSummary = damageEvents.map(event =>
      (event.character.team === 0 ? "Blue " : "Red ") + event.character.number +
      " -" + event.damage + (event.direct ? " direct " + event.location : " splash")
    ).join(" · ");
    const eliminated = damageEvents.filter(event => event.character.health <= 0)
      .map(event => (event.character.team === 0 ? "Blue " : "Red ") + event.character.number + " eliminated");
    statusEl.textContent = (damageSummary || "No combatants damaged") +
      (eliminated.length ? " · " + eliminated.join(", ") : "") +
      " · crater " + removedCells + " cells";
    updateHud();
  }

  const classifyHitLocation = (character, fixture, point) =>
    GameDamage.classifyHitLocation(fixture, point, character.body.getPosition());

  function detectProjectileImpact() {
    if (!projectile || !projectilePrevious) return;
    const current = projectile.getPosition();
    let hit = false;

    world.rayCast(projectilePrevious, current, (fixture, point, normal, fraction) => {
      if (fixture.getUserData()?.kind === "projectile") return -1;
      const bodyKind = fixture.getBody().getUserData()?.kind;
      if (bodyKind === "terrain" || bodyKind === "character") {
        if (bodyKind === "character") {
          const target = characters.find(character =>
            character.body === fixture.getBody() ||
            character.rig?.bodies.some(body => body === fixture.getBody()));
          if (target && target === projectileOwner) return -1;
        }
        impactPoint = V(point.x, point.y);
        if (bodyKind === "character") {
          const target = characters.find(character =>
            character.body === fixture.getBody() ||
            character.rig?.bodies.some(body => body === fixture.getBody()));
          if (target) projectileHit = { character: target, location: classifyHitLocation(target, fixture, point) };
        }
        hit = true;
        return fraction;
      }
      return -1;
    });

    if (hit) {
      pendingImpact = true;
      return;
    }

    // Out of bounds. The vertical limit is the world floor, not a hard-coded
    // ceiling: a shot fired from the floor of a deep crater legitimately
    // starts below y = 0 and must not detonate in the shooter's own pit.
    if (SimProjectile.isOutOfBounds(current, WORLD_WIDTH, WORLD_FLOOR)) {
      const clamped = SimProjectile.clampToBounds(current, WORLD_WIDTH, WORLD_FLOOR);
      impactPoint = V(clamped.x, clamped.y);
      pendingImpact = true;
      return;
    }

    projectilePrevious = V(current.x, current.y);
  }

  function checkBoundaries() {
    for (const character of characters) {
      if (character.eliminated) continue;
      const p = character.body.getPosition();
      if (p.x < 0 || p.x > WORLD_WIDTH || p.y < WORLD_FLOOR) {
        // On Easy a fall off the map is a rescue, not a death. This is the
        // "nobody drowns" promise made concrete: the combatant is put back on
        // the nearest standable ground instead of being removed from the match.
        if (!difficulty.drowns) {
          character.placeAt(character.standableX(p.x));
          statusEl.textContent = "Phew — back on solid ground.";
          continue;
        }
        character.eliminated = true;
        character.destroy();
        statusEl.textContent = (character.team === 0 ? "Blue" : "Red") + " character crossed a lethal boundary";
      }
    }
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvasWidth = Math.max(1, rect.width);
    canvasHeight = Math.max(1, rect.height);
    canvas.width = Math.round(canvasWidth * pixelRatio);
    canvas.height = Math.round(canvasHeight * pixelRatio);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  }

  function worldToScreen(x, y, scale, offsetX) {
    return ViewCamera.toScreen(x, y, { scale, offsetX, canvasHeight, cameraY });
  }

  function drawTerrain(scale, offsetX) {
    terrainSystem.draw(ctx, (x, y) => worldToScreen(x, y, scale, offsetX), Palette.TERRAIN);
  }

  function drawCharacter(character, scale, offsetX) {
    return RenderCharacter.drawCharacter(ctx, character, {
      scale,
      toScreen: (x, y) => worldToScreen(x, y, scale, offsetX)
    }, Palette, Effects);
  }

  function drawAim(scale, offsetX) {
    const character = activeCharacter();
    if (!canAct(character) || projectile || activeAction === "attack") return;
    ViewRenderer.drawAim(ctx, {
      position: character.body.getPosition(),
      angle: Number(angleInput.value) * Math.PI / 180,
      power: Number(powerInput.value) / 100,
      scale,
      toScreen: (x, y) => worldToScreen(x, y, scale, offsetX)
    });
  }
  function drawDamagePopups(scale, offsetX) {
    damagePopups = ViewRenderer.drawDamagePopups(ctx, {
      popups: damagePopups,
      now: performance.now(),
      scale,
      toScreen: (x, y) => worldToScreen(x, y, scale, offsetX)
    });
  }

  function drawProjectile(scale, offsetX) {
    if (!projectile) return;
    ViewRenderer.drawProjectile(ctx, {
      position: projectile.getPosition(),
      scale,
      toScreen: (x, y) => worldToScreen(x, y, scale, offsetX)
    });
  }
  function render() {
    ctx.clearRect(0, 0, canvasWidth, canvasHeight);
    const { scale, offsetX } = ViewCamera.fit(WORLD_WIDTH, WORLD_HEIGHT, canvasWidth, canvasHeight);
    const livingHighest = characters.filter(c => !c.eliminated).reduce((max, c) => Math.max(max, c.body.getPosition().y), 0);
    const rigHighest = characters.filter(c => c.rig).reduce((max, c) =>
      Math.max(max, ...c.rig.pieces.map(piece => piece.body.getPosition().y)), 0);
    const highest = Math.max(0, livingHighest, rigHighest, projectile ? projectile.getPosition().y : 0);
    cameraY = ViewCamera.cameraFor(highest);
    ViewRenderer.drawSky(ctx, { canvasWidth, canvasHeight, palette: Palette });

    drawTerrain(scale, offsetX);
    drawAim(scale, offsetX);
    characters.forEach(character => drawCharacter(character, scale, offsetX));
    drawProjectile(scale, offsetX);
    Effects.draw(ctx, (x, y) => worldToScreen(x, y, scale, offsetX), scale);
    drawDamagePopups(scale, offsetX);

    if (characters.some(c => c.eliminated)) {
      ViewRenderer.drawFallenBanner(ctx, { canvasWidth, canvasHeight });
    }
  }

  // One fixed simulation tick. Extracted from frame() so tests can advance the
  // real game clock without an animation loop.
  function fixedStep() {
    moveActive();
    updateCharacterRigs();
    world.step(FIXED_STEP, 180, 60);
    detectProjectileImpact();
    if (pendingImpact) {
      pendingImpact = false;
      explode();
    }
    checkBoundaries();
    updateRigStability();
    updateTurnTransition();
    Effects.update(FIXED_STEP);
  }

  function frame(timestamp) {
    if (!lastFrame) lastFrame = timestamp;
    // Cap the elapsed time at one 50 ms slice. A backgrounded tab, a breakpoint,
    // or a slow first paint can produce a multi-second gap, and replaying it
    // would run hundreds of physics steps in one frame — the simulation would
    // visibly teleport. This clamp, not the pause bookkeeping, is what makes a
    // long gap safe.
    const elapsed = Math.min((timestamp - lastFrame) / 1000, 0.05);
    lastFrame = timestamp;
    // A paused game must not accumulate time, or resuming would fast-forward
    // through every tick that elapsed while the menu was open.
    if (!paused) {
      accumulator += elapsed;
      while (accumulator >= FIXED_STEP) {
        fixedStep();
        accumulator -= FIXED_STEP;
      }
    }
    render();
    requestAnimationFrame(frame);
  }

  function setPaused(value) {
    const next = Boolean(value);
    if (next === paused) return;
    paused = next;
    // Drop any held input so a key released while the menu was open cannot
    // leave the combatant walking after resume.
    held = GameInput.emptyHeld();
    jumpQueued = false;
    tapMoveDirection = 0;
    tapMoveRemaining = 0;
    accumulator = 0;
    lastFrame = 0;
    if (pauseMenu) pauseMenu.hidden = !paused;
    document.body.classList.toggle("paused", paused);
    if (pauseButton) pauseButton.setAttribute("aria-expanded", String(paused));
    if (paused) {
      statusEl.textContent = "Paused";
      resumeButton?.focus?.();
    } else {
      statusEl.textContent = "Physics running";
    }
  }

  function applyDifficulty(value) {
    options = { ...options, difficulty: GameOptions.normaliseDifficulty(value) };
    difficulty = GameOptions.tuning(options.difficulty);
    GameOptions.write(storage, options);
    for (const button of difficultyButtons) {
      const selected = button.dataset.difficulty === options.difficulty;
      button.setAttribute("aria-pressed", String(selected));
      button.classList.toggle("is-selected", selected);
    }
    const blurb = dom.difficultyBlurb;
    if (blurb) blurb.textContent = difficulty.blurb;
    statusEl.textContent = difficulty.label + " — " + difficulty.blurb;
  }

  function updateAimModeLabel() {
    aimModeButton.textContent = aimMode === "pullback" ? "Aim: Pullback" : "Aim: Precision";
    document.body.classList.toggle("aim-precision", aimMode === "precision");
  }

  function saveActiveAim() {
    const character = activeCharacter();
    if (!character) return;
    character.aimAngle = Number(angleInput.value);
    character.aimPower = Number(powerInput.value);
  }

  function restoreActiveAim() {
    const character = activeCharacter();
    if (!character) return;
    angleInput.value = String(character.aimAngle);
    powerInput.value = String(character.aimPower);
    setAimLabels();
  }

  function finishTurnChange() {
    activeIndex = GameMatch.nextLivingIndex(characters, activeIndex);
    pendingTurnChange = false;
    turnTransitionElapsed = 0;
    blockedTurnTime = 0;
    activeCanActLastFrame = canAct(activeCharacter());
    restoreActiveAim();
    updateHud();
  }

  function changeTurn() {
    if (projectile || pendingTurnChange) return;
    saveActiveAim();
    held = GameInput.emptyHeld();
    jumpBufferTime = 0;
    coyoteTime = 0;
    tapMoveDirection = 0;
    tapMoveRemaining = 0;
    jumpQueued = false;
    activeAction = null;
    pendingTurnChange = true;
    turnTransitionElapsed = 0;
    blockedTurnTime = 0;
    statusEl.textContent = "Turn transition — waiting for the combatants to settle";
    updateHud();
  }

  function updateTurnTransition() {
    if (pendingTurnChange) {
      turnTransitionElapsed += FIXED_STEP;
      // A pile of knocked-down ragdolls should not hold the next player's
      // turn hostage. Give impacts a brief settling window, then continue.
      if (GameMatch.allSettled(characters) ||
          turnTransitionElapsed >= GameMatch.SETTLE_TIMEOUT) finishTurnChange();
      return;
    }

    const active = activeCharacter();
    if (active && !canAct(active) && !projectile) {
      blockedTurnTime += FIXED_STEP;
      if (blockedTurnTime >= GameMatch.BLOCKED_TURN_TIMEOUT) changeTurn();
    } else {
      blockedTurnTime = 0;
    }

    const activeReady = canAct(active);
    if (activeReady !== activeCanActLastFrame) {
      activeCanActLastFrame = activeReady;
      updateHud();
    }
  }

  // All DOM wiring lives in src/view/bindings.js. These handlers are the only
  // bridge between an event and the game's state.
  const inputHandlers = {
    onHold(key, value) {
      held[key] = value;
      if (key === "jump" && value) {
        jumpQueued = true;
        jumpBufferTime = GameInput.JUMP_BUFFER_SECONDS;
      }
    },
    onJumpQueued(value) {
      jumpQueued = value;
      if (value) jumpBufferTime = GameInput.JUMP_BUFFER_SECONDS;
    },
    onTap(direction) {
      tapMoveDirection = direction;
      tapMoveRemaining = GameInput.TAP_MOVE_SECONDS;
    },
    isTap: GameInput.isTap,
    onTogglePause() { setPaused(!paused); },
    isPaused() { return paused; },
    onFire: fire,
    onAim({ angle, power }) {
      angleInput.value = String(angle);
      powerInput.value = String(power);
      setAimLabels();
      saveActiveAim();
    },
    canStart() {
      if (aimMode !== "pullback" || projectile) return false;
      if (activeAction === "move" || activeAction === "attack") return false;
      return canAct(activeCharacter());
    },
    onBlur() {
      held = GameInput.emptyHeld();
      jumpQueued = false;
      tapMoveDirection = 0;
      tapMoveRemaining = 0;
    }
  };

  dom.newMap.addEventListener("click", () => {
    seed = randomSeed();
    createWorld();
  });
  pauseButton?.addEventListener("click", () => setPaused(!paused));
  resumeButton?.addEventListener("click", () => setPaused(false));
  restartButton?.addEventListener("click", () => {
    setPaused(false);
    seed = randomSeed();
    createWorld();
  });
  for (const button of difficultyButtons) {
    button.addEventListener("click", () => applyDifficulty(button.dataset.difficulty));
  }
  fireButton.addEventListener("click", fire);
  endTurnButton.addEventListener("click", changeTurn);
  aimModeButton.addEventListener("click", () => {
    aimMode = aimMode === "pullback" ? "precision" : "pullback";
    updateAimModeLabel();
    statusEl.textContent = aimMode === "pullback"
      ? "Pullback aiming — drag away from your combatant and release to fire"
      : "Precision aiming — adjust angle and power, then fire";
  });
  angleInput.addEventListener("input", () => {
    setAimLabels();
    saveActiveAim();
  });
  powerInput.addEventListener("input", () => {
    setAimLabels();
    saveActiveAim();
  });

  ViewBindings.bindPullback(canvas, inputHandlers);
  ViewBindings.bindHoldButton(document.getElementById("move-left"), "left", inputHandlers);
  ViewBindings.bindHoldButton(document.getElementById("move-right"), "right", inputHandlers);
  ViewBindings.bindHoldButton(document.getElementById("jump"), "jump", inputHandlers);
  ViewBindings.bindKeyboard(window, inputHandlers);
  ViewBindings.suppressTouchDefaults(document);
  window.addEventListener("resize", resize);
  // Test hook: exposes live simulation state so node tests can drive the real
  // browser entry point instead of re-implementing its rules. Built by
  // src/view/test-hook.js so the game loop stays readable.
  window.__game = ViewTestHook.create({
    get terrainSystem() { return terrainSystem; },
    get characters() { return characters; },
    get projectile() { return projectile; },
    get activeIndex() { return activeIndex; },
    get worldFloor() { return WORLD_FLOOR; },
    get activeCharacter() { return activeCharacter(); },
    heightAt, hasGround, terrainAngleAt, fire, explode, checkBoundaries, createWorld, rebuildTerrain,
    tick(count = 1) { for (let i = 0; i < count; i++) fixedStep(); },
    render() { render(); },
    setAim(angleDegrees, power) {
      angleInput.value = String(angleDegrees);
      powerInput.value = String(power);
      setAimLabels();
      saveActiveAim();
    },
    setSeed(value) { seed = value; },
    carve(x, y, radius) { return terrainSystem.carveCircle(x, y, radius); },
    get paused() { return paused; },
    setPaused,
    get difficulty() { return options.difficulty; },
    get difficultyTuning() { return difficulty; },
    setDifficulty: applyDifficulty,
    get options() { return { ...options }; },
    get effects() { return Effects; },
    advanceFrame(milliseconds) {
      frameClock += milliseconds;
      frame(frameClock);
    },
    explodeAt(x, y) {
      explode(V(x, y));
    },
    __setHeld(value) {
      held = { ...GameInput.emptyHeld(), ...value };
    }
  });
  resize();
  setAimLabels();
  updateAimModeLabel();
  applyDifficulty(options.difficulty);
  seed = randomSeed();
  createWorld();
  requestAnimationFrame(frame);
})();
