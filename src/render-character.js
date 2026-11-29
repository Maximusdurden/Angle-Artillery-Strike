(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.RenderCharacter = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // A stick figure is drawn from the physics bodies themselves, not from a
  // joint-to-joint skeleton. Each body becomes one rounded bone along its own
  // long axis, so when the ragdoll tumbles you can see every limb rotate on its
  // own. Drawing a skeleton instead would hide exactly the thing the ragdoll
  // exists to show.
  //
  // Thickness is floored in *screen* pixels, so a figure stays legible when the
  // canvas is small. That floor is the reason a limb never disappears at low
  // zoom.

  const EYE_OPEN = "open";
  const EYE_X = "x";
  const EYE_CLOSED = "closed";

  // How much larger the drawn head is than the physical one. The physics head is
  // a 0.135-unit circle; at the game's default zoom that is a 13px dot, which is
  // just large enough for a face to read. Any smaller and the eyes vanish.
  const HEAD_DRAW_SCALE = 1.35;

  // The single mapping from simulation state to face. A dead combatant closes
  // its eyes; a tumbling one gets X eyes. This is the cheapest change that makes
  // a stick figure read as alive, and it is what gives the corpse state a visual
  // identity instead of a grey tint alone.
  function eyeStyle(mode) {
    if (mode === "down") return EYE_CLOSED;
    if (mode === "tumbling") return EYE_X;
    return EYE_OPEN;
  }

  function boneEndpoints(piece) {
    const body = piece.body;
    const position = body.getPosition();
    const angle = body.getAngle();
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    // Feet are wide along local X; every other bone runs along local Y.
    const alongX = piece.name.endsWith("-foot");
    const half = alongX ? piece.halfWidth : piece.halfHeight;
    const ax = alongX ? half : 0;
    const ay = alongX ? 0 : half;
    return {
      a: { x: position.x + ax * cos - ay * sin, y: position.y + ax * sin + ay * cos },
      b: { x: position.x - ax * cos + ay * sin, y: position.y - ax * sin - ay * cos }
    };
  }

  function drawEyes(context, style, radius, ink) {
    const offset = radius * 0.34;
    const eyeY = -radius * 0.16;
    const eyeRadius = Math.max(1, radius * 0.16);
    context.strokeStyle = ink;
    context.fillStyle = ink;
    context.lineCap = "round";
    context.lineWidth = Math.max(1.2, radius * 0.13);

    for (const side of [-1, 1]) {
      const x = side * offset;
      if (style === EYE_OPEN) {
        context.beginPath();
        context.arc(x, eyeY, eyeRadius, 0, Math.PI * 2);
        context.fill();
      } else if (style === EYE_X) {
        const arm = eyeRadius * 1.5;
        context.beginPath();
        context.moveTo(x - arm, eyeY - arm);
        context.lineTo(x + arm, eyeY + arm);
        context.moveTo(x + arm, eyeY - arm);
        context.lineTo(x - arm, eyeY + arm);
        context.stroke();
      } else {
        // A closed eye is a short downward arc: a lid, not a line, so it reads
        // as asleep rather than as a missing eye.
        context.beginPath();
        context.arc(x, eyeY - eyeRadius * 0.6, eyeRadius * 1.5, 0.15 * Math.PI, 0.85 * Math.PI);
        context.stroke();
      }    }
  }

  function drawMouth(context, style, radius, ink) {
    if (style !== EYE_CLOSED) return;
    context.strokeStyle = ink;
    context.lineWidth = Math.max(1.4, radius * 0.16);
    context.lineCap = "round";
    context.beginPath();
    // A small frown, drawn as an arc whose ends sit lower than its middle.
    // Cartoon sad, never distressed.
    context.arc(0, radius * 0.62, radius * 0.42, 1.18 * Math.PI, 1.82 * Math.PI);
    context.stroke();
  }

  /**
   * Draws one combatant and returns what it drew.
   * @returns {{ bounds: {minX:number,maxX:number,minY:number,maxY:number}, eyes: string, bones: number } | null}
   */
  function drawCharacter(context, character, view, palette, effects) {
    const rig = character.rig;
    if (!rig) return null;

    const scale = view.scale;
    const toScreen = view.toScreen;
    const downed = character.mode === "down";
    const skin = palette.skin(character.team, downed);
    const ink = palette.INK;
    const eyes = eyeStyle(character.mode);

    const boneWidth = Math.max(2.2, scale * 0.072);
    const jointRadius = Math.max(1.6, scale * 0.032);
    const outlineWidth = Math.max(1.4, scale * 0.028);

    const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
    const track = point => {
      if (point.x < bounds.minX) bounds.minX = point.x;
      if (point.x > bounds.maxX) bounds.maxX = point.x;
      if (point.y < bounds.minY) bounds.minY = point.y;
      if (point.y > bounds.maxY) bounds.maxY = point.y;
    };

    const hull = rig.hull.getPosition();
    const anchor = toScreen(hull.x, hull.y);
    const wobble = effects ? effects.wobbleAngle(character) : 0;

    context.save();
    if (wobble) {
      context.translate(anchor.x, anchor.y);
      context.rotate(wobble);
      context.translate(-anchor.x, -anchor.y);
    }

    for (const piece of rig.pieces) {
      const body = piece.body;
      const position = body.getPosition();
      const point = toScreen(position.x, position.y);
      const angle = body.getAngle();
      const ends = boneEndpoints(piece);
      track(ends.a);
      track(ends.b);

      context.save();
      context.translate(point.x, point.y);
      context.rotate(-angle);

      if (piece.name === "head") {
        // The head is drawn larger than its physics body. A stick figure at this
        // zoom is about 60px tall, which makes the physical head a 12px circle —
        // far too small for a face to read. A cartoon head is oversized anyway,
        // and the eyes are the whole point of drawing one.
        const radius = Math.max(5, piece.halfWidth * scale * HEAD_DRAW_SCALE);
        context.beginPath();
        context.arc(0, 0, radius, 0, Math.PI * 2);
        context.fillStyle = skin.body;
        context.fill();
        context.lineWidth = Math.max(1.4, scale * 0.022);
        context.strokeStyle = ink;
        context.stroke();
        drawEyes(context, eyes, radius, ink);
        drawMouth(context, eyes, radius, ink);
      } else if (piece.name === "torso") {
        // The torso is a line, not a slab. A stick figure's body is the same
        // weight as its limbs; drawing it as a thick rounded block turns the
        // figure into a blob and hides the arms behind it.
        const halfHeight = piece.halfHeight * scale;
        context.lineCap = "round";
        context.lineWidth = boneWidth * 1.35;
        context.strokeStyle = ink;
        context.beginPath();
        context.moveTo(0, -halfHeight);
        context.lineTo(0, halfHeight);
        context.stroke();
        context.lineWidth = Math.max(1.8, boneWidth * 1.35 - outlineWidth);
        context.strokeStyle = skin.body;
        context.stroke();
      } else if (piece.name.endsWith("-foot")) {
        // Feet are wide along the body's local X axis, not its Y axis, so they
        // have to be drawn as a flat bone or they collapse into a stub.
        const halfLength = piece.halfWidth * scale;
        context.lineCap = "round";
        context.lineWidth = boneWidth;
        context.strokeStyle = ink;
        context.beginPath();
        context.moveTo(-halfLength, 0);
        context.lineTo(halfLength, 0);
        context.stroke();
        context.lineWidth = Math.max(1.6, boneWidth - outlineWidth);
        context.strokeStyle = skin.limb;
        context.stroke();
      } else {
        // Arms and legs are long thin bodies, so a bone along the body's local Y
        // axis is the right read.
        const halfHeight = piece.halfHeight * scale;
        context.lineCap = "round";
        context.lineWidth = boneWidth;
        context.strokeStyle = ink;
        context.beginPath();
        context.moveTo(0, -halfHeight);
        context.lineTo(0, halfHeight);
        context.stroke();
        context.lineWidth = Math.max(1.6, boneWidth - outlineWidth);
        context.strokeStyle = skin.limb;
        context.stroke();
      }
      context.restore();
    }

    // Joint dots sit on the real joint anchors, so the dot a player sees is the
    // pivot the solver uses. Drawing them at bone centres instead would put a
    // dot in the middle of every limb and none at the knee.
    for (const joint of rig.joints) {
      const world = joint.getAnchorA();
      const point = toScreen(world.x, world.y);
      context.beginPath();
      context.arc(point.x, point.y, jointRadius, 0, Math.PI * 2);
      context.fillStyle = skin.body;
      context.fill();
      context.lineWidth = Math.max(1, scale * 0.014);
      context.strokeStyle = ink;
      context.stroke();
    }

    context.restore();

    const barWidth = scale * 0.72;
    const barHeight = Math.max(3, scale * 0.055);
    const barY = -scale * 1.02;
    context.fillStyle = ink;
    context.fillRect(anchor.x - barWidth / 2, anchor.y + barY, barWidth, barHeight);
    context.fillStyle = palette.HEALTH[character.team] || palette.HEALTH[0];
    context.fillRect(
      anchor.x - barWidth / 2,
      anchor.y + barY,
      barWidth * Math.max(0, character.health / character.maxHealth),
      barHeight
    );

    return { bounds, eyes, bones: rig.pieces.length };
  }

  return { drawCharacter, eyeStyle, boneEndpoints, HEAD_DRAW_SCALE, EYE_OPEN, EYE_X, EYE_CLOSED };
});
