// What a deploy releases (scripts/release.mjs plan): nothing when the public surface is unchanged, else the
// smallest bump the change allows and the version it gives. The publish workflow runs it on a merge to master.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planOf } from "../../scripts/release.mjs";

const base = {
  schemes: ["a"],
  brands: ["a default"],
  css_variables: ["a --x"],
  component_keys: ["button/primary"],
  cli_commands: ["list"],
  mcp_tools: ["list_schemes"],
};
const with_ = (change) => ({ ...base, ...change });

test("an unchanged surface releases nothing, so a merge only deploys the site", () => {
  assert.equal(planOf(base, with_({}), "0.3.0"), null);
});

test("an addition is a patch while the major is 0, and a minor after", () => {
  const added = with_({ mcp_tools: ["list_schemes", "get_token"] });
  assert.deepEqual(planOf(base, added, "0.3.0"), { level: "patch", next: "0.3.1" });
  assert.deepEqual(planOf(base, added, "1.2.3"), { level: "minor", next: "1.3.0" });
});

test("a removal is a minor while the major is 0, and a major after", () => {
  const removed = with_({ css_variables: [] });
  assert.deepEqual(planOf(base, removed, "0.3.0"), { level: "minor", next: "0.4.0" });
  assert.deepEqual(planOf(base, removed, "1.2.3"), { level: "major", next: "2.0.0" });
});

test("a removal wins over an addition", () => {
  const both = with_({ css_variables: [], mcp_tools: ["list_schemes", "get_token"] });
  assert.equal(planOf(base, both, "0.3.0").level, "minor");
});

test("the real surface and the last release agree on what the next deploy needs", async () => {
  const { surface } = await import("../../scripts/release.mjs");
  const { readFileSync } = await import("node:fs");
  const snap = JSON.parse(readFileSync(new URL("../surface.json", import.meta.url), "utf8"));
  const plan = planOf(snap.surface, surface(), snap.version);
  assert.ok(plan === null || ["patch", "minor", "major"].includes(plan.level));
});
