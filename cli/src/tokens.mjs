// How a scheme's tokens fit together, shared by the token build, the CLI, the docs and the site.
//
//   primitive   raw options, steps only: color.<hue>.light.<step>, color.<hue>.dark.<step>,
//               then space, size, radius, border-width, font, shadow, duration, easing, opacity
//   theme       per brand, the decision layer: base (mode-free picks such as fonts and corners),
//               light and dark. Its tree has the same paths as the semantics it serves, and a
//               concept with variants has a base, @, that each mode decides:
//               theme.light.color.action.primary.@ and theme.light.color.action.primary.hover.
//   semantic    the plain keys components read. A brand-dependent one says {theme.<its path>}, and
//               the build points it at the active brand and mode's theme token.
//   component   component keys, which read semantics.
//
// Only semantic and component keys ship as CSS variables. The build resolves primitives and
// themes to values. A name drops the @: color.action.primary.@ is --color-action-primary.

const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);

/** Deep-merges token trees. A token (an object with $value) replaces, it is never merged. */
export function mergeTokens(...trees) {
  const out = {};
  for (const tree of trees) {
    for (const [k, v] of Object.entries(tree ?? {})) {
      out[k] =
        isObject(v) && !("$value" in v) && isObject(out[k])
          ? mergeTokens(out[k], v)
          : v;
    }
  }
  return out;
}

/** The name a brand's theme tokens carry: the brand id, or the scheme id for a single brand called "default". */
export const themeName = (schemeId, brand) =>
  brand === "default" ? schemeId : brand;

/** The CSS name of a token path: dots become dashes and a base (@) drops out. */
export const cssName = (path) =>
  (Array.isArray(path) ? path : path.split("."))
    .filter((p) => p !== "@")
    .join("-");

/** The token at a dotted path in a tree, or undefined. */
export const tokenAt = (tree, path) => {
  const node = path
    .split(".")
    .reduce((n, p) => (isObject(n) ? n[p] : undefined), tree);
  return isObject(node) && "$value" in node ? node : undefined;
};

/** Every token in a tree as [dotted path, token]. */
export function flatTokens(tree, prefix = []) {
  return Object.entries(tree ?? {}).flatMap(([k, v]) => {
    if (k.startsWith("$") || !isObject(v)) return [];
    const p = [...prefix, k];
    return "$value" in v ? [[p.join("."), v]] : flatTokens(v, p);
  });
}

/** Rewrites {theme.<path>} in a token tree to the theme token of one brand and mode. */
function pointAtTheme(tree, name, theme, mode) {
  const out = {};
  for (const [k, v] of Object.entries(tree ?? {})) {
    if (isObject(v) && "$value" in v) {
      const m =
        typeof v.$value === "string" && v.$value.match(/^\{theme\.([^}]+)\}$/);
      if (!m) out[k] = v;
      else {
        const key = m[1];
        const part = tokenAt(theme.base, key) ? "base" : mode;
        if (!tokenAt(theme[part], key))
          throw new Error(`No theme key "${key}" in ${name} ${part}.`);
        out[k] = { ...v, $value: `{${name}.theme.${part}.${key}}` };
      }
    } else out[k] = isObject(v) ? pointAtTheme(v, name, theme, mode) : v;
  }
  return out;
}

/** The full token tree for one brand and mode: primitives, that brand's theme, semantics pointed at it, components. */
export function themeTokens(scheme, brand, mode) {
  const t = scheme.tokens;
  const theme = t.brands[brand].theme;
  const name = themeName(scheme.id, brand);
  const themeTree = {
    [name]: {
      theme: { ...(theme.base && { base: theme.base }), [mode]: theme[mode] },
    },
  };
  return mergeTokens(
    t.primitive,
    themeTree,
    pointAtTheme(t.semantic, name, theme, mode),
    pickByTone(t.component, theme, mode),
  );
}

/**
 * Component keys that name the fill they sit on ($extensions["open-ds"].on) take the text pair its
 * tone picks in this mode: a -on-light or -on-dark key becomes the one that fill's tone calls for.
 */
export function pickByTone(tree, theme, mode) {
  const out = {};
  for (const [k, v] of Object.entries(tree ?? {})) {
    if (isObject(v) && "$value" in v) {
      const on = v.$extensions?.["open-ds"]?.on;
      const tone =
        on && tokenAt(theme[mode], on)?.$extensions?.["open-ds"]?.tone;
      out[k] =
        tone && typeof v.$value === "string"
          ? {
              ...v,
              $value: v.$value.replace(/-on-(light|dark)\}$/, `-on-${tone}}`),
            }
          : v;
    } else out[k] = isObject(v) ? pickByTone(v, theme, mode) : v;
  }
  return out;
}

/** The semantic tree in one mode, each {theme.key} replaced by what a brand's theme picks (the first brand by default). */
export function semanticView(
  scheme,
  mode = "light",
  brand = Object.keys(scheme.tokens.brands)[0],
) {
  const theme = scheme.tokens.brands[brand].theme;
  const walk = (node) =>
    Object.fromEntries(
      Object.entries(node ?? {}).map(([k, v]) => {
        if (isObject(v) && "$value" in v) {
          const m =
            typeof v.$value === "string" &&
            v.$value.match(/^\{theme\.([^}]+)\}$/);
          const pick =
            m && (tokenAt(theme.base, m[1]) ?? tokenAt(theme[mode], m[1]));
          return [k, pick ? { ...v, $value: pick.$value } : v];
        }
        return [k, isObject(v) ? walk(v) : v];
      }),
    );
  return walk(scheme.tokens.semantic);
}

/** The token paths that ship as CSS variables: every semantic and component key. */
export const publicPaths = (scheme) =>
  new Set(
    [scheme.tokens.semantic, scheme.tokens.component].flatMap((t) =>
      flatTokens(t).map(([p]) => p),
    ),
  );

/** A composite value as the token build writes it in CSS: an easing curve, or one or more shadows. */
const asCss = (v) => {
  if (Array.isArray(v) && v.length === 4 && v.every((x) => typeof x === "number")) return `cubic-bezier(${v.join(", ")})`;
  const shadow = (s) => [s.inset && "inset", s.offsetX, s.offsetY, s.blur, s.spread, s.color].filter(Boolean).join(" ");
  if (Array.isArray(v) && v.every((x) => x?.offsetX !== undefined)) return v.map(shadow).join(", ");
  return v?.offsetX !== undefined ? shadow(v) : v;
};

/**
 * The resolved values of one brand and mode, as the token build writes <theme>.tokens.json. It reads
 * only the scheme given, so a project's pages show its own values, not those of the shipped source.
 */
export function resolvedValues(scheme, brand, mode) {
  const tree = themeTokens(scheme, brand, mode);
  const resolve = (v) => {
    if (typeof v === "string") {
      const whole = /^\{([^{}]+)\}$/.exec(v);
      if (whole) return resolve(tokenAt(tree, whole[1])?.$value);
      return v.replace(/\{([^{}]+)\}/g, (_, path) => resolve(tokenAt(tree, path)?.$value));
    }
    if (Array.isArray(v)) return v.map(resolve);
    if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)]));
    return v;
  };
  const values = (node) =>
    Object.fromEntries(
      Object.entries(node)
        .filter(([k, v]) => !k.startsWith("$") && isObject(v))
        .map(([k, v]) => [k, "$value" in v ? asCss(resolve(v.$value)) : values(v)]),
    );
  return values(tree);
}
