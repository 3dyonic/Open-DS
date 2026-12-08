// A project's own scheme: made from a shipped one, edited in schemes/, built with the same checks. It can add
// primitives and change records, fonts, key colors and the grammar; it cannot rename a decision or loosen a rule.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { createProject } from "../src/create.mjs";
import { newScheme, OWN, planNewScheme } from "../src/own-scheme.mjs";
import { emptyOverlay } from "../src/overlay.mjs";
import { buildProject, json } from "../src/project.mjs";
import { loadScheme, schemeIds } from "../src/schemes.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLI = join(REPO, "cli", "bin", "open-ds.js");
/** A file of the project's own scheme folder. */
const own = (rel) => join(OWN.schemes, rel);

let work;
const project = (name, from = "dense-data") => {
  const dir = join(work, name);
  createProject(from, dir);
  symlinkSync(join(REPO, "tokens", "node_modules"), join(dir, "node_modules"), "dir");
  return dir;
};
before(() => {
  work = realpathSync(mkdtempSync(join(tmpdir(), "open-ds-own-")));
});
after(() => rmSync(work, { recursive: true, force: true }));

const read = (dir, rel) => JSON.parse(readFileSync(join(dir, rel), "utf8"));
const edit = (dir, rel, change) => {
  const data = read(dir, rel);
  change(data);
  writeFileSync(join(dir, rel), json(data));
};
const findings = (r) => [...r.problems, ...r.results.flatMap((x) => x.findings)];
const css = (dir) => {
  const run = spawnSync(process.execPath, [join(dir, "tokens/build.mjs")], { cwd: dir, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return readFileSync(join(dir, "build/tokens.css"), "utf8");
};
const why = (text, question) => ({ "open-ds": { why: text, because: [question] } });

test("a new scheme from every shipped one builds as it is, with the same CSS values", () => {
  for (const from of schemeIds()) {
    const dir = project(`plain-${from}`, from);
    const plain = css(dir);
    newScheme(dir, "mine", { from });
    const r = buildProject(dir);
    assert.ok(r.ok, `${from}: ${findings(r).slice(0, 3).join(" | ")}`);
    assert.equal(r.scheme.id, "mine");
    assert.deepEqual(r.review.added, [], from);
    const values = (text) => text.split("\n").filter((l) => /^\s+--/.test(l)).join("\n");
    assert.equal(values(css(dir)), values(plain), from);
  }
});

test("added primitives, a changed font, curve, scale rule, size and grammar build, and reach the CSS", () => {
  const dir = project("changes");
  newScheme(dir, "mine", { from: "dense-data" });
  const plain = (buildProject(dir), css(dir));
  edit(dir, own("mine/scheme.json"), (s) => {
    const p = s.tokens.primitive;
    p.radius["10"] = { $type: "dimension", $value: "0.625rem", $extensions: why("Softer corners.", "shape.values") };
    p.font.family["acme"] = { $type: "fontFamily", $value: ["Acme Sans", "sans-serif"], $extensions: why("Our face.", "typography.values") };
    p.color.violet.$extensions["open-ds"].light.key = "#0F62C4";
  });
  edit(dir, own("mine/brands/default.json"), (b) => {
    const theme = b.tokens.brands.default.theme;
    theme.base.radius.control.$value = "{radius.10}";
    theme.base.type.body["font-family"].$value = "{font.family.acme}";
  });
  edit(dir, own("mine/scopes/typography.json"), (t) => {
    t.tokens.semantic.type.$extensions["open-ds"].base = 15;
  });
  edit(dir, own("grammar/scopes/shape.json"), (s) => {
    const q = s.questions.find((x) => x.id === "shape.values");
    q.options.push({ ...structuredClone(q.options[0]), id: "soft", label: "Soft", description: "Soft corners on every control." });
  });
  const r = buildProject(dir);
  assert.ok(r.ok, findings(r).join(" | "));
  assert.deepEqual(r.review.added.sort(), ["primitive.font.family.acme", "primitive.radius.10"]);
  assert.equal(r.review.open, 0);
  const text = css(dir);
  assert.match(text, /--radius-control: 0\.625rem/);
  assert.match(text, /Acme Sans/);
  assert.match(text, /--type-body-font-size: 0\.9375rem/);
  assert.notEqual(text, plain);
  assert.match(text, /#0f62c4/i);
  const strict = spawnSync(process.execPath, [CLI, "build", "--dir", dir, "--strict"], { encoding: "utf8" });
  assert.equal(strict.status, 0, strict.stdout);
});

const base = () => {
  const dir = join(work, "base");
  try {
    read(dir, "overlay.json");
  } catch {
    newScheme(project("base"), "mine", { from: "dense-data" });
  }
  return dir;
};
const broken = (name, rel, change) => {
  const dir = join(work, name);
  cpSync(base(), dir, { recursive: true, verbatimSymlinks: true });
  edit(dir, rel, change);
  const r = buildProject(dir);
  assert.ok(!r.ok, name);
  return findings(r).join(" | ");
};

test("a renamed, added or removed decision token name is refused, with the file", () => {
  const rename = broken("rename", own("mine/scopes/shape.json"), (s) => {
    const radius = s.tokens.semantic.radius;
    radius.knob = radius.control;
    delete radius.control;
  });
  assert.match(rename, /semantic\.radius\.knob is a new decision token name/);
  assert.match(rename, /the decision token semantic\.radius\.control is gone/);
});

test("a loosened rule is refused", () => {
  const grammarChange = broken("grammar", own("grammar.json"), (g) => {
    g.options.rules[0].min_gap = 0;
  });
  assert.match(grammarChange, /options\.rules\.line-height\.min_gap differs from the grammar you started with\. A grammar change only adds/);
  const waits = broken("waits", own("mine/brands/default.json"), (b) => {
    const t = b.tokens.brands.default.theme.base.radius.control;
    t.$extensions = { ...t.$extensions, "open-ds": { ...t.$extensions?.["open-ds"], waits: "later" } };
  });
  assert.match(waits, /new "waits", which excuses a rule/);
  const contrast = broken("contrast", own("mine/brands/default.json"), (b) => {
    b.tokens.brands.default.theme.light.color.text.primary.$value = "{color.neutral.100}";
  });
  assert.match(contrast, /text\.primary.*File: schemes\/mine\/brands\/default\.json/);
});

test("a new primitive with no reason, and a file that is not JSON, are named", () => {
  const bare = broken("bare", own("mine/scheme.json"), (s) => {
    s.tokens.primitive.radius["10"] = { $type: "dimension", $value: "0.625rem" };
  });
  assert.match(bare, /schemes\/mine\/scheme\.json: primitive\.radius\.10 is new and needs/);
  const dir = join(work, "badjson");
  cpSync(base(), dir, { recursive: true, verbatimSymlinks: true });
  writeFileSync(join(dir, own("mine/scheme.json")), "{");
  assert.throws(() => buildProject(dir), /schemes\/mine\/scheme\.json is not JSON/);
});

test("an overlay is folded into the new scheme, and a value set by hand stays in overlay.json", () => {
  const dir = project("fold");
  const source = loadScheme("dense-data");
  const overlay = {
    ...emptyOverlay(source),
    answers: [{ question: "typography.values", option: "large", why: "Bigger text.", because: ["typography.values"] }],
    tokens: [{ path: "semantic.space.gap.section", value: "{space.32}", why: "Roomier.", because: ["shape.values"] }],
  };
  writeFileSync(join(dir, "overlay.json"), json(overlay));
  assert.throws(() => newScheme(dir, "mine", { from: "dense-data" }), /has 2 changes\. Pass --overlay/);
  const made = newScheme(dir, "mine", { from: "dense-data", overlayPath: "overlay.json" });
  assert.deepEqual(made.kept, ["semantic.space.gap.section"]);
  const r = buildProject(dir);
  assert.ok(r.ok, findings(r).join(" | "));
  assert.equal(r.scheme.answers.find((a) => a.question === "typography.values").option, "large");
  assert.match(css(dir), /--type-body-font-size: 1\.125rem/);
  assert.match(css(dir), /--space-gap-section: 2rem/);
});

test("a blank reason stops scheme new before it writes anything", () => {
  const dir = project("blank-why");
  const overlay = { ...read(dir, "overlay.json"), usage: [{ situation: "x", use: "A test rule.", why: "  ", because: ["shape.values"] }] };
  writeFileSync(join(dir, "overlay.json"), json(overlay));
  assert.throws(() => newScheme(dir, "mine", { from: "dense-data", overlayPath: "overlay.json" }), /\/usage\/0\/why is blank\. Write the reason\./);
  assert.ok(!existsSync(join(dir, OWN.schemes)));
  assert.deepEqual(read(dir, "overlay.json"), overlay);
});

test("the command makes the scheme, and upgrade and export say what they do with it", () => {
  const dir = project("command");
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: "utf8" });
  const made = run("scheme", "new", "acme", "--from", "dense-data");
  assert.equal(made.status, 0, made.stdout + made.stderr);
  assert.match(made.stdout, /Wrote your scheme acme/);
  assert.match(readFileSync(join(dir, own("README.md")), "utf8"), /Do not edit `tokens\/src\/`/);
  assert.match(run("upgrade").stdout, /has its own scheme \(acme\)/);
  assert.match(run("export", "--out", "x").stderr, /has its own scheme/);
  assert.match(run("scheme", "new", "other", "--from", "dense-data").stderr, /already has its own scheme/);
  assert.match(run("scheme", "new", "dense-data", "--from", "dense-data").stderr, /already has|cannot name/);
});

test("the planned command runs as written in a project", () => {
  const dir = project("planned");
  const plan = planNewScheme({ id: "acme", from: "dense-data" });
  assert.ok(plan.command.startsWith("npx open-ds "));
  const run = spawnSync(process.execPath, [CLI, ...plan.command.split(" ").slice(2)], { cwd: dir, encoding: "utf8" });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.throws(() => planNewScheme({ id: "dense-data", from: "dense-data" }), /cannot name/);
});

const walk = (node, change) => {
  if (!node || typeof node !== "object") return;
  change(node);
  for (const v of Object.values(node)) walk(v, change);
};
const paleText = (b) => {
  b.tokens.brands.default.theme.light.color.text.primary.$value = "{color.neutral.100}";
};

test("contrast cannot be switched off by dropping a tone, naming no fill or writing a short color", () => {
  const tones = broken("no-tones", own("mine/brands/default.json"), (b) => {
    paleText(b);
    walk(b, (n) => delete n.$extensions?.["open-ds"]?.tone);
  });
  assert.match(tones, /lost its "tone"/);
  assert.match(tones, /text\.primary on .* is no longer measured/);
  const on = broken("grammar-on", own("grammar.json"), (g) => {
    walk(g, (n) => {
      if (n.pairs?.contrast) n.pairs.on = ["color.surface.nothing"];
    });
  });
  assert.match(on, /pairs\.on differs from the grammar you started with/);
  const dir = join(work, "short");
  cpSync(base(), dir, { recursive: true, verbatimSymlinks: true });
  edit(dir, own("mine/scheme.json"), (s) => {
    s.tokens.primitive.color.pale = { light: { 100: { $type: "color", $value: "#eee", $extensions: why("Pale.", "shape.values") } } };
  });
  edit(dir, own("mine/brands/default.json"), (b) => {
    b.tokens.brands.default.theme.light.color.text.primary.$value = "{color.pale.light.100}";
  });
  const r = buildProject(dir);
  assert.ok(!r.ok);
  assert.match(findings(r).join(" "), /text\.primary on .* is no longer measured/);
});

test("a measured rule your own scheme no longer keeps is refused", () => {
  const tall = broken("tall-target", own("mine/scopes/accessibility.json"), (d) => {
    d.tokens.semantic.size["hit-area"].$value = "40px";
  });
  assert.match(tall, /row-holds-target|A row is at least/);
});

test("reasons and traces cannot be stripped, in a brand you add either", () => {
  const because = broken("no-because", own("mine/brands/default.json"), (b) => walk(b, (n) => delete n.$extensions?.["open-ds"]?.because));
  assert.match(because, /lost its "because"/);
  const dir = join(work, "second");
  cpSync(base(), dir, { recursive: true, verbatimSymlinks: true });
  const brand = read(dir, own("mine/brands/default.json"));
  const theme = structuredClone(brand.tokens.brands.default);
  walk(theme, (n) => delete n.$extensions);
  edit(dir, own("mine/scheme.json"), (s) => {
    s.tokens.brands.second = { $ref: "brands/second.json#/tokens/brands/second" };
  });
  writeFileSync(join(dir, own("mine/brands/second.json")), json({ description: brand.description, tokens: { brands: { second: theme } } }));
  const r = buildProject(dir);
  assert.ok(!r.ok);
  assert.match(findings(r).join(" "), /brands\.second\.theme\..* lost its "(why|because|tone)"/);
});

test("a new color scale and a new option build once they have a reason and an answer", () => {
  const dir = join(work, "teal");
  cpSync(base(), dir, { recursive: true, verbatimSymlinks: true });
  edit(dir, own("mine/scheme.json"), (s) => {
    const hue = structuredClone(s.tokens.primitive.color.violet);
    hue.$description = "The teal hue.";
    hue.$extensions["open-ds"] = { generated: true, light: { key: "#0F766E" }, dark: { key: "#5EEAD4" }, ...why("Our accent.", "shape.values")["open-ds"] };
    s.tokens.primitive.color.teal = hue;
  });
  const r = buildProject(dir);
  assert.ok(r.ok, findings(r).join(" | "));
  assert.ok(r.review.added.includes("primitive.color.teal"));
  assert.equal(r.scheme.tokens.primitive.color.teal.light["600"].$value, "#0F766E");
});

test("a new question with no answer, and an overlay that would be lost, are said in words", () => {
  const unanswered = broken("question", own("grammar/scopes/shape.json"), (s) => {
    const q = structuredClone(s.questions[0]);
    q.id = "shape.softness";
    s.questions.push(q);
  });
  assert.match(unanswered, /shape\.softness has no answer/);
  const dir = project("lost");
  const source = loadScheme("dense-data");
  const answer = { question: "typography.values", option: "large", why: "x", because: ["typography.values"] };
  writeFileSync(join(dir, "overlay.json"), json({ ...emptyOverlay(source), answers: [answer] }));
  writeFileSync(join(dir, "other.json"), json(emptyOverlay(source)));
  assert.throws(() => newScheme(dir, "mine", { from: "dense-data", overlayPath: "other.json" }), /would replace/);
  assert.equal(read(dir, "overlay.json").answers.length, 1);
});

test("a component's text cannot be made the color of its background", () => {
  const badge = broken("badge", own("mine/components.json"), (c) => {
    c.tokens.component.badge.success.label.$value = "{color.status.success.subtle}";
  });
  assert.match(badge, /component\.badge\.success\.label on badge\.success\.background is 1\.00:1/);
  const button = broken("button", own("mine/components.json"), (c) => {
    ((c.tokens.component.button ??= {}).primary ??= {}).label = { $value: "{color.action.primary.@}", $description: "x" };
  });
  assert.match(button, /component\.button\.primary\.label on button\.primary\.background/);
});

test("reasons cannot be lost by moving a pick, blanking it or citing a question nobody answered", () => {
  const moved = broken("moved", own("mine/brands/default.json"), (b) => {
    const theme = b.tokens.brands.default.theme;
    const bare = structuredClone(theme.base);
    walk(bare, (n) => delete n.$extensions);
    const merge = (into, from) => {
      for (const [k, v] of Object.entries(from))
        if (v && typeof v === "object" && !("$value" in v) && into[k]) merge(into[k], v);
        else into[k] = v;
    };
    for (const mode of ["light", "dark"]) merge(theme[mode], structuredClone(bare));
    delete theme.base;
  });
  assert.match(moved, /lost its "why"/);
  const nowhere = broken("nowhere", own("mine/scopes/accessibility.json"), (d) => {
    walk(d.tokens, (n) => {
      if (n.because) n.because = ["nope.nothing"];
    });
  });
  assert.match(nowhere, /has a because that does not name answers/);
  const blank = broken("blank", own("mine/brands/default.json"), (b) => {
    walk(b, (n) => {
      if (n.why) n.why = " ";
    });
  });
  assert.match(blank, /lost its "why"/);
});

test("a new option cannot take a floor away", () => {
  const floor = broken("floor", own("grammar/scopes/accessibility.json"), (s) => {
    s.questions.find((q) => q.id === "accessibility.definition").options.push({ id: "aaa-plus", label: "AAA plus" });
  });
  assert.match(floor, /"aaa-plus" of accessibility\.definition has no contrast or target floor/);
});

test("a broken file is named, and nothing is written", () => {
  const cases = [
    [own("mine/scheme.json"), (s) => delete s.tokens.primitive.color.violet.$extensions["open-ds"].light, /light is gone/],
    [own("mine/scheme.json"), (s) => delete s.tokens.brands, /tokens\.brands is gone/],
    [own("grammar.json"), (g) => (g.scopes = null), /scopes is of the wrong kind: empty value/],
  ];
  cases.forEach(([rel, change, says], i) => assert.match(broken(`shape-${i}`, rel, change), says));
  const brand = join(work, "no-themes");
  cpSync(base(), brand, { recursive: true, verbatimSymlinks: true });
  const first = read(brand, own("mine/brands/default.json"));
  edit(brand, own("mine/scheme.json"), (s) => {
    s.tokens.brands.second = { $ref: "brands/second.json#/tokens/brands/second" };
  });
  writeFileSync(join(brand, own("mine/brands/second.json")), json({ description: first.description, tokens: { brands: { second: first.tokens.brands.default } } }));
  const lock = readFileSync(join(brand, "open-ds.lock"), "utf8");
  const r = buildProject(brand);
  assert.ok(!r.ok);
  assert.match(findings(r).join(" "), /the brand second has no light entry in themes/);
  assert.equal(readFileSync(join(brand, "open-ds.lock"), "utf8"), lock);
});

test("a fill can change tone when what sits on it still reads", () => {
  const dir = join(work, "tone");
  cpSync(base(), dir, { recursive: true, verbatimSymlinks: true });
  edit(dir, own("mine/brands/default.json"), (b) => {
    const info = b.tokens.brands.default.theme.light.color.status.info.subtle;
    info.$value = "{color.blue.light.900}";
    info.$extensions["open-ds"].tone = "dark";
  });
  const r = buildProject(dir);
  assert.doesNotMatch(findings(r).join(" "), /is no longer measured/);
});
