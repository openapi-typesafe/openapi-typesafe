import { describe, expect, it } from "vitest";
import { globMatcher, globMatches } from "../../src/domain/glob-paths.js";
import { justCommandLineValues } from "../../src/domain/just-command-line-values.js";
import { automaticVariableReader } from "../../src/domain/make-automatic-variables.js";
import { headerNameFindings } from "../../src/domain/make-header-findings.js";
import { headerNames } from "../../src/domain/make-header-names.js";
import {
  findActionGlobs,
  MAYBE_RUN_MARK,
} from "../../src/domain/shell-invocations/find-run-files.js";
import {
  SCRIPT_FOLDER_MARK,
  scriptFolderPath,
} from "../../src/domain/shell-invocations/script-folder-paths.js";
import type { ShellCommand } from "../../src/domain/shell-word-parts.js";

/** The readers the twenty-fourth review added (ADR-048, twenty-sixth review). */

/** Words of a command as the shell reads them, each written as it is. */
const wordsOf = (...written: readonly string[]): ShellCommand =>
  written.map((raw) => ({ raw, value: raw.replace(/^'|'$/g, "") })) as unknown as ShellCommand;

describe("globMatches", () => {
  it.each([
    ["ci/*.txt", "ci/b.txt", true],
    ["ci/*.txt", "ci/d/b.txt", false],
    ["ci/?.txt", "ci/b.txt", true],
    ["ci/[ab].txt", "ci/b.txt", true],
    ["ci/[!ab].txt", "ci/b.txt", false],
    ["ci/[a-c].txt", "ci/c.txt", true],
    ["**/cmds.txt", "cmds.txt", true],
    ["ci/**/cmds.txt", "ci/a/b/cmds.txt", true],
    ["ci/**/cmds.txt", "other/cmds.txt", false],
    ["*a*b*", "xaxxbx", true],
    ["*a*b", "xaxxbx", false],
  ])("globMatches %s against %s is %s", (glob, path, expected) => {
    expect(globMatches(glob, path)).toBe(expected);
  });
});

describe("globMatcher", () => {
  const PATHS = ["ci/a.txt", "ci/b.txt", "ci/d/b.txt", "b.txt", "other/x.sh"];

  it.each([
    ["ci/*.txt", ["ci/a.txt", "ci/b.txt"]],
    ["**/b.txt", ["b.txt", "ci/b.txt", "ci/d/b.txt"]],
    ["ci/**/b.txt", ["ci/b.txt", "ci/d/b.txt"]],
    ["*/x.sh", ["other/x.sh"]],
    ["ci/?.txt", ["ci/a.txt", "ci/b.txt"]],
    ["none/*.txt", []],
  ])("globMatcher finds the paths of %s, as globMatches does", (glob, expected) => {
    const matches = globMatcher(PATHS);

    expect([...matches(glob)].sort()).toEqual(expected);
    expect(PATHS.filter((path) => globMatches(glob, path)).sort()).toEqual(expected);
  });
});

describe("justCommandLineValues", () => {
  it.each([
    [["just", "f=-it", "gen"], ["-it"]],
    [["just", "--set", "f", "-it", "gen"], ["-it"]],
    [["just", "--set=f", "-it", "gen"], ["-it"]],
    [
      ["just", "-f", "ci.just", "a=1", "b=2", "gen", "c=3"],
      // A word after the first recipe is an argument of it: a recipe parameter may paste it.
      ["1", "2", "c=3"],
    ],
    [["just", "gen"], []],
  ])("justCommandLineValues reads %j", (words, expected) => {
    expect(justCommandLineValues(words)).toEqual(expected);
  });

  it("justCommandLineValues gives undefined for a command that runs no just", () => {
    expect(justCommandLineValues(["make", "f=-it"])).toBeUndefined();
  });
});

describe("scriptFolderPath", () => {
  it.each([
    ['"$(dirname "$0")/cmds.txt"', `${SCRIPT_FOLDER_MARK}/cmds.txt`],
    [`"\${0%/*}/x/cmds.txt"`, `${SCRIPT_FOLDER_MARK}/x/cmds.txt`],
    [`"$(dirname "\${BASH_SOURCE[0]}")/cmds.txt"`, `${SCRIPT_FOLDER_MARK}/cmds.txt`],
    ['"$(cd "$(dirname "$0")" && pwd)/cmds.txt"', `${SCRIPT_FOLDER_MARK}/cmds.txt`],
    ['"$(dirname "$0")/$F"', undefined],
    ['"$DIR/cmds.txt"', undefined],
  ])("scriptFolderPath reads %s", (raw, expected) => {
    expect(scriptFolderPath(raw)).toBe(expected);
  });
});

describe("findActionGlobs", () => {
  const EXEC = new Set(["-exec"]);

  it.each([
    [["ci", "-name", "cmds.txt"], ["ci/**/cmds.txt"]],
    [[".", "-name", "'*.sh'"], ["**/*.sh"]],
    [["-name", "x.sh"], ["**/x.sh"]],
    [
      ["./a/", "b", "-name", "x.sh"],
      ["a/**/x.sh", "b/**/x.sh"],
    ],
    [["ci", "-type", "f"], [`${MAYBE_RUN_MARK}ci/**/*`]],
    [["$D", "-name", "x.sh"], undefined],
  ])("findActionGlobs reads %j", (written, expected) => {
    const words = wordsOf(...written, "-exec", "sh", "{}", ";");

    expect(findActionGlobs(words, EXEC)).toEqual([expected]);
  });

  it("findActionGlobs gives each action the names of its own conjunction", () => {
    const words = wordsOf(
      ...["ci", "-name", "a", "-exec", "sh", "{}", ";"],
      ...["-o", "-name", "b", "-exec", "bash", "{}", ";"],
    );

    expect(findActionGlobs(words, EXEC)).toEqual([["ci/**/a"], ["ci/**/b"]]);
  });
});

describe("automaticVariableReader", () => {
  const read = (text: string, recipe: string) =>
    automaticVariableReader(text)(text.indexOf(recipe), recipe);

  it.each([
    [
      "gen: openapi-typescript\n\tnpx $? a.yaml\n",
      "npx $? a.yaml",
      "npx openapi-typescript a.yaml",
    ],
    [
      "gen: | openapi-typescript\n\tnpx $| a.yaml\n",
      "npx $| a.yaml",
      "npx openapi-typescript a.yaml",
    ],
    ["gen: openapi-typescript\ngen:\n\tnpx $^ a\n", "npx $^ a", "npx openapi-typescript a"],
    ["gen: \\\n  openapi-typescript\n\tnpx $< a\n", "npx $< a", "npx openapi-typescript a"],
    [
      "T = run-openapi-typescript\n$(T): run-%:\n\tnpx $* a\n",
      "npx $* a",
      "npx openapi-typescript a",
    ],
    ["N = openapi-typescript\ngen: $(N)\n\tnpx $< a\n", "npx $< a", "npx openapi-typescript a"],
    ["openapi-typescript/x:\n\tnpx $(@D) a\n", "npx $(@D) a", "npx openapi-typescript a"],
    ["gen: x.c\n\tcc $< a\n", "cc $< a", "cc $< a"],
  ])("automaticVariableReader reads %j", (text, recipe, expected) => {
    expect(read(text, recipe)).toBe(expected);
  });
});

describe("headerNameFindings", () => {
  const edit = { start: 4, end: 22, text: "openapi-typesafe" };

  it("headerNameFindings turns an edit in a value a rule header names into a step", () => {
    const text = "N = openapi-typescript\ngen: $(N)\n\ttrue\n";

    const found = headerNameFindings(text, [{ offset: 4, edit }], {
      header: headerNames(text),
      locate: () => "Makefile:1",
    });

    expect(found).toEqual([
      {
        offset: 4,
        manualStep: {
          kind: "old-name-in-command",
          location: "Makefile:1",
          word: "openapi-typescript",
        },
      },
    ]);
  });

  it("headerNameFindings keeps an edit in a value no rule header names", () => {
    const text = "N = openapi-typescript\ngen:\n\tnpx $(N)\n";

    const found = headerNameFindings(text, [{ offset: 4, edit }], {
      header: headerNames(text),
      locate: () => "Makefile:1",
    });

    expect(found).toEqual([{ offset: 4, edit }]);
  });
});
