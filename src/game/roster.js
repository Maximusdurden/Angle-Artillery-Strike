(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.GameRoster = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Building and maintaining the roster of combatants. Owns the per-combatant
  // bookkeeping (health, aim, stable time) that is not part of the ragdoll
  // itself, so main.js only has to say "build a match" and "tick them".

  const MAX_HEALTH = 100;
  const STABLE_SPEED = 0.35;
  const STABLE_SECONDS = 0.08;
  const MIN_SEPARATION = 0.48;

  // A combatant is a ragdoll plus the match-level state the ragdoll does not
  // care about: which team, how much health, where it is aiming.
  function createCombatant({ planck, world, CharacterRig, ActiveCharacter, Combatant, Palette,
    team, number, x, heightAt, hasGround, terrainAngleAt, settingsForX, worldWidth, getCharacters }) {
    const collisionGroup = -((team * 4) + number);
    const actor = Combatant.create(planck, world, CharacterRig, {
      ActiveCharacter, x, heightAt, hasGround, terrainAngleAt,
      settingsForX,
      collisionGroup, team, number, worldWidth,
      // The roster is rebuilt on every new world, so this must read the live
      // list rather than capture one. A captured array goes stale the moment
      // createWorld reassigns it, and on the next world it still holds the
      // previous world's combatants — whose bodies have been destroyed.
      isOccupied: (candidateX, self) => getCharacters().some(other =>
        other !== self && !other.eliminated && other.body &&
        Math.abs(other.body.getPosition().x - candidateX) < MIN_SEPARATION)
    });
    Object.assign(actor, {
      color: Palette.team(team).body,
      eliminated: false,
      health: MAX_HEALTH,
      maxHealth: MAX_HEALTH,
      aimAngle: team === 0 ? 0 : 180,
      aimPower: 100
    });
    return actor;
  }

  // Every combatant is an articulated ragdoll at all times, so "is it standing"
  // is a mode check rather than a body-vs-rig branch. stableTime is what gates
  // locomotion: a rig that is still settling cannot walk.
  function updateStability(characters, CharacterRig, fixedStep) {
    for (const character of characters) {
      if (character.eliminated) continue;
      character.grounded = character.rig.legs.some(leg => CharacterRig.isGroundContact(leg.foot));
      if (character.mode === "standing") {
        const velocity = character.rig.hull.getLinearVelocity();
        if (character.grounded && Math.abs(velocity.x) < STABLE_SPEED &&
            Math.abs(velocity.y) < STABLE_SPEED) character.stableTime += fixedStep;
        else character.stableTime = 0;
      } else {
        character.stableTime = 0;
      }
    }
  }

  // Posture is not a turn requirement: a knocked-down combatant can still aim
  // and fire. Only locomotion requires a standing rig.
  function canAct(character, pendingTurnChange) {
    return Boolean(!pendingTurnChange && character && !character.eliminated);
  }

  function canMove(character, { pendingTurnChange, projectile }) {
    return Boolean(canAct(character, pendingTurnChange) && !projectile &&
      character.mode === "standing" && character.stableTime >= STABLE_SECONDS);
  }

  return {
    MAX_HEALTH,
    STABLE_SPEED,
    STABLE_SECONDS,
    MIN_SEPARATION,
    createCombatant,
    updateStability,
    canAct,
    canMove
  };
});
