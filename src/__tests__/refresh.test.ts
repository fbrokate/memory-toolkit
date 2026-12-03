import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { loadConfig, resolveConfig, type ConfigInput } from "../config.js";
import { runRefresh } from "../refresh.js";
import { runVerify } from "../verify.js";
import { cfg, doc, ENTRY, useTempTree } from "./helpers.js";

const tree = useTempTree();
const refresh = (input: ConfigInput = {}) => runRefresh(tree.root, cfg(input));
const check = (input: ConfigInput = {}) => runRefresh(tree.root, cfg(input), { mode: "check" });

beforeEach(() => {
  tree.write("MEMORY.md", ENTRY);
  tree.write("memory/a.md", doc({ title: "First" }));
});

describe("write", () => {
  it("creates the indexes on a first run and writes one pointer line", () => {
    const r = refresh();
    expect(r).toMatchObject({ ok: true, stage: "done" });
    expect(r.changed).toEqual(["MEMORY.md", "memory/file-index.md", "memory/archive/file-index-archive.md"]);
    expect(tree.read("memory/file-index.md")).toContain("| First |");
    expect(tree.read("MEMORY.md").split("\n")).toHaveLength(ENTRY.split("\n").length + 1);
  });

  it("is idempotent", () => {
    refresh();
    const before = tree.snapshot();
    expect(refresh().changed).toEqual([]);
    expect(tree.snapshot()).toEqual(before);
  });

  it("overwrites a hand edit inside a block and preserves everything outside it", () => {
    refresh();
    const good = tree.read("memory/file-index.md");
    tree.write("memory/file-index.md", good.replace("| First |", "| Edited |") + "\nA hand note.\n");
    expect(refresh().ok).toBe(true);
    expect(tree.read("memory/file-index.md")).toBe(good + "\nA hand note.\n");
  });

  it("writes nothing when pre-verify finds something it cannot repair", () => {
    tree.write("memory/b.md", "# no header\n");
    const before = tree.snapshot();
    expect(refresh()).toMatchObject({ ok: false, stage: "pre-verify" });
    expect(tree.snapshot()).toEqual(before);
  });

  it("refuses to guess where a block lives", () => {
    tree.write("MEMORY.md", "# Entry\n");
    const before = tree.snapshot();
    expect(refresh()).toMatchObject({ ok: false, stage: "render" });
    expect(tree.snapshot()).toEqual(before);
  });

  it("archives a moved document in one step: the stale index row does not block its own repair", () => {
    tree.write("memory/b.md", doc({ title: "Second" }));
    refresh();
    tree.remove("memory/b.md");
    tree.write("memory/archive/b.md", doc({ title: "Second", status: "archived" }));
    expect(runVerify(tree.root, cfg()).errors.map((e) => e.category)).toContain("dangling-ref");
    expect(refresh().ok).toBe(true);
    expect(tree.read("memory/archive/file-index-archive.md")).toContain("memory/archive/b.md");
  });

  it("but a citation OUTSIDE the block still blocks", () => {
    refresh();
    tree.write("MEMORY.md", tree.read("MEMORY.md") + "\nsee `memory/gone.md`\n");
    expect(refresh()).toMatchObject({ ok: false, stage: "pre-verify" });
  });

  it("lets an entry file cite the generated index before it exists", () => {
    tree.write("MEMORY.md", ENTRY + "\nsee `memory/file-index.md`\n");
    expect(refresh().ok).toBe(true);
  });
});

describe("check", () => {
  it("fails on a tree that has never been refreshed, then passes, and never writes", () => {
    const before = tree.snapshot();
    expect(check()).toMatchObject({ ok: false, stage: "stale" });
    expect(tree.snapshot()).toEqual(before);
    refresh();
    expect(check()).toMatchObject({ ok: true, stage: "done", changed: [] });
  });

  it("goes red for a document added without a refresh", () => {
    refresh();
    tree.write("memory/b.md", doc());
    expect(check()).toMatchObject({ ok: false, stage: "stale", changed: ["memory/file-index.md"] });
  });

  it("goes red for a hand edit inside a block", () => {
    refresh();
    tree.write("memory/file-index.md", tree.read("memory/file-index.md").replace("First", "Edited"));
    expect(check()).toMatchObject({ ok: false, stage: "stale" });
  });

  it("goes red for a verify error on an otherwise fresh tree", () => {
    refresh();
    tree.write("memory/a.md", doc({ title: "First" }, "see `memory/gone.md`"));
    expect(check()).toMatchObject({ ok: false, stage: "pre-verify" });
  });
});

describe("dry-run", () => {
  it("writes previews and leaves the tree alone", () => {
    const before = tree.read("MEMORY.md");
    const previewDir = path.join(tree.root, ".memory-preview");
    const r = runRefresh(tree.root, cfg(), { mode: "dry-run", previewDir });
    expect(r.ok).toBe(true);
    expect(tree.read("MEMORY.md")).toBe(before);
    expect(tree.exists("memory/file-index.md")).toBe(false);
    expect(tree.read(".memory-preview/memory/file-index.md")).toContain("| First |");
  });
});

describe("custom generators", () => {
  const block = "<!-- managed:begin:titles -->\n<!-- managed:end:titles -->\n";
  const generators: ConfigInput["generators"] = [
    {
      file: "MEMORY.md",
      block: "titles",
      render: ({ walk }) => walk.indexed.map((f) => `- ${f.frontmatter.title}`).join("\n"),
    },
  ];

  it("renders beside the built-in block, and is held by check", () => {
    tree.write("MEMORY.md", ENTRY + block);
    expect(refresh({ generators }).ok).toBe(true);
    expect(tree.read("MEMORY.md")).toContain("- First");
    expect(check({ generators }).ok).toBe(true);
    tree.write("memory/a.md", doc({ title: "Renamed" }));
    expect(check({ generators }).changed).toContain("MEMORY.md");
  });

  it("must have a marker pair, and only one owner per block", () => {
    expect(refresh({ generators })).toMatchObject({ ok: false, stage: "render" });
    tree.write("MEMORY.md", ENTRY + block);
    expect(refresh({ generators: [...generators, ...generators] }).errors.at(-1)?.message).toContain("two generators");
  });

  it("load from an .mjs config", async () => {
    tree.write(
      "memory-toolkit.config.mjs",
      'export default { generators: [{ file: "MEMORY.md", block: "titles", render: () => "hi" }] };\n',
    );
    const config = await loadConfig(tree.root);
    expect(config.generators[0]?.render({ root: tree.root, walk: {} as never })).toBe("hi");
  });
});

describe("config", () => {
  it("has a default for everything", async () => {
    expect(await loadConfig(tree.root)).toMatchObject({
      docsDir: "memory",
      liveIndex: "memory/file-index.md",
      archiveIndex: "memory/archive/file-index-archive.md",
    });
  });

  it.each([
    ["an unknown key", { lineBudget: [] }, /lineBudget/],
    ["a path outside the root", { docsDir: "../elsewhere" }, /inside the root/],
    ["a broken expression", { exclude: ["("] }, /regular expression/],
    ["a block name no marker can match", { requiredMarkers: { "a.md": ["Not OK"] } }, /block names/],
    ["a pinned row in no category", { pinned: [{ path: "x", title: "t", summary: "s", category: "no" }] }, /unknown category/],
  ])("refuses %s", (_name, input, message) => {
    expect(() => resolveConfig(input)).toThrow(message);
  });

  it("refuses broken JSON and a named file that is not there", async () => {
    tree.write("memory-toolkit.config.json", "{");
    await expect(loadConfig(tree.root)).rejects.toThrow(/memory-toolkit.config.json/);
    await expect(loadConfig(tree.root, "nope.json")).rejects.toThrow(/not found/);
  });
});

describe("the example tree", () => {
  const source = fileURLToPath(new URL("../../examples/docs-tree", import.meta.url));

  it("does what the README says it does", async () => {
    const root = path.join(tree.root, "demo");
    fs.cpSync(source, root, { recursive: true });
    const config = await loadConfig(root);
    const run = (mode: "write" | "check") => runRefresh(root, config, { mode });
    const edit = (rel: string, from: string, to: string): void => {
      const abs = path.join(root, rel);
      const before = fs.readFileSync(abs, "utf8");
      expect(before).toContain(from);
      fs.writeFileSync(abs, before.replace(from, to));
    };

    expect(run("check")).toMatchObject({ ok: false, stage: "stale" });
    expect(run("write").ok).toBe(true);
    expect(run("check").ok).toBe(true);

    edit("memory/specs/watering-schedule.md", 'status: "active"', 'status: "complete"');
    expect(run("check").stage).toBe("stale");
    expect(run("write").ok).toBe(true);
    expect(fs.readFileSync(path.join(root, "memory/archive/file-index-archive.md"), "utf8")).toContain("watering-schedule.md");

    edit("memory/guides/operating.md", "never reset a station remotely", "reset it if you like");
    expect(run("check").errors.map((e) => e.category)).toEqual(["required-section"]);
    edit("memory/guides/operating.md", "reset it if you like", "never reset a station remotely");

    edit("memory/specs/watering-schedule.md", "src/schedule.js", "src/planner.js");
    expect(run("check").errors.map((e) => e.category)).toEqual(["code-ref"]);
  });
});
