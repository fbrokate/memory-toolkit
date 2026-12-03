/**
 * The code-reference check judges the git tree, not the disk. Every case runs
 * against a real repository: the resolver shells out, so a fake would test the
 * fake. Both halves are held down, because testing only the exemption would let
 * the gate be "fixed" by switching it off.
 */

import { beforeEach, describe, expect, it } from "vitest";
import { collectCodeRefs } from "../lib/refs.js";
import { resolveAgainstTree } from "../lib/tree-paths.js";
import { cfg, useTempTree } from "./helpers.js";

const tree = useTempTree();
const verdict = (ref: string) => resolveAgainstTree(tree.root, [ref]).verdicts.get(ref);
const refs = () => collectCodeRefs(tree.root, cfg()).map((r) => r.ref);

describe("inside a repository", () => {
  beforeEach(() => {
    tree.gitInit();
    tree.write(".gitignore", "/src/generated\n");
    tree.write("src/live.ts", "export {};\n");
    tree.write("src/doomed.ts", "export {};\n");
    tree.git("add", ".gitignore", "src/live.ts", "src/doomed.ts");
    tree.git("commit", "-qm", "seed");
  });

  it("calls a tracked file tracked even when it is missing from the disk", () => {
    tree.remove("src/live.ts");
    expect(verdict("src/live.ts")).toBe("tracked");
  });

  it("calls an ignored path ignored whether or not it is on the disk", () => {
    expect(verdict("src/generated/client.ts")).toBe("ignored");
    tree.write("src/generated/client.ts", "export {};\n");
    expect(verdict("src/generated/client.ts")).toBe("ignored");
  });

  it("calls an uncommitted file missing until it is staged", () => {
    tree.write("src/local.ts", "export {};\n");
    expect(verdict("src/local.ts")).toBe("missing");
    tree.git("add", "src/local.ts");
    expect(verdict("src/local.ts")).toBe("tracked");
  });

  it("answers a mixed batch on each path's own merits", () => {
    const { verdicts, gitAvailable } = resolveAgainstTree(tree.root, [
      "src/live.ts",
      "src/generated/x.ts",
      "src/gone.ts",
    ]);
    expect(gitAvailable).toBe(true);
    expect([...verdicts.values()]).toEqual(["tracked", "ignored", "missing"]);
  });

  it("does not judge a citation of generated output", () => {
    tree.write("memory/a.md", "`src/generated/client.ts`\n");
    expect(refs()).toEqual([]);
  });

  it("errors on a deleted tracked file, even if a build leaves one on the disk", () => {
    tree.write("memory/a.md", "`src/doomed.ts`\n");
    expect(refs()).toEqual([]);
    tree.git("rm", "-q", "src/doomed.ts");
    tree.git("commit", "-qm", "delete");
    expect(refs()).toEqual(["src/doomed.ts"]);
    tree.write("src/doomed.ts", "stale\n");
    expect(refs()).toEqual(["src/doomed.ts"]);
  });
});

describe("outside a repository", () => {
  it("falls back to the disk and says so", () => {
    tree.write("src/here.ts", "");
    const r = resolveAgainstTree(tree.root, ["src/here.ts", "src/gone.ts"]);
    expect(r.gitAvailable).toBe(false);
    expect([...r.verdicts.values()]).toEqual(["tracked", "missing"]);
  });
});
