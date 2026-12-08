// An overlay change reaches the project's CSS (OD-371). Each test makes a project, edits overlay.json,
// runs open-ds build and the project's own token build, and reads the files the app reads.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { createProject } from "../src/create.mjs";
import { emptyOverlay } from "../src/overlay.mjs";
import { buildProject, json, PROJECT_FILES } from "../src/project.mjs";
import { grammar, loadScheme } from "../src/schemes.mjs";
import { flatTokens, tokenAt } from "../src/tokens.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ID = "accessible-first";
const source = loadScheme(ID);
const why = { why: "A test change.", because: ["shape.values"] };
const radius = { brand: "default", mode: "base", token: "theme.radius.control", value: "{radius.4}", ...why };

let work;
let dir;
let plain;

const read = (rel) => readFileSync(join(dir, rel), "utf8");
const outputs = () => ({ css: read("build/tokens.css") });

/** Write the overlay, run open-ds build, then the project's token build. */
function build(change = {}) {
  writeFileSync(join(dir, PROJECT_FILES.overlay), json({ ...emptyOverlay(source), ...change }));
  const r = buildProject(dir);
  assert.ok(r.ok, JSON.stringify([...r.problems, ...r.results.flatMap((x) => x.findings)].slice(0, 3)));
  const tokens = spawnSync(process.execPath, [join(dir, "tokens/build.mjs")], { cwd: dir, encoding: "utf8" });
  assert.equal(tokens.status, 0, tokens.stderr);
  return { ...r, log: tokens.stdout, ...outputs() };
}

before(() => {
  work = realpathSync(mkdtempSync(join(tmpdir(), "open-ds-css-")));
  dir = join(work, "ds");
  createProject(ID, dir);
  symlinkSync(join(REPO, "tokens", "node_modules"), join(dir, "node_modules"), "dir");
  plain = build();
});
after(() => rmSync(work, { recursive: true, force: true }));

const radiusLines = (css) => [...css.matchAll(/^\s*--radius-control: ([^;]+);/gm)].map((m) => m[1]);

test("a changed pick reaches tokens.css, and nothing else moves", () => {
  assert.deepEqual([...new Set(radiusLines(plain.css))], ["0.375rem"]);
  const r = build({ picks: [radius] });
  assert.deepEqual([...new Set(radiusLines(r.css))], ["0.25rem"]);
  assert.equal(r.css.replaceAll("--radius-control: 0.25rem;", "--radius-control: 0.375rem;"), plain.css);
});

test("removing the entry brings the old value back, and the token source is never rewritten", () => {
  const before = read("tokens/src/theme/default.tokens.json");
  build({ picks: [radius] });
  assert.equal(read("tokens/src/theme/default.tokens.json"), before);
  assert.equal(build().css, plain.css);
});

/** A value another token of the same kind uses, that resolves to something else. */
function otherValues(path, token) {
  const ref = /^\{(.+)\.[^.]+\}$/.exec(token.$value);
  if (!ref) return typeof token.$value === "string" ? [`${token.$value} changed`] : [];
  const family = ref[1];
  const group = tokenAt(source.tokens.primitive, token.$value.slice(1, -1)) ? source.tokens.primitive : source.tokens.semantic;
  const options = family.split(".").reduce((n, k) => n?.[k], group) ?? {};
  const current = JSON.stringify(tokenAt(group, token.$value.slice(1, -1))?.$value);
  return Object.entries(options)
    .filter(([k, v]) => !k.startsWith("$") && v?.$value !== undefined && JSON.stringify(v.$value) !== current)
    .map(([k]) => `{${family}.${k}}`);
}

/** Every token a grammar scope owns, as overlay entries to try. */
function entriesOf(owned) {
  const tiers = ["component", "content"].includes(owned)
    ? [[owned, source.tokens[owned]]]
    : [["semantic", owned.split(".").reduce((n, k) => n?.[k], source.tokens.semantic)]];
  const out = [];
  for (const [tier, tree] of tiers) {
    const prefix = tier === owned ? tier : `${tier}.${owned}`;
    for (const [path, token] of flatTokens(tree))
      for (const value of otherValues(path, token)) out.push({ tokens: [{ path: `${prefix}.${path}`, value, ...why }] });
  }
  for (const mode of ["base", "light", "dark"]) {
    const tree = owned.split(".").reduce((n, k) => n?.[k], source.tokens.brands.default.theme[mode]);
    for (const [path, token] of flatTokens(tree))
      for (const value of otherValues(path, token))
        out.push({ picks: [{ brand: "default", mode, token: `theme.${owned}.${path}`, value, ...why }] });
  }
  return out;
}

test("a change in every scope that accepts one reaches the files the app reads", () => {
  const reached = [];
  const none = [];
  for (const scope of grammar().scopes) {
    // The first entry the scheme's checks accept. A refused value is the checks at work, not this test.
    const entry = (scope.owns ?? [])
      .flatMap(entriesOf)
      .find((change) => {
        writeFileSync(join(dir, PROJECT_FILES.overlay), json({ ...emptyOverlay(source), ...change }));
        return buildProject(dir).ok;
      });
    if (!entry) {
      none.push(scope.id);
      continue;
    }
    const r = build(entry);
    assert.notEqual(r.css, plain.css, `${scope.id}: ${JSON.stringify(entry)} did not reach tokens.css`);
    reached.push(scope.id);
  }
  // Voice has no path the overlay takes, and theming owns no token. A scope that drops out of this list is
  // no longer tried. Spacing left the list when an overlay could set a calculated value (OD-367).
  assert.deepEqual(none.sort(), ["theming", "voice"], `reached: ${reached.join(", ")}`);
});

test("the overlay wins over a hand edit to the same value, and the token build says so", () => {
  const file = "tokens/src/theme/default.tokens.json";
  const original = read(file);
  const edited = JSON.parse(original);
  Object.values(edited)[0].theme.base.radius.control.$value = "{radius.8}";
  writeFileSync(join(dir, file), json(edited));
  try {
    const r = build({ picks: [radius] });
    assert.deepEqual([...new Set(radiusLines(r.css))], ["0.25rem"]);
    assert.match(r.log, /overlay\.json wins .*radius\.control.*\{radius\.8\}.*\{radius\.4\}/);
  } finally {
    writeFileSync(join(dir, file), original);
  }
});

test("an entry that equals the source value still wins over what tokens/src holds", () => {
  const file = "tokens/src/theme/default.tokens.json";
  const original = read(file);
  const edited = JSON.parse(original);
  Object.values(edited)[0].theme.base.radius.control.$value = "{radius.8}";
  writeFileSync(join(dir, file), json(edited));
  try {
    const same = { ...radius, value: source.tokens.brands.default.theme.base.radius.control.$value };
    const r = build({ picks: [same] });
    assert.deepEqual([...new Set(radiusLines(r.css))], ["0.375rem"]);
    assert.match(r.log, /overlay\.json wins .*radius\.control/);
  } finally {
    writeFileSync(join(dir, file), original);
  }
});

test("a changed primitive reaches tokens.css", () => {
  const r = build({ tokens: [{ path: "primitive.radius.6", value: "0.4375rem", ...why }] });
  assert.deepEqual([...new Set(radiusLines(r.css))], ["0.4375rem"]);
});

test("a dark mode pick changes the dark block only", () => {
  const value = "{color.neutral.950}";
  assert.notEqual(source.tokens.brands.default.theme.dark.color.text.primary.$value, value);
  const after = build({ picks: [{ brand: "default", mode: "dark", token: "theme.color.text.primary", value, ...why }] }).css.split("\n");
  const before = plain.css.split("\n");
  const moved = after.flatMap((line, i) => (line === before[i] ? [] : [i]));
  assert.ok(moved.length > 0, "the dark CSS moved");
  for (const i of moved) assert.equal(after.slice(0, i).findLast((line) => line.endsWith("{")), ".dark {");
});

test("a hand edit the overlay does not touch stays", () => {
  const file = "tokens/src/theme/default.tokens.json";
  const original = read(file);
  const edited = JSON.parse(original);
  Object.values(edited)[0].theme.base.radius.control.$value = "{radius.8}";
  writeFileSync(join(dir, file), json(edited));
  try {
    assert.deepEqual([...new Set(radiusLines(build().css))], ["0.5rem"]);
  } finally {
    writeFileSync(join(dir, file), original);
  }
});

test("a pick for one brand changes that brand only", () => {
  const many = loadScheme("multi-brand");
  const brand = Object.keys(many.tokens.brands)[1];
  const project = join(work, "brands");
  createProject("multi-brand", project);
  symlinkSync(join(REPO, "tokens", "node_modules"), join(project, "node_modules"), "dir");
  const css = (change) => {
    writeFileSync(join(project, PROJECT_FILES.overlay), json({ ...emptyOverlay(many), ...change }));
    assert.ok(buildProject(project).ok);
    assert.equal(spawnSync(process.execPath, [join(project, "tokens/build.mjs")], { cwd: project }).status, 0);
    return readFileSync(join(project, "build/tokens.css"), "utf8");
  };
  const before = css({}).split("\n");
  const now = many.tokens.brands[brand].theme.base.radius.control.$value;
  const value = Object.keys(many.tokens.primitive.radius)
    .filter((k) => !k.startsWith("$"))
    .map((k) => `{radius.${k}}`)
    .find((v) => v !== now);
  const after = css({ picks: [{ brand, mode: "base", token: "theme.radius.control", value, ...why }] }).split("\n");
  assert.equal(after.length, before.length);
  const moved = after.flatMap((line, i) => (line === before[i] ? [] : [i]));
  assert.ok(moved.length > 0, "the brand's CSS moved");
  for (const i of moved) {
    const selector = after.slice(0, i).findLast((line) => line.endsWith("{"));
    assert.ok(selector.includes(`[data-brand="${brand}"]`), `${selector} is not ${brand}'s block`);
  }
});

test("a project with an older token build is told its CSS will not follow", () => {
  const file = "tokens/build.mjs";
  const original = read(file);
  writeFileSync(join(dir, file), "// an older token build\n");
  try {
    writeFileSync(join(dir, PROJECT_FILES.overlay), json({ ...emptyOverlay(source), picks: [radius] }));
    assert.match(buildProject(dir).warnings.join("\n"), /tokens\/build\.mjs .*older.*open-ds export .*--from/);
    writeFileSync(join(dir, PROJECT_FILES.overlay), json(emptyOverlay(source)));
    assert.deepEqual(buildProject(dir).warnings, []);
  } finally {
    writeFileSync(join(dir, file), original);
  }
});
