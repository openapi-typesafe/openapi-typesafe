import type { FileMigration, ManualStep } from "./migration-findings.js";

/**
 * One place of a file can give the same step twice: a line that writes one word twice
 * (`chronic /opt/bin/openapi-typescript /opt/bin/openapi-typescript`). A user reads such steps
 * as two tasks, so a step of the same kind, place and text is kept once. A command line in
 * `sh -c "…"` gives no step of its own, as its commands report what they name (shell-words.ts).
 * Steps are plain data built by the same code for one kind, so their JSON text is their key.
 */
export function uniqueSteps(steps: readonly ManualStep[]): ManualStep[] {
  const seen = new Set<string>();
  return steps.filter((step) => {
    const key = JSON.stringify(step);
    const isNew = !seen.has(key);
    seen.add(key);
    return isNew;
  });
}

/** A file migration whose manual steps are each kept once. */
export const withUniqueSteps = (migration: FileMigration): FileMigration => ({
  ...migration,
  manualSteps: uniqueSteps(migration.manualSteps),
});
