/**
 * Walk the documentation tree and classify every markdown file.
 *
 * Nothing is thrown: a file with no frontmatter or an invalid one is collected,
 * so `verify` can report every broken file in one pass. The entry file and the
 * two generated indexes are emit targets and are never walked, so an index can
 * never list itself.
 */

import path from "node:path";
import type { Config } from "../config.js";
import { buildFrontmatterSchema, readFrontmatterFile, type ParsedFile } from "./frontmatter.js";
import { isUnder, listMarkdown, relPosix } from "./paths.js";

export interface WalkResult {
  /** Valid frontmatter, and not `indexed: false`. */
  indexed: ParsedFile[];
  /** Valid frontmatter with `indexed: false`. */
  unindexed: ParsedFile[];
  /** Root-relative paths with no frontmatter block at all. */
  missingFrontmatter: string[];
  /** Files whose frontmatter failed to parse or to validate. */
  schemaErrors: Array<{ path: string; error: string }>;
}

export function walkDocs(root: string, config: Config): WalkResult {
  const result: WalkResult = {
    indexed: [],
    unindexed: [],
    missingFrontmatter: [],
    schemaErrors: [],
  };
  const schema = buildFrontmatterSchema({
    categories: config.categories.map((c) => c.name),
    summaryMaxLength: config.summaryMaxLength,
  });
  const emitTargets = new Set([config.entryFile, config.liveIndex, config.archiveIndex]);
  const excludes = config.exclude.map((s) => new RegExp(s));

  for (const abs of listMarkdown(path.join(root, config.docsDir))) {
    const rel = relPosix(root, abs);
    if (emitTargets.has(rel) || excludes.some((re) => re.test(rel))) continue;
    try {
      const parsed = readFrontmatterFile(abs, rel, schema);
      if (parsed === null) result.missingFrontmatter.push(rel);
      else if (parsed.frontmatter.indexed) result.indexed.push(parsed);
      else result.unindexed.push(parsed);
    } catch (err) {
      result.schemaErrors.push({
        path: rel,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return result;
}

/**
 * Does this document belong in the archive index? Either half of the contract
 * says so: a status that is no longer active, or a home under the archive.
 */
export function isArchived(file: ParsedFile, config: Config): boolean {
  return file.frontmatter.status !== "active" || isUnder(file.path, config.archiveDir);
}
