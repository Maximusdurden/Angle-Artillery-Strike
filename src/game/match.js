(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.GameMatch = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Turn order and the turn state machine. Pure: it owns *whose* turn it is and
  // when a turn may advance, and the caller owns the combatants themselves.

  // Interleave two teams so play alternates sides. The first team is chosen by
  // the seed, and each team's internal order is shuffled independently.
  function buildTurnOrder(firstTeam, secondTeam, random, shuffle) {
    const firstOrder = shuffle(firstTeam, random);
    const secondOrder = shuffle(secondTeam, random);
    return firstOrder.map((character, index) => [character, secondOrder[index]]).flat();
  }

  // The next living combatant after `index`, wrapping. Returns `index` when
  // nobody else is alive, so a one-survivor match does not spin.
  function nextLivingIndex(characters, index) {
    for (let offset = 1; offset <= characters.length; offset++) {
      const candidate = (index + offset) % characters.length;
      if (!characters[candidate].eliminated) return candidate;
    }
    return index;
  }

  // A turn may advance once every rig has stopped moving, or after a grace
  // period. A pile of knocked-down ragdolls must not hold the next player's turn
  // hostage, so the timeout is what guarantees progress.
  const SETTLE_SPEED = 1;
  const SETTLE_SPIN = 2.8;
  const SETTLE_TIMEOUT = 1.25;

  function rigIsSettled(character) {
    if (character.eliminated) return true;
    const rig = character.rig;
    if (!rig) return true;
    const averageSpeed = rig.bodies.reduce(
      (sum, body) => sum + body.getLinearVelocity().length(), 0
    ) / rig.bodies.length;
    const averageSpin = rig.bodies.reduce(
      (sum, body) => sum + Math.abs(body.getAngularVelocity()), 0
    ) / rig.bodies.length;
    return averageSpeed < SETTLE_SPEED && averageSpin < SETTLE_SPIN;
  }

  function allSettled(characters) {
    return characters.every(rigIsSettled);
  }

  // A combatant that cannot act for this long is skipped, so a stuck rig cannot
  // deadlock the match.
  const BLOCKED_TURN_TIMEOUT = 3;

  return {
    buildTurnOrder,
    nextLivingIndex,
    rigIsSettled,
    allSettled,
    SETTLE_SPEED,
    SETTLE_SPIN,
    SETTLE_TIMEOUT,
    BLOCKED_TURN_TIMEOUT
  };
});
