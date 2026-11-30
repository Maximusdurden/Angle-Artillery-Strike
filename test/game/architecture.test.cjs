// Sprint 5: static architecture checks. No physics, no boot, no canvas — these
// read the source and assert the layering rules the refactor was for. They run
// in milliseconds, which is what makes them worth having in the fast loop.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { ROOT } = require("../browser-harness.cjs");

function sourceFiles(dir) {
  const absolute = path.join(ROOT, dir);
  return fs.readdirSync(absolute)
    .filter(name => name.endsWith(".js"))
    .map(name => ({ relative: `${dir}/${name}`, absolute: path.join(absolute, name) }));
}

// Strip line comments so a comment that names a banned API is not a violation.
function codeLines(source) {
  return source.split(/\r?\n/).map(line => line.replace(/\/\/.*$/, ""));
}

test("no simulation module reads a clock or an unseeded random source", () => {
  // The seed is the only input allowed to decide what happens. A clock read or
  // a Math.random() in the simulation makes a replay impossible and turns every
  // determinism test into a flaky test.
  //
  // src/sim/rng.js is the single documented exception: it owns the seed chooser,
  // which is the one place a match may start from a random value. It is listed
  // by name rather than excluded by directory so the exception stays visible.
  const allowed = new Set(["src/sim/rng.js"]);
  const offenders = [];
  for (const dir of ["src/sim", "src/game"]) {
    for (const file of sourceFiles(dir)) {
      if (allowed.has(file.relative)) continue;
      codeLines(fs.readFileSync(file.absolute, "utf8")).forEach((code, index) => {
        if (/Math\.random\s*\(/.test(code) ||
            /performance\.now\s*\(/.test(code) ||
            /Date\.now\s*\(/.test(code) ||
            /new Date\s*\(/.test(code)) {
          offenders.push(`${file.relative}:${index + 1}: ${code.trim()}`);
        }
      });
    }
  }
  assert.deepStrictEqual(offenders, [],
    "simulation code must be driven by the seed, not by a clock or Math.random");
});

test("the seed chooser is the only non-deterministic module", () => {
  // Guards the allow-list above: if the seed chooser ever moves, the exception
  // has to be revisited deliberately rather than silently growing.
  const source = fs.readFileSync(path.join(ROOT, "src/sim/rng.js"), "utf8");
  assert.match(source, /Math\.random\s*\(/,
    "rng.js is expected to own the seed chooser; if that moved, update the allow-list");
  assert.match(source, /function randomSeed/, "rng.js must still export the seed chooser");
});

test("the simulation does not depend on the view layer", () => {
  // src/sim and src/game must stay headless so they can be tested without a
  // canvas, and so a rendering change can never alter the physics.
  const offenders = [];
  for (const dir of ["src/sim", "src/game"]) {
    for (const file of sourceFiles(dir)) {
      const source = fs.readFileSync(file.absolute, "utf8");
      if (/window\.(View|Render)/.test(source) || /require\(.*view\//.test(source)) {
        offenders.push(file.relative);
      }
    }
  }
  assert.deepStrictEqual(offenders, [], "simulation modules must not reach into the view layer");
});

test("every module main.js reads is loaded before it in index.html", () => {
  // main.js reads window.X at IIFE evaluation time, so a script tag in the
  // wrong order is a runtime TypeError rather than a missing feature. This
  // caught a real TDZ error during the refactor.
  //
  // The global a module publishes is not derivable from its path (src/view/dom.js
  // publishes ViewDom), so each loaded file is scanned for the name it assigns.
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const order = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(match => match[1]);
  const mainIndex = order.findIndex(src => src.endsWith("main.js"));
  assert.ok(mainIndex > 0, "index.html must load src/main.js");

  const publishedBefore = new Set();
  for (const src of order.slice(0, mainIndex)) {
    if (/^https?:/.test(src)) continue;
    const source = fs.readFileSync(path.join(ROOT, src), "utf8");
    // Modules publish either through the UMD `root.X =` form or, in the older
    // files, by assigning straight onto `window`.
    for (const match of source.matchAll(/(?:root|window)\.([A-Z]\w+)\s*=/g)) {
      publishedBefore.add(match[1]);
    }
  }

  const mainSource = fs.readFileSync(path.join(ROOT, "src/main.js"), "utf8");
  const required = [...mainSource.matchAll(/window\.([A-Z]\w+)/g)].map(match => match[1]);
  const missing = [...new Set(required)].filter(name => !publishedBefore.has(name));
  assert.deepStrictEqual(missing, [],
    "main.js reads these globals before index.html loads the module that publishes them");
});

test("main.js stays a wiring file, not a second implementation", () => {
  // The point of the split was to stop main.js being the place everything
  // lives. This is a ratchet: it may shrink, and it may not grow back.
  const lines = fs.readFileSync(path.join(ROOT, "src/main.js"), "utf8").split(/\r?\n/).length;
  assert.ok(lines < 900, `src/main.js is ${lines} lines; the split is being undone`);
});
