(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SimProjectile = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Projectile launch geometry and impact detection. The body itself is created
  // by the caller, which owns the physics world; this module decides where the
  // muzzle is and what the shot hit.

  const PROJECTILE_RADIUS = 0.105;
  const MUZZLE_OFFSET = 0.62;
  // A prone torso may be partly inside the ground. Lift the muzzle clear before
  // launching so the first collision is not the shooter's own crater.
  const MUZZLE_CLEARANCE = 0.05;
  const MUZZLE_GROUND_CLEARANCE = 0.18;

  // Where a shot starts. `heightAt` reports the live mask, so a crater fired
  // from is respected rather than the pre-carve surface.
  function muzzlePosition({ position, angle, worldWidth, heightAt }) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const startX = Math.max(0.05, Math.min(worldWidth - 0.05, position.x + dx * MUZZLE_OFFSET));
    const startY = Math.max(
      position.y + dy * MUZZLE_OFFSET + MUZZLE_CLEARANCE,
      heightAt(startX) + MUZZLE_GROUND_CLEARANCE
    );
    return { x: startX, y: startY, dx, dy };
  }

  // A shot that leaves the world detonates at the boundary rather than flying
  // forever. The vertical limit is the world floor, not a hard-coded ceiling: a
  // shot fired from the floor of a deep crater legitimately starts below y = 0
  // and must not detonate in the shooter's own pit.
  function isOutOfBounds(position, worldWidth, worldFloor) {
    return position.x < 0 || position.x > worldWidth || position.y < worldFloor;
  }

  function clampToBounds(position, worldWidth, worldFloor) {
    return {
      x: Math.max(0, Math.min(worldWidth, position.x)),
      y: Math.max(worldFloor, position.y)
    };
  }

  // Which combatant owns a fixture, if any. A rig is twelve bodies, so a hit on
  // an arm must resolve to the combatant that arm belongs to.
  function ownerOfBody(body, characters) {
    return characters.find(character =>
      character.body === body ||
      character.rig?.bodies.some(rigBody => rigBody === body)
    ) || null;
  }

  return {
    PROJECTILE_RADIUS,
    MUZZLE_OFFSET,
    muzzlePosition,
    isOutOfBounds,
    clampToBounds,
    ownerOfBody
  };
});
