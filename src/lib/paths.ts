/** Path helpers shared by every module. Paths in results are root-relative and use `/`. */

import fs from "node:fs";
import path from "node:path";

export function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}

export function relPosix(root: string, abs: string): string {
  return toPosix(path.relative(root, abs));
}

/** Whether `rel` is `dir` or sits underneath it. */
export function isUnder(rel: string, dir: string): boolean {
  return rel === dir || rel.startsWith(`${dir}/`);
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
}

/**
 * Every markdown file under a directory, sorted, as absolute paths. Symlinks
 * are skipped entirely: following one can loop, or leave the tree.
 */
export function listMarkdown(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    if (!fs.existsSync(d)) return;
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const abs = path.join(d, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(abs);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        out.push(abs);
      }
    }
  };
  walk(dir);
  return out.sort();
}

/** The file's text, or null when it does not exist. */
export function readIfExists(abs: string): string | null {
  return fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
}

/**
 * A path with a glob, an ellipsis, a `[placeholder]` / `<placeholder>` segment
 * or a written-out placeholder token (`report-YYYY-MM-DD.md`, `notes-XX.md`) is
 * a template, not a claim that one particular file exists.
 *
 * Shared by the document-reference and code-reference checks. Two checks with
 * two notions of "this is a template" is how a class of references ends up
 * judged by neither.
 */
export function isTemplatePath(p: string): boolean {
  if (/[*<>]/.test(p) || /\[[^\]]+\]/.test(p) || p.includes("...")) return true;
  // A caps token standing alone between separators. Bounded by a non-uppercase
  // character so real words ("MEMORY", "DRAFT") never match.
  return /(^|[^A-Z])(YYYY|MM|DD|XX|NN|N)([^A-Z]|$)/.test(p);
}

/**
 * Blank out fenced code blocks, preserving line numbers. A fence is sample
 * output or a transcript, not a link a reader will follow. Inline code spans
 * are KEPT: most house styles write every path inside backticks, so a check
 * that strips them is a check that sees nothing.
 */
export function stripFencedBlocks(lines: readonly string[]): string[] {
  let fence: { char: string; length: number } | null = null;
  return lines.map((line) => {
    const run = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence === null) {
      const marks = run?.[1];
      // An opening backtick fence cannot carry a backtick in its info string;
      // a line that does is an inline code span.
      if (marks === undefined || (marks.startsWith("`") && run?.[2]?.includes("`"))) return line;
      fence = { char: marks.charAt(0), length: marks.length };
      return "";
    }
    const marks = run?.[1];
    if (
      marks !== undefined &&
      marks.charAt(0) === fence.char &&
      marks.length >= fence.length &&
      run?.[2]?.trim() === ""
    ) {
      fence = null;
    }
    return "";
  });
}
