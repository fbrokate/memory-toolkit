import { describe, expect, it } from "vitest";
import {
  ensureMarkers,
  expandPlaceholders,
  MarkerError,
  parseMarkers,
  readBlock,
  replaceBlock,
  writeBlockFile,
} from "../lib/markers.js";
import { useTempTree } from "./helpers.js";

const tree = useTempTree();
const text = (...lines: string[]): string => lines.join("\n");
const begin = (n: string): string => `<!-- managed:begin:${n} -->`;
const end = (n: string): string => `<!-- managed:end:${n} -->`;

describe("parseMarkers", () => {
  it("parses a single block", () => {
    const blocks = parseMarkers(text("# T", "", begin("stats"), "one", "two", end("stats"), "after"));
    expect(blocks).toEqual([{ name: "stats", content: "one\ntwo", startLine: 2, endLine: 5 }]);
  });

  it("parses multiple blocks", () => {
    const blocks = parseMarkers(text(begin("a"), "1", end("a"), "", begin("b"), "2", end("b")));
    expect(blocks.map((b) => b.name)).toEqual(["a", "b"]);
  });

  it.each([
    ["nested", text(begin("a"), begin("b"), end("b"), end("a")), /nested begin/],
    ["orphan end", text(end("x")), /orphan end/],
    ["mismatched end", text(begin("a"), end("b")), /mismatched end/],
    ["unclosed", text(begin("a"), "content"), /unclosed begin/],
    ["duplicate", text(begin("x"), end("x"), begin("x"), end("x")), /duplicate marker/],
  ])("throws on %s markers", (_name, input, message) => {
    expect(() => parseMarkers(input)).toThrow(MarkerError);
    expect(() => parseMarkers(input)).toThrow(message);
  });

  it("ignores a marker that is not alone on its line", () => {
    expect(parseMarkers(`see ${begin("x")} in the docs`)).toEqual([]);
  });
});

describe("replaceBlock", () => {
  const before = text("before", begin("x"), "old", end("x"), "after");

  it("replaces the block and preserves everything outside it byte for byte", () => {
    expect(replaceBlock(before, "x", "new\nlines")).toBe(
      text("before", begin("x"), "new\nlines", end("x"), "after"),
    );
  });

  it("returns the identical text when the content matches", () => {
    expect(replaceBlock(before, "x", "old")).toBe(before);
  });

  it("ignores leading and trailing blank lines in the new content", () => {
    expect(replaceBlock(before, "x", "\n\nold\n\n")).toBe(before);
  });

  it("is idempotent, including from an empty block", () => {
    const once = replaceBlock(text(begin("x"), end("x")), "x", "content");
    expect(replaceBlock(once, "x", "content")).toBe(once);
  });

  it("throws on a missing marker", () => {
    expect(() => replaceBlock("no blocks", "x", "c")).toThrow(/missing marker 'x'/);
  });

  it("refuses content that would corrupt the block on the next read", () => {
    expect(() => replaceBlock(before, "x", text("ok", end("x")))).toThrow(/managed marker line/);
  });
});

describe("readBlock / ensureMarkers", () => {
  it("returns null for a block that is not there", () => {
    expect(readBlock("nothing", "x")).toBeNull();
  });

  it("names every missing marker", () => {
    const t = text(begin("a"), end("a"));
    expect(() => ensureMarkers(t, ["a"])).not.toThrow();
    expect(() => ensureMarkers(t, ["a", "b", "c"])).toThrow(/missing markers: b, c/);
  });
});

describe("writeBlockFile", () => {
  it("writes once and reports no change the second time", () => {
    const p = tree.write("a.md", text(begin("x"), end("x")));
    expect(writeBlockFile(p, "x", "content").changed).toBe(true);
    expect(writeBlockFile(p, "x", "content").changed).toBe(false);
    expect(tree.read("a.md")).toContain("content");
  });
});

describe("expandPlaceholders", () => {
  it("turns placeholders into empty pairs", () => {
    const r = expandPlaceholders(text("# T", "<!-- managed:insert:a -->", "<!-- managed:insert:b -->"));
    expect(r.count).toBe(2);
    expect(parseMarkers(r.text).map((b) => b.name)).toEqual(["a", "b"]);
    expect(r.text).not.toContain("managed:insert");
  });
});
