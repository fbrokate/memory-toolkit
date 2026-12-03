/**
 * Managed-block markers.
 *
 * A region bounded by
 *
 *   <!-- managed:begin:NAME -->
 *   ... regenerated content ...
 *   <!-- managed:end:NAME -->
 *
 * is owned by the tooling; everything outside the markers is hand-authored and
 * is preserved byte for byte. Hand edits inside a block are overwritten by the
 * next refresh, so the source they came from is the thing to edit.
 *
 * The text-level functions are pure. The `File` wrappers exist for callers that
 * hold a path rather than a string.
 */

import fs from "node:fs";

export interface MarkerBlock {
  name: string;
  /** Content between the markers, excluding the marker lines themselves. */
  content: string;
  /** 0-indexed line of the begin marker. */
  startLine: number;
  /** 0-indexed line of the end marker. */
  endLine: number;
}

export class MarkerError extends Error {
  constructor(
    public readonly file: string,
    public readonly reason: string,
  ) {
    super(`${file}: ${reason}`);
    this.name = "MarkerError";
  }
}

const BEGIN_RE = /^<!-- managed:begin:([a-z0-9-]+) -->$/;
const END_RE = /^<!-- managed:end:([a-z0-9-]+) -->$/;
const INSERT_RE = /^<!-- managed:insert:([a-z0-9-]+) -->$/;

/** A block name that the marker grammar can match. */
export const BLOCK_NAME_RE = /^[a-z0-9-]+$/;

/**
 * Parse every managed block in a text. Throws on malformed, orphaned, nested
 * or duplicate markers: a file whose ownership is ambiguous is never written.
 */
export function parseMarkers(text: string, file = "<text>"): MarkerBlock[] {
  const lines = text.split("\n");
  const blocks: MarkerBlock[] = [];
  const seen = new Set<string>();
  let open: { name: string; line: number } | null = null;

  for (const [i, line] of lines.entries()) {
    const begin = BEGIN_RE.exec(line)?.[1];
    const end = END_RE.exec(line)?.[1];

    if (begin !== undefined) {
      if (open !== null) {
        throw new MarkerError(
          file,
          `nested begin marker '${begin}' on line ${i + 1} (previous '${open.name}' on line ${open.line + 1} not yet closed)`,
        );
      }
      if (seen.has(begin)) {
        throw new MarkerError(file, `duplicate marker '${begin}' on line ${i + 1}`);
      }
      open = { name: begin, line: i };
    } else if (end !== undefined) {
      if (open === null) {
        throw new MarkerError(file, `orphan end marker '${end}' on line ${i + 1}`);
      }
      if (open.name !== end) {
        throw new MarkerError(
          file,
          `mismatched end marker '${end}' on line ${i + 1} (expected '${open.name}', opened on line ${open.line + 1})`,
        );
      }
      blocks.push({
        name: open.name,
        content: lines.slice(open.line + 1, i).join("\n"),
        startLine: open.line,
        endLine: i,
      });
      seen.add(open.name);
      open = null;
    }
  }

  if (open !== null) {
    throw new MarkerError(file, `unclosed begin marker '${open.name}' on line ${open.line + 1}`);
  }
  return blocks;
}

/** One block by name, or null when the text does not carry it. */
export function readBlock(text: string, name: string, file = "<text>"): MarkerBlock | null {
  return parseMarkers(text, file).find((b) => b.name === name) ?? null;
}

/**
 * Replace a block's content and return the new text. Throws when the marker
 * pair is absent: where a block lives is a hand decision, never a guess.
 */
export function replaceBlock(
  text: string,
  name: string,
  newContent: string,
  file = "<text>",
): string {
  const block = readBlock(text, name, file);
  if (block === null) throw new MarkerError(file, `missing marker '${name}'`);

  // No leading or trailing blank lines inside a block, so that two renderers
  // that disagree only about whitespace do not produce a diff.
  const normalized = newContent.replace(/^(?:[ \t]*\n)+/, "").replace(/\s+$/, "");
  if (block.content === normalized) return text;

  // Content that itself carries a marker would be unreadable on the next run.
  for (const line of normalized.split("\n")) {
    if (BEGIN_RE.test(line) || END_RE.test(line)) {
      throw new MarkerError(file, `content for '${name}' contains a managed marker line`);
    }
  }

  const lines = text.split("\n");
  return [
    ...lines.slice(0, block.startLine + 1),
    normalized,
    ...lines.slice(block.endLine),
  ].join("\n");
}

/** Throw unless every named block is present. */
export function ensureMarkers(text: string, names: readonly string[], file = "<text>"): void {
  const present = new Set(parseMarkers(text, file).map((b) => b.name));
  const missing = names.filter((n) => !present.has(n));
  if (missing.length > 0) {
    throw new MarkerError(file, `missing markers: ${missing.join(", ")}`);
  }
}

/** Parse the managed blocks of a file on disk. */
export function parseMarkersFile(filePath: string): MarkerBlock[] {
  return parseMarkers(fs.readFileSync(filePath, "utf8"), filePath);
}

/** Replace a block in a file on disk; writes only when the content moved. */
export function writeBlockFile(
  filePath: string,
  name: string,
  newContent: string,
): { changed: boolean } {
  const before = fs.readFileSync(filePath, "utf8");
  const after = replaceBlock(before, name, newContent, filePath);
  if (after === before) return { changed: false };
  fs.writeFileSync(filePath, after);
  return { changed: true };
}

/**
 * Bootstrap helper: turn every `<!-- managed:insert:NAME -->` placeholder line
 * into an empty begin/end pair. Returns the new text and how many it expanded.
 */
export function expandPlaceholders(text: string): { text: string; count: number } {
  let count = 0;
  const out = text.split("\n").flatMap((line) => {
    const name = INSERT_RE.exec(line)?.[1];
    if (name === undefined) return [line];
    count += 1;
    return [`<!-- managed:begin:${name} -->`, `<!-- managed:end:${name} -->`];
  });
  return { text: out.join("\n"), count };
}
