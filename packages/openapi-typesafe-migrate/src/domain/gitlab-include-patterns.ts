/**
 * The paths a GitLab `include:` names. GitLab matches a local include with `*` (within one
 * folder) and `**` (across folders) as wildcards and every other character as itself, the
 * pattern against the whole path. The steps of wildcard-steps.ts match it in time that grows
 * with the path times the pattern, where a regular expression backtracks.
 */
import { matchesWhole, type WildcardStep } from "./wildcard-steps.js";

const STAR = "*";
const SEPARATOR = "/";
/** The line ends that `.` of a regular expression does not match, which GitLab's `**` uses. */
const LINE_ENDS: ReadonlySet<string> = new Set(["\n", "\r", "\u2028", "\u2029"]);
const ANY_NAME: WildcardStep = { kind: "run", accepts: (char) => char !== SEPARATOR };
const ANY_FOLDERS: WildcardStep = { kind: "run", accepts: (char) => !LINE_ENDS.has(char) };

/** The steps of an included path: `**` matches across folders, `*` within one, the rest as is. */
function includeSteps(pattern: string): WildcardStep[] {
  const steps: WildcardStep[] = [];
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern.charAt(index);
    const isAnyFolders = char === STAR && pattern.charAt(index + 1) === STAR;
    if (char === STAR) {
      steps.push(isAnyFolders ? ANY_FOLDERS : ANY_NAME);
      index += isAnyFolders ? 1 : 0;
    } else {
      steps.push({ kind: "one", accepts: (other) => other === char });
    }
  }
  return steps;
}

/** The listed paths that an included path names; GitLab reads `*` and `**` as wildcards. */
export function gitlabIncludedPaths(pattern: string, listed: readonly string[]): string[] {
  const steps = includeSteps(pattern);
  return listed.filter((path) => matchesWhole(steps, path.split("")));
}
