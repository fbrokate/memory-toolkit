/**
 * A reference check nobody has seen fail is not evidence of anything, so every
 * branch is exercised on its failing side. The backtick case comes first: a
 * check that strips inline code reports zero errors on a tree whose house style
 * writes every path inside backticks.
 */

import { describe, expect, it } from "vitest";
import type { ConfigInput } from "../config.js";
import { evaluateRefs, loadLedger, seedRows } from "../lib/ledger.js";
import { collectCodeRefs, collectDocRefs } from "../lib/refs.js";
import { cfg, doc, useTempTree } from "./helpers.js";

const tree = useTempTree();
const docRefs = (input: ConfigInput = {}) => collectDocRefs(tree.root, cfg(input));
const codeRefs = (input: ConfigInput = {}) => collectCodeRefs(tree.root, cfg(input));

describe("collectDocRefs — rooted paths", () => {
  it("SEES a path inside backticks", () => {
    tree.write("memory/a.md", "see `memory/gone.md` for the rest\n");
    expect(docRefs()).toEqual([{ file: "memory/a.md", line: 1, ref: "memory/gone.md" }]);
  });

  it("sees a bare path and a ./ path", () => {
    tree.write("memory/a.md", "see memory/gone.md\nand ./memory/lost.md\n");
    expect(docRefs().map((r) => r.ref)).toEqual(["memory/gone.md", "memory/lost.md"]);
  });

  it("is silent when the target exists", () => {
    tree.write("memory/a.md", "see `memory/real.md`\n");
    tree.write("memory/real.md", "hi\n");
    expect(docRefs()).toEqual([]);
  });

  it("does not claim a path that only ends the same way", () => {
    tree.write("memory/a.md", "https://example.com/memory/gone.md and other/memory/gone.md\n");
    expect(docRefs()).toEqual([]);
  });

  it("ignores fenced blocks of either kind, and resumes after them", () => {
    tree.write(
      "memory/a.md",
      ["````md", "```", "memory/gone.md", "```", "````", "~~~", "memory/gone.md", "~~~", "memory/seen.md"].join("\n"),
    );
    expect(docRefs().map((r) => [r.line, r.ref])).toEqual([[9, "memory/seen.md"]]);
  });

  it("ignores globs, placeholders and shell fragments", () => {
    tree.write(
      "memory/a.md",
      [
        "`memory/notes/item-*.md`",
        "`memory/<team>/state.md`",
        "`memory/[team]/state.md`",
        "`memory/...state.md`",
        "`memory/report-YYYY-MM-DD.md`",
        "`memory/options-2026-05-XX.md`",
        "`grep -rn memory/ --include=*.md`",
      ].join("\n"),
    );
    expect(docRefs()).toEqual([]);
  });

  it("reports every occurrence with its own line", () => {
    tree.write("memory/a.md", "`memory/gone.md`\n\n`memory/gone.md`\n");
    expect(docRefs().map((r) => r.line)).toEqual([1, 3]);
  });

  it("follows docsDir", () => {
    tree.write("docs/a.md", "see `docs/gone.md`; `memory/gone.md` is not ours\n");
    expect(docRefs({ docsDir: "docs" }).map((r) => r.ref)).toEqual(["docs/gone.md"]);
  });

  it("reads extra sources once each, files and directories", () => {
    tree.write("CLAUDE.md", "`memory/gone.md`\n");
    tree.write(".claude/skills/demo/SKILL.md", "`memory/lost.md`\n");
    expect(docRefs().map((r) => r.file)).toEqual([".claude/skills/demo/SKILL.md", "CLAUDE.md"]);
  });
});

describe("collectDocRefs — relative links", () => {
  it.each([
    ["plain", "[x](gone.md)\n"],
    ["anchored", "[x](gone.md#part)\n"],
    ["titled", '[x](gone.md "why it matters")\n'],
    ["encoded", "[x](g%6Fne.md)\n"],
    ["reference definition", "[r]: gone.md\n"],
    ["reference definition with a title", '[r]: ./gone.md "why"\n'],
  ])("sees a %s link", (_name, body) => {
    tree.write("memory/sub/a.md", body);
    expect(docRefs().map((r) => r.ref)).toEqual(["memory/sub/gone.md"]);
  });

  it("is silent for the same forms when the target exists", () => {
    tree.write("memory/sub/real.md", "hi\n");
    tree.write("memory/sub/a.md", '[x](real.md) [y](real.md "t") [z](../sub/real.md#p)\n\n[r]: real.md\n');
    expect(docRefs()).toEqual([]);
  });

  it("skips external links, anchors and links that climb out of the root", () => {
    tree.write(
      "memory/a.md",
      "[a](https://example.com/x.md) [b](mailto:x@example.com) [c](#part) [d](../../elsewhere.md)\n",
    );
    expect(docRefs()).toEqual([]);
  });

  it("counts a rooted link once, not once per pass", () => {
    tree.write("MEMORY.md", "[`memory/gone.md`](memory/gone.md)\n");
    expect(docRefs()).toHaveLength(2); // the label and the target, one each
  });

  it("honours relativeLinkScope", () => {
    tree.write("memory/a.md", "[x](gone.md)\n");
    expect(docRefs({ relativeLinkScope: ["^MEMORY\\.md$"] })).toEqual([]);
  });
});

describe("collectCodeRefs", () => {
  it("sees a missing path in backticks and in prose", () => {
    tree.write("memory/a.md", "`src/core/gone.ts` and scripts/gone.sh\n");
    expect(codeRefs().map((r) => r.ref)).toEqual(["src/core/gone.ts", "scripts/gone.sh"]);
  });

  it("counts a backticked path once, though two patterns match it", () => {
    tree.write("memory/a.md", "`src/gone.ts` and `./src/gone.ts:12`\n");
    expect(codeRefs()).toHaveLength(2);
  });

  it("reads a route group whole inside backticks", () => {
    tree.write("memory/a.md", "`src/app/(app)/gone.tsx`\n");
    expect(codeRefs().map((r) => r.ref)).toEqual(["src/app/(app)/gone.tsx"]);
  });

  it("is silent about a path that exists", () => {
    tree.write("src/here.ts", "export {};\n");
    tree.write("memory/a.md", "`src/here.ts`\n");
    expect(codeRefs()).toEqual([]);
  });

  it("ignores fences, globs, placeholders, directories and unknown extensions", () => {
    tree.write(
      "memory/a.md",
      ["```", "rm src/gone.ts", "```", "`src/one-*.ts`", "`src/<hub>/x.ts`", "`src/ui/`", "`src/x.unknown`"].join("\n"),
    );
    expect(codeRefs()).toEqual([]);
  });

  it("is switched off by an empty codeRoots", () => {
    tree.write("memory/a.md", "`src/gone.ts`\n");
    expect(codeRefs({ codeRoots: [] })).toEqual([]);
  });

  it("does not judge archived documents, by status or by place", () => {
    tree.write("memory/old.md", doc({ status: "archived" }, "`src/gone.ts`"));
    tree.write("memory/archive/done.md", doc({ status: "complete" }, "`src/gone.ts`"));
    expect(codeRefs()).toEqual([]);
  });

  it("DOES judge active documents, and complete ones that were never archived", () => {
    tree.write("memory/live.md", doc({ status: "active" }, "`src/gone.ts`"));
    tree.write("memory/done.md", doc({ status: "complete" }, "`src/gone.ts`"));
    expect(codeRefs().map((r) => r.file)).toEqual(["memory/done.md", "memory/live.md"]);
  });
});

describe("evaluateRefs — the ledger only shrinks", () => {
  const occ = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ file: "memory/a.md", line: i + 1, ref: "memory/known.md" }));
  const judge = (n: number, max?: number, exists = false) =>
    evaluateRefs(occ(n), max === undefined ? [] : [{ ref: "memory/known.md", max }], {
      category: "dangling-ref",
      noun: "file",
      ledgerFile: "ledger.json",
      exists: () => exists,
    });

  it("errors on an unlisted target, at its line", () => {
    expect(judge(1).errors).toMatchObject([{ file: "memory/a.md", line: 1, category: "dangling-ref" }]);
  });

  it("is silent exactly at the ceiling", () => {
    expect(judge(3, 3)).toEqual({ errors: [], warnings: [] });
  });

  it("errors at EVERY occurrence past the ceiling, so a staged-only run sees it", () => {
    expect(judge(4, 3).errors).toHaveLength(4);
    expect(judge(4, 3).errors[0]?.message).toContain("ceiling is 3");
  });

  it("warns with the new number below the ceiling", () => {
    expect(judge(1, 3).errors).toEqual([]);
    expect(judge(1, 3).warnings[0]?.message).toContain("lower the ceiling to 1");
  });

  it("errors on a row whose target exists now, or is no longer cited", () => {
    expect(judge(0, 3, true).errors[0]).toMatchObject({ file: "ledger.json", category: "dangling-ref-stale-ledger" });
    expect(judge(0, 3, true).errors[0]?.message).toContain("exists now");
    expect(judge(0, 3, false).errors[0]?.message).toContain("no longer cited");
  });

  it("seeds rows that make today pass and not one citation more", () => {
    expect(seedRows(occ(2))).toEqual([{ ref: "memory/known.md", max: 2 }]);
  });
});

describe("loadLedger", () => {
  it("is empty when there is no file", () => {
    expect(loadLedger(tree.root, "ledger.json")).toEqual({ docRefs: [], codeRefs: [] });
  });

  it.each([
    ["broken JSON", "{"],
    ["a zero ceiling", '{"docRefs":[{"ref":"a","max":0}]}'],
    ["an unknown key", '{"docsRefs":[]}'],
    ["a duplicate row", '{"docRefs":[{"ref":"a","max":1},{"ref":"a","max":2}]}'],
  ])("refuses %s", (_name, text) => {
    tree.write("ledger.json", text);
    expect(() => loadLedger(tree.root, "ledger.json")).toThrow(/ledger\.json/);
  });
});
