(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SimMath = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Simulation math lives behind one module so the physics can be reasoned about
  // (and later replayed or ported) without reaching into the renderer. Nothing
  // here touches the DOM, the clock, or a random stream.

  const TAU = Math.PI * 2;

  // Wrap an angle into (-PI, PI]. Joint targets and torso tilt are compared
  // through this, so a rig that spins past a full turn does not read as a
  // 6-radian error.
  function wrapAngle(angle) {
    let wrapped = angle % TAU;
    if (wrapped > Math.PI) wrapped -= TAU;
    if (wrapped <= -Math.PI) wrapped += TAU;
    return wrapped;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  // Distance between two points given as {x, y} or planck vectors.
  function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  // The unit vector from a to b, or (0, 0) when they coincide. Callers that
  // divide by the result must guard, which is why the zero case is explicit
  // rather than a NaN.
  function direction(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) return { x: 0, y: 0 };
    return { x: dx / length, y: dy / length };
  }

  // Linear falloff from 1 at the centre to 0 at the radius, clamped. Used by
  // every blast so reach and strength stay separate knobs.
  function falloff(distanceFromCentre, radius) {
    if (radius <= 0) return 0;
    return clamp(1 - distanceFromCentre / radius, 0, 1);
  }

  return { TAU, wrapAngle, clamp, lerp, distance, direction, falloff };
});
