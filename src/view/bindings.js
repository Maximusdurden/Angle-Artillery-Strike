(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ViewBindings = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // All DOM event wiring. main.js owns the state; this module only translates
  // events into calls on the handlers it is given, so the game loop stays free
  // of listener plumbing.

  // A hold button reports press and release. A press shorter than the tap
  // threshold becomes a short self-terminating walk, which is what makes a
  // single tap on a phone move one step instead of nothing.
  function bindHoldButton(button, key, handlers) {
    let pressedAt = 0;
    const start = event => {
      event.preventDefault();
      pressedAt = Date.now();
      handlers.onHold(key, true);
      if (key === "jump") handlers.onJumpQueued(true);
      button.setPointerCapture?.(event.pointerId);
    };
    const stop = event => {
      event.preventDefault();
      handlers.onHold(key, false);
      if (key === "jump") handlers.onJumpQueued(false);
      if ((key === "left" || key === "right") && handlers.isTap(pressedAt, Date.now())) {
        handlers.onTap(key === "right" ? 1 : -1);
      }
    };
    button.addEventListener("selectstart", event => event.preventDefault());
    button.addEventListener("contextmenu", event => event.preventDefault());
    button.addEventListener("dragstart", event => event.preventDefault());
    button.addEventListener("pointerdown", start);
    button.addEventListener("pointerup", stop);
    button.addEventListener("pointercancel", stop);
    button.addEventListener("lostpointercapture", stop);
  }

  // The pullback aim gesture: press on the battlefield, drag away from the
  // combatant, release to fire. A drag shorter than the threshold is treated as
  // a cancelled aim rather than a wild shot.
  const PULLBACK_MIN_DISTANCE = 18;

  function bindPullback(canvas, handlers) {
    let pointer = null;
    let origin = null;
    let distance = 0;

    const update = event => {
      if (pointer === null || !origin) return;
      const rect = canvas.getBoundingClientRect();
      const pointerX = event.clientX - rect.left;
      const pointerY = event.clientY - rect.top;
      const dx = origin.x - pointerX;
      const dy = pointerY - origin.y;
      distance = Math.hypot(dx, dy);
      if (distance < PULLBACK_MIN_DISTANCE) return;
      let degrees = Math.atan2(dy, dx) * 180 / Math.PI;
      degrees = (degrees + 360) % 360;
      handlers.onAim({
        angle: Math.round(degrees),
        power: Math.max(10, Math.min(100, Math.round(distance / 1.65)))
      });
    };

    canvas.addEventListener("pointerdown", event => {
      if (!handlers.canStart()) return;
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      origin = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      pointer = event.pointerId;
      distance = 0;
      canvas.setPointerCapture(event.pointerId);
      update(event);
    });
    canvas.addEventListener("pointermove", event => {
      if (pointer !== event.pointerId) return;
      event.preventDefault();
      update(event);
    });
    canvas.addEventListener("pointerup", event => {
      if (pointer !== event.pointerId) return;
      event.preventDefault();
      update(event);
      const shouldFire = distance >= PULLBACK_MIN_DISTANCE;
      pointer = null;
      origin = null;
      if (shouldFire) handlers.onFire();
    });
    canvas.addEventListener("pointercancel", event => {
      if (pointer !== event.pointerId) return;
      pointer = null;
      origin = null;
      distance = 0;
    });
  }

  // Keyboard. Escape is handled before the pause gate so it can always close the
  // menu, and auto-repeat is ignored so holding it does not flicker the menu.
  function bindKeyboard(target, handlers) {
    target.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!event.repeat) handlers.onTogglePause();
        return;
      }
      if (handlers.isPaused()) return;
      if (["ArrowLeft", "ArrowRight", "ArrowUp", " "].includes(event.key)) event.preventDefault();
      const key = event.key.toLowerCase();
      if (key === "a" || event.key === "ArrowLeft") handlers.onHold("left", true);
      if (key === "d" || event.key === "ArrowRight") handlers.onHold("right", true);
      if (!event.repeat && (key === "w" || event.key === "ArrowUp" || event.key === " ")) {
        handlers.onJumpQueued(true);
      }
      if (event.key === "Enter") handlers.onFire();
    });
    target.addEventListener("keyup", event => {
      const key = event.key.toLowerCase();
      if (key === "a" || event.key === "ArrowLeft") handlers.onHold("left", false);
      if (key === "d" || event.key === "ArrowRight") handlers.onHold("right", false);
      if (key === "w" || event.key === "ArrowUp" || event.key === " ") handlers.onJumpQueued(false);
    });
    // A window that loses focus must not keep a key held, or the combatant walks
    // away while the player is in another tab.
    target.addEventListener("blur", () => handlers.onBlur());
  }

  // Touch controls must not start a text selection or a context menu on a long
  // press, which would interrupt the gesture.
  function suppressTouchDefaults(document) {
    const guard = event => {
      if (event.target.closest?.(".touch-control")) event.preventDefault();
    };
    document.addEventListener("selectstart", guard);
    document.addEventListener("contextmenu", guard);
  }

  return { bindHoldButton, bindPullback, bindKeyboard, suppressTouchDefaults, PULLBACK_MIN_DISTANCE };
});
