(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.GameOptions = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const STORAGE_KEY = "angle-artillery-strike.options.v1";

  // Three difficulties, not a single on/off switch. The child-facing promise is
  // "Easy is forgiving"; the numbers below are the whole of that promise, so
  // they live in one table instead of being sprinkled through the game loop.
  //
  // `blastRadius` and `carveRadius` are deliberately separate: a bigger blast
  // radius makes a near miss still feel like a hit, while a bigger carve radius
  // would make the terrain dissolve under the player's feet.
  const DIFFICULTIES = Object.freeze({
    easy: Object.freeze({
      label: "Easy",
      blurb: "Bigger booms, gentler knocks. Nobody falls off the map.",
      blastRadius: 3.1,
      carveRadius: 1.5,
      damageScale: 0.75,
      knockbackScale: 0.7,
      drowns: false
    }),
    normal: Object.freeze({
      label: "Normal",
      blurb: "The way the game is meant to play.",
      blastRadius: 2.6,
      carveRadius: 1.7,
      damageScale: 1,
      knockbackScale: 1,
      drowns: true
    }),
    hard: Object.freeze({
      label: "Hard",
      blurb: "Smaller booms, harder knocks. Mind the edges.",
      blastRadius: 2.2,
      carveRadius: 1.8,
      damageScale: 1.15,
      knockbackScale: 1.25,
      drowns: true
    })
  });

  const DIFFICULTY_ORDER = Object.freeze(["easy", "normal", "hard"]);
  const DEFAULT_DIFFICULTY = "normal";

  function normaliseDifficulty(value) {
    return Object.prototype.hasOwnProperty.call(DIFFICULTIES, value)
      ? value
      : DEFAULT_DIFFICULTY;
  }

  function defaults() {
    return { difficulty: DEFAULT_DIFFICULTY };
  }

  // Storage is optional and untrusted. Three separate things can go wrong, and
  // all three must fall back to the defaults rather than break the game:
  //  - reading `window.localStorage` itself throws when cookies are blocked
  //    (Safari in private mode, some enterprise policies);
  //  - `getItem`/`setItem` can throw on a full or disabled store;
  //  - the stored value can be hand-edited into something that is not a
  //    difficulty at all.
  //
  // The window is passed in rather than read from the module scope: this file is
  // loaded both as a browser script and as a CommonJS module, and in the module
  // case there is no global `window` to read.
  //
  // The try/catch is the whole guard. It covers a null host (a TypeError on
  // property access) and a throwing getter alike, so there is no separate null
  // check to keep in sync.
  function safeStorage(host) {
    try {
      return host.localStorage || null;
    } catch (error) {
      return null;
    }
  }

  function read(storage) {
    const options = defaults();
    if (!storage) return options;
    let raw = null;
    try {
      raw = storage.getItem(STORAGE_KEY);
    } catch (error) {
      return options;
    }
    if (!raw) return options;
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return options;
    }
    if (parsed && typeof parsed === "object") {
      options.difficulty = normaliseDifficulty(parsed.difficulty);
    }
    return options;
  }

  function write(storage, options) {
    if (!storage) return false;
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify({
        difficulty: normaliseDifficulty(options.difficulty)
      }));
      return true;
    } catch (error) {
      return false;
    }
  }

  function tuning(difficulty) {
    return DIFFICULTIES[normaliseDifficulty(difficulty)];
  }

  return {
    STORAGE_KEY, DIFFICULTIES, DIFFICULTY_ORDER, DEFAULT_DIFFICULTY,
    defaults, read, write, tuning, normaliseDifficulty, safeStorage
  };
});
