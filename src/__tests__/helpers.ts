import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach } from "vitest";
import { resolveConfig, type ConfigInput } from "../config.js";

/** A throwaway directory per test. `root` is read at call time, inside a test. */
export function useTempTree() {
  const state = { root: "" };
  beforeEach(() => {
    state.root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "memory-toolkit-")));
  });
  afterEach(() => {
    fs.rmSync(state.root, { recursive: true, force: true });
  });
  return {
    get root(): string {
      return state.root;
    },
    write(rel: string, text: string): string {
      const abs = path.join(state.root, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, text);
      return abs;
    },
    read(rel: string): string {
      return fs.readFileSync(path.join(state.root, rel), "utf8");
    },
    exists(rel: string): boolean {
      return fs.existsSync(path.join(state.root, rel));
    },
    remove(rel: string): void {
      fs.rmSync(path.join(state.root, rel));
    },
    git(...args: string[]): void {
      execFileSync("git", args, { cwd: state.root, stdio: "ignore" });
    },
    gitInit(): void {
      this.git("init", "-q");
      this.git("config", "user.email", "test@example.com");
      this.git("config", "user.name", "Test");
      this.git("config", "commit.gpgsign", "false");
    },
    /** Every file's content, keyed by path: a whole-tree no-write assertion. */
    snapshot(): Record<string, string> {
      const out: Record<string, string> = {};
      const walk = (dir: string): void => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const abs = path.join(dir, e.name);
          if (e.isDirectory()) walk(abs);
          else out[path.relative(state.root, abs)] = fs.readFileSync(abs, "utf8");
        }
      };
      walk(state.root);
      return out;
    },
  };
}

export function cfg(input: ConfigInput = {}) {
  return resolveConfig(input);
}

export function doc(
  opts: { title?: string; category?: string; status?: string; summary?: string; extra?: string[] } = {},
  body = "",
): string {
  return [
    "---",
    `title: "${opts.title ?? "A Document"}"`,
    `category: "${opts.category ?? "spec"}"`,
    `status: "${opts.status ?? "active"}"`,
    `summary: "${opts.summary ?? "What it is."}"`,
    "schemaVersion: 1",
    ...(opts.extra ?? []),
    "---",
    "",
    body,
    "",
  ].join("\n");
}

export const ENTRY = [
  "# Entry",
  "",
  "<!-- managed:begin:file-index -->",
  "<!-- managed:end:file-index -->",
  "",
].join("\n");
