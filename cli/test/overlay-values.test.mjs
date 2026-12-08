// The overlay changes what it says (OD-367): a changed answer moves the values it sets, an entry can set one
// calculated value, a shadow or an easing, and a refusal says what to do.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { schemeValidator } from "../src/build.mjs";
import { createProject } from "../src/create.mjs";
import { applyOverlay, emptyOverlay } from "../src/overlay.mjs";
import { buildProject, joinProject, json, overlayValidator, PROJECT_FILES } from "../src/project.mjs";
import { grammar, loadScheme, questions, schemeIds, storedScheme } from "../src/schemes.mjs";
import { tokenAt } from "../src/tokens.mjs";
import { planChange } from "../src/tools.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLI = join(REPO, "cli", "bin", "open-ds.js");
const g = grammar();
const validate = schemeValidator();
const validateOverlay = overlayValidator();
const ANSWERS = ["typography.values", "typography.count", "accessibility.values", "spacing.definition"];
const answer = (question, option) => ({ question, option, why: "Trying this answer.", because: [question] });
const join_ = (source, change) =>
  joinProject({ source, overlay: { ...emptyOverlay(source), ...change }, g, stored: storedScheme(source.id), validate, validateOverlay });
const findings = (r) => [...r.problems, ...r.results.flatMap((x) => x.findings)];
const value = (scheme, path) => tokenAt(scheme.tokens.semantic, path)?.$value;
const entry = (path, v) => ({ tokens: [{ path, value: v, why: "A test value.", because: ["shape.values"] }] });

test("every option of the four answers builds in every scheme, with no hand edit", () => {
  for (const id of schemeIds()) {
    const source = loadScheme(id);
    for (const q of ANSWERS)
      for (const o of questions(g)[q].options) {
        const r = join_(source, { answers: [answer(q, o.id)] });
        assert.ok(r.ok, `${id} ${q} ${o.id}: ${findings(r).slice(0, 3).join(" | ")}`);
      }
  }
});

test("a scheme's own answers move nothing", () => {
  for (const id of schemeIds()) {
    const source = loadScheme(id);
    const same = source.answers.filter((a) => ANSWERS.includes(a.question)).map((a) => answer(a.question, a.option));
    const r = join_(source, { answers: same });
    assert.deepEqual(r.scheme.tokens, source.tokens, id);
  }
});

test("each answer moves its own values to the grammar's numbers, with a reason that names them", () => {
  const source = loadScheme("dense-data");
  const moved = (q, o) => applyOverlay(source, { ...emptyOverlay(source), answers: [answer(q, o)] }, g);

  const large = moved("typography.values", "large");
  assert.equal(value(large, "type.body.font-size"), "{font.size.18}");
  assert.match(tokenAt(large.tokens.semantic, "type.body.font-size").$extensions["open-ds"].why, /18px/);
  assert.equal(value(large, "size.control.default"), value(source, "size.control.default"));

  const many = moved("typography.count", "many");
  assert.equal(many.tokens.semantic.type.$extensions["open-ds"].ratio, 1.12);
  assert.notEqual(value(many, "type.display.font-size"), value(source, "type.display.font-size"));
  assert.equal(value(many, "type.body.font-size"), value(source, "type.body.font-size"));

  const touch = moved("accessibility.values", "touch");
  assert.equal(value(touch, "size.control.default"), "{size.44}");
  assert.equal(value(touch, "size.row"), "{size.44}");
  assert.equal(value(touch, "size.control.compact"), "{size.36}");

  const coarse = moved("spacing.definition", "coarse");
  assert.equal(value(coarse, "space.gap.group"), `{space.${parseInt(/\d+/.exec(value(source, "space.gap.group"))[0], 10) * 2}}`);
});

test("a gap past the largest step is held at it, and the reason says so", () => {
  const source = loadScheme("multi-brand");
  const scheme = applyOverlay(source, { ...emptyOverlay(source), answers: [answer("spacing.definition", "coarse")] }, g);
  assert.equal(value(scheme, "space.gap.section"), "{space.64}");
  assert.match(tokenAt(scheme.tokens.semantic, "space.gap.section").$extensions["open-ds"].why, /96px, held at the 64px limit/);
});

const ONE_EACH = [
  ["semantic.type.body.font-size", "{font.size.17}"],
  ["semantic.type.body.line-height", "{font.line-box.28}"],
  ["semantic.size.control.default", "{size.36}"],
  ["semantic.space.gap.section", "{space.32}"],
  ["semantic.space.inset.container", "{space.12}"],
];

test("an overlay can set one calculated value, and only that value changes", () => {
  const source = loadScheme("dense-data");
  for (const [path, v] of ONE_EACH) {
    const r = join_(source, entry(path, v));
    assert.ok(r.ok, `${path}: ${findings(r).join(" | ")}`);
    const rest = structuredClone(r.scheme.tokens.semantic);
    const short = path.replace("semantic.", "");
    assert.equal(value(r.scheme, short), v);
    tokenAt(rest, short).$value = value(source, short);
    tokenAt(rest, short).$extensions = tokenAt(source.tokens.semantic, short).$extensions;
    assert.deepEqual(rest, source.tokens.semantic, path);
  }
});

test("a value the overlay sets wins over what a changed answer moves", () => {
  const source = loadScheme("dense-data");
  const r = join_(source, { answers: [answer("typography.values", "large")], ...entry("semantic.type.body.font-size", "{font.size.15}") });
  assert.ok(r.ok, findings(r).join(" | "));
  assert.equal(value(r.scheme, "type.body.font-size"), "{font.size.15}");
});

test("the measured checks still apply to a set value", () => {
  const r = join_(loadScheme("dense-data"), entry("semantic.space.gap.group", "{space.18}"));
  assert.ok(!r.ok);
  assert.match(findings(r).join(" | "), /space\.gap\.group is 18px Entry: token:semantic\.space\.gap\.group\. Use a step on the 4px grid\./);
});

test("an overlay can set a shadow and an easing, and a wrong shape says what to write", () => {
  const source = loadScheme("dense-data");
  const find = (type) => Object.entries(source.tokens.primitive).flatMap(([group, node]) => Object.entries(node).filter(([, t]) => t?.$type === type).map(([k, t]) => [`primitive.${group}.${k}`, t]))[0];
  const [easing] = find("cubicBezier");
  const [shadow, token] = find("shadow");
  assert.ok(join_(source, entry(easing, [0.1, 0.2, 0.3, 1])).ok);
  const one = Array.isArray(token.$value) ? token.$value[0] : token.$value;
  const r = join_(source, entry(shadow, { ...one, blur: "9px" }));
  assert.ok(r.ok, findings(r).join(" | "));
  assert.match(findings(join_(source, entry(easing, [1, 2]))).join(" "), /an easing is four numbers, the first and third from 0 to 1, like \[/);
  assert.match(findings(join_(source, entry(shadow, { blur: "1px" }))).join(" "), /a shadow has offsetX, offsetY and blur as lengths with a unit/);
  assert.match(findings(join_(source, entry("primitive.radius.2", { px: 3 }))).join(" "), /a single text or number/);
});

test("a token the scheme lacks is refused with what to do", () => {
  const r = join_(loadScheme("dense-data"), entry("primitive.radius.99", "9px"));
  assert.match(findings(r).join(" "), /has no token primitive\.radius\.99\. Change one the scheme has, or remove the entry/);
});

test("planChange lists each value an answer moves, from and to", () => {
  const plan = planChange(loadScheme("dense-data"), g, { question: "typography.values", option: "large" });
  const body = plan.values.find((v) => v.path === "semantic.type.body.font-size");
  assert.deepEqual([body.from, body.to], ["{font.size.14}", "{font.size.18}"]);
  assert.deepEqual(planChange(loadScheme("dense-data"), g, { question: "typography.values", option: "small" }).values, []);
});

test("a set value that breaks a measured rule is refused, and one a changed answer breaks is reported", () => {
  const r = join_(loadScheme("dense-data"), entry("semantic.size.control.default", "{size.8}"));
  assert.ok(!r.ok);
  assert.match(findings(r).join(" | "), /label-pairs-with-control: .* Entry: token:semantic\.size\.control\.default\. Set a value that keeps the rule/);
  const answered = join_(loadScheme("dense-data"), { answers: [answer("typography.values", "large")] });
  assert.ok(answered.ok);
  assert.match(answered.review.broken.join(" "), /icon-matches-label/);
});

test("the review lists each value once, with the value the project gets", () => {
  const r = join_(loadScheme("dense-data"), {
    answers: [answer("typography.values", "large"), answer("typography.count", "many")],
    ...entry("semantic.type.body.font-size", "{font.size.15}"),
  });
  assert.ok(r.ok, findings(r).join(" | "));
  const paths = r.review.values.map((v) => v.path);
  assert.equal(new Set(paths).size, paths.length);
  for (const v of r.review.values) assert.deepEqual(v.to, value(r.scheme, v.path.replace("semantic.", "")), v.path);
});

test("a changed type answer leaves no reason that tells the old numbers", () => {
  const source = loadScheme("dense-data");
  const scheme = applyOverlay(source, { ...emptyOverlay(source), answers: [answer("typography.values", "large")] }, g);
  assert.equal(scheme.tokens.semantic.type.$extensions["open-ds"].why, "Trying this answer.");
  for (const role of ["body", "label", "caption"]) {
    const line = tokenAt(scheme.tokens.semantic, `type.${role}.line-height`).$extensions["open-ds"].why;
    assert.notEqual(line, tokenAt(source.tokens.semantic, `type.${role}.line-height`).$extensions["open-ds"].why, role);
  }
});

test("an invalid curve, length, color or link is refused", () => {
  const source = loadScheme("dense-data");
  const shadow = { offsetX: "1px", offsetY: "2px", blur: "3px", color: "#000000" };
  const bad = [
    ["primitive.easing.standard", [5, 0, -3, 1]],
    ["primitive.shadow.overlay", { ...shadow, color: "notacolor" }],
    ["primitive.shadow.overlay", { ...shadow, color: "{color.nope}" }],
    ["primitive.shadow.overlay", { ...shadow, offsetX: null }],
    ["primitive.shadow.overlay", { ...shadow, blur: "3" }],
  ];
  for (const [path, v] of bad) assert.ok(tokenAt(source.tokens, path), path);
  for (const [path, v] of bad) assert.ok(findings(join_(source, entry(path, v))).length, `${path} ${JSON.stringify(v)}`);
});

test("a finding reached through a link names the entry, and a px value is read as px", () => {
  const source = loadScheme("dense-data");
  const grid = findings(join_(source, entry("primitive.space.4", "0.3rem"))).join(" | ");
  assert.match(grid, /is 4\.8px Entry: token:primitive\.space\.4\./);
  const contrast = findings(join_(source, entry("primitive.color.slate.light.0", "#888888"))).filter((f) => /Pick a color/.test(f));
  assert.ok(contrast.length && contrast.every((f) => f.includes("Entry: token:primitive.color.slate.light.0.")), contrast[0]);
  assert.doesNotMatch(findings(join_(source, entry("semantic.space.gap.group", "20px"))).join(" "), /320px/);
});

test("a set size close to its neighbors builds and is reported, also where the source already misses", () => {
  const r = join_(loadScheme("dense-data"), entry("semantic.type.heading.font-size", "{font.size.8}"));
  assert.ok(r.ok, findings(r).join(" | "));
  assert.match(r.review.broken.join(" "), /sizes-step-apart: .*type\.heading\.font-size 8px/);
});

const pick = (mode, token, v) => ({ brand: "default", mode, token, value: v, why: "A new brand color.", because: ["shape.values"] });
const red = (mode) => pick(mode, "theme.color.action.primary.@", `{color.red.${mode}.600}`);

test("a color pick is not refused by a rule between colors; the build reports it", () => {
  const source = loadScheme("dense-data");
  const picks = ["light", "dark"].map((mode) => ({ ...red(mode), value: source.tokens.brands.default.theme[mode].color.action.danger["@"].$value }));
  const r = join_(source, { picks });
  assert.ok(r.ok, findings(r).join(" | "));
  assert.match(r.review.broken.join(" "), /danger-apart-from-primary/);
  assert.ok(r.review.values.some((v) => v.path === "brands.default.theme.light.color.action.primary.@"));
});

test("a refusal names only the entries that cause it, also with many entries", () => {
  const source = loadScheme("dense-data");
  const radius = { path: "primitive.radius.2", value: "3px", why: "A test value.", because: ["shape.values"] };
  const gap = { path: "semantic.space.gap.section", value: "{space.18}", why: "A test value.", because: ["shape.values"] };
  const r = join_(source, { tokens: [radius, gap] });
  const grid = findings(r).find((f) => /18px/.test(f));
  assert.match(grid, /Entry: token:semantic\.space\.gap\.section\./);
  assert.doesNotMatch(grid, /radius/);
  const many = Object.keys(source.tokens.primitive.radius).filter((k) => !k.startsWith("$"));
  const same = many.map((k) => ({ ...radius, path: `primitive.radius.${k}`, value: source.tokens.primitive.radius[k].$value }));
  assert.match(findings(join_(source, { tokens: [...same, gap] })).find((f) => /18px/.test(f)), /Entry: token:semantic\.space\.gap\.section\. /);
});

let work;
let dir;
before(() => {
  work = realpathSync(mkdtempSync(join(tmpdir(), "open-ds-values-")));
  dir = join(work, "ds");
  createProject("dense-data", dir);
  symlinkSync(join(REPO, "tokens", "node_modules"), join(dir, "node_modules"), "dir");
});
after(() => rmSync(work, { recursive: true, force: true }));

function css(change) {
  writeFileSync(join(dir, PROJECT_FILES.overlay), json({ ...emptyOverlay(loadScheme("dense-data")), ...change }));
  const built = buildProject(dir);
  assert.ok(built.ok, findings(built).join(" | "));
  const run = spawnSync(process.execPath, [join(dir, "tokens/build.mjs")], { cwd: dir, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const text = readFileSync(join(dir, "build/tokens.css"), "utf8");
  return { built, read: (name) => text.match(new RegExp(`--${name}: ([^;]+);`))[1], text };
}

test("the project's CSS holds the moved and the set values", () => {
  const plain = css({});
  const large = css({ answers: [answer("typography.values", "large"), answer("accessibility.values", "touch")] });
  assert.equal(large.read("type-body-font-size"), "1.125rem");
  assert.equal(large.read("size-control-default"), "2.75rem");
  const set = css(entry("semantic.space.gap.section", "{space.32}"));
  assert.equal(set.read("space-gap-section"), "2rem");
  assert.equal(set.text.replaceAll("--space-gap-section: 2rem;", `--space-gap-section: ${plain.read("space-gap-section")};`), plain.text);
});

test("the build and change commands show each moved value", () => {
  const { built } = css({ answers: [answer("typography.values", "large")] });
  assert.ok(built.review.values.length > 0);
  assert.ok(built.review.groups[0].items.every((i) => !built.review.values.some((v) => i.id === `token:${v.path}`)));
  const build = spawnSync(process.execPath, [CLI, "build", "--dir", dir], { encoding: "utf8" });
  assert.match(build.stdout, /semantic\.type\.body\.font-size {2}\{font\.size\.14\} → \{font\.size\.18\}/);
  const change = spawnSync(process.execPath, [CLI, "change", "dense-data", "typography.values", "large"], { encoding: "utf8" });
  assert.match(change.stdout, /semantic\.type\.body\.font-size {2}\{font\.size\.14\} → \{font\.size\.18\}/);
});

test("change in a project predicts what the project would get", () => {
  const source = loadScheme("accessible-first");
  const other = join(work, "back");
  createProject("accessible-first", other);
  writeFileSync(join(other, PROJECT_FILES.overlay), json({ ...emptyOverlay(source), answers: [answer("typography.values", "regular")] }));
  assert.ok(buildProject(other).ok);
  const own = source.answers.find((a) => a.question === "typography.values").option;
  const out = spawnSync(process.execPath, [CLI, "change", ".", "typography.values", own], { cwd: other, encoding: "utf8" });
  const px = value(source, "type.body.font-size");
  assert.ok(out.stdout.includes(`semantic.type.body.font-size  {font.size.16} → ${px}`), out.stdout + out.stderr);
});

test("a blank reason is refused in every kind of overlay entry, and a short one is accepted", () => {
  const source = loadScheme("dense-data");
  const kinds = {
    answers: (why) => ({ answers: [{ ...answer("typography.values", "large"), why }] }),
    tokens: (why) => ({ tokens: [{ ...entry("semantic.radius.control", "{radius.8}").tokens[0], why }] }),
    picks: (why) => ({ picks: [{ brand: "default", mode: "light", token: "theme.color.text.muted", value: "{color.neutral.700}", because: ["shape.values"], why }] }),
    usage: (why) => ({ usage: [{ situation: g.situations[0].id, use: "A test rule.", because: ["shape.values"], why }] }),
    reviewed: (why) => ({ reviewed: [{ id: "usage:" + g.situations[0].id, because: ["shape.values"], why }] }),
  };
  for (const [kind, change] of Object.entries(kinds)) {
    for (const blank of ["", " ", "  \n\t "]) {
      const r = join_(source, change(blank));
      assert.equal(r.ok, false, kind);
      assert.deepEqual(r.problems, [`overlay.json /${kind}/0/why is blank. Write the reason.`]);
    }
    const short = join_(source, change("x"));
    assert.ok(!short.problems.some((p) => p.includes("why")), `${kind}: ${short.problems.join(" | ")}`);
  }
});

test("every option that sets numbers says why, and the grammar schema requires it", () => {
  const options = ANSWERS.flatMap((q) => questions(g)[q].options.filter((o) => o.sets));
  assert.equal(options.length, 11);
  for (const o of options) assert.ok(o.why?.trim(), o.id);

  const schema = JSON.parse(readFileSync(join(REPO, "schema", "grammar.schema.json"), "utf8"));
  const option = new Ajv2020({ strict: false }).compile({ $defs: schema.$defs, $ref: "#/$defs/option" });
  const [first] = options;
  assert.ok(option(first), JSON.stringify(option.errors));
  const { why: _why, ...bare } = first;
  assert.equal(option(bare), false);
});
