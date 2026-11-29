(() => {
  "use strict";

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const statusEl = document.getElementById("status");
  const activeNameEl = document.getElementById("active-name");
  const seedLabel = document.getElementById("seed-label");
  const angleInput = document.getElementById("angle");
  const powerInput = document.getElementById("power");
  const angleValue = document.getElementById("angle-value");
  const powerValue = document.getElementById("power-value");
  const fireButton = document.getElementById("fire");
  const endTurnButton = document.getElementById("end-turn");
  const aimModeButton = document.getElementById("aim-mode");
  const pauseButton = document.getElementById("pause");
  const pauseMenu = document.getElementById("pause-menu");
  const resumeButton = document.getElementById("resume");
  const restartButton = document.getElementById("restart");
  const difficultyButtons = Array.from(
    document.querySelectorAll?.("[data-difficulty]") || []
  );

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
  const WORLD_WIDTH = 24;
  const WORLD_HEIGHT = 13.5;
  const TERRAIN_SAMPLES = 121;
  // Bottom of the terrain mask and the only lethal vertical boundary. A
  // combatant standing on the floor of a deep crater is still on the map.
  const WORLD_FLOOR = -3;
  const FIXED_STEP = 1 / 50;
  const GRAVITY = 10;
  const POWER_100_SPEED = Math.sqrt(WORLD_WIDTH * GRAVITY);
  // How far an explosion's shove reaches. Deliberately independent of the
  // difficulty's blast radius: reach and strength are separate knobs, and tying
  // them together made Easy knock harder than Hard.
  const KNOCKBACK_REACH = 3.3;
  let world;
  let terrainSystem;
  let characters = [];
  let damagePopups = [];
  let activeIndex = 0;
  let aimMode = "pullback";
  let pullbackPointer = null;
  let pullbackOrigin = null;
  let pullbackDistance = 0;
  let projectile = null;
  let projectileOwner = null;
  let projectilePrevious = null;
  let impactPoint = null;
  let projectileHit = null;
  let pendingImpact = false;
  let seed = 1;
  let held = { left: false, right: false, jump: false };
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

  function mulberry32(value) {
    return function () {
      let t = value += 0x6D2B79F5;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function randomSeed() {
    return Math.floor(Math.random() * 0x7fffffff) || 1;
  }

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

  function generateTerrain(random) {
    const profile = [];
    let noise = 0;
    for (let i = 0; i < TERRAIN_SAMPLES; i++) {
      noise = noise * 0.72 + (random() - 0.5) * 0.62;
      const x = i / (TERRAIN_SAMPLES - 1);
      const broad = Math.sin(x * Math.PI * 2.1 + 0.4) * 0.78;
      const ridge = Math.sin(x * Math.PI * 4.7 + 1.7) * 0.28;
      profile.push(Math.max(2.2, Math.min(5.2, 3.55 + broad + ridge + noise)));
    }

    // Smooth the generated height profile without flattening its larger hills and valleys.
    const source = profile.slice();
    const weights = [1, 4, 6, 4, 1];
    for (let i = 0; i < TERRAIN_SAMPLES; i++) {
      let total = 0;
      let weightTotal = 0;
      for (let offset = -2; offset <= 2; offset++) {
        const sampleIndex = Math.max(0, Math.min(TERRAIN_SAMPLES - 1, i + offset));
        const weight = weights[offset + 2];
        total += source[sampleIndex] * weight;
        weightTotal += weight;
      }
      profile[i] = Math.max(2.2, Math.min(5.2, total / weightTotal));
    }
    return profile;
  }

  function rebuildTerrain() {
    terrainSystem.rebuildPhysics();
  }

  function shuffle(values, random) {
    const result = values.slice();
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  function randomTeamPositions(random, minX, maxX, count) {
    const positions = [];
    const safeSlope = x => Math.abs(terrainAngleAt(x)) <= 35 * Math.PI / 180;
    let attempts = 0;
    while (positions.length < count && attempts++ < 700) {
      const candidate = minX + random() * (maxX - minX);
      if (safeSlope(candidate) && positions.every(x => Math.abs(x - candidate) >= 1.35)) {
        positions.push(candidate);
      }
    }
    if (positions.length < count) {
      const candidates = Array.from({ length: 161 }, (_, index) =>
        minX + (index + 0.5) / 161 * (maxX - minX)
      ).filter(safeSlope);
      for (const candidate of shuffle(candidates, random)) {
        if (positions.length >= count) break;
        if (positions.every(x => Math.abs(x - candidate) >= 1.35)) positions.push(candidate);
      }
    }
    return shuffle(positions, random);
  }

  function makeCharacter(team, number, x) {
    const collisionGroup = -((team * 4) + number);
    const actor = Combatant.create(P, world, CharacterRig, {
      ActiveCharacter, x, heightAt, hasGround, terrainAngleAt,
      settingsForX: rigSettingsForX,
      collisionGroup, team, number, worldWidth: WORLD_WIDTH,
      isOccupied: (candidateX, self) => characters.some(other =>
        other !== self && !other.eliminated &&
        Math.abs(other.body.getPosition().x - candidateX) < 0.48)
    });
    Object.assign(actor, {
      color: Palette.team(team).body, eliminated: false,
      health: 100, maxHealth: 100,
      aimAngle: team === 0 ? 0 : 180, aimPower: 100
    });
    return actor;
  }

  function updateCharacterRigs() {
    for (const character of characters) {
      // Eliminated combatants are still ticked so their corpse can be frozen
      // once it settles; update() itself skips everything but that.
      const direction = character === activeCharacter()
        ? ((held.right ? 1 : 0) - (held.left ? 1 : 0) ||
          (tapMoveRemaining > 0 ? tapMoveDirection : 0))
        : null;
      character.update(FIXED_STEP, direction);
    }
  }

  // Every combatant is an articulated ragdoll at all times, so "is it standing"
  // is a mode check rather than a body-vs-rig branch.
  function updateRigStability() {
    for (const character of characters) {
      if (character.eliminated) continue;
      character.grounded = character.rig.legs.some(leg => CharacterRig.isGroundContact(leg.foot));
      if (character.mode === "standing") {
        const velocity = character.rig.hull.getLinearVelocity();
        if (character.grounded && Math.abs(velocity.x) < 0.35 &&
            Math.abs(velocity.y) < 0.35) character.stableTime += FIXED_STEP;
        else character.stableTime = 0;
      } else {
        character.stableTime = 0;
      }
    }
  }

  // Posture is not a turn requirement: a knocked-down combatant can
  // still aim and fire. Only locomotion requires a standing rig.
  function canAct(character) {
    return Boolean(!pendingTurnChange && character && !character.eliminated);
  }

  function canMove(character) {
    return Boolean(canAct(character) && !projectile &&
      character.mode === "standing" && character.stableTime >= 0.08);
  }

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
    const firstOrder = shuffle(firstTeam === 0 ? blueTeam : redTeam, random);
    const secondOrder = shuffle(firstTeam === 0 ? redTeam : blueTeam, random);
    characters = firstOrder.map((character, index) => [character, secondOrder[index]]).flat();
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
    held = { left: false, right: false, jump: false };
    jumpQueued = false;
    jumpBufferTime = 0;
    coyoteTime = 0;
    tapMoveDirection = 0;
    tapMoveRemaining = 0;
    pullbackPointer = null;
    pullbackOrigin = null;
    pullbackDistance = 0;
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
    const heldDirection = (held.right ? 1 : 0) - (held.left ? 1 : 0);
    let direction = heldDirection || (tapMoveRemaining > 0 ? tapMoveDirection : 0);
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
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const p = character.body.getPosition();
    const startX = Math.max(0.05, Math.min(WORLD_WIDTH - 0.05, p.x + dx * 0.62));
    // A prone torso may be partly inside the ground. Lift the muzzle clear
    // before launching so the first collision is not the shooter's own crater.
    // heightAt() reports the live mask, so a crater fired from is respected.
    const startY = Math.max(p.y + dy * 0.62 + 0.05, heightAt(startX) + 0.18);
    const start = V(startX, startY);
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
      let damage = 0;
      if (isDirectTarget) {
        damage = { head: 40, chest: 30, legs: 20 }[directHit.location];
      } else if (distance < blastRadius) {
        damage = Math.round(18 * (1 - distance / blastRadius));
      }
      damage = Math.round(damage * difficulty.damageScale);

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
      const knockback = 4.5 * Math.max(0, 1 - distance / KNOCKBACK_REACH) * difficulty.knockbackScale;
      const impactStrength = 11 * Math.max(0, 1 - distance / KNOCKBACK_REACH) * difficulty.knockbackScale;
      if (isDirectTarget || impactStrength > 3.5) {
        // The strength passed here is the impulse magnitude, so it has to carry
        // the difficulty scale. Passing a bare 10/11 made knockbackScale a
        // decoration: Easy and Hard shoved identically.
        const strength = (isDirectTarget ? 11 : 10) * difficulty.knockbackScale;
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

  function classifyHitLocation(character, fixture, point) {
    const fixtureLocation = fixture.getUserData()?.location;
    if (fixtureLocation) return fixtureLocation;
    const relativeHeight = point.y - character.body.getPosition().y;
    if (relativeHeight > 0.34) return "head";
    if (relativeHeight > -0.25) return "chest";
    return "legs";
  }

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
    if (current.x < 0 || current.x > WORLD_WIDTH || current.y < WORLD_FLOOR) {
      impactPoint = V(
        Math.max(0, Math.min(WORLD_WIDTH, current.x)),
        Math.max(WORLD_FLOOR, current.y)
      );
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
    return { x: offsetX + x * scale, y: canvasHeight - (y - cameraY) * scale };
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

    const p = character.body.getPosition();
    const angle = Number(angleInput.value) * Math.PI / 180;
    const power = Number(powerInput.value) / 100;
    const start = worldToScreen(p.x, p.y + 0.04, scale, offsetX);
    const length = scale * (0.42 + power * 1.05);
    const endX = start.x + Math.cos(angle) * length;
    const endY = start.y - Math.sin(angle) * length;
    const headLength = Math.max(7, scale * 0.16);
    const headAngle = Math.atan2(endY - start.y, endX - start.x);

    ctx.save();
    ctx.strokeStyle = "#fff0bd";
    ctx.fillStyle = "#fff0bd";
    ctx.lineWidth = Math.max(2.5, scale * 0.055);
    ctx.lineCap = "round";
    ctx.shadowColor = "#17232b88";
    ctx.shadowBlur = 4;
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(endX, endY);
    ctx.lineTo(
      endX - Math.cos(headAngle - 0.48) * headLength,
      endY - Math.sin(headAngle - 0.48) * headLength
    );
    ctx.lineTo(
      endX - Math.cos(headAngle + 0.48) * headLength,
      endY - Math.sin(headAngle + 0.48) * headLength
    );
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawDamagePopups(scale, offsetX) {
    const now = performance.now();
    damagePopups = damagePopups.filter(popup => popup.expires > now);
    for (const popup of damagePopups) {
      const progress = 1 - (popup.expires - now) / 1100;
      const screen = worldToScreen(popup.x, popup.y + progress * 0.42, scale, offsetX);
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - progress);
      ctx.textAlign = "center";
      ctx.font = "800 15px system-ui";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#17232b";
      ctx.fillStyle = popup.direct ? "#ffe08a" : "#ffffff";
      const label = "-" + popup.damage;
      ctx.strokeText(label, screen.x, screen.y);
      ctx.fillText(label, screen.x, screen.y);
      ctx.restore();
    }
  }

  function drawProjectile(scale, offsetX) {
    if (!projectile) return;
    const p = projectile.getPosition();
    const screen = worldToScreen(p.x, p.y, scale, offsetX);
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, Math.max(3, scale * 0.105), 0, Math.PI * 2);
    ctx.fillStyle = "#202a31";
    ctx.fill();
    ctx.strokeStyle = "#fff2c8";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  function render() {
    ctx.clearRect(0, 0, canvasWidth, canvasHeight);
    const scale = Math.min(canvasWidth / WORLD_WIDTH, canvasHeight / WORLD_HEIGHT);
    const offsetX = (canvasWidth - WORLD_WIDTH * scale) / 2;
    const livingHighest = characters.filter(c => !c.eliminated).reduce((max, c) => Math.max(max, c.body.getPosition().y), 0);
    const rigHighest = characters.filter(c => c.rig).reduce((max, c) =>
      Math.max(max, ...c.rig.pieces.map(piece => piece.body.getPosition().y)), 0);
    const highest = Math.max(0, livingHighest, rigHighest, projectile ? projectile.getPosition().y : 0);
    cameraY = Math.max(0, highest - 10.4);
    const sky = ctx.createLinearGradient(0, 0, 0, canvasHeight);
    sky.addColorStop(0, Palette.SKY.top);
    sky.addColorStop(1, Palette.SKY.bottom);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    ctx.fillStyle = "#ffffff55";
    ctx.beginPath();
    ctx.arc(canvasWidth * 0.78, canvasHeight * 0.18, Math.min(34, canvasWidth * 0.035), 0, Math.PI * 2);
    ctx.fill();

    drawTerrain(scale, offsetX);
    drawAim(scale, offsetX);
    characters.forEach(character => drawCharacter(character, scale, offsetX));
    drawProjectile(scale, offsetX);
    Effects.draw(ctx, (x, y) => worldToScreen(x, y, scale, offsetX), scale);
    drawDamagePopups(scale, offsetX);

    if (characters.some(c => c.eliminated)) {
      ctx.fillStyle = "#101820b9";
      ctx.fillRect(0, canvasHeight - 34, canvasWidth, 34);
      ctx.fillStyle = "#fff";
      ctx.font = "12px system-ui";
      ctx.textAlign = "center";
      ctx.fillText("A stick figure has fallen. Press New game to play again.", canvasWidth / 2, canvasHeight - 13);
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
    held = { left: false, right: false, jump: false };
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
    const blurb = document.getElementById("difficulty-blurb");
    if (blurb) blurb.textContent = difficulty.blurb;
    statusEl.textContent = difficulty.label + " — " + difficulty.blurb;
  }

  function updateAimModeLabel() {
    aimModeButton.textContent = aimMode === "pullback" ? "Aim: Pullback" : "Aim: Precision";
    document.body.classList.toggle("aim-precision", aimMode === "precision");
  }

  function updatePullbackAim(event) {
    if (!pullbackPointer) return;
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(canvasWidth / WORLD_WIDTH, canvasHeight / WORLD_HEIGHT);
    const offsetX = (canvasWidth - WORLD_WIDTH * scale) / 2;
    if (!pullbackOrigin) return;
    const pointerX = event.clientX - rect.left;
    const pointerY = event.clientY - rect.top;
    const dx = pullbackOrigin.x - pointerX;
    const dy = pointerY - pullbackOrigin.y;
    const pullDistance = Math.hypot(dx, dy);
    pullbackDistance = pullDistance;
    if (pullDistance < 18) return;
    let degrees = Math.atan2(dy, dx) * 180 / Math.PI;
    degrees = (degrees + 360) % 360;
    angleInput.value = String(Math.round(degrees));
    powerInput.value = String(Math.max(10, Math.min(100, Math.round(pullDistance / 1.65))));
    setAimLabels();
    saveActiveAim();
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
    for (let offset = 1; offset <= characters.length; offset++) {
      const nextIndex = (activeIndex + offset) % characters.length;
      if (!characters[nextIndex].eliminated) {
        activeIndex = nextIndex;
        break;
      }
    }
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
    held = { left: false, right: false, jump: false };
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
      const allSlow = characters.every(character => {
        if (character.eliminated) return true;
        const rig = character.rig;
        if (!rig) return true;
        const averageSpeed = rig.bodies.reduce(
          (sum, body) => sum + body.getLinearVelocity().length(), 0
        ) / rig.bodies.length;
        const averageSpin = rig.bodies.reduce(
          (sum, body) => sum + Math.abs(body.getAngularVelocity()), 0
        ) / rig.bodies.length;
        return averageSpeed < 1 && averageSpin < 2.8;
      });
      // A pile of knocked-down ragdolls should not hold the next player's
      // turn hostage. Give impacts a brief settling window, then continue.
      if (allSlow || turnTransitionElapsed >= 1.25) finishTurnChange();
      return;
    }

    const active = activeCharacter();
    if (active && !canAct(active) && !projectile) {
      blockedTurnTime += FIXED_STEP;
      if (blockedTurnTime >= 3) changeTurn();
    } else {
      blockedTurnTime = 0;
    }

    const activeReady = canAct(active);
    if (activeReady !== activeCanActLastFrame) {
      activeCanActLastFrame = activeReady;
      updateHud();
    }
  }

  function bindHoldButton(id, key) {
    const button = document.getElementById(id);
    let pressedAt = 0;
    const start = event => {
      event.preventDefault();
      pressedAt = Date.now();
      held[key] = true;
      if (key === "jump") {
        jumpQueued = true;
        jumpBufferTime = 0.16;
      }
      button.setPointerCapture?.(event.pointerId);
    };
    const stop = event => {
      event.preventDefault();
      held[key] = false;
      if (key === "jump") jumpQueued = false;
      if ((key === "left" || key === "right") && Date.now() - pressedAt < 180) {
        tapMoveDirection = key === "right" ? 1 : -1;
        tapMoveRemaining = 0.28;
      }
    };
    button.addEventListener("selectstart", event => event.preventDefault());
    button.addEventListener("contextmenu", event => event.preventDefault());
    button.addEventListener("dragstart", event => event.preventDefault());
    button.addEventListener("pointerdown", start);
    button.addEventListener("pointerup", stop);
    button.addEventListener("pointercancel", stop);
    button.addEventListener("lostpointercapture", stop);
  }

  document.getElementById("new-map").addEventListener("click", () => {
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
  canvas.addEventListener("pointerdown", event => {
    if (aimMode !== "pullback" || projectile || activeAction === "move" || activeAction === "attack") return;
    const character = activeCharacter();
    if (!canAct(character)) return;
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    pullbackOrigin = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    pullbackPointer = event.pointerId;
    pullbackDistance = 0;
    canvas.setPointerCapture(event.pointerId);
    updatePullbackAim(event);
  });
  canvas.addEventListener("pointermove", event => {
    if (pullbackPointer !== event.pointerId) return;
    event.preventDefault();
    updatePullbackAim(event);
  });
  const finishPullback = event => {
    if (pullbackPointer !== event.pointerId) return;
    event.preventDefault();
    updatePullbackAim(event);
    const shouldFire = pullbackDistance >= 18;
    pullbackPointer = null;
    pullbackOrigin = null;
    if (shouldFire) fire();
  };
  canvas.addEventListener("pointerup", finishPullback);
  canvas.addEventListener("pointercancel", event => {
    if (pullbackPointer === event.pointerId) {
      pullbackPointer = null;
      pullbackOrigin = null;
      pullbackDistance = 0;
    }
  });
  angleInput.addEventListener("input", () => {
    setAimLabels();
    saveActiveAim();
  });
  powerInput.addEventListener("input", () => {
    setAimLabels();
    saveActiveAim();
  });
  bindHoldButton("move-left", "left");
  bindHoldButton("move-right", "right");
  bindHoldButton("jump", "jump");

  window.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      // Auto-repeat must not toggle the menu. Holding Escape would otherwise
      // flicker the game between paused and running several times a second.
      if (!event.repeat) setPaused(!paused);
      return;
    }
    if (paused) return;
    if (["ArrowLeft", "ArrowRight", "ArrowUp", " "].includes(event.key)) event.preventDefault();
    if (event.key.toLowerCase() === "a" || event.key === "ArrowLeft") held.left = true;
    if (event.key.toLowerCase() === "d" || event.key === "ArrowRight") held.right = true;
    if (!event.repeat && (event.key.toLowerCase() === "w" || event.key === "ArrowUp" || event.key === " ")) {
      jumpQueued = true;
      jumpBufferTime = 0.16;
    }
    if (event.key === "Enter") fire();
  });
  window.addEventListener("keyup", event => {
    if (event.key.toLowerCase() === "a" || event.key === "ArrowLeft") held.left = false;
    if (event.key.toLowerCase() === "d" || event.key === "ArrowRight") held.right = false;
    if (event.key.toLowerCase() === "w" || event.key === "ArrowUp" || event.key === " ") jumpQueued = false;
  });
  window.addEventListener("blur", () => {
    held = { left: false, right: false, jump: false };
    jumpQueued = false;
    tapMoveDirection = 0;
    tapMoveRemaining = 0;
  });
  document.addEventListener("selectstart", event => {
    if (event.target.closest?.(".touch-control")) event.preventDefault();
  });
  document.addEventListener("contextmenu", event => {
    if (event.target.closest?.(".touch-control")) event.preventDefault();
  });
  window.addEventListener("resize", resize);

  // Test hook: exposes live simulation state so node tests can drive the real
  // browser entry point instead of re-implementing its rules.
  window.__game = {
    get terrainSystem() { return terrainSystem; },
    get characters() { return characters; },
    get projectile() { return projectile; },
    get activeIndex() { return activeIndex; },
    get worldFloor() { return WORLD_FLOOR; },
    get activeCharacter() { return activeCharacter(); },
    heightAt, hasGround, terrainAngleAt, fire, explode, checkBoundaries, createWorld, rebuildTerrain,
    tick(count = 1) { for (let i = 0; i < count; i++) fixedStep(); },
    // Tests drive the same render path the animation loop uses.
    render() { render(); },
    // fire() reads the aim from the DOM controls, so tests must set them the
    // same way a player does rather than writing character.aimAngle.
    setAim(angleDegrees, power) {
      angleInput.value = String(angleDegrees);
      powerInput.value = String(power);
      setAimLabels();
      saveActiveAim();
    },
    setSeed(value) { seed = value; },
    carve(x, y, radius) { return terrainSystem.carveCircle(x, y, radius); },
    // Pause and options are part of the game's contract, so tests drive the
    // same functions the menu buttons call.
    get paused() { return paused; },
    setPaused,
    get difficulty() { return options.difficulty; },
    get difficultyTuning() { return difficulty; },
    setDifficulty: applyDifficulty,
    get options() { return { ...options }; },
    get effects() { return Effects; },
    // Drives the real frame loop, including its pause gate, so a test can prove
    // that pausing stops the clock rather than only setting a flag. The clock is
    // monotonic across calls, exactly like requestAnimationFrame's timestamp.
    advanceFrame(milliseconds) {
      frameClock += milliseconds;
      frame(frameClock);
    },
    // Detonates at an arbitrary point without needing a projectile in flight.
    explodeAt(x, y) {
      explode(V(x, y));
    },
    // Tests need to simulate a key being held when the menu opens. The real
    // keydown handler is not reachable from the VM, so this sets the same state.
    __setHeld(value) {
      held = { left: false, right: false, jump: false, ...value };
    }
  };

  resize();
  setAimLabels();
  updateAimModeLabel();
  applyDifficulty(options.difficulty);
  seed = randomSeed();
  createWorld();
  requestAnimationFrame(frame);
})();
