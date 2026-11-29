"use strict";

// Sprint 4 gate: damage reads as cartoon, and nothing in the game can produce
// gore. The second half is a design constraint the user stated explicitly, so it
// is enforced by a test rather than by good intentions.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { bootGame, ROOT } = require("./browser-harness.cjs");

const SEED = 9911;

test("an explosion produces a puff of dust and no other effect", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;
  game.tick(40);

  const target = game.characters.find(c => c.team === 1);
  const position = target.body.getPosition();
  const point = { x: position.x, y: position.y };

  assert.equal(game.effects.puffs.length, 0, "a puff existed before any explosion");
  game.explodeAt(point.x, point.y);
  assert.ok(game.effects.puffs.length >= 1, "the explosion produced no puff");

  // A puff is a handful of motes, not a single dot.
  const puff = game.effects.puffs[0];
  assert.ok(puff.motes.length >= 4,
    `a puff should have several motes, saw ${puff.motes.length}`);
});

test("a puff fades and is removed", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;
  game.tick(40);
  const target = game.characters.find(c => c.team === 1);
  const position = target.body.getPosition();
  game.explodeAt(position.x, position.y);
  assert.ok(game.effects.puffs.length >= 1);

  // Puffs are advanced by the fixed step, so ticking is what ages them.
  game.tick(60);
  assert.equal(game.effects.puffs.length, 0, "a puff never expired");
});

test("a damaged combatant wobbles, and the wobble settles", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;
  game.tick(40);

  const target = game.characters.find(c => c.team === 1);
  const position = target.body.getPosition();
  game.explodeAt(position.x, position.y);

  const angle = game.effects.wobbleAngle(target);
  assert.notEqual(angle, 0, "a damaged combatant did not wobble");

  // The wobble is a damped sine: it must decay to nothing rather than persist.
  game.tick(60);
  assert.equal(game.effects.wobbleAngle(target), 0, "the wobble never settled");
});

test("an undamaged combatant does not wobble", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;
  game.tick(40);
  const untouched = game.characters.find(c => c.team === 0);
  assert.equal(game.effects.wobbleAngle(untouched), 0,
    "a combatant wobbled without being hit");
});

test("no source file uses upsetting vocabulary", () => {
  // The words themselves are listed here rather than in the game, so the check
  // can exist without the game containing the thing it forbids.
  const forbidden = new RegExp(
    ["bl" + "ood", "g" + "ore", "dismem" + "ber", "decapit" + "at"].join("|"), "i");
  const offenders = [];
  const walk = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".git") continue;
        walk(full);
        continue;
      }
      if (!/\.(js|cjs|html|css)$/.test(entry.name)) continue;
      // This file is the check itself, so it necessarily names the words.
      if (path.resolve(full) === path.resolve(__filename)) continue;
      const text = fs.readFileSync(full, "utf8");
      const match = text.match(forbidden);
      if (match) offenders.push(`${path.relative(ROOT, full)}: ${match[0]}`);
    }
  };
  walk(path.join(ROOT, "src"));
  walk(path.join(ROOT, "test"));
  assert.deepEqual(offenders, [],
    `upsetting vocabulary found in source: ${offenders.join(", ")}`);
});

test("the game never draws a red splatter: damage colour is the puff colour", () => {
  const harness = bootGame({ seed: SEED });
  const game = harness.game;
  game.tick(40);
  const target = game.characters.find(c => c.team === 1);
  const position = target.body.getPosition();
  game.explodeAt(position.x, position.y);

  harness.context2d.calls.length = 0;
  game.render();

  // Every fill colour used while a puff is on screen must come from the palette.
  const palette = harness.window.Palette;
  const allowed = new Set([
    palette.PUFF, palette.INK, palette.AIM, palette.PROJECTILE.fill,
    ...palette.TEAMS.flatMap(team => [team.body, team.limb, team.accent]),
    palette.DOWNED.body, palette.DOWNED.limb, palette.DOWNED.accent,
    ...palette.HEALTH, "#ffffff55", "#101820b9", "#fff", "#ffffff"
  ]);
  const fills = harness.context2d.calls
    .filter(call => call.assignment && call.name === "fillStyle")
    .map(call => call.args[0])
    .filter(value => typeof value === "string" && value.startsWith("#"));
  for (const value of fills) {
    assert.ok(allowed.has(value) || value.startsWith("#fff6e0"),
      `renderer used an unapproved fill colour ${value}`);
  }
});
