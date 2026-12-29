import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { SourcedFunctionNames } from "./builtin-replacements.js";
import { SourcedValues, type SourceSite } from "./shell-effects.js";
import { isSourceCommand } from "./source-paths.js";

/**
 * What the files that a script sources define (builtin-replacements.ts), for the call graph: a
 * `shift` in a function after `. ./lib.sh` is the builtin where that file is read and defines no
 * `shift`. Read when first asked, as few scripts need it. A source is told by its place: the
 * policy asks with the commands of its own reading of the same text.
 */
export function sourcedNames(
  invocations: readonly Invocation[],
  site: () => SourceSite,
): SourcedFunctionNames {
  let known: { readonly values: SourcedValues; readonly starts: ReadonlySet<number> } | undefined;
  const read = () => {
    if (known === undefined) {
      const values = new SourcedValues(site(), invocations);
      const sources = invocations.filter(
        (one) => isSourceCommand(one.words) && values.eventsAt(one) !== undefined,
      );
      known = { values, starts: new Set(sources.map(startOf)) };
    }
    return known;
  };
  return {
    has: (name) => read().values.functions.has(name),
    isRead: (invocation) => read().starts.has(startOf(invocation)),
  };
}

const startOf = ({ words }: Invocation): number => words[0]?.start ?? 0;
