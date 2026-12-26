import type { Change } from "../../src/domain/migration-findings.js";
import { RENAME_PROOF } from "../../src/domain/rename-proof.js";
import { scriptStepFindings } from "../../src/domain/shell-policy/script-findings.js";

/**
 * Command renames for tests, as the migration makes them: only proven-rename.ts builds the
 * proof a `command-renamed` change carries, so a test takes one from a script it renames.
 */

const RENAMED_SCRIPT = "openapi-typescript a.yaml";

/** A command rename with its proof, at a location, in a variable's value if one is named. */
export function commandRenamed(location: string, inValueOf?: string): Change {
  const found = scriptStepFindings(RENAMED_SCRIPT, () => location);
  const change = found.find((finding) => finding.change?.kind === "command-renamed")?.change;
  if (change?.kind !== "command-renamed") {
    throw new Error(`"${RENAMED_SCRIPT}" gives no command rename`);
  }
  return inValueOf === undefined ? change : { ...change, inValueOf };
}

/** A value with the proofs of its command renames taken off, to compare it as data. */
export function withoutProofs<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(withoutProofs) as T;
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  const entries = Object.entries(value).map(([key, item]) => [key, withoutProofs(item)]);
  return Object.fromEntries(entries) as T;
}

/** Whether a change carries a proof, which only proven-rename.ts gives. */
export const hasProof = (change: Change): boolean => RENAME_PROOF in change;
