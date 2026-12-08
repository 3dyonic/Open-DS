// A project's docs pages and agent files follow its overlay, an edited file stays, and a scheme with its
// own id goes from export to a new project (OD-372).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { builtComponents } from "../src/components.mjs";
import { createFromFolder, createProject } from "../src/create.mjs";
import { RECORD } from "../src/generated.mjs";
import { emptyOverlay } from "../src/overlay.mjs";
import { exportPackage } from "../src/package-folder.mjs";
import { buildProject, json, PROJECT_FILES } from "../src/project.mjs";
import { assetRoots, grammar, loadScheme, schemeIds } from "../src/schemes.mjs";
import { resolvedValues } from "../src/tokens.mjs";

const CLI = new URL("../bin/open-ds.js", import.meta.url).pathname;
const ID = "accessible-first";
const source = loadScheme(ID);
const why = { why: "A test change.", because: ["shape.values"] };
const radius = { brand: "default", mode: "base", token: "theme.radius.control", value: "{radius.4}", ...why };
const SHAPE = "docs/docs/foundations/shape.md";
const REFERENCE = "docs/docs/decision-reference.json";

let work;
let dir;

const read = (rel, at = dir) => readFileSync(join(at, rel), "utf8");
const build = (change = {}, at = dir) => {
  writeFileSync(join(at, PROJECT_FILES.overlay), json({ ...emptyOverlay(source), ...change }));
  const r = buildProject(at);
  assert.ok(r.ok, JSON.stringify(r.problems));
  return r;
};
const stale = (r) => r.warnings.filter((w) => w.startsWith("Out of date")).join("\n");

before(() => {
  work = realpathSync(mkdtempSync(join(tmpdir(), "open-ds-pages-")));
  dir = join(work, "ds");
  createProject(ID, dir);
});
after(() => rmSync(work, { recursive: true, force: true }));

test("a build with no change writes no page", () => {
  const r = build();
  assert.deepEqual(r.written.filter((f) => f.startsWith("docs/") || f.startsWith("context/") || f === "AGENTS.md"), []);
  assert.deepEqual(r.warnings, []);
});

test("an overlay change reaches the docs pages, and removing it brings them back", () => {
  const before = read(SHAPE);
  assert.match(before, /`radius\.control` \|.*`radius\.6`/);
  const r = build({ picks: [radius] });
  assert.ok(r.written.includes(SHAPE), r.written.join(", "));
  assert.match(read(SHAPE), /`radius\.control` \|.*`radius\.4`/);
  build();
  assert.equal(read(SHAPE), before);
});

test("a changed usage rule reaches the booklets an agent reads", () => {
  // Booklets print a rule's "use" text, so that is what changes here.
  const rule = source.usage.find((u) => u.use.startsWith("Button primary"));
  const note = "Zebra sentence for the test.";
  const agentFiles = () => ["AGENTS.md", ...JSON.parse(read("open-ds.json")).files.filter((f) => f.startsWith("context/"))];
  const holding = () => agentFiles().filter((f) => read(f).includes(note));
  assert.deepEqual(holding(), []);
  build({ usage: [{ situation: rule.situation, use: `${rule.use}. ${note}`, not: rule.not, why: rule.why, because: ["shape.values"] }] });
  assert.ok(holding().some((f) => f.startsWith("context/")), `no booklet holds the new rule: ${holding().join(", ")}`);
  build();
  assert.deepEqual(holding(), []);
});

test("a page someone edited stays and is named, and the others follow", () => {
  const original = read(SHAPE);
  appendFileSync(join(dir, SHAPE), "\nMy own note.\n");
  try {
    const r = build({ picks: [radius] });
    assert.match(read(SHAPE), /My own note\./);
    assert.match(stale(r), /docs\/docs\/foundations\/shape\.md/);
    assert.match(read(REFERENCE), /"pick": "radius\.4"/);
    // The scheme is back as the page was written: there is nothing to say about the edit.
    assert.equal(stale(build()), "");
    assert.match(read(SHAPE), /My own note\./);
  } finally {
    writeFileSync(join(dir, SHAPE), original);
    build();
  }
});

test("a file with no record is not replaced", () => {
  const record = read(RECORD);
  const old = join(work, "no-record");
  createProject(ID, old);
  rmSync(join(old, RECORD));
  const before = read(SHAPE, old);
  const r = build({ picks: [radius] }, old);
  assert.equal(read(SHAPE, old), before);
  assert.match(stale(r), /Out of date: .*shape\.md|Out of date: .* more/);
  assert.equal(read(RECORD), record);
});

test("a build adds no page to a project that never had one", () => {
  const old = join(work, "no-pages");
  createProject(ID, old);
  rmSync(join(old, RECORD));
  rmSync(join(old, "docs", "docs"), { recursive: true });
  for (const change of [{}, { picks: [radius] }]) {
    const r = build(change, old);
    assert.deepEqual(r.written.filter((f) => f.startsWith("docs/docs/")), []);
  }
  assert.ok(!existsSync(join(old, SHAPE)));
});

test("a scheme with its own id goes from export to a new project with its own values", () => {
  const first = join(work, "named");
  createProject(ID, first);
  writeFileSync(
    join(first, PROJECT_FILES.overlay),
    json({ ...emptyOverlay(source), id: "my-ds", name: "My DS", version: "1.0.0", picks: [radius] }),
  );
  assert.ok(buildProject(first).ok);
  exportPackage({ dir: first, out: join(work, "pkg") });
  const second = join(work, "from-pkg");
  createFromFolder(join(work, "pkg"), second);
  assert.match(read("AGENTS.md", second), /my-ds/);
  assert.match(read(SHAPE, second), /`radius\.control` \|.*`radius\.4`/);
  assert.deepEqual(buildProject(second).warnings, []);
});

test("the values computed for pages equal the token build's, in every scheme and theme", () => {
  const dist = join(new URL(".", import.meta.url).pathname, "..", "..", "tokens", "dist");
  const sorted = (v) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v;
  for (const id of schemeIds()) {
    const scheme = loadScheme(id);
    for (const t of scheme.themes)
      assert.deepEqual(
        sorted(resolvedValues(scheme, t.brand, t.mode)),
        sorted(JSON.parse(readFileSync(join(dist, id, `${t.id}.tokens.json`), "utf8"))),
        `${id} ${t.id}`,
      );
  }
});

test("the component pages, AGENTS.md and llms.txt follow the project's scheme", () => {
  const rule = source.usage.find((u) => u.use.startsWith("Button primary"));
  const note = "Zebra sentence for the test.";
  const usage = [{ situation: rule.situation, use: `${rule.use}. ${note}`, not: rule.not, why: rule.why, because: ["shape.values"] }];
  const r = build({ usage });
  const holds = r.written.filter((f) => f.startsWith("docs/docs/components/") && read(f).includes(note));
  assert.ok(holds.length > 0, "a component page holds the new rule");
  // AGENTS.md and llms.txt name the scheme, so a new name shows whether they are written again.
  build({ id: "my-ds", name: "Zebra DS", version: "1.0.0" });
  assert.match(read("AGENTS.md"), /Zebra DS/);
  assert.match(read("docs/static/llms.txt"), /Zebra DS/);
  build();
  assert.doesNotMatch(read("AGENTS.md") + read("docs/static/llms.txt"), /Zebra DS/);
});

test("a changed primitive value reaches a docs page", () => {
  const r = build({ tokens: [{ path: "primitive.radius.6", value: "0.4375rem", ...why }] });
  const pages = r.written.filter((f) => f.startsWith("docs/docs/"));
  assert.ok(pages.some((f) => /0\.4375rem|\b7px/.test(read(f))), `no page shows the new value: ${pages.join(", ")}`);
  build();
});

test("a build keeps the components open-ds.json lists and the brand it records", () => {
  const many = loadScheme("multi-brand");
  const at = join(work, "many");
  const brand = Object.keys(many.tokens.brands)[1];
  createProject("multi-brand", at, { brand });
  const agents = read("AGENTS.md", at);
  assert.ok(agents.includes(`brand ${brand}`));
  const record = JSON.parse(read("open-ds.json", at));
  const extra = grammar().catalogue.items.map((i) => i.id).find((id) => !record.components.includes(id) && builtComponents(assetRoots()).includes(id));
  if (extra) writeFileSync(join(at, "open-ds.json"), json({ ...record, components: [...record.components, extra] }));
  writeFileSync(join(at, PROJECT_FILES.overlay), json(emptyOverlay(many)));
  assert.ok(buildProject(at).ok);
  assert.ok(read("AGENTS.md", at).includes(`brand ${brand}`), "the brand stays");
  if (extra) assert.ok(existsSync(join(at, "context", "components", `${extra}.md`)), `${extra} has its booklet`);
});

test("every command the project's files print runs in the project, also after a rename", () => {
  const first = join(work, "commands");
  createProject(ID, first);
  writeFileSync(join(first, PROJECT_FILES.overlay), json({ ...emptyOverlay(source), id: "my-ds", name: "My DS", version: "1.0.0" }));
  assert.ok(buildProject(first).ok);
  const printed = read("AGENTS.md", first) + read("docs/static/llms.txt", first);
  assert.doesNotMatch(printed, /open-ds (context|why|decisions|anatomy|when) (my-ds|accessible-first)/);
  for (const args of [["context", ".", "button"], ["why", ".", "button/primary/background"], ["decisions", "."], ["anatomy", ".", "button"], ["component", ".", "button"], ["when", ".", "delete"]]) {
    const r = spawnSync(process.execPath, [CLI, ...args], { cwd: first, encoding: "utf8" });
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
  }
});

test("a damaged record stops the build by name, before anything is written", () => {
  const at = join(work, "damaged");
  createProject(ID, at);
  const lock = read(PROJECT_FILES.lock, at);
  appendFileSync(join(at, RECORD), "<<<<<<< HEAD\n");
  writeFileSync(join(at, PROJECT_FILES.overlay), json({ ...emptyOverlay(source), picks: [radius] }));
  assert.throws(() => buildProject(at), /\.open-ds\/generated\.json is not valid JSON/);
  assert.equal(read(PROJECT_FILES.lock, at), lock);
});

test("every file that did not follow is listed, not only the first five", () => {
  const at = join(work, "many-stale");
  createProject(ID, at);
  rmSync(join(at, RECORD));
  const r = build({ picks: [radius] }, at);
  assert.ok(r.stale.length > 5);
  assert.deepEqual(read("build/out-of-date.txt", at).trim().split("\n"), r.stale);
});

test("CRLF line endings are not an edit", () => {
  const at = join(work, "crlf");
  createProject(ID, at);
  writeFileSync(join(at, SHAPE), read(SHAPE, at).replaceAll("\n", "\r\n"));
  const r = build({ picks: [radius] }, at);
  assert.ok(r.written.includes(SHAPE), stale(r));
});
