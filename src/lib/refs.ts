/**
 * References from documents to files: do the targets still exist?
 *
 * Two families, one shape.
 *
 * DOCUMENT REFERENCES (`collectDocRefs`) are
 *   1. any `<docsDir>/….md` or `….html` path written from the root, in prose, in
 *      backticks or as a link; and
 *   2. any relative markdown link to a `.md` / `.html` file, including titled
 *      links and reference-style definitions, resolved from the citing file.
 *
 * CODE REFERENCES (`collectCodeRefs`) are paths under one of `codeRoots` that
 * end in a real code extension, so a bare directory mention claims nothing.
 * They are resolved against the git tree (see tree-paths.ts). Archived
 * documents are not judged: they describe the code as it was, and rewriting
 * them to match today would destroy the record the archive exists to keep.
 *
 * In both, fenced blocks are skipped and template paths are not claims.
 */

import fs from "node:fs";
import path from "node:path";
import type { Config } from "../config.js";
import { parseFrontmatter } from "./frontmatter.js";
import type { RefOccurrence } from "./ledger.js";
import {
  escapeRegExp,
  isTemplatePath,
  isUnder,
  listMarkdown,
  relPosix,
  stripFencedBlocks,
} from "./paths.js";
import { resolveAgainstTree } from "./tree-paths.js";

/** Not preceded by a path character: `other/memory/x.md` is somebody else's path. */
const ROOTED = String.raw`(?<![\w\-./])(?:\.\/)?`;

/** `](target.md)`, `](target.md#anchor)`, `](target.md "title")`. */
const RELATIVE_LINK_RE =
  /\]\(\s*(?![a-z][a-z0-9+.-]*:|#|\/)([^)\s#]+\.(?:md|html))(?:#[^)\s]*)?(?:\s+["'(][^)]*)?\s*\)/gi;

/** `[label]: target.md` — the only place a reference-style target can be read. */
const RELATIVE_LINK_DEF_RE =
  /^\s{0,3}\[[^\]]+\]:\s*(?![a-z][a-z0-9+.-]*:|#|\/)(\S+?\.(?:md|html))(?:#\S*)?(?:\s|$)/i;

interface Source {
  rel: string;
  text: string;
}

/** Every markdown file whose references are judged, each once. */
export function listSources(root: string, config: Config): Source[] {
  const files = new Set<string>();
  const addFile = (abs: string): void => {
    if (abs.endsWith(".md") && fs.existsSync(abs) && fs.lstatSync(abs).isFile()) files.add(abs);
  };
  addFile(path.join(root, config.entryFile));
  for (const abs of listMarkdown(path.join(root, config.docsDir))) files.add(abs);
  for (const rel of config.extraSources) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) continue;
    if (fs.statSync(abs).isDirectory()) for (const f of listMarkdown(abs)) files.add(f);
    else addFile(abs);
  }
  const excludes = config.exclude.map((s) => new RegExp(s));
  return [...files]
    .map((abs) => ({ rel: relPosix(root, abs), abs }))
    .filter(({ rel }) => !excludes.some((re) => re.test(rel)))
    .sort((a, b) => (a.rel < b.rel ? -1 : 1))
    .map(({ rel, abs }) => ({ rel, text: fs.readFileSync(abs, "utf8") }));
}

function decode(target: string): string {
  try {
    return decodeURI(target).replace(/%28/g, "(").replace(/%29/g, ")").replace(/%23/g, "#");
  } catch {
    return target;
  }
}

/** Every document reference whose target does not exist. */
export function collectDocRefs(root: string, config: Config): RefOccurrence[] {
  const docsPrefix = `${config.docsDir}/`;
  const rootedRe = new RegExp(
    `${ROOTED}(${escapeRegExp(docsPrefix)}[A-Za-z0-9_\\-/.]+\\.(?:md|html))\\b`,
    "g",
  );
  const scope = config.relativeLinkScope.map((s) => new RegExp(s));
  const out: RefOccurrence[] = [];

  for (const { rel, text } of listSources(root, config)) {
    const dir = path.posix.dirname(rel);
    const checkLinks = scope.some((re) => re.test(rel));

    stripFencedBlocks(text.split("\n")).forEach((line, i) => {
      const judge = (ref: string): void => {
        if (isTemplatePath(ref) || fs.existsSync(path.join(root, ref))) return;
        out.push({ file: rel, line: i + 1, ref });
      };
      for (const m of line.matchAll(rootedRe)) judge(m[1] ?? "");

      if (!checkLinks) return;
      const targets = [...line.matchAll(RELATIVE_LINK_RE)].map((m) => m[1] ?? "");
      const def = RELATIVE_LINK_DEF_RE.exec(line)?.[1];
      if (def !== undefined) targets.push(def);
      for (const raw of targets) {
        const target = decode(raw);
        // Already judged by the rooted pass: one citation, one occurrence.
        if (target.replace(/^\.\//, "").startsWith(docsPrefix)) continue;
        const resolved = path.posix.normalize(path.posix.join(dir, target));
        // A link that climbs out of the root claims nothing about this tree.
        if (resolved.startsWith("..")) continue;
        judge(resolved);
      }
    });
  }
  return out;
}

/** Is this document a record of the past rather than a statement about today? */
export function isArchivedDoc(rel: string, text: string, config: Config): boolean {
  if (rel === config.entryFile) return false;
  if (isUnder(rel, config.archiveDir)) return true;
  try {
    return parseFrontmatter(text)?.data["status"] === "archived";
  } catch {
    return false; // Broken YAML is the frontmatter check's finding.
  }
}

/** Every code reference whose target the repository does not have. */
export function collectCodeRefs(root: string, config: Config): RefOccurrence[] {
  if (config.codeRoots.length === 0) return [];
  const roots = config.codeRoots.map(escapeRegExp).join("|");
  const exts = config.codeExtensions.join("|");
  const patterns = [
    // In prose: plain path characters only.
    new RegExp(`${ROOTED}((?:${roots})\\/[A-Za-z0-9_\\-/.]+\\.(?:${exts}))\\b`, "g"),
    // In backticks the span is delimited, so route groups and globs can be read
    // whole: `src/app/(app)/page.tsx`.
    new RegExp("`(?:\\.\\/)?" + `((?:${roots})\\/[^\`\\s]+\\.(?:${exts}))` + "(?::\\d+)?`", "g"),
  ];

  // Collect first, then ask the tree about everything at once.
  const candidates: RefOccurrence[] = [];
  for (const { rel, text } of listSources(root, config)) {
    if (isArchivedDoc(rel, text, config)) continue;
    stripFencedBlocks(text.split("\n")).forEach((line, i) => {
      const seen = new Set<string>();
      for (const re of patterns) {
        for (const m of line.matchAll(re)) {
          const ref = m[1] ?? "";
          const at = `${m.index + m[0].indexOf(ref)}:${ref}`;
          if (seen.has(at) || isTemplatePath(ref)) continue;
          seen.add(at);
          candidates.push({ file: rel, line: i + 1, ref });
        }
      }
    });
  }
  const { verdicts } = resolveAgainstTree(
    root,
    candidates.map((c) => c.ref),
  );
  return candidates.filter((c) => verdicts.get(c.ref) === "missing");
}
