(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ViewRenderer = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Everything that paints the battlefield. This is the only layer allowed to
  // read the wall clock, because a damage popup's lifetime is a presentation
  // concern and must never feed back into the simulation.

  const POPUP_LIFETIME_MS = 1100;
  const POPUP_RISE = 0.42;

  function drawSky(ctx, { canvasWidth, canvasHeight, palette }) {
    const sky = ctx.createLinearGradient(0, 0, 0, canvasHeight);
    sky.addColorStop(0, palette.SKY.top);
    sky.addColorStop(1, palette.SKY.bottom);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    ctx.fillStyle = "#ffffff55";
    ctx.beginPath();
    ctx.arc(canvasWidth * 0.78, canvasHeight * 0.18,
      Math.min(34, canvasWidth * 0.035), 0, Math.PI * 2);
    ctx.fill();
  }

  // The aim arrow. Length encodes power so the player can read the shot without
  // looking at the slider.
  function drawAim(ctx, { position, angle, power, scale, toScreen }) {
    const start = toScreen(position.x, position.y + 0.04);
    const length = scale * (0.42 + power * 1.05);
    const endX = start.x + Math.cos(angle) * length;
    const endY = start.y - Math.sin(angle) * length;
    const headLength = Math.max(7, scale * 0.16);
    const headAngle = Math.atan2(endY - start.y, endX - start.x);

    ctx.save();
    ctx.strokeStyle = "#fff0bd";
    ctx.fillStyle = "#fff0bd";
    ctx.lineWidth = Math.max(2.5, scale * 0.055);
    ctx.lineCap = "round";
    ctx.shadowColor = "#17232b88";
    ctx.shadowBlur = 4;
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(endX, endY);
    ctx.lineTo(
      endX - Math.cos(headAngle - 0.48) * headLength,
      endY - Math.sin(headAngle - 0.48) * headLength
    );
    ctx.lineTo(
      endX - Math.cos(headAngle + 0.48) * headLength,
      endY - Math.sin(headAngle + 0.48) * headLength
    );
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawProjectile(ctx, { position, scale, toScreen }) {
    const screen = toScreen(position.x, position.y);
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, Math.max(3, scale * 0.105), 0, Math.PI * 2);
    ctx.fillStyle = "#202a31";
    ctx.fill();
    ctx.strokeStyle = "#fff2c8";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Damage numbers rise and fade. Expired popups are dropped here, which is why
  // this returns the surviving list rather than mutating in place.
  function drawDamagePopups(ctx, { popups, now, scale, toScreen }) {
    const alive = popups.filter(popup => popup.expires > now);
    for (const popup of alive) {
      const progress = 1 - (popup.expires - now) / POPUP_LIFETIME_MS;
      const screen = toScreen(popup.x, popup.y + progress * POPUP_RISE);
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - progress);
      ctx.textAlign = "center";
      ctx.font = "800 15px system-ui";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#17232b";
      ctx.fillStyle = popup.direct ? "#ffe08a" : "#ffffff";
      const label = "-" + popup.damage;
      ctx.strokeText(label, screen.x, screen.y);
      ctx.fillText(label, screen.x, screen.y);
      ctx.restore();
    }
    return alive;
  }

  function drawFallenBanner(ctx, { canvasWidth, canvasHeight }) {
    ctx.fillStyle = "#101820b9";
    ctx.fillRect(0, canvasHeight - 34, canvasWidth, 34);
    ctx.fillStyle = "#fff";
    ctx.font = "12px system-ui";
    ctx.textAlign = "center";
    ctx.fillText("A stick figure has fallen. Press New game to play again.",
      canvasWidth / 2, canvasHeight - 13);
  }

  return {
    POPUP_LIFETIME_MS,
    drawSky,
    drawAim,
    drawProjectile,
    drawDamagePopups,
    drawFallenBanner
  };
});
