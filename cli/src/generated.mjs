// The files a project holds that are written from its scheme: the docs pages, llms.txt and the agent
// files. create writes them, and open-ds build writes them again, so they follow overlay.json. A file a
// person edited stays: .open-ds/generated.json holds the hash of what open-ds last wrote for each one.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { agentsMd } from "./agents.mjs";
import { booklets } from "./brief.mjs";
import { docsLlms, docsPages } from "./docs.mjs";

export const RECORD = ".open-ds/generated.json";

// Line endings are not an edit: a Windows checkout may turn every one into CRLF.
const hash = (text) => createHash("sha256").update(text.replaceAll("\r\n", "\n")).digest("hex");

/** The record, or null for a project that has none. Fails by name before a build writes anything. */
export function readRecord(dir) {
  const path = join(dir, RECORD);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")).files;
  } catch (error) {
    throw new Error(`${RECORD} is not valid JSON: ${error.message}. Fix the file (a merge conflict is the usual cause), then run: npm run tokens`);
  }
}

/** Every file written from the scheme, as { path in the project: text }. */
export function generatedFiles(scheme, g, roots, { components, brand }) {
  const pages = docsPages(scheme, g, roots, { ref: "." });
  return {
    ...Object.fromEntries(Object.entries(pages).map(([rel, text]) => [`docs/docs/${rel}`, text])),
    "docs/static/llms.txt": docsLlms(scheme, pages),
    "AGENTS.md": agentsMd(scheme, g, { brand, components, project: true }),
    ...Object.fromEntries(Object.entries(booklets(scheme, g, components, roots)).map(([rel, text]) => [`context/${rel}`, text])),
  };
}

const writeRecord = (dir, files) => {
  mkdirSync(join(dir, dirname(RECORD)), { recursive: true });
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeFileSync(
    join(dir, RECORD),
    `${JSON.stringify({ $comment: "Written by open-ds. The hash of each file it last wrote from the scheme, so it never overwrites your edit. Commit this file.", files: sorted }, null, 2)}\n`,
  );
};

/** Remember the files create just wrote. */
export function recordGenerated(dir, files) {
  writeRecord(dir, Object.fromEntries(Object.entries(files).map(([rel, text]) => [rel, hash(text)])));
}

/**
 * Write the files again from the scheme. A file is replaced only when it is still what open-ds wrote.
 * A file someone edited, or one with no record, stays and is returned in stale when it would have changed.
 * A file someone deleted stays deleted. Returns { written, stale }.
 */
export function refreshGenerated(dir, files) {
  // A project made before this record has none. The build adds no file to it that it did not have.
  const record = readRecord(dir);
  const hasRecord = record !== null;
  const known = record ?? {};
  const written = [];
  const stale = [];
  let changed = false;
  for (const [rel, text] of Object.entries(files)) {
    const next = hash(text);
    // The scheme gives the same text as last time: whatever is on disk stays.
    if (known[rel] === next) continue;
    const file = join(dir, rel);
    const disk = existsSync(file) ? hash(readFileSync(file, "utf8")) : null;
    if (disk === null && (known[rel] || !hasRecord)) {
      if (!hasRecord) [known[rel], changed] = [next, true];
      continue;
    }
    if (disk !== next && disk !== null && disk !== known[rel]) {
      stale.push(rel);
      continue;
    }
    if (disk !== next) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
      written.push(rel);
    }
    known[rel] = next;
    changed = true;
  }
  if (changed) writeRecord(dir, known);
  return { written, stale };
}

/** Where a build lists every file that did not follow, one per line. */
export const STALE_LIST = "build/out-of-date.txt";

/** Write the whole list, and return one warning that names the first files, or []. */
export function staleWarnings(dir, stale) {
  const list = join(dir, STALE_LIST);
  if (!stale.length) {
    rmSync(list, { force: true });
    return [];
  }
  mkdirSync(dirname(list), { recursive: true });
  writeFileSync(list, `${stale.join("\n")}\n`);
  const shown = stale.slice(0, 5).join(", ");
  const more = stale.length > 5 ? ` and ${stale.length - 5} more (all of them are in ${STALE_LIST})` : "";
  return [
    `Out of date: ${shown}${more}. Each was edited, or open-ds has no record that it wrote it, so it was not replaced. To take the new text, delete the file and its line in ${RECORD}, then run: npm run tokens`,
  ];
}
