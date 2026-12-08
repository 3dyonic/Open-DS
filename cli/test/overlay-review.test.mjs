// An honest review: an item is kept only with a reason, the reason becomes its why, a changed rule drops the
// source's example, and a change of answers that moves nothing is said out loud.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { schemeValidator } from "../src/build.mjs";
import { createProject } from "../src/create.mjs";
import { emptyOverlay } from "../src/overlay.mjs";
import { joinProject, json, overlayValidator, PROJECT_FILES } from "../src/project.mjs";
import { grammar, loadScheme, storedScheme } from "../src/schemes.mjs";
import { migrateOverlay } from "../src/upgrade.mjs";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "open-ds.js");
const g = grammar();
const validate = schemeValidator();
const validateOverlay = overlayValidator();
const source = loadScheme("content-first");
const build = (change) =>
  joinProject({ source, overlay: { ...emptyOverlay(source), ...change }, g, stored: storedScheme(source.id), validate, validateOverlay });
const own = source.answers.find((a) => a.question === "shape.values").option;
const other = g.scopes.flatMap((s) => s.questions).find((q) => q.id === "shape.values").options.find((o) => o.id !== own).id;
const answers = [{ question: "shape.values", option: other, why: "A rounder product.", because: ["shape.values"] }];
const ids = build({ answers }).review.groups.flatMap((x) => x.items.map((i) => i.id));
const kept = (id, why = "It still fits the product.") => ({ id, why, because: ["shape.values"] });
const reasonOf = (scheme, id) => {
  const [kind, rest] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
  const [a, b, c] = rest.split("/");
  if (kind === "answer") return scheme.answers.find((x) => x.question === rest).why;
  if (kind === "usage") return scheme.usage.find((x) => x.situation === rest).why;
  if (kind === "variant") return scheme.inventory.in.find((x) => x.id === a).variants[b][c].why;
  const path = kind === "token" ? rest : `brands.${a}.theme.${b}.${c}`;
  const node = path.split(".").reduce((n, k) => n[k], scheme.tokens);
  return (node.$value === undefined ? node["@"] : node).$extensions["open-ds"].why;
};

test("an item is closed by a reason, not by its id alone", () => {
  assert.ok(ids.length > 3);
  const bare = build({ answers, reviewed: ids }).review;
  assert.equal(bare.open, ids.length);
  assert.ok(bare.groups[0].items.every((i) => i.noReason));
  assert.equal(build({ answers, reviewed: ids.map((id) => kept(id)) }).review.open, 0);
});

test("a kept item takes the new why in the built scheme, and no value changes", () => {
  const r = build({ answers, reviewed: ids.map((id) => kept(id, `Kept: ${id}`)) });
  assert.ok(r.ok, JSON.stringify(r.results));
  for (const id of ids) assert.equal(reasonOf(r.scheme, id), `Kept: ${id}`, id);
  assert.deepEqual(r.review.values, []);
});

test("a reason cites an answer the scheme gives, and has a why", () => {
  const cites = build({ answers, reviewed: [{ ...kept(ids[0]), because: ["no.such-question"] }] });
  assert.match(cites.problems.join(" "), /reviewed: .* cites no\.such-question/);
  assert.ok(!build({ answers, reviewed: [{ id: ids[0], because: ["shape.values"] }] }).ok);
  assert.ok(!build({ answers, reviewed: [{ id: ids[0], why: "x", because: [] }] }).ok);
});

test("a changed rule with no example drops the source's example", () => {
  const rule = source.usage.find((u) => u.example);
  const entry = { situation: rule.situation, use: rule.use, why: "New words.", because: ["shape.values"] };
  assert.equal(build({ usage: [entry] }).scheme.usage.find((u) => u.situation === rule.situation).example, undefined);
  const named = build({ usage: [{ ...entry, example: "Like this." }] });
  assert.equal(named.scheme.usage.find((u) => u.situation === rule.situation).example, "Like this.");
});

test("a reason replaces a carried why, and a written entry wins over an older reason", () => {
  const rule = source.usage[0];
  const entry = (why) => ({ situation: rule.situation, use: rule.use, why, because: ["shape.values"] });
  const id = `usage:${rule.situation}`;
  const built = (why) => build({ usage: [entry(why)], reviewed: [kept(id, "My real why.")] }).scheme.usage.find((u) => u.situation === rule.situation).why;
  assert.equal(built("carried over from scheme.json"), "My real why.");
  assert.equal(built("My newer why."), "My newer why.");
  const answered = build({ answers, reviewed: [kept("answer:shape.values", "An older reason.")] });
  assert.equal(answered.scheme.answers.find((a) => a.question === "shape.values").why, "A rounder product.");
});

test("a rule entry that changes no use or not moves no rule, and an edited item is not named", () => {
  const rule = source.usage.find((u) => u.not);
  const usage = [{ situation: rule.situation, use: rule.use, why: "Same rule.", because: ["shape.values"] }];
  const r = build({ answers, usage, reviewed: [`usage:${rule.situation}`] });
  assert.deepEqual(r.review.unmoved, { answers: ["shape.values"], kept: [] });
});

test("answers that move nothing are warned about, with the kept items still on the old answer", () => {
  const label = g.scopes.flatMap((s) => s.questions).find((q) => q.id === "shape.values").options.find((o) => o.id === own).label;
  const reviewed = [ids[0], kept(ids[1], `Our ${label} look stays.`), kept(ids[2])];
  assert.deepEqual(build({ answers, reviewed }).review.unmoved, { answers: ["shape.values"], kept: [ids[0], ids[1]] });
  assert.equal(build({}).review.unmoved, null);
});

test("no warning when a value or a rule moved", () => {
  const moved = [{ question: "typography.values", option: "large", why: "Bigger.", because: ["typography.values"] }];
  assert.equal(build({ answers: moved }).review.unmoved, null);
  const rule = source.usage[0];
  const usage = [{ situation: rule.situation, use: rule.use, not: "something else", why: "New.", because: ["shape.values"] }];
  assert.equal(build({ answers, usage }).review.unmoved, null);
});

test("an upgrade renames a kept item and what it cites", () => {
  const next = migrateOverlay(
    { ...emptyOverlay(source), reviewed: [{ id: "usage:card", why: "x", because: ["old.q"] }, "usage:card"] },
    { id: "t", situations: { card: "panel" }, questions: { "old.q": "new.q" } },
  );
  assert.deepEqual(next.reviewed, [{ id: "usage:panel", why: "x", because: ["new.q"] }, "usage:panel"]);
});

test("the build command says what is open and how to keep it", () => {
  const work = realpathSync(mkdtempSync(join(tmpdir(), "open-ds-review-")));
  const dir = join(work, "ds");
  createProject("content-first", dir);
  const run = (reviewed, ...flags) => {
    writeFileSync(join(dir, PROJECT_FILES.overlay), json({ ...emptyOverlay(source), answers, reviewed }));
    return spawnSync(process.execPath, [CLI, "build", "--dir", dir, ...flags], { encoding: "utf8" });
  };
  const bare = run(ids, "--strict");
  assert.equal(bare.status, 1);
  assert.match(bare.stdout, /listed in reviewed with no reason/);
  assert.match(bare.stdout, /keep it with a reason in "reviewed"/);
  assert.match(bare.stdout, /changed, and no value or rule moved/);
  assert.equal(run(ids.map((id) => kept(id)), "--strict").status, 0);
  rmSync(work, { recursive: true, force: true });
});
