// What the scheme cards and pages show for each scheme, from the scheme files and built tokens.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { grammar, schemes, type Scheme } from "./schemes";

/** Short card labels for the reason groups, as in the design. */
export const REASON_LABEL: Record<string, string> = {
  business: "Product",
  people: "People",
  content: "Content",
  tasks: "Tasks",
  human: "Human factors",
  outcomes: "Outcome",
  scenarios: "Scenarios",
  team: "Team",
  brand: "Brand",
};

/** The scopes the home matrix shows, in the design's order. Every scope is on the scheme page. */
export const HOME_SCOPES = ["typography", "color", "spacing", "shape", "motion", "voice"];

/** Scheme cards in the design's order. */
export const CARD_ORDER = [
  "dense-data",
  "content-first",
  "accessible-first",
  "multi-brand",
  "brand-expressive",
];

const tokensDir = join(process.cwd(), "..", "tokens", "dist");
type Node = { [k: string]: Node | string | number };
const resolved = (id: string, theme = "light"): Node =>
  JSON.parse(readFileSync(join(tokensDir, id, `${theme}.tokens.json`), "utf8"));
// The resolved files hold plain values at the leaves.
const at = (tree: Node, path: string): unknown =>
  path.split(".").reduce<unknown>((n, p) => (n as Node | undefined)?.[p], tree);
const firstTheme = (s: Scheme) => s.themes[0].id;

/** True when no other scheme gives the same answer: that is what makes this scheme itself. */
export function isLit(all: Scheme[], s: Scheme, questionId: string) {
  const option = (x: Scheme) => x.answers.find((a) => a.question === questionId)!.option;
  return all.every((o) => o.id === s.id || option(o) !== option(s));
}

/** Facts for a scheme card, read from the built tokens. */
export function cardFacts(s: Scheme) {
  const t = resolved(s.id, firstTheme(s));
  const sizes = Object.keys((t.font as Node)["size"] as Node).filter(
    (k) => !k.startsWith("$"),
  ).length;
  const body = Math.round(parseFloat(String(at(t, "type.body.font-size"))) * 16);
  const target = Math.round(parseFloat(String(at(t, "size.control.default"))) * 16);
  const brands = Object.keys(s.tokens.brands).length;
  return [
    `${sizes} sizes`,
    `${body}px body`,
    brands > 1 ? `${brands} brands` : `${target}px targets`,
  ];
}

/** A 2 by 6 mark: one column per home scope; lit where the scheme differs. */
export function cardMark(s: Scheme) {
  const g = grammar();
  const all = schemes();
  return [0, 1].map((row) =>
    HOME_SCOPES.map((sc) =>
      g.scopes
        .find((x) => x.id === sc)!
        .questions.filter((_, i) => (row === 0 ? i < 3 : i >= 3))
        .some((q) => isLit(all, s, q.id)),
    ),
  );
}
