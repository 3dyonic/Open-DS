// The token data (OD-355): one function builds the JSON the docs map renders. It reads its inputs from the
// roots, holds no drawing, and names an icon instead of carrying its outline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { assetRoots, grammar, loadScheme } from "../src/schemes.mjs";
import {
  componentSourceOf,
  iconOutlines,
  tokenData,
  waitingOf,
} from "../src/token-data.mjs";
import { tokenMapView } from "../src/token-map-view.mjs";

const roots = assetRoots();
const g = grammar(roots);
const scheme = loadScheme("content-first", roots);

test("the component code is read from the roots: every component file, in order", () => {
  const text = componentSourceOf(roots);
  assert.ok(
    text.includes("var(--button-gap"),
    "the source holds the components' variables",
  );
  assert.equal(componentSourceOf({ ui: "/nowhere" }), "");
});

test("tokenData is the token map's data: the same JSON the view builds from the same inputs", () => {
  const glyph = iconOutlines(roots).Filter ? { name: "Filter" } : null;
  const view = tokenMapView({
    scheme,
    grammar: g,
    componentSource: componentSourceOf(roots),
    waiting: waitingOf(scheme, g),
    glyph,
  });
  assert.equal(
    JSON.stringify(tokenData({ scheme, grammar: g, roots })),
    JSON.stringify(view),
  );
});

test("the data names an icon and never carries its outline", () => {
  const text = JSON.stringify(tokenData({ scheme, grammar: g, roots }));
  assert.ok(!text.includes('"nodes"'), "no icon outline in the data");
  if (iconOutlines(roots).Filter)
    assert.ok(text.includes('"glyph":"Filter"'), "the icon cards name Filter");
});

test("the outline file holds each named icon", () => {
  const outlines = iconOutlines(roots);
  if (Object.keys(outlines).length === 0) return;
  assert.ok(Array.isArray(outlines.Filter) && outlines.Filter.length > 0);
  assert.deepEqual(iconOutlines({ ui: "/nowhere/src" }), {});
});

const be = loadScheme("brand-expressive", roots);
const primary = tokenData({ scheme: be, grammar: g, roots }).modes.dark
  .decisions["color.action.primary"];

test("a decision holds its chain: the hops from the token to its primitive, and the value", () => {
  assert.deepEqual(primary.chain.hops, [
    "color.action.primary",
    "color.pink.dark.600",
  ]);
  assert.equal(primary.chain.value, "#F59ACA");
});

test("a decision holds its rule, its checks, its wait and its floor", () => {
  assert.deepEqual(primary.rule, {
    says: "@ sits at step 600 of its hue",
    holds: true,
  });
  assert.ok(
    primary.checks.length > 0 &&
      primary.checks.every((c) => typeof c.holds === "boolean" && c.connection),
  );
  assert.equal(
    primary.wait.approved,
    false,
    "the wait is recorded and not approved",
  );
  assert.equal(primary.floor, 4.5);
});

test("the text floor is the engine's: a scheme that answers AAA keeps 7, the others 4.5", () => {
  const floors = (id) => {
    const d = tokenData({ scheme: loadScheme(id, roots), grammar: g, roots })
      .modes.light.decisions;
    return new Set(
      Object.values(d)
        .map((x) => x.floor)
        .filter((f) => f !== null),
    );
  };
  assert.ok(
    floors("accessible-first").has(7),
    "accessible-first keeps the AAA text floor",
  );
  assert.ok(!floors("content-first").has(7), "content-first does not");
});

test("the waits come from the engine: a decision waits exactly when a connection of it has a wait", () => {
  const all = Object.values(
    tokenData({ scheme: be, grammar: g, roots }).modes.dark.decisions,
  );
  const waiting = all.filter((d) => d.wait);
  assert.ok(waiting.length > 0);
  for (const d of waiting)
    assert.ok(d.graph.wait, `${d.id}: the graph names the same wait`);
});
