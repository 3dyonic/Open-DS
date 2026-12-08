// The open-ds command: list the schemes, explain their decisions, and deploy one into a project.

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { agentsMd, skillSection } from "./agents.mjs";
import { build } from "./build.mjs";
import { traceScheme, traceText, traceToken, untraced, weakReasons } from "./trace.mjs";
import { baseCss, componentsFor, packagesFor, withImports } from "./components.mjs";
import { createFromFolder, createProject } from "./create.mjs";
import { buildProject, isOverlayProject, PROJECT_FILES, projectScheme, projectValues } from "./project.mjs";
import { compositeComponents, compositePackages, docSiteFiles } from "./doc-site.mjs";
import { docsLlms, docsPages } from "./docs.mjs";
import {
  assetRoots,
  focusedSkills,
  grammar,
  keyInfo,
  loadScheme,
  schemeIds,
  when,
  why,
} from "./schemes.mjs";

const HELP = `open-ds: deploy an Open DS scheme as a full design system.

  open-ds list                         the schemes, one line each
  open-ds show <scheme>                what a scheme is for, its themes and its voice
  open-ds why <scheme> <id>            the answer and its reasons, for a question id
                                       (typography.definition) or a component key (button/primary/background)
  open-ds when <scheme> <situation>    what to use and why, for a situation id or plain words
  open-ds context <scheme> <target> [--section <name>] [--page <n>]
                                       the short context for one target, as Markdown: a task (choose,
                                       build, write, change, review), a component, a component key, a
                                       semantic token (color.status.danger) or a situation; it ends with
                                       its sections; --json prints the full answer
  open-ds context --file <path>        in a project: the booklets context/index.json lists for a file
  open-ds context --write              in a project: regenerate context/ from the scheme
  open-ds token-data <scheme> <token> [--brand <id>] [--mode light|dark]
                                       one token's data, as the docs token map shows it: its chain, rule,
                                       checks, wait and floor; --json prints the same entry the MCP
                                       tool get_token returns
  open-ds component <scheme> <id>      what a component and each variant are for, and how this scheme
                                       uses each one (or does not), with its rules
  open-ds check [dir] [--scheme <id>]  check UI code against the scheme: raw colors and sizes, components it
                                       does not carry, variants it does not use, button labels too long
                                       for one line, and a context/ that no longer matches the scheme;
                                       exits 1 when it finds any
  open-ds copy <scheme> <kind> <text>  check a label or message against the voice; kind: button, error,
                                       success, empty, confirm or hint
  open-ds change <scheme> <question-id> <option>
  open-ds change <scheme> --token <path> <value>
                                       plan a change: what it reopens, or the contrast it keeps; changes nothing
  open-ds scales <scheme> [--brand <b>] [--mode light|dark] [--hue <h>]
                                       which tokens land on each color step, by lane
  open-ds spacing <scheme>             the spacing roles and the component spacing map,
                                       with the rule (also: component-spacing-map)
  open-ds decisions <scheme> [<question-id>]
                                       every answer, why, what it came from, and the answers,
                                       rules and variants it decided (the Decision reference)
  open-ds anatomy <scheme> <component> each part people see, its roles, and how the decisions reach
                                       it: answer, rule, token, pick and its reason (the Anatomy reference)
  open-ds gaps <scheme> [<component>] where the decision trace breaks, by kind: keys that hide their
                                       part or state, wrong or borrowed links, a semantic with two
                                       jobs, rules not written, picks with no reason (the gap ledger)
  open-ds build [--dir .] [--strict]  in a project: join the source and overlay.json, check the result,
                                       write build/scheme.json and open-ds.lock, write the docs pages and
                                       agent files again (a file you edited stays), and list what the
                                       changed answers ask you to review; --strict exits 1 while any item is open
  open-ds scheme new <id> --from <scheme> [--overlay <file>] [--dir .]
                                       in a project: write your own scheme and grammar into schemes/, from a
                                       shipped scheme; build and edit them there
  open-ds upgrade [--dir .] [--keep <id>|all] [--take <id>|all] [--accept] [--from-package <version>]
                                       in a project: move the source to the installed version; compare the
                                       old source, the new source and overlay.json; ask on a conflict; run
                                       the migrations on the overlay; in an older project, write the
                                       differences from scheme.json as an overlay
  open-ds build [<scheme>] [--out build/schemes]
                                       fill each scheme's defaults, color scales and spacing map; check
                                       it against the schema and its rules (links, contrast, grid); write
                                       it with its sha256 hash; when a rule fails, writes nothing and exits 1
  open-ds compare --base <ref> [--candidate <ref>] [--out build/quality] [--params <file.json>] [--write-benchmark]
                                       measure a scheme change against a base ref (origin/master):
                                       traceability, derived values, invariants, blast radius,
                                       accessibility, motion, repetition, size, color shift, color
                                       relations, scale curves and component pairs; writes scorecard.json,
                                       scorecard.md and component-pairs.md (the pairs to review);
                                       the candidate defaults to the working tree;
                                       exits 1 when a gated criterion moves the wrong way
  open-ds trace <scheme> [<token>] [--weak]
                                       how each value reaches the answers that decide it: a theme
                                       pick, its own or its group's reason, a usage rule or a grammar
                                       trace rule; with no token, the values no decision reaches yet;
                                       --weak: the values whose reason does not explain them
  open-ds token <scheme> <words>       the tokens and component keys that fit an intent
  open-ds fit <words>                  rank the schemes against a product description
  open-ds create <dir> --scheme <id> [--brand <id>]
                                       write a full design system project: Style Dictionary tokens,
                                       components, Storybook, Docusaurus docs, agent files and CI
  open-ds create <dir> --from <folder> [--brand <id>]
                                       the same, from a package folder: its overlay on the installed
                                       source; the lockfile's hashes are checked first
  open-ds export [<scheme>] [--dir .] --out <folder>
                                       write a package folder: manifest.json, overlay.json, open-ds.lock
                                       and build/scheme.json; from a project, or from a scheme as it ships
  open-ds kit [--dir .] [--out <folder>]
                                       build a project's tokens and write its Figma kit, as a
                                       development plugin and as scripts, to <dir>/figma-kit
  open-ds init <scheme> [--dir .] [--brand <id>] [--docs]
                                       copy tokens, components, AGENTS.md and the agent skill;
                                       --docs also writes the design system's docs pages to docs/
  open-ds add <component> [--dir .]    copy one more component into an initialised project
  open-ds mcp [--http] [--port 8787] [--host 127.0.0.1]
                                       the Open DS MCP server: stdio for a local agent, or
                                       Streamable HTTP at /mcp (read-only, no authentication yet)

In a project, "." in place of <scheme> reads the project's build/scheme.json: open-ds why . <id>.

Add --json to list, show, why, when, context, component, scales, spacing, decisions, gaps, anatomy, check, copy, change, token, token-data and fit for machine-readable output.`;

function flag(args, name, fallback) {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const value = args[i + 1];
  if (!value || value.startsWith("--"))
    throw new Error(`${name} needs a value.`);
  return value;
}

const sha = (text) =>
  createHash("sha256").update(text).digest("hex").slice(0, 16);

function write(dir, rel, text, files) {
  const path = join(dir, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  files[rel] = sha(text);
}

function componentNames(roots) {
  return readdirSync(join(roots.ui, "components"))
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => f.replace(/\.tsx$/, ""))
    .sort();
}

function componentSource(roots, name) {
  const path = join(roots.ui, "components", `${name}.tsx`);
  if (!existsSync(path))
    throw new Error(
      `No component called "${name}". Components: ${componentNames(roots).join(", ")}.`,
    );
  return readFileSync(path, "utf8").replaceAll(
    `from "../lib/`,
    `from "../../lib/`,
  );
}

// How a team registers the docs' composites in its own Docusaurus site.
const DOC_SITE_README = `# The docs' composites

The pages in docs/ draw their visuals with directives, such as \`::token-table{component="field"}\`.
Each directive's data sits in the page's JSON file beside it. Register these files in your Docusaurus config:

1. Add \`remark/composites.mjs\` to the docs plugin's \`remarkPlugins\`.
2. Copy \`theme/MDXComponents.tsx\` to \`src/theme/MDXComponents.tsx\`, and point its imports at \`docs/_open-ds/composites\`.
3. Add \`css/tailwind.css\` to \`customCss\`, and add \`@tailwindcss/postcss\` to PostCSS.
4. Install \`unist-util-visit\`, \`tailwindcss\` and \`@tailwindcss/postcss\`.

The composites import the components from src/components/ui.
`;

/** Copies a scheme into a project. Returns what it wrote. */
export function deploy(
  schemeId,
  dir,
  { brand, overwrite = false, docs = false, roots = assetRoots() } = {},
) {
  const scheme = loadScheme(schemeId, roots);
  const g = grammar(roots);
  const brands = Object.keys(scheme.tokens.brands);
  if (brand && !brands.includes(brand))
    throw new Error(
      `${scheme.name} has no brand "${brand}". Brands: ${brands.join(", ")}.`,
    );
  const existing = [
    "open-ds.json",
    "AGENTS.md",
    "src/styles/open-ds.css",
  ].filter((f) => existsSync(join(dir, f)));
  if (existing.length && !overwrite) {
    throw new Error(
      `${dir} already has ${existing.join(", ")}. Run init again with --yes to overwrite them.`,
    );
  }
  const tokenDir = join(roots.tokens, schemeId);
  if (!existsSync(join(tokenDir, "tokens.css")))
    throw new Error(
      `Tokens for ${schemeId} are not built. Run: pnpm --dir tokens build`,
    );
  const files = {};
  const css = [
    `/* ${scheme.name}: Open DS tokens, shadcn theme and base styles. Import after Tailwind. */`,
    readFileSync(join(tokenDir, "tokens.css"), "utf8"),
    readFileSync(join(tokenDir, "theme.css"), "utf8"),
    readFileSync(join(tokenDir, "shadcn.css"), "utf8"),
    baseCss(roots.ui),
  ].join("\n");
  write(dir, "src/styles/open-ds.css", css, files);
  for (const lib of readdirSync(join(roots.ui, "lib")))
    write(
      dir,
      `src/lib/${lib}`,
      readFileSync(join(roots.ui, "lib", lib), "utf8"),
      files,
    );
  // The scheme's inventory, plus the components those import. With the docs, also the components
  // the docs' composites draw with.
  const components = componentsFor(scheme, roots);
  const written = docs
    ? withImports([...new Set([...components, ...compositeComponents(roots)])], roots)
    : components;
  const packages = {
    ...packagesFor(written, roots),
    ...(docs && compositePackages(roots)),
  };
  for (const name of written)
    write(
      dir,
      `src/components/ui/${name}.tsx`,
      componentSource(roots, name),
      files,
    );
  write(
    dir,
    ".open-ds/scheme.json",
    JSON.stringify(scheme, null, 2) + "\n",
    files,
  );
  for (const t of scheme.themes) {
    write(
      dir,
      `.open-ds/tokens/${t.id}.tokens.json`,
      readFileSync(join(tokenDir, `${t.id}.tokens.json`), "utf8"),
      files,
    );
  }
  write(
    dir,
    ".open-ds/content.json",
    readFileSync(join(tokenDir, "content.json"), "utf8"),
    files,
  );
  write(
    dir,
    "AGENTS.md",
    agentsMd(scheme, g, {
      brand: brand ?? (brands.length > 1 ? brands[0] : null),
      components,
    }),
    files,
  );
  const skill =
    readFileSync(join(roots.skills, "open-ds", "SKILL.md"), "utf8") +
    skillSection(scheme);
  write(dir, ".claude/skills/open-ds/SKILL.md", skill, files);
  // The focused skills: choose, build, write, change, review.
  for (const name of focusedSkills(roots))
    write(
      dir,
      `.claude/skills/${name}/SKILL.md`,
      readFileSync(join(roots.skills, name, "SKILL.md"), "utf8"),
      files,
    );
  if (docs) {
    // The design system's docs, as Docusaurus pages: the same pages Open DS builds for this scheme.
    const pages = docsPages(scheme, g, roots);
    for (const [rel, text] of Object.entries(pages))
      write(dir, `docs/${rel}`, text, files);
    write(dir, "docs/llms.txt", docsLlms(scheme, pages), files);
    // The pages' directives become composites through a remark plugin. docs/_open-ds holds it, the
    // composites, the MDX component map and a Tailwind entry; Docusaurus does not read _ folders as pages.
    // The README there says how to register them.
    const site = docSiteFiles(roots, {
      components: withImports(compositeComponents(roots), roots),
    });
    for (const [rel, text] of Object.entries(site))
      write(dir, `docs/_open-ds/${rel}`, text, files);
    write(dir, "docs/_open-ds/README.md", DOC_SITE_README, files);
  }
  const record = {
    $comment:
      "Written by open-ds init. Lists the scheme and every file it wrote, with a short hash.",
    scheme: scheme.id,
    version: scheme.version,
    brand: brand ?? (brands.length > 1 ? brands[0] : null),
    components,
    dependencies: Object.keys(packages),
    files,
  };
  writeFileSync(
    join(dir, "open-ds.json"),
    JSON.stringify(record, null, 2) + "\n",
  );
  return record;
}

export function addComponent(name, dir, roots = assetRoots()) {
  const recordPath = join(dir, "open-ds.json");
  if (!existsSync(recordPath))
    throw new Error(
      `No open-ds.json in ${dir}. Run "open-ds init <scheme>" first.`,
    );
  const record = JSON.parse(readFileSync(recordPath, "utf8"));
  if (!record.scheme)
    throw new Error(
      `${recordPath} has no scheme. Run "open-ds init <scheme>" first.`,
    );
  componentSource(roots, name); // fails with the list of components when the name is unknown
  // The component and every component it imports that the project does not have yet.
  const added = withImports([name], roots).filter(
    (c) => c === name || !record.components.includes(c),
  );
  for (const c of added)
    write(
      dir,
      `src/components/ui/${c}.tsx`,
      componentSource(roots, c),
      record.files,
    );
  for (const lib of readdirSync(join(roots.ui, "lib")))
    if (!existsSync(join(dir, "src/lib", lib)))
      write(
        dir,
        `src/lib/${lib}`,
        readFileSync(join(roots.ui, "lib", lib), "utf8"),
        record.files,
      );
  record.components = [...new Set([...record.components, ...added])].sort();
  const before = new Set(record.dependencies ?? []);
  record.dependencies = Object.keys(packagesFor(record.components, roots));
  record.added = {
    components: added,
    packages: record.dependencies.filter((d) => !before.has(d)),
  };
  writeFileSync(
    recordPath,
    JSON.stringify({ ...record, added: undefined }, null, 2) + "\n",
  );
  return record;
}

/** A scheme by id, or the project's built scheme for ".": every reader in a project reads build/scheme.json. */
function schemeOf(id, dir = process.cwd()) {
  if (id !== ".") return loadScheme(id);
  const scheme = projectScheme(dir);
  if (!scheme)
    throw new Error(
      `"." reads a project's ${PROJECT_FILES.built}, and ${dir} has no ${PROJECT_FILES.overlay} and ${PROJECT_FILES.lock}. Name a scheme instead.`,
    );
  return scheme;
}

/** How to close an item without changing its value. */
const KEEP = 'keep it with a reason in "reviewed": { "id": "…", "why": "…", "because": ["<question id>"] }';

/** The open review items, grouped by answer. */
const shown = (v) => (typeof v === "object" ? JSON.stringify(v) : v);
const printValues = (values) => {
  for (const v of values) console.log(`  ${v.path}  ${shown(v.from)} → ${shown(v.to)}`);
};

function printReview(review) {
  if (review.values.length) {
    console.log(`The overlay changes ${review.values.length} values:`);
    printValues(review.values);
  }
  if (review.broken?.length) {
    console.log(`! The overlay leaves ${review.broken.length} measured rules not holding:`);
    for (const b of review.broken) console.log(`  ${b}`);
  }
  for (const group of review.groups) {
    const open = group.items.filter((i) => i.open);
    if (!open.length) continue;
    console.log(`${group.answer}${group.to ? `: ${group.from} → ${group.to}` : ""} (${open.length} open)`);
    for (const i of open) console.log(`  ${i.id}  ${i.what}${i.noReason ? " (listed in reviewed with no reason)" : ""}`);
  }
  if (review.unmoved) {
    console.log(`! ${review.unmoved.answers.join(", ")} changed, and no value or rule moved.`);
    if (review.unmoved.kept.length) console.log(`  These kept items still have a why for the old answer: ${review.unmoved.kept.join(", ")}.`);
  }
}

/** What an upgrade did, or what stops it. */
const olderTokens = (version) =>
  `! Much of tokens/src differs from the version on record. If an upgrade left it behind, run: open-ds upgrade --from-package ${version || "<the version that made the project>"}`;

/** What an upgrade did in tokens/, and what it left. */
function printTokens(r) {
  if (r.tokenFiles.length) console.log(`Updated ${r.tokenFiles.length} files in tokens/ for the new source. Run: npm run tokens`);
  if (r.edited.length) console.log(`Kept your edits in tokens/src:\n${r.edited.map((e) => `  ${e}`).join("\n")}`);
  if (r.inUse.length)
    console.log(`The new source removes these. They stay in tokens/src because your project still uses them:\n${r.inUse.map((e) => `  ${e}`).join("\n")}`);
}

export function printUpgrade(r) {
  if (r.status === "own") return console.log(`This project has its own scheme (${r.scheme}) in schemes/. There is no shipped source to move.`);
  if (r.status === "current") {
    console.log(`The source is current (${r.to}). Nothing to upgrade.`);
    if (r.olderTokens !== undefined) console.log(olderTokens(r.olderTokens));
    return;
  }
  if (r.status === "tokens") {
    printTokens(r);
    if (!r.tokenFiles.length) console.log("The source is current, and tokens/ needed no change.");
    return;
  }
  console.log(`Source ${r.from} → ${r.to}. Scopes the source changed: ${r.scopes.join(", ") || "none"}.`);
  if (r.migrations.length) console.log(`Migrations run on ${PROJECT_FILES.overlay}: ${r.migrations.join(", ")}.`);
  if (r.carried || r.notCarried.length) console.log(`Carried ${r.carried} differences from scheme.json into ${PROJECT_FILES.overlay}.`);
  for (const n of r.notCarried) console.log(`  not carried: ${n}`);
  for (const k of r.kept) console.log(`  kept yours: ${k}`);
  for (const k of r.taken) console.log(`  took the source: ${k}`);
  if (r.status === "conflicts") {
    for (const c of r.conflicts)
      console.log(`✗ ${c.key}\n    yours:      ${JSON.stringify(c.mine)}\n    old source: ${JSON.stringify(c.old)}\n    new source: ${JSON.stringify(c.new)}`);
    return console.log(
      `${r.conflicts.length} conflicts; nothing written. For each, run again with --keep <id> (yours stays) or --take <id> (the new source's value applies). --keep all and --take all decide every one.`,
    );
  }
  if (r.status === "opt-in")
    return console.log(`This scheme has its own id, so its upgrades are opt in. Nothing written. To take these changes, run: open-ds upgrade --accept`);
  if (r.status === "build-failed") {
    for (const f of [...r.build.problems, ...r.build.results.flatMap((x) => x.findings)].slice(0, 20)) console.log(`✗ ${f}`);
    return console.log(`The upgraded scheme fails its checks; nothing written. Fix ${PROJECT_FILES.overlay} or decide the entries above, then run upgrade again.`);
  }
  console.log(`Wrote ${PROJECT_FILES.overlay}, ${PROJECT_FILES.built} and ${PROJECT_FILES.lock}.`);
  const pages = r.build.written.filter((f) => !f.startsWith("build/") && f !== PROJECT_FILES.lock);
  if (pages.length) console.log(`Wrote ${pages.length} docs and agent files again from the scheme.`);
  if (r.carried) console.log(`scheme.json stays for the files that still read it. Point them at ${PROJECT_FILES.built}, then delete it.`);
  printTokens(r);
  if (r.olderTokens !== undefined) console.log(olderTokens(r.olderTokens));
  for (const w of r.build.warnings) console.log(`! ${w}`);
  printReview(r.build.review);
  console.log(
    r.build.review.open
      ? `${r.build.review.open} review items are open. Edit each in ${PROJECT_FILES.overlay}, or ${KEEP}.`
      : "No review items are open.",
  );
}

function printWhy(node, depth = 0) {
  const lead = depth === 0 ? "" : `${"  ".repeat(depth)}because: `;
  console.log(`${lead}${node.text} ${node.answer}. ${node.why}`);
  for (const b of node.because) printWhy(b, depth + 1);
}

export async function run(argv) {
  const [cmd, ...rest] = argv;
  const json = rest.includes("--json");
  const yes = rest.includes("--yes");
  const withDocs = rest.includes("--docs");
  const args = rest.filter(
    (a) => a !== "--json" && a !== "--yes" && a !== "--docs",
  );
  const out = (data, text) =>
    json ? console.log(JSON.stringify(data, null, 2)) : text();
  try {
    if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") {
      console.log(HELP);
      return 0;
    }
    if (cmd === "mcp") {
      // Loaded on demand: the MCP server imports this module too.
      const { runHttp, runStdio } = await import("./mcp.mjs");
      if (rest.includes("--http")) {
        const port = Number(flag(args, "--port", process.env.PORT ?? "8787"));
        const host = flag(args, "--host", process.env.HOST ?? "127.0.0.1");
        runHttp({ port, host }).once("listening", () =>
          console.error(
            `Open DS MCP server on http://${host}:${port}/mcp (no authentication).`,
          ),
        );
        await new Promise(() => {});
      }
      await runStdio();
      await new Promise(() => {});
    }
    if (cmd === "build" && !args.includes("--out") && isOverlayProject(resolve(flag(args, "--dir", ".")))) {
      // In a project: the source plus overlay.json, checked, into build/scheme.json and open-ds.lock.
      const r = buildProject(resolve(flag(args, "--dir", ".")));
      const findings = [...r.problems, ...r.results.flatMap((x) => x.findings)];
      const blocked = args.includes("--strict") && r.ok && r.review.open > 0;
      out({ ok: r.ok && !blocked, problems: r.problems, results: r.results, review: r.review, written: r.written, warnings: r.warnings, stale: r.stale ?? [] }, () => {
        for (const f of findings.slice(0, 20)) console.log(`✗ ${f}`);
        if (!r.ok) return console.log(`${findings.length} problems; nothing written. Fix ${r.review?.added ? "the files named above" : PROJECT_FILES.overlay}, then run: open-ds build`);
        console.log(`Built ${PROJECT_FILES.built} (${r.scheme.id}) and ${PROJECT_FILES.lock}.`);
        if (r.review.added?.length) console.log(`Added by this scheme:\n${r.review.added.map((a) => `  ${a}`).join("\n")}`);
        const pages = r.written.filter((f) => !f.startsWith("build/") && f !== PROJECT_FILES.lock);
        if (pages.length) console.log(`Wrote ${pages.length} docs and agent files again from the scheme.`);
        for (const w of r.warnings) console.log(`! ${w}`);
        printReview(r.review);
        console.log(
          r.review.open
            ? `${r.review.open} review items are open. Edit each in ${PROJECT_FILES.overlay}, or ${KEEP}.${blocked ? " --strict: exit 1." : ""}`
            : "No review items are open.",
        );
      });
      return r.ok && !blocked ? 0 : 1;
    }
    if (cmd === "export") {
      const { exportPackage } = await import("./package-folder.mjs");
      const outDir = flag(args, "--out");
      if (!outDir) throw new Error("export needs a folder to write: --out <folder>.");
      const [schemeId] = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
      const written = exportPackage({ schemeId, dir: resolve(flag(args, "--dir", ".")), out: resolve(outDir) });
      out({ out: resolve(outDir), files: written }, () =>
        console.log(`Wrote the package folder ${outDir}: ${written.join(", ")}. Make a project from it: open-ds create <dir> --from ${outDir}`),
      );
      return 0;
    }
    if (cmd === "kit") {
      const { writeProjectKit } = await import("./figma-kit.mjs");
      const kit = writeProjectKit(resolve(flag(args, "--dir", ".")), flag(args, "--out", undefined));
      out(kit, () => {
        console.log(`Wrote the Figma kit of ${kit.name}, built from ${kit.id} (sha256 ${kit.hash.slice(0, 12)}): ${kit.variables} variables in ${kit.modes.join(", ")}, ${kit.textStyles} text styles.`);
        console.log(`In Figma: open a new file, then Plugins, Development, Import plugin from manifest: ${join(kit.plugin, "manifest.json")}. Then run "Generate new kit".`);
      });
      return 0;
    }
    if (cmd === "scheme") {
      const [verb, id] = args;
      const from = flag(args, "--from", undefined);
      if (verb !== "new" || !id || id.startsWith("--") || !from)
        throw new Error("Usage: open-ds scheme new <id> --from <scheme> [--overlay <file>] [--dir .]");
      const { newScheme } = await import("./own-scheme.mjs");
      const dir = resolve(flag(args, "--dir", "."));
      const made = newScheme(dir, id, { from, overlayPath: flag(args, "--overlay", undefined) });
      const built = buildProject(dir);
      const findings = [...built.problems, ...built.results.flatMap((x) => x.findings)];
      out({ ...made, ok: built.ok, findings }, () => {
        console.log(`Wrote your scheme ${id} (from ${from}) into schemes/. schemes/README.md says where to edit.`);
        if (made.kept.length) console.log(`These values set by hand stay in overlay.json: ${made.kept.join(", ")}.`);
        for (const f of findings.slice(0, 20)) console.log(`✗ ${f}`);
        console.log(built.ok ? "It builds. Run: npm run tokens" : "It does not build yet. Fix the problems above, then run: open-ds build");
      });
      return built.ok ? 0 : 1;
    }
    if (cmd === "upgrade") {
      const { upgradeProject } = await import("./upgrade.mjs");
      const choices = (name) => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]] : []));
      const keep = new Set(choices("--keep"));
      const take = new Set(choices("--take"));
      const decide = (key) =>
        keep.has(key) ? "keep" : take.has(key) ? "take" : keep.has("all") ? "keep" : take.has("all") ? "take" : undefined;
      const r = upgradeProject(resolve(flag(args, "--dir", ".")), {
        decide,
        accept: args.includes("--accept"),
        fromPackage: flag(args, "--from-package", undefined),
      });
      out(r, () => printUpgrade(r));
      return ["upgraded", "current", "tokens", "own"].includes(r.status) ? 0 : 1;
    }
    if (cmd === "build") {
      const dir = resolve(flag(args, "--out", "build/schemes"));
      const ids = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--out");
      const r = build({ ids, out: dir });
      out(r, () => {
        for (const b of r.built)
          for (const x of b.results)
            console.log(`${x.findings.length ? "✗" : "✓"} ${b.id}: ${x.rule}${x.findings.length ? ` (${x.findings.length})` : ""}`);
        const broken = r.built.flatMap((b) => b.results.flatMap((x) => x.findings));
        for (const f of broken.slice(0, 20)) console.log(`  ${f}`);
        console.log(r.ok ? `Built ${r.built.length} schemes into ${r.out}.` : `${broken.length} rule failures; nothing written.`);
      });
      return r.ok ? 0 : 1;
    }
    if (cmd === "compare") {
      // Loaded on demand: it spawns git and node, which no other command needs.
      const { compareRefs, repoRoot } = await import("./quality/compare.mjs");
      const { paramsFrom } = await import("./quality/params.mjs");
      const paramsFile = flag(args, "--params", null);
      const r = compareRefs({
        repo: repoRoot(process.cwd()),
        base: flag(args, "--base", null),
        candidate: flag(args, "--candidate", null),
        out: flag(args, "--out", "build/quality"),
        writeBenchmark: args.includes("--write-benchmark"),
        css: !args.includes("--no-css"),
        blast: !args.includes("--no-blast"),
        params: paramsFrom(paramsFile ? JSON.parse(readFileSync(resolve(paramsFile), "utf8")) : {}),
        log: (line) => console.error(line),
      });
      out(r.card, () => {
        for (const note of r.card.notes) console.log(`Note: ${note.note}`);
        for (const c of r.card.criteria)
          if (c.gated || c.base !== c.candidate)
            console.log(
              `${!c.gated ? "·" : c.pass ? "✓" : "✗"} ${c.id}: ${c.base ?? "not present"} → ${c.candidate ?? "not present"}` +
                (c.regressions.length ? ` (worse in ${c.regressions.map((p) => `${p.part} ${p.base} → ${p.candidate}`).join(", ")})` : ""),
            );
        console.log(r.card.pass ? "Pass: no gated criterion moved the wrong way." : `Fail: ${r.card.failed.join(", ")}.`);
        console.log(`Wrote ${r.files.md}, ${r.files.pairs} and ${r.files.json}.${r.files.benchmark ? ` Wrote the benchmark to ${r.files.benchmark}.` : ""}`);
      });
      return r.card.pass ? 0 : 1;
    }
    if (cmd === "trace") {
      const [id, token] = args.filter((a) => !a.startsWith("--"));
      if (!id) throw new Error("trace needs a scheme: open-ds trace <scheme> [<token>]. open-ds list shows the schemes.");
      const scheme = loadScheme(id);
      const g = grammar();
      const trace = traceScheme(scheme, g);
      if (token) {
        const t = traceToken(trace, token);
        if (!t) {
          console.error(`${id} has no semantic token ${token}. Run open-ds trace ${id} for the gaps, or open-ds token ${id} <words> to find one.`);
          return 1;
        }
        out(t, () => console.log(traceText(scheme, g, t)));
        return 0;
      }
      if (args.includes("--weak")) {
        const weak = weakReasons(trace);
        out({ scheme: id, total: trace.total, weak }, () => {
          console.log(`${id}: ${trace.total - weak.length} of ${trace.total} semantic values have a reason that explains them.`);
          for (const w of weak) console.log(`  ${w.token}: ${w.problem}${w.why ? `\n      "${w.why}"` : ""}`);
        });
        return weak.length ? 1 : 0;
      }
      const gaps = untraced(trace);
      const r = { scheme: id, total: trace.total, untraced: gaps.map((t) => t.token) };
      out(r, () => {
        console.log(`${id}: ${trace.total - gaps.length} of ${trace.total} semantic values reach a decision.`);
        for (const t of gaps) console.log(`  no decision: ${t.token}`);
        if (!gaps.length) console.log(`Every value is traced. Open one with open-ds trace ${id} <token>.`);
      });
      return gaps.length ? 1 : 0;
    }
    if (cmd === "list") {
      const data = schemeIds().map((id) => {
        const s = loadScheme(id);
        return {
          id,
          name: s.name,
          summary: s.summary,
          brands: Object.keys(s.tokens.brands),
          status: s.status,
        };
      });
      out(data, () =>
        data.forEach((s) => console.log(`${s.id.padEnd(18)} ${s.summary}`)),
      );
      return 0;
    }
    if (cmd === "show") {
      const s = schemeOf(args[0] ?? "");
      out(s, () => {
        console.log(
          `${s.name} (${s.id} ${s.version}, ${s.status})\n${s.summary}\n`,
        );
        console.log(
          `Use when: ${s.ai.use_when}\nAvoid when: ${s.ai.avoid_when}\n`,
        );
        console.log(`Themes: ${s.themes.map((t) => t.id).join(", ")}`);
        console.log(`Voice: ${s.voice.summary.text}`);
        if (s.inventory)
          console.log(
            `Inventory: ${s.inventory.in.length} of ${grammar().catalogue.items.length} components: ${s.inventory.in.map((i) => i.id).join(", ")}`,
          );
        console.log(
          `Scenarios:\n${s.scenarios.map((x) => `  - ${x.text}`).join("\n")}`,
        );
      });
      return 0;
    }
    if (cmd === "why") {
      const [id, target] = args;
      const s = schemeOf(id ?? "");
      if (!target)
        throw new Error(
          "why needs a question id (typography.definition) or a component key (button/primary/background).",
        );
      const answer = why(s, target);
      if (answer) {
        out(answer, () => printWhy(answer));
        return 0;
      }
      const key = keyInfo(id === "." ? s : id, target);
      if (key) {
        out(key, () => {
          console.log(
            `${key.key}: ${key.description}\n  reads ${key.semantic}`,
          );
          for (const [t, v] of Object.entries(key.values))
            console.log(`  ${t}: ${v}`);
        });
        return 0;
      }
      throw new Error(
        `"${target}" is not a question id or a component key in ${s.name}.`,
      );
    }
    if (cmd === "when") {
      const [id, ...words] = args;
      const s = schemeOf(id ?? "");
      const rule = when(s, words.join(" "));
      if (!rule)
        throw new Error(
          `No situation matches "${words.join(" ")}". Situations are listed in schemes/grammar.json.`,
        );
      out(rule, () =>
        console.log(
          `${rule.title}\n  Use: ${rule.use}\n  Not: ${rule.not}\n  Why: ${rule.why}`,
        ),
      );
      return 0;
    }
    // The decision reference: the same data as the docs page and get_decision_reference.
    if (cmd === "decisions") {
      const { decisionReference, decisionText } =
        await import("./decisions.mjs");
      const s = schemeOf(args[0] ?? "");
      const ref = decisionReference(s, grammar());
      const only = args[1] && !args[1].startsWith("--") ? args[1] : null;
      if (
        only &&
        !ref.sections.some((x) => x.questions.some((q) => q.id === only))
      )
        throw new Error(`Unknown question "${only}" in ${s.name}.`);
      const data = only
        ? {
            ...ref,
            sections: ref.sections
              .map((x) => ({
                ...x,
                questions: x.questions.filter((q) => q.id === only),
              }))
              .filter((x) => x.questions.length),
          }
        : ref;
      out(data, () => console.log(decisionText(data)));
      return 0;
    }
    // The Anatomy reference: one engine with the docs page and get_anatomy.
    if (cmd === "anatomy") {
      const { anatomyReference, anatomyText } = await import("./anatomy.mjs");
      const s = schemeOf(args[0] ?? "");
      const comp = args[1];
      const roots = assetRoots();
      const g = grammar(roots);
      if (!comp || !g.catalogue.items.some((i) => i.id === comp))
        throw new Error(`Give a catalogue component: open-ds anatomy ${s.id} <component>.`);
      const ref = anatomyReference(s, g, roots, comp);
      out(ref, () => console.log(anatomyText(ref)));
      return 0;
    }
    // The gap ledger: every place where the decision trace breaks, generated.
    if (cmd === "gaps") {
      const { gapLedger, gapText } = await import("./gaps.mjs");
      const s = schemeOf(args[0] ?? "");
      const only = args[1] && !args[1].startsWith("--") ? args[1] : null;
      const roots = assetRoots();
      const g = grammar(roots);
      if (only && !g.catalogue.items.some((i) => i.id === only))
        throw new Error(`"${only}" is not in the catalogue.`);
      const ledger = gapLedger(s, g, roots, { component: only });
      out(ledger, () => console.log(gapText(ledger)));
      return 0;
    }
    // The spacing a scheme decides: its roles and its component spacing map, with the rule.
    if (cmd === "component-spacing-map" || cmd === "spacing") {
      const { spacingGuide, spacingText } = await import("./spacing-map.mjs");
      const { tokenIndex, aliasChain } = await import("./lands.mjs");
      const s = schemeOf(args[0] ?? "");
      const data = {
        scheme: s.id,
        ...spacingGuide(s, {
          index: tokenIndex(s),
          chain: aliasChain,
          hints: grammar().scopes.find((x) => x.id === "spacing")?.hints ?? [],
        }),
      };
      out(data, () => console.log(spacingText(data)));
      return 0;
    }
    // Which tokens land on each color step, the map the docs and Storybook draw.
    if (cmd === "scales") {
      const { scales } = await import("./scale-map.mjs");
      const [id] = args;
      const data = scales(schemeOf(id ?? ""), {
        hints: grammar().scopes.find((x) => x.id === "color")?.hints ?? [],
        brand: flag(args, "--brand", undefined),
        mode: flag(args, "--mode", "light"),
        hue: flag(args, "--hue", undefined),
      });
      out(data, () => {
        console.log(
          `${data.scheme}, ${data.brand}, ${data.mode}${data.neutral ? `. Neutral: ${data.neutral.gray}` : ""}`,
        );
        for (const h of data.hues) {
          console.log(`\n${h.hue}: ${h.used} of ${h.steps.length} steps used`);
          for (const st of h.steps)
            for (const x of st.tokens)
              console.log(
                `  ${st.step.padEnd(6)} ${st.value}  ${x.token} (${x.lane})${x.via ? ` via ${x.via}` : ""}`,
              );
          for (const x of h.fixed)
            console.log(`  fixed  ${x.value}  ${x.token} (${x.primitive})`);
        }
      });
      return 0;
    }
    if (cmd === "component") {
      const [id, comp] = args;
      const of = id === "." ? schemeOf(id) : (loadScheme(id ?? ""), id);
      const { componentGuide, componentText } = await import("./component.mjs");
      const c = comp && componentGuide(of, comp);
      if (!c)
        throw new Error(
          `component needs a catalogue component id, for example: open-ds component ${id} button.`,
        );
      out(c, () => console.log(componentText(c)));
      return 0;
    }
    if (cmd === "context") {
      // Short Markdown by default; --section for one part, --json for the full answer.
      const brief = await import("./brief.mjs");
      const { context, TASKS } = await import("./context.mjs");
      const g = grammar();
      const project = () => {
        const dir = resolve(flag(args, "--dir", "."));
        const rec = existsSync(join(dir, "open-ds.json"))
          ? JSON.parse(readFileSync(join(dir, "open-ds.json"), "utf8"))
          : null;
        const id = flag(args, "--scheme") ?? rec?.scheme;
        if (!id)
          throw new Error(
            "Run this in a project with open-ds.json, or add --scheme <id>.",
          );
        return { dir, scheme: (!flag(args, "--scheme") && projectScheme(dir)) || loadScheme(id) };
      };
      if (args.includes("--write")) {
        const { dir, scheme } = project();
        const files = brief.writeContext(
          dir,
          scheme,
          g,
          brief.contextComponents(dir),
        );
        out({ files }, () =>
          console.log(`Wrote ${files.length} files to context/.`),
        );
        return 0;
      }
      if (args.includes("--file")) {
        const { dir, scheme } = project();
        const text = brief.briefForFile(
          scheme,
          g,
          brief.contextComponents(dir),
          flag(args, "--file"),
        );
        out({ text }, () => process.stdout.write(text));
        return 0;
      }
      const [id, target] = args.filter(
        (a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"),
      );
      // "." is the project's own scheme; a name is a shipped one.
      const of = id === "." ? schemeOf(id) : (loadScheme(id ?? ""), id);
      const missing = () =>
        new Error(
          `context needs a target: a task (${TASKS.join(", ")}), a component, a component key, a semantic token or a situation id.`,
        );
      if (json) {
        const c = target && context(of, target);
        if (!c) throw missing();
        console.log(JSON.stringify(c, null, 2));
        return 0;
      }
      const text =
        target &&
        brief.brief(of, target, {
          section: flag(args, "--section"),
          page: flag(args, "--page", "1"),
          g,
        });
      if (!text) throw missing();
      process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
      return 0;
    }
    // The tools behind the skills, one engine with the MCP server.
    if (["check", "copy", "change", "token", "token-data", "fit"].includes(cmd)) {
      const tools = await import("./tools.mjs");
      const g = grammar();
      if (cmd === "check") {
        const dir = resolve(
          args[0] && !args[0].startsWith("--") ? args[0] : ".",
        );
        const read = (f) =>
          existsSync(join(dir, f))
            ? JSON.parse(readFileSync(join(dir, f), "utf8"))
            : null;
        const id =
          flag(args, "--scheme") ??
          read("open-ds.json")?.scheme ??
          read(PROJECT_FILES.overlay)?.source?.scheme ??
          read("scheme.json")?.id;
        if (!id)
          throw new Error(
            "check needs a scheme: run it in a project with open-ds.json, or add --scheme <id>.",
          );
        const files = [];
        const walk = (rel) => {
          for (const e of readdirSync(join(dir, rel), {
            withFileTypes: true,
          })) {
            const p = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) {
              if (
                !/^(node_modules|\.git|dist|build|storybook-static|\.next|\.open-ds)$/.test(
                  e.name,
                )
              )
                walk(p);
            } else if (/\.(tsx|jsx|ts|js|css|html|vue|svelte)$/.test(e.name))
              files.push({
                path: p,
                content: readFileSync(join(dir, p), "utf8"),
              });
          }
        };
        walk("");
        // A project with an overlay checks against its built scheme.
        const scheme = (!flag(args, "--scheme") && projectScheme(dir)) || loadScheme(id);
        const result = tools.checkUi(scheme, g, files);
        // context/ must match what the engine prints for this scheme.
        const { contextDrift, contextComponents } = await import("./brief.mjs");
        for (const d of contextDrift(
          dir,
          scheme,
          g,
          contextComponents(dir),
        ))
          result.findings.push({
            file: d.file,
            line: 1,
            rule: "context-drift",
            message: `${d.file} is ${d.problem}: it does not match the scheme.`,
            fix: "Run npx open-ds context --write. Do not edit context/ by hand.",
            see: tools.SEE["context-drift"],
          });
        result.pass = result.findings.length === 0;
        out(result, () => {
          for (const f of result.findings)
            console.log(
              `${f.file}:${f.line}  ${f.rule}  ${f.message}\n    fix: ${f.fix}${f.see ? `\n    see: ${f.see}` : ""}`,
            );
          console.log(
            result.pass
              ? `Clean: ${files.length} files follow ${id}.`
              : `${result.findings.length} findings in ${files.length} files.`,
          );
        });
        return result.pass ? 0 : 1;
      }
      if (cmd === "copy") {
        const [id, kind, ...text] = args;
        const result = tools.checkCopy(schemeOf(id ?? ""), g, {
          kind,
          text: text.join(" "),
        });
        out(result, () => {
          for (const f of result.findings)
            console.log(`${f.rule}: ${f.message}`);
          if (result.rule)
            console.log(
              `Rule for ${result.situation}: use ${result.rule.use}. Not: ${result.rule.not}.${result.rule.example ? ` Example: "${result.rule.example}"` : ""}`,
            );
          console.log(
            result.pass
              ? "Passes the voice."
              : `${result.findings.length} findings.`,
          );
        });
        return result.pass ? 0 : 1;
      }
      if (cmd === "change") {
        const [id, ...more] = args;
        const s = schemeOf(id ?? "");
        const token = flag(more, "--token");
        const change = token
          ? { token, value: more[more.indexOf("--token") + 2] }
          : { question: more[0], option: more[1] };
        if (token ? !change.value : !change.question || !change.option)
          throw new Error(
            "change needs <question-id> <option>, or --token <path> <value>.",
          );
        const plan = tools.planChange(s, g, change);
        // In a project the values come from the source and the overlay, not from the built scheme.
        if (id === "." && plan.kind === "answer") plan.values = projectValues(process.cwd(), change);
        out(plan, () => {
          console.log(
            plan.kind === "answer"
              ? `${plan.text} ${plan.from?.label} → ${plan.to.label}`
              : `${plan.token}: ${plan.from} → ${plan.to}`,
          );
          if (plan.values?.length) {
            console.log(`In a project, this answer moves ${plan.values.length} values:`);
            printValues(plan.values);
          }
          for (const e of plan.edits) console.log(`  - ${e}`);
          if (plan.kind === "token")
            console.log(
              plan.pass
                ? "Every color pair keeps its contrast."
                : "Some color pairs would fail.",
            );
        });
        return 0;
      }
      if (cmd === "token-data") {
        const { tokenEntry } = await import("./token-data.mjs");
        const [id, token] = args;
        if (!id || !token || token.startsWith("--"))
          throw new Error("token-data needs a scheme and a token: open-ds token-data <scheme> <token>.");
        const found = tokenEntry({
          scheme: schemeOf(id),
          grammar: g,
          token,
          brand: flag(args, "--brand"),
          mode: flag(args, "--mode"),
        });
        out(found, () => {
          const { entry } = found;
          console.log(`${entry.id}${entry.resolves ? `  resolves to ${entry.resolves.name} (${entry.resolves.value})` : ""}`);
          console.log(`Chain: ${entry.chain.hops.join(" → ")} = ${entry.chain.value}`);
          if (entry.rule) console.log(`Rule: ${entry.rule.says} (${entry.rule.holds ? "holds" : "does not hold"})`);
          for (const c of entry.checks)
            console.log(`Check ${c.connection}: ${c.says} (${c.holds ? "holds" : "does not hold"}${c.waits ? `, waits for ${c.waits.for}` : ""})`);
          if (entry.wait)
            console.log(`Wait for ${entry.wait.for}: ${entry.wait.approved ? `approved by ${entry.wait.approved_by}` : "not approved"}.`);
          if (entry.floor) console.log(`Floor: ${entry.floor}:1`);
          for (const a of Object.values(found.answers)) console.log(`Answer ${a.id}: ${a.answer}${a.why ? ` — ${a.why}` : ""}`);
        });
        return 0;
      }
      if (cmd === "token") {
        const [id, ...q] = args;
        const found = tools.findToken(schemeOf(id ?? ""), g, q.join(" "));
        out(found, () => {
          for (const r of found.results)
            console.log(`${r.token}  (${r.kind}) ${r.intent}`);
          if (found.situation)
            console.log(
              `Situation ${found.situation.id}: use ${found.situation.use}. Not: ${found.situation.not}.`,
            );
        });
        return 0;
      }
      if (cmd === "fit") {
        const ranked = tools.fitScheme(
          schemeIds().map((x) => loadScheme(x)),
          args.join(" "),
        );
        out(ranked, () =>
          ranked.forEach((r) =>
            console.log(
              `${String(r.score).padStart(3)}  ${r.scheme.padEnd(18)} matched: ${r.matched.join(", ") || "-"}${r.against.length ? `; against: ${r.against.join(", ")}` : ""}`,
            ),
          ),
        );
        return 0;
      }
    }
    if (cmd === "create") {
      if (!args[0] || args[0].startsWith("--"))
        throw new Error(
          "create needs a folder: open-ds create <dir> --scheme <id>.",
        );
      const scheme = flag(args, "--scheme");
      const from = flag(args, "--from");
      if (!scheme && !from)
        throw new Error(
          'create needs a scheme: --scheme <id>, or a package folder: --from <folder>. Run "open-ds list" to see the schemes.',
        );
      if (scheme && from) throw new Error("create takes --scheme or --from, not both.");
      const dir = resolve(args[0]);
      const options = { brand: flag(args, "--brand"), openDs: flag(args, "--open-ds"), overwrite: yes };
      const record = from ? createFromFolder(resolve(from), dir, options) : createProject(scheme, dir, options);
      out(record, () => {
        console.log(
          `Created the ${record.scheme} design system in ${dir}: ${record.files.length} files.`,
        );
        console.log(
          `Next:\n  cd ${args[0]}\n  npm install\n  npm run storybook   # components\n  npm run docs        # docs`,
        );
      });
      return 0;
    }
    if (cmd === "init") {
      if (!args[0])
        throw new Error('init needs a scheme. Run "open-ds list" to see them.');
      const dir = resolve(flag(args, "--dir", "."));
      const record = deploy(args[0], dir, {
        brand: flag(args, "--brand"),
        overwrite: yes,
        docs: withDocs,
      });
      out(record, () => {
        console.log(
          `Deployed ${record.scheme}${record.brand ? ` (${record.brand})` : ""} into ${dir}.`,
        );
        console.log(
          `Wrote ${Object.keys(record.files).length} files: tokens, ${record.components.length} components, AGENTS.md and the agent skill${withDocs ? ", and the docs pages in docs/" : ""}.`,
        );
        console.log(
          `Next: install the component packages: npm install ${record.dependencies.join(" ")}`,
        );
        console.log(`Then import src/styles/open-ds.css after Tailwind.`);
      });
      return 0;
    }
    if (cmd === "add") {
      const dir = resolve(flag(args, "--dir", "."));
      const record = addComponent(args[0] ?? "", dir);
      out(record, () => {
        console.log(`Added ${record.added.components.join(", ")} to ${dir}.`);
        if (record.added.packages.length)
          console.log(`Next: npm install ${record.added.packages.join(" ")}`);
      });
      return 0;
    }
    throw new Error(`Unknown command "${cmd}". Run "open-ds help".`);
  } catch (error) {
    if (json) console.log(JSON.stringify({ error: error.message }));
    else console.error(error.message);
    return 1;
  }
}
