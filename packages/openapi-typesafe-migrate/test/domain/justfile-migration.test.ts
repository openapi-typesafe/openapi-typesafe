import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { createYamlTextReader } from "../../src/adapters/yaml-text/yaml-text.js";
import { fileMigrationFor } from "../../src/application/file-migrations.js";
import { NO_SOURCED_SCRIPTS } from "../../src/application/sourced-scripts.js";
import { NO_YAML_REACH } from "../../src/application/yaml-file-reach.js";
import { NO_CATALOG_PLAN } from "../../src/domain/catalog-plan.js";
import { justScripts } from "../../src/domain/just-scripts.js";
import { migrateJustfile } from "../../src/domain/justfile-migration.js";
import { NO_CALLED_MAKEFILES } from "../../src/domain/make-calls.js";
import { makefileMigrator } from "../../src/domain/makefile-migration.js";
import { QuotedStringScanner } from "../fakes/quoted-string-scanner.js";
import { StubCallbackRewriter } from "../fakes/stub-callback-rewriter.js";

const context = {
  version: "1.0.0",
  catalogs: NO_CATALOG_PLAN,
  manifests: [],
  aliases: [],
  apiDescriptionParts: new Set<string>(),
  yamlReach: NO_YAML_REACH,
  makefiles: makefileMigrator(NO_CALLED_MAKEFILES),
  linkedFiles: new Set<string>(),
  keptBodies: new Map(),
  heldValues: new Map(),
  sourcedScripts: NO_SOURCED_SCRIPTS,
  rewriter: new StubCallbackRewriter(),
  scanner: new QuotedStringScanner(),
  readers: { json: createJsonTextReader(), yaml: createYamlTextReader() },
};

const lines = (...parts: string[]): string => `${parts.join("\n")}\n`;

describe("migrateJustfile", () => {
  it("migrateJustfile migrates a variable set to the generator and the flags of its uses", () => {
    const text = lines(
      `gen := "npx openapi-typescript"`,
      "export run := gen",
      "",
      "gen:",
      "    {{gen}} a.yaml -it",
      "    @{{ run }} b.yaml -it",
      "    openapi-typescript c.yaml -it",
    );

    const migrated = migrateJustfile(text, "justfile");

    expect(migrated.text).toBe(
      lines(
        `gen := "npx openapi-typesafe"`,
        "export run := gen",
        "",
        "gen:",
        "    {{gen}} a.yaml --immutable",
        "    @{{ run }} b.yaml --immutable",
        "    openapi-typesafe c.yaml --immutable",
      ),
    );
    expect(migrated.manualSteps).toEqual([]);
  });

  it("migrateJustfile reads values before a comment and with escaped quotes", () => {
    const text = lines(
      `gen := "openapi-typescript -o \\"a b.ts\\" -it" # the generator`,
      "run := gen # an alias",
      "gen:",
      "    {{run}} a.yaml -it",
    );

    expect(migrateJustfile(text, "justfile").text).toBe(
      lines(
        `gen := "openapi-typesafe -o \\"a b.ts\\" --immutable" # the generator`,
        "run := gen # an alias",
        "gen:",
        "    {{run}} a.yaml --immutable",
      ),
    );
  });

  // Atomic renames: the variable's flags block the rename, so the name is kept too.
  it("migrateJustfile keeps the name before a variable of old flags", () => {
    const text = lines("flags := '-it'", "gen:", "    openapi-typescript a.yaml {{flags}}");

    const migrated = migrateJustfile(text, "justfile");

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([
      {
        kind: "old-name-in-command",
        location: "justfile:3",
        word: "openapi-typescript",
        keptFlags: ["-it"],
        blockedBy: "{{flags}}",
      },
    ]);
  });

  it("migrateJustfile leaves the flags after a variable whose value just computes", () => {
    const text = lines(`gen := openapi-typescript + " x"`, "gen:", "    {{gen}} a.yaml -it");

    const migrated = migrateJustfile(text, "justfile");

    expect(migrated.text).toBe(text);
    expect(migrated.manualSteps).toEqual([]);
  });

  it.each([
    [
      `env_var_or_default("GEN", "npx openapi-typescript")`,
      `env_var_or_default("GEN", "npx openapi-typesafe")`,
    ],
    [
      `if os() == "windows" { "npx -y openapi-typescript" } else { 'npx openapi-typescript' }`,
      `if os() == "windows" { "npx -y openapi-typesafe" } else { 'npx openapi-typesafe' }`,
    ],
  ])(
    "migrateJustfile migrates the strings of a computed value %s and reports its flags",
    (value, expected) => {
      const text = lines(`gen := ${value} # the generator`, "gen:", "    {{gen}} a.yaml -it");

      const migrated = migrateJustfile(text, "justfile");

      expect(migrated.text).toBe(
        lines(`gen := ${expected} # the generator`, "gen:", "    {{gen}} a.yaml -it"),
      );
      expect(migrated.manualSteps).toEqual([
        {
          kind: "variable-not-only-generator",
          location: `justfile:${text.split("\n").length - 1}`,
          variable: "{{gen}}",
          flags: ["-it"],
        },
      ]);
    },
  );

  it("migrateJustfile reads an indented string over lines as one string value", () => {
    const text = lines(
      'gen := """',
      "  npx openapi-typescript",
      '"""',
      "gen:",
      "    {{gen}} a.yaml -it",
    );

    expect(migrateJustfile(text, "justfile").text).toBe(
      lines(
        'gen := """',
        "  npx openapi-typesafe",
        '"""',
        "gen:",
        "    {{gen}} a.yaml --immutable",
      ),
    );
  });

  it("migrateJustfile migrates a backtick of a value as a command that just runs", () => {
    const text = lines(
      "version := `npx openapi-typescript --version`",
      "v:",
      "    echo {{version}}",
    );

    const migrated = migrateJustfile(text, "justfile");

    expect(migrated.text).toContain("version := `npx openapi-typesafe --version`");
    expect(migrated.manualSteps).toEqual([]);
  });

  it("migrateJustfile reports old flags in a parameter default that the generator gets", () => {
    const text = lines(
      // just joins the parts with no blank (round 23): `out` is `--redoc`.
      "b gen='npx openapi-typescript' *flags='-it' out=(\"--\" + 're' + 'doc') empty=gen:",
      "    {{gen}} f.yaml {{flags}}",
      "    openapi-typescript g.yaml {{out}} {{empty}}",
    );

    expect(migrateJustfile(text, "justfile").manualSteps).toEqual([
      {
        kind: "variable-not-only-generator",
        location: "justfile:2",
        variable: "{{gen}}",
        flags: ["-it"],
      },
      // Atomic renames: the flags of {{out}} block the rename, so the name is kept too.
      {
        kind: "old-name-in-command",
        location: "justfile:3",
        word: "openapi-typescript",
        keptFlags: ["--redoc"],
        blockedBy: "{{out}}",
      },
      // {{empty}} is the text of gen, a word after the spec.
      {
        kind: "extra-schema",
        location: "justfile:3",
        word: "openapi-typescript",
        reason: { kind: "second-schema" },
      },
    ]);
  });

  it("migrateJustfile leaves a recipe that another program runs and reports its old names", () => {
    const text = lines(
      "py:",
      "",
      "    #!/usr/bin/env python3",
      "    import subprocess",
      "",
      '    subprocess.run(["npx", "openapi-typescript", "{{x}}", "-it"])',
      "after:",
      "    npx openapi-typescript a.yaml -it",
    );

    const migrated = migrateJustfile(text, "justfile");

    expect(migrated.text).toBe(
      text
        .replace("a.yaml -it", "a.yaml --immutable")
        .replace("npx openapi-typescript a.yaml", "npx openapi-typesafe a.yaml"),
    );
    expect(migrated.manualSteps).toEqual([
      { kind: "script-not-shell", location: "justfile:3", shell: "/usr/bin/env python3" },
    ]);
  });

  it.each([
    ["a shell shebang", "    #!/usr/bin/env bash", "    npx openapi-typescript a.yaml -it"],
    ["no shebang", "    # !python", "    npx openapi-typescript a.yaml -it"],
    ["a shebang after the first line", "    npx openapi-typescript a.yaml -it", "    #!python"],
  ])("migrateJustfile reads a recipe with %s as shell text", (_, first, second) => {
    const text = lines("a:", first, second);

    expect(migrateJustfile(text, "justfile").text).toContain("openapi-typesafe a.yaml --immutable");
  });

  it("migrateJustfile reads a recipe with Windows line ends up to the next recipe", () => {
    const text =
      "py:\r\n    #!python\r\n    print('openapi-fetch')\r\nb:\r\n    openapi-typescript a.yaml\r\n";

    const migrated = migrateJustfile(text, "justfile");

    expect(migrated.text).toContain("    openapi-typesafe a.yaml\r\n");
    expect(migrated.manualSteps).toEqual([
      { kind: "script-not-shell", location: "justfile:2", shell: "python" },
    ]);
  });

  it("migrateJustfile reports nothing for a recipe of another program without old names", () => {
    const text = lines("a:", "    #!/usr/bin/env node", "    console.log(1)");

    expect(migrateJustfile(text, "justfile")).toEqual({ text, changes: [], manualSteps: [] });
  });

  it("migrateJustfile migrates a recipe parameter default and reports the flags after it", () => {
    const text = lines(
      'types out *args gen="npx openapi-typescript" +rest=(gen + "x"): build',
      "    {{gen}} api.yaml -it",
      "build:",
      "    echo built",
    );

    const migrated = migrateJustfile(text, "justfile");

    expect(migrated.text).toBe(text.replace("npx openapi-typescript", "npx openapi-typesafe"));
    expect(migrated.manualSteps).toEqual([
      {
        kind: "variable-not-only-generator",
        location: "justfile:2",
        variable: "{{gen}}",
        flags: ["-it"],
      },
    ]);
  });

  it("migrateJustfile reads a parameter default that names a variable", () => {
    const text = lines(
      `base := "openapi-typescript"`,
      "types gen=base:",
      "    {{gen}} api.yaml -it",
    );

    expect(migrateJustfile(text, "justfile").manualSteps).toEqual([
      {
        kind: "variable-not-only-generator",
        location: "justfile:3",
        variable: "{{gen}}",
        flags: ["-it"],
      },
    ]);
  });

  it("migrateJustfile reads the output of a backtick as another program", () => {
    const text = lines("gen := `npx openapi-typescript --help`", "gen:", "    {{gen}} a.yaml -it");

    const migrated = migrateJustfile(text, "justfile");

    expect(migrated.text).toBe(text.replace("npx openapi-typescript", "npx openapi-typesafe"));
    expect(migrated.manualSteps).toEqual([]);
  });

  it("migrateJustfile reads a string with more after it as a computed value", () => {
    const text = lines(`gen := "openapi-typescript" + suffix`, "gen:", "    {{gen}} a.yaml -it");

    const migrated = migrateJustfile(text, "justfile");

    expect(migrated.text).toContain("{{gen}} a.yaml -it");
    expect(migrated.manualSteps).toEqual([
      expect.objectContaining({ kind: "variable-not-only-generator", flags: ["-it"] }),
    ]);
  });

  it("migrateJustfile reads a parameter default in parentheses as one word", () => {
    const text = lines('types gen=("npx" + " openapi-typescript"):', "    {{gen}} a.yaml");

    expect(migrateJustfile(text, "justfile").text).toContain(
      'types gen=("npx" + " openapi-typesafe"):',
    );
  });

  it("migrateJustfile reads a recipe header as just reads it, not as a command", () => {
    const text = lines("types gen=openapi-typescript:", "    echo {{gen}}");

    expect(migrateJustfile(text, "justfile")).toEqual({ text, changes: [], manualSteps: [] });
  });

  it("migrateJustfile reads a }} inside a string as part of the interpolation", () => {
    const text = lines("gen:", "    echo {{ '}}' + \"npx openapi-typescript\" }}");

    expect(migrateJustfile(text, "justfile").text).toContain('"npx openapi-typesafe" }}');
  });

  it("migrateJustfile reports the flags after a word that joins an interpolation to more text", () => {
    const text = lines("gen:", "    {{ 'openapi-typescript' }}-cli a.yaml -it");

    expect(migrateJustfile(text, "justfile").manualSteps).toEqual([
      expect.objectContaining({ kind: "variable-not-only-generator", flags: ["-it"] }),
    ]);
  });

  it("migrateJustfile reads no header in a set or an alias line", () => {
    const text = lines(`set shell := ["bash", "-c"]`, "alias t := types", "types:", "    echo ok");

    expect(migrateJustfile(text, "justfile")).toEqual({ text, changes: [], manualSteps: [] });
  });

  it("migrateJustfile migrates the strings of an interpolation and reports the flags after it", () => {
    const text = lines(
      "gen:",
      '    {{ env_var_or_default("GEN", "npx openapi-typescript") }} a.yaml -it',
    );

    const migrated = migrateJustfile(text, "justfile");

    expect(migrated.text).toContain('"npx openapi-typesafe") }} a.yaml -it');
    expect(migrated.manualSteps).toEqual([
      expect.objectContaining({
        kind: "variable-not-only-generator",
        location: "justfile:2",
        flags: ["-it"],
      }),
    ]);
  });

  it("migrateJustfile leaves the flags after an expression that is not one variable", () => {
    const text = lines(`gen := "openapi-typescript"`, "gen:", "    {{gen + 'x'}} a.yaml -it");

    expect(migrateJustfile(text, "justfile").text).toBe(
      lines(`gen := "openapi-typesafe"`, "gen:", "    {{gen + 'x'}} a.yaml -it"),
    );
  });
});

describe("migrateJustfile and shebang recipes", () => {
  it("migrateJustfile reads a shebang recipe that ends the file with no line break", () => {
    const text = "gen:\n    #!/usr/bin/env bash\n    npx openapi-typescript a.yaml -it";

    expect(migrateJustfile(text, "justfile").text).toBe(
      "gen:\n    #!/usr/bin/env bash\n    npx openapi-typesafe a.yaml --immutable",
    );
  });
});

describe("migrateJustfile and recipe lines", () => {
  it.each([
    ["a line that a backslash continues", "\n"],
    ["a CRLF line that a backslash continues", "\r\n"],
  ])("migrateJustfile reads %s as one command", (_, lineBreak) => {
    const text = ["gen:", "    npx openapi-typescript \\", "      a.yaml -it", ""].join(lineBreak);

    expect(migrateJustfile(text, "justfile").text).toBe(
      ["gen:", "    npx openapi-typesafe \\", "      a.yaml --immutable", ""].join(lineBreak),
    );
  });
});

describe("migrateJustfile and the prefixes, ends and indent of lines", () => {
  const renamedIn = (text: string) =>
    migrateJustfile(text, "justfile").text ===
    text.replace("openapi-typescript", "openapi-typesafe");

  it.each([
    ["a `-` prefix", "    -if true; then npx openapi-typescript a.yaml; fi"],
    ["an `@-` prefix", "    @-if true; then npx openapi-typescript a.yaml; fi"],
  ])("migrateJustfile reads a recipe line after %s", (_, body) => {
    expect(renamedIn(`gen:\n${body}\n`)).toBe(true);
  });

  // Just joins a line that ends in `\` itself: it drops the `\` and the line break and the
  // blanks at the start of the next line (casey/just src/recipe.rs, src/evaluator.rs).
  it.each([
    ["a word on the next line", "    npx \\\n      openapi-typescript a.yaml", "renamed"],
    ["a name cut by the join", "    npx openapi-\\\n    typescript a.yaml", "step"],
    ["a line that ends in two `\\`", "    run a\\\\\n    npx openapi-typescript a.yaml", "step"],
  ])("migrateJustfile joins %s as just does", (_, body, decision) => {
    const migrated = migrateJustfile(`gen:\n${body}\n`, "justfile");

    const found =
      migrated.changes.length > 0
        ? "renamed"
        : migrated.manualSteps.length > 0
          ? "step"
          : "nothing";
    expect(found).toBe(decision);
  });

  it.each([
    ["a line break", "a \\\n    b\n", "a b\n"],
    ["a CR LF", "a \\\r\n\t b\r\n", "a b\r\n"],
    ["two lines in a row", "a\\\n  b\\\n  c\n", "abc\n"],
  ])("justScripts gives the shell the line that a `\\` and %s join", (_, body, joined) => {
    const [script] = justScripts(body, { skipped: [], shellBodies: [], holes: [] });

    expect(script?.text).toBe(joined);
  });

  it("migrateJustfile takes the indent off a shebang body, so an indented delimiter closes", () => {
    const text = lines(
      "gen:",
      "    #!/usr/bin/env bash",
      "    cat <<EOF > notes.txt",
      "    data",
      "    EOF",
      "    npx openapi-typescript a.yaml",
    );

    expect(renamedIn(text)).toBe(true);
  });
});

describe("migrateJustfile and holes in nested text", () => {
  const RUN_ARRAY = ["$", "{A[@]}"].join("");

  // Regression guard: an array list was copied into its command line without the holes of the
  // text, so just's `{{JV}}` read as literal braces and the glued name was a silent miss.
  it.each([
    [`A=(npx openapi-typescript{{JV}} a.yaml -it); "${RUN_ARRAY}"`, "openapi-typescript{{JV}}"],
    [`A=(npx "openapi-typescript{{JV}}"@1 a.yaml); "${RUN_ARRAY}"`, '"openapi-typescript{{JV}}"@1'],
  ])("migrateJustfile reports a name glued to a hole in an array list: %s", (line, word) => {
    const text = lines('JV := "x"', "gen:", "    #!/usr/bin/env bash", `    ${line}`);

    expect(migrateJustfile(text, "justfile").manualSteps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", location: "justfile:4", word }),
    ]);
  });
});

describe("fileMigrationFor and justfiles", () => {
  it("fileMigrationFor migrates each justfile name with the justfile migration", () => {
    const text = lines(`gen := "openapi-typescript"`, "gen:", "    {{gen}} a.yaml -it");
    const expected = lines(`gen := "openapi-typesafe"`, "gen:", "    {{gen}} a.yaml --immutable");

    for (const name of ["justfile", "Justfile", "tools/.justfile"]) {
      const migrate = fileMigrationFor(name);

      expect(migrate?.(text, name, context).text).toBe(expected);
    }
  });
});
