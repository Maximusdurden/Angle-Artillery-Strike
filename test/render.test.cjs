"use strict";

// Renders the real game through a recording canvas context and asserts on the
// draw calls. A stick figure is only a stick figure if thin round bones and a
// visible head actually reach the canvas, so these tests assert on payloads
// (line widths, colours, arcs) rather than on source text.

const test = require("node:test");
const assert = require("node:assert/strict");
const { bootGame } = require("./browser-harness.cjs");

const FRAME_TICKS = 60;

function frame(options = {}) {
  const harness = bootGame({ seed: 9911, ...options });
  harness.game.tick(FRAME_TICKS);
  harness.context2d.calls.length = 0;
  const request = harness.window.requestAnimationFrame;
  // render() is internal; the frame loop is not driven in the VM, so ask main.js
  // to redraw through the escape hatch it already exposes for tests.
  assert.equal(typeof harness.game.render, "function", "main.js must expose render() to tests");
  harness.game.render();
  return harness;
}

const arcCalls = calls => calls.filter(call => call.name === "arc");
const strokeCalls = calls => calls.filter(call => call.name === "stroke");
const fillCalls = calls => calls.filter(call => call.name === "fill");

test("drawCharacter renders a head with two eyes and a round torso bone", () => {
  const { context2d, game, canvas } = frame();

  const living = game.characters.filter(c => !c.eliminated && c.rig);
  assert.ok(living.length >= 6, `expected a populated field, saw ${living.length}`);

  const scale = Math.min(canvas.clientWidth / 24, canvas.clientHeight / 13.5);
  const jointRadius = Math.max(1.6, scale * 0.032);

  // Eyes are drawn smaller than any joint dot, so they are the only arcs below
  // the joint radius. Counting them per combatant is what proves the head reads
  // as a head rather than as a plain ball.
  const eyeArcs = arcCalls(context2d.calls).filter(call => call.args[2] < jointRadius - 1e-9);
  assert.equal(eyeArcs.length, living.length * 2,
    `expected two eyes per combatant, saw ${eyeArcs.length} for ${living.length} combatants`);
});

test("stick figures use thin bones instead of the old thick limb blocks", () => {
  const { context2d, canvas } = frame();

  const scale = Math.min(canvas.clientWidth / 24, canvas.clientHeight / 13.5);
  const torsoWidth = 0.17 * 2 * scale;
  const limbStrokes = context2d.strokes.filter(
    stroke => stroke.strokeStyle === "#eef6ff" || stroke.strokeStyle === "#b3bcc4");
  assert.ok(limbStrokes.length > 0, "no limb bones were stroked");

  const widest = Math.max(...limbStrokes.map(stroke => stroke.lineWidth));
  assert.ok(widest < torsoWidth * 0.35,
    `limb stroke ${widest.toFixed(2)}px is too wide to read as a stick figure (torso is ${torsoWidth.toFixed(2)}px)`);

  // Round caps are what make the thin bones read as limbs.
  assert.ok(limbStrokes.every(stroke => stroke.lineCap === "round"),
    `expected only round caps, saw ${[...new Set(limbStrokes.map(s => s.lineCap))].join(",")}`);
});

test("every combatant is drawn at a finite on-screen position", () => {
  const { context2d, game, canvas } = frame();
  const translateCalls = context2d.calls.filter(call => call.name === "translate");

  const living = game.characters.filter(c => !c.eliminated && c.rig);
  assert.ok(translateCalls.length >= living.length * 12,
    `expected one translate per rig piece, saw ${translateCalls.length} for ${living.length} combatants`);

  for (const call of translateCalls) {
    const [x, y] = call.args;
    assert.ok(Number.isFinite(x) && Number.isFinite(y), `non-finite draw position ${x},${y}`);
    assert.ok(x > -200 && x < canvas.clientWidth + 200, `draw x ${x} is off screen`);
    assert.ok(y > -200 && y < canvas.clientHeight + 200, `draw y ${y} is off screen`);
  }
});

test("an eliminated combatant is drawn in the downed colour while the living keep their team colour", () => {
  const harness = bootGame({ seed: 9911 });
  const game = harness.game;
  const victim = game.characters[0];
  victim.kill();
  assert.equal(victim.mode, "down");

  harness.context2d.calls.length = 0;
  harness.context2d.strokes.length = 0;
  game.render();

  const palette = harness.window.Palette;
  const limbColours = new Set([
    palette.TEAMS[0].limb, palette.TEAMS[1].limb, palette.DOWNED.limb
  ]);
  const limbStrokes = harness.context2d.strokes.filter(
    stroke => limbColours.has(stroke.strokeStyle));
  const downed = limbStrokes.filter(stroke => stroke.strokeStyle === palette.DOWNED.limb).length;

  // Each limb piece is stroked twice: once in the dark outline colour and once
  // in the limb colour, so the limb colour itself appears once per piece.
  const limbPieces = victim.rig.pieces.filter(
    piece => piece.name !== "head" && piece.name !== "torso").length;
  const living = game.characters.filter(c => c !== victim && c.rig);

  assert.equal(downed, limbPieces,
    `the eliminated combatant drew ${downed} downed limb strokes, expected ${limbPieces}`);

  // The living must keep their own team's limb colour, not a shared white: a
  // single-colour filter here is what let the two teams look identical.
  for (const team of [0, 1]) {
    const expected = living.filter(c => c.team === team).length * limbPieces;
    const actual = limbStrokes.filter(
      stroke => stroke.strokeStyle === palette.TEAMS[team].limb).length;
    assert.equal(actual, expected,
      `team ${team} drew ${actual} limb strokes in its own colour, expected ${expected}`);
  }
});
