(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ViewCamera = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // World-to-screen projection and the vertical camera. The only module that
  // knows the canvas is a rectangle showing a slice of the world.

  // The world is fitted to the canvas with a uniform scale, letterboxed
  // horizontally so the battlefield stays centred at any aspect ratio.
  function fit(worldWidth, worldHeight, canvasWidth, canvasHeight) {
    const scale = Math.min(canvasWidth / worldWidth, canvasHeight / worldHeight);
    return { scale, offsetX: (canvasWidth - worldWidth * scale) / 2 };
  }

  // Screen y grows downward, world y grows upward, and the camera pans up to
  // follow a high shot.
  function toScreen(x, y, { scale, offsetX, canvasHeight, cameraY }) {
    return { x: offsetX + x * scale, y: canvasHeight - (y - cameraY) * scale };
  }

  // The camera only ever pans up, and only once something rises above the
  // default view. `highest` is the highest point of interest in the world.
  const CAMERA_HEADROOM = 10.4;

  function cameraFor(highest) {
    return Math.max(0, highest - CAMERA_HEADROOM);
  }

  return { fit, toScreen, cameraFor, CAMERA_HEADROOM };
});
