/**
 * Verify the integrity of a documentation tree. Every check is a pure function
 * of the tree, its config and its ledger; nothing here writes.
 *
 * The house rule for a check: it must be possible to show it red for the thing
 * it guards. Each one has a test on its failing side.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Config } from "./config.js";
import { parseFrontmatter } from "./lib/frontmatter.js";
import { evaluateRefs, loadLedger, seedRows, type Ledger } from "./lib/ledger.js";
import { findSection, normalizeProse } from "./lib/markdown-sections.js";
import { ensureMarkers, readBlock } from "./lib/markers.js";
import { isUnder, readIfExists, relPosix } from "./lib/paths.js";
import { ARCHIVE_INDEX_BLOCK, ENTRY_BLOCK, LIVE_INDEX_BLOCK } from "./lib/rebuild-index.js";
import { collectCodeRefs, collectDocRefs } from "./lib/refs.js";
import type { VerifyError, VerifyResult } from "./lib/types.js";
import { walkDocs, type WalkResult } from "./lib/walker.js";

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The entry file exists, and nothing else in the tree claims to be it. */
export function checkEntryFile(root: string, config: Config): VerifyError[] {
  if (!fs.existsSync(path.join(root, config.entryFile))) {
    return [
      { file: config.entryFile, category: "entry-file", message: "the entry file does not exist" },
    ];
  }
  if (!config.singleEntryFile) return [];

  const name = path.posix.basename(config.entryFile);
  const found: string[] = [];
  const scan = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      // Dot-directories hold tooling state (git, caches, other worktrees).
      if (entry.isSymbolicLink() || entry.name === "node_modules") continue;
      const abs = path.join(dir, entry.name);
      const rel = relPosix(root, abs);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && !isUnder(rel, config.archiveDir)) scan(abs);
      } else if (entry.isFile() && entry.name === name) {
        found.push(rel);
      }
    }
  };
  scan(root);
  return found
    .filter((rel) => rel !== config.entryFile)
    .map((rel) => ({
      file: rel,
      category: "duplicate-entry-file",
      message: `a second ${name} — ${config.entryFile} is the entry file, and two of them is two answers`,
    }));
}

/** Every document declares itself, and every declaration satisfies the schema. */
export function checkFrontmatter(walk: WalkResult): VerifyError[] {
  return [
    ...walk.missingFrontmatter.map((file) => ({
      file,
      category: "missing-frontmatter",
      message: "file has no YAML frontmatter block",
    })),
    ...walk.schemaErrors.map(({ path: file, error }) => ({
      file,
      category: "frontmatter-schema",
      message: error,
    })),
  ];
}

/** Nothing under the archive claims to be live. */
export function checkArchiveInvariant(walk: WalkResult, config: Config): VerifyError[] {
  return [...walk.indexed, ...walk.unindexed]
    .filter((f) => isUnder(f.path, config.archiveDir) && f.frontmatter.status === "active")
    .map((f) => ({
      file: f.path,
      category: "archive-invariant",
      message: `a file under ${config.archiveDir}/ cannot have status "active"`,
    }));
}

/** Every file that must carry a managed block carries it, well-formed. */
export function checkMarkers(root: string, config: Config): VerifyError[] {
  const required = new Map<string, Set<string>>([[config.entryFile, new Set([ENTRY_BLOCK])]]);
  const add = (file: string, block: string): void => {
    const set = required.get(file);
    if (set) set.add(block);
    else required.set(file, new Set([block]));
  };
  for (const [file, blocks] of Object.entries(config.requiredMarkers)) {
    for (const b of blocks) add(file, b);
  }
  for (const g of config.generators) add(g.file, g.block);

  const errors: VerifyError[] = [];
  for (const [file, blocks] of required) {
    const text = readIfExists(path.join(root, file));
    if (text === null) {
      // The entry file's absence is checkEntryFile's finding.
      if (file !== config.entryFile) {
        errors.push({ file, category: "marker", message: "must carry managed blocks, and does not exist" });
      }
      continue;
    }
    try {
      ensureMarkers(text, [...blocks], file);
    } catch (err) {
      errors.push({ file, category: "marker", message: message(err) });
    }
  }
  return errors;
}

/**
 * Where the index lives. The entry file holds ONE pointer line; the rows live
 * in the generated files. The day a table reappears in the entry file, or a
 * generated file loses its markers or its `indexed: false`, this goes red.
 */
export function checkIndexPlacement(root: string, config: Config): VerifyError[] {
  const errors: VerifyError[] = [];
  const category = "index-placement";

  const entry = readIfExists(path.join(root, config.entryFile));
  if (entry !== null) {
    let block: ReturnType<typeof readBlock> = null;
    try {
      block = readBlock(entry, ENTRY_BLOCK, config.entryFile);
    } catch {
      // Malformed markers are checkMarkers' finding.
    }
    const body = block?.content.split("\n").filter((l) => l.trim() !== "") ?? [];
    if (body.length > 1 || body.some((l) => /^(\||#{1,6}\s)/.test(l))) {
      errors.push({
        file: config.entryFile,
        line: (block?.startLine ?? 0) + 1,
        category,
        message: `the ${ENTRY_BLOCK} block must be ONE pointer line, found ${body.length} — the index lives in ${config.liveIndex}; run refresh`,
      });
    }
  }

  const generated = [
    { file: config.liveIndex, block: LIVE_INDEX_BLOCK },
    { file: config.archiveIndex, block: ARCHIVE_INDEX_BLOCK },
  ];
  for (const { file, block } of generated) {
    const text = readIfExists(path.join(root, file));
    if (text === null) {
      errors.push({ file, category, message: "the generated index is missing — run refresh" });
      continue;
    }
    try {
      ensureMarkers(text, [block], file);
      if (parseFrontmatter(text)?.data["indexed"] !== false) {
        errors.push({
          file,
          category,
          message: "frontmatter must declare `indexed: false` so the index never lists itself",
        });
      }
    } catch (err) {
      errors.push({ file, category, message: message(err) });
    }
  }
  return errors;
}

/** Lines the way `wc -l` counts them: a gate whose number is arguable gets argued with. */
export function countLines(text: string): number {
  return text.length === 0 ? 0 : text.replace(/\n$/, "").split("\n").length;
}

/** Judge one file against its budget. The boundary is inclusive. */
export function evaluateLineBudget(
  file: string,
  text: string | null,
  max: number,
  opts: { warnWithin?: number | undefined; hint?: string | undefined } = {},
): VerifyResult {
  if (text === null) {
    // A budget on a file that is not there is a typo that switches the gate off.
    return {
      errors: [{ file, category: "line-budget", message: "has a line budget but does not exist" }],
      warnings: [],
    };
  }
  const lines = countLines(text);
  const hint = opts.hint ? ` — ${opts.hint}` : "";
  if (lines > max) {
    return {
      errors: [
        { file, category: "line-budget", message: `${lines} lines exceeds budget of ${max}${hint}` },
      ],
      warnings: [],
    };
  }
  if (opts.warnWithin !== undefined && lines > max - opts.warnWithin) {
    return {
      errors: [],
      warnings: [
        { file, category: "line-budget", message: `${lines} lines approaching budget of ${max}${hint}` },
      ],
    };
  }
  return { errors: [], warnings: [] };
}

/** Required sections are real headings, are not emptied, and still say what they must. */
export function checkRequiredSections(root: string, config: Config): VerifyError[] {
  const errors: VerifyError[] = [];
  const category = "required-section";
  for (const { file, heading, minBodyLines, mustContain } of config.requiredSections) {
    const text = readIfExists(path.join(root, file));
    if (text === null) {
      errors.push({ file, category, message: "must carry required sections, and does not exist" });
      continue;
    }
    const section = findSection(text, heading);
    if (section === null) {
      errors.push({ file, category, message: `no heading reads exactly "${heading}"` });
      continue;
    }
    if (section.matches > 1) {
      errors.push({
        file,
        category,
        message: `${section.matches} headings read "${heading}" — the file has forked`,
      });
    }
    if (section.bodyLines < minBodyLines) {
      errors.push({
        file,
        category,
        message: `"${heading}" has ${section.bodyLines} non-blank body line(s), floor is ${minBodyLines}`,
      });
    }
    const body = normalizeProse(section.body);
    for (const needle of mustContain) {
      if (!body.includes(normalizeProse(needle))) {
        errors.push({ file, category, message: `"${heading}" no longer says: ${needle}` });
      }
    }
  }
  return errors;
}

/** Pinned index rows point at files that exist. */
export function checkPinned(root: string, config: Config): VerifyError[] {
  return config.pinned
    .filter((p) => !fs.existsSync(path.join(root, p.path)))
    .map((p) => ({
      file: p.path,
      category: "pinned",
      message: "is pinned in the index but does not exist",
    }));
}

/** Document and code references, judged against the ledger. */
export function checkRefs(root: string, config: Config, ledger: Ledger): VerifyResult {
  const exists = (ref: string): boolean => fs.existsSync(path.join(root, ref));
  const docs = evaluateRefs(collectDocRefs(root, config), ledger.docRefs, {
    category: "dangling-ref",
    noun: "file",
    ledgerFile: config.ledgerFile,
    exists,
  });
  const code = evaluateRefs(collectCodeRefs(root, config), ledger.codeRefs, {
    category: "code-ref",
    noun: "code path",
    ledgerFile: config.ledgerFile,
    exists,
  });
  return {
    errors: [...docs.errors, ...code.errors],
    warnings: [...docs.warnings, ...code.warnings],
  };
}

/** Every check, in one pass. */
export function runVerify(root: string, config: Config): VerifyResult {
  const errors: VerifyError[] = [];
  const warnings: VerifyError[] = [];
  const walk = walkDocs(root, config);

  errors.push(...checkEntryFile(root, config));
  errors.push(...checkFrontmatter(walk));
  errors.push(...checkArchiveInvariant(walk, config));
  errors.push(...checkMarkers(root, config));
  errors.push(...checkIndexPlacement(root, config));
  errors.push(...checkPinned(root, config));
  errors.push(...checkRequiredSections(root, config));
  for (const b of config.lineBudgets) {
    const r = evaluateLineBudget(b.file, readIfExists(path.join(root, b.file)), b.max, b);
    errors.push(...r.errors);
    warnings.push(...r.warnings);
  }
  const refs = checkRefs(root, config, loadLedger(root, config.ledgerFile));
  errors.push(...refs.errors);
  warnings.push(...refs.warnings);

  return { errors, warnings };
}

/** The ledger that would make today's dangling references pass: an adoption aid. */
export function seedLedger(root: string, config: Config): Ledger {
  return {
    docRefs: seedRows(collectDocRefs(root, config)),
    codeRefs: seedRows(collectCodeRefs(root, config)),
  };
}

/**
 * Only the errors whose file is staged, for a pre-commit hook: the whole tree is
 * still scanned, but a commit is not blocked by somebody else's broken file.
 * When git cannot answer, every error is kept.
 */
export function filterToStaged(root: string, errors: readonly VerifyError[]): VerifyError[] {
  try {
    const out = execFileSync("git", ["diff", "--name-only", "--cached", "--relative", "-z"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const staged = new Set(out.split("\0").filter(Boolean));
    return errors.filter((e) => staged.has(e.file));
  } catch {
    return [...errors];
  }
}
