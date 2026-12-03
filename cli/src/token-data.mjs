// The token data of one scheme and brand: the one JSON the docs token map renders, and the one source
// the MCP and the CLI return a token's entry from. It is the token map's data, built
// from the engine and the component code, with no drawing in it: an icon is named here, and its outline
// is a static file (iconOutlines) that the docs page loads.
//
// Every input but the scheme and the grammar comes from `roots`, so a caller passes none of them. In
// the repository the roots are the source folders; in the packed CLI they are the bundled assets.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  connectionGaps,
  evaluateConnections,
  gapItem,
} from "./decision-graph.mjs";
import { assetRoots } from "./schemes.mjs";
import { tokenMapView } from "./token-map-view.mjs";

// The icon the icon cards draw: the one the Storybook icon button story draws beside the scheme's icon
// action text (storybook/stories/tooltip.stories.tsx), Lucide Filter (the file lucide-react calls funnel).
const ICON = { name: "Filter", file: "funnel" };

// The component code, as one text: the map names a numbered component token by how the code reads it.
// "" when the roots hold no component source.
export function componentSourceOf(roots = assetRoots()) {
  const dir = join(roots.ui, "components");
  if (!existsSync(dir)) return "";
  return readdirSync(dir)
    .filter((f) => f.endsWith(".tsx"))
    .sort()
    .map((f) => readFileSync(join(dir, f), "utf8"))
    .join("\n");
}

// { Filter: [[tag, attrs], …] }: the outline of each icon a card draws, read from the lucide-react the
// components use. {} when that package is not installed, and the card then says the glyph is missing.
export function iconOutlines(roots = assetRoots()) {
  const file = join(
    roots.ui,
    "..",
    "node_modules",
    "lucide-react",
    "dist",
    "esm",
    "icons",
    `${ICON.file}.mjs`,
  );
  if (!existsSync(file)) return {};
  const nodes = [
    ...readFileSync(file, "utf8").matchAll(
      /\[\s*"(path|circle|line|rect|polyline)",\s*\{([^}]*)\}/g,
    ),
  ].map(([, tag, body]) => [
    tag,
    Object.fromEntries(
      [...body.matchAll(/(\w+):\s*"([^"]*)"/g)]
        .filter(([, k]) => k !== "key")
        .map(([, k, v]) => [k, v]),
    ),
  ]);
  return nodes.length ? { [ICON.name]: nodes } : {};
}

// The connections and rules of a scheme that do not hold and have no approved wait: the card shows each as
// a wait. The engine measures them (evaluateConnections), once per scheme: the build is the slow part.
const gapsOfScheme = new WeakMap();
export function waitingOf(scheme, grammar) {
  if (!gapsOfScheme.has(scheme))
    gapsOfScheme.set(
      scheme,
      connectionGaps(evaluateConnections(scheme, grammar)).map((x) =>
        gapItem(scheme.id, x),
      ),
    );
  return gapsOfScheme.get(scheme);
}

/**
 * The token data of one scheme and brand, built once: { scheme, name, brand, brands, areas, answers,
 * connections, shared, modes }, as tokenMapView builds it. Every decision holds its chain (the hops from the
 * token to its primitive), its rule, its checks, its wait and its floor. The waits come from the engine.
 */
export function tokenData({ scheme, grammar, brand, roots = assetRoots() }) {
  const brandId = brand ?? Object.keys(scheme.tokens.brands)[0];
  if (!built.has(scheme)) built.set(scheme, new Map());
  const byBrand = built.get(scheme);
  // The data names the icon; its outline is the delivery's file, so the data is the same wherever it is built.
  if (!byBrand.has(brandId))
    byBrand.set(
      brandId,
      tokenMapView({
        scheme,
        grammar,
        brand: brandId,
        componentSource: componentSourceOf(roots),
        waiting: waitingOf(scheme, grammar),
        glyph: { name: ICON.name },
      }),
    );
  return byBrand.get(brandId);
}

// The data of each scheme object and brand, built on first ask: about half a second, then none.
const built = new WeakMap();

const MODES = ["light", "dark"];
const pick = (all, ids) => Object.fromEntries(ids.filter((id) => all[id]).map((id) => [id, all[id]]));

/**
 * One token's entry from the token data, with what it cites: { entry, answers, connections }. The entry
 * is the token's decision object, the same one the docs map renders. answers and connections hold only
 * the ids the entry names, so the entry stands alone. A token outside colour is the same in both modes;
 * a colour token answers for the mode asked (light by default).
 */
export function tokenEntry({ scheme, grammar, token, brand, mode = "light", roots = assetRoots() }) {
  if (!MODES.includes(mode)) throw new Error(`Unknown mode "${mode}". Modes: ${MODES.join(", ")}.`);
  const brands = Object.keys(scheme.tokens.brands);
  if (brand && !brands.includes(brand))
    throw new Error(`Unknown brand "${brand}" in ${scheme.id}. Brands: ${brands.join(", ")}.`);
  const data = tokenData({ scheme, grammar, brand, roots });
  const entry = data.shared.decisions[token] ?? data.modes[mode].decisions[token];
  if (!entry) {
    const names = [...Object.keys(data.shared.decisions), ...Object.keys(data.modes[mode].decisions)];
    const near = names.filter((n) => n.includes(token) || token.split(".").every((part) => n.includes(part)));
    throw new Error(
      `${scheme.id} has no token "${token}" on its map.${near.length ? ` Close: ${near.slice(0, 8).join(", ")}.` : " Use find_token (open-ds token) to look one up by intent."}`,
    );
  }
  const connectionIds = [...(entry.graph?.connections ?? []).map((c) => c.id), ...entry.checks.map((c) => c.connection)];
  return { entry, answers: pick(data.answers, entry.answers), connections: pick(data.connections, connectionIds) };
}
