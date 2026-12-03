/**
 * The frontmatter contract: every document in the tree declares itself with a
 * YAML header, and every read is validated against one schema.
 */

import fs from "node:fs";
import matter from "gray-matter";
import { z } from "zod";

export const STATUSES = ["active", "complete", "archived"] as const;

export interface FrontmatterOptions {
  /** The category vocabulary. A category outside it is a schema error. */
  categories: readonly string[];
  /** Longest permitted `summary`: it is one table cell in the index. */
  summaryMaxLength: number;
}

/**
 * Build the schema for a vocabulary. Unknown keys are kept, so a project can
 * carry its own fields and read them back from a generator.
 */
export function buildFrontmatterSchema(opts: FrontmatterOptions) {
  return z.looseObject({
    title: z.string().min(1),
    category: z.string().refine((c) => opts.categories.includes(c), {
      error: (issue) =>
        `unknown category ${JSON.stringify(issue.input)} (expected one of: ${opts.categories.join(", ")})`,
    }),
    status: z.enum(STATUSES),
    summary: z.string().min(1).max(opts.summaryMaxLength),
    schemaVersion: z.number().int().positive().default(1),
    /** `false` keeps a file validated but out of the file index. */
    indexed: z.boolean().default(true),
    /** Always a QUOTED string: an unquoted `8.0` reaches a YAML parser as the number 8. */
    phase: z.string().optional(),
    parent: z.string().optional(),
    owner: z.string().optional(),
    /** ISO date. YAML parses an unquoted date to a Date; it is normalised back. */
    completed: z
      .union([z.string(), z.date()])
      .transform((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v))
      .optional(),
  });
}

export type Frontmatter = z.infer<ReturnType<typeof buildFrontmatterSchema>>;

export interface ParsedFile {
  /** Root-relative path with forward slashes. */
  path: string;
  frontmatter: Frontmatter;
  /** The body after the frontmatter. */
  content: string;
}

/** Remove a UTF-8 byte-order mark. */
function stripBom(raw: string): string {
  return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
}

/**
 * Whether a text opens with a YAML frontmatter fence. The first line must be
 * exactly `---`: a fence that names a language (`---js`) is not this contract,
 * and is never handed to the parser, whose JavaScript engine would evaluate it.
 */
export function hasFrontmatter(raw: string): boolean {
  return /^---[ \t]*\r?\n/.test(stripBom(raw));
}

/** Parse the YAML header without validating it. Returns null when there is none. */
export function parseFrontmatter(
  raw: string,
): { data: Record<string, unknown>; content: string } | null {
  if (!hasFrontmatter(raw)) return null;
  // The options object is load-bearing: without one, gray-matter caches by
  // content, and a file whose YAML failed to parse comes back from the cache as
  // an empty object on the second read instead of throwing again.
  const parsed = matter(stripBom(raw), {});
  return { data: parsed.data, content: parsed.content };
}

/**
 * Read and validate one document. Returns null when it has no frontmatter;
 * throws, with the path, when the header does not satisfy the schema.
 */
export function readFrontmatterFile(
  absPath: string,
  relPath: string,
  schema: ReturnType<typeof buildFrontmatterSchema>,
): ParsedFile | null {
  const parsed = parseFrontmatter(fs.readFileSync(absPath, "utf8"));
  if (parsed === null) return null;
  const result = schema.safeParse(parsed.data);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ");
    throw new Error(`invalid frontmatter (${issues})`);
  }
  return { path: relPath, frontmatter: result.data, content: parsed.content };
}
