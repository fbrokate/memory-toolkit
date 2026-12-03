#!/usr/bin/env node
import { runRefresh } from "../refresh.js";
import { report, reportStale, runCli } from "./shared.js";

await runCli(
  "check",
  ["Verify the tree and prove that refresh would change nothing. Writes nothing."],
  {},
  ({ root, config }) => {
    const result = runRefresh(root, config, { mode: "check" });
    report(result.errors, result.warnings);
    if (result.stage === "stale") {
      reportStale(result);
      return 1;
    }
    if (!result.ok) {
      console.error(`check: FAILED at ${result.stage} — ${result.errors.length} error(s)`);
      return 1;
    }
    console.log("check: OK — refresh is a no-op");
    return 0;
  },
);
