// The overlay: the user's layer on top of a source scheme (ADR-002 sections 4 and 5). It holds changed
// answers, then changed picks, usage rules and tokens, each with a why and a because. This module joins a
// source and an overlay, and lists what a changed answer asks the user to review. It reads no files.

import { movedValues, withAnswerValues } from "./answer-values.mjs";
import { flatTokens, themeTokens, tokenAt } from "./tokens.mjs";
import { addOption } from "./type-space-generated.mjs";
import { planChange } from "./tools.mjs";
import { questions } from "./schemes.mjs";

/** The kinds of overlay entry, in the order the build applies them. */
export const ENTRY_KINDS = ["answers", "picks", "usage", "tokens"];

/** The theme modes a pick can name. */
export const MODES = ["base", "light", "dark"];

/** The why of an entry that an upgrade carried over from an older project's scheme.json. */
export const CARRIED_WHY = "carried over from scheme.json";

/** The overlay of a project that changes nothing: the scheme is its source. */
export function emptyOverlay(source) {
  return {
    $comment:
      "Your changes to the source scheme. Each entry has a why and a because. Edit this file, then run: npm run tokens.",
    source: { scheme: source.id, version: source.version },
    answers: [],
    picks: [],
    usage: [],
    tokens: [],
    reviewed: [],
  };
}

/** The reviewed items kept with a reason: { id, why, because }. A bare id is not kept: it closes nothing. */
export const keptEntries = (overlay) => (overlay.reviewed ?? []).filter((r) => typeof r === "object");

/** The id of a reviewed item in either form. */
export const reviewedId = (r) => (typeof r === "string" ? r : r.id);

/** The theme path of a pick: "theme.radius.control" is radius.control in the brand's theme. */
const pickPath = (token) => token.replace(/^theme\./, "");

/** The key of each overlay entry, the same id the review list uses: usage:card, pick:default/base/radius.control. */
export const entryKey = {
  answers: (e) => `answer:${e.question}`,
  picks: (e) => `pick:${e.brand}/${e.mode}/${pickPath(e.token)}`,
  usage: (e) => `usage:${e.situation}`,
  tokens: (e) => `token:${e.path}`,
};

/** The source's value under an overlay entry's key, or undefined when the source has none. */
export function sourceValue(source, kind, entry) {
  if (kind === "answers") {
    const a = source.answers.find((x) => x.question === entry.question);
    return a && { option: a.option, why: a.why };
  }
  if (kind === "usage") {
    const u = source.usage.find((x) => x.situation === entry.situation);
    return u && { use: u.use, not: u.not, why: u.why };
  }
  const t =
    kind === "picks"
      ? tokenAt(source.tokens.brands[entry.brand]?.theme?.[entry.mode] ?? {}, pickPath(entry.token))
      : tokenAt(source.tokens, entry.path);
  return t && { value: t.$value, why: t.$extensions?.["open-ds"]?.why };
}

/**
 * The overlay schema's errors in words. A blank why is one line that says so, without the other errors
 * the same entry raises (a reviewed entry may also be a bare id, so Ajv asks for a string).
 */
export function overlaySchemaProblems(errors = []) {
  const isBlank = (e) => (e.keyword === "pattern" || e.keyword === "minLength") && e.instancePath.endsWith("/why");
  const blank = [...new Set(errors.filter(isBlank).map((e) => e.instancePath))];
  const entries = blank.map((path) => path.slice(0, -"/why".length));
  const others = errors.filter((e) => !blank.includes(e.instancePath) && !entries.includes(e.instancePath));
  return [
    ...blank.map((path) => `overlay.json ${path} is blank. Write the reason.`),
    ...others.map((e) => `overlay.json ${e.instancePath || "/"} ${e.message}`),
  ];
}

/**
 * Every problem with an overlay against its source, one plain line each: a wrong source, an entry for a
 * question, situation, brand, mode or token the source does not have, or a because that cites a question
 * the joined scheme does not answer. [] when the overlay is fine. The JSON Schema checks the shape first.
 */
export function overlayProblems(source, overlay, g) {
  const problems = [];
  if (overlay.source?.scheme !== source.id)
    problems.push(`The overlay's source is "${overlay.source?.scheme}", not "${source.id}".`);
  const qs = questions(g);
  for (const a of overlay.answers ?? []) {
    const q = qs[a.question];
    if (!q) problems.push(`answers: "${a.question}" is not a grammar question.`);
    else if (!q.options.some((o) => o.id === a.option))
      problems.push(`answers: "${a.option}" is not an option of ${a.question}: ${q.options.map((o) => o.id).join(", ")}.`);
  }
  const situations = new Set(g.situations.map((s) => s.id));
  for (const u of overlay.usage ?? [])
    if (!situations.has(u.situation)) problems.push(`usage: "${u.situation}" is not a grammar situation.`);
  for (const p of overlay.picks ?? []) {
    if (!source.tokens.brands[p.brand])
      problems.push(`picks: ${source.id} has no brand "${p.brand}". Brands: ${Object.keys(source.tokens.brands).join(", ")}.`);
    else if (!sourceValue(source, "picks", p))
      problems.push(
        `picks: ${p.brand}/${p.mode} has no theme token ${p.token}. Name one the scheme has: open-ds show ${source.id} lists them. An overlay cannot add a token.`,
      );
  }
  for (const t of overlay.tokens ?? []) {
    const token = tokenAt(source.tokens, t.path);
    if (!token)
      problems.push(`tokens: ${source.id} has no token ${t.path}. Change one the scheme has, or remove the entry. An overlay cannot add a token. For another type size, spacing or control height, set the semantic token that uses it.`);
    else {
      const shape = shapeProblem(token, t.value, source);
      if (shape) problems.push(`${entryKey.tokens(t)}: ${shape}`);
    }
  }
  const answered = new Set([...source.answers.map((a) => a.question), ...(overlay.answers ?? []).map((a) => a.question)]);
  for (const kind of ENTRY_KINDS)
    for (const e of overlay[kind] ?? [])
      for (const b of e.because ?? [])
        if (!answered.has(b)) problems.push(`${entryKey[kind](e)} cites ${b}, which this scheme does not answer.`);
  for (const r of keptEntries(overlay))
    for (const b of r.because)
      if (!answered.has(b)) problems.push(`reviewed: ${r.id} cites ${b}, which this scheme does not answer.`);
  return problems;
}

const isNumber = (v) => typeof v === "number";
const isReference = (v) => typeof v === "string" && /^\{[^}]+\}$/.test(v);
const isLength = (v) => v === 0 || /^(0|-?(\d+|\d*\.\d+)(px|rem|em))$/.test(v);
const isColor = (v) => /^(#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|transparent|(rgba?|hsla?|oklch|oklab|lab|lch)\([^()]*\))$/i.test(v);
// A curve's two x values are times, so they stay between 0 and 1.
const isEasing = (v) => Array.isArray(v) && v.length === 4 && v.every(isNumber) && [v[0], v[2]].every((x) => x >= 0 && x <= 1);

function isShadow(v, exists) {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const length = (x) => (isReference(x) ? exists(x) : isLength(x));
  return (
    ["offsetX", "offsetY", "blur"].every((k) => length(v[k])) &&
    (v.spread === undefined || length(v.spread)) &&
    !String(v.blur).startsWith("-") &&
    (isReference(v.color) ? exists(v.color) : isColor(v.color))
  );
}

/** Why a value does not fit a token's type, with the shape to write, or null. */
function shapeProblem(token, value, source) {
  const exists = (reference) => Boolean(tokenAt(themeTokens(source, Object.keys(source.tokens.brands)[0], "light"), reference.slice(1, -1)));
  // A whole-value link is checked with the rest of the scheme; only links inside a shadow are checked here.
  if (isReference(value)) return null;
  const example = JSON.stringify(token.$value);
  if (token.$type === "cubicBezier")
    return isEasing(value) ? null : `an easing is four numbers, the first and third from 0 to 1, like ${example}, or a {token.path}.`;
  if (token.$type === "shadow") {
    const layers = Array.isArray(value) ? value : [value];
    return layers.length && layers.every((v) => isShadow(v, exists))
      ? null
      : `a shadow has offsetX, offsetY and blur as lengths with a unit, and a color, like ${example}, or is a {token.path}.`;
  }
  return value !== null && typeof value === "object" ? `write a single text or number, like ${example}, or a {token.path}.` : null;
}

const setToken = (node, entry) => {
  node.$value = entry.value;
  node.$extensions = {
    ...node.$extensions,
    "open-ds": { ...node.$extensions?.["open-ds"], why: entry.why, because: entry.because },
  };
};

/**
 * Give a kept item its new reason, and leave its value. An answer keeps its own because: there it names the
 * answers it follows from. An id the scheme has no item for changes nothing.
 */
function keepReason(scheme, { id, why, because }) {
  const [kind, rest] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
  const parts = rest.split("/");
  const reason = (node) => node && Object.assign(node, { why, because });
  if (kind === "answer") {
    const answer = scheme.answers.find((a) => a.question === rest);
    if (answer) answer.why = why;
  } else if (kind === "usage") reason(scheme.usage.find((u) => u.situation === rest));
  else if (kind === "variant") reason(scheme.inventory?.in?.find((c) => c.id === parts[0])?.variants?.[parts[1]]?.[parts[2]]);
  else if (kind === "pick" || kind === "token") {
    const node = kind === "token" ? tokenAt(scheme.tokens, rest) : tokenAt(scheme.tokens.brands[parts[0]]?.theme?.[parts[1]] ?? {}, parts[2] ?? "");
    if (node) node.$extensions = { ...node.$extensions, "open-ds": { ...node.$extensions?.["open-ds"], why, because } };
  }
}

/**
 * The scheme a source and an overlay make: each overlay entry replaces the source's value at its key, and
 * the last entry for a key wins. With an empty overlay, the result equals the source. An overlay with its
 * own id makes a new scheme that keeps the source as a link (ADR-002 section 9).
 */
export function applyOverlay(source, overlay, g) {
  let scheme = structuredClone(source);
  if (overlay.id) scheme.id = overlay.id;
  if (overlay.name) scheme.name = overlay.name;
  if (overlay.id && overlay.version) scheme.version = overlay.version;
  for (const a of overlay.answers ?? []) {
    const at = scheme.answers.find((x) => x.question === a.question);
    const next = { question: a.question, option: a.option, why: a.why, because: a.because ?? at?.because ?? [] };
    if (at) Object.assign(at, next);
    else scheme.answers.push(next);
  }
  // The values a changed answer moves come first, so an entry that sets one of them wins.
  if (g) scheme = withAnswerValues(source, scheme, g);
  for (const u of overlay.usage ?? []) {
    const at = scheme.usage.find((x) => x.situation === u.situation);
    // The source's example shows the source's rule, so a changed rule with no example has none.
    if (at && u.example === undefined) delete at.example;
    if (at) Object.assign(at, u);
    else scheme.usage.push({ ...u });
  }
  for (const p of overlay.picks ?? []) setToken(tokenAt(scheme.tokens.brands[p.brand].theme[p.mode], pickPath(p.token)), p);
  for (const t of overlay.tokens ?? []) {
    setToken(tokenAt(scheme.tokens, t.path), t);
    // A gap, size or line the entry names may need an option the scheme does not have yet.
    if (t.path.startsWith("semantic.")) addOption(scheme.tokens, t.value);
  }
  // A kept item takes its new reason. An entry the user wrote for the same item wins; an entry an upgrade
  // carried over has no real why yet, so the kept reason is it.
  const written = new Set(ENTRY_KINDS.flatMap((kind) => (overlay[kind] ?? []).filter((e) => e.why !== CARRIED_WHY).map((e) => entryKey[kind](e))));
  for (const r of keptEntries(overlay)) if (!written.has(r.id)) keepReason(scheme, r);
  return scheme;
}

/** The theme picks and semantic tokens whose because cites one of the moved answers, as review items. */
function citing(source, moved) {
  const items = [];
  const cites = (t) => (t.$extensions?.["open-ds"]?.because ?? []).some((b) => moved.has(b));
  for (const [brand, def] of Object.entries(source.tokens.brands))
    for (const mode of MODES)
      for (const [path, t] of flatTokens(def.theme?.[mode]))
        if (cites(t)) items.push({ id: `pick:${brand}/${mode}/${path}`, kind: "pick", what: `the ${brand} ${mode} pick for theme.${path}` });
  for (const [path, t] of flatTokens(source.tokens.semantic))
    if (cites(t)) items.push({ id: `token:semantic.${path}`, kind: "token", what: `the semantic token ${path}` });
  return items;
}

/**
 * null, or what to warn about when answers changed and no value or rule moved: { answers, kept }. kept are
 * the reviewed items whose why still speaks of an old option. A bare id has the source's why, written for
 * the old option; a reason speaks of it when it names that option.
 */
function unmoved(source, overlay, g, values, groups) {
  const changed = groups.filter((group) => group.to !== undefined);
  const ruleMoved = (overlay.usage ?? []).some((u) => {
    const was = source.usage.find((x) => x.situation === u.situation);
    // The built rule keeps what the entry leaves out, so compare that one.
    return !was || was.use !== u.use || was.not !== (u.not ?? was.not);
  });
  if (!changed.length || values.length || ruleMoved) return null;
  const old = changed.flatMap((group) => {
    const option = questions(g)[group.answer]?.options.find((o) => o.id === group.from);
    return option ? [option.id, option.label] : [];
  });
  const names = (why) => old.some((word) => new RegExp(`(?<![\\w-])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "i").test(why));
  const listed = new Set(changed.flatMap((group) => group.items.map((i) => i.id)));
  // An item the overlay edits has the entry's why, not the old one.
  const edited = new Set(ENTRY_KINDS.flatMap((kind) => (overlay[kind] ?? []).map((e) => entryKey[kind](e))));
  const kept = (overlay.reviewed ?? [])
    .filter((r) => listed.has(reviewedId(r)) && !edited.has(reviewedId(r)) && (typeof r === "string" || names(r.why)))
    .map(reviewedId);
  return { answers: changed.map((group) => group.answer), kept };
}

/**
 * The review list (ADR-002 section 5). For each overlay answer that differs from the source, planChange
 * names what cites it: the answers that follow from it, the usage rules, the variants, and the picks and
 * tokens. Each item stays open until the overlay edits it or keeps it in reviewed with a reason. raised holds items a
 * tool put on the list, such as a new grammar question after an upgrade. Entries an upgrade carried over
 * stay open until the user confirms them. Grouped by answer.
 * values are what the whole overlay changes, each once, with the value the project gets. None is open.
 * Returns { values: [{ path, from, to }], groups: [{ answer, from, to, items: [{ id, kind, what, open }] }], open, total }.
 */
export function reviewList(source, overlay, g, raised = []) {
  const reviewed = new Set(keptEntries(overlay).map((r) => r.id));
  const bare = new Set((overlay.reviewed ?? []).filter((r) => typeof r === "string"));
  const edited = new Set(ENTRY_KINDS.flatMap((kind) => (overlay[kind] ?? []).map((e) => entryKey[kind](e))));
  const isOpen = (id) => !reviewed.has(id) && !edited.has(id);
  const values = movedValues(source, applyOverlay(source, overlay, g));
  const shifted = new Set(values.map((v) => `token:${v.path}`));
  const groups = [];
  for (const a of overlay.answers ?? []) {
    const plan = planChange(source, g, { question: a.question, option: a.option });
    if (plan.same) continue;
    const moved = new Set([a.question, ...plan.follows.map((f) => f.question)]);
    const items = [
      ...plan.follows.map((f) => ({ id: `answer:${f.question}`, kind: "answer", what: `${f.text} (now ${f.answer})` })),
      ...plan.rules.map((r) => ({ id: `usage:${r.situation}`, kind: "usage", what: `the rule for ${r.situation} (now ${r.now})` })),
      ...plan.variants.map((v) => ({
        id: `variant:${v.component}/${v.axis}/${v.variant}`,
        kind: "variant",
        what: `${v.component} ${v.axis}=${v.variant}`,
      })),
      ...citing(source, moved).filter((i) => !shifted.has(i.id)),
    ];
    groups.push({
      answer: a.question,
      from: plan.from?.option,
      to: plan.to.option,
      items: items.map((i) => ({ ...i, open: isOpen(i.id) })),
    });
  }
  const carried = ENTRY_KINDS.flatMap((kind) =>
    (overlay[kind] ?? [])
      .filter((e) => e.why === CARRIED_WHY)
      .map((e) => ({ id: entryKey[kind](e), kind: "carried", what: `${entryKey[kind](e)}: write a real why` })),
  );
  if (carried.length) groups.push({ answer: "carried over", items: carried.map((i) => ({ ...i, open: !reviewed.has(i.id) })) });
  if (raised.length) groups.push({ answer: "raised by a tool", items: raised.map((i) => ({ ...i, open: isOpen(i.id) })) });
  const all = groups.flatMap((x) => x.items);
  for (const i of all) if (i.open && bare.has(i.id)) i.noReason = true;
  return { values, groups, unmoved: unmoved(source, overlay, g, values, groups), open: all.filter((i) => i.open).length, total: all.length };
}
