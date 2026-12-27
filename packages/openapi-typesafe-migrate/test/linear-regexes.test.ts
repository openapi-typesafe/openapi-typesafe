import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  RECHECK_TEST_TIMEOUT_MS,
  regexesOf,
  regexVerdict,
  SAFE,
  sourcesUnder,
} from "./support/regex-complexity.js";

/**
 * Every regular expression of the package's source must take time that grows linearly with the
 * input on its worst input, as recheck finds it: the tool reads project files that anyone may
 * write. A `RegExp` built from text the source does not fix cannot be checked here, so each one
 * is listed below with the reason its time stays linear. The test reads the source as text and runs
 * none of it, so the coverage run leaves it out: recheck takes minutes under coverage.
 */
/** Fewer found would mean the scan misses the literals. */
const MIN_REGEXES = 100;
const SOURCE_ROOT = fileURLToPath(new URL("../src", import.meta.url));

/** The `RegExp` calls with text that is not constant, by file, and why each is linear. */
const UNREAD_REGEXPS: Readonly<Record<string, string>> = {
  // An alternation of variable names whose special characters are escaped, then a fixed
  // ending: no quantifier repeats a part that the names can match.
  "domain/yaml-generator-variables.ts": "escaped names, no repeated part",
  // An alternation of the escaped package names between two fixed lookarounds of one character.
};

const found = sourcesUnder(SOURCE_ROOT).map((path) => regexesOf(path, SOURCE_ROOT));
/**
 * One test per file that has any, so each check has its own time limit: all of them in one test
 * passed the limit on the macOS runner.
 */
const REGEXES_BY_FILE = found.flatMap(({ regexes }) => {
  const file = regexes[0]?.place.split(":")[0];
  return file === undefined ? [] : [[file, regexes] as const];
});

describe("the regular expressions of the package", () => {
  it.for(REGEXES_BY_FILE)(
    "every regular expression of %s takes linear time on its worst input",
    { timeout: RECHECK_TEST_TIMEOUT_MS },
    ([_file, regexes]) => {
      const slow = regexes
        .map((regex) => ({ ...regex, verdict: regexVerdict(regex.source, regex.flags) }))
        .filter(({ verdict }) => verdict !== SAFE);

      expect(slow).toEqual([]);
    },
  );

  it("every RegExp of the source with text that is not constant is listed with a reason", () => {
    const unread = found.flatMap(({ unread }) => unread.map((place) => place.split(":")[0]));

    expect([...new Set(unread)].sort()).toEqual(Object.keys(UNREAD_REGEXPS).sort());
    expect(unread).toHaveLength(Object.keys(UNREAD_REGEXPS).length);
  });

  it("the source has regular expressions to check", () => {
    const regexes = found.flatMap(({ regexes }) => regexes);

    expect(regexes.length).toBeGreaterThan(MIN_REGEXES);
  });
});
