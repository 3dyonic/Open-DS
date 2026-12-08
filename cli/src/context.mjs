// Context on demand: one call returns only the slice an agent needs for a target, built from the
// scheme, the grammar and the built tokens. The CLI (open-ds context) and the MCP (get_context) share it.
import { spacingGuide } from "./spacing-map.mjs";
import { tokenIndex, aliasChain } from "./lands.mjs";
import { componentGuide } from "./component.mjs";
import { guidanceFor, guidanceId } from "./guidance.mjs";
import { sitsOn } from "./tones.mjs";
import { keyCreated } from "./scheme-defaults.mjs";
import { layerGuide } from "./shadcn.mjs";
import {
  assetRoots,
  grammar,
  keyInfo,
  loadScheme,
  schemeOf,
  schemeIds,
  valuesFor,
  when,
} from "./schemes.mjs";

export const TASKS = ["choose", "build", "write", "change", "review"];

const brief = (g) =>
  (g.semantics?.keys ?? []).map((k) => ({
    id: k.id,
    intent: k.intent,
    not_for: k.not_for.map((n) => `${n.when}: use ${n.use}`),
    ...(k.pairs && { sits_on: sitsOn(g, k), contrast: k.pairs.contrast }),
  }));

const rules = (scheme, g) =>
  g.situations.map((x) => {
    const r = scheme.usage.find((u) => u.situation === x.id) ?? {};
    return {
      situation: x.id,
      title: x.title,
      use: r.use,
      not: r.not,
      why: r.why,
    };
  });

function task(name, scheme, g, roots) {
  const urgency = g.semantics?.urgency;
  const base = {
    target: name,
    kind: "task",
    skill: `open-ds-${name}`,
    scheme: scheme.id,
  };
  if (name === "choose")
    return {
      ...base,
      read: "Pick the scheme whose use_when fits the product and whose avoid_when does not.",
      schemes: schemeIds(roots).map((id) => {
        const s = loadScheme(id, roots);
        return { id, name: s.name, summary: s.summary, ...s.ai };
      }),
    };
  if (name === "build") {
    const byId = new Map(g.component_keys.map((k) => [k.id, k]));
    return {
      ...base,
      read: "Find the situation and follow its rule. Use only component keys and semantics; check each one's not_for.",
      // Only the keys this scheme's answers create (created_by).
      components: g.components.map((c) => ({
        id: c.id,
        description: c.description,
        keys: c.keys.filter((id) =>
          keyCreated(byId.get(id) ?? {}, scheme),
        ),
      })),
      rules: rules(scheme, g),
      semantics: brief(g),
      urgency,
      spacing: spacingGuide(scheme, {
        index: tokenIndex(scheme),
        chain: aliasChain,
        hints: g.scopes.find((x) => x.id === "spacing")?.hints ?? [],
      }),
      layers: layerGuide(scheme, { index: tokenIndex(scheme), chain: aliasChain }),
    };
  }
  if (name === "write")
    return {
      ...base,
      read: "Write in the scheme's voice. Use the words in content for common actions.",
      voice: scheme.voice,
      content: scheme.tokens.content,
      rules: rules(scheme, g).filter((r) =>
        g.situations.some((x) => x.id === r.situation && x.scope === "voice"),
      ),
    };
  if (name === "change")
    return {
      ...base,
      read: "In a project that `create` made, write each change in overlay.json with its why and because, then run `npm run tokens`. Do not edit build/scheme.json. When overlay.json cannot hold a change, edit in schemes/. No schemes/ folder yet: run `npx open-ds scheme new <id> --from <the project's scheme> --overlay overlay.json`, which copies that scheme. For Figma, run `npx open-ds kit`. An app set up with `init` has no overlay.json: to change its system, make a project with `create`.",
      how_to_read: g.ai?.how_to_read,
      answers: scheme.answers,
    };
  return {
    ...base,
    read: "Check each color against its not_for and its pairs, each status against the urgency order, and each situation against its rule.",
    rules: rules(scheme, g),
    semantics: brief(g),
    urgency,
  };
}

/**
 * The context for a target in a scheme. A target is a task (choose, build, write, change, review), a
 * component (button), a component key (button/primary/background), a semantic token
 * (color.status.danger) or a situation (status-label). Null when nothing matches.
 */
export function context(
  schemeId,
  target,
  roots = assetRoots(),
  g = grammar(roots),
) {
  const scheme = schemeOf(schemeId, roots);
  if (TASKS.includes(target)) return task(target, scheme, g, roots);

  const comp = g.components.find((c) => c.id === target);
  const guide = componentGuide(schemeId, target, roots, g);
  if (!comp && guide) return { target, kind: "component", ...guide };
  if (comp) {
    const keys = comp.keys
      .map((k) => keyInfo(schemeId, k, roots, g))
      .filter(Boolean);
    const sems = [...new Set(keys.map((k) => k.semantic))];
    return {
      target,
      kind: "component",
      scheme: scheme.id,
      description: comp.description,
      keys: keys.map(({ guidance, ...k }) => k),
      guidance: sems.map((p) => guidanceFor(g, p)).filter(Boolean),
      ...(guide && { reference: guide.reference, variants: guide.variants }),
      // The rules that name this component as data (uses), or the situations its reference lists;
      // the old text match only when neither exists yet.
      rules: guide?.rules.length
        ? guide.rules
        : rules(scheme, g).filter((r) =>
            `${r.use} ${r.not}`.toLowerCase().includes(target),
          ),
    };
  }

  const key = target.includes("/") && keyInfo(schemeId, target, roots, g);
  if (key) return { target, kind: "component key", scheme: scheme.id, ...key };

  const id = guidanceId(g, target);
  if (id)
    return {
      target,
      kind: "semantic",
      scheme: scheme.id,
      guidance: guidanceFor(g, id),
      values: valuesFor(schemeId, id, roots),
      // A deprecated key (replaced_by) is kept only so old code works: never offer it to an agent.
      read_by: g.component_keys
        .filter((k) => k.default === id && !k.replaced_by)
        .map((k) => k.id),
    };

  if (g.situations.some((x) => x.id === target)) {
    const rule = when(scheme, target, g);
    return { target, kind: "situation", scheme: scheme.id, ...rule };
  }
  return null;
}
