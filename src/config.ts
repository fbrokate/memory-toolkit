/**
 * Configuration. Everything has a default, so a tree with a `MEMORY.md` and a
 * `memory/` directory needs no config file at all.
 *
 * Loaded from `memory-toolkit.config.mjs` (data plus custom generators) or
 * `memory-toolkit.config.json` (data only) at the root. Unknown keys are an
 * error: a typo in a gate's configuration must not quietly switch the gate off.
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { BLOCK_NAME_RE } from "./lib/markers.js";
import type { WalkResult } from "./lib/walker.js";

/** A custom managed block: where it lives, and the pure function that renders it. */
export interface BlockGenerator {
  /** Root-relative file that carries the marker pair. */
  file: string;
  /** Marker name. */
  block: string;
  /**
   * Render the block. Must be a pure function of the tree: no wall clock, no
   * environment, nothing that differs between two checkouts of one commit, or
   * the no-op proof cannot hold.
   */
  render(input: { root: string; walk: WalkResult }): string;
}

const DEFAULT_CATEGORIES = [
  { name: "roadmap", heading: "Roadmap" },
  { name: "tracker", heading: "Trackers" },
  { name: "brief", heading: "Briefs" },
  { name: "spec", heading: "Specs" },
  { name: "design", heading: "Design & Research" },
  { name: "decision", heading: "Decisions" },
  { name: "handoff", heading: "Handoffs" },
  { name: "audit", heading: "Audits" },
  { name: "infra", heading: "Infrastructure" },
  { name: "coordination", heading: "Coordination" },
  { name: "guide", heading: "Guides" },
  { name: "reference", heading: "Reference" },
  { name: "archive", heading: "Archive" },
];

const relPath = z
  .string()
  .min(1)
  .refine((p) => !path.isAbsolute(p) && !p.split(/[\\/]/).includes(".."), {
    error: "must be a path inside the root",
  })
  .transform((p) => path.posix.normalize(p.replace(/\\/g, "/")).replace(/\/$/, ""));

const regexSource = z.string().refine(
  (s) => {
    try {
      new RegExp(s);
      return true;
    } catch {
      return false;
    }
  },
  { error: "not a valid regular expression" },
);

const blockName = z.string().regex(BLOCK_NAME_RE, "block names are lowercase letters, digits and -");

const ConfigSchema = z.strictObject({
  /** The session index: hand-authored prose around managed blocks. */
  entryFile: relPath.default("MEMORY.md"),
  /** The documentation tree. Every `.md` under it must carry frontmatter. */
  docsDir: relPath.default("memory"),
  /** Historical documents. Default: `<docsDir>/archive`. */
  archiveDir: relPath.optional(),
  /** Generated index of active documents. Default: `<docsDir>/file-index.md`. */
  liveIndex: relPath.optional(),
  /** Generated index of completed documents. Default: `<archiveDir>/file-index-archive.md`. */
  archiveIndex: relPath.optional(),
  /** Error when a second file with the entry file's name exists in the tree. */
  singleEntryFile: z.boolean().default(true),

  /** The category vocabulary, in index order. */
  categories: z
    .array(z.strictObject({ name: z.string().min(1), heading: z.string().min(1) }))
    .min(1)
    .default(DEFAULT_CATEGORIES),
  summaryMaxLength: z.number().int().positive().default(120),
  /** Documents never walked at all. Regular expressions over root-relative paths. */
  exclude: z.array(regexSource).default([]),
  /** Documents validated but left out of the index. Regular expressions. */
  indexExclude: z.array(regexSource).default([]),
  /** Files that cannot carry frontmatter but belong in the live index. */
  pinned: z
    .array(
      z.strictObject({
        path: relPath,
        title: z.string().min(1),
        summary: z.string().min(1),
        category: z.string().min(1),
      }),
    )
    .default([]),

  /** Files and directories outside `docsDir` whose references are also checked. */
  extraSources: z.array(relPath).default(["CLAUDE.md", "AGENTS.md", ".claude/skills"]),
  /** Which scanned files have their relative links resolved. Regular expressions. */
  relativeLinkScope: z.array(regexSource).default([".*"]),
  /** Source trees whose paths, cited from a document, must exist. `[]` turns it off. */
  codeRoots: z.array(relPath).default(["src", "scripts"]),
  codeExtensions: z
    .array(z.string().regex(/^[A-Za-z0-9]+$/))
    .min(1)
    .default([
      "ts", "tsx", "js", "jsx", "mjs", "cjs", "css", "json", "sql", "sh",
      "py", "go", "rs", "java", "kt", "rb", "swift", "c", "h", "cpp", "cs", "php",
    ]),
  /** The shrink-only debt ledger. */
  ledgerFile: relPath.default("memory-toolkit.ledger.json"),

  /** Files whose length is enforced. */
  lineBudgets: z
    .array(
      z.strictObject({
        file: relPath,
        max: z.number().int().positive(),
        warnWithin: z.number().int().nonnegative().optional(),
        hint: z.string().optional(),
      }),
    )
    .default([]),
  /** Managed blocks that must be present, per file. The index blocks are implied. */
  requiredMarkers: z.record(relPath, z.array(blockName)).default({}),
  /** Sections that must exist, must not be emptied, and must keep saying a thing. */
  requiredSections: z
    .array(
      z.strictObject({
        file: relPath,
        heading: z.string().min(1),
        minBodyLines: z.number().int().nonnegative().default(1),
        mustContain: z.array(z.string().min(1)).default([]),
      }),
    )
    .default([]),

  /** Custom managed blocks (`.mjs` config only). */
  generators: z
    .array(
      z.strictObject({
        file: relPath,
        block: blockName,
        render: z.custom<BlockGenerator["render"]>((v) => typeof v === "function", {
          error: "render must be a function",
        }),
      }),
    )
    .default([]),
});

export type ConfigInput = z.input<typeof ConfigSchema>;

export type Config = z.output<typeof ConfigSchema> & {
  archiveDir: string;
  liveIndex: string;
  archiveIndex: string;
};

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

/** Validate raw config and fill in the defaults that derive from other fields. */
export function resolveConfig(raw: unknown = {}, source = "config"): Config {
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    throw new ConfigError(`${source}: ${issues}`);
  }
  const c = parsed.data;
  const archiveDir = c.archiveDir ?? `${c.docsDir}/archive`;
  const config: Config = {
    ...c,
    archiveDir,
    liveIndex: c.liveIndex ?? `${c.docsDir}/file-index.md`,
    archiveIndex: c.archiveIndex ?? `${archiveDir}/file-index-archive.md`,
  };
  const names = new Set(config.categories.map((x) => x.name));
  for (const p of config.pinned) {
    if (!names.has(p.category)) {
      throw new ConfigError(`${source}: pinned ${p.path} names unknown category "${p.category}"`);
    }
  }
  return config;
}

export const CONFIG_FILES = ["memory-toolkit.config.mjs", "memory-toolkit.config.json"] as const;

/** Load the config for a root. An explicit file that does not exist is an error. */
export async function loadConfig(root: string, explicit?: string): Promise<Config> {
  let file: string | undefined;
  if (explicit !== undefined) {
    file = path.resolve(root, explicit);
    if (!fs.existsSync(file)) throw new ConfigError(`config file not found: ${file}`);
  } else {
    file = CONFIG_FILES.map((f) => path.join(root, f)).find((f) => fs.existsSync(f));
  }
  if (file === undefined) return resolveConfig({}, "defaults");

  const name = path.basename(file);
  if (file.endsWith(".json")) {
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (err) {
      throw new ConfigError(`${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
    return resolveConfig(raw, name);
  }
  const mod = (await import(pathToFileURL(file).href)) as { default?: unknown };
  if (mod.default === undefined) throw new ConfigError(`${name}: no default export`);
  return resolveConfig(mod.default, name);
}
