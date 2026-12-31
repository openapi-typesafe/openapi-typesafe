/**
 * A command of the generator kept with another of its body (shell-policy/guarded-groups.ts).
 * With `keptBy: "test"`, a run or install is kept because the test at `test` (its word
 * `testWord`) names the old name in a way the tool cannot rename; `runs` are the places of every
 * run and install kept with it. With `keptBy: "run"`, a file test is kept because the run at
 * `test` (its word `testWord`) was kept; `runs` are the places of the file tests kept with it.
 */
export interface GuardedRunStep {
  readonly kind: "guarded-run-kept";
  readonly keptBy: "test" | "run";
  readonly location: string;
  readonly test: string;
  readonly testWord: string;
  readonly runs: readonly string[];
  /** The old flags of the command at `location`, kept with its name. */
  readonly flags?: readonly string[];
}
