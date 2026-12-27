import type { PassedFlags } from "./caller-arguments.js";

/**
 * A place that runs a body with words (`npm run gen -- -it`, `make gen F=-it`, a `uses:` with
 * `with:`), as the front-ends of manifests, make, just and CI read it: its step names the file
 * and the line where the flag is written. The shell's own calls are the call graph's
 * (call-graph/caller-graph.ts).
 */
export interface CallerSite {
  /** The file and the line: `package.json:3`. */
  readonly location: string;
  /** The old flags of its words: closed where every word is written as it is. */
  readonly passed: PassedFlags;
  /** Whether it passes on all of its own words (`sh gen.sh "$@"`). */
  readonly isForwarding: boolean;
}
