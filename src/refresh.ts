/**
 * Regenerate every managed block, and prove that nothing needed regenerating.
 *
 *   write     pre-verify, render, write what moved, post-verify
 *   check     pre-verify, render, compare; never writes. A committed tree on
 *             which refresh would change anything is a failure (the CI proof)
 *   dry-run   render and write previews to a directory; the tree is untouched
 *
 * Rendering is done in memory against the tree as it stands, so `check` cannot
 * leave a half-written file behind and needs nothing to restore.
 */

import fs from "node:fs";
import path from "node:path";
import type { Config } from "./config.js";
import { parseMarkers, replaceBlock } from "./lib/markers.js";
import { readIfExists } from "./lib/paths.js";
import {
  ARCHIVE_INDEX_BLOCK,
  ENTRY_BLOCK,
  LIVE_INDEX_BLOCK,
  renderIndex,
  scaffoldIndex,
} from "./lib/rebuild-index.js";
import type { VerifyError } from "./lib/types.js";
import { walkDocs } from "./lib/walker.js";
import { runVerify } from "./verify.js";

export interface PlannedFile {
  file: string;
  /** null when the file does not exist yet. */
  before: string | null;
  after: string;
  /** The managed blocks this run owns in the file. */
  blocks: string[];
}

/**
 * Render every managed block in memory. Throws a MarkerError when a block has
 * no home: where a block lives is a hand edit, and is never guessed.
 */
export function planRefresh(root: string, config: Config): PlannedFile[] {
  const walk = walkDocs(root, config);
  const index = renderIndex(walk, config);
  const planned = new Map<string, PlannedFile>();

  const put = (file: string, block: string, content: string, scaffold?: string): void => {
    let entry = planned.get(file);
    if (entry === undefined) {
      const before = readIfExists(path.join(root, file));
      const start = before ?? scaffold;
      if (start === undefined) throw new Error(`${file}: does not exist, so block '${block}' has no home`);
      entry = { file, before, after: start, blocks: [] };
      planned.set(file, entry);
    }
    if (entry.blocks.includes(block)) throw new Error(`${file}: two generators claim block '${block}'`);
    entry.after = replaceBlock(entry.after, block, content, file);
    entry.blocks.push(block);
  };

  put(config.entryFile, ENTRY_BLOCK, index.pointer);
  put(config.liveIndex, LIVE_INDEX_BLOCK, index.live, scaffoldIndex("live"));
  put(config.archiveIndex, ARCHIVE_INDEX_BLOCK, index.archive, scaffoldIndex("archive"));
  for (const g of config.generators) put(g.file, g.block, g.render({ root, walk }));

  return [...planned.values()];
}

/**
 * The errors a refresh is about to repair itself. Without this, archiving a
 * document leaves the index pointing at its old path, and a refresh that refuses
 * to run because the index is stale could never make it fresh.
 */
function isRepairable(e: VerifyError, plan: readonly PlannedFile[]): boolean {
  if (e.category === "index-placement") return true;
  if (e.category !== "dangling-ref" && e.category !== "code-ref") return false;
  // A citation of a generated file that does not exist yet.
  if (plan.some((p) => p.before === null && p.file === e.ref)) return true;
  // A citation inside a block that is about to be rewritten.
  const owner = plan.find((p) => p.file === e.file);
  if (!owner || owner.before === null || e.line === undefined) return false;
  const line = e.line - 1;
  return parseMarkers(owner.before, owner.file).some(
    (b) => owner.blocks.includes(b.name) && line > b.startLine && line < b.endLine,
  );
}

export type RefreshMode = "write" | "check" | "dry-run";

export interface RefreshResult {
  ok: boolean;
  /** Which step ended the run. */
  stage: "pre-verify" | "render" | "stale" | "post-verify" | "done";
  /** Files that changed, or in check mode would change. */
  changed: string[];
  plan: PlannedFile[];
  errors: VerifyError[];
  warnings: VerifyError[];
}

export function runRefresh(
  root: string,
  config: Config,
  opts: { mode?: RefreshMode; previewDir?: string } = {},
): RefreshResult {
  const mode = opts.mode ?? "write";

  const pre = runVerify(root, config);
  let plan: PlannedFile[];
  try {
    plan = planRefresh(root, config);
  } catch (err) {
    // Verify usually has the better message for the same cause; report both.
    const error: VerifyError = {
      file: config.entryFile,
      category: "render",
      message: err instanceof Error ? err.message : String(err),
    };
    return {
      ok: false,
      stage: "render",
      changed: [],
      plan: [],
      errors: [...pre.errors, error],
      warnings: pre.warnings,
    };
  }

  const changed = plan.filter((p) => p.before !== p.after);
  const names = changed.map((p) => p.file);
  const base = { plan, changed: names, warnings: pre.warnings };

  const blocking = pre.errors.filter((e) => !isRepairable(e, plan));
  if (blocking.length > 0) return { ...base, ok: false, stage: "pre-verify", errors: blocking };

  if (mode === "check") {
    if (changed.length > 0) return { ...base, ok: false, stage: "stale", errors: [] };
    // Nothing would change, so nothing would be repaired: every error stands.
    return { ...base, ok: pre.errors.length === 0, stage: "done", errors: pre.errors };
  }

  if (mode === "dry-run") {
    const dir = opts.previewDir ?? path.join(root, ".memory-preview");
    for (const p of changed) writeFile(path.join(dir, p.file), p.after);
    return { ...base, ok: true, stage: "done", errors: [] };
  }

  for (const p of changed) writeFile(path.join(root, p.file), p.after);
  const post = runVerify(root, config);
  return {
    ...base,
    ok: post.errors.length === 0,
    stage: post.errors.length === 0 ? "done" : "post-verify",
    errors: post.errors,
    warnings: post.warnings,
  };
}

function writeFile(abs: string, text: string): void {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
}

/** The first line on which two texts disagree, for a one-glance report. */
export function firstDifference(
  before: string,
  after: string,
): { line: number; before: string; after: string } | null {
  const a = before.split("\n");
  const b = after.split("\n");
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if (a[i] !== b[i]) return { line: i + 1, before: a[i] ?? "", after: b[i] ?? "" };
  }
  return null;
}
