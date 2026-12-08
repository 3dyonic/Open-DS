#!/usr/bin/env node
// Writes llms.txt (an index in the llmstxt.org format) and llms-full.txt (every scheme as plain
// text) at the repository root, from the schemes in schemes/. With --check, fails if they are out of date.

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { sitsOn } from "../cli/src/tones.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { grammar, loadScheme, schemeIds } from "../cli/src/schemes.mjs";

const REPO_URL = "https://raw.githubusercontent.com/3dyonic/Open-DS/RC1";

export function buildLlms(repo) {
  const read = (p) => JSON.parse(readFileSync(join(repo, p), "utf8"));
  const g = grammar();
  const ids = schemeIds().slice().sort();
  const schemes = ids.map((id) => loadScheme(id));
  const qs = Object.fromEntries(
    [...g.reasons, ...g.scopes].flatMap((x) =>
      x.questions.map((q) => [q.id, q]),
    ),
  );
  const sits = Object.fromEntries(g.situations.map((s) => [s.id, s]));

  const index = [
    "# Open DS",
    "",
    "> Open DS is a finite grammar for design systems. A scheme is one full set of answers to it, each with a reason. A scheme deploys as a full design system: Style Dictionary tokens (light and dark), shadcn-style components on component keys, Storybook, docs, AGENTS.md, an agent skill and an MCP server.",
    "",
    "Pick a scheme by its use_when and avoid_when. Make a project with `open-ds create <dir> --scheme <scheme>`, or add the scheme to an app with `open-ds init <scheme>`; the MCP tools `plan_create` and `plan_init` return the command. While building UI, follow the scheme's usage rules (`when_to_use`) and voice; explain decisions with `why`.",
    "",
    "## Schemes",
    "",
    ...schemes.map(
      (s) =>
        `- [${s.name}](${REPO_URL}/schemes/${s.id}/scheme.json): id ${s.id}. ${s.summary} Use when: ${s.ai.use_when}`,
    ),
    "",
    "## Change a scheme",
    "",
    "- In a project that `open-ds create` made, write each change in `overlay.json`, with a why and a because, then run `npm run tokens`. The code, Storybook, docs, AGENTS.md and context/ follow.",
    "- When `overlay.json` cannot hold a change, run `open-ds scheme new <id> --from <scheme> --overlay overlay.json`. It copies the project's scheme (it does not start an empty one); then edit in the `schemes` folder. The MCP tool `plan_scheme_new` returns the command.",
    "- For Figma, run `open-ds kit` in the project. It writes a development plugin named \"Generate new kit\" to `figma-kit/`.",
    "",
    "## Grammar and formats",
    "",
    `- [Grammar](${REPO_URL}/schemes/grammar.json): ${g.reasons.length} reason groups, ${g.scopes.length} scopes (each answers the same ${g.methods.length} method questions: ${g.methods.map((m) => m.title.toLowerCase()).join(", ")}), ${Object.keys(qs).length} questions, ${g.situations.length} situations, ${g.component_keys.length} component keys`,
    `- [Scheme JSON Schema](${REPO_URL}/schema/scheme.schema.json): the scheme format, every property described`,
    `- [Grammar JSON Schema](${REPO_URL}/schema/grammar.schema.json): the grammar format`,
    "",
    "## Tools",
    "",
    `- [CLI](${REPO_URL}/cli/README.md): list, show, why, when, create, init, add, build, change, scheme new, kit`,
    `- [MCP server](${REPO_URL}/mcp/README.md): list_schemes, get_scheme, get_answer, why, when_to_use, compare_schemes, get_inventory, what_moves, get_key, plan_create, plan_init, plan_add, plan_change, plan_scheme_new; the skills as prompts`,
    `- [Agent skill](${REPO_URL}/skills/open-ds/SKILL.md): how an agent picks, deploys and follows a scheme`,
    `- [AGENTS.md](${REPO_URL}/AGENTS.md): how to work on this repository`,
    "",
    "## Optional",
    "",
    `- [llms-full.txt](${REPO_URL}/llms-full.txt): every scheme in one file: answers with reasons, usage rules, voice`,
    "",
  ].join("\n");

  const full = [
    "# Open DS: every scheme in full",
    "",
    "> Generated from the schemes in schemes/. Each scheme lists its answers (question: answer. why), its usage rules (situation: use; not; why) and its voice.",
    "",
    "## Color guidance, for every scheme",
    "",
    g.semantics.urgency.description,
    `Urgency order: ${g.semantics.urgency.order.join(" → ")}`,
    "",
    ...g.semantics.keys.map(
      (k) =>
        `- ${k.id}: ${k.intent} Use for: ${k.use_for.join(", ")}.${k.not_for.length ? ` Not for: ${k.not_for.map((n) => `${n.when} (use ${n.use})`).join("; ")}.` : ""}${k.pairs ? ` Sits on: ${k.pairs.tone ? "fills of its tone: " : ""}${sitsOn(g, k).join(", ")}${k.pairs.contrast ? ` at ${k.pairs.contrast}:1 or more` : ""}.` : ""}`,
    ),
    "",
    ...schemes.flatMap((s) => {
      const answer = (a) =>
        qs[a.question].options.find((o) => o.id === a.option).label;
      return [
        `## ${s.name} (${s.id})`,
        "",
        s.description,
        "",
        `Use when: ${s.ai.use_when}`,
        `Avoid when: ${s.ai.avoid_when}`,
        `Themes: ${s.themes.map((t) => t.id).join(", ")}`,
        "",
        "### Answers",
        "",
        ...s.answers.map(
          (a) =>
            `- ${a.question} ${qs[a.question].text} ${answer(a)}. ${a.why}${a.because.length ? ` (because ${a.because.join(", ")})` : ""}`,
        ),
        "",
        "### Usage rules",
        "",
        ...s.usage.map(
          (u) =>
            `- ${sits[u.situation].title} (${u.situation}): use ${u.use}; not ${u.not}; ${u.why}${u.example ? ` Example: "${u.example}"` : ""}`,
        ),
        "",
        "### Voice and tone",
        "",
        `${s.voice.summary.text} (follows ${s.voice.summary.follows.join(", ")})`,
        ...s.voice.principles.map(
          (p) => `- ${p.text} (follows ${p.follows.join(", ")})`,
        ),
        `Use: ${s.voice.words.use.join(", ")}. Avoid: ${s.voice.words.avoid.join(", ")}.`,
        "The tone per moment is in the usage rules of the voice situations above.",
        "",
        "### Use scenarios",
        "",
        ...s.scenarios.map(
          (x) => `- ${x.text} (follows ${x.follows.join(", ")})`,
        ),
        "",
      ];
    }),
  ].join("\n");

  return { "llms.txt": index, "llms-full.txt": full };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
  const out = buildLlms(repo);
  const check = process.argv.includes("--check");
  const stale = Object.entries(out).filter(
    ([f, t]) =>
      !existsSync(join(repo, f)) || readFileSync(join(repo, f), "utf8") !== t,
  );
  if (check) {
    if (stale.length) {
      console.error(
        `Out of date: ${stale.map(([f]) => f).join(", ")}. Run: node scripts/build-llms.mjs`,
      );
      process.exit(1);
    }
    console.log("llms files are current.");
  } else {
    for (const [f, t] of Object.entries(out)) writeFileSync(join(repo, f), t);
    console.log("Wrote llms.txt and llms-full.txt.");
  }
}
