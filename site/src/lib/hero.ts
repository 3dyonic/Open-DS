// The hero demo's four questions, built from the scheme files and built tokens. Each answer points at
// the scheme that gives it: the reason, the three decisions and the screen's content are that
// scheme's own. Typed here: how the page words a question and its answers, and the hints.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { answerOf, grammar, scheme, schemes } from "./schemes";

type Node = { [k: string]: Node | string | number };

interface Ask {
  question: string;
  /** The grammar question the reason comes from. */
  id: string;
  /** What sits under the reason: the scheme's name, or a value it decides and the name. */
  shows?: "row" | "faces";
  answers: [label: string, scheme: string][];
}

const ASKS: Ask[] = [
  {
    question: "What do people do in your product?",
    id: "tasks.q1",
    answers: [
      ["Scan and compare records", "dense-data"],
      ["Read one idea, start to end", "content-first"],
      ["Finish a form, step by step", "accessible-first"],
      ["Browse a launch and join it", "brand-expressive"],
    ],
  },
  {
    question: "How dense is the layout?",
    id: "spacing.values",
    shows: "row",
    answers: [
      ["Compact", "dense-data"],
      ["Comfortable", "multi-brand"],
      ["Spacious", "content-first"],
    ],
  },
  {
    question: "Who uses it most?",
    id: "people.q1",
    answers: [
      ["Daily experts", "dense-data"],
      ["Occasional visitors", "content-first"],
      ["Everyone, including people with disabilities", "accessible-first"],
      ["Customers who choose us", "multi-brand"],
    ],
  },
  {
    question: "What should the brand feel like?",
    id: "brand.q1",
    shows: "faces",
    answers: [
      ["Precise", "dense-data"],
      ["Warm", "content-first"],
      ["Calm and clear", "accessible-first"],
      ["Bold", "brand-expressive"],
    ],
  },
];

interface Words {
  brand?: string;
  /** The token the spacing decision shows. */
  space: { path: string; use: string };
  cornerUse: string;
  textUse: string;
  /** One hint for each decision: spacing, corners, body text. */
  hints: [string, string, string];
}

const ROW = { path: "size.row", use: "Height of one table row." };
const INSET = { path: "space.inset.container", use: "Padding inside cards and dialogs." };
const CORNER = "Corner of buttons and inputs.";

const WORDS: Record<string, Words> = {
  "dense-data": {
    space: ROW,
    cornerUse: CORNER,
    textUse: "Every cell and label.",
    hints: [
      "Why compact? → more records on one screen · 32px rows",
      "Why 2px corners? → dense rows stay straight · 0.125rem",
      "Why small text? → more rows fit · IBM Plex Sans",
    ],
  },
  "content-first": {
    space: INSET,
    cornerUse: CORNER,
    textUse: "Titles and article text.",
    hints: [
      "Why roomy? → reading comfort · 24px padding",
      "Why rounded? → feels friendly · 8px corners",
      "Why large text? → easy on the eyes · Source Serif 4",
    ],
  },
  "accessible-first": {
    space: INSET,
    cornerUse: CORNER,
    textUse: "Every label and question.",
    hints: [
      "Why roomy? → fewer mis-taps · 24px padding",
      "Why slightly rounded? → clear controls · 6px corners",
      "Why large text? → readable for more people · Atkinson Hyperlegible",
    ],
  },
  "brand-expressive": {
    space: INSET,
    cornerUse: CORNER,
    textUse: "Display, then body.",
    hints: [
      "Why so much space? → big moments · 32px padding",
      "Why pills? → playful · full-round corners",
      "Why a loud display? → the display does the shouting · Bricolage Grotesque",
    ],
  },
  "multi-brand": {
    brand: "aster",
    space: INSET,
    cornerUse: "Corner of buttons and inputs, in Aster.",
    textUse: "Plan names and prices.",
    hints: [
      "Why comfortable? → fits every brand · 24px padding",
      "Why 4px corners? → each brand sets its own · Aster",
      "Why regular text? → suits all brands · Inter",
    ],
  },
};

type Tone = "neutral" | "info" | "success" | "warning" | "danger";

/** The parts of a scheme's sample content the screens draw. */
interface Samples {
  screen: string;
  actions: { primary: string; secondary: string };
  statuses: { label: string; meaning: Tone }[];
  table: { columns: { label: string }[]; rows: { cells: string[]; status: string }[] };
  metrics: { label: string; value: string }[];
  field: { label: string; hint: string; error: string; invalid: string; value: string };
  select: { label: string; options: string[]; value: string };
  search: { placeholder: string };
  messages: { success: string; error: { title: string; description: string } };
  card: {
    title: string;
    description: string;
    status: string;
    primary: string;
    secondary: string;
  };
  conversation: { title: string; messages: { author: string; text: string }[] };
  tabs: { label: string }[];
  choices: { label: string; description: string }[];
}

const tokensDir = join(process.cwd(), "..", "tokens", "dist");
const at = (tree: Node, path: string): string =>
  String(path.split(".").reduce<unknown>((n, p) => (n as Node | undefined)?.[p], tree));
const family = (stack: string) => stack.split(",")[0].replaceAll('"', "").trim();
// A full-round corner is written as an infinite length; people read it as 9999px.
const length = (v: string) => (v.includes("infinity") ? "9999px" : v);

function look(id: string) {
  const g = grammar();
  const s = scheme(id);
  const w = WORDS[id];
  const theme = w.brand ? `${w.brand}-light` : "light";
  const t: Node = JSON.parse(readFileSync(join(tokensDir, id, `${theme}.tokens.json`), "utf8"));
  const faces = [
    ...new Set(
      [at(t, "type.display.font-family"), at(t, "type.body.font-family")].map((f) => family(f)),
    ),
  ].join(" · ");
  const decision = (title: string, q: string, value: string, use: string, hint: string) => ({
    title: `${title}: ${answerOf(s, g, q).option.label}`,
    why: s.answers.find((a) => a.question === q)!.why,
    value,
    use,
    hint,
  });
  return {
    id,
    name: s.name,
    brand: w.brand ?? null,
    faces,
    row: `--size-row: ${at(t, "size.row")}`,
    decisions: [
      decision(
        "Spacing",
        "spacing.values",
        `--${w.space.path.replaceAll(".", "-")}: ${at(t, w.space.path)}`,
        w.space.use,
        w.hints[0],
      ),
      decision(
        "Corners",
        "shape.values",
        `--radius-control: ${length(at(t, "radius.control"))}`,
        w.cornerUse,
        w.hints[1],
      ),
      decision("Body text", "typography.values", faces, w.textUse, w.hints[2]),
    ],
    sample: (s as unknown as { samples: Samples }).samples,
  };
}

export function heroData() {
  const looks = schemes()
    .map((s) => s.id)
    .filter((id) => WORDS[id])
    .map(look);
  const questions = ASKS.map((a) => ({
    question: a.question,
    answers: a.answers.map(([label, id]) => {
      const l = looks.find((x) => x.id === id)!;
      const value = a.shows === "row" ? l.row : a.shows === "faces" ? l.faces : null;
      return {
        label,
        scheme: id,
        because: scheme(id).answers.find((x) => x.question === a.id)!.why,
        source: value ? `${value} · as in ${l.name}` : `As in ${l.name}`,
      };
    }),
  }));
  return { questions, looks };
}
export type HeroData = ReturnType<typeof heroData>;
export type Look = HeroData["looks"][number];
