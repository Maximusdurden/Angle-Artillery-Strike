(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ViewTestHook = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // The window.__game surface. It exists so node tests can drive the real
  // browser entry point — the same functions the buttons call — instead of
  // re-implementing the game's rules in a parallel harness.
  //
  // `api` is a bag of getters and functions owned by main.js. Passing it in
  // keeps this module free of any knowledge of the game's internals while still
  // exposing them for tests.
  function create(api) {
    return {
      get terrainSystem() { return api.terrainSystem; },
      get characters() { return api.characters; },
      get projectile() { return api.projectile; },
      get activeIndex() { return api.activeIndex; },
      get worldFloor() { return api.worldFloor; },
      get activeCharacter() { return api.activeCharacter; },
      heightAt: api.heightAt,
      hasGround: api.hasGround,
      terrainAngleAt: api.terrainAngleAt,
      fire: api.fire,
      explode: api.explode,
      checkBoundaries: api.checkBoundaries,
      createWorld: api.createWorld,
      rebuildTerrain: api.rebuildTerrain,
      tick: api.tick,
      render: api.render,
      setAim: api.setAim,
      setSeed: api.setSeed,
      carve: api.carve,
      get paused() { return api.paused; },
      setPaused: api.setPaused,
      get difficulty() { return api.difficulty; },
      get difficultyTuning() { return api.difficultyTuning; },
      setDifficulty: api.setDifficulty,
      get options() { return api.options; },
      get effects() { return api.effects; },
      advanceFrame: api.advanceFrame,
      explodeAt: api.explodeAt,
      __setHeld: api.__setHeld
    };
  }

  return { create };
});
