// A project's tokens/src: the DTCG files create writes from the source scheme, one per group, and the
// three-way merge open-ds upgrade runs on them. A value nobody edited takes the new source's value; an
// edit stays and is named.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { withGuidance } from "./guidance.mjs";
import { themeName } from "./tokens.mjs";

const groups = (tree) => Object.entries(tree ?? {}).filter(([k]) => !k.startsWith("$"));

/** Every token file of tokens/src as { path in the project: data }. nameOf(brand) names its theme tokens. */
export function tokenSourceFiles(source, g, nameOf = (brand) => themeName(source.id, brand)) {
  const t = withGuidance(source, g).tokens;
  const files = {};
  const put = (rel, data) => (files[`tokens/src/${rel}.tokens.json`] = data);
  // Primitives: color/<hue>, font/<part>, motion/<duration|easing>, and one file for each other group.
  for (const [group, node] of groups(t.primitive)) {
    if (group === "color" || group === "font")
      for (const [part, sub] of groups(node)) put(`primitive/${group}/${part}`, { [group]: { [part]: sub } });
    else if (group === "duration" || group === "easing") put(`primitive/motion/${group}`, { [group]: node });
    else put(`primitive/${group}`, { [group]: node });
  }
  // Themes: one file per brand, with its base, light and dark picks.
  for (const b of Object.keys(t.brands)) put(`theme/${b}`, { [nameOf(b)]: { theme: t.brands[b].theme } });
  // Semantics and component keys: one file per group.
  for (const [group, node] of groups(t.semantic)) put(`semantic/${group}`, { [group]: node });
  for (const [group, node] of groups(t.component)) put(`component/${group}`, { [group]: node });
  if (t.content) put("content", { content: t.content });
  return files;
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const canonical = (v) =>
  JSON.stringify(v, (_, x) => (isObject(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const same = (a, b) => canonical(a) === canonical(b);
const isToken = (v) => isObject(v) && "$value" in v;
const holdsTokens = (v) => isObject(v) && ("$value" in v || Object.values(v).some(holdsTokens));

/**
 * The three-way merge of one node: what the old source wrote, what the project holds now and what the
 * new source writes. edited collects the path of each token the person's edit decided.
 */
export function mergeSource(old, mine, next, path = [], edited = []) {
  if (same(mine, old) || same(mine, next)) return next;
  // A token the release split into a group keeps the edit on the group's @, and the reverse.
  if (isToken(mine) && isObject(next) && !isToken(next))
    return isToken(next["@"]) ? { ...next, "@": mergeSource(old, mine, next["@"], [...path, "@"], edited) } : stays(mine, old, path, edited);
  if (isToken(next) && isObject(mine) && !isToken(mine) && isToken(mine["@"])) return mergeSource(old?.["@"], mine["@"], next, path, edited);
  const leaf = path.at(-1) === "$value";
  // A group the release removed is walked too: only what someone edited in it stays.
  const removed = next === undefined && isObject(old) && isObject(mine) && !("$value" in mine);
  if (!leaf && isObject(mine) && (isObject(next) || removed)) {
    const out = {};
    for (const key of new Set([...Object.keys(mine), ...Object.keys(next ?? {})])) {
      const value = mergeSource(old?.[key], mine[key], next?.[key], [...path, key], edited);
      if (value !== undefined) out[key] = value;
    }
    return removed && !holdsTokens(out) ? undefined : out;
  }
  return stays(mine, old, path, edited);
}

/**
 * The person's side stays. An edit to a token's value, type or extensions, and a token added or removed by
 * hand, are worth naming; a changed description is not.
 */
function stays(mine, old, path, edited) {
  const field = path.findIndex((k) => k === "$value" || k === "$type" || k === "$extensions");
  const name = field >= 0 ? path.slice(0, field).join(".") : holdsTokens(mine) || holdsTokens(old) ? path.join(".") : null;
  if (name !== null && !edited.includes(name)) edited.push(name);
  return mine;
}

const read = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${error.message}. Fix the file, then run: open-ds upgrade`);
  }
};

const THEMES = "tokens/themes.json";
const readThemes = (dir) => (existsSync(join(dir, THEMES)) ? read(join(dir, THEMES)) : null);

/**
 * How the project names each brand's theme tokens: as tokens/themes.json records it. A project renamed
 * after create keeps its first name there, and a new brand takes the scheme's id.
 */
export function themeNames(dir, id) {
  const listed = readThemes(dir)?.brands ?? [];
  return (brand) => listed.find((b) => b.id === brand)?.theme ?? themeName(id, brand);
}

/** tokens/themes.json with the brands the release added, and without those whose theme file goes. */
function planThemes(dir, { oldSource, newSource, writes, nameOf }) {
  const themes = readThemes(dir);
  if (!themes) return {};
  const gone = new Set(Object.keys(oldSource.tokens.brands).filter((b) => writes[`tokens/src/theme/${b}.tokens.json`] === null));
  const added = Object.keys(newSource.tokens.brands).filter(
    (b) => !oldSource.tokens.brands[b] && !themes.brands.some((x) => x.id === b),
  );
  if (!gone.size && !added.length) return {};
  const next = {
    ...themes,
    brands: [
      ...themes.brands.filter((b) => !gone.has(b.id)),
      ...added.map((b) => ({ id: b, label: newSource.tokens.brands[b].label ?? b, theme: nameOf(b) })),
    ],
    themes: [...themes.themes.filter((t) => !gone.has(t.brand)), ...newSource.themes.filter((t) => added.includes(t.brand))],
  };
  return { [THEMES]: `${JSON.stringify(next, null, 2)}\n` };
}

// The project files that can read a CSS variable. Docs pages and agent files only describe it.
const CODE = /\.(css|scss|less|js|jsx|ts|tsx|mjs|cjs|vue|svelte|astro|html)$/;
const NOT_CODE = new Set(["node_modules", ".git", ".docusaurus", ".next"]);
// Output folders, at the project's root and in docs/. A folder of the same name deeper in the code is code.
const OUTPUT = /^(docs[\\/])?(build|dist|storybook-static)$/;

function codeFiles(dir, at = dir) {
  return readdirSync(at, { withFileTypes: true }).flatMap((e) => {
    const file = join(at, e.name);
    if (e.isDirectory()) return NOT_CODE.has(e.name) || OUTPUT.test(relative(dir, file)) ? [] : codeFiles(dir, file);
    return e.isFile() && CODE.test(e.name) ? [relative(dir, file)] : [];
  });
}

/** Says whether the project's code reads the CSS variable a token ships as, by name or through a utility class. */
function codeReader(dir) {
  const names = new Set();
  const patterns = new Set();
  let text = "";
  for (const rel of codeFiles(dir)) {
    const code = readFileSync(join(dir, rel), "utf8");
    text += `\n${code}`;
    // "--name:" sets a variable. Any other "--name" reads it.
    for (const [, name, sets] of code.matchAll(/--([\w-]+)(?![\w-]|\$\{)(\s*:)?/g)) if (!sets) names.add(name);
    // var(--type-${role}-font-size) reads every variable that starts and ends so.
    for (const [, start, end] of code.matchAll(/var\(\s*--([\w-]+-)\$\{[^}]*\}([\w-]*)/g)) patterns.add(`${start}\n${end}`);
    // The token build names the variables it maps without the dashes.
    if (rel === join("tokens", "build.mjs")) for (const [, name] of code.matchAll(/"([a-z][\w-]*)"/g)) names.add(name);
  }
  const SPACING =
    "(?:p[xytrblse]?|m[xytrblse]?|scroll-[mp][xytrblse]?|gap(?:-[xy])?|space-[xy]|(?:min-|max-)?[wh]|size|basis|indent|top|right|bottom|left|start|end|inset(?:-[xy])?|translate-[xy])";
  const utility = (parts) => {
    const last = parts.at(-1);
    if (parts[0] === "space") return `${SPACING}-${last.replace(/-x$/, "")}`;
    if (parts[0] === "component-spacing-map") return `${SPACING}-map-${last}`;
    return parts[0] === "layer" ? `z-${last}` : null;
  };
  return (parts) => {
    const name = cssName(parts);
    const fits = (pattern) => {
      const [start, end] = pattern.split("\n");
      return name.startsWith(start) && name.endsWith(end) && name.length > start.length + end.length;
    };
    if (names.has(name) || [...patterns].some(fits)) return true;
    const used = utility(parts);
    return used !== null && new RegExp(`(?<![\\w-])-?${used}(?![\\w-])`).test(text);
  };
}

const cssName = (parts) => parts.filter((p) => p !== "@").join("-");

/** Every token of a tree as [path parts, token]. */
const tokensIn = (node, path = []) =>
  !isObject(node)
    ? []
    : "$value" in node
      ? [[path, node]]
      : Object.entries(node).flatMap(([k, v]) => (k.startsWith("$") ? [] : tokensIn(v, [...path, k])));

const refsIn = (value) => [...JSON.stringify(value ?? null).matchAll(/\{([^{}"]+)\}/g)].map((m) => m[1]);
const kindOf = (rel) => rel.split("/")[2];
/** How another token points at this one: a theme file's {<name>.theme.<mode>.<path>} is {theme.<path>}. */
const refName = (rel, path) => (kindOf(rel) === "theme" ? `theme.${path.slice(3).join(".")}` : path.join("."));

/** Put a token into a tree, with the $type and $description of the groups it comes from. False when the place is taken. */
function putToken(tree, path, from) {
  let node = tree;
  let source = from;
  for (const key of path.slice(0, -1)) {
    source = source[key];
    node[key] ??= Object.fromEntries(Object.entries(source).filter(([k]) => k.startsWith("$")));
    node = node[key];
    if ("$value" in node) return false;
  }
  if (node[path.at(-1)] !== undefined) return false;
  node[path.at(-1)] = source[path.at(-1)];
  return true;
}

/** The tree with each pointer to a moved name pointing at its @ token. */
const repoint = (node, moved, inValue = false) => {
  if (typeof node === "string") return inValue ? node.replace(/\{([^{}"]+)\}/g, (all, name) => (moved.has(name) ? `{${name}.@}` : all)) : node;
  if (Array.isArray(node)) return node.map((v) => repoint(v, moved, inValue));
  if (!isObject(node)) return node;
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, repoint(v, moved, inValue || k === "$value")]));
};

// A token the source removed and the upgrade kept carries a hash of the value it was kept with. While the
// value is the same, nobody edited it: a later upgrade may remove it, and does not list it as an edit.
// A hash, because Style Dictionary resolves a {reference} wherever it stands in a token.
const KEPT = "keptAfterRemoval";
const hash = (value) => createHash("sha256").update(canonical(value)).digest("hex").slice(0, 16);
const wasKept = (token) => token.$extensions?.["open-ds"]?.[KEPT] !== undefined;
const leftover = (token) => token.$extensions?.["open-ds"]?.[KEPT] === hash(token.$value);
const marked = (token) => ({ ...token, $extensions: { ...token.$extensions, "open-ds": { ...token.$extensions?.["open-ds"], [KEPT]: hash(token.$value) } } });

/** The old file, with the project's leftovers in it: what the earlier upgrade wrote. */
function withLeftovers(old, mine) {
  const found = tokensIn(mine).filter(([, token]) => wasKept(token));
  if (!found.length) return old;
  const out = structuredClone(old ?? {});
  for (const [path, token] of found) {
    let node = out;
    for (const key of path.slice(0, -1)) node = node[key] ??= {};
    // An edited one has its group here and no token, so it is named by its own path.
    if (leftover(token)) node[path.at(-1)] = token;
  }
  return out;
}

const tokenIn = (tree, path) => path.reduce((n, k) => n?.[k], tree);

/**
 * A token the release removes stays while the project still reads it: its code reads the CSS variable, or
 * another token points at it. plans maps each file to { mine, merged }; merged is changed in place.
 * Returns ["<file>: <token path>"] of what stayed.
 */
function keepInUse(dir, plans, { oldFiles, goneBrands }) {
  const survivors = Object.entries(plans).flatMap(([rel, p]) => tokensIn(p.merged).map(([path, token]) => [rel, path, token]));
  // A token file of the person's own can point at a removed token too.
  const src = join(dir, "tokens", "src");
  for (const f of readdirSync(src, { recursive: true }).map(String)) {
    const rel = ["tokens", "src", ...f.split(/[\\/]/)].join("/");
    if (f.endsWith(".tokens.json") && !plans[rel]) for (const [path, token] of tokensIn(read(join(dir, rel)))) survivors.push([rel, path, token]);
  }
  const pointed = new Set(survivors.flatMap(([, , token]) => refsIn(token.$value)));
  const there = new Set(survivors.filter(([rel]) => kindOf(rel) !== "theme").map(([rel, path]) => refName(rel, path)));
  const shipped = (rel) => kindOf(rel) === "semantic" || kindOf(rel) === "component";
  const variables = new Set(survivors.filter(([rel]) => shipped(rel)).map(([, path]) => cssName(path)));

  let dropped = Object.entries(plans).flatMap(([rel, p]) => {
    if (goneBrands.has(rel) || kindOf(rel) === "content.tokens.json") return [];
    const stays = new Set(tokensIn(p.merged).map(([path]) => path.join(".")));
    const wrote = new Set(tokensIn(oldFiles[rel]).map(([path]) => path.join(".")));
    return tokensIn(p.mine)
      .filter(([path]) => wrote.has(path.join(".")) && !stays.has(path.join(".")))
      .map(([path, token]) => ({ rel, path, token }));
  });
  const reads = dropped.length ? codeReader(dir) : null;
  const kept = [];
  // A token that stays can point at another removed one, so look again until nothing more is needed.
  for (let more = true; more; ) {
    more = false;
    dropped = dropped.filter(({ rel, path, token }) => {
      const name = refName(rel, path);
      const needed = (pointed.has(name) && !there.has(name)) || (shipped(rel) && !variables.has(cssName(path)) && reads(path));
      if (!needed) return true;
      const plan = plans[rel];
      const next = structuredClone(plan.merged ?? {});
      if (!putToken(next, path, plan.mine)) return true;
      plan.merged = next;
      if (kindOf(rel) !== "theme") there.add(name);
      for (const ref of refsIn(token.$value)) pointed.add(ref);
      kept.push({ rel, path });
      more = true;
      return false;
    });
  }
  // A token that became a group keeps its value under @. A pointer to the old name moves there.
  const moved = new Set([...pointed].filter((name) => !there.has(name) && there.has(`${name}.@`)));
  if (moved.size)
    for (const plan of Object.values(plans))
      if (tokensIn(plan.merged).some(([, t]) => refsIn(t.$value).some((ref) => moved.has(ref)))) plan.merged = repoint(plan.merged, moved);
  for (const { rel, path } of kept) {
    const plan = plans[rel];
    plan.merged = structuredClone(plan.merged);
    const parent = tokenIn(plan.merged, path.slice(0, -1));
    parent[path.at(-1)] = marked(parent[path.at(-1)]);
  }
  return kept.map(({ rel, path }) => `${rel}: ${path.join(".")}`);
}

/**
 * What an upgrade does to tokens/, without writing: { writes: { rel: text or null to delete },
 * edited: ["<file>: <token path>"], inUse: the same for removed tokens that stay }. A project with no
 * tokens/src gets nothing.
 */
export function planTokenSource(dir, { oldSource, newSource, oldGrammar, newGrammar, id = newSource.id }) {
  const writes = {};
  const edited = [];
  if (!existsSync(join(dir, "tokens", "src"))) return { writes, edited, inUse: [] };
  const nameOf = themeNames(dir, id);
  const oldFiles = tokenSourceFiles(oldSource, oldGrammar, nameOf);
  const newFiles = tokenSourceFiles(newSource, newGrammar, nameOf);
  const plans = {};
  // Files the earlier upgrade kept for leftovers only are in neither source.
  const kept = readdirSync(join(dir, "tokens", "src"), { recursive: true })
    .map((f) => ["tokens", "src", ...String(f).split(/[\\/]/)].join("/"))
    .filter((rel) => rel.endsWith(".tokens.json") && tokensIn(read(join(dir, rel))).some(([, token]) => wasKept(token)));
  for (const rel of new Set([...Object.keys(oldFiles), ...Object.keys(newFiles), ...kept])) {
    const file = join(dir, rel);
    const mine = existsSync(file) ? read(file) : undefined;
    oldFiles[rel] = withLeftovers(oldFiles[rel], mine);
    const here = [];
    plans[rel] = { mine, merged: mergeSource(oldFiles[rel], mine, newFiles[rel], [], here) };
    // A whole file deleted by hand has no token path to name.
    edited.push(...here.map((path) => (path ? `${rel}: ${path}` : rel)));
  }
  const goneBrands = new Set(
    Object.keys(oldSource.tokens.brands).filter((b) => !newSource.tokens.brands[b]).map((b) => `tokens/src/theme/${b}.tokens.json`),
  );
  keepEditedBrands(plans, goneBrands, newFiles);
  const inUse = keepInUse(dir, plans, { oldFiles, goneBrands });
  addToNewBrands(plans, inUse, { oldSource, newSource });
  for (const [rel, { mine, merged }] of Object.entries(plans)) {
    if (merged === undefined) {
      if (mine !== undefined) writes[rel] = null;
    } else if (!same(merged, mine)) writes[rel] = `${JSON.stringify(merged, null, 2)}\n`;
  }
  Object.assign(writes, planThemes(dir, { oldSource, newSource, writes, nameOf }));
  return { writes, edited, inUse };
}

/**
 * A brand the release removes, with an edit in it, stays whole: its picks, and the picks only the new
 * source has, taken from a brand that has them. A part of a theme file does not build.
 */
function keepEditedBrands(plans, goneBrands, newFiles) {
  const template = Object.entries(newFiles).find(([rel]) => kindOf(rel) === "theme")?.[1];
  for (const rel of goneBrands) {
    const plan = plans[rel];
    if (!plan?.merged) continue;
    let next = structuredClone(plan.mine);
    const name = Object.keys(next)[0];
    const from = { [name]: Object.values(template ?? {})[0] };
    for (const [path] of tokensIn(from)) {
      const filled = structuredClone(next);
      if (putToken(filled, path, from)) next = filled;
    }
    plan.merged = next;
  }
}

/** A brand the release adds gets the theme picks that kept tokens point at, from a brand that has them. */
function addToNewBrands(plans, inUse, { oldSource, newSource }) {
  const added = Object.keys(newSource.tokens.brands).filter((b) => !oldSource.tokens.brands[b]);
  for (const brand of added) {
    const plan = plans[`tokens/src/theme/${brand}.tokens.json`];
    const name = Object.keys(plan?.merged ?? {})[0];
    if (!name) continue;
    for (const entry of inUse) {
      const [rel, dotted] = entry.split(": ");
      if (kindOf(rel) !== "theme") continue;
      const [first, ...rest] = dotted.split(".");
      const next = structuredClone(plan.merged);
      if (putToken(next, [name, ...rest], { [name]: plans[rel].merged[first] })) plan.merged = next;
    }
  }
}

/** True when so much of tokens/src differs from source that its files are probably from an older version. */
export function looksOlder(dir, { source, grammar, edited, id = source.id }) {
  const total = Object.values(tokenSourceFiles(source, grammar, themeNames(dir, id))).reduce((n, f) => n + tokensIn(f).length, 0);
  return edited.length >= 50 && edited.length > total * 0.2;
}

/**
 * Write what planTokenSource decided. Returns an undo that puts every written file back. A write that
 * fails puts back what was already written, then throws.
 */
export function writeTokenSource(dir, writes) {
  const done = [];
  const undo = () => {
    for (const [file, text] of done.splice(0).reverse()) {
      if (text === null) rmSync(file, { force: true });
      else writeFileSync(file, text);
    }
  };
  try {
    for (const [rel, text] of Object.entries(writes)) {
      const file = join(dir, rel);
      const before = existsSync(file) ? readFileSync(file, "utf8") : null;
      if (text === null) rmSync(file, { force: true });
      else {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text);
      }
      done.push([file, before]);
    }
  } catch (error) {
    undo();
    throw error;
  }
  return undo;
}
