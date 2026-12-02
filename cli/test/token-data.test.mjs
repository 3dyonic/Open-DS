// The token data (OD-355): one function builds the JSON the docs map renders. It reads its inputs from the
// roots, holds no drawing, and names an icon instead of carrying its outline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { assetRoots, grammar, loadScheme } from "../src/schemes.mjs";
import {
  componentSourceOf,
  iconOutlines,
  tokenData,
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
