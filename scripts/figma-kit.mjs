#!/usr/bin/env node
// The Figma kits of the shipped schemes (the generator is cli/src/figma-kit.mjs).
//
//   node scripts/figma-kit.mjs <scheme-id> [out-dir]
//   node scripts/figma-kit.mjs all
//
// Writes the kit scripts to figma/kits/<scheme>/ and, with no out-dir, one plugin with every kit to
// figma/plugin/ (both git-ignored). Run `pnpm --dir tokens build` first: the kit reads tokens/dist.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writePlugin, writeScripts } from "../cli/src/figma-kit.mjs";
import { grammar, loadScheme } from "../cli/src/schemes.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...path) => readFileSync(join(ROOT, ...path), "utf8");
const all = () =>
  JSON.parse(read("tokens/dist/index.json")).schemes.map((s) => s.id);

/** The kit input of a shipped scheme. */
function shipped(id) {
  const scheme = loadScheme(id);
  return {
    scheme,
    grammar: grammar(),
    css: read("tokens/dist", id, "tokens.css"),
    tokens: JSON.parse(
      read("tokens/dist", id, `${scheme.themes[0].id}.tokens.json`),
    ),
  };
}

const [which, outDir] = process.argv.slice(2);
for (const id of which && which !== "all" ? [which] : all()) {
  const out = outDir ?? join(ROOT, "figma/kits", id);
  const { data, scripts } = writeScripts(out, shipped(id));
  console.log(
    `${id}: ${data.variables.length} variables, ${data.modes.length} modes, ${data.textStyles.length} text styles, ${data.components.length} components, ${data.answers.length} answers → ${scripts.length} scripts in ${out}`,
  );
}
if (!outDir) {
  writePlugin(join(ROOT, "figma/plugin"), all().map(shipped));
  console.log(
    `Figma plugin with every kit → figma/plugin (Plugins, Development, Import plugin from manifest).`,
  );
}
