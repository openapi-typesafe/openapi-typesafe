/**
 * The rules by which a program that runs scripts by name reads the words written after the
 * script's name before it passes them on (docs/architecture/migrate-call-graph.md, "Manifest
 * front-end"). Each was checked with the real program (npm 11, pnpm 12, yarn 1.22 and 4.19, bun 1.4,
 * Node's `--run`):
 *
 * - `npm`: reads its own options anywhere before the first `--`, passes the operands before it
 *   and every word after it, and drops the `--`;
 * - `after-end`: passes only the words after the first `--` (`node --run`, turbo, lerna, and
 *   the runners that fill placeholders);
 * - `maybe-end`: passes every word, but a `--` may be dropped: yarn 1 drops the first, yarn 4
 *   none, bun 1.4 a leading one, and nx all. The tool does not know which version runs.
 *
 * pnpm passes every word on, `--` included (pnpm 7.0.0), so it has no rule.
 */
export type RunnerRule = "npm" | "after-end" | "maybe-end";

/** The word that ends the options of a runner. */
export const END_OF_OPTIONS = "--";

/** The rules that words pass, in order: one for each call they are passed on by. */
export type RunnerRules = readonly RunnerRule[];

/** The rules after one more; a `--` that may be dropped twice is one that may be dropped. */
export const withRule = (rules: RunnerRules, rule: RunnerRule): RunnerRules =>
  rule === "maybe-end" && rules.at(-1) === rule ? rules : [...rules, rule];
