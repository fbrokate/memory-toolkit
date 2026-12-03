#!/usr/bin/env node
import { filterToStaged, runVerify, seedLedger } from "../verify.js";
import { report, runCli } from "./shared.js";

await runCli(
  "verify",
  [
    "Check the documentation tree. Writes nothing.",
    "",
    "  --staged          report only errors in staged files (for a pre-commit hook)",
    "  --print-ledger    print the ledger today's dangling references would need",
  ],
  { staged: { type: "boolean" }, "print-ledger": { type: "boolean" } },
  ({ root, config, flags }) => {
    if (flags["print-ledger"]) {
      console.log(JSON.stringify(seedLedger(root, config), null, 2));
      return 0;
    }
    const result = runVerify(root, config);
    const errors = flags["staged"] ? filterToStaged(root, result.errors) : result.errors;
    report(errors, result.warnings);
    const summary = `${errors.length} error(s), ${result.warnings.length} warning(s)`;
    if (errors.length > 0) {
      console.error(`verify: FAILED — ${summary}`);
      return 1;
    }
    console.log(`verify: OK — ${summary}`);
    return 0;
  },
);
