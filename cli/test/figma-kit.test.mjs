import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createProject } from "../src/create.mjs";
import { buildTokens, kitData, projectKit, writeProjectKit } from "../src/figma-kit.mjs";
import { newScheme, OWN } from "../src/own-scheme.mjs";
import { buildProject } from "../src/project.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const work = realpathSync(mkdtempSync(join(tmpdir(), "open-ds-kit-")));
after(() => rmSync(work, { recursive: true, force: true }));

const edit = (dir, rel, change) => {
  const path = join(dir, rel);
  const data = JSON.parse(readFileSync(path, "utf8"));
  change(data);
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
};
const reason = { "open-ds": { why: "Ours.", because: ["shape.values"] } };

// A project whose own scheme differs from its source in font, radius, control height and neutral scale.
const dir = join(work, "acme");
createProject("dense-data", dir);
symlinkSync(join(REPO, "tokens", "node_modules"), join(dir, "node_modules"), "dir");
newScheme(dir, "mine", { from: "dense-data" });
const own = (rel) => join(OWN.schemes, rel);
edit(dir, own("mine/scheme.json"), (s) => {
  s.tokens.primitive.font.family.acme = { $type: "fontFamily", $value: ["Roboto", "sans-serif"], $extensions: reason };
  s.tokens.primitive.radius["6"] = { $type: "dimension", $value: "0.375rem", $extensions: reason };
  s.tokens.primitive.color.slate.light["900"].$value = "#231C15";
  s.tokens.semantic.size.$extensions["open-ds"].default = 40;
});
edit(dir, own("mine/brands/default.json"), (b) => {
  const base = b.tokens.brands.default.theme.base;
  base.radius.control.$value = "{radius.6}";
  for (const role of Object.values(base.type)) role["font-family"].$value = "{font.family.acme}";
});

test("the kit of a project shows its own font, radius, control height and neutrals, with its id and hash", () => {
  const built = buildProject(dir);
  assert.ok(built.ok, [...built.problems, ...built.results.flatMap((x) => x.findings)].join(" | "));
  buildTokens(dir);
  const data = kitData(projectKit(dir));
  const byCss = Object.fromEntries(data.variables.map((v) => [v.css, v]));
  const value = (css) => {
    const v = byCss[css].values[data.modes[0]];
    return v?.alias ? value(v.alias) : v;
  };
  assert.equal(data.textStyles.find((s) => s.role === "body").family, "Roboto");
  assert.equal(value("radius-control"), 6);
  assert.equal(value("button-height"), 40);
  assert.equal(String(value("color-text-primary")).toUpperCase(), "#231C15");
  assert.equal(data.id, "mine");

  const kit = writeProjectKit(dir);
  const lock = JSON.parse(readFileSync(join(dir, "open-ds.lock"), "utf8"));
  assert.equal(kit.hash, lock.built.sha256);
  const scripts = readdirSync(join(dir, "figma-kit", "scripts"));
  const all = scripts.map((f) => readFileSync(join(dir, "figma-kit", "scripts", f), "utf8")).join("\n");
  assert.ok(all.includes(kit.hash), "the cover and the file record the hash");
  assert.match(all, /setSharedPluginData\('open_ds', 'scheme'/);
  assert.match(all, /addComponentProperty\('Icon', 'INSTANCE_SWAP'/);
  assert.match(all, /for \(const selection of \['One row', 'None'\]\)/);
  // Every script is a program Figma can run.
  const AsyncFunction = (async () => {}).constructor;
  for (const f of scripts) new AsyncFunction(readFileSync(join(dir, "figma-kit", "scripts", f), "utf8"));
  new Function(readFileSync(join(dir, "figma-kit", "plugin", "code.js"), "utf8"));
});

test("the plugin has its own name and id, and the kit inside is named after the project", () => {
  const manifest = (folder) => JSON.parse(readFileSync(join(folder, "figma-kit", "plugin", "manifest.json"), "utf8"));
  const other = join(work, "two", "acme");
  createProject("dense-data", other);
  symlinkSync(join(REPO, "tokens", "node_modules"), join(other, "node_modules"), "dir");
  writeProjectKit(other);
  writeProjectKit(dir);
  assert.equal(manifest(dir).name, "Generate new kit");
  assert.match(manifest(dir).id, /^open-ds-kit-acme-[0-9a-f]{8}$/);
  assert.notEqual(manifest(dir).id, manifest(other).id, "two projects with one name");
  const { id } = manifest(dir);
  writeProjectKit(dir);
  assert.equal(manifest(dir).id, id, "the same project keeps its id");

  edit(dir, "package.json", (p) => (p.name = "my-product"));
  writeProjectKit(dir);
  assert.equal(kitData(projectKit(dir)).name, "my-product");
  assert.match(readFileSync(join(dir, "figma-kit", "plugin", "code.js"), "utf8"), /"mine": \{ name: "my-product"/);
  assert.match(manifest(dir).id, /^open-ds-kit-my-product-/);
  const written = readFileSync(join(dir, "figma-kit", "plugin", "code.js"), "utf8");
  assert.ok(!written.includes("Dense data is an Open DS scheme"), "the source's name is not on the intro page");
  assert.ok(written.includes("The design system of my-product."));
});

test("a status badge reads on its fill in dark, in the project's CSS and in its kit", () => {
  const data = kitData(projectKit(dir));
  const dark = data.modes.find((m) => /dark/i.test(m));
  const byCss = Object.fromEntries(data.variables.map((v) => [v.css, v]));
  for (const tone of ["success", "warning", "danger", "info"])
    assert.match(byCss[`badge-${tone}-label`].values[dark].alias, /-on-dark$/, tone);
});

test("a kit is never written from a project that does not build, and removes only its own files", () => {
  const scripts = join(work, "elsewhere", "scripts");
  mkdirSync(scripts, { recursive: true });
  writeFileSync(join(scripts, "deploy.sh"), "mine\n");
  writeProjectKit(dir, join(work, "elsewhere"));
  assert.ok(existsSync(join(scripts, "deploy.sh")));
  edit(dir, own("mine/brands/default.json"), (b) => {
    b.tokens.brands.default.theme.light.color.text.primary.$value = "{color.slate.light.100}";
  });
  assert.throws(() => writeProjectKit(dir, join(work, "never")), /does not build, so no kit was written/);
  assert.ok(!existsSync(join(work, "never")));
});

test("a color Figma cannot hold is named", () => {
  const input = projectKit(dir);
  const css = input.css.replace(/--color-surface-canvas: [^;]+;/, "--color-surface-canvas: oklch(0.9 0.01 60);");
  assert.throws(() => kitData({ ...input, css }), /--color-surface-canvas is oklch.*#RRGGBB/);
});
