import { describe, expect, it } from "vitest";
import {
  buildFrontmatterSchema,
  hasFrontmatter,
  parseFrontmatter,
  readFrontmatterFile,
} from "../lib/frontmatter.js";
import { cfg, doc, useTempTree } from "./helpers.js";

const tree = useTempTree();
const schema = buildFrontmatterSchema({ categories: ["spec", "guide"], summaryMaxLength: 120 });
const readDoc = (text: string) => readFrontmatterFile(tree.write("a.md", text), "a.md", schema);

describe("hasFrontmatter", () => {
  it("accepts a YAML fence, with or without a BOM, with LF or CRLF", () => {
    expect(hasFrontmatter('---\ntitle: "x"\n---\n')).toBe(true);
    expect(hasFrontmatter('﻿---\ntitle: "x"\n---\n')).toBe(true);
    expect(hasFrontmatter('---\r\ntitle: "x"\r\n---\r\n')).toBe(true);
  });

  it("rejects a document without one", () => {
    expect(hasFrontmatter("# Title\n")).toBe(false);
    expect(hasFrontmatter("----\n")).toBe(false);
  });

  it("rejects a fence that names a language, so no engine ever evaluates it", () => {
    const hostile = '---js\n{ title: (globalThis.__evaluated = true) }\n---\n';
    expect(hasFrontmatter(hostile)).toBe(false);
    expect(parseFrontmatter(hostile)).toBeNull();
    expect((globalThis as Record<string, unknown>)["__evaluated"]).toBeUndefined();
  });
});

describe("readFrontmatterFile", () => {
  it("parses a valid document and applies defaults", () => {
    const f = readDoc('---\ntitle: "T"\ncategory: spec\nstatus: active\nsummary: "s"\n---\n\nbody\n');
    expect(f?.frontmatter).toMatchObject({ title: "T", indexed: true, schemaVersion: 1 });
    expect(f?.content.trim()).toBe("body");
  });

  it("returns null when there is no frontmatter", () => {
    expect(readDoc("# Nothing\n")).toBeNull();
  });

  it("names the vocabulary when the category is unknown", () => {
    expect(() => readDoc(doc({ category: "nonsense" }))).toThrow(/unknown category "nonsense".*spec, guide/);
  });

  it("rejects an unknown status, a missing title and an over-long summary", () => {
    expect(() => readDoc(doc({ status: "wip" }))).toThrow(/status/);
    expect(() => readDoc(doc({ title: "" }))).toThrow(/title/);
    expect(() => readDoc(doc({ summary: "x".repeat(120) }))).not.toThrow();
    expect(() => readDoc(doc({ summary: "x".repeat(121) }))).toThrow(/summary/);
  });

  it("rejects an unquoted phase: YAML would read 8.0 as the number 8", () => {
    expect(() => readDoc(doc({ extra: ["phase: 8.0"] }))).toThrow(/phase/);
    expect(readDoc(doc({ extra: ['phase: "8.0"'] }))?.frontmatter.phase).toBe("8.0");
  });

  it("normalises a YAML date to an ISO string", () => {
    expect(readDoc(doc({ extra: ["completed: 2026-03-02"] }))?.frontmatter.completed).toBe("2026-03-02");
  });

  it("keeps unknown keys, so a project can carry its own", () => {
    expect(readDoc(doc({ extra: ["reviewers: [ana]"] }))?.frontmatter["reviewers"]).toEqual(["ana"]);
  });

  it("throws on broken YAML EVERY time, not only the first", () => {
    const broken = '---\ntitle: "unclosed\ncategory: [\n---\n';
    expect(() => readDoc(broken)).toThrow();
    expect(() => readDoc(broken)).toThrow();
  });
});

describe("the default vocabulary", () => {
  it("accepts every category it lists, once each", () => {
    const names = cfg().categories.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain("spec");
  });
});
