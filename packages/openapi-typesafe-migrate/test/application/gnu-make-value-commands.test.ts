import { describe, expect, it } from "vitest";
import { MAKE, makeArguments, migratedMakefile } from "../support/gnu-make.js";

/**
 * A variable whose value writes shell syntax (`GEN = cd api && npx openapi-typescript`, `GEN = sh
 * -c 'npx openapi-typescript`). Make pastes the value into the line before the shell reads it,
 * so the shell reads value and line as one text: a quote, a bracket or a compound command that
 * the value opens is closed by the line, and the words after `$(GEN)` belong to the command the
 * value ends in. An earlier version read the value's commands apart from the line: it kept `-it`
 * after `sh -c 'npx openapi-typescript` with no word to the user, while make ran the generator
 * with it. Each case runs make for real with stub programs that print their arguments.
 */

const OLD_RUN = "RUN npx [openapi-typescript] [a.yaml] [-it]";
const NEW_RUN = "RUN npx [openapi-typesafe] [a.yaml] [--immutable]";

const RENAMED: readonly (readonly [string, string])[] = [
  ["a ;", "GEN = cd . ; npx openapi-typescript\ngen:\n\t$(GEN) a.yaml -it\n"],
  ["a &&", "GEN = cd . && npx openapi-typescript\ngen:\n\t$(GEN) a.yaml -it\n"],
  ["a pipe", "GEN = true | npx openapi-typescript\ngen:\n\t$(GEN) a.yaml -it\n"],
  ["a line break", "define GEN\ncd .\nnpx openapi-typescript\nendef\ngen:\n\t$(GEN) a.yaml -it\n"],
  ["an open single quote", "GEN = sh -c 'npx openapi-typescript\ngen:\n\t$(GEN) a.yaml -it'\n"],
  ["an open double quote", 'GEN = sh -c "npx openapi-typescript\ngen:\n\t$(GEN) a.yaml -it"\n'],
  ["an open subshell", "GEN = (cd . && npx openapi-typescript\ngen:\n\t$(GEN) a.yaml -it)\n"],
  ["an open group", "GEN = { cd . ; npx openapi-typescript\ngen:\n\t$(GEN) a.yaml -it ; }\n"],
  ["an open if", "GEN = if true; then npx openapi-typescript\ngen:\n\t$(GEN) a.yaml -it; fi\n"],
  [
    "an open for",
    "GEN = for f in a; do npx openapi-typescript\ngen:\n\t$(GEN) $$f.yaml -it; done\n",
  ],
  [
    "an open case",
    "GEN = case x in x) npx openapi-typescript\ngen:\n\t$(GEN) a.yaml -it ;; esac\n",
  ],
  ["a trailing &&", "GEN = cd . &&\ngen:\n\t$(GEN) npx openapi-typescript a.yaml -it\n"],
  [
    "a value it references",
    "A = cd . ; $(B)\nB = npx openapi-typescript\ngen:\n\t$(A) a.yaml -it\n",
  ],
  [
    "values that double, within the bound of the paste",
    "V0 = cd . ; npx openapi-typescript\nV1 = $(V0) ; $(V0)\nV2 = $(V1) ; $(V1)\ngen:\n\t$(V2) a.yaml -it\n",
  ],
  [
    "a reserved word only",
    "GEN = then npx openapi-typescript\ngen:\n\tif true; $(GEN) a.yaml -it; fi\n",
  ],
  [
    "a part appended with +=",
    "GEN = sh -c 'npx\nGEN += openapi-typescript\ngen:\n\t$(GEN) a.yaml -it'\n",
  ],
  [
    "an escape before an empty reference",
    "E :=\nGEN = cd . ; npx openapi-typescript a.yaml \\$(E)\ngen:\n\t$(GEN)-it\n",
  ],
  [
    "eval text",
    "GEN = cd . ; npx openapi-typescript\ndefine T\ngen:\n\t$$(GEN) a.yaml -it\nendef\n$(eval $(T))\n",
  ],
  // Make reads `@`, `-` and `+` at the start of the pasted line too (make-programs.ts).
  ["a silent prefix", "GEN = npx openapi-typescript\nX = @$(GEN) a.yaml -it\ngen:\n\t$(X)\n"],
  // Make reads the prefix of each line that a value of many lines pastes into the recipe.
  [
    "a define of two prefixed lines",
    "define GEN\n@echo a\n@npx openapi-typescript a.yaml -it\nendef\ngen:\n\t$(GEN)\n",
  ],
  ["a prefix before the program", "GEN = @npx openapi-typescript\ngen:\n\t$(GEN) a.yaml -it\n"],
  ["an ignore prefix", "GEN = npx openapi-typescript\nX = -$(GEN) a.yaml\ngen:\n\t$(X) -it\n"],
  [
    "prefixes, := values",
    "GEN := npx openapi-typescript\nX := +@$(GEN)\ngen:\n\t$(X) a.yaml -it\n",
  ],
];

// Each value ends the generator's command before the line goes on: make passes `-it` to another
// command (or to none), so it stays.
const KEPT: readonly (readonly [string, string])[] = [
  // `@` after `&&` is no prefix: the shell runs `@npx`, which is not found.
  ["a prefix in mid-line", "GEN = cd . && @npx openapi-typescript\ngen:\n\t$(GEN) a.yaml -it\n"],
  ["a trailing ;", "GEN = npx openapi-typescript a.yaml;\ngen:\n\t$(GEN) -it\n"],
  ["a trailing &", "GEN = npx openapi-typescript a.yaml &\ngen:\n\t$(GEN) -it\n"],
  ["an escaped #, a comment", "GEN = cd . ; npx openapi-typescript \\# x\ngen:\n\t$(GEN) a -it\n"],
  [
    "an empty last line",
    "define GEN\nnpx openapi-typescript a.yaml\n\nendef\ngen:\n\t$(GEN) -it\n",
  ],
];

describe.skipIf(MAKE === undefined)("migrateProject and a value that writes shell syntax", () => {
  it.each(RENAMED)(
    "migrateProject renames the flags after a value with %s, as make runs them",
    async (_, text) => {
      const before = makeArguments(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
      const migrated = await migratedMakefile({ Makefile: text }, {});
      const after = makeArguments(MAKE ?? "", { files: { Makefile: migrated.text }, goal: "gen" });

      expect(before.stdout).toContain(OLD_RUN);
      expect(after.stdout).toContain(NEW_RUN);
      expect(after.stdout).not.toContain("openapi-typescript");
      expect(migrated.steps).toEqual([]);
    },
  );

  it.each(KEPT)("migrateProject keeps the flag after a value with %s", async (_, text) => {
    const before = makeArguments(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});
    const after = makeArguments(MAKE ?? "", { files: { Makefile: migrated.text }, goal: "gen" });

    expect(before.stdout).not.toContain("[-it]");
    expect(migrated.text).toContain("-it");
    expect(after.stdout.replaceAll("openapi-typesafe", "openapi-typescript")).toBe(before.stdout);
  });

  // The renames of one invocation are atomic (atomic-renames.ts): the name has no one place to
  // edit, so its flag is kept too, and the old generator never gets `--immutable`.
  it("migrateProject names a word that a value and the line write together by its pieces, and keeps its flag", async () => {
    const text = "GEN = cd . ; npx open\ngen:\n\t$(GEN)api-typescript a.yaml -it\n";

    const before = makeArguments(MAKE ?? "", { files: { Makefile: text }, goal: "gen" });
    const migrated = await migratedMakefile({ Makefile: text }, {});
    const after = makeArguments(MAKE ?? "", { files: { Makefile: migrated.text }, goal: "gen" });

    expect(before.stdout).toContain(OLD_RUN);
    expect(after.stdout).toBe(before.stdout);
    expect(migrated.text).toBe(text);
    expect(migrated.steps).toEqual([
      {
        kind: "old-name-in-command",
        location: "Makefile:1",
        word: "openapi-typescript",
        pieces: [
          { text: "open", location: "Makefile:1" },
          { text: "api-typescript", location: "Makefile:3" },
        ],
        keptFlags: ["-it"],
      },
    ]);
  });

  it("migrateProject renames the flags after such a value in a $(shell) call", async () => {
    const text = "GEN = cd . ; npx openapi-typescript\nX := $(shell $(GEN) a.yaml -it)\n";

    const migrated = await migratedMakefile({ Makefile: text }, {});

    expect(migrated.text).toContain("$(shell $(GEN) a.yaml --immutable)");
    expect(migrated.steps).toEqual([]);
  });

  // The value's first command runs the generator with its own words; the words after `$(GEN)`
  // go to `echo`, so they stay.
  it("migrateProject keeps the words after a value whose last command is another", async () => {
    const text = "GEN = npx openapi-typescript a.yaml -it ; echo\ngen:\n\t$(GEN) b.yaml -it\n";

    const migrated = await migratedMakefile({ Makefile: text }, {});
    const after = makeArguments(MAKE ?? "", { files: { Makefile: migrated.text }, goal: "gen" });

    expect(after.stdout).toContain(NEW_RUN);
    expect(after.stdout).toContain("b.yaml -it");
    expect(migrated.text).toBe(
      "GEN = npx openapi-typesafe a.yaml --immutable ; echo\ngen:\n\t$(GEN) b.yaml -it\n",
    );
  });
});
