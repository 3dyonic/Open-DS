// Writes a full design system project for one scheme: its own Style Dictionary token build,
// the components, Storybook, Docusaurus docs, the answer map, the agent files and CI.
// The project depends on the open-ds package for why, when and add.

import { themeName } from "./tokens.mjs";
import { withGuidance } from "./guidance.mjs";
import { tokenReadmes } from "./readmes.mjs";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { agentsMd, skillSection } from "./agents.mjs";
import { booklets } from "./brief.mjs";
import { baseCss, componentsFor, packagesFor, withImports } from "./components.mjs";
import { compositeComponents, compositePackages, docSiteFiles } from "./doc-site.mjs";
import { docsLlms, docsPages } from "./docs.mjs";
import { emptyOverlay } from "./overlay.mjs";
import { schemeValidator } from "./build.mjs";
import { packageSource, readPackageFolder } from "./package-folder.mjs";
import { buildProject, joinProject, overlayValidator, PROJECT_FILES } from "./project.mjs";
import { assetRoots, focusedSkills, grammar, loadScheme, storedScheme } from "./schemes.mjs";

const VERSION = JSON.parse(
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"),
    "utf8",
  ),
).version;

const DEV_DEPENDENCIES = {
  "@docusaurus/core": "^3.10.2",
  "@docusaurus/faster": "^3.10.2",
  "@docusaurus/preset-classic": "^3.10.2",
  "@docusaurus/types": "^3.10.2",
  "@mdx-js/react": "^3.1.0",
  "@storybook/addon-docs": "^10.6.5",
  "@storybook/react-vite": "^10.6.5",
  "@tailwindcss/postcss": "^4.3.3",
  "@tailwindcss/vite": "^4.3.3",
  "@types/react": "^19.1.13",
  "@types/react-dom": "^19.1.9",
  "@vitejs/plugin-react": "^6.1.2",
  "prism-react-renderer": "^2.4.1",
  storybook: "^10.6.5",
  "style-dictionary": "^5.7.1",
  tailwindcss: "^4.3.3",
  typescript: "^5.9.2",
  "unist-util-visit": "^5.0.0",
  vite: "^8.3.5",
};

const json = (data) => JSON.stringify(data, null, 2) + "\n";

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );

function readme(scheme, name, brands) {
  return [
    `# ${name}`,
    "",
    `A design system built from the Open DS scheme **${scheme.name}** (${scheme.id} ${scheme.version}). ${scheme.summary}`,
    "",
    "## Run it",
    "",
    "```bash",
    "npm install",
    "npm run storybook   # the components, at http://127.0.0.1:6006",
    "npm run docs        # the docs, at http://localhost:3000",
    "```",
    "",
    "`npm run build` builds the tokens, type-checks the components and builds Storybook and the docs.",
    "",
    "## What is here",
    "",
    "| Folder | What it holds |",
    "| --- | --- |",
    "| `tokens/src/` | The DTCG token source, one file per group: `primitive/` (steps only: color by hue with light and dark ramps; space, size, radius, font, shadow, motion), `theme/` (each brand's decisions per mode, on the semantic paths, with a base `@` per concept), `semantic/`, `component/` and content. Each folder has a README. Only semantic and component keys ship as CSS variables. |",
    "| `tokens/build.mjs` | The Style Dictionary build. `npm run tokens` writes CSS, the shadcn and Tailwind theme and JSON to `build/`. |",
    "| `src/components/ui/` | The components. Each reads only component keys such as `--button-primary-background`. |",
    "| `src/styles/index.css` | Tailwind, the built tokens, the theme and the base styles. |",
    "| `stories/` | Storybook stories, with the usage rules next to each component. |",
    "| `docs/` | The Docusaurus docs: reasons, voice, foundations, components, themes. |",
    "| `overlay.json` | Your changes to the source scheme: answers, picks, usage rules and tokens, each with a why and a because. Edit it, then run `npm run tokens`. Its values win over `tokens/src/`. |",
    "| `build/scheme.json` | The answer map that the build joins from the source and your overlay: every decision with why and because, every usage rule, the voice. Do not edit it. |",
    "| `open-ds.lock` | The versions and hashes the scheme was built from. `npx open-ds upgrade` moves it to a new source. |",
    "| `AGENTS.md`, `context/`, `.claude/skills/` | What a coding agent reads before it writes UI. AGENTS.md holds the rules that always apply; `context/` holds one short booklet per component, color and task, and a router (`index.json`) that says what to load for a file. |",
    "",
    `Themes: ${scheme.themes.map((t) => t.id).join(", ")}.${brands.length > 1 ? ` Set \`data-brand\` on \`<html>\` to pick a brand.` : ""} Add the class \`dark\` for dark mode.`,
    "",
    "## Ask why",
    "",
    "```bash",
    "npm run why -- typography.definition",
    "npm run when -- destructive action",
    "```",
    "",
    "## Change the scheme",
    "",
    "Write each change in `overlay.json`, with a why and a because, then run `npm run tokens`: it builds the scheme and lays the changed values over `tokens/src/` in the CSS. A changed answer moves no value: the build lists the rules, variants and picks that cite it. Edit each one in the overlay, or add its id to `reviewed`. `npx open-ds build --strict` fails while any item is open.",
    "",
    "## Built on open source",
    "",
    "This design system is built on open-source projects, used as their authors intend and under their own licences:",
    "[shadcn/ui](https://ui.shadcn.com) (the component patterns), [Radix UI](https://www.radix-ui.com) (accessible primitives),",
    "[Tailwind CSS](https://tailwindcss.com), [Style Dictionary](https://styledictionary.com) (the token build),",
    "[Storybook](https://storybook.js.org), [Docusaurus](https://docusaurus.io), [TanStack Table](https://tanstack.com/table)",
    "and [Lucide](https://lucide.dev) icons. Each package's licence is in `node_modules`.",
    "",
  ].join("\n");
}

/**
 * The scheme a source and an overlay make, checked, before create writes anything. expectHash is the
 * built file's hash a package folder recorded; a different result fails.
 */
function joinedScheme(source, overlay, g, roots, expectHash) {
  const r = joinProject({
    source,
    overlay,
    g,
    stored: storedScheme(source.id, roots),
    validate: schemeValidator(roots),
    validateOverlay: overlayValidator(roots),
  });
  if (!r.ok)
    throw new Error(
      `The ${source.id} scheme with this overlay fails its checks: ${[...r.problems, ...r.results.flatMap((x) => x.findings)].slice(0, 5).join("; ")}`,
    );
  if (expectHash && r.hash !== expectHash)
    throw new Error(
      `The overlay joins to another scheme than the folder's ${PROJECT_FILES.built}. Export the folder again with this open-ds.`,
    );
  return r.scheme;
}

/**
 * Writes a design system project for a scheme into dir. Returns what it wrote. overlay is the user's
 * layer on the source (an empty overlay by default); every generated file comes from the joined scheme.
 */
export function createProject(
  schemeId,
  dir,
  {
    brand,
    openDs = `^${VERSION}`,
    overwrite = false,
    roots = assetRoots(),
    overlay,
    expectHash,
  } = {},
) {
  const source = loadScheme(schemeId, roots);
  const g = grammar(roots);
  const layer = overlay ?? emptyOverlay(source);
  const scheme = overlay ? joinedScheme(source, layer, g, roots, expectHash) : source;
  const brands = Object.keys(scheme.tokens.brands);
  if (brand && !brands.includes(brand))
    throw new Error(
      `${scheme.name} has no brand "${brand}". Brands: ${brands.join(", ")}.`,
    );
  if (!existsSync(join(roots.tokens, schemeId, "tokens.css")))
    throw new Error(
      `Tokens for ${schemeId} are not built. Run: pnpm --dir tokens build`,
    );
  // A fresh git folder, a vendored package and npm's leftovers do not count as content.
  const SETUP = new Set([
    ".git",
    ".DS_Store",
    "vendor",
    "node_modules",
    "package-lock.json",
  ]);
  const taken = existsSync(dir)
    ? readdirSync(dir).filter((f) => !SETUP.has(f))
    : [];
  if (taken.length && !overwrite) {
    throw new Error(
      `${dir} is not empty (${taken.slice(0, 5).join(", ")}). Run create again with --yes to write into it.`,
    );
  }
  const name = basename(dir);
  const files = [];
  const write = (rel, text) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
    files.push(rel);
  };

  // The fixed parts: token build, Storybook, Docusaurus config, CI. "gitignore" becomes .gitignore,
  // because npm drops .gitignore files from packages.
  const template = join(roots.templates, "project");
  for (const path of walk(template)) {
    const rel = relative(template, path);
    write(rel === "gitignore" ? ".gitignore" : rel, readFileSync(path, "utf8"));
  }

  // The token source, as DTCG files the team owns and edits: one file per group, in folders.
  // Semantic descriptions come from the grammar's guidance, written once for every scheme.
  // The values are the source's: what the overlay changes is laid over them by tokens/build.mjs,
  // so removing an overlay entry brings the source's value back.
  const t = withGuidance(source, g).tokens;
  const groups = (tree) =>
    Object.entries(tree).filter(([k]) => !k.startsWith("$"));
  // Primitives: color/<hue>, font/<part>, motion/<duration|easing>, and one file for each other group.
  for (const [group, node] of groups(t.primitive)) {
    if (group === "color" || group === "font")
      for (const [part, sub] of groups(node))
        write(
          `tokens/src/primitive/${group}/${part}.tokens.json`,
          json({ [group]: { [part]: sub } }),
        );
    else if (group === "duration" || group === "easing")
      write(
        `tokens/src/primitive/motion/${group}.tokens.json`,
        json({ [group]: node }),
      );
    else
      write(
        `tokens/src/primitive/${group}.tokens.json`,
        json({ [group]: node }),
      );
  }
  // Themes: one file per brand, with its base, light and dark picks.
  for (const b of brands)
    write(
      `tokens/src/theme/${b}.tokens.json`,
      json({ [themeName(scheme.id, b)]: { theme: t.brands[b].theme } }),
    );
  // Semantics and component keys: one file per group.
  for (const [group, node] of groups(t.semantic))
    write(`tokens/src/semantic/${group}.tokens.json`, json({ [group]: node }));
  for (const [group, node] of groups(t.component))
    write(`tokens/src/component/${group}.tokens.json`, json({ [group]: node }));
  if (t.content)
    write("tokens/src/content.tokens.json", json({ content: t.content }));
  // Every folder says what it holds and its rules, for people and agents.
  for (const [dir, text] of Object.entries(tokenReadmes(scheme)))
    write(`tokens/src/${dir}README.md`, text);
  // The default brand goes first, so it is the one on :root.
  const order = brand ? [brand, ...brands.filter((b) => b !== brand)] : brands;
  write(
    "tokens/themes.json",
    json({
      description:
        "The brands and themes tokens/build.mjs builds. The first brand is the default, on :root. theme is the name its theme tokens carry: --<theme>-theme-light-<key>.",
      name: scheme.name,
      brands: order.map((b) => ({
        id: b,
        label: t.brands[b].label ?? b,
        theme: themeName(scheme.id, b),
      })),
      themes: order.flatMap((b) => scheme.themes.filter((x) => x.brand === b)),
    }),
  );

  // The scheme's inventory, plus the components those import, and their styles.
  const components = componentsFor(scheme, roots);
  // The docs' composites draw with ui components the scheme may leave out. Those are written
  // for the docs too, and the index exports only the scheme's own.
  const written = withImports(
    [...new Set([...components, ...compositeComponents(roots)])],
    roots,
  );
  for (const c of written) {
    write(
      `src/components/ui/${c}.tsx`,
      readFileSync(join(roots.ui, "components", `${c}.tsx`), "utf8").replaceAll(
        `from "../lib/`,
        `from "../../lib/`,
      ),
    );
  }
  for (const lib of readdirSync(join(roots.ui, "lib")))
    write(`src/lib/${lib}`, readFileSync(join(roots.ui, "lib", lib), "utf8"));
  write(
    "src/styles/base.css",
    baseCss(roots.ui),
  );
  write(
    "src/index.ts",
    `// ${scheme.name} components. Import "./styles/index.css" once in an app.\n` +
      components
        .map((c) => `export * from "./components/ui/${c}";`)
        .join("\n") +
      "\n",
  );

  // Storybook stories, with this scheme's usage rules.
  // A story is copied only when everything it imports from the components is installed here.
  const exported = new Set(
    components.flatMap((c) => {
      const src = readFileSync(
        join(roots.ui, "components", `${c}.tsx`),
        "utf8",
      );
      const names = [
        ...src.matchAll(
          /^export (?:function|const|interface|type) ([A-Za-z]+)/gm,
        ),
      ].map((m) => m[1]);
      for (const m of src.matchAll(/^export \{([^}]+)\}/gm))
        names.push(
          ...m[1]
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean),
        );
      return names;
    }),
  );
  const storyFits = (text) => {
    const m = text.match(/import \{([^}]+)\} from "@open-ds\/ui"/);
    return (
      !m ||
      m[1]
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)
        .every((n) => exported.has(n))
    );
  };
  for (const f of readdirSync(roots.stories).filter(
    (x) =>
      x.endsWith(".stories.tsx") &&
      storyFits(readFileSync(join(roots.stories, x), "utf8")),
  )) {
    write(
      `stories/${f}`,
      readFileSync(join(roots.stories, f), "utf8")
        .replaceAll(`from "@open-ds/ui"`, `from "../src"`)
        .replaceAll(`from "../src/usage"`, `from "./usage"`)
        .replaceAll(`from "../src/samples"`, `from "./samples"`)
        .replaceAll(`from "../src/docs-blocks"`, `from "./docs-blocks"`),
    );
  }

  // The guide: the Introduction and Foundations pages and the docs-page blocks. They read this
  // project's build/scheme.json through stories/guide/guide-data.ts, which comes from the project template.
  const guideDir = join(roots.stories, "guide");
  if (existsSync(guideDir))
    for (const f of readdirSync(guideDir).filter(
      (x) => x.endsWith(".stories.tsx") || x === "guide.tsx",
    ))
      write(
        `stories/guide/${f}`,
        readFileSync(join(guideDir, f), "utf8").replaceAll(
          `from "../../../cli/src/scale-map.mjs"`,
          `from "./scale-map.mjs"`,
        ),
      );
  // The scale map the guide reads: the same file the docs, the CLI and the MCP use.
  for (const f of ["scale-map.mjs", "scale-map.d.mts"])
    write(
      `stories/guide/${f}`,
      readFileSync(
        join(dirname(fileURLToPath(import.meta.url)), "..", "src", f),
        "utf8",
      ),
    );

  // The scheme as layers: the overlay the user edits. The build joins it with the source and writes
  // build/scheme.json, the file every reader reads, and the lockfile.
  write(PROJECT_FILES.overlay, json(layer));
  const built = buildProject(dir, { roots, raised: [], newSource: true });
  if (!built.ok)
    throw new Error(
      `The ${scheme.id} scheme fails its checks: ${[...built.problems, ...built.results.flatMap((r) => r.findings)].slice(0, 5).join("; ")}`,
    );
  files.push(...built.written);
  // The situations the usage rules name.
  write(
    ".open-ds/grammar.json",
    json({
      situations: g.situations,
      catalogue: g.catalogue,
      component_keys: g.component_keys,
    }),
  );
  write(
    ".open-ds/situations.json",
    json(
      g.situations.map((s) => ({
        id: s.id,
        title: s.title,
        description: s.description,
      })),
    ),
  );

  // The docs pages, and the composites their directives name.
  for (const [rel, text] of Object.entries(
    docSiteFiles(roots, {
      components: withImports(compositeComponents(roots), roots),
    }),
  ))
    write(`docs/src/${rel}`, text);
  const pages = docsPages(scheme, g, roots, { tokensId: source.id });
  for (const [rel, text] of Object.entries(pages))
    write(`docs/docs/${rel}`, text);
  write("docs/static/llms.txt", docsLlms(scheme, pages));

  // The agent files.
  const defaultBrand = brands.length > 1 ? order[0] : null;
  write(
    "AGENTS.md",
    agentsMd(scheme, g, { brand: defaultBrand, components, project: true }),
  );
  // The booklets and the router: the context engine's short answers, as files.
  for (const [rel, text] of Object.entries(
    booklets(scheme, g, components, roots),
  ))
    write(`context/${rel}`, text);
  write(
    ".claude/skills/open-ds/SKILL.md",
    readFileSync(join(roots.skills, "open-ds", "SKILL.md"), "utf8") +
      skillSection(scheme, { project: true }),
  );
  for (const skill of focusedSkills(roots))
    write(
      `.claude/skills/${skill}/SKILL.md`,
      readFileSync(join(roots.skills, skill, "SKILL.md"), "utf8"),
    );

  write(
    "package.json",
    json({
      name,
      version: "0.1.0",
      private: true,
      description: `${scheme.name}: a design system built from the Open DS scheme ${scheme.id}.`,
      main: "src/index.ts",
      scripts: {
        // The joined scheme first: Storybook, the docs and the agent files read build/scheme.json.
        tokens: "open-ds build && node tokens/build.mjs",
        typecheck: "npm run tokens && tsc --noEmit",
        storybook: "npm run tokens && storybook dev -p 6006",
        "build-storybook":
          "npm run tokens && storybook build -o storybook-static --quiet",
        docs: "npm run tokens && docusaurus start docs",
        "build-docs": "npm run tokens && docusaurus build docs",
        build:
          "npm run typecheck && npm run build-storybook && npm run build-docs",
        why: "open-ds why .",
        when: "open-ds when .",
      },
      dependencies: {
        react: "^19.1.1",
        "react-dom": "^19.1.1",
        ...packagesFor(written, roots),
        ...compositePackages(roots),
      },
      devDependencies: { "open-ds": openDs, ...DEV_DEPENDENCIES },
      // Docusaurus's dev server pulls sockjs, whose latest release still asks for uuid@8, so every
      // install warned that uuid@8 is deprecated. uuid@11 keeps the require('uuid').v4 that sockjs
      // uses, and installs with no warning.
      overrides: { sockjs: { uuid: "^11.1.0" } },
    }),
  );
  write("README.md", readme(scheme, name, brands));

  const record = {
    $comment:
      "Written by open-ds create. The scheme this design system was built from.",
    kind: "project",
    scheme: scheme.id,
    version: scheme.version,
    brand: defaultBrand,
    components,
    files: files.sort(),
  };
  writeFileSync(join(dir, "open-ds.json"), json(record));
  return record;
}

/**
 * Writes a design system project from a package folder (the folder open-ds export writes). The folder's
 * lockfile hashes are checked first, and its source must be the installed one. Returns what it wrote.
 */
export function createFromFolder(folder, dir, options = {}) {
  const roots = options.roots ?? assetRoots();
  const pkg = readPackageFolder(folder);
  const source = packageSource(pkg, roots);
  return createProject(source.id, dir, { ...options, roots, overlay: pkg.overlay, expectHash: pkg.lock.built.sha256 });
}
