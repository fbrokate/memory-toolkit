/**
 * Does the repository contain this path? Answered from the GIT TREE, not from
 * the working directory.
 *
 * A citation check asks one question: does the file this document points at
 * still exist? Answering it with `fs.existsSync` makes the verdict depend on
 * the state of one machine. A clean checkout fails because a generated file has
 * not been generated yet; worse, a stale build artefact or an uncommitted file
 * makes a dead citation look sound.
 *
 * So the resolver is three-way, and "missing" is only the third case:
 *
 *   tracked   git knows it. It exists for every checkout at this commit.
 *   ignored   .gitignore covers it. Build output: legitimately absent from the
 *             tree, so a citation of it is never judged.
 *   missing   neither. The document points at something the repository does not
 *             have and is not expected to generate.
 *
 * Tracked is tested first because a force-added file can be both, and the tree
 * is the authority. A brand-new file counts as tracked once it is staged.
 *
 * Cost: two git processes per run, both batched, never one per citation.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export type TreeVerdict = "tracked" | "ignored" | "missing";

function git(root: string, args: string[], input?: string): string | null {
  try {
    return execFileSync("git", args, {
      cwd: root,
      input,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["pipe", "pipe", "ignore"],
    });
  } catch (err) {
    // `check-ignore` exits 1 when nothing matched: an answer, not a failure.
    const e = err as { status?: number; stdout?: string };
    return e.status === 1 && typeof e.stdout === "string" ? e.stdout : null;
  }
}

/**
 * Resolve a batch of root-relative paths in one pass. When git cannot answer at
 * all (no repository, no binary) this degrades to a disk check and says so
 * through `gitAvailable: false`.
 */
export function resolveAgainstTree(
  root: string,
  refs: readonly string[],
): { verdicts: Map<string, TreeVerdict>; gitAvailable: boolean } {
  const unique = [...new Set(refs)];
  const verdicts = new Map<string, TreeVerdict>();

  const listed = git(root, ["ls-files", "-z"]);
  if (listed === null) {
    for (const ref of unique) {
      verdicts.set(ref, fs.existsSync(path.join(root, ref)) ? "tracked" : "missing");
    }
    return { verdicts, gitAvailable: false };
  }

  const tracked = new Set(listed.split("\0").filter(Boolean));
  const untracked: string[] = [];
  for (const ref of unique) {
    if (tracked.has(ref)) verdicts.set(ref, "tracked");
    else untracked.push(ref);
  }

  if (untracked.length > 0) {
    // `--no-index`: the question is about the ignore rules alone.
    const out = git(
      root,
      ["check-ignore", "--no-index", "--stdin", "-z"],
      untracked.join("\0") + "\0",
    );
    const ignored = new Set((out ?? "").split("\0").filter(Boolean));
    for (const ref of untracked) verdicts.set(ref, ignored.has(ref) ? "ignored" : "missing");
  }
  return { verdicts, gitAvailable: true };
}
