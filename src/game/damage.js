(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.GameDamage = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Damage and knockback rules. Pure functions: they decide *what* an explosion
  // does to a combatant, and the caller applies it. Keeping the arithmetic here
  // means the numbers can be tested without a physics world.

  // How far an explosion's shove reaches. Deliberately independent of the
  // difficulty's blast radius: reach and strength are separate knobs, and tying
  // them together made Easy knock harder than Hard at close range.
  const KNOCKBACK_REACH = 3.3;

  // Direct hits are location-specific; splash falls off with distance.
  const DIRECT_DAMAGE = { head: 40, chest: 30, legs: 20 };
  const SPLASH_DAMAGE = 18;

  function directDamage(location) {
    return DIRECT_DAMAGE[location] ?? 0;
  }

  // Damage for one combatant from one explosion. `direct` is the hit record when
  // this combatant was struck directly, otherwise null.
  function damageFor({ direct, distance, blastRadius, damageScale }) {
    let damage = 0;
    if (direct) {
      damage = directDamage(direct.location);
    } else if (distance < blastRadius) {
      damage = Math.round(SPLASH_DAMAGE * (1 - distance / blastRadius));
    }
    return Math.round(damage * damageScale);
  }

  // The shove applied to a combatant. Reach uses KNOCKBACK_REACH, strength uses
  // the difficulty's knockbackScale, and the two never share a radius.
  function knockbackFor({ distance, knockbackScale }) {
    const reach = Math.max(0, 1 - distance / KNOCKBACK_REACH);
    return {
      knockback: 4.5 * reach * knockbackScale,
      impactStrength: 11 * reach * knockbackScale
    };
  }

  // Whether a combatant is shoved as a whole rig (a real blast) or merely nudged.
  function isBlastHit({ direct, impactStrength }) {
    return Boolean(direct) || impactStrength > 3.5;
  }

  // The impulse magnitude handed to the rig. It has to carry the difficulty
  // scale: passing a bare 10/11 made knockbackScale a decoration, so Easy and
  // Hard shoved identically.
  function blastStrength({ direct, knockbackScale }) {
    return (direct ? 11 : 10) * knockbackScale;
  }

  // Which body part a hit landed on, from the fixture's own tag when it has one,
  // otherwise from the impact height relative to the torso.
  function classifyHitLocation(fixture, point, torsoPosition) {
    const fixtureLocation = fixture.getUserData()?.location;
    if (fixtureLocation) return fixtureLocation;
    const relativeHeight = point.y - torsoPosition.y;
    if (relativeHeight > 0.34) return "head";
    if (relativeHeight > -0.25) return "chest";
    return "legs";
  }

  return {
    KNOCKBACK_REACH,
    DIRECT_DAMAGE,
    SPLASH_DAMAGE,
    directDamage,
    damageFor,
    knockbackFor,
    isBlastHit,
    blastStrength,
    classifyHitLocation
  };
});
