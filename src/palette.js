(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.Palette = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Every colour the game draws lives here. Scattering hex literals through the
  // renderer is how a prototype ends up with four slightly different blues and a
  // limb colour that no longer matches the team it belongs to.
  const INK = "#17232b";

  // Team colours are deliberately high-contrast against the sky and the grass so
  // a stick figure stays readable at the smallest zoom the game allows.
  const TEAMS = [
    { body: "#2f7fd4", limb: "#eef6ff", accent: "#1b5aa0" },
    { body: "#d94b45", limb: "#fff0ec", accent: "#9e2f2a" }
  ];

  // A downed combatant keeps its team's silhouette but loses its colour, so the
  // battlefield reads at a glance without needing to read a health bar.
  const DOWNED = { body: "#7d8894", limb: "#b3bcc4", accent: "#5b656f" };

  const SKY = { top: "#9fc7d6", bottom: "#d8e5d9" };
  const TERRAIN = { top: "#6e986a", bottom: "#344e3d", edge: "#31533e" };
  const AIM = "#fff0bd";
  const PROJECTILE = { fill: "#202a31", edge: "#fff2c8" };
  const PUFF = "#fff6e0";
  const HEALTH = ["#58a8ff", "#ff7770"];

  function team(index) {
    return TEAMS[index] || TEAMS[0];
  }

  // The one place that decides whether a combatant is drawn alive or downed.
  // Renderers must call this rather than testing `mode` themselves, or the two
  // will drift apart the first time a state is added.
  function skin(teamIndex, downed) {
    return downed ? DOWNED : team(teamIndex);
  }

  return { INK, TEAMS, DOWNED, SKY, TERRAIN, AIM, PROJECTILE, PUFF, HEALTH, team, skin };
});
