import { describe, expect, it } from "vitest";
import type { Config } from "../config.js";
import { renderIndex } from "../lib/rebuild-index.js";
import { walkDocs } from "../lib/walker.js";
import { cfg, doc, useTempTree } from "./helpers.js";

const tree = useTempTree();
const render = (config: Config = cfg()) => renderIndex(walkDocs(tree.root, config), config);

describe("rotation", () => {
  it("keeps active documents live and rotates complete and archived ones", () => {
    tree.write("memory/specs/active.md", doc());
    tree.write("memory/specs/done.md", doc({ status: "complete" }));
    tree.write("memory/design/old.md", doc({ status: "archived", category: "design" }));
    const r = render();
    expect(r.live).toContain("memory/specs/active.md");
    expect(r.live).not.toContain("done.md");
    expect(r.archive).toContain("memory/specs/done.md");
    expect(r.archive).toContain("memory/design/old.md");
    expect(r.archive).not.toContain("active.md");
    expect([r.liveCount, r.archiveCount]).toEqual([1, 2]);
  });

  it("files a document under archive/ in the archive index whatever it claims", () => {
    tree.write("memory/archive/x.md", doc({ status: "active" }));
    expect(render().live).not.toContain("archive/x.md");
    expect(render().archive).toContain("memory/archive/x.md");
  });
});

describe("rendering", () => {
  it("groups by category in config order and sorts by path", () => {
    tree.write("memory/z.md", doc({ category: "guide" }));
    tree.write("memory/b.md", doc({ category: "spec" }));
    tree.write("memory/a.md", doc({ category: "spec" }));
    const { live } = render();
    const at = (s: string): number => live.indexOf(s);
    expect(at("### Specs")).toBeLessThan(at("memory/a.md"));
    expect(at("memory/a.md")).toBeLessThan(at("memory/b.md"));
    expect(at("memory/b.md")).toBeLessThan(at("### Guides"));
  });

  it("writes links that resolve from the file that holds them", () => {
    tree.write("memory/specs/a.md", doc());
    tree.write("memory/specs/done.md", doc({ status: "complete" }));
    const r = render();
    expect(r.live).toContain("[`memory/specs/a.md`](specs/a.md)");
    expect(r.archive).toContain("[`memory/specs/done.md`](../specs/done.md)");
    expect(r.pointer).toContain("(memory/file-index.md)");
  });

  it("escapes a pipe and flattens a newline, which would break the table", () => {
    tree.write("memory/a.md", doc({ title: "A | B", summary: "one\\ntwo" }));
    expect(render().live).toContain("| A \\| B | one two |");
  });

  it("encodes a path a markdown link cannot hold", () => {
    tree.write("memory/a (draft) copy.md", doc());
    expect(render().live).toContain("(a%20%28draft%29%20copy.md)");
  });

  it("commits no count: adding a document adds its row and moves no other line", () => {
    tree.write("memory/a.md", doc());
    const before = render().live.split("\n");
    tree.write("memory/b.md", doc());
    const after = render().live.split("\n");
    expect(after.filter((l) => !before.includes(l))).toHaveLength(1);
    expect(before.filter((l) => !after.includes(l))).toHaveLength(0);
  });

  it("says so when there is nothing to list", () => {
    expect(render().live).toContain("_(none)_");
  });
});

describe("what is listed", () => {
  it("leaves out indexed: false, indexExclude and excluded files", () => {
    tree.write("memory/a.md", doc({ extra: ["indexed: false"] }));
    tree.write("memory/scratch/b.md", doc());
    tree.write("memory/vendor/c.md", "no frontmatter");
    const config = cfg({ indexExclude: ["/scratch/"], exclude: ["/vendor/"] });
    expect(render(config).liveCount).toBe(0);
    expect(walkDocs(tree.root, config).missingFrontmatter).toEqual([]);
  });

  it("never lists the generated indexes, whatever their frontmatter says", () => {
    tree.write("memory/file-index.md", doc());
    tree.write("memory/archive/file-index-archive.md", doc());
    expect(render().liveCount + render().archiveCount).toBe(0);
  });

  it("adds pinned rows to the live index", () => {
    tree.write("memory/mock.html", "<p>hi</p>");
    const config = cfg({
      pinned: [{ path: "memory/mock.html", title: "Mock", summary: "A mock.", category: "design" }],
    });
    expect(render(config).live).toContain("[`memory/mock.html`](mock.html) | Mock | A mock. |");
  });

  it("works on a tree that is not called memory/", () => {
    tree.write("docs/a.md", doc());
    const config = cfg({ docsDir: "docs", entryFile: "docs/README.md" });
    expect(render(config).live).toContain("[`docs/a.md`](a.md)");
    expect(render(config).pointer).toContain("(file-index.md)");
  });
});
