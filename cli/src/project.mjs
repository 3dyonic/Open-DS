// A project's scheme files (ADR-002 sections 3 to 6): overlay.json (the user's layer), open-ds.lock (the
// versions and hashes it was built from) and build/scheme.json (the joined scheme every reader reads).
// joinProject and lockFor are pure; buildProject, readLock and projectScheme do the file access.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { movedValues } from "./answer-values.mjs";
import { nameFiles, OWN, brokenFiles, ownChecks, ownRecord, ownRoots } from "./own-scheme.mjs";
import { builtText, schemeValidator } from "./build.mjs";
import { evaluateConnections } from "./decision-graph.mjs";
import { MODES, applyOverlay, entryKey, overlayProblems, reviewList } from "./overlay.mjs";
import { checkScheme } from "./scheme-checks.mjs";
import { generatedValues } from "./type-space-generated.mjs";
import { assetRoots, grammar, loadScheme, overlaySchema, storedScheme } from "./schemes.mjs";
import { componentsFor } from "./components.mjs";
import { generatedFiles, readRecord, refreshGenerated, staleWarnings } from "./generated.mjs";
import { planTokenSource, writeTokenSource } from "./token-source.mjs";
import { flatTokens } from "./tokens.mjs";

/** Where a project keeps its scheme files, relative to the project folder. */
export const PROJECT_FILES = { overlay: "overlay.json", lock: "open-ds.lock", built: "build/scheme.json", values: "build/overlay.tokens.json" };

/** The lockfile format version. A change to the lockfile's shape raises it. */
export const LOCKFILE_VERSION = 1;

const PACKAGE = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8"));

/** The installed open-ds package: its name and version. */
export const packageInfo = () => ({ name: PACKAGE.name, version: PACKAGE.version });

export const sha256 = (text) => createHash("sha256").update(text).digest("hex");
export const json = (data) => `${JSON.stringify(data, null, 2)}\n`;

/** The compiled overlay schema: a function that takes an overlay and sets .errors when it fails. */
export function overlayValidator(roots = assetRoots()) {
  return new Ajv2020({ allErrors: true, strict: false }).compile(overlaySchema(roots));
}

/**
 * The part of a scheme each grammar scope owns: its answers, the usage rules of its situations, and its
 * token groups in the semantics, the component keys, the content and each brand's theme. The lockfile
 * hashes each slice, so an upgrade can say which scopes changed.
 */
export function scopeSlices(scheme, g) {
  const at = (tree, path) => path.split(".").reduce((n, p) => n?.[p], tree);
  const tier = (path) => (path === "component" || path === "content" ? at(scheme.tokens, path) : at(scheme.tokens.semantic, path));
  const slices = {};
  for (const scope of g.scopes) {
    const ids = new Set(scope.questions.map((q) => q.id));
    const situations = new Set(scope.situations ?? []);
    slices[scope.id] = {
      answers: scheme.answers.filter((a) => ids.has(a.question)),
      usage: scheme.usage.filter((u) => situations.has(u.situation)),
      tokens: (scope.owns ?? []).map((path) => ({
        path,
        tokens: tier(path) ?? null,
        brands: Object.fromEntries(
          Object.entries(scheme.tokens.brands).map(([b, def]) => [
            b,
            Object.fromEntries(MODES.map((m) => [m, at(def.theme?.[m], path) ?? null])),
          ]),
        ),
      })),
    };
  }
  return slices;
}

/** Each scope's version and hash: { <scope>: { version, sha256 } }. A scope takes its scheme's version. */
export function scopeHashes(scheme, g) {
  return Object.fromEntries(
    Object.entries(scopeSlices(scheme, g)).map(([id, slice]) => [id, { version: scheme.version, sha256: sha256(json(slice)) }]),
  );
}

/**
 * The lockfile (ADR-002 section 6): the package and grammar versions, the chain of schemes (root first),
 * each scope's version and hash, the overlay's hash and the built file's hash. raised holds the review
 * items a tool added, such as a new grammar question after an upgrade.
 */
export function lockFor({ source, g, overlay, overlayText, builtHash, raised = [], pkg = packageInfo() }) {
  const chain = [{ scheme: source.id, version: source.version, sha256: sha256(json(source)) }];
  // A renamed overlay is a scheme of its own, linked to its source (ADR-002 section 9).
  if (overlay.id) chain.push({ scheme: overlay.id, version: overlay.version ?? source.version, sha256: sha256(overlayText) });
  return {
    $comment: "Written by open-ds build. Do not edit: the versions and hashes this project's scheme was built from.",
    lockfile: LOCKFILE_VERSION,
    package: pkg,
    grammar: { version: g.version, sha256: sha256(json(g)) },
    chain,
    scopes: scopeHashes(source, g),
    overlay: { path: PROJECT_FILES.overlay, sha256: sha256(overlayText) },
    built: { path: PROJECT_FILES.built, sha256: builtHash },
    raised,
  };
}

// What to do about each rule a project's scheme can fail.
const ADVICE = {
  "matches the scheme schema": "Give the value the token's own shape.",
  "tokens resolve": "Point the value at a token the scheme has.",
  "semantics are links": "A semantic token takes a {token.path}, not a raw value. Point it at a primitive, or change the primitive.",
  "picks cite answers": "Add a because that names an answer the scheme gives.",
  "spacing on the grid": "Use a step on the 4px grid.",
  "measured rules hold": "Set a value that keeps the rule, or also set the other value it names.",
  "contrast pairs pass": "Pick a color with more contrast for one side of the pair, or remove the entry that changed it.",
};

// The rules measured between values. The "comes-from" rules are left out: a value set by hand differs from
// what its record calculates by design. A "pairs-with" rule says two things fit each other, such as a label
// in its control. A "stays-apart" rule says how far apart two values are; some shipped schemes miss one.
const MEASURED = new Set(["pairs-with", "stays-apart"]);
const unmet = (scheme, g) => evaluateConnections(scheme, g).filter((x) => x.holds === false && MEASURED.has(x.kind));
// The measured numbers are part of the key, so a rule the source misses counts again when it gets worse.
const ruleKey = (x) => `${x.connection}|${x.tokens.join()}|${x.says}`;

/**
 * The measured rules the overlay stops holding, as a function of an overlay. refused: a calculated value
 * set by hand (a type size, line height, control height or spacing) stops two things fitting. broken: every
 * other rule the overlay misses, which the build reports and allows.
 */
function measuredRules(source, g, started) {
  // In a project's own scheme, every value is the user's: what no longer fits is measured against the
  // scheme it started from.
  const held = new Set(unmet(started ?? source, g).map(ruleKey));
  const calculated = new Set(generatedValues(source, g).filter((v) => v.token).map((v) => v.path));
  return (overlay, scheme) => {
    const now = unmet(scheme, g).filter((x) => !held.has(ruleKey(x)));
    const others = (overlay.tokens ?? []).filter((e) => !calculated.has(e.path));
    let refused = started ? now.filter((x) => x.kind === "pairs-with") : [];
    if (!started && now.some((x) => x.kind === "pairs-with") && others.length !== (overlay.tokens ?? []).length) {
      const without = new Set(unmet(applyOverlay(source, { ...overlay, tokens: others }, g), g).map(ruleKey));
      refused = now.filter((x) => x.kind === "pairs-with" && !without.has(ruleKey(x)));
    }
    const say = (list) => list.map((x) => `${x.connection}: ${x.says}`);
    return { refused: say(refused), broken: say(now.filter((x) => !refused.includes(x))) };
  };
}

/**
 * A smallest group of entries that, left out together, clears a finding (QuickXplain): it halves the
 * list, so a project with many entries needs few extra checks. clears(group) says whether leaving it out
 * clears the finding, and clears(base + all of candidates) is true.
 */
function causesOf(clears, candidates, base = []) {
  if (candidates.length === 1) return candidates;
  const half = Math.ceil(candidates.length / 2);
  const [a, b] = [candidates.slice(0, half), candidates.slice(half)];
  if (clears([...base, ...a])) return causesOf(clears, a, base);
  if (clears([...base, ...b])) return causesOf(clears, b, base);
  const fromA = causesOf(clears, a, [...base, ...b]);
  return clears([...base, ...fromA]) ? fromA : [...fromA, ...causesOf(clears, b, [...base, ...fromA])];
}

/** Each finding with the overlay entries that cause it and what to do about it. */
function advise(results, overlay, check) {
  const entries = ["tokens", "picks"].flatMap((kind) => (overlay[kind] ?? []).map((e) => ({ e, key: entryKey[kind](e) })));
  const cache = new Map();
  const without = (dropped) => {
    const name = dropped.map((d) => d.key).sort().join();
    if (!cache.has(name)) {
      const gone = new Set(dropped.map((d) => d.e));
      const rest = { ...overlay, tokens: (overlay.tokens ?? []).filter((e) => !gone.has(e)), picks: (overlay.picks ?? []).filter((e) => !gone.has(e)) };
      cache.set(name, new Set(check(rest).results.flatMap((r) => r.findings)));
    }
    return cache.get(name);
  };
  return results.map(({ rule, findings }) => ({
    rule,
    findings: findings.map((finding) => {
      const clears = (group) => !without(group).has(finding);
      const causes = entries.length && clears(entries) ? causesOf(clears, entries) : [];
      const named = causes.length ? `Entry: ${causes.map((x) => x.key).join(", ")}.` : "";
      return [finding, named, ADVICE[rule] ?? ""].filter(Boolean).join(" ");
    }),
  }));
}

/**
 * Join a source and an overlay, and check the result (ADR-002 section 3). No file access.
 * Returns { ok, problems, results, scheme, text, hash, review }. problems are overlay problems; results are
 * the scheme rules. When the overlay fails its schema or its problems, nothing else runs.
 */
export function joinProject({ source, overlay, g, stored, raised = [], validate, validateOverlay, started }) {
  if (!validateOverlay(overlay)) {
    const problems = (validateOverlay.errors ?? []).map((e) => `${PROJECT_FILES.overlay} ${e.instancePath || "/"} ${e.message}`);
    return { ok: false, problems, results: [] };
  }
  const problems = overlayProblems(source, overlay, g);
  if (problems.length) return { ok: false, problems, results: [] };
  const measured = measuredRules(source, g, started);
  const check = (o) => {
    const scheme = applyOverlay(source, o, g);
    // A value the overlay sets itself may differ from what its record generates.
    const set = new Set((o.tokens ?? []).map((e) => e.path));
    const rules = measured(o, scheme);
    const results = [...checkScheme(scheme, { grammar: g, validate, stored, set }), { rule: "measured rules hold", findings: rules.refused }];
    return { scheme, results, broken: rules.broken };
  };
  const checked = check(overlay);
  const { scheme } = checked;
  const results = advise(checked.results, overlay, check);
  const { text, hash } = builtText(scheme);
  const review = { ...reviewList(source, overlay, g, raised), broken: checked.broken };
  return { ok: results.every((r) => !r.findings.length), problems, results, scheme, text, hash, review };
}

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

/** The values one more changed answer would move in the project at dir, from and to. */
export function projectValues(dir, { question, option }, { roots: shipped = assetRoots() } = {}) {
  const roots = ownRoots(dir, shipped);
  const { overlay } = readOverlay(dir);
  const g = grammar(roots);
  const source = sourceFor(overlay, roots);
  const own = source.answers.find((a) => a.question === question);
  const others = (overlay.answers ?? []).filter((a) => a.question !== question);
  const next = own?.option === option ? others : [...others, { question, option, why: "A planned change.", because: [question] }];
  return movedValues(applyOverlay(source, overlay, g), applyOverlay(source, { ...overlay, answers: next }, g));
}

/**
 * What tokens/build.mjs lays over tokens/src: every token overlay.json names, and any other value the
 * joined scheme has and its source does not. A named token is listed even when it equals the source's
 * value, because tokens/src may hold another one (a hand edit, or an older source before an upgrade).
 * Each is { tier, brand?, mode?, path, type, from, value }; from is the source's value.
 */
export function tokenChanges(source, scheme, overlay) {
  const out = [];
  const named = new Set([
    ...(overlay.tokens ?? []).map((e) => e.path),
    ...(overlay.picks ?? []).map((e) => `brands.${e.brand}.theme.${e.mode}.${e.token.replace(/^theme\./, "")}`),
  ]);
  const compare = (at, prefix, before, after) => {
    const old = new Map(flatTokens(before));
    for (const [path, token] of flatTokens(after)) {
      const from = old.get(path)?.$value;
      if (named.has(`${prefix}.${path}`) || JSON.stringify(from) !== JSON.stringify(token.$value))
        out.push({ ...at, path, type: token.$type, from, value: token.$value });
    }
  };
  // The overlay schema takes no content.* path, so the voice tokens never differ.
  for (const tier of ["primitive", "semantic", "component"]) compare({ tier }, tier, source.tokens[tier], scheme.tokens[tier]);
  for (const [brand, def] of Object.entries(scheme.tokens.brands))
    for (const mode of MODES)
      compare({ tier: "theme", brand, mode }, `brands.${brand}.theme.${mode}`, source.tokens.brands[brand]?.theme?.[mode], def.theme?.[mode]);
  return out;
}

/** What a project's own token build cannot do yet, one line each. */
function tokenBuildWarnings(dir, changes) {
  const script = join(dir, "tokens", "build.mjs");
  if (!changes.length || !existsSync(script) || readFileSync(script, "utf8").includes("overlay.tokens.json")) return [];
  return [
    "tokens/build.mjs is from an older open-ds, so the CSS may not show the values overlay.json changes. Do not replace that file alone: the rest of the project is as old. Make a new project with your overlay: open-ds export --out <folder>, then open-ds create <new folder> --from <folder>. Copy over any edits you made by hand.",
  ];
}

/** The project's lockfile, or null when it has none. */
export function readLock(dir) {
  const path = join(dir, PROJECT_FILES.lock);
  return existsSync(path) ? readJson(path) : null;
}

/** True when dir holds a project with an overlay. */
export const isOverlayProject = (dir) => existsSync(join(dir, PROJECT_FILES.overlay));

/** The project's overlay and its text. Fails with a plain message when the file is not JSON. */
export function readOverlay(dir) {
  const path = join(dir, PROJECT_FILES.overlay);
  if (!existsSync(path))
    throw new Error(`No ${PROJECT_FILES.overlay} in ${dir}. Run "open-ds create" for a new project, or "open-ds upgrade" in an older one.`);
  const text = readFileSync(path, "utf8");
  try {
    return { overlay: JSON.parse(text), text };
  } catch (error) {
    throw new Error(`${PROJECT_FILES.overlay} is not valid JSON: ${error.message}. Fix the file, then run: open-ds build`);
  }
}

/** The source scheme an overlay names, from the installed package. Fails when the versions differ. */
export function sourceFor(overlay, roots = assetRoots()) {
  const source = loadScheme(overlay.source.scheme, roots);
  if (source.version !== overlay.source.version)
    throw new Error(
      `${PROJECT_FILES.overlay} is written against ${source.id} ${overlay.source.version}, and this open-ds has ${source.version}. Run: open-ds upgrade`,
    );
  return source;
}

/** The join of a project with its own scheme: the scheme rules, then the rules its own copy must keep. */
function joinOwn(dir, roots, joined) {
  let checks;
  try {
    checks = ownChecks(dir, roots);
  } catch (e) {
    return { ok: false, problems: brokenFiles(dir, roots, e), results: [] };
  }
  const fixed = checks.results.flatMap((x) => x.findings);
  let r;
  try {
    r = joined(checks.started);
  } catch (e) {
    // A file the checks already name may stop the join. With nothing named, say what stopped it.
    const problems = fixed.length ? [] : brokenFiles(dir, roots, e);
    return { ok: false, problems, results: checks.results };
  }
  // The fixed rules come first: they name the cause of what the other rules then find.
  const results = [...checks.results, ...(r.scheme ? nameFiles(r.results, r.scheme, roots) : r.results)];
  const ok = r.problems.length === 0 && results.every((x) => !x.findings.length);
  return { ...r, results, ok, review: r.review && { ...r.review, added: checks.added } };
}

/**
 * Build a project: join its source and overlay.json, check the result, and write build/scheme.json and
 * open-ds.lock. A failed check writes nothing. raised replaces the lockfile's raised items; by default
 * they stay. A source that differs from the lockfile's fails, because only an upgrade may move it;
 * newSource lets the upgrade through. Returns joinProject's result with { lock, written }.
 */
export function buildProject(dir, { roots: shipped = assetRoots(), raised, newSource = false } = {}) {
  // A project with its own scheme reads it, and its grammar, from the project.
  const own = ownRecord(dir);
  const roots = ownRoots(dir, shipped);
  const { overlay, text: overlayText } = readOverlay(dir);
  let g;
  let source;
  try {
    g = grammar(roots);
    source = sourceFor(overlay, roots);
  } catch (e) {
    // A file that is not JSON already says which, so it goes on as it is.
    if (!own || e.message.includes("is not JSON")) throw e;
    return { ok: false, problems: brokenFiles(dir, roots, e), results: [], written: [], warnings: [] };
  }
  const before = readLock(dir);
  if (!newSource && !own && before && before.chain?.[0]?.sha256 !== sha256(json(source)))
    throw new Error(
      `The installed open-ds ${packageInfo().version} has a different ${source.id} source than ${PROJECT_FILES.lock} (open-ds ${before.package?.version}). Run: open-ds upgrade`,
    );
  // A damaged record stops the build here, before anything is written.
  readRecord(dir);
  const keep = raised ?? before?.raised ?? [];
  const joined = (started) =>
    joinProject({
      source,
      overlay,
      g,
      stored: storedScheme(source.id, roots),
      raised: keep,
      validate: schemeValidator(roots),
      validateOverlay: overlayValidator(roots),
      started,
    });
  const r = own ? joinOwn(dir, roots, joined) : joined();
  if (!r.ok) return { ...r, written: [], warnings: [] };
  const lock = lockFor({ source, g, overlay, overlayText, builtHash: r.hash, raised: keep });
  mkdirSync(join(dir, dirname(PROJECT_FILES.built)), { recursive: true });
  writeFileSync(join(dir, PROJECT_FILES.built), r.text);
  writeFileSync(join(dir, PROJECT_FILES.lock), json(lock));
  const changes = tokenChanges(source, r.scheme, overlay);
  writeFileSync(
    join(dir, PROJECT_FILES.values),
    json({ $comment: "Written by open-ds build. The token values overlay.json changes; tokens/build.mjs lays them over tokens/src.", values: changes }),
  );
  // Your own scheme is the source of tokens/src: it moves with it, and a hand edit there stays and is named.
  let tokenWarnings = [];
  const tokenWritten = [];
  if (own) {
    const last = join(dir, OWN.source);
    const plan = planTokenSource(dir, { oldSource: readJson(last), newSource: source, oldGrammar: g, newGrammar: g, id: source.id });
    writeTokenSource(dir, plan.writes);
    writeFileSync(last, json(source));
    tokenWritten.push(...Object.keys(plan.writes));
    tokenWarnings = plan.edited.map((e) => `Your edit in tokens/src stays, and wins over your scheme: ${e}. Move it into schemes/ and undo it there.`);
  }
  // The docs pages and agent files follow the joined scheme. create has no open-ds.json yet here, and
  // writes them itself.
  const record = join(dir, "open-ds.json");
  let pages = { written: [], stale: [] };
  if (existsSync(record)) {
    const { components = componentsFor(r.scheme, roots), brand } = readJson(record);
    pages = refreshGenerated(dir, generatedFiles(r.scheme, g, roots, { components, brand }));
  }
  return {
    ...r,
    lock,
    written: [PROJECT_FILES.built, PROJECT_FILES.lock, PROJECT_FILES.values, ...tokenWritten, ...pages.written],
    warnings: [...tokenWarnings, ...tokenBuildWarnings(dir, changes), ...staleWarnings(dir, pages.stale)],
    stale: pages.stale,
  };
}

/**
 * The joined scheme of a project, from build/scheme.json. null when dir is not a project with an overlay
 * and a lockfile. Fails with "Out of date" when the overlay or the built file changed after the last build.
 */
export function projectScheme(dir) {
  const lock = readLock(dir);
  if (!lock || !isOverlayProject(dir)) return null;
  const builtPath = join(dir, PROJECT_FILES.built);
  const overlayText = readFileSync(join(dir, PROJECT_FILES.overlay), "utf8");
  if (sha256(overlayText) !== lock.overlay.sha256)
    throw new Error(`Out of date: ${PROJECT_FILES.overlay} changed after the last build. Run: open-ds build`);
  if (!existsSync(builtPath)) throw new Error(`Out of date: ${PROJECT_FILES.built} is missing. Run: open-ds build`);
  const text = readFileSync(builtPath, "utf8");
  if (sha256(text) !== lock.built.sha256)
    throw new Error(`Out of date: ${PROJECT_FILES.built} does not match ${PROJECT_FILES.lock}. Do not edit it by hand. Run: open-ds build`);
  return JSON.parse(text);
}
