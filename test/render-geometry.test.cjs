"use strict";

// Sprint 4 gate: the renderer must be reviewable on its own terms.
//
// Sprint 2's audit proved the old render tests were blind: collapsing all twelve
// bodies of a rig onto a single point still passed every assertion, because the
// tests counted draw calls rather than checking where the calls landed. These
// tests assert on geometry — where the bones actually are, and how far apart the
// joints that hold them together are — so a collapsed or detached rig fails.

const test = require("node:test");
const assert = require("node:assert/strict");
const { bootGame } = require("./browser-harness.cjs");

const SEED = 9911;

function boot() {
  const harness = bootGame({ seed: SEED });
  harness.game.tick(60);
  return harness;
}

// How far apart the rig's bodies are spread. A standing figure spans roughly
// 1.0–1.6 units; a rig collapsed onto one point spans zero. This is the
// measurement the old render suite was missing.
function bodySpan(rig) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const body of rig.bodies) {
    const position = body.getPosition();
    minX = Math.min(minX, position.x);
    maxX = Math.max(maxX, position.x);
    minY = Math.min(minY, position.y);
    maxY = Math.max(maxY, position.y);
  }
  return Math.hypot(maxX - minX, maxY - minY);
}

// Draws one combatant through the real renderer with a known view transform, so
// the recorded calls can be mapped back to world positions exactly.
function drawOne(harness, character, effects = null) {
  const { window, context2d } = harness;
  const scale = 50;
  const offsetX = 0;
  const cameraY = 0;
  const canvasHeight = 675;
  const view = {
    scale,
    toScreen: (x, y) => ({ x: offsetX + x * scale, y: canvasHeight - (y - cameraY) * scale })
  };
  context2d.calls.length = 0;
  context2d.strokes.length = 0;
  const result = window.RenderCharacter.drawCharacter(
    context2d, character, view, window.Palette, effects);
  return { result, calls: context2d.calls.slice(), view };
}

test("every bone is drawn where its body actually is", () => {
  const harness = boot();
  const character = harness.game.characters.find(c => !c.eliminated && c.rig);
  assert.ok(character, "no living combatant to draw");

  const { calls, view } = drawOne(harness, character);
  const translates = calls.filter(call => call.name === "translate");
  const rig = character.rig;

  // One translate per bone, in rig.pieces order. If the renderer ever draws a
  // bone somewhere other than its body's position, this mapping breaks.
  assert.equal(translates.length, rig.pieces.length,
    `expected one translate per bone (${rig.pieces.length}), saw ${translates.length}`);

  for (let i = 0; i < rig.pieces.length; i++) {
    const piece = rig.pieces[i];
    const position = piece.body.getPosition();
    const expected = view.toScreen(position.x, position.y);
    const actual = translates[i].args;
    assert.ok(Math.abs(actual[0] - expected.x) < 0.01 && Math.abs(actual[1] - expected.y) < 0.01,
      `${piece.name} drawn at ${actual[0].toFixed(2)},${actual[1].toFixed(2)} ` +
      `but its body is at ${expected.x.toFixed(2)},${expected.y.toFixed(2)}`);
  }
});

test("a rig collapsed onto a single point is detected", () => {
  const harness = boot();
  const victim = harness.game.characters.find(c => !c.eliminated && c.rig);
  assert.ok(victim, "no living combatant to collapse");
  const rig = victim.rig;

  const healthy = bodySpan(rig);
  assert.ok(healthy > 0.8,
    `a standing rig should span at least 0.8 units, measured ${healthy.toFixed(3)}`);

  // Collapse every body onto the torso. This is the exact mutation that passed
  // the Sprint 2 render suite: the draw calls still happen, the figure is gone.
  const target = rig.hull.getPosition();
  for (const body of rig.bodies) {
    body.setTransform(target, body.getAngle());
    body.setLinearVelocity({ x: 0, y: 0 });
    body.setAngularVelocity(0);
  }

  const collapsed = bodySpan(rig);
  assert.ok(collapsed < 0.05,
    `a collapsed rig still spans ${collapsed.toFixed(3)} units, ` +
    "so the connectivity check cannot see a collapsed figure");

  // And the renderer must reflect it: every bone now draws at one point.
  const { calls } = drawOne(harness, victim);
  const translates = calls.filter(call => call.name === "translate");
  const xs = translates.map(call => call.args[0]);
  const ys = translates.map(call => call.args[1]);
  const spread = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  assert.ok(spread < 1,
    `a collapsed rig still draws its bones ${spread.toFixed(2)}px apart`);
});

test("a rig's drawn extent matches its physical extent", () => {
  const harness = boot();
  const character = harness.game.characters.find(c => !c.eliminated && c.rig);
  const rig = character.rig;

  // Physical extent, in world units, from the bodies themselves.
  let minY = Infinity;
  let maxY = -Infinity;
  for (const piece of rig.pieces) {
    const position = piece.body.getPosition();
    minY = Math.min(minY, position.y - piece.halfHeight);
    maxY = Math.max(maxY, position.y + piece.halfHeight);
  }
  const worldHeight = maxY - minY;
  assert.ok(worldHeight > 1.2 && worldHeight < 2.2,
    `a standing rig should be roughly 1.6 units tall, measured ${worldHeight.toFixed(2)}`);

  const { calls, view } = drawOne(harness, character);
  const ys = calls.filter(call => call.name === "translate").map(call => call.args[1]);
  const drawnSpread = Math.max(...ys) - Math.min(...ys);

  // The spread of bone *centres* is smaller than the full height by roughly one
  // bone length at each end, so compare against a generous band.
  const expected = worldHeight * view.scale;
  assert.ok(drawnSpread > expected * 0.5 && drawnSpread < expected * 1.6,
    `drawn bone spread ${drawnSpread.toFixed(1)}px does not match a ${expected.toFixed(1)}px figure`);
});

test("the head is drawn large enough for a face to read", () => {
  const harness = boot();
  const character = harness.game.characters.find(c => !c.eliminated && c.rig);
  const { calls } = drawOne(harness, character);

  // The head is the first arc drawn, at the origin of its own transform.
  const headArc = calls.find(call => call.name === "arc" && call.args[0] === 0 && call.args[1] === 0);
  assert.ok(headArc, "no head circle was drawn");
  const radius = headArc.args[2];

  // At the game's real zoom a figure is about 60px tall. A head smaller than
  // 7px cannot show two eyes and a mouth, which is the whole point of drawing
  // one — this is the assertion that catches "head drawn at physical size".
  const realScale = Math.min(1200 / 24, 675 / 13.5);
  const realRadius = radius * (realScale / 50);
  assert.ok(realRadius >= 7,
    `the head is ${realRadius.toFixed(1)}px at the game's zoom, too small for a face`);

  // And it must be a circle, not an ellipse: one radius, not two.
  assert.equal(headArc.args[3], 0);
  assert.ok(Math.abs(headArc.args[4] - Math.PI * 2) < 1e-6);
});

test("the torso is a line, not a slab", () => {
  const harness = boot();
  const character = harness.game.characters.find(c => !c.eliminated && c.rig);
  const { calls } = drawOne(harness, character);

  // The torso is the first stroke after the head. A stick figure's body must be
  // close to its limbs in weight; a thick block turns the figure into a blob.
  const headArcIndex = calls.findIndex(call => call.name === "arc" && call.args[0] === 0);
  const torsoStroke = calls.slice(headArcIndex).find(call => call.name === "stroke");
  assert.ok(torsoStroke, "no torso stroke was drawn");

  // The recorder snapshots paint state at stroke() time, so read the width from
  // the stroke record rather than from the call arguments.
  const torsoWidth = harness.context2d.strokes[0].lineWidth;
  const limbWidth = Math.max(2.2, 50 * 0.072);
  assert.ok(torsoWidth < limbWidth * 2,
    `the torso is ${torsoWidth.toFixed(1)}px wide against ${limbWidth.toFixed(1)}px limbs, ` +
    "which reads as a slab rather than a stick figure");
});

test("the wobble reaches the canvas, and the health bar does not wobble with it", () => {
  const harness = boot();
  const game = harness.game;
  const victim = game.characters.find(c => !c.eliminated && c.rig);

  // Damage the combatant so it is wobbling.
  const position = victim.body.getPosition();
  game.explodeAt(position.x, position.y);
  const angle = game.effects.wobbleAngle(victim);
  assert.notEqual(angle, 0, "the combatant is not wobbling, so this test proves nothing");

  const { calls } = drawOne(harness, victim, game.effects);

  // The wobble is a rotate() applied before the bones are drawn.
  const rotates = calls.filter(call => call.name === "rotate");
  assert.ok(rotates.length > 0, "the renderer never rotated anything");
  assert.ok(rotates.some(call => Math.abs(call.args[0] - angle) < 1e-9),
    `no rotate call used the wobble angle ${angle.toFixed(4)}; ` +
    `saw ${rotates.map(call => call.args[0].toFixed(4)).join(",")}`);

  // The health bar must be drawn outside the wobble transform, or it swings
  // with the figure and reads as broken.
  const barIndex = calls.findIndex(call => call.name === "fillRect");
  assert.ok(barIndex > 0, "no health bar was drawn");
  const restoresBeforeBar = calls.slice(0, barIndex)
    .filter(call => call.name === "restore").length;
  const savesBeforeBar = calls.slice(0, barIndex)
    .filter(call => call.name === "save").length;
  assert.equal(restoresBeforeBar, savesBeforeBar,
    "the health bar is drawn inside the wobble transform");
});

test("the two eyes are separated, not drawn on top of each other", () => {
  const harness = boot();
  const character = harness.game.characters.find(c => !c.eliminated && c.rig);
  const { calls } = drawOne(harness, character);

  // Eyes are the two small filled arcs drawn inside the head's transform, so
  // their x offsets are relative to the head centre.
  const headArcIndex = calls.findIndex(call => call.name === "arc" && call.args[0] === 0);
  const headRadius = calls[headArcIndex].args[2];
  const eyeArcs = calls.slice(headArcIndex + 1)
    .filter(call => call.name === "arc" && call.args[2] < headRadius * 0.5)
    .slice(0, 2);

  assert.equal(eyeArcs.length, 2, `expected two eyes, saw ${eyeArcs.length}`);
  const separation = Math.abs(eyeArcs[0].args[0] - eyeArcs[1].args[0]);
  assert.ok(separation > headRadius * 0.3,
    `the eyes are ${separation.toFixed(2)}px apart on a ${headRadius.toFixed(1)}px head, ` +
    "which draws them as one blob");
});

test("the torso's coloured core is thinner than its outline", () => {
  const harness = boot();
  const character = harness.game.characters.find(c => !c.eliminated && c.rig);
  drawOne(harness, character);

  // The torso is stroked twice: a wide dark outline, then a narrower coloured
  // core. If the core is not narrower the outline is invisible and the figure
  // loses its edge against the sky.
  const strokes = harness.context2d.strokes;
  assert.ok(strokes.length >= 2, "the torso was not stroked twice");
  const outline = strokes[0].lineWidth;
  const core = strokes[1].lineWidth;
  assert.ok(core < outline,
    `the torso core (${core.toFixed(2)}px) is not thinner than its outline (${outline.toFixed(2)}px)`);
  assert.ok(core > 0, "the torso core has no width");
});

test("eyes change with state: standing, tumbling and down are three distinct faces", () => {
  const harness = boot();
  const { window } = harness;
  const RenderCharacter = window.RenderCharacter;

  assert.equal(RenderCharacter.eyeStyle("standing"), RenderCharacter.EYE_OPEN);
  assert.equal(RenderCharacter.eyeStyle("tumbling"), RenderCharacter.EYE_X);
  assert.equal(RenderCharacter.eyeStyle("down"), RenderCharacter.EYE_CLOSED);

  // The mapping is not enough on its own: the renderer has to actually draw
  // differently. Record the head drawing for each state and compare.
  const character = harness.game.characters.find(c => !c.eliminated && c.rig);
  const drawFor = mode => {
    const original = character.mode;
    character.mode = mode;
    const { calls } = drawOne(harness, character);
    character.mode = original;
    return calls
      .filter(call => call.name === "arc" || call.name === "stroke" || call.name === "moveTo")
      .map(call => call.name + ":" + call.args.map(value =>
        typeof value === "number" ? value.toFixed(2) : String(value)).join(","))
      .join("|");
  };

  const standing = drawFor("standing");
  const tumbling = drawFor("tumbling");
  const down = drawFor("down");

  assert.notEqual(standing, tumbling, "a tumbling combatant draws the same face as a standing one");
  assert.notEqual(standing, down, "a dead combatant draws the same face as a living one");
  assert.notEqual(tumbling, down, "a tumbling combatant draws the same face as a dead one");
});

test("a dead combatant's eyes are closed and it wears a sad mouth", () => {
  const harness = boot();
  const victim = harness.game.characters.find(c => !c.eliminated && c.rig);
  victim.kill();
  assert.equal(victim.mode, "down");

  const { calls } = drawOne(harness, victim);

  // A closed eye is an arc, not a filled dot, so a dead head produces no small
  // filled circles at all. That is the difference the player sees.
  const scale = 50;
  const jointRadius = Math.max(1.6, scale * 0.032);
  const eyeDots = calls.filter(call => call.name === "arc" && call.args[2] < jointRadius - 1e-9);
  assert.equal(eyeDots.length, 0,
    `a dead combatant drew ${eyeDots.length} open eye dots`);

  // The sad mouth is the only arc swept from 1.18π to 1.82π.
  const mouthArcs = calls.filter(call => call.name === "arc" &&
    Math.abs(call.args[3] - 1.18 * Math.PI) < 1e-6 &&
    Math.abs(call.args[4] - 1.82 * Math.PI) < 1e-6);
  assert.equal(mouthArcs.length, 1, "a dead combatant drew no sad mouth");

  // A living combatant must not wear it.
  const living = harness.game.characters.find(c => !c.eliminated && c.rig);
  const livingCalls = drawOne(harness, living).calls;
  const livingMouths = livingCalls.filter(call => call.name === "arc" &&
    Math.abs(call.args[3] - 1.18 * Math.PI) < 1e-6);
  assert.equal(livingMouths.length, 0, "a living combatant drew a sad mouth");
});

test("the renderer uses no retired prototype colours", () => {
  const harness = boot();
  harness.context2d.calls.length = 0;
  harness.game.render();

  const retired = ["#287bd1", "#d64d4d", "#f2f5f7", "#5a6470"];
  const used = harness.context2d.calls
    .filter(call => call.assignment && typeof call.args[0] === "string")
    .map(call => call.args[0].toLowerCase());
  for (const colour of retired) {
    assert.ok(!used.includes(colour),
      `renderer still uses the retired prototype colour ${colour}`);
  }
});
