// The token data of one scheme and brand: the one JSON the docs token map renders, and the one source
// the MCP and the CLI return a token's entry from. It is the token map's data, built
// from the engine and the component code, with no drawing in it: an icon is named here, and its outline
// is a static file (iconOutlines) that the docs page loads.
//
// Every input but the scheme and the grammar comes from `roots`, so a caller passes none of them. In
// the repository the roots are the source folders; in the packed CLI they are the bundled assets.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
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

/**
 * The token data of one scheme and brand: { scheme, name, brand, brands, areas, answers, connections,
 * shared, modes }, as tokenMapView builds it. `waiting` lists the failing checks that the card shows as
 * waits; the docs build passes the connections baseline until the engine supplies them.
 */
export function tokenData({
  scheme,
  grammar,
  brand,
  roots = assetRoots(),
  waiting = [],
}) {
  const glyph = iconOutlines(roots)[ICON.name] ? { name: ICON.name } : null;
  return tokenMapView({
    scheme,
    grammar,
    brand,
    componentSource: componentSourceOf(roots),
    waiting,
    glyph,
  });
}
