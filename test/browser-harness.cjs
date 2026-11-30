"use strict";

// Boots src/main.js inside a VM with a recording 2D context so tests can assert
// on real game behaviour and on real draw calls without a browser.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const planck = require("planck");

const ROOT = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

// Records every canvas call in order so a test can assert what the renderer
// actually drew instead of re-deriving it from source.
function createRecordingContext() {
  const calls = [];
  const strokes = [];
  const gradient = { addColorStop() {} };
  const state = {};
  const recorder = new Proxy(state, {
    get(target, key) {
      if (key === "calls") return calls;
      if (key === "strokes") return strokes;
      if (key in target) return target[key];
      return (...args) => {
        calls.push({ name: String(key), args });
        // Snapshot the paint state at stroke() time; asserting on the style that
        // was live when the stroke happened is the only way to tell a limb from
        // a torso without re-deriving the renderer.
        if (key === "stroke") {
          strokes.push({
            lineWidth: target.lineWidth,
            strokeStyle: target.strokeStyle,
            lineCap: target.lineCap
          });
        }
        if (String(key).startsWith("createLinear") || String(key).startsWith("createRadial")) return gradient;
        if (key === "measureText") return { width: 8 };
        if (key === "getImageData") return { data: new Uint8ClampedArray(4) };
        return undefined;
      };
    },
    set(target, key, value) {
      // Property assignments (lineWidth, strokeStyle, ...) are part of the
      // drawing contract too, so record them alongside method calls.
      if (typeof value !== "object" && typeof value !== "function") {
        calls.push({ name: String(key), args: [value], assignment: true });
      }
      target[key] = value;
      return true;
    }
  });
  return recorder;
}

function makeElement(id, rect) {
  return {
    id,
    value: id === "angle" ? "45" : id === "power" ? "100" : "",
    textContent: "",
    disabled: false,
    hidden: false,
    dataset: {},
    style: {},
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] ?? null; },
    focus() {},
    addEventListener() {},
    removeEventListener() {},
    setPointerCapture() {},
    releasePointerCapture() {},
    getBoundingClientRect() {
      return { width: rect.width, height: rect.height, left: 0, top: 0 };
    }
  };
}

// A minimal localStorage. Tests need to prove an option survives a reload, so
// the store has to outlive one bootGame() call.
function createStorage(initial) {
  const data = new Map(Object.entries(initial || {}));
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); },
    clear() { data.clear(); },
    get length() { return data.size; },
    get data() { return data; }
  };
}

/**
 * Boots the production scripts and returns handles the tests drive.
 * @param {{ width?: number, height?: number, pixelRatio?: number, seed?: number, storage?: object }} options
 */
function bootGame(options = {}) {
  const width = options.width ?? 1200;
  const height = options.height ?? 675;
  const pixelRatio = options.pixelRatio ?? 1;
  const storage = options.storage || createStorage();

  const worlds = [];
  const P = Object.assign({}, planck);
  P.World = function (...args) {
    const world = new planck.World(...args);
    worlds.push(world);
    return world;
  };

  const elements = new Map();
  const windowListeners = {};
  const context2d = createRecordingContext();
  const canvas = makeElement("game", { width, height });
  canvas.width = 0;
  canvas.height = 0;
  canvas.clientWidth = width;
  canvas.clientHeight = height;
  canvas.getContext = () => context2d;

  // Difficulty buttons are looked up by attribute, so the harness has to model
  // them as real elements rather than returning a fresh stub per call.
  const difficultyButtons = ["easy", "normal", "hard"].map(name => {
    const button = makeElement("difficulty-" + name, { width, height });
    button.dataset.difficulty = name;
    return button;
  });

  const document = {
    body: { classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } } },
    getElementById(id) {
      if (id === "game") return canvas;
      if (!elements.has(id)) elements.set(id, makeElement(id, { width, height }));
      return elements.get(id);
    },
    querySelectorAll(selector) {
      if (selector === "[data-difficulty]") return difficultyButtons;
      return [];
    },
    querySelector() { return null; },
    addEventListener() {},
    removeEventListener() {}
  };

  const window = {
    planck: P,
    CharacterRig: require(path.join(ROOT, "src/character-rig.js")),
    ActiveCharacter: require(path.join(ROOT, "src/sim/active-character.js")),
    Combatant: require(path.join(ROOT, "src/sim/combatant.js")),
    Palette: require(path.join(ROOT, "src/palette.js")),
    RenderCharacter: require(path.join(ROOT, "src/render-character.js")),
    GameOptions: require(path.join(ROOT, "src/options.js")),
    Effects: require(path.join(ROOT, "src/effects.js")),
    SimRng: require(path.join(ROOT, "src/sim/rng.js")),
    SimMath: require(path.join(ROOT, "src/sim/math.js")),
    SimTerrain: require(path.join(ROOT, "src/sim/terrain-gen.js")),
    SimProjectile: require(path.join(ROOT, "src/sim/projectile.js")),
    GameDamage: require(path.join(ROOT, "src/game/damage.js")),
    GameMatch: require(path.join(ROOT, "src/game/match.js")),
    GameRoster: require(path.join(ROOT, "src/game/roster.js")),
    ViewCamera: require(path.join(ROOT, "src/view/camera.js")),
    ViewRenderer: require(path.join(ROOT, "src/view/renderer.js")),
    GameInput: require(path.join(ROOT, "src/input.js")),
    ViewDom: require(path.join(ROOT, "src/view/dom.js")),
    ViewTestHook: require(path.join(ROOT, "src/view/test-hook.js")),
    ViewBindings: require(path.join(ROOT, "src/view/bindings.js")),
    devicePixelRatio: pixelRatio,
    addEventListener(type, handler) {
      (windowListeners[type] = windowListeners[type] || []).push(handler);
    },
    removeEventListener() {}
  };
  // A test can pass a storage whose `localStorage` getter throws, which is what
  // Safari in private mode does. Assigning normally would hide that.
  if (options.storage && Object.getOwnPropertyDescriptor(options.storage, "localStorage")) {
    Object.defineProperty(window, "localStorage",
      Object.getOwnPropertyDescriptor(options.storage, "localStorage"));
  } else {
    window.localStorage = storage;
  }

  const context = vm.createContext({
    window,
    document,
    performance: { now: () => 0 },
    requestAnimationFrame() {},
    console,
    Date,
    Math,
    JSON,
    globalThis: undefined
  });

  vm.runInContext(read("src/palette.js"), context, { filename: "src/palette.js" });
  vm.runInContext(read("src/options.js"), context, { filename: "src/options.js" });
  vm.runInContext(read("src/effects.js"), context, { filename: "src/effects.js" });
  vm.runInContext(read("src/sim/rng.js"), context, { filename: "src/sim/rng.js" });
  vm.runInContext(read("src/sim/math.js"), context, { filename: "src/sim/math.js" });
  vm.runInContext(read("src/sim/terrain-gen.js"), context, { filename: "src/sim/terrain-gen.js" });
  vm.runInContext(read("src/sim/projectile.js"), context, { filename: "src/sim/projectile.js" });
  vm.runInContext(read("src/game/damage.js"), context, { filename: "src/game/damage.js" });
  vm.runInContext(read("src/game/match.js"), context, { filename: "src/game/match.js" });
  vm.runInContext(read("src/game/roster.js"), context, { filename: "src/game/roster.js" });
  vm.runInContext(read("src/view/camera.js"), context, { filename: "src/view/camera.js" });
  vm.runInContext(read("src/view/renderer.js"), context, { filename: "src/view/renderer.js" });
  vm.runInContext(read("src/input.js"), context, { filename: "src/input.js" });
  vm.runInContext(read("src/view/dom.js"), context, { filename: "src/view/dom.js" });
  vm.runInContext(read("src/view/test-hook.js"), context, { filename: "src/view/test-hook.js" });
  vm.runInContext(read("src/view/bindings.js"), context, { filename: "src/view/bindings.js" });
  vm.runInContext(read("src/terrain.js"), context, { filename: "src/terrain.js" });
  vm.runInContext(read("src/sim/active-character.js"), context, { filename: "src/sim/active-character.js" });
  vm.runInContext(read("src/render-character.js"), context, { filename: "src/render-character.js" });
  vm.runInContext(read("src/main.js"), context, { filename: "src/main.js" });

  const game = window.__game;
  if (options.seed !== undefined && game) {
    game.setSeed(options.seed);
    game.createWorld();
  }

  // Lets a test deliver a real keydown to the handlers main.js registered,
  // instead of reaching into its private state.
  const pressKey = event => {
    const payload = { preventDefault() {}, repeat: false, ...event };
    for (const handler of windowListeners.keydown || []) handler(payload);
  };
  if (game) game.__pressKey = pressKey;

  return {
    game, worlds, canvas, elements, context2d, window, document, storage,
    difficultyButtons, pressKey, windowListeners
  };
}

module.exports = { bootGame, createRecordingContext, createStorage, ROOT };
