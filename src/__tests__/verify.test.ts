import { describe, expect, it } from "vitest";
import type { ConfigInput } from "../config.js";
import { runRefresh } from "../refresh.js";
import { evaluateLineBudget, filterToStaged, runVerify, seedLedger } from "../verify.js";
import { cfg, doc, ENTRY, useTempTree } from "./helpers.js";

const tree = useTempTree();

/** A clean tree: an entry file, one document, indexes generated. */
function clean(input: ConfigInput = {}): void {
  tree.write("MEMORY.md", ENTRY);
  tree.write("memory/a.md", doc());
  const r = runRefresh(tree.root, cfg(input));
  expect(r.errors).toEqual([]);
}
const errors = (input: ConfigInput = {}) => runVerify(tree.root, cfg(input)).errors;
const found = (input: ConfigInput = {}) => errors(input).map((e) => `${e.file} ${e.category}`);

describe("runVerify", () => {
  it("CONTROL — a clean tree has no errors and no warnings", () => {
    clean();
    expect(runVerify(tree.root, cfg())).toEqual({ errors: [], warnings: [] });
  });

  it("reports a missing entry file", () => {
    clean();
    tree.remove("MEMORY.md");
    expect(found()).toContain("MEMORY.md entry-file");
  });

  it("reports a second entry file, unless it is archived, hidden or allowed", () => {
    clean();
    tree.write(".cache/MEMORY.md", "x");
    tree.write("node_modules/p/MEMORY.md", "x");
    expect(found()).toEqual([]);
    tree.write("packages/p/MEMORY.md", "x");
    expect(found()).toEqual(["packages/p/MEMORY.md duplicate-entry-file"]);
    expect(found({ singleEntryFile: false })).toEqual([]);
  });

  it("reports missing and invalid frontmatter in one pass", () => {
    clean();
    tree.write("memory/b.md", "# no header\n");
    tree.write("memory/c.md", doc({ status: "wip" }));
    expect(found()).toEqual(["memory/b.md missing-frontmatter", "memory/c.md frontmatter-schema"]);
  });

  it("reports an active document under the archive, even an unindexed one", () => {
    clean();
    tree.write("memory/archive/old.md", doc({ extra: ["indexed: false"] }));
    expect(found()).toEqual(["memory/archive/old.md archive-invariant"]);
  });

  it("reports a dangling document reference and a dangling code reference", () => {
    clean();
    tree.write("memory/a.md", doc({}, "`memory/gone.md` and `src/gone.ts`"));
    expect(found()).toEqual(["memory/a.md dangling-ref", "memory/a.md code-ref"]);
  });

  it("accepts both once they are on the ledger, and errors when they come off the page", () => {
    clean();
    tree.write("memory/a.md", doc({}, "`memory/gone.md` and `src/gone.ts`"));
    tree.write("memory-toolkit.ledger.json", JSON.stringify(seedLedger(tree.root, cfg())));
    expect(found()).toEqual([]);
    tree.write("memory/a.md", doc());
    expect(found()).toEqual([
      "memory-toolkit.ledger.json dangling-ref-stale-ledger",
      "memory-toolkit.ledger.json code-ref-stale-ledger",
    ]);
  });

  it("reports a missing pinned file", () => {
    clean();
    const pinned = [{ path: "memory/x.html", title: "X", summary: "x", category: "design" }];
    expect(found({ pinned })).toContain("memory/x.html pinned");
  });
});

describe("markers", () => {
  it("reports a missing marker in the entry file", () => {
    clean();
    tree.write("MEMORY.md", "# Entry\n");
    expect(found()).toEqual(["MEMORY.md marker"]);
  });

  it("reports a malformed marker in the entry file, once", () => {
    clean();
    tree.write("MEMORY.md", "<!-- managed:begin:file-index -->\n");
    expect(found()).toEqual(["MEMORY.md marker"]);
  });

  it("enforces requiredMarkers, including in a file that is not there", () => {
    clean();
    tree.write("memory/a.md", doc());
    expect(found({ requiredMarkers: { "memory/a.md": ["stats"], "memory/none.md": ["x"] } })).toEqual([
      "memory/a.md marker",
      "memory/none.md marker",
    ]);
  });
});

describe("index placement", () => {
  const entryWith = (...lines: string[]): string =>
    ENTRY.replace("-->\n<!--", `-->\n${lines.join("\n")}\n<!--`);

  it.each([
    ["index rows", ["pointer", "| File | Title |"]],
    ["a heading", ["## File Index"]],
    ["a second line", ["pointer", "and more"]],
  ])("goes red when %s reappear in the entry file", (_name, lines) => {
    clean();
    tree.write("MEMORY.md", entryWith(...lines));
    expect(found()).toEqual(["MEMORY.md index-placement"]);
  });

  it.each(["memory/file-index.md", "memory/archive/file-index-archive.md"])(
    "goes red when %s is missing, lacks its markers, or would list itself",
    (file) => {
      clean();
      const good = tree.read(file);
      tree.write(file, good.replace(/<!-- managed:.*-->\n/g, ""));
      expect(found()).toEqual([`${file} index-placement`]);
      tree.write(file, good.replace("indexed: false\n", ""));
      expect(found()).toEqual([`${file} index-placement`]);
      tree.remove(file);
      expect(found()).toContain(`${file} index-placement`);
    },
  );
});

describe("line budgets", () => {
  const lines = (n: number): string => "x\n".repeat(n);

  it("errors over budget and passes exactly on it", () => {
    expect(evaluateLineBudget("f.md", lines(11), 10).errors[0]?.message).toContain("11 lines exceeds budget of 10");
    expect(evaluateLineBudget("f.md", lines(10), 10).errors).toEqual([]);
  });

  it("counts the way wc -l does: a trailing newline is not a line", () => {
    expect(evaluateLineBudget("f.md", lines(10).trimEnd(), 10).errors).toEqual([]);
    expect(evaluateLineBudget("f.md", "", 1).errors).toEqual([]);
  });

  it("warns inside the band, with the hint", () => {
    const r = evaluateLineBudget("f.md", lines(9), 10, { warnWithin: 2, hint: "trim it" });
    expect(r.errors).toEqual([]);
    expect(r.warnings[0]?.message).toBe("9 lines approaching budget of 10 — trim it");
  });

  it("errors on a budget for a file that is not there", () => {
    clean();
    expect(found({ lineBudgets: [{ file: "MEMROY.md", max: 10 }] })).toEqual(["MEMROY.md line-budget"]);
  });
});

describe("required sections", () => {
  const rule = { file: "memory/a.md", heading: "Exit gate", minBodyLines: 2, mustContain: ["two people sign"] };
  const check = (body: string): string[] => {
    tree.write("memory/a.md", doc({}, body));
    return errors({ requiredSections: [rule] }).map((e) => e.message);
  };

  it("passes when the section stands", () => {
    clean();
    expect(check("## Exit gate\n\nBefore release, **two\npeople** sign.\n")).toEqual([]);
  });

  it("goes red when the body is emptied", () => {
    clean();
    expect(check("## Exit gate\n\n## Next\n\nfiller\nfiller\n").join()).toMatch(/0 non-blank.*no longer says/);
  });

  it("goes red when the substance leaves and padding stays", () => {
    clean();
    expect(check("## Exit gate\n\nfiller\nfiller\nfiller\n")).toEqual(['"Exit gate" no longer says: two people sign']);
  });

  it("is not satisfied by a lookalike heading, or by prose, or by a fenced heading", () => {
    clean();
    expect(check("## Notes on the Exit gate\n\ntwo people sign\nx\n")[0]).toContain("no heading reads exactly");
    expect(check("the Exit gate: two people sign\n")[0]).toContain("no heading reads exactly");
    expect(check("```\n## Exit gate\n```\n")[0]).toContain("no heading reads exactly");
  });

  it("reports a fork", () => {
    clean();
    const s = "## Exit gate\n\ntwo people sign\nx\n\n";
    expect(check(s + s)[0]).toContain("2 headings read");
  });
});

describe("filterToStaged", () => {
  it("keeps only errors in staged files, relative to a root inside the repository", () => {
    tree.gitInit();
    clean();
    tree.write("sub/memory/b.md", "# none\n");
    tree.git("add", "sub/memory/b.md");
    const all = [
      { file: "memory/b.md", category: "x", message: "m" },
      { file: "memory/other.md", category: "x", message: "m" },
    ];
    expect(filterToStaged(`${tree.root}/sub`, all).map((e) => e.file)).toEqual(["memory/b.md"]);
  });

  it("keeps everything when git cannot answer", () => {
    const all = [{ file: "a.md", category: "x", message: "m" }];
    expect(filterToStaged(tree.root, all)).toEqual(all);
  });
});
