/**
 * Section binding: find a section by its heading and say what is inside it.
 *
 * The match is on the WHOLE heading text, normalised and equal, never a
 * substring. A substring match lets a lookalike heading placed above the real
 * one satisfy the contract while the real section is emptied. Two headings that
 * both match are reported rather than silently binding the first.
 */

import { stripFencedBlocks } from "./paths.js";

const HEADING_RE = /^(#{1,6})\s+(.*)$/;

/** Emphasis, backticks, case and runs of whitespace are presentation, not identity. */
export function normalizeHeading(text: string): string {
  return text.replace(/[*`_]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/** Prose reduced for a substance check: emphasis and line wrapping removed. */
export function normalizeProse(text: string): string {
  return text.replace(/\*+/g, "").replace(/\s+/g, " ").trim();
}

export interface SectionMatch {
  /** Nested sub-headings count as body: they are part of the section's substance. */
  body: string;
  /**
   * Non-blank body lines. A floor on this catches deletion and nothing else:
   * padding satisfies it. What must survive is asserted by name against `body`.
   */
  bodyLines: number;
  /** How many headings matched. More than one means the file has forked. */
  matches: number;
}

/** The section whose heading equals `heading`, or null when none does. */
export function findSection(markdown: string, heading: string): SectionMatch | null {
  const want = normalizeHeading(heading);
  const lines = markdown.split("\n");
  // A `# comment` inside a code fence is not a heading.
  const bare = stripFencedBlocks(lines);
  let matches = 0;
  let level = 0;
  let start = -1;

  for (const [i, line] of bare.entries()) {
    const m = HEADING_RE.exec(line);
    if (!m || normalizeHeading(m[2] ?? "") !== want) continue;
    matches += 1;
    if (start === -1) {
      start = i + 1;
      level = (m[1] ?? "").length;
    }
  }
  if (start === -1) return null;

  const body: string[] = [];
  for (let i = start; i < lines.length; i += 1) {
    const m = HEADING_RE.exec(bare[i] ?? "");
    if (m && (m[1] ?? "").length <= level) break;
    body.push(lines[i] ?? "");
  }
  return {
    matches,
    body: body.join("\n"),
    bodyLines: body.filter((l) => l.trim() !== "").length,
  };
}
