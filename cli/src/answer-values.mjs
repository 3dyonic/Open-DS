// What a changed answer moves. A grammar option can set numbers (its "sets"). A scheme that answers
// the option keeps its own records; a project that changes the answer takes the option's numbers, and the
// values the records generate move with them. No file access.

import { flatTokens } from "./tokens.mjs";
import { addOption, generatedValues } from "./type-space-generated.mjs";

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const recordIn = (scheme, group) => scheme.tokens.semantic[group]?.$extensions?.["open-ds"];
const optionOf = (g, answer) =>
  g.scopes.flatMap((s) => s.questions).find((q) => q.id === answer.question)?.options.find((o) => o.id === answer.option);

/** The answers of scheme that differ from the source's. */
const changedAnswers = (source, scheme) =>
  scheme.answers.filter((a) => source.answers.find((s) => s.question === a.question)?.option !== a.option);

/**
 * scheme (the source with new answers) with every value those answers move. A moved value takes the reason
 * its record writes. Returns scheme itself when no changed answer sets a number.
 */
export function withAnswerValues(source, scheme, g) {
  const changed = changedAnswers(source, scheme).filter((a) => optionOf(g, a)?.sets);
  if (!changed.length) return scheme;
  const sets = Object.assign({}, ...changed.map((a) => optionOf(g, a).sets));
  const out = structuredClone(scheme);

  const type = recordIn(out, "type");
  if (type) {
    if (sets["type.base"]) type.base = sets["type.base"];
    if (sets["type.ratio"]) type.ratio = sets["type.ratio"];
    for (const [role, step] of Object.entries(sets["type.steps"] ?? {})) if (role in type.steps) type.steps[role] = step;
    // The record's reason is the reason of the answers that moved it.
    const whys = changed.filter((a) => Object.keys(optionOf(g, a).sets).some((k) => k.startsWith("type."))).map((a) => a.why);
    if (whys.length) type.why = whys.join(" ");
  }
  const size = recordIn(out, "size");
  if (size && sets["size.default"]) {
    size.default = sets["size.default"];
    size.why = changed.find((a) => optionOf(g, a).sets["size.default"]).why;
  }

  const before = new Map(generatedValues(source, g).map((v) => [v.path, v]));
  for (const { path, token, group } of generatedValues(out, g)) {
    const keys = path.split(".");
    const key = keys.pop();
    const parent = keys.reduce((node, k) => (node[k] ??= {}), out.tokens);
    if (group) {
      // The options the new scale needs join the old ones: another token may still read one.
      parent[key] = { ...parent[key], ...group };
      continue;
    }
    const was = before.get(path)?.token;
    const stored = parent[key];
    // Nothing the record says about this value changed, so the written token stays.
    if (was && same(was, token)) continue;
    parent[key] = { ...stored, $type: token.$type, $value: token.$value, $extensions: { ...stored?.$extensions, ...token.$extensions } };
    addOption(out.tokens, token.$value);
  }
  return out;
}

/** The values two schemes hold differently: [{ path, from, to }]. A token only one of them has is not listed. */
export function movedValues(before, after) {
  const groups = [
    ...["primitive", "semantic", "component"].map((tier) => [tier, before.tokens[tier], after.tokens[tier]]),
    ...Object.entries(after.tokens.brands ?? {}).flatMap(([brand, def]) =>
      Object.keys(def.theme ?? {}).map((mode) => [`brands.${brand}.theme.${mode}`, before.tokens.brands[brand]?.theme?.[mode], def.theme[mode]]),
    ),
  ];
  return groups.flatMap(([prefix, was, now]) => {
    const old = new Map(flatTokens(was));
    return flatTokens(now)
      .filter(([path, t]) => old.has(path) && !same(old.get(path).$value, t.$value))
      .map(([path, t]) => ({ path: `${prefix}.${path}`, from: old.get(path).$value, to: t.$value }));
  });
}
