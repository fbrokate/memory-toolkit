#!/usr/bin/env node
import { runRefresh } from "../refresh.js";
import { report, runCli } from "./shared.js";

await runCli(
  "refresh",
  [
    "Regenerate every managed block, verifying before and after.",
    "",
    "  --dry-run         write previews to .memory-preview/ and leave the tree alone",
  ],
  { "dry-run": { type: "boolean" } },
  ({ root, config, flags }) => {
    const dryRun = flags["dry-run"] === true;
    const result = runRefresh(root, config, { mode: dryRun ? "dry-run" : "write" });
    report(result.errors, result.warnings);
    if (!result.ok) {
      console.error(`refresh: FAILED at ${result.stage} — ${result.errors.length} error(s)`);
      if (result.stage === "post-verify" && result.changed.length > 0) {
        console.error(`refresh: these files were written: ${result.changed.join(", ")}`);
      }
      return 1;
    }
    for (const file of result.changed) console.log(`  ${dryRun ? "would change" : "changed"}: ${file}`);
    if (result.changed.length === 0) console.log("refresh: no-op");
    else if (dryRun) console.log("refresh: dry run — previews in .memory-preview/");
    else console.log(`refresh: ${result.changed.length} file(s) regenerated`);
    return 0;
  },
);
