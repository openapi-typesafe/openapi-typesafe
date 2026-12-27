import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * A command rename carries a RenameProof (ADR-048, stage c), and only the argv rule builds one,
 * in src/domain/shell-policy/proven-rename.ts: the brand of the type has no value, so a proof
 * elsewhere needs a cast. This test keeps the type out of every other source file but the ones
 * that declare and carry it, finds no cast to it, nor a double cast, outside that one file, and
 * no command rename written as a literal elsewhere (a cast to Change would skip the proof).
 */
const SOURCE_FOLDER = fileURLToPath(new URL("../src", import.meta.url));
const PROVING_FILE = "domain/shell-policy/proven-rename.ts";
/** The files that may name the type: its own, the change that carries it, the one proving it. */
const NAMING_FILES: ReadonlySet<string> = new Set([
  PROVING_FILE,
  "domain/rename-proof.ts",
  "domain/migration-findings.ts",
]);
const PROOF_NAME_RE = /\bRenameProof\b/;
const PROOF_CAST_RE = /\bas\s+RenameProof\b|<RenameProof>|\bas\s+unknown\s+as\b/;
/** A command rename written as a literal, which only the proving file may build. */
const RENAME_LITERAL_RE = /kind:\s*["']command-renamed["']/;
const SCRIPT_RE = /\.ts$/;

/** The source files under a folder, however deep, by their path from the source folder. */
function sourcesUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      return sourcesUnder(path);
    }
    return SCRIPT_RE.test(entry.name) ? [relative(SOURCE_FOLDER, path).replaceAll(sep, "/")] : [];
  });
}

const textOf = (path: string): string => readFileSync(join(SOURCE_FOLDER, path), "utf8");

describe("the proof of a command rename", () => {
  it("only the files that declare, carry or build a RenameProof name it", () => {
    const naming = sourcesUnder(SOURCE_FOLDER).filter(
      (path) => !NAMING_FILES.has(path) && PROOF_NAME_RE.test(textOf(path)),
    );

    expect(naming).toEqual([]);
  });

  it("no source file but proven-rename.ts casts to a RenameProof or through unknown", () => {
    const casting = sourcesUnder(SOURCE_FOLDER).filter(
      (path) => path !== PROVING_FILE && PROOF_CAST_RE.test(textOf(path)),
    );

    expect(casting).toEqual([]);
  });

  // A cast to a Change would let a literal skip the proof (`{ kind: "command-renamed" } as …`).
  it("only proven-rename.ts writes a command rename", () => {
    const writing = sourcesUnder(SOURCE_FOLDER).filter(
      (path) => !NAMING_FILES.has(path) && RENAME_LITERAL_RE.test(textOf(path)),
    );

    expect(writing).toEqual([]);
  });

  it("proven-rename.ts casts to a RenameProof once", () => {
    const casts = textOf(PROVING_FILE).match(new RegExp(PROOF_CAST_RE, "g")) ?? [];

    expect(casts).toHaveLength(1);
  });
});
