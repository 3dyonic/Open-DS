// The decision graph, one engine for every scope that records roles. A token inherits its
// explanation down a chain, so nothing here is typed per token: its role (from its mapping entry), the
// role's jobs, its rule, the connections it takes part in and its value. Color is a hue scale, a slot on
// it, a pair and the connections between colors. Type is one base and one ratio, a step per text role and
// a line kind. Spacing is one base and a multiple per use case, and the component map's rhythm. Shape and
// elevation keep their connections as the scope's relations (shape-elevation.mjs); motion keeps its limits
// in the scope's families (motion.mjs). The grammar holds the data: each
// mapping entry's roles and rule, semantics.variants (a color slot and its step), semantics.connections
// (comes-from, pairs-with, stays-apart) and each scope relation with a kind. This module reads them,
// measures what they promise, and writes the reason sentence in the grammar's reason form.
// No file access: the caller passes the scheme and the grammar.
import { aliasChain, owns, tokenIndex } from "./lands.mjs";
import { oklab, oklabDistance } from "./quality/color.mjs";
import { MUTED_FLOOR, textFloorOf } from "./quality/relations.mjs";
import { checkMotion, familyOf, ms } from "./motion.mjs";
import { questions } from "./schemes.mjs";
import { grammarRelations, relationResults } from "./shape-elevation.mjs";
import { MULTIPLIERS, steps as mapSteps } from "./spacing-map.mjs";
import { baseOf, controlHeights, onGrid } from "./spacing-use-cases.mjs";
import { contrastRatio } from "./token-measure.mjs";
import { flatTokens } from "./tokens.mjs";
import { pairsIn, toneRole } from "./tones.mjs";
import { decidersOf, mappingOf, matches, writtenReasons } from "./trace.mjs";
import { KINDS, lineHeights, plain, sizeOf } from "./type-scale.mjs";
import { recordsOf } from "./type-space-generated.mjs";

const MODES = ["light", "dark"];
// A primitive step: color.<hue>.<light|dark>.<step>.
const PRIMITIVE = /^color\.([a-z-]+)\.(light|dark)\.([0-9a-z]+)$/;
const short = (name) => name.replace(/\.@$/, "");
const covers = (patterns, name) => (patterns ?? []).some((p) => matches(p, short(name)) || matches(p, `${short(name)}.@`));
const r2 = (n) => `${n.toFixed(2).replace(/0$/, "")}:1`;

/** The color role a token plays, from its mapping entry: { property, title, role, jobs: [{ id, title, how }] }, or null. */
export function roleOf(g, name) {
  const entry = mappingOf(g, short(name));
  const role = (entry?.roles ?? []).find((r) => covers(r.tokens, name));
  if (!role) return null;
  const jobs = role.jobs.map((id) => entry.jobs.find((j) => j.id === id)).filter(Boolean);
  return { property: entry.property, title: entry.title, role, jobs };
}

/** A type token's place in its scheme's type record: { spec, role, part, kind }, or null for any other token. */
export function typePlace(scheme, name) {
  const [scope, role, part, ...rest] = short(name).split(".");
  const spec = recordsOf(scheme).type;
  if (scope !== "type" || rest.length || !part || !spec || !(role in spec.steps)) return null;
  return { spec, role, part, kind: lineHeights(spec)[role].kind };
}

/** The motion scope's families (productive, expressive), or null. */
const familiesOf = (g) => (g.scopes ?? []).find((s) => s.id === "motion")?.families ?? null;

/** The kind a token's jobs may be named after: a type token's line kind, a motion token's family. null for any other token. */
function kindOf(scheme, g, name) {
  const place = typePlace(scheme, name);
  if (place) return place.kind;
  return short(name).startsWith("motion.") ? familyOf(scheme, g) : null;
}

/**
 * A role's jobs for one token. A job named after a kind (a line kind: tight, snug, open; a motion family:
 * productive, expressive) stays only for a token of that kind.
 */
function jobsFor(g, jobs, kind) {
  const kinds = [...KINDS, ...(familiesOf(g)?.items ?? []).map((f) => f.id)];
  return jobs.filter((j) => !(kind && kinds.includes(j.id) && j.id !== kind));
}

/** A length in px: "1.1875rem" is 19. null for a value that is no length. */
const pxOf = (v) => (typeof v === "string" && /^[\d.]+(rem|px)$/.test(v) ? parseFloat(v) * (v.endsWith("rem") ? 16 : 1) : null);

/** The group a token or a pattern belongs to: the longest owns entry of a grammar scope that covers it, else its first part. */
function ownerOf(g, name) {
  let best = null;
  for (const scope of g.scopes ?? []) for (const o of scope.owns ?? []) if (owns(name, o) && (!best || o.length > best.length)) best = o;
  return best ?? name.split(".")[0];
}

/**
 * The token groups that play roles (color, type, space, size.row, radius): the group that holds every role's
 * token pattern. A group inside another listed group adds nothing, so it is left out.
 */
export function graphGroups(g) {
  const all = [...new Set((g.mapping ?? []).flatMap((e) => (e.roles ?? []).flatMap((r) => r.tokens.map((t) => ownerOf(g, t)))))];
  return all.filter((a) => !all.some((b) => b !== a && owns(a, b)));
}

/**
 * True when each link of a token's chain must be there: the token sits in a group that plays roles, or a
 * mapping entry covers it. The mapping keeps a token on the graph when its roles go missing.
 */
export const inGraph = (g, name) => graphGroups(g).some((o) => owns(short(name), o)) || mappingOf(g, short(name)) !== null;

/**
 * Every connection: semantics.connections, then each scope relation that has a kind. A relation keeps its
 * record per scheme (scheme.relations) and its check in shape-elevation.mjs; here it is one more connection.
 */
export function allConnections(g) {
  const relations = [...grammarRelations(g).values()]
    .filter((r) => r.kind)
    .map((r) => ({ id: r.id, kind: r.kind, by: "relation", tokens: r.tokens, says: r.says }));
  return [...(g.semantics?.connections?.items ?? []), ...relations];
}

/** The scope relations without a kind that name a token: each is the token's rule, checked like a connection. */
const ruleRelations = (g, name) => [...grammarRelations(g).values()].filter((r) => !r.kind && r.tokens.includes(short(name)));

/**
 * The rules that measure a value, besides a mapping entry's rule: each scope relation without a kind, and
 * the motion family (its limit per duration and its curves per move). The baseline lists their breaks as it
 * lists a connection's. [{ id, kind: "rule", by: "rule", tokens }]
 */
function measuredRules(g) {
  const relations = [...grammarRelations(g).values()].filter((r) => !r.kind).map((r) => ({ id: r.id, kind: "rule", by: "rule", tokens: r.tokens }));
  const f = familiesOf(g);
  const family = f ? [{ id: "motion-family", kind: "rule", by: "rule", tokens: ["motion.duration.*", ...f.moves.map((m) => m.token)] }] : [];
  return [...relations, ...family];
}

/** Every connection and measured rule, as the gate checks them: allConnections, then measuredRules. */
export const checkedConnections = (g) => [...allConnections(g), ...measuredRules(g)];

/**
 * The motion family rule of a motion token in its scheme: { id, says, checks }, or null. A duration takes at
 * most its family's limit; a move's easing takes one of the curves its family allows (motion.mjs).
 */
function familyRule(scheme, g, name, index) {
  const f = familiesOf(g);
  const family = f?.items.find((x) => x.id === familyOf(scheme, g));
  const token = short(name);
  if (!family || !token.startsWith("motion.")) return null;
  const move = f.moves.find((m) => m.token === token);
  const limit = Object.entries(family.max_ms).find(([pattern]) => matches(pattern, token))?.[1];
  if (!move && (limit === undefined || !token.startsWith("motion.duration."))) return null;
  const title = family.title.toLowerCase();
  const says = move
    ? `the ${title} family: the ${move.id} move takes the ${(family.curves[move.id] ?? []).join(" or ")} curve`
    : `the ${title} family: ${token} takes at most ${limit}ms`;
  const checks = checkMotion(scheme, g, { index })
    .results.filter((x) => x.token === token)
    .map((x) => ({ tokens: [x.token], holds: x.holds, says: x.says }));
  return { id: "motion-family", says, checks };
}

/** The measured rules a token follows in one brand and mode: [{ id, says, checks: [{ tokens, holds, says }] }]. */
function rulesOf(scheme, g, name, { brand, mode, index }) {
  const out = ruleRelations(g, name).map((rel) => {
    const records = (scheme.relations ?? []).filter((r) => r.relation === rel.id && r.token === short(name));
    const results = relationResults(scheme, g, { brand, mode, index, records }).results;
    return { id: rel.id, says: rel.says, checks: results.map((x) => ({ tokens: [x.token], holds: x.holds, says: x.says })) };
  });
  const family = familyRule(scheme, g, name, index);
  return family ? [...out, family] : out;
}

/**
 * The slot a colour token's last part names (@, subtle, hover), with the step it sits at, or null. A
 * semantic key's own variant (semantics.keys[].variant) comes first, then the variant its last part names.
 */
export function slotOf(g, name) {
  // Slots are colour steps: a size or space group (size.icon.@) also ends in @ but has no step.
  if (!/^color\./.test(name)) return null;
  const last = name.split(".").at(-1);
  const hasRule = (v) => !!(v?.step || v?.from);
  const own = (g.semantics?.keys ?? []).find((k) => k.id === name || k.id === short(name))?.variant;
  // The key's own rule keeps the slot's id, so a listed gap of the slot names the same rule.
  if (hasRule(own)) return { id: last, ...own };
  return (g.semantics?.variants?.items ?? []).find((v) => v.id === last && hasRule(v)) ?? null;
}

/**
 * The connections a token takes part in, from semantics.connections. A pairs-with holds every fill and
 * text of the tone pairs, and the fills its also list names. The tokens a pairs-with or a stays-apart
 * measures against (its from list: a control box, an icon, a gap) take part too. A token that comes from the hue of its @
 * also takes part in each stays-apart by hue of that @: it shares the hue, so it shares the clash. Such
 * a connection carries via, the token it comes through.
 */
export function connectionsOf(g, name) {
  const keys = new Map((g.semantics?.keys ?? []).map((k) => [k.id, k]));
  const fills = new Set((g.semantics?.tones?.fills ?? []).map((f) => f.id));
  const items = allConnections(g);
  const inAlso = (c, n) => (c.also ?? []).some((a) => covers(a.fills, n) || a.text === n);
  const inPairs = (c, n) => fills.has(n) || toneRole(n) || keys.get(n)?.pairs?.on || [...keys.values()].some((k) => k.pairs?.on?.includes(n)) || inAlso(c, n);
  const full = keys.has(name) ? name : keys.has(`${name}.@`) ? `${name}.@` : name;
  const takesPart = (c, n) => covers(c.tokens, n) || (c.kind !== "comes-from" && Array.isArray(c.from) && covers(c.from, n));
  const own = items.filter((c) => (c.kind === "pairs-with" && c.pairs ? inPairs(c, full) : takesPart(c, name)));
  const sources = items
    .filter((c) => c.kind === "comes-from" && c.match === "hue" && c.from === "@" && covers(c.tokens, name))
    .map(() => `${short(name).split(".").slice(0, -1).join(".")}.@`);
  const inherited = sources.flatMap((via) =>
    items.filter((c) => c.kind === "stays-apart" && c.by === "hue" && !own.includes(c) && takesPart(c, via)).map((c) => ({ ...c, via: short(via) })),
  );
  return [...own, ...inherited];
}

// The grammar floors text at the AA text floor (4.5:1) and icons, edges and marks at 3:1
// (semantics.tones.sets). A pair floored below the AA text floor is not text.
const AA_TEXT_FLOOR = textFloorOf({});

/**
 * The floor one pair keeps in a scheme. A text pair takes the scheme's text floor (textFloorOf, from its
 * accessibility answer), or its own floor when that is higher. Muted text keeps AA (MUTED_FLOOR), so it
 * still looks secondary. A pair that is not text keeps its own floor.
 */
export function pairFloor(scheme, { key, contrast }) {
  if (contrast < AA_TEXT_FLOOR) return contrast;
  const answers = Object.fromEntries((scheme.answers ?? []).map((a) => [a.question, a.option]));
  return Math.max(contrast, key === "color.text.muted" ? MUTED_FLOOR : textFloorOf(answers));
}

/** The pairs an also list adds in one brand and mode: [{ key, on, contrast }]. The contrast is the text's own pair floor. */
function alsoPairs(g, c, names) {
  const keys = new Map((g.semantics?.keys ?? []).map((k) => [k.id, k]));
  return (c.also ?? []).flatMap((a) =>
    names.filter((n) => covers(a.fills, n)).map((on) => ({ key: a.text, on, contrast: keys.get(a.text)?.pairs?.contrast ?? null })),
  ).filter((p) => p.contrast);
}

/** Where a token's value ends in one brand and mode: { value, hue, side, step, hops }. hue is null for a value off every scale. */
export function placeOf(index, name) {
  const { hops, value } = aliasChain(index, name);
  const end = [...hops].reverse().find((h) => PRIMITIVE.test(h));
  const [, hue, side, step] = end?.match(PRIMITIVE) ?? [];
  return { value, hue: hue ?? null, side: side ?? null, step: step ?? null, hops: [name, ...hops] };
}

/** One token index per brand and mode, built when first asked for. The caller owns the cache. */
export function indexesOf(scheme) {
  const built = new Map();
  return (brand, mode) => {
    const key = `${brand}/${mode}`;
    if (!built.has(key)) built.set(key, tokenIndex(scheme, { brand, mode }));
    return built.get(key);
  };
}

// The contrast a step distance promises: the largest promise the distance reaches, or null.
const promised = (promise, apart) =>
  [...(promise ?? [])].sort((a, b) => b.apart - a.apart).find((p) => apart >= p.apart)?.contrast ?? null;
const stepNumber = (p) => (/^\d+$/.test(p.step ?? "") ? Number(p.step) : null);
const lightness = (hex) => (/^#[0-9a-f]{6}/i.test(hex ?? "") ? oklab(String(hex).slice(0, 7))[0] : null);

/**
 * The wait a scheme records on one of these tokens in a brand and mode: $extensions["open-ds"].waits on the
 * semantic token itself, or on its theme pick (the mode's, else the base's). { for, why, approved_by }, or
 * null. A wait covers every connection and rule of its token; only one with approved_by lets a break pass.
 */
export function waitsOf(index, tokens) {
  const waitOn = (token) => token?.$extensions?.["open-ds"]?.waits ?? null;
  const pickOf = (token) => {
    const path = String(token?.$value ?? "").match(/^\{(theme\..+)\}$/)?.[1];
    return path ? index.byPath.get(path) : undefined;
  };
  for (const t of tokens) {
    const token = index.byPath.get(t) ?? index.byPath.get(`${t}.@`);
    const wait = waitOn(token) ?? waitOn(pickOf(token));
    if (wait) return wait;
  }
  return null;
}

/** True when a wait names who approved it: a person or a role. */
export const approvedWait = (wait) => typeof wait?.approved_by === "string" && wait.approved_by.trim() !== "";

/**
 * The checks of one connection in one brand and mode, for every token it holds or only for name. A check
 * that does not hold carries the wait of its tokens (waitsOf). [{ connection, kind, theme, tokens: [a, b], holds, waits, says }]
 */
export function connectionChecks(scheme, g, c, { brand, mode, index, name = null }) {
  if (c.modes && !c.modes.includes(mode)) return [];
  const measure = MEASURES[c.match ?? c.by];
  const checks = measure ? measure(scheme, g, c, { brand, mode, theme: `${brand}/${mode}`, index, name }) : colorChecks(scheme, g, c, { brand, mode, index, name });
  return checks.map((x) => {
    const waits = x.holds || x.waits ? null : waitsOf(index, x.tokens);
    return waits ? { ...x, waits } : x;
  });
}

/** The checks of one color connection: comes-from, pairs-with and stays-apart, in connectionChecks' shape. */
function colorChecks(scheme, g, c, { brand, mode, index, name }) {
  const theme = `${brand}/${mode}`;
  const names = flatTokens(scheme.tokens.semantic)
    .filter(([, t]) => !t.$deprecated)
    .map(([p]) => p);
  const has = new Set(names);
  const out = [];
  const add = (tokens, holds, says, waits = null) => out.push({ connection: c.id, kind: c.kind, theme, tokens, holds, ...(waits && { waits }), says });
  const mine = (n) => !name || short(n) === short(name);
  const place = (n) => placeOf(index, n);
  // Every step of a scale in order, 0 to 950: the neutral steps hold every step a hue has.
  const order = g.semantics?.neutral?.steps ?? [];

  if (c.kind === "comes-from") {
    for (const n of names.filter((x) => covers(c.tokens, x) && mine(x))) {
      const at = place(n);
      if (c.match === "chain") {
        const from = at.hops.find((h) => [c.from].flat().some((p) => matches(p, h)));
        const want = [c.from].flat().join(" or ");
        add([short(n), from ?? want], !!from, from ? `${short(n)} reads ${from}` : `${short(n)} does not read ${want}: it ends at ${at.hops.at(-1)}`);
        continue;
      }
      const source = c.from === "@" ? `${n.split(".").slice(0, -1).join(".")}.@` : c.from;
      if (!has.has(source)) continue;
      const src = place(source);
      const sameHue = at.hue !== null && at.hue === src.hue;
      const gap = Math.abs(order.indexOf(at.step) - order.indexOf(src.step));
      const holds = sameHue && (!c.steps || gap === c.steps);
      const where = `${at.hue}.${at.side}.${at.step} from ${src.hue}.${src.side}.${src.step}`;
      add([short(n), short(source)], holds, `${short(n)} is ${where}${c.steps ? `, ${gap} step${gap === 1 ? "" : "s"} on` : ""}`);
    }
  } else if (c.kind === "pairs-with") {
    for (const p of [...pairsIn(g, scheme, brand, mode), ...alsoPairs(g, c, names)]) {
      if (name && !mine(p.key) && !mine(p.on)) continue;
      const [a, b] = [place(p.key), place(p.on)];
      const ratio = contrastRatio(a.value, b.value);
      if (ratio === null) continue;
      const [sa, sb] = [stepNumber(a), stepNumber(b)];
      // A step promise holds between steps of one side: the light scales, or the dark ones.
      const apart = sa !== null && sb !== null && a.side === b.side ? Math.abs(sa - sb) : null;
      const promise = apart === null ? null : promised(c.promise, apart);
      const rule = apart === null ? "" : `; ${apart} steps apart${promise ? ` promise ${promise}:1` : " promise no floor"}`;
      const floor = pairFloor(scheme, p);
      add([short(p.key), short(p.on)], ratio >= floor, `${short(p.key)} on ${short(p.on)} is ${r2(ratio)}, floor ${floor}:1${rule}`, p.waits);
      out.at(-1).floor = floor;
    }
  } else if (c.kind === "stays-apart" && c.by === "order") {
    const rungs = c.tokens.filter((t) => has.has(t) && typeof place(t).value === "string");
    for (let i = 1; i < rungs.length; i++) {
      const [lo, hi] = [rungs[i - 1], rungs[i]];
      if (name && !mine(lo) && !mine(hi)) continue;
      const [a, b] = [lightness(place(lo).value), lightness(place(hi).value)];
      add([lo, hi], a !== null && b !== null && a < b, `${lo} lightness ${a?.toFixed(3)} < ${hi} ${b?.toFixed(3)}`);
    }
  } else if (c.kind === "stays-apart") {
    const left = names.filter((x) => covers(c.tokens, x));
    const right = names.filter((x) => covers(c.from, x));
    for (const a of left)
      for (const b of right) {
        if (name && !mine(a) && !mine(b)) continue;
        const [pa, pb] = [place(a), place(b)];
        if (c.by === "hue") {
          const same = pa.hue !== null && pa.hue === pb.hue;
          add([short(a), short(b)], !same, same ? `${short(a)} and ${short(b)} share the ${pa.hue} hue` : `${short(a)} is ${pa.hue}, ${short(b)} is ${pb.hue}`);
          if (same) out.at(-1).hue = pa.hue;
        } else if (c.by === "delta-e") {
          const d = oklabDistance(String(pa.value).slice(0, 7), String(pb.value).slice(0, 7)) * 100;
          add([short(a), short(b)], d >= c.min_delta_e, `${short(a)} and ${short(b)} are ΔE ${d.toFixed(1)} apart, need ${c.min_delta_e}`);
        }
      }
  }
  return out;
}

/**
 * The checks of one type connection, for every token it holds or only for name, measured on the scheme's
 * type record (cli/src/type-scale.mjs) and the values the tokens resolve to. [] when the scheme keeps no
 * type record. Same shape as the color checks.
 */
function typeChecks(scheme, g, c, { theme, index, name }) {
  const spec = recordsOf(scheme).type;
  if (!spec) return [];
  const out = [];
  const add = (tokens, holds, says) => out.push({ connection: c.id, kind: c.kind, theme, tokens, holds, says });
  const value = (n) => aliasChain(index, n).value;
  const lines = lineHeights(spec);
  const roles = Object.keys(spec.steps);
  const tokenOf = (role, part) => `type.${role}.${part}`;
  const mine = (...tokens) => !name || tokens.includes(short(name));
  const names = new Set(flatTokens(scheme.tokens.semantic).map(([p]) => short(p)));
  const held = roles.filter((role) => c.tokens.some((p) => names.has(tokenOf(role, p.split(".").at(-1))) && matches(p, tokenOf(role, p.split(".").at(-1)))));
  // A line's height in px: a ratio times the size, or the line box.
  const linePx = (role) => {
    const v = value(tokenOf(role, "line-height"));
    return typeof v === "number" ? v * (pxOf(value(tokenOf(role, "font-size"))) ?? 0) : pxOf(v);
  };
  const m = c.match ?? c.by;
  if (m === "scale")
    for (const role of held.filter((r) => mine(tokenOf(r, "font-size")))) {
      const t = tokenOf(role, "font-size");
      const want = sizeOf(spec, role);
      const px = pxOf(value(t));
      const how = want.snapped ? `snapped to the ${want.snapped}px grid` : "rounded to whole px";
      add([t], px === want.px, `${t} is ${plain(px)}px; ${spec.base} × ${spec.ratio}^${spec.steps[role]} = ${plain(want.exact)}px, ${how}, gives ${want.px}px`);
    }
  else if (m === "line-kind")
    for (const role of held.filter((r) => mine(tokenOf(r, "line-height")))) {
      const t = tokenOf(role, "line-height");
      const { kind, ratio, grid, px } = lines[role];
      const v = value(t);
      const holds = grid ? pxOf(v) === px : v === ratio;
      const want = grid ? `${px}px, the ${kind} ratio ${ratio} × the size, snapped to the ${grid}px grid` : `${ratio}, the ${kind} ratio`;
      add([t], holds, `${t} is ${typeof v === "number" ? v : `${plain(pxOf(v))}px`}; its ${kind} line kind gives ${want}`);
    }
  else if (m === "ratio-step") {
    // Each role against every role one step below it. Every pair counts, with or without an asked token, so
    // the gate and a token's card see the same pairs: two roles on one step can still resolve to two sizes.
    const steps = [...new Set(held.map((r) => spec.steps[r]))].sort((a, b) => a - b);
    for (let i = 1; i < steps.length; i++) {
      const pairs = held.filter((r) => spec.steps[r] === steps[i]).flatMap((hi) => held.filter((r) => spec.steps[r] === steps[i - 1]).map((lo) => [tokenOf(lo, "font-size"), tokenOf(hi, "font-size")]));
      for (const [a, b] of pairs.filter((p) => mine(...p))) {
        const [pa, pb] = [pxOf(value(a)), pxOf(value(b))];
        const times = pb / pa;
        add([b, a], times >= spec.ratio - 1e-9, `${b} ${plain(pb)}px is ${times.toFixed(3)} × ${a} ${plain(pa)}px; one ${spec.ratio} step needs ${plain(pa * spec.ratio)}px`);
      }
    }
  } else if (m === "kind-gap") {
    const kinds = KINDS.filter((k) => spec["line-height"][k]);
    const ratioOf = (k) => spec["line-height"][k].ratio;
    for (let i = 1; i < kinds.length; i++) {
      const [lo, hi] = [kinds[i - 1], kinds[i]];
      if (name && !held.some((r) => mine(tokenOf(r, "line-height")) && [lo, hi].includes(lines[r].kind))) continue;
      const gap = Math.round((ratioOf(hi) - ratioOf(lo)) * 1000) / 1000;
      add([`${lo} lines`, `${hi} lines`], gap >= c.min_apart, `${hi} ${ratioOf(hi)} is ${gap} above ${lo} ${ratioOf(lo)}; needs ${c.min_apart}`);
    }
  } else if (m === "holds-line") {
    const boxes = [...names].filter((n) => (c.from ?? []).some((p) => matches(p, n)));
    for (const role of held)
      for (const box of boxes) {
        if (!mine(tokenOf(role, "font-size"), tokenOf(role, "line-height"), box)) continue;
        const [line, px] = [linePx(role), pxOf(value(box))];
        if (line === null || px === null) continue;
        add([box, `type.${role}`], px >= line, `${box} is ${plain(px)}px for the ${plain(line)}px ${role} line`);
      }
  }
  return out;
}

/** The semantic token names of a scheme, short and not deprecated. */
const semanticNames = (scheme) => new Set(flatTokens(scheme.tokens.semantic).filter(([, t]) => !t.$deprecated).map(([p]) => short(p)));

/**
 * The checks of one spacing or size connection, measured on the scheme's records and the values the tokens
 * resolve to: a gap or inset from the spacing record and the base its spacing.definition answer sets, a
 * control height from the control scale (spacing-use-cases.mjs), a component spacing step from the map's
 * rhythm (spacing-map.mjs). [] when the scheme keeps no such record.
 */
function spaceChecks(scheme, g, c, { theme, index, name }) {
  const out = [];
  const add = (tokens, holds, says) => out.push({ connection: c.id, kind: c.kind, theme, tokens, holds, says });
  const px = (n) => pxOf(aliasChain(index, n).value);
  const held = [...semanticNames(scheme)].filter((n) => covers(c.tokens, n) && (!name || n === short(name)));
  if (c.match === "base-multiple") {
    const spec = recordsOf(scheme).space;
    const option = (scheme.answers ?? []).find((a) => a.question === "spacing.definition")?.option;
    const base = baseOf(g, option);
    if (!spec || !base) return [];
    for (const t of held) {
      const u = spec["use-cases"][t.replace(/^space\./, "")];
      if (!u) continue;
      const useCase = [u.level, u.relation, u.reach].filter(Boolean).join(" ");
      const want = onGrid(base * u.multiple);
      add([t], px(t) === want, `${t} is ${plain(px(t))}px; the ${base}px base × ${plain(u.multiple)} for its ${useCase} use case gives ${plain(want)}px`);
    }
  } else if (c.match === "control-scale") {
    const spec = recordsOf(scheme).size;
    if (!spec) return [];
    const heights = controlHeights(spec);
    const steps = { default: 0, ...spec.steps };
    for (const t of held) {
      const path = t.replace(/^size\./, "");
      if (!(path in heights) || path === "row") continue;
      const step = steps[path.split(".")[1]];
      const how = step === 0 ? `the ${spec.default}px default` : `the ${spec.default}px default ${step < 0 ? "−" : "+"} ${Math.abs(step)} × the ${spec.step}px step`;
      add([t], px(t) === heights[path], `${t} is ${plain(px(t))}px; ${how} gives ${heights[path]}px`);
    }
  } else if (c.match === "rhythm") {
    const spec = scheme.tokens.semantic["component-spacing-map"]?.$extensions?.["open-ds"];
    if (!spec) return [];
    const want = mapSteps(spec);
    for (const t of held) {
      const step = t.split(".").at(-1);
      if (!(step in want)) continue;
      const m = MULTIPLIERS.find((x) => `x${x}` === step);
      const how =
        step === "hairline"
          ? "the hairline is a fixed 2px"
          : (spec.fixed ?? []).includes(step)
            ? `4px × ${m}, held at every rhythm, gives ${want[step]}px`
            : `4px × ${m} × the ${spec.rhythm} rhythm, rounded to 4px and at most 64px, gives ${want[step]}px`;
      add([t], px(t) === want[step], `${t} is ${plain(px(t))}px; ${how}`);
    }
  }
  return out;
}

/** A length in px or a time in ms, with its unit: "1rem" is { n: 16, unit: "px" }, "150ms" is { n: 150, unit: "ms" }. */
function amountOf(value) {
  if (pxOf(value) !== null) return { n: pxOf(value), unit: "px" };
  return ms(value) !== null ? { n: ms(value), unit: "ms" } : null;
}

/**
 * The checks of an icon connection: rendered-stroke means the stroke, drawn on the icon set's grid and shown
 * at the icon size, renders at least min_px: stroke × size ÷ grid.
 */
function iconChecks(scheme, g, c, { theme, index, name }) {
  const names = semanticNames(scheme);
  const from = [c.from].flat()[0];
  const out = [];
  for (const t of [...names].filter((n) => covers(c.tokens, n))) {
    if (name && ![t, from].includes(short(name))) continue;
    const stroke = Number(aliasChain(index, t).value);
    const size = pxOf(aliasChain(index, from).value);
    if (!Number.isFinite(stroke) || size === null) continue;
    const rendered = (stroke * size) / c.grid;
    out.push({
      connection: c.id,
      kind: c.kind,
      theme,
      tokens: [t, from],
      holds: rendered >= c.min_px - 1e-9,
      says: `${t} ${plain(stroke)} on a ${plain(size)}px icon renders ${plain(rendered)}px (${plain(stroke)} × ${plain(size)} ÷ ${c.grid}); needs at least ${c.min_px}px`,
    });
  }
  return out;
}

/**
 * The checks of a connection between two lengths or two times: equals (a token is its from token) or at-least
 * (a token is at least times × its from token, times 1 when the connection names none). Any scope's values.
 */
function lengthChecks(scheme, g, c, { theme, index, name }) {
  const out = [];
  const names = semanticNames(scheme);
  const from = [c.from].flat()[0];
  if (!names.has(from)) return [];
  const amount = (n) => amountOf(aliasChain(index, n).value);
  const times = c.times ?? 1;
  for (const t of [...names].filter((n) => covers(c.tokens, n))) {
    if (name && ![t, from].includes(short(name))) continue;
    const [a, b] = [amount(t), amount(from)];
    if (!a || !b || a.unit !== b.unit) continue;
    const holds = (c.match ?? c.by) === "equals" ? a.n === b.n : a.n >= b.n * times - 1e-9;
    const against = times === 1 ? `${from} is ${plain(b.n)}${b.unit}` : `${times} × ${from} ${plain(b.n)}${b.unit} is ${plain(b.n * times)}${b.unit}`;
    out.push({ connection: c.id, kind: c.kind, theme, tokens: [t, from], holds, says: `${t} is ${plain(a.n)}${a.unit}; ${against}` });
  }
  return out;
}

/** The checks of a measured rule (measuredRules), for every token it names or only for name. */
function ruleChecks(scheme, g, c, { brand, mode, theme, index, name }) {
  const held = [...semanticNames(scheme)].filter((n) => covers(c.tokens, n) && (!name || n === short(name)));
  return held.flatMap((t) =>
    rulesOf(scheme, g, t, { brand, mode, index })
      .filter((r) => r.id === c.id)
      .flatMap((r) => r.checks.map((x) => ({ connection: c.id, kind: "rule", theme, tokens: x.tokens, holds: x.holds, says: x.says }))),
  );
}

/** The checks of a scope relation with a kind, from its records in this scheme (shape-elevation.mjs). */
function relationChecks(scheme, g, c, { brand, mode, theme, index, name }) {
  const records = (scheme.relations ?? []).filter((r) => r.relation === c.id && (!name || r.token === short(name)));
  return relationResults(scheme, g, { brand, mode, index, records }).results.map((x) => ({ connection: c.id, kind: c.kind, theme, tokens: [x.token], holds: x.holds, says: x.says }));
}

// What each measured connection reads, by its match or by: a type size from its scale, a line height from its
// kind, sizes a ratio step apart, line kinds apart, a box that holds a line; a gap or inset from the spacing
// base, a map step from the rhythm, a control height from the control scale; an icon stroke that renders at
// its size; two lengths or times that are equal or keep a floor; a scope relation; a measured rule.
const MEASURES = {
  scale: typeChecks,
  "line-kind": typeChecks,
  "ratio-step": typeChecks,
  "kind-gap": typeChecks,
  "holds-line": typeChecks,
  "base-multiple": spaceChecks,
  rhythm: spaceChecks,
  "control-scale": spaceChecks,
  "rendered-stroke": iconChecks,
  equals: lengthChecks,
  "at-least": lengthChecks,
  relation: relationChecks,
  rule: ruleChecks,
};

/**
 * Every connection and rule of a scheme in every brand and mode, merged by subject: [{ connection, kind,
 * tokens, holds, waits, themes, says }]. A rule is a rule node that measures (ruleNodes) of a token a role
 * covers: connection names the rule, tokens holds the token, kind is "rule". A measured rule the
 * connections already check (checkedConnections) is the same subject. A subject fails when it fails in any
 * theme; themes lists them. Its wait comes from a theme where it fails, and an unapproved or missing wait
 * wins, so an approved wait in one theme excuses no other theme.
 */
export function evaluateConnections(scheme, g) {
  const indexOf = indexesOf(scheme);
  const roled = flatTokens(scheme.tokens.semantic)
    .filter(([p, t]) => !t.$deprecated && roleOf(g, p))
    .map(([p]) => p);
  const bySubject = new Map();
  const merge = (x) => {
    const key = `${x.connection} ${x.tokens.join(" | ")}`;
    const prev = bySubject.get(key);
    if (!prev) return void bySubject.set(key, { ...x, themes: x.holds ? [] : [x.theme] });
    if (x.holds) return;
    if (!prev.themes.includes(x.theme)) prev.themes.push(x.theme);
    if (prev.holds) Object.assign(prev, { holds: false, says: x.says, waits: x.waits });
    else if (approvedWait(prev.waits) && !approvedWait(x.waits)) prev.waits = x.waits;
  };
  for (const brand of Object.keys(scheme.tokens.brands))
    for (const mode of MODES) {
      const index = indexOf(brand, mode);
      for (const c of checkedConnections(g)) for (const x of connectionChecks(scheme, g, c, { brand, mode, index })) merge(x);
      for (const name of roled)
        for (const r of ruleNodes(scheme, g, name, { brand, mode, index }).filter((n) => n.holds !== null)) {
          const at = r.picked ? `; it sits at step ${r.picked}` : "";
          merge({ connection: r.name, kind: "rule", theme: `${brand}/${mode}`, tokens: [short(name)], holds: r.holds, ...(r.waits && { waits: r.waits }), says: `${short(name)}: ${r.says}${at}` });
        }
    }
  return [...bySubject.values()].map(({ theme, ...rest }) => rest);
}

/** The connections and rules that do not hold and wait for no approved fix: the gaps a scheme owes. */
export const connectionGaps = (checks) => checks.filter((x) => !x.holds && !approvedWait(x.waits));

/** A gap of a scheme as the connections baseline lists it: { scheme, connection, tokens }, or { scheme, rule, tokens } for a rule. */
export const gapItem = (schemeId, x) => ({ scheme: schemeId, [x.kind === "rule" ? "rule" : "connection"]: x.connection, tokens: x.tokens });

/** The one-line id of a listed gap: "<scheme> <connection or rule> <tokens>". */
export const gapId = (item) => `${item.scheme} ${item.connection ?? item.rule} ${item.tokens.join(" | ")}`;

// A job's how as the part after "does this by": "Luminance contrast → Text steps are …" becomes
// "luminance contrast: text steps are …"; "follows X: …" becomes "following X: …".
function byPhrase(how) {
  const text = String(how ?? "").trim().replace(/[.\s]+$/, "");
  const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
  const arrow = text.split(" → ");
  if (arrow.length === 2) return `${lower(arrow[0])}: ${lower(arrow[1])}`;
  return lower(text.replace(/^follows\b/, "following"));
}

/** The option a scheme chose for a question, or null. */
function chosen(scheme, g, id) {
  const answer = (scheme.answers ?? []).find((a) => a.question === id);
  return answer ? (questions(g)[id]?.options?.find((o) => o.id === answer.option) ?? null) : null;
}

/** The scheme's answers whose chosen option creates a role: question ids, in grammar order. */
export function creatorsOf(scheme, g, roleId) {
  return Object.keys(questions(g)).filter((id) => chosen(scheme, g, id)?.creates?.includes(roleId));
}

/**
 * Why a color token exists in a scheme, as plain data: { role, always, creates, shapes }, or null when no
 * role covers it. creates holds the answers whose chosen option brings the role. always is the grammar's
 * reason when every scheme ships the role; then shapes holds the role's shaped_by answers. Else shapes holds
 * the token's deciders (decidersOf) that do not create it. Only answered questions count.
 */
export function madeBy(scheme, g, name) {
  const r = roleOf(g, name);
  if (!r) return null;
  const answered = new Set((scheme.answers ?? []).map((a) => a.question));
  const creates = creatorsOf(scheme, g, r.role.id);
  const always = r.role.always_on ?? null;
  const shapes = (always ? always.shaped_by : decidersOf(g, short(name))).filter((id) => answered.has(id) && !creates.includes(id));
  return { role: r.role.id, always: always?.why ?? null, creates, shapes };
}

/** The answers a color token's reason cites: those that create its role, then those that shape it. */
export const citedBy = (made) => (made ? [...made.creates, ...made.shapes] : []);

/**
 * The reason sentence of a token, in the grammar's reason form, written from the grammar's
 * fields and the scheme's answers, never stored: "We use <value> for <role> in order to <job>. The
 * <property> does this by <how>. So <what people get>, because <decision> (<answer ids>)." The because
 * cites only the answers that create or shape the role (madeBy). Null when no role covers the token.
 */
export function graphReason(scheme, g, name, { value }) {
  const r = roleOf(g, name);
  if (!r) return null;
  const asked = questions(g);
  const made = madeBy(scheme, g, name);
  const ids = citedBy(made);
  const words = ids.map((id) => `"${chosen(scheme, g, id)?.label ?? id}" to "${asked[id]?.text ?? id}"`);
  const answered = words.length ? `the scheme answers ${words.join(" and ")} (${ids.join(", ")})` : null;
  const decision = made.always
    ? `because ${made.always}${answered ? `, and ${answered}` : ""}`
    : answered
      ? `because ${answered}`
      : "because no answer decides it yet";
  const lead = jobsFor(g, r.jobs, kindOf(scheme, g, name))[0];
  return `We use ${value} for ${r.role.role} in order to ${r.role.to}. The ${r.title.toLowerCase()} does this by ${byPhrase(lead?.how)}. So ${r.role.gets}, ${decision}.`;
}

/** A value as text: a cubic Bézier as cubic-bezier(…), a shadow as its CSS layers, a string or number as itself; else null. */
function textOf(value) {
  const layer = (s) => [s.offsetX, s.offsetY, s.blur, s.spread, s.color].join(" ");
  const isLayer = (s) => !!s && typeof s === "object" && !Array.isArray(s) && "offsetY" in s;
  if (Array.isArray(value) && value.length === 4 && value.every((x) => typeof x === "number")) return `cubic-bezier(${value.join(", ")})`;
  if (isLayer(value)) return layer(value);
  if (Array.isArray(value) && value.length && value.every(isLayer)) return value.map(layer).join(", ");
  return typeof value === "string" || typeof value === "number" ? String(value) : null;
}

/** A value as the reason names it: a color's hue and step, a size in px and rem, a face by its name, else the value as text. */
function valueName(at, place) {
  if (at.hue) return `${at.hue}.${at.side}.${at.step}`;
  if (place?.part === "font-size" && pxOf(at.value) !== null) return `${plain(pxOf(at.value))}px (${at.value})`;
  if (place?.part === "font-family") return at.hops.at(-1).split(".").at(-1);
  // Another length reads in px, with its rem when it grows with the text: a gap, a corner, a row.
  if (!place && /^[\d.]+rem$/.test(String(at.value))) return `${plain(pxOf(at.value))}px (${at.value})`;
  return textOf(at.value) ?? JSON.stringify(at.value);
}

/**
 * The rules of a token in one brand and mode, as decision tree nodes: its color slot and the step it sits
 * at, the rule its mapping entry states, each measured rule with its checks, and a neutral scale step.
 * holds is true or false for a rule that measures, null for one that only states. A rule that does not
 * hold carries the token's wait (waitsOf). [{ level: "rule", name, says, step, picked, holds, waits?, checks? }]
 */
export function ruleNodes(scheme, g, name, { brand, mode, index = tokenIndex(scheme, { brand, mode }) }) {
  const at = placeOf(index, name);
  const nodes = [];
  const slot = slotOf(g, name);
  if (slot) {
    const want = slot.step ?? null;
    const says = want ? `${slot.id} sits at step ${want} of its hue` : `${slot.id} sits ${slot.steps} step${slot.steps === 1 ? "" : "s"} from its ${slot.from}`;
    nodes.push({ level: "rule", name: slot.id, says, step: want, picked: at.step, holds: want ? at.step === want : null });
  }
  // The rule the token's mapping entry states: how a type size or line height is made.
  const entry = mappingOf(g, short(name));
  if (!slot && entry?.rule) nodes.push({ level: "rule", name: entry.property, says: entry.rule, step: null, picked: null, holds: null });
  // A measured rule (a decided corner, the default line, the motion family), with the checks it runs.
  for (const rule of slot ? [] : rulesOf(scheme, g, name, { brand, mode, index }))
    nodes.push({ level: "rule", name: rule.id, says: rule.says, step: null, picked: null, holds: rule.checks.length ? rule.checks.every((x) => x.holds) : null, checks: rule.checks.map((x) => x.says) });
  // A step of the neutral scale is its own rule: the step the scale's curve sets, or the floor below 0.
  const neutral = g.semantics?.neutral;
  const step = name.split(".").at(-1);
  if (name.startsWith("color.neutral.") && [...(neutral?.steps ?? []), neutral?.floor?.step].includes(step))
    nodes.push({
      level: "rule",
      name: "scale-step",
      says: step === neutral.floor?.step ? neutral.floor.description : `step ${step} of the neutral ramp, set by the scale's step curve`,
      step,
      picked: at.step,
      holds: null,
    });
  const waits = waitsOf(index, [short(name)]);
  return nodes.map((n) => (n.holds === false && waits ? { ...n, waits } : n));
}

/**
 * The graph part of a token's decision tree, in one brand and mode: role (with its jobs), rule (a color
 * slot and its step, a neutral step, or the rule its mapping entry states), each connection with its
 * checks, the value and the reason sentence. [] for a token no role covers.
 */
export function graphNodes(scheme, g, name, { brand, mode, index = tokenIndex(scheme, { brand, mode }) }) {
  const r = roleOf(g, name);
  if (!r) return [];
  const at = placeOf(index, name);
  const place = typePlace(scheme, name);
  const value = valueName(at, place);
  const made = madeBy(scheme, g, name);
  const nodes = [
    {
      level: "role",
      name: r.role.id,
      says: r.role.role,
      to: r.role.to,
      gets: r.role.gets,
      jobs: jobsFor(g, r.jobs, kindOf(scheme, g, name)).map((j) => ({ id: j.id, title: j.title, how: j.how })),
      always: made.always,
      creates: made.creates,
      shapes: made.shapes,
    },
  ];
  const slot = slotOf(g, name);
  nodes.push(...ruleNodes(scheme, g, name, { brand, mode, index }));
  for (const c of connectionsOf(g, name)) {
    if (!slot && c.kind === "pairs-with" && c.promise)
      nodes.push({ level: "rule", name: "step-promise", says: c.promise.map((p) => `${p.apart} steps apart give ${p.contrast}:1`).join(", "), step: null, picked: at.step, holds: null });
    const checks = connectionChecks(scheme, g, c, { brand, mode, index, name: c.via ?? name });
    nodes.push({ level: "connection", name: c.id, kind: c.kind, says: c.says, ...(c.via && { via: c.via }), holds: checks.every((x) => x.holds), checks });
  }
  // A type value and a composite value (a curve, a shadow) are named by the primitive they end at.
  const composite = at.value !== null && typeof at.value === "object";
  nodes.push({ level: "value", name: (place || composite) && at.hops.length ? at.hops.at(-1) : value, says: textOf(at.value) });
  nodes.push({ level: "reason", name: `${brand}/${mode}`, says: graphReason(scheme, g, name, { value }) });
  return nodes;
}

/**
 * The links of a token that are missing: role, job, property, answer, rule, value. [] when every
 * link is there. A rule is the token's slot or a connection it takes part in.
 */
export function missingLinks(scheme, g, name, nodes) {
  const answered = new Set((scheme.answers ?? []).map((a) => a.question));
  const role = nodes.find((n) => n.level === "role");
  const property = nodes.find((n) => n.level === "property");
  return [
    !role && "role",
    !role?.jobs?.length && "job",
    !property?.name && "property",
    !(property?.decided_by ?? []).some((a) => answered.has(a.id)) && "answer",
    !nodes.some((n) => n.level === "rule" || n.level === "connection") && "rule",
    !nodes.some((n) => n.level === "value" && n.says) && "value",
  ].filter(Boolean);
}

// The numbers a stored reason names, and what each must equal. A size next to a role word ("the 19px body",
// "a 25px page title"), its own size ("its 35px size", "at 23px it sits"), a grid ("the 4px grid"), a line box ("a
// 20px line box"), a line kind ("the open step"), and the lead of the reason form ("We use 16px for").
const ROLE_SIZE = /(\d+(?:\.\d+)?)px (?:[a-z]+ )?(display|title|heading|body|label|caption|data)s?\b/g;
const OWN_SIZE = /\b(?:(?:its|the) (\d+(?:\.\d+)?)px size\b|at (\d+(?:\.\d+)?)px it (?!would))/g;
const GRID = /(\d+(?:\.\d+)?)px grid\b/g;
const LINE_BOX = /(\d+(?:\.\d+)?)px line box\b/g;
const KIND = /\bthe (tight|snug|open) (?:step|ratio|line kind)\b/g;
const LEAD = /^We use (\d+(?:\.\d+)?)px for\b/;

/**
 * The numbers in a scheme's stored reasons that its data does not support, one line each: a type reason
 * that names a size, a grid, a line box or a line kind its role does not have, and any reason in the
 * reason form whose lead names another px value than the token resolves to. Read in the scheme's first
 * brand, light, where type and spacing are the same in every mode. [] when every number holds.
 */
export function storedNumberGaps(scheme) {
  const indexOf = indexesOf(scheme);
  const first = Object.keys(scheme.tokens.brands)[0];
  const px = (n, brand = first, mode = "light") => pxOf(aliasChain(indexOf(brand, mode), n).value);
  const spec = recordsOf(scheme).type;
  const lines = spec ? lineHeights(spec) : {};
  const sizeOfRole = (role) => px(`type.${role}.font-size`);
  const out = [];
  for (const r of writtenReasons(scheme)) {
    const off = [];
    const lead = LEAD.exec(r.why);
    // A theme pick's lead names the value of the semantic token that reads it, in the pick's brand and mode.
    const [brand, mode] = r.where === "own" ? [first, "light"] : r.where.split("/");
    const own = px(r.token, brand, mode === "base" ? "light" : mode);
    if (lead && own !== null && Number(lead[1]) !== own) off.push(`it leads with ${lead[1]}px, the token is ${plain(own)}px`);
    const place = r.where === "own" ? typePlace(scheme, r.token) : null;
    if (place) {
      for (const [, n, role] of r.why.matchAll(ROLE_SIZE))
        if (role in spec.steps && Number(n) !== sizeOfRole(role)) off.push(`${n}px ${role}: the ${role} size is ${plain(sizeOfRole(role))}px`);
      for (const [, a, b] of r.why.matchAll(OWN_SIZE))
        if (Number(a ?? b) !== sizeOfRole(place.role)) off.push(`${a ?? b}px as its size: the ${place.role} size is ${plain(sizeOfRole(place.role))}px`);
      const grid = place.part === "line-height" ? lines[place.role].grid : place.part === "font-size" ? sizeOf(spec, place.role).snapped : undefined;
      if (grid !== undefined)
        for (const [, n] of r.why.matchAll(GRID)) if (Number(n) !== grid) off.push(`the ${n}px grid: ${grid ? `${place.role} snaps to the ${grid}px grid` : `${place.role} snaps to no grid`}`);
      if (place.part === "line-height") {
        for (const [, n] of r.why.matchAll(LINE_BOX)) if (Number(n) !== lines[place.role].px) off.push(`a ${n}px line box: the ${place.role} line box is ${lines[place.role].px ?? "none"}px`);
        for (const [, kind] of r.why.matchAll(KIND)) if (kind !== place.kind) off.push(`the ${kind} kind: ${place.role} lines are ${place.kind}`);
      }
    }
    if (off.length) out.push({ token: r.token, where: r.where, says: off.join("; ") });
  }
  return out;
}
