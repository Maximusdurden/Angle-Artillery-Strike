(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.GameInput = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Held-input state and the tap-vs-hold rule. Kept out of the simulation so the
  // sim never reads a clock: a tap is resolved here into a timed move request,
  // and the sim only sees "walk this way for this long".

  const TAP_THRESHOLD_MS = 180;
  const TAP_MOVE_SECONDS = 0.28;
  const JUMP_BUFFER_SECONDS = 0.16;
  const COYOTE_SECONDS = 0.12;

  function emptyHeld() {
    return { left: false, right: false, jump: false };
  }

  // A press shorter than the threshold is a tap, which becomes a short
  // self-terminating walk. Holding is handled by the held flags instead.
  function isTap(pressedAt, releasedAt) {
    return releasedAt - pressedAt < TAP_THRESHOLD_MS;
  }

  // The direction the player is asking for, combining held keys with any
  // remaining tap. Held input wins, so pressing a key cancels a tap cleanly.
  function requestedDirection(held, tap) {
    const heldDirection = (held.right ? 1 : 0) - (held.left ? 1 : 0);
    if (heldDirection) return heldDirection;
    return tap.remaining > 0 ? tap.direction : 0;
  }

  return {
    TAP_THRESHOLD_MS,
    TAP_MOVE_SECONDS,
    JUMP_BUFFER_SECONDS,
    COYOTE_SECONDS,
    emptyHeld,
    isTap,
    requestedDirection
  };
});
