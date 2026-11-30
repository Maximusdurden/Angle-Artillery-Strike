(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ViewDom = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Every element the game touches, resolved once. Keeping the lookups in one
  // place means main.js never has to know an element id, and a missing element
  // is visible here rather than scattered through the file.

  function resolve(document) {
    return {
      canvas: document.getElementById("game"),
      status: document.getElementById("status"),
      activeName: document.getElementById("active-name"),
      seedLabel: document.getElementById("seed-label"),
      angle: document.getElementById("angle"),
      power: document.getElementById("power"),
      angleValue: document.getElementById("angle-value"),
      powerValue: document.getElementById("power-value"),
      fire: document.getElementById("fire"),
      endTurn: document.getElementById("end-turn"),
      aimMode: document.getElementById("aim-mode"),
      pause: document.getElementById("pause"),
      pauseMenu: document.getElementById("pause-menu"),
      resume: document.getElementById("resume"),
      restart: document.getElementById("restart"),
      newMap: document.getElementById("new-map"),
      difficultyBlurb: document.getElementById("difficulty-blurb"),
      difficultyButtons: Array.from(
        document.querySelectorAll?.("[data-difficulty]") || []
      )
    };
  }

  return { resolve };
});
