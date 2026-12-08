// open-ds upgrade moves tokens/src to the new source and keeps what a person edited (OD-373). Each test
// makes a project on an older source, upgrades it and runs the project's own token build.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { printUpgrade } from "../src/cli.mjs";
import { createProject } from "../src/create.mjs";
import { json, PROJECT_FILES } from "../src/project.mjs";
import { assetRoots, grammar, loadScheme, saveScheme } from "../src/schemes.mjs";
import { mergeSource, planTokenSource, tokenSourceFiles, writeTokenSource } from "../src/token-source.mjs";
import { upgradeProject } from "../src/upgrade.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ID = "dense-data";
const roots = assetRoots();
const source = loadScheme(ID, roots);
const THEME = "tokens/src/theme/default.tokens.json";
let work;
let oldRoots;

// The older source has another surface corner than the installed one.
before(() => {
  work = realpathSync(mkdtempSync(join(tmpdir(), "open-ds-upgrade-tokens-")));
  oldRoots = { ...roots, schemes: join(work, "schemes"), schema: join(work, "schema") };
  cpSync(roots.schemes, oldRoots.schemes, { recursive: true });
  cpSync(roots.schema, oldRoots.schema, { recursive: true });
  const old = loadScheme(ID, oldRoots);
  old.tokens.brands.default.theme.base.radius.surface.$value = "{radius.2}";
  saveScheme(old, oldRoots);
});
after(() => rmSync(work, { recursive: true, force: true }));

function oldProject(name) {
  const dir = join(work, name);
  createProject(ID, dir, { roots: oldRoots });
  symlinkSync(join(REPO, "tokens", "node_modules"), join(dir, "node_modules"), "dir");
  return dir;
}
const upgrade = (dir) => upgradeProject(dir, { roots, fetchRoots: () => ({ roots: oldRoots }) });
const theme = (dir) => Object.values(JSON.parse(readFileSync(join(dir, THEME), "utf8")))[0].theme.base.radius;
const editTheme = (dir, change) => {
  const data = JSON.parse(readFileSync(join(dir, THEME), "utf8"));
  change(Object.values(data)[0].theme.base.radius);
  writeFileSync(join(dir, THEME), json(data));
};
const css = (dir, name) => {
  const r = spawnSync(process.execPath, [join(dir, "tokens/build.mjs")], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return readFileSync(join(dir, "build/tokens.css"), "utf8").match(new RegExp(`--${name}: ([^;]+);`))[1];
};

test("a value nobody edited takes the new source's value, in tokens/src and in the CSS", () => {
  const dir = oldProject("untouched");
  assert.equal(css(dir, "radius-surface"), "0.125rem");
  const r = upgrade(dir);
  assert.equal(r.status, "upgraded");
  assert.equal(theme(dir).surface.$value, source.tokens.brands.default.theme.base.radius.surface.$value);
  assert.deepEqual(r.tokenFiles, [THEME]);
  assert.deepEqual(r.edited, []);
  assert.equal(css(dir, "radius-surface"), "0.25rem");
});

test("an edited value stays and is named, even where the release changed it", () => {
  const dir = oldProject("edited");
  editTheme(dir, (radius) => {
    radius.surface.$value = "{radius.0}";
    radius.control.$value = "{radius.4}";
  });
  const r = upgrade(dir);
  assert.equal(r.status, "upgraded");
  assert.equal(theme(dir).surface.$value, "{radius.0}");
  assert.equal(theme(dir).control.$value, "{radius.4}");
  const named = r.edited.join("\n");
  assert.match(named, /theme\/default\.tokens\.json: .*radius\.surface/);
  assert.match(named, /theme\/default\.tokens\.json: .*radius\.control/);
  assert.equal(r.edited.length, 2);
});

test("the overlay still wins over the moved value", () => {
  const dir = oldProject("overlay");
  const overlay = JSON.parse(readFileSync(join(dir, PROJECT_FILES.overlay), "utf8"));
  overlay.picks = [{ brand: "default", mode: "base", token: "theme.radius.surface", value: "{radius.0}", why: "Square panels.", because: ["shape.values"] }];
  writeFileSync(join(dir, PROJECT_FILES.overlay), json(overlay));
  const stopped = upgrade(dir);
  assert.equal(stopped.status, "conflicts");
  assert.equal(theme(dir).surface.$value, "{radius.2}", "nothing is written while a conflict is open");
  const r = upgradeProject(dir, { roots, fetchRoots: () => ({ roots: oldRoots }), decide: () => "keep" });
  assert.equal(r.status, "upgraded");
  assert.equal(theme(dir).surface.$value, "{radius.4}");
  assert.equal(css(dir, "radius-surface"), "0rem");
});

test("a token file that is not JSON stops the upgrade before anything is written", () => {
  const dir = oldProject("broken");
  const lock = readFileSync(join(dir, PROJECT_FILES.lock), "utf8");
  writeFileSync(join(dir, THEME), "{ not json");
  assert.throws(() => upgrade(dir), /default\.tokens\.json is not valid JSON/);
  assert.equal(readFileSync(join(dir, PROJECT_FILES.lock), "utf8"), lock);
});

test("a token the release adds is added, and one it removes goes unless someone edited it", () => {
  const token = (v) => ({ $type: "dimension", $value: v });
  const old = { size: { kept: token("1px"), gone: token("2px"), mine: token("3px") } };
  const next = { size: { kept: token("1px"), added: token("4px") } };
  const mine = { size: { kept: token("1px"), gone: token("2px"), mine: token("9px"), own: token("5px") } };
  const edited = [];
  assert.deepEqual(mergeSource(old, mine, next, [], edited), {
    size: { kept: token("1px"), mine: token("9px"), own: token("5px"), added: token("4px") },
  });
  assert.deepEqual(edited.sort(), ["size.mine", "size.own"]);
});

test("the files an upgrade compares are the files create writes", () => {
  const dir = oldProject("same-files");
  for (const [rel, data] of Object.entries(tokenSourceFiles(loadScheme(ID, oldRoots), grammar(oldRoots)))) {
    assert.ok(existsSync(join(dir, rel)), rel);
    assert.equal(readFileSync(join(dir, rel), "utf8"), json(data), rel);
  }
});

/** Run the token side of an upgrade between two sources held in memory, then the project's token build. */
function move(dir, oldSource, newSource) {
  const g = grammar(roots);
  const plan = planTokenSource(dir, { oldSource, newSource, oldGrammar: g, newGrammar: g });
  writeTokenSource(dir, plan.writes);
  return plan;
}
const builds = (dir) => {
  const r = spawnSync(process.execPath, [join(dir, "tokens/build.mjs")], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return readFileSync(join(dir, "build/tokens.css"), "utf8");
};

test("a file the release adds is written, and one it removes is deleted", () => {
  const dir = join(work, "files");
  createProject(ID, dir);
  symlinkSync(join(REPO, "tokens", "node_modules"), join(dir, "node_modules"), "dir");
  const extra = structuredClone(source);
  extra.tokens.primitive.zebra = { 1: { $type: "dimension", $value: "7px" } };
  const rel = "tokens/src/primitive/zebra.tokens.json";
  move(dir, source, extra);
  assert.ok(existsSync(join(dir, rel)));
  // Primitives are not CSS variables, so the resolved JSON shows whether the build read the file.
  const built = () => (builds(dir), JSON.parse(readFileSync(join(dir, "build/json/light.tokens.json"), "utf8")));
  assert.equal(built().zebra?.["1"], "7px");
  move(dir, extra, source);
  assert.ok(!existsSync(join(dir, rel)));
  assert.equal(built().zebra, undefined);
});

test("a brand the release adds or removes is added to or taken from the themes list, and the build runs", () => {
  const many = loadScheme("multi-brand", roots);
  const brand = Object.keys(many.tokens.brands).at(-1);
  const fewer = structuredClone(many);
  delete fewer.tokens.brands[brand];
  fewer.themes = fewer.themes.filter((t) => t.brand !== brand);
  const dir = join(work, "brands");
  createProject("multi-brand", dir);
  symlinkSync(join(REPO, "tokens", "node_modules"), join(dir, "node_modules"), "dir");
  const listed = () => JSON.parse(readFileSync(join(dir, "tokens/themes.json"), "utf8")).brands.map((b) => b.id);

  move(dir, many, fewer);
  assert.ok(!listed().includes(brand));
  assert.ok(!builds(dir).includes(`[data-brand="${brand}"]`));
  move(dir, fewer, many);
  assert.ok(listed().includes(brand));
  assert.ok(builds(dir).includes(`[data-brand="${brand}"]`));
});

test("a project renamed after create still gets the new values", () => {
  const dir = oldProject("renamed");
  const overlay = JSON.parse(readFileSync(join(dir, PROJECT_FILES.overlay), "utf8"));
  writeFileSync(join(dir, PROJECT_FILES.overlay), json({ ...overlay, id: "my-ds", name: "My DS", version: "1.0.0" }));
  const r = upgradeProject(dir, { roots, fetchRoots: () => ({ roots: oldRoots }), accept: true });
  assert.equal(r.status, "upgraded");
  assert.deepEqual(r.edited, []);
  assert.equal(theme(dir).surface.$value, "{radius.4}");
  assert.equal(css(dir, "radius-surface"), "0.25rem");
});

test("a write that fails leaves the project as it was, and the upgrade can run again", () => {
  const dir = oldProject("unwritable");
  const lock = readFileSync(join(dir, PROJECT_FILES.lock), "utf8");
  chmodSync(join(dir, THEME), 0o444);
  assert.throws(() => upgrade(dir), /EACCES|EPERM/);
  assert.equal(readFileSync(join(dir, PROJECT_FILES.lock), "utf8"), lock);
  chmodSync(join(dir, THEME), 0o644);
  assert.equal(upgrade(dir).status, "upgraded");
  assert.equal(theme(dir).surface.$value, "{radius.4}");
});

test("a build that fails puts the token files back", () => {
  const dir = oldProject("build-fails");
  const before = readFileSync(join(dir, THEME), "utf8");
  writeFileSync(join(dir, PROJECT_FILES.built), "x");
  // A lockfile that cannot be written fails the build after the token files moved.
  chmodSync(join(dir, PROJECT_FILES.lock), 0o444);
  try {
    assert.throws(() => upgrade(dir), /EACCES|EPERM/);
    assert.equal(readFileSync(join(dir, THEME), "utf8"), before);
  } finally {
    chmodSync(join(dir, PROJECT_FILES.lock), 0o644);
  }
});

test("a group the release removes goes, except what someone edited in it", () => {
  const token = (v) => ({ $type: "dimension", $value: v });
  const old = { g: { a: token("1px"), b: token("2px") }, h: { c: token("3px") } };
  const mine = { g: { a: token("9px"), b: token("2px") }, h: { c: token("3px") } };
  const edited = [];
  assert.deepEqual(mergeSource(old, mine, { h: { c: token("3px") } }, [], edited), { g: { a: token("9px") }, h: { c: token("3px") } });
  assert.deepEqual(edited, ["g.a"]);
});

// What the release removes: a semantic key the older source still had, and the primitive it points at.
const token = (value) => ({ $type: "dimension", $value: value });
function withExtra() {
  const older = structuredClone(source);
  older.tokens.primitive.zebra = { 1: token("7px"), 2: token("8px") };
  older.tokens.semantic.zebra = { wide: token("{zebra.1}"), narrow: token("{zebra.2}") };
  return older;
}
function projectOn(name, scheme) {
  const dir = join(work, name);
  createProject(ID, dir);
  symlinkSync(join(REPO, "tokens", "node_modules"), join(dir, "node_modules"), "dir");
  move(dir, source, scheme);
  return dir;
}
const SEMANTIC = "tokens/src/semantic/zebra.tokens.json";
const keys = (dir) => Object.keys(JSON.parse(readFileSync(join(dir, SEMANTIC), "utf8")).zebra).filter((k) => !k.startsWith("$"));

test("a removed token the code reads stays, with what it points at, and the unused one goes", () => {
  const older = withExtra();
  const dir = projectOn("in-use", older);
  writeFileSync(join(dir, "src", "mine.css"), ".mine { width: var(--zebra-wide); --zebra-narrow: 1px; }\n");
  const plan = move(dir, older, source);
  assert.deepEqual(keys(dir), ["wide"]);
  assert.deepEqual(plan.inUse.sort(), ["tokens/src/primitive/zebra.tokens.json: zebra.1", `${SEMANTIC}: zebra.wide`]);
  assert.match(builds(dir), /--zebra-wide: 7px;/);
});

test("a removed token another token points at stays", () => {
  const older = withExtra();
  const dir = projectOn("pointed", older);
  editTheme(dir, (radius) => (radius.control.$value = "{zebra.2}"));
  const plan = move(dir, older, source);
  assert.deepEqual(plan.inUse, ["tokens/src/primitive/zebra.tokens.json: zebra.2"]);
  builds(dir);
});

test("a utility class counts as reading its token", () => {
  const older = structuredClone(source);
  older.tokens.semantic.space.gap.zebra = token("7px");
  const dir = projectOn("utility", older);
  writeFileSync(join(dir, "src", "mine.tsx"), 'export const A = () => <div className="gap-zebra" />;\n');
  assert.deepEqual(move(dir, older, source).inUse, ["tokens/src/semantic/space.tokens.json: space.gap.zebra"]);
});

test("a pointer to a token that became a group follows its value", () => {
  const older = structuredClone(source);
  older.tokens.semantic.zebra = { icon: token("7px") };
  older.tokens.component.zebra = { height: token("{zebra.icon}") };
  const newer = structuredClone(source);
  newer.tokens.semantic.zebra = { icon: { "@": token("7px"), large: token("9px") } };
  const dir = projectOn("moved", older);
  writeFileSync(join(dir, "src", "mine.css"), ".mine { height: var(--zebra-height); }\n");
  move(dir, older, newer);
  assert.match(builds(dir), /--zebra-height: (7px|var\(--zebra-icon\));/);
});

// A project open-ds 0.4.0 upgraded: the record names the installed source, the token files are older.
function stuckProject(name) {
  const dir = oldProject(name);
  const lock = readFileSync(join(dir, PROJECT_FILES.lock), "utf8");
  const files = [THEME].map((rel) => [rel, readFileSync(join(dir, rel), "utf8")]);
  assert.equal(upgrade(dir).status, "upgraded");
  assert.notEqual(readFileSync(join(dir, PROJECT_FILES.lock), "utf8"), lock);
  for (const [rel, text] of files) writeFileSync(join(dir, rel), text);
  return dir;
}

test("--from-package moves the token files of a project whose source is already current", () => {
  const dir = stuckProject("stuck");
  const lock = readFileSync(join(dir, PROJECT_FILES.lock), "utf8");
  assert.equal(upgrade(dir).status, "current");
  assert.equal(theme(dir).surface.$value, "{radius.2}");
  const r = upgradeProject(dir, { roots, fromPackage: "0.0.1", fetchRoots: () => ({ roots: oldRoots }) });
  assert.equal(r.status, "tokens");
  assert.deepEqual(r.tokenFiles, [THEME]);
  assert.equal(css(dir, "radius-surface"), "0.25rem");
  assert.equal(readFileSync(join(dir, PROJECT_FILES.lock), "utf8"), lock);
});

test("token files far from the source on record are pointed out, a few edits are not", () => {
  const dir = join(work, "far");
  createProject(ID, dir);
  const run = () => upgradeProject(dir, { roots, fetchRoots: () => ({ roots }) });
  editTheme(dir, (radius) => (radius.control.$value = "{radius.0}"));
  assert.equal(run().olderTokens, undefined);
  // Every primitive changed is far more than a person's edit.
  for (const [rel, data] of Object.entries(tokenSourceFiles(source, grammar(roots)))) {
    if (!rel.startsWith("tokens/src/component/")) continue;
    writeFileSync(join(dir, rel), json(data).replace(/"\$value": "\{[^}]+\}"/g, '"$value": "{zebra.1}"'));
  }
  const r = run();
  assert.equal(r.status, "current");
  assert.notEqual(r.olderTokens, undefined);
});

const built = (dir) => (builds(dir), JSON.parse(readFileSync(join(dir, "build/json/light.tokens.json"), "utf8")));

test("an edited token the release split into a group keeps the edit on @, and the build runs", () => {
  const older = structuredClone(source);
  older.tokens.semantic.zebra = { icon: token("7px") };
  const newer = structuredClone(source);
  newer.tokens.semantic.zebra = { icon: { "@": token("7px"), large: token("9px") } };
  const dir = projectOn("split", older);
  writeFileSync(join(dir, SEMANTIC), json({ zebra: { icon: token("28px") } }));
  const plan = move(dir, older, newer);
  assert.deepEqual(plan.edited, [`${SEMANTIC}: zebra.icon.@`]);
  assert.equal(built(dir).zebra.icon["@"], "28px");
  // And the other way: the release folds the group back into one token.
  assert.deepEqual(move(dir, newer, older).edited, [`${SEMANTIC}: zebra.icon`]);
  assert.equal(built(dir).zebra.icon, "28px");
});

test("a removed brand with an edit stays whole, and the build runs", () => {
  const many = loadScheme("multi-brand", roots);
  const brand = Object.keys(many.tokens.brands).at(-1);
  const fewer = structuredClone(many);
  delete fewer.tokens.brands[brand];
  fewer.themes = fewer.themes.filter((t) => t.brand !== brand);
  const dir = join(work, "gone-brand");
  createProject("multi-brand", dir);
  symlinkSync(join(REPO, "tokens", "node_modules"), join(dir, "node_modules"), "dir");
  const rel = `tokens/src/theme/${brand}.tokens.json`;
  const data = JSON.parse(readFileSync(join(dir, rel), "utf8"));
  const control = Object.values(data)[0].theme.base.radius.control;
  const other = Object.keys(many.tokens.primitive.radius).filter((k) => !k.startsWith("$")).map((k) => `{radius.${k}}`);
  control.$value = other.find((v) => v !== control.$value);
  writeFileSync(join(dir, rel), json(data));
  const plan = move(dir, many, fewer);
  assert.equal(plan.edited.length, 1);
  assert.ok(builds(dir).includes(`[data-brand="${brand}"]`));
});

test("spacing utilities of every kind, a negative one, a built name and a deeper build folder count as reading", () => {
  const older = structuredClone(source);
  for (const name of ["zh", "zw", "zneg", "zz"]) older.tokens.semantic.space.gap[name] = token("7px");
  older.tokens.semantic["component-spacing-map"].zmap = token("7px");
  older.tokens.semantic.layer.zlayer = { $type: "number", $value: 3 };
  older.tokens.semantic.zebra = { a: token("1px"), b: token("2px") };
  // A name of its own: the built name below reads every --zebra- variable.
  older.tokens.semantic.zdeep = { one: token("3px") };
  const dir = projectOn("every-utility", older);
  mkdirSync(join(dir, "src", "feature", "build"), { recursive: true });
  writeFileSync(join(dir, "src", "feature", "build", "a.css"), ".a { width: var(--zdeep-one); }\n");
  writeFileSync(
    join(dir, "src", "mine.tsx"),
    'export const c = "h-zh md:max-w-zw -mt-zneg p-map-zmap z-zlayer";\nexport const v = (k) => `var(--zebra-${k})`;\n',
  );
  const names = move(dir, older, source).inUse.map((e) => e.split(": ")[1]).sort();
  for (const name of ["space.gap.zh", "space.gap.zw", "space.gap.zneg", "component-spacing-map.zmap", "layer.zlayer", "zebra.a", "zdeep.one"])
    assert.ok(names.includes(name), `${name} in ${names.join(", ")}`);
  assert.ok(!names.includes("space.gap.zz"), names.join(", "));
});

test("the token build's own names and a person's token file count as reading", () => {
  const older = withExtra();
  const dir = projectOn("build-names", older);
  appendFileSync(join(dir, "tokens/build.mjs"), '\nexport const MINE = { x: "zebra-wide" };\n');
  writeFileSync(join(dir, "tokens/src/semantic/own.tokens.json"), json({ own: { pad: token("{zebra.2}") } }));
  const inUse = move(dir, older, source).inUse;
  assert.ok(inUse.includes(`${SEMANTIC}: zebra.wide`), inUse.join(", "));
  assert.ok(inUse.includes("tokens/src/primitive/zebra.tokens.json: zebra.2"), inUse.join(", "));
});

test("what an earlier upgrade kept is not listed as an edit, and goes once nothing uses it", () => {
  const older = withExtra();
  const dir = projectOn("leftover", older);
  const file = join(dir, "src", "mine.css");
  writeFileSync(file, ".mine { width: var(--zebra-wide); }\n");
  move(dir, older, source);
  builds(dir);
  const again = move(dir, source, source);
  assert.deepEqual(again.edited, []);
  assert.deepEqual(again.writes, {});
  assert.deepEqual(move(dir, older, source).edited, []);
  rmSync(file);
  assert.deepEqual(move(dir, source, source).edited, []);
  assert.ok(!existsSync(join(dir, SEMANTIC)));
});

test("a kept token someone edits afterwards is their edit", () => {
  const older = withExtra();
  const dir = projectOn("leftover-edited", older);
  writeFileSync(join(dir, "src", "mine.css"), ".mine { width: var(--zebra-wide); }\n");
  move(dir, older, source);
  const data = JSON.parse(readFileSync(join(dir, SEMANTIC), "utf8"));
  data.zebra.wide.$value = "11px";
  writeFileSync(join(dir, SEMANTIC), json(data));
  assert.deepEqual(move(dir, source, source).edited, [`${SEMANTIC}: zebra.wide`]);
  assert.match(builds(dir), /--zebra-wide: 11px;/);
});

test("a brand the release adds gets the picks a kept token points at", () => {
  const many = loadScheme("multi-brand", roots);
  const brand = Object.keys(many.tokens.brands).at(-1);
  const older = structuredClone(many);
  delete older.tokens.brands[brand];
  older.themes = older.themes.filter((t) => t.brand !== brand);
  for (const b of Object.values(older.tokens.brands)) b.theme.base.radius.zebra = token("{radius.4}");
  older.tokens.semantic.radius.zebra = token("{theme.radius.zebra}");
  const dir = join(work, "new-brand-kept");
  createProject("multi-brand", dir);
  symlinkSync(join(REPO, "tokens", "node_modules"), join(dir, "node_modules"), "dir");
  move(dir, many, older);
  writeFileSync(join(dir, "src", "mine.css"), ".mine { border-radius: var(--radius-zebra); }\n");
  move(dir, older, many);
  assert.match(builds(dir), /--radius-zebra:/);
});

test("a build that reports failure puts the token files back", () => {
  const dir = oldProject("not-ok");
  const before = readFileSync(join(dir, THEME), "utf8");
  const overlay = JSON.parse(readFileSync(join(dir, PROJECT_FILES.overlay), "utf8"));
  overlay.picks = [{ brand: "default", mode: "base", token: "theme.radius.control", value: "{radius.none-such}", why: "A bad value.", because: ["shape.values"] }];
  writeFileSync(join(dir, PROJECT_FILES.overlay), json(overlay));
  assert.equal(upgrade(dir).status, "build-failed");
  assert.equal(readFileSync(join(dir, THEME), "utf8"), before);
});

test("an upgrade that finds far-off token files says so, and the command prints what it kept", () => {
  const bin = join(REPO, "cli", "bin", "open-ds.js");
  const current = join(work, "printed-current");
  createProject(ID, current);
  const run = spawnSync(process.execPath, [bin, "upgrade", "--dir", current], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Nothing to upgrade/);
  const far = oldProject("far-upgrade");
  for (const [rel, data] of Object.entries(tokenSourceFiles(loadScheme(ID, oldRoots), grammar(oldRoots))))
    if (rel.startsWith("tokens/src/component/"))
      writeFileSync(join(far, rel), json(data).replace(/"\$value": "\{[^}]+\}"/g, '"$value": "{radius.2}"'));
  assert.notEqual(upgrade(far).olderTokens, undefined);
});

test("--from-package on a current project exits cleanly and prints the kept edit", () => {
  const dir = join(work, "cli-tokens");
  createProject(ID, dir);
  editTheme(dir, (radius) => (radius.control.$value = "{radius.0}"));
  const printed = [];
  const log = console.log;
  console.log = (line) => printed.push(line);
  let code;
  try {
    code = printUpgrade({ status: "tokens", tokenFiles: [], edited: ["a.tokens.json: radius.control"], inUse: ["b.tokens.json: x.y"] });
  } finally {
    console.log = log;
  }
  assert.equal(code, undefined);
  assert.match(printed.join("\n"), /Kept your edits[\s\S]*radius\.control[\s\S]*still uses them[\s\S]*x\.y/);
});
