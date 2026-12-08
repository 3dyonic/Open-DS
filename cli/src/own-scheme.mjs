// A project's own scheme: schemes/ in the project holds a copy of the grammar and the scheme, and the build
// reads those. It can add primitives and change records, fonts, key colors and sizes. It cannot rename, add or
// remove a decision token name, and it cannot loosen a rule. The copy it started from is kept in
// .open-ds/own-scheme.json, so an open-ds upgrade does not change what the project is checked against.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import { applyOverlay, emptyOverlay, ENTRY_KINDS, MODES, overlayProblems, overlaySchemaProblems } from "./overlay.mjs";
import { contrast } from "./ramps.mjs";
import { pairsIn } from "./tones.mjs";
import { textFloorOf } from "./quality/relations.mjs";
import { flatten, measurable, primitiveReads, resolve as valueOf } from "./scheme-checks.mjs";
import {
  assetRoots,
  fillScheme,
  grammar,
  loadScheme,
  overlaySchema,
  questions,
  saveGrammar,
  saveScheme,
  schemeIds,
  storedScheme,
  tokenFile,
  writeSchemesNote,
} from "./schemes.mjs";
import { flatTokens, themeTokens } from "./tokens.mjs";
import { generatedValues } from "./type-space-generated.mjs";

export const OWN = { schemes: "schemes", record: ".open-ds/own-scheme.json", source: ".open-ds/source.json" };

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const json = (data) => `${JSON.stringify(data, null, 2)}\n`;
const write = (dir, rel, text) => {
  mkdirSync(join(dir, dirname(rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The record of a project's own scheme, or null when the project builds a shipped one. */
export const ownRecord = (dir) => (existsSync(join(dir, OWN.record)) ? readJson(join(dir, OWN.record)) : null);

/** roots that read the project's own scheme and grammar. Everything else stays the package's. */
export const ownRoots = (dir, roots = assetRoots()) => (ownRecord(dir) ? { ...roots, schemes: resolve(dir, OWN.schemes) } : roots);

const NOTE = (id) => `# Your scheme: ${id}

Edit here, then run \`npm run tokens\`. Do not edit \`tokens/src/\` or \`build/\`: the build writes them.

| To change | Edit |
| --- | --- |
| A primitive (color, radius, font, duration, shadow), or add one | \`${id}/scheme.json\`, under \`tokens.primitive\`. A new one needs \`$extensions["open-ds"]\` with a \`why\` and a \`because\`. |
| A hue's color curve | The hue's \`key\` colors in \`${id}/scheme.json\`. |
| Type sizes and their steps | The record on \`type\` in \`${id}/scopes/typography.json\`. |
| Control heights | The record on \`size\` in the scope file that holds it. |
| Spacing | The record on \`space\` in \`${id}/scopes/spacing.json\`. |
| What a brand picks (a font, a color, a radius) | \`${id}/brands/<brand>.json\`. |
| An answer | The \`answers\` of the scope file it belongs to, or of \`${id}/scheme.json\`. |
| A new question, option or situation | \`grammar.json\` and \`grammar/\`. Add only: an existing rule cannot change. |
| A new brand | \`${id}/brands/<brand>.json\`, \`tokens.brands\` and a light and a dark entry in \`themes\`, both in \`${id}/scheme.json\`. |

Decision token names (semantic, theme and component) stay as they are: do not rename, add or remove one.
\`overlay.json\` still works on top of this scheme. Commit \`.open-ds/\`: the build checks your scheme against it.
`;

const badName = (id, roots) => !/^[a-z][a-z0-9-]*$/.test(id) || id === "grammar" || schemeIds(roots).includes(id);
const nameError = (id) => `"${id}" cannot name your scheme. Use lower-case words and dashes, and not the name of a shipped scheme.`;

/** The command that makes a project's own scheme, and what it writes. It writes nothing itself. */
export function planNewScheme({ id, from, overlay = false, roots = assetRoots() }) {
  if (badName(id, roots)) throw new Error(nameError(id));
  if (!schemeIds(roots).includes(from)) throw new Error(`No scheme called "${from}". Pick one of: ${schemeIds(roots).join(", ")}.`);
  return {
    command: `npx open-ds scheme new ${id} --from ${from}${overlay ? " --overlay overlay.json" : ""}`,
    run_in: "the project folder that open-ds create made",
    writes: [
      "schemes/grammar.json and schemes/grammar/ (your grammar)",
      `schemes/${id}/ (your scheme)`,
      "schemes/README.md (where to edit)",
      `${OWN.record} and ${OWN.source} (commit them)`,
      "overlay.json (pointed at your scheme)",
      "build/, tokens/src/, docs and agent files (the build that follows)",
    ],
  };
}

/**
 * Write a project's own scheme from a shipped one. overlay, when given, is folded into it: its answers, picks,
 * usage rules and tokens become the scheme's. A calculated value set by hand stays in overlay.json.
 * Returns { id, from, files, kept }.
 */
export function newScheme(dir, id, { from, overlayPath, roots = assetRoots() }) {
  const projectOverlay = join(dir, "overlay.json");
  if (!existsSync(projectOverlay)) throw new Error(`${dir} has no overlay.json. Run this in a project that open-ds create made.`);
  if (ownRecord(dir)) throw new Error(`This project already has its own scheme in ${OWN.schemes}/. Edit it there.`);
  if (badName(id, roots)) throw new Error(nameError(id));
  if (!schemeIds(roots).includes(from)) throw new Error(`No scheme called "${from}". --from takes one of: ${schemeIds(roots).join(", ")}.`);
  if (existsSync(join(dir, OWN.schemes))) throw new Error(`${join(dir, OWN.schemes)} already exists. Move it away first.`);

  const current = readJson(projectOverlay);
  const overlay = overlayPath ? readJson(resolve(dir, overlayPath)) : null;
  const entries = (o) => ENTRY_KINDS.reduce((n, kind) => n + (o?.[kind]?.length ?? 0), 0);
  if (!overlay && entries(current))
    throw new Error(`overlay.json has ${entries(current)} changes. Pass --overlay overlay.json to carry them into your scheme.`);
  if (overlay && entries(current) && resolve(dir, overlayPath) !== resolve(projectOverlay))
    throw new Error(`overlay.json has ${entries(current)} changes that ${overlayPath} would replace. Pass --overlay overlay.json, or move your changes there first.`);
  if (overlay && overlay.source?.scheme !== from)
    throw new Error(`${overlayPath} changes ${overlay.source?.scheme}, not ${from}. Pass --from ${overlay.source?.scheme}.`);

  const g = grammar(roots);
  const base = loadScheme(from, roots);
  // The same schema as the build, before anything is written.
  const check = new Ajv2020({ allErrors: true, strict: false }).compile(overlaySchema(roots));
  let problems = [];
  if (overlay) problems = check(overlay) ? overlayProblems(base, overlay, g) : overlaySchemaProblems(check.errors);
  if (problems.length) throw new Error(`${overlayPath} cannot be carried in: ${problems.join(" ")}`);
  const calculated = new Set(generatedValues(base, g).filter((v) => v.token).map((v) => v.path));
  const stays = (overlay?.tokens ?? []).filter((t) => calculated.has(t.path));
  const scheme = overlay
    ? applyOverlay(base, { ...overlay, id: undefined, name: undefined, tokens: overlay.tokens.filter((t) => !calculated.has(t.path)) }, g)
    : structuredClone(base);
  Object.assign(scheme, { id, name: overlay?.name ?? id, version: "1.0.0" });
  // A scale option an answer added comes back from the record, so it is not one this scheme adds.
  const trim = (node, was) => {
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith("$") || !isObject(v)) continue;
      if (was?.[k] === undefined) delete node[k];
      else if (!("$value" in v)) trim(v, was[k]);
    }
  };
  trim(scheme.tokens.primitive, base.tokens.primitive);
  // The records make their values again on every load. A calculated value takes the record's own reason, so
  // a changed record leaves no old number behind; its description stays.
  for (const { path, token, group } of generatedValues(scheme, g)) {
    const keys = path.split(".");
    const key = keys.pop();
    const parent = keys.reduce((node, k) => node?.[k], scheme.tokens);
    if (!parent?.[key]) continue;
    if (group) parent[key] = { ...group, ...(parent[key].$description && { $description: parent[key].$description }) };
    else parent[key] = { ...parent[key], $extensions: token.$extensions };
  }

  const own = { ...roots, schemes: resolve(dir, OWN.schemes) };
  saveGrammar(g, own);
  saveScheme(scheme, own);
  writeSchemesNote(NOTE(id), own);
  // The tokens/src the project has now was written from this source; the build moves it from there.
  write(dir, OWN.source, json(loadScheme(current.source.scheme, roots)));
  write(dir, OWN.record, json({ id, from: { scheme: from, version: base.version }, grammar: g, scheme: storedScheme(id, own) }));
  const next = { ...emptyOverlay(loadScheme(id, own)), tokens: stays };
  writeFileSync(projectOverlay, json(next));
  return { id, from, files: [`${OWN.schemes}/`, OWN.record, "overlay.json"], kept: stays.map((t) => t.path) };
}

// A grammar change only answers a new case. A new case is a new entry with its own id in a list of such
// entries: a question, an option, a situation. Anything else that differs changes a rule.
const hasIds = (list) => list.length > 0 && list.every((x) => isObject(x) && x.id !== undefined);

/** Where `now` differs from `was` by more than new entries with new ids: the paths. */
function loosened(was, now, path = []) {
  const here = path.join(".");
  if (Array.isArray(was)) {
    if (!Array.isArray(now)) return [here];
    if (!hasIds(was)) return JSON.stringify(was) === JSON.stringify(now) ? [] : [here];
    const twice = now.filter((x, i) => now.findIndex((y) => y?.id === x?.id) !== i).map((x) => `${here}.${x?.id}`);
    return [
      ...twice,
      ...was.flatMap((item) => {
        const match = now.find((x) => x?.id === item.id);
        return match ? loosened(item, match, [...path, item.id]) : [`${here}.${item.id}`];
      }),
    ];
  }
  if (isObject(was)) {
    if (!isObject(now)) return [here];
    const keys = new Set([...Object.keys(was), ...Object.keys(now)]);
    return [...keys].flatMap((k) => (was[k] === undefined || now[k] === undefined ? [[...path, k].join(".")] : loosened(was[k], now[k], [...path, k])));
  }
  return was === now ? [] : [here];
}

/** The grammar file that holds a path such as scopes.shape.questions. */
const grammarFile = (path) => {
  const [section, id] = path.split(".");
  if (section === "scopes" && id) return `${OWN.schemes}/grammar/scopes/${id}.json`;
  return `${OWN.schemes}/${["components", "component_keys", "catalogue"].includes(section) ? "grammar/components.json" : "grammar.json"}`;
};

/** The decision token names of a scheme: semantic, theme and component. A new brand takes the same names. */
function decisionNames(scheme) {
  const names = new Set();
  for (const tier of ["semantic", "component"]) for (const [path] of flatTokens(scheme.tokens[tier])) names.add(`${tier}.${path}`);
  for (const def of Object.values(scheme.tokens.brands))
    for (const mode of MODES) for (const [path] of flatTokens(def.theme?.[mode])) names.add(`theme.${path}`);
  return names;
}

/** The primitives a scheme folder holds that the one it started from does not: [{ path, node }]. */
function addedPrimitives(now, was, path = ["primitive"]) {
  return Object.entries(now ?? {}).flatMap(([key, node]) => {
    if (key.startsWith("$") || !isObject(node)) return [];
    const before = was?.[key];
    const here = [...path, key];
    if (before === undefined) {
      // A new group with no reason of its own is checked token by token.
      if ("$value" in node || node.$extensions?.["open-ds"]) return [{ path: here.join("."), node }];
      return addedPrimitives(node, {}, here);
    }
    return "$value" in node ? [] : addedPrimitives(node, before, here);
  });
}

/** The two questions whose options a contrast or target floor reads by name: a new option would have none. */
const FLOOR_QUESTIONS = ["accessibility.definition", "accessibility.values"];
const newFloorOptions = (was, now) =>
  FLOOR_QUESTIONS.flatMap((id) => {
    const old = new Set(questions(was)[id]?.options.map((o) => o.id));
    return (questions(now)[id]?.options ?? []).filter((o) => !old.has(o.id)).map((o) => ({ question: id, option: o.id }));
  });

// A text or icon key of a component, and the state after it: button.primary.label, badge.success.icon.
const FOREGROUND = /^(.*)\.(?:label|text|title|body|value|icon|placeholder)((?:\.[\w@-]+)*)$/;

/**
 * What each component text sits on, from the scheme it started as: [{ key, fill }]. fill is the component's own
 * background in the same state, or else the fill the key names.
 */
function componentPairs(scheme) {
  const all = flatten(scheme.tokens.component);
  return Object.entries(all).flatMap(([key, token]) => {
    const [, root, state = ""] = key.match(FOREGROUND) ?? [];
    const background = root && [`${root}.background${state}`, `${root}.background.@`, `${root}.background`].find((k) => all[k]);
    const fill = background ?? token.$extensions?.["open-ds"]?.on;
    return fill ? [{ key, fill }] : [];
  });
}

/** The contrast of two token paths in one brand and mode, or null when one is not a #RRGGBB color. */
function ratios(scheme, brand, mode) {
  const all = flatten(themeTokens({ id: scheme.id, tokens: scheme.tokens }, brand, mode));
  const hex = (p) => {
    const v = valueOf(all, p).value;
    return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : null;
  };
  return (key, fill) => (hex(key) && hex(fill) ? contrast(hex(key), hex(fill)) : null);
}

/** Where `now` lost a part of `was`, or holds another kind of value there: the paths, shortest cause first. */
function brokenShape(was, now, path = []) {
  const kind = (v) => (v === null ? "empty value" : Array.isArray(v) ? "list" : typeof v === "object" ? "group" : typeof v);
  if (now === undefined) return [`${path.join(".")} is gone`];
  if (kind(was) !== kind(now)) return [`${path.join(".")} is of the wrong kind: ${kind(now)}, not ${kind(was)}`];
  if (!was || typeof was !== "object") return [];
  if (Array.isArray(was)) {
    // A list entry is matched by the name that is its own in that list, or else by its place.
    const own = ["id", "question"].find((k) => was.every((w) => w?.[k] !== undefined) && new Set(was.map((w) => w[k])).size === was.length);
    const nameOf = (x) => (own ? x?.[own] : undefined);
    return now.flatMap((x, i) => {
      const old = nameOf(x) !== undefined ? was.find((w) => nameOf(w) === nameOf(x)) : was[i];
      if (old === undefined) return x === null ? [`${[...path, i].join(".")} is empty`] : [];
      return brokenShape(old, x, [...path, nameOf(x) ?? i]);
    });
  }
  return Object.keys(was).flatMap((k) => brokenShape(was[k], now[k], [...path, k]));
}

/**
 * What to say when your files cannot be read as a scheme: each part that is gone or changed its kind since you
 * started, or else the reader's own message.
 */
export function brokenFiles(dir, roots, error) {
  const record = ownRecord(dir);
  const found = [];
  const look = (label, was, read) => {
    try {
      found.push(...brokenShape(was, read()).map((x) => `${label}: ${x}. Put it back, with the shape it had.`));
    } catch (e) {
      found.push(`${label} cannot be read: ${e.message.replace(/\.$/, "")}.`);
    }
  };
  look(`${OWN.schemes}/grammar`, record.grammar, () => grammar(roots));
  look(`${OWN.schemes}/${record.id}`, record.scheme, () => storedScheme(record.id, roots));
  return found.length ? found.slice(0, 10) : [`${OWN.schemes}/ does not build: ${error.message.replace(/\.$/, "")}. Check the last file you edited.`];
}

/**
 * What a project's own scheme and grammar must keep, as one rule's findings, each naming the file and what to
 * do. Returns { results: [{ rule, findings }], added: [path] }.
 */
export function ownChecks(dir, roots) {
  const record = ownRecord(dir);
  const { id } = record;
  const g = grammar(roots);
  const stored = storedScheme(id, roots);
  const scheme = loadScheme(id, roots);
  const at = (path) => `${OWN.schemes}/${tokenFile(id, path, roots)}`;
  const findings = [];

  const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
  const valid = ajv.compile(readJson(join(roots.schema, "grammar.schema.json")));
  if (!valid(g)) for (const e of valid.errors ?? []) findings.push(`${OWN.schemes}/grammar: ${e.instancePath || "/"} ${e.message}. Follow the shape of the entries beside it.`);
  for (const path of loosened(record.grammar, g))
    findings.push(`${grammarFile(path)}: ${path} differs from the grammar you started with. A grammar change only adds a new entry with its own id. Put it back as it was.`);

  for (const { question, option } of newFloorOptions(record.grammar, g))
    findings.push(`${grammarFile(`scopes.${question.split(".")[0]}`)}: the new option "${option}" of ${question} has no contrast or target floor. Remove it, and answer with an option the question had.`);

  const before = record.scheme;
  const was = decisionNames(fillScheme(record.scheme, record.grammar));
  const now = decisionNames(scheme);
  for (const name of now) if (!was.has(name)) findings.push(`${OWN.schemes}/${id}: ${name} is a new decision token name. Remove it, and set a name the scheme has.`);
  for (const name of was) if (!now.has(name)) findings.push(`${OWN.schemes}/${id}: the decision token ${name} is gone. Put it back under the same name.`);

  const answered = new Set(scheme.answers.map((a) => a.question));
  const written = (v) => typeof v === "string" && v.trim() !== "";
  const cites = (because) => Array.isArray(because) && because.length > 0 && because.every((b) => answered.has(b));
  const all = questions(g);
  for (const a of scheme.answers) {
    const where = `${OWN.schemes}/${id}: the answer to ${a.question}`;
    if (!all[a.question]?.options.some((o) => o.id === a.option))
      findings.push(`${OWN.schemes}/${id}: the answer "${a.option}" to ${a.question} is not an option in your grammar. Pick one it has, or add it there.`);
    if (!written(a.why)) findings.push(`${where} has no why. Write one.`);
    const had = before.answers.find((x) => x.question === a.question)?.because?.length;
    if ((had || a.because?.length) && !cites(a.because)) findings.push(`${where} needs a because that names answers the scheme gives.`);
  }
  // Every question the scheme answered before, and every question you add, has an answer.
  const asked = questions(record.grammar);
  const needed = [...before.answers.map((a) => a.question), ...Object.keys(all).filter((q) => !asked[q])];
  for (const q of needed)
    if (!answered.has(q)) findings.push(`${OWN.schemes}/${id}: ${q} has no answer. Add one with an option, a why and a because.`);

  const added = addedPrimitives(stored.tokens.primitive, before.tokens.primitive);
  for (const { path, node } of added) {
    const reason = node.$extensions?.["open-ds"];
    if (!written(reason?.why) || !cites(reason.because))
      findings.push(`${at(path)}: ${path} is new and needs $extensions["open-ds"] with a why, and a because that names an answer the scheme gives.`);
  }

  for (const { path, node } of added) {
    const key = node.$extensions?.["open-ds"]?.light?.key;
    for (const hue of [key, node.$extensions?.["open-ds"]?.dark?.key])
      if (hue !== undefined && !/^#[0-9a-f]{6}$/i.test(String(hue))) findings.push(`${at(path)}: ${path} has the key color "${hue}". Write it as #RRGGBB.`);
  }
  // A primitive that had a reason keeps it, and a record keeps the kind of each of its settings.
  const keeps = (was, now, path) => {
    if (!isObject(was) || !isObject(now)) return;
    const [had, mine] = [was.$extensions?.["open-ds"], now.$extensions?.["open-ds"] ?? {}];
    if (written(had?.why) && !written(mine.why)) findings.push(`${at(path)}: ${path} lost its "why". Put it back: every value keeps its reason.`);
    if (had?.because?.length && !cites(mine.because)) findings.push(`${at(path)}: ${path} lost its "because". Put it back, naming answers the scheme gives.`);
    for (const k of Object.keys(was)) if (!k.startsWith("$")) keeps(was[k], now[k], `${path}.${k}`);
  };
  keeps(before.tokens.primitive, stored.tokens.primitive, "primitive");
  for (const group of ["type", "space", "size"])
    for (const x of brokenShape(before.tokens.semantic[group]?.$extensions ?? {}, stored.tokens.semantic[group]?.$extensions ?? {}, ["semantic", group, "$extensions"]))
      if (x.includes(" is of the wrong kind")) findings.push(`${at(`semantic.${group}`)}: ${x}. Give it the kind of value it had.`);

  for (const [hue, node] of Object.entries(stored.tokens.primitive.color ?? {}))
    for (const mode of ["light", "dark"]) {
      const key = node?.$extensions?.["open-ds"]?.[mode]?.key;
      if (key !== undefined && !/^#[0-9a-f]{6}$/i.test(String(key)))
        findings.push(`${at(`primitive.color.${hue}`)}: primitive.color.${hue} has the ${mode} key color "${key}". Write it as #RRGGBB.`);
    }

  for (const brand of Object.keys(scheme.tokens.brands))
    for (const mode of ["light", "dark"])
      if (!scheme.themes?.some((t) => t.brand === brand && t.mode === mode))
        findings.push(`${OWN.schemes}/${id}/scheme.json: the brand ${brand} has no ${mode} entry in themes. Add one like the entries there.`);

  // What a token must carry follows its name, so moving it between base, light and dark drops nothing.
  const started = fillScheme(record.scheme, record.grammar);
  const first = Object.keys(started.tokens.brands)[0];
  const like = (brand) => (started.tokens.brands[brand] ? brand : first);
  const tokensOf = (s, brand) => [
    ...["semantic", "component"].flatMap((tier) => flatTokens(s.tokens[tier]).map(([p, t]) => ({ name: `${tier}.${p}`, path: `${tier}.${p}`, t }))),
    ...MODES.flatMap((mode) => flatTokens(s.tokens.brands[brand].theme?.[mode]).map(([p, t]) => ({ name: `theme.${p}`, path: `brands.${brand}.theme.${mode}.${p}`, t }))),
  ];
  const meta = (t) => t.$extensions?.["open-ds"] ?? {};
  const excused = new Set(Object.keys(started.tokens.brands).flatMap((b) => tokensOf(started, b).map((x) => `${x.name} ${JSON.stringify(meta(x.t).waits)}`)));
  const said = new Set();
  const say = (finding) => {
    if (!said.has(finding)) findings.push((said.add(finding), finding));
  };
  for (const brand of Object.keys(scheme.tokens.brands)) {
    const old = new Map();
    for (const { name, t } of tokensOf(started, like(brand))) old.set(name, { ...old.get(name), ...meta(t) });
    for (const { name, path, t } of tokensOf(scheme, brand)) {
      const had = old.get(name) ?? {};
      const mine = meta(t);
      const kept = { why: written(mine.why), because: Array.isArray(mine.because) && mine.because.length > 0, tone: Boolean(mine.tone), on: Boolean(mine.on) };
      for (const [key, has] of Object.entries(kept))
        if (had[key]?.length && !has) say(`${at(path)}: ${path} lost its "${key}". Put it back: every value keeps its reason and its checks.`);
      if (mine.because !== undefined && !(Array.isArray(mine.because) && mine.because.every((b) => answered.has(b))))
        say(`${at(path)}: ${path} has a because that does not name answers the scheme gives.`);
      if (had.on && mine.on && had.on !== mine.on) say(`${at(path)}: ${path} names another fill in "on", so its contrast is no longer the one measured. Put back ${had.on}.`);
      if (mine.waits && !excused.has(`${name} ${JSON.stringify(mine.waits)}`)) say(`${at(path)}: ${path} has a new "waits", which excuses a rule. Remove it and keep the rule.`);
    }
  }

  // Every fill that was measured is still measured, and every pair named for it now can be.
  const fillOf = (pair) => pair.split(" on ")[1];
  const answersOf = (s) => Object.fromEntries(s.answers.map((a) => [a.question, a.option]));
  const textFloor = textFloorOf(answersOf(scheme));
  const components = componentPairs(started);
  for (const brand of Object.keys(scheme.tokens.brands))
    for (const mode of ["light", "dark"]) {
      const file = `${OWN.schemes}/${id}/brands/${brand}.json`;
      const kept = measurable(scheme, g, brand, mode);
      const fills = new Set(kept.map(fillOf));
      const was = measurable(started, record.grammar, like(brand), mode);
      for (const pair of was)
        if (!kept.includes(pair) && (!fills.has(fillOf(pair)) || pairsIn(g, scheme, brand, mode).some((p) => `${p.key} on ${p.on}` === pair)))
          findings.push(`${file}: ${pair} is no longer measured in ${brand}/${mode}. Keep the fill's tone, and give both colors as #RRGGBB.`);
      // A component's text on its own background keeps the level it had: the scheme's text floor, 4.5:1 or 3:1.
      const then = ratios(started, like(brand), mode);
      const now = ratios(scheme, brand, mode);
      for (const { key, fill } of components) {
        const level = then(key, fill);
        const need = [textFloor, 4.5, 3].find((floor) => level !== null && level >= floor);
        if (!need) continue;
        const ratio = now(key, fill);
        if (ratio === null || ratio < need)
          say(`${at(`component.${key}`)}: component.${key} on ${fill} is ${ratio === null ? "not measurable" : `${ratio.toFixed(2)}:1`} in ${brand}/${mode}, needs ${need}:1. Pick a color that reads on it.`);
      }
    }

  const read = new Set(primitiveReads(started).reads.map((r) => `${r.key} ${r.ref}`));
  for (const r of primitiveReads(scheme).reads)
    if (!read.has(`${r.key} ${r.ref}`))
      findings.push(`${at(`component.${r.key}`)}: component.${r.key} reads the primitive ${r.ref}. Point it at a semantic token, so the value keeps its trace.`);

  return { results: [{ rule: "your scheme keeps the fixed rules", findings }], added: added.map((a) => a.path), started };
}

/** Each finding with the file of your scheme that holds a token it names. */
export function nameFiles(results, scheme, roots) {
  const has = (path) => path.split(".").reduce((n, k) => n?.[k], scheme.tokens) !== undefined;
  const fileFor = (finding) => {
    const theme = finding.match(new RegExp(`${scheme.id}/([\\w-]+)/(base|light|dark)`));
    for (const name of finding.match(/[a-z][\w-]*(\.[\w@-]+)+/g) ?? []) {
      const tiers = ["semantic", "primitive", "component", ...(theme ? [`brands.${theme[1]}.theme.${theme[2]}`, `brands.${theme[1]}.theme.base`] : [])];
      const path = [...(theme ? tiers.slice(3) : []), ...tiers.slice(0, 3)].map((t) => `${t}.${name}`).find(has);
      if (path) return `${OWN.schemes}/${tokenFile(scheme.id, path, roots)}`;
    }
    return `${OWN.schemes}/${scheme.id}`;
  };
  return results.map(({ rule, findings }) => ({ rule, findings: findings.map((f) => `${f.replace(", or remove the entry that changed it", "")} File: ${fileFor(f)}.`) }));
}
