import path from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { ConfigError, loadConfig, type Config } from "../config.js";
import { firstDifference, type RefreshResult } from "../refresh.js";
import { renderError, type VerifyError } from "../lib/types.js";

export const COMMON_HELP = [
  "  --root <dir>      tree to work on (default: the current directory)",
  "  --config <file>   config file (default: memory-toolkit.config.mjs or .json)",
  "  --help            show this help",
];

interface Cli {
  root: string;
  config: Config;
  flags: Record<string, string | boolean | undefined>;
}

/**
 * Parse arguments, load the config, run, exit. Exit codes: 0 clean, 1 findings,
 * 2 the tool could not run (bad flag, bad config). An unknown flag is an error:
 * a misspelled `--staged` must not silently mean something else.
 */
export async function runCli(
  name: string,
  help: readonly string[],
  options: NonNullable<ParseArgsConfig["options"]>,
  main: (cli: Cli) => number,
): Promise<void> {
  try {
    const { values } = parseArgs({
      options: {
        root: { type: "string" },
        config: { type: "string" },
        help: { type: "boolean" },
        ...options,
      },
      strict: true,
    });
    const flags = values as Cli["flags"];
    if (flags["help"]) {
      console.log([`Usage: ${name} [options]`, "", ...help, "", ...COMMON_HELP].join("\n"));
      return;
    }
    const root = path.resolve(typeof flags["root"] === "string" ? flags["root"] : ".");
    const config = await loadConfig(
      root,
      typeof flags["config"] === "string" ? flags["config"] : undefined,
    );
    process.exitCode = main({ root, config, flags });
  } catch (err) {
    const expected =
      err instanceof ConfigError || (err as { code?: string }).code?.startsWith("ERR_PARSE_ARGS");
    console.error(expected ? `${name}: ${(err as Error).message}` : err);
    process.exitCode = 2;
  }
}

export function report(errors: readonly VerifyError[], warnings: readonly VerifyError[]): void {
  for (const w of warnings) console.warn(`WARN: ${renderError(w)}`);
  for (const e of errors) console.error(`ERR:  ${renderError(e)}`);
}

export function reportStale(result: RefreshResult): void {
  console.error("Managed content is stale. Run `refresh` and commit the result:");
  for (const p of result.plan.filter((x) => result.changed.includes(x.file))) {
    if (p.before === null) {
      console.error(`  ${p.file}: would be created`);
      continue;
    }
    const d = firstDifference(p.before, p.after);
    if (d === null) continue;
    console.error(`  ${p.file}:${d.line}`);
    console.error(`    - ${d.before}`);
    console.error(`    + ${d.after}`);
  }
}
