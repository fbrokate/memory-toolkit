/**
 * The shrink-only debt ledger.
 *
 * A reference check switched on over an existing tree usually finds rot on day
 * one, and a gate that is red on arrival gets switched off. The ledger names
 * the existing rot once, with a ceiling per target, and the gate is live for
 * everything else from that moment. It only shrinks:
 *
 *   - a dangling target that is not listed is an error, at its line;
 *   - more occurrences than the ceiling is an error, at every occurrence;
 *   - a listed target that now exists, or is no longer cited, is an error on
 *     the ledger: a paid debt comes off the books;
 *   - fewer occurrences than the ceiling is a warning naming the new number.
 *
 * Why a ceiling and not an exact count: a pre-commit run reports only errors in
 * staged files. An exact count would blame the ledger, which the author who
 * removed a citation never stages. A ceiling blames the citing line.
 */

import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { ConfigError } from "../config.js";
import type { VerifyError, VerifyResult } from "./types.js";

const DebtSchema = z.strictObject({ ref: z.string().min(1), max: z.number().int().positive() });
const LedgerSchema = z.strictObject({
  docRefs: z.array(DebtSchema).default([]),
  codeRefs: z.array(DebtSchema).default([]),
});

export type RefDebt = z.infer<typeof DebtSchema>;
export type Ledger = z.infer<typeof LedgerSchema>;

export interface RefOccurrence {
  /** Root-relative path of the file doing the citing. */
  file: string;
  line: number;
  ref: string;
}

export function loadLedger(root: string, rel: string): Ledger {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) return { docRefs: [], codeRefs: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(abs, "utf8"));
  } catch (err) {
    throw new ConfigError(`${rel}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const parsed = LedgerSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ConfigError(
      `${rel}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  }
  for (const list of [parsed.data.docRefs, parsed.data.codeRefs]) {
    const seen = new Set<string>();
    for (const { ref } of list) {
      if (seen.has(ref)) throw new ConfigError(`${rel}: duplicate row for ${ref}`);
      seen.add(ref);
    }
  }
  return parsed.data;
}

function countByRef(occurrences: readonly RefOccurrence[]): Map<string, RefOccurrence[]> {
  const byRef = new Map<string, RefOccurrence[]>();
  for (const o of occurrences) {
    const list = byRef.get(o.ref);
    if (list) list.push(o);
    else byRef.set(o.ref, [o]);
  }
  return byRef;
}

/** The rows that would seed a ledger from what is measured right now. */
export function seedRows(occurrences: readonly RefOccurrence[]): RefDebt[] {
  return [...countByRef(occurrences)]
    .map(([ref, hits]) => ({ ref, max: hits.length }))
    .sort((a, b) => (a.ref < b.ref ? -1 : 1));
}

/** Judge measured dangling occurrences against the ledger. */
export function evaluateRefs(
  occurrences: readonly RefOccurrence[],
  debts: readonly RefDebt[],
  opts: { category: string; noun: string; ledgerFile: string; exists: (ref: string) => boolean },
): VerifyResult {
  const errors: VerifyError[] = [];
  const warnings: VerifyError[] = [];
  const byRef = countByRef(occurrences);
  const ceilings = new Map(debts.map((d) => [d.ref, d.max]));

  for (const [ref, hits] of byRef) {
    const max = ceilings.get(ref);
    if (max === undefined || hits.length > max) {
      for (const h of hits) {
        errors.push({
          file: h.file,
          line: h.line,
          ref,
          category: opts.category,
          message:
            max === undefined
              ? `references nonexistent ${opts.noun}: ${ref} — repoint it at the file that replaced it, or drop the citation`
              : `${hits.length} citations of the known-dangling ${ref}, ceiling is ${max} — the ledger only shrinks (${opts.ledgerFile})`,
        });
      }
    } else if (hits.length < max) {
      warnings.push({
        file: opts.ledgerFile,
        category: `${opts.category}-ratchet`,
        message: `${ref} is now cited ${hits.length}x (ceiling ${max}) — lower the ceiling to ${hits.length}`,
      });
    }
  }

  for (const { ref } of debts) {
    if (byRef.has(ref)) continue;
    errors.push({
      file: opts.ledgerFile,
      category: `${opts.category}-stale-ledger`,
      message: `${ref} ${opts.exists(ref) ? "exists now" : "is no longer cited anywhere"} — delete its row, the ledger only shrinks`,
    });
  }
  return { errors, warnings };
}
