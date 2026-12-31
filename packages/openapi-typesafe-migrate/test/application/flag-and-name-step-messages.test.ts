import { describe, expect, it } from "vitest";
import { manualStepMessage } from "../../src/application/manual-step-messages.js";
import { migrateMakefile } from "../../src/domain/makefile-migration.js";
import type { ManualStep } from "../../src/domain/migration-findings.js";
import type { FlagRefusal } from "../../src/domain/refused-flag-step.js";

/**
 * The full text of each variant of the steps about old flags and kept old names: a removed
 * option, an old flag left in a text, a split flag, the words a caller passes (a just call, an
 * image run, open callers), build arguments, values from outside a Makefile, a value reader,
 * and why an old name was kept (a caller, a reader, a PATH change, a blocking word).
 */

const LEFT_NAME =
  "the migration removes that package, and the tool did not rename it here (it does not read " +
  "this file, or could not read the name as a command): where this runs it, change it to " +
  "openapi-typesafe and rename its old flags";
const RENAME_UNSEEN = "where one of them is an old flag (such as -it), rename it to its new name";
const BUILD_ARGUMENTS =
  "(build arguments) were migrated with their defaults; a build that sets them (docker build " +
  "--build-arg, Compose build.args) runs its own values with the migrated text, so check each " +
  "such value: where it names openapi-typescript, rename it to openapi-typesafe";
const OUTSIDE_VALUES =
  "(on make's command line, in MAKEFLAGS or in the environment with -e), so the tool kept the " +
  "generator flags that follow those values in that file: where such a value runs the " +
  "generator, rename them there";
const READ_BY =
  "runs a program that gets this value in its environment, and the tool cannot see how it uses " +
  "it, so a value renamed alone could break or mix that use: migrate the value and its use " +
  "together";
const KEPT_FLAGS =
  "the flags after it were kept with it, so the old program gets no new flag: with the name, " +
  "rename";
const UNSEEN =
  "may hold old flags that the tool cannot see, so the new generator could get one: rename " +
  "the name together with the old flags it holds";

const REFUSED = "openapi-typescript 7 took it, openapi-typesafe stops with an error at it";
const refused = (flag: string, reason: FlagRefusal): ManualStep => ({
  kind: "refused-flag",
  location: "gen.sh:1",
  flag,
  reason,
});

const FLAG_STEPS: readonly (readonly [string, ManualStep, string])[] = [
  [
    "a removed option replaced by redocly.yaml headers",
    {
      kind: "removed-option",
      location: "gen.sh:1",
      option: "--auth",
      replacement: "redocly-headers",
    },
    "gen.sh:1: --auth is an option of openapi-typescript 6 that openapi-typesafe does not have; " +
      "the new generator ignores it, reads a word after it as a schema, and stops at a second " +
      "schema: set the request headers of a remote schema in " +
      "redocly.yaml (resolve.http.headers) and remove the option",
  ],
  [
    "a removed option that nothing replaces",
    { kind: "removed-option", location: "gen.sh:2", option: "--http-method", replacement: "none" },
    "gen.sh:2: --http-method is an option of openapi-typescript 6 that openapi-typesafe does " +
      "not have; the new generator ignores it, reads a word after it as a schema, and stops at a " +
      "second schema: nothing replaces it; remove the option",
  ],
  [
    "the value of an option the new generator does not know",
    {
      kind: "extra-schema",
      location: "gen.sh:1",
      word: ".prettierrc",
      reason: { kind: "value-of-unknown-option", option: "--prettier-config" },
    },
    "gen.sh:1: .prettierrc was the value of --prettier-config, an option that openapi-typesafe " +
      "does not have; openapi-typesafe reads it as a schema, so the command fails: remove " +
      "--prettier-config and .prettierrc",
  ],
  [
    "the only schema, after an option the new generator does not know",
    {
      kind: "extra-schema",
      location: "gen.sh:1",
      word: "a.yaml",
      reason: { kind: "schema-after-unknown-option", option: "--silent" },
    },
    "gen.sh:1: a.yaml was the value of --silent, an option that openapi-typesafe does not have; " +
      "openapi-typesafe reads it as the schema: where it is the schema, remove only --silent, " +
      "else remove both",
  ],
  [
    "a boolean flag with a value",
    refused("--enum=1", { kind: "boolean-value", option: "--enum" }),
    `gen.sh:1: --enum=1: ${REFUSED}; a boolean flag takes no value, or =true or =false, and ` +
      "openapi-typescript 7 read any other value as false: write --enum=false to keep the types, " +
      "or --enum to turn it on",
  ],
  [
    "a negated flag with a value",
    refused("--no-enum=true", { kind: "negated-with-value", option: "--enum" }),
    `gen.sh:1: --no-enum=true: ${REFUSED}; a --no- form takes no value, and openapi-typescript 7 ` +
      "ignored one with a value: remove the flag to keep the types, or write --enum=false to turn it off",
  ],
  [
    "a negated flag that takes a value",
    refused("--no-output", { kind: "negated-value-flag", option: "--output" }),
    `gen.sh:1: --no-output: ${REFUSED}; --output takes a value and has no --no- form: remove the flag`,
  ],
  [
    "a letter after a flag that takes a value",
    refused("-ct", { kind: "letter-after-value-flag", option: "-c" }),
    `gen.sh:1: -ct: ${REFUSED}; -c takes a value, so no letter may stand right after it: write -c, ` +
      "a space and its value, and the other short flags apart from it",
  ],
  [
    "a file flag with no value",
    refused("-o", { kind: "empty-location", option: "-o" }),
    `gen.sh:1: -o: ${REFUSED}; -o has no value: give it a file, or remove it`,
  ],
  [
    "a check with nothing to compare",
    refused("--check", { kind: "check-without-output" }),
    `gen.sh:1: --check: ${REFUSED}; it needs the file to compare the types with: add --output ` +
      "<file>, unless the apis of redocly.yaml name their outputs",
  ],
  [
    "the value openapi-typescript 7 gave a boolean option",
    {
      kind: "extra-schema",
      location: "gen.sh:1",
      word: "type",
      reason: { kind: "value-of-boolean-option", option: "--export-type" },
    },
    "gen.sh:1: openapi-typescript 7 took type as the value of --export-type, which needs none; " +
      "openapi-typesafe reads it as a schema, so the command fails: remove type",
  ],
  [
    "a second schema",
    {
      kind: "extra-schema",
      location: "gen.sh:1",
      word: "b.yaml",
      reason: { kind: "second-schema" },
    },
    "gen.sh:1: b.yaml is a second schema, which openapi-typescript 7 ignored; openapi-typesafe " +
      "takes one, so the command fails: remove b.yaml, or list the schemas under apis in " +
      "redocly.yaml",
  ],
  [
    "an exact old flag left in a text",
    { kind: "old-flag-left", location: "notes.txt:3", flag: "--immutable-types" },
    "notes.txt:3: still names --immutable-types of openapi-typescript, which openapi-typesafe " +
      "does not read under that name; where it is passed to the generator, rename it to " +
      "--immutable",
  ],
  [
    "a camelCase spelling of an old flag",
    { kind: "old-flag-left", location: "gen.sh:4", flag: "--immutableTypes" },
    "gen.sh:4: --immutableTypes is a spelling of an old flag that openapi-typescript 7 ignored " +
      "(it acted only on the exact word; version 6 read it as the flag), and openapi-typesafe " +
      "stops with an error at it: remove it to keep the output of version 7, or write " +
      "--immutable to act as version 6 did",
  ],
  [
    "a short old flag with a value, which version 7 read as letters",
    { kind: "old-flag-left", location: "gen.sh:5", flag: "-it=true" },
    "gen.sh:5: -it=true is read by openapi-typescript 7 as short flags (-i does nothing, -t is " +
      "--export-type), and openapi-typesafe stops with an error at it: write the flags you " +
      "mean, such as --immutable",
  ],
  [
    "a flag that make joins from pieces",
    {
      kind: "split-flag",
      location: "Makefile:3",
      flag: "-it",
      pieces: [
        { text: "-i", location: "Makefile:3" },
        { text: "t", location: "Makefile:1" },
      ],
    },
    'Makefile:3: -it is an old flag of the generator, built of "-i" (Makefile:3) and "t" ' +
      "(Makefile:1), which make joins from text written in different places, so it was kept: " +
      "rename -it to --immutable",
  ],
  [
    "an image run with words the tool cannot read",
    { kind: "caller-arguments", location: "ci.sh:8", flags: [], isImageRun: true },
    "ci.sh:8: passes args the tool cannot read (or with options it does not know) to the " +
      "generator through the image's entrypoint: where they hold an old flag (such as -it), " +
      "rename it to its new name",
  ],
  [
    "an image run with old flags",
    { kind: "caller-arguments", location: "ci.sh:9", flags: ["-ap"], isImageRun: true },
    "ci.sh:9: passes these args to the generator through the image's entrypoint; the tool " +
      "keeps a run's args as written, so rename here -ap to --additional-properties",
  ],
  [
    "open callers with no edge, which are words the shell computes",
    { kind: "caller-arguments", location: "gen.sh:9", flags: [] },
    `gen.sh:9: args that the shell computes reach the generator here: ${RENAME_UNSEEN}`,
  ],
  [
    "a run whose args the tool did not read",
    { kind: "caller-arguments", location: "gen.sh:10", flags: [], edge: "unread-site" },
    "gen.sh:10: is run with args the tool did not read (quoted args, a build rule's args, the " +
      `input of xargs), and they reach the generator: ${RENAME_UNSEEN}`,
  ],
  [
    "a call the tool cannot tie to one body",
    { kind: "caller-arguments", location: "gen.sh:11", flags: [], edge: "dynamic-call" },
    "gen.sh:11: args reach the generator here from a call that the tool cannot tie to this body " +
      `(the function is defined more than once): ${RENAME_UNSEEN}`,
  ],
  // Regression guard: a caller's `--redoc=r.yaml` was told "rename --redoc=r.yaml to
  // --redoc=r.yaml"; version 7 acted only on the exact word, so the step says what it did.
  [
    "a caller's spellings of old flags that version 7 did not act on",
    {
      kind: "caller-arguments",
      location: "Makefile:3",
      flags: ["--redoc=r.yaml", "-it=true", "-it"],
      keptAt: "Makefile:1",
    },
    "Makefile:3: args from the caller reach the generator here (a script, a function, a make " +
      "call, a just recipe, an alias or an image's entrypoint passes them on), so the tool did " +
      "not rename " +
      "them: where the caller writes them, rename --redoc=r.yaml (which openapi-typescript 7 " +
      "ignored: remove it to keep the output of version 7, or write --redocly to act as " +
      "version 6 did), -it=true (which openapi-typescript 7 read as short flags: -i does " +
      "nothing, -t is --export-type; write the flags you mean, such as --immutable), -it to " +
      "--immutable (so the tool kept the generator's name with them at Makefile:1: rename " +
      "both together)",
  ],
  [
    "build arguments with no old flag",
    { kind: "build-argument", location: "Dockerfile:4", names: ["GEN", "FLAGS"], flags: [] },
    `Dockerfile:4: GEN, FLAGS ${BUILD_ARGUMENTS}`,
  ],
  [
    "build arguments whose text had old flags",
    { kind: "build-argument", location: "Dockerfile:5", names: ["FLAGS"], flags: ["-it"] },
    `Dockerfile:5: FLAGS ${BUILD_ARGUMENTS} and rename the old flags in it; where it runs ` +
      "another program, that program now gets the renamed flags, so give it its own. Renamed: " +
      "-it to --immutable",
  ],
  [
    "a place outside a Makefile that may set any variable",
    { kind: "outside-make-value", location: "ci.yml:3", makefile: "Makefile", names: [] },
    `ci.yml:3: sets values it may give any variable of Makefile ${OUTSIDE_VALUES}`,
  ],
  [
    "a place outside a Makefile that sets named variables",
    {
      kind: "outside-make-value",
      location: "ci.yml:4",
      makefile: "api/Makefile",
      names: ["GEN", "OUT"],
    },
    `ci.yml:4: sets GEN, OUT of api/Makefile ${OUTSIDE_VALUES}`,
  ],
  [
    "a program that reads a kept value from its environment",
    { kind: "value-reader", location: "gen.sh:14", variable: "G", keptAt: "gen.sh:13" },
    "gen.sh:14: gets G in its environment, which names openapi-typescript, and the tool cannot " +
      "see how this program uses it, so it kept the value: migrate the value and this use " +
      "together, at gen.sh:13",
  ],
  [
    "a variable whose kept value goes with the flags after it",
    {
      kind: "variable-not-only-generator",
      location: "gen.sh:15",
      variable: "$GEN",
      flags: ["-it"],
      keptAt: "gen.sh:2",
    },
    "gen.sh:15: $GEN may run openapi-typescript or another program (set elsewhere in the file, " +
      "in another step or outside it), so the flags after it were kept; where it runs the " +
      "generator, rename -it to --immutable (so the tool kept the name in its value at " +
      "gen.sh:2: rename both together)",
  ],
];

const NAME = "openapi-typescript";

const KEPT_NAME_STEPS: readonly (readonly [string, ManualStep, string])[] = [
  [
    "a name kept for a caller's flags, with flags kept after it",
    {
      kind: "old-name-in-command",
      location: "gen.sh:3",
      word: NAME,
      calledWith: { location: "gen.sh:5", flags: ["-it"] },
      keptFlags: ["--redoc"],
    },
    'gen.sh:3: "openapi-typescript" was kept: gen.sh:5 passes -it to it, where the tool does not ' +
      "rename them, so the new generator would get an old flag: rename the name here and the " +
      `flags there together, with -it to --immutable; ${KEPT_FLAGS} --redoc to --redocly`,
  ],
  [
    "a value kept for a program that reads it",
    { kind: "old-name-in-command", location: "gen.sh:4", word: NAME, readBy: "node gen.js" },
    `gen.sh:4: "openapi-typescript" was kept: node gen.js ${READ_BY}`,
  ],
  [
    "a value kept for a reader, with flags kept after it",
    {
      kind: "old-name-in-command",
      location: "gen.sh:5",
      word: NAME,
      readBy: "node gen.js",
      keptFlags: ["-it"],
    },
    `gen.sh:5: "openapi-typescript" was kept: node gen.js ${READ_BY}; ${KEPT_FLAGS} -it to ` +
      "--immutable",
  ],
  [
    "a name after a PATH change to a folder with a wrapper",
    { kind: "old-name-in-command", location: "gen.sh:6", word: NAME, searchPath: "wrapper" },
    'gen.sh:6: "openapi-typescript" was kept: a PATH change before it adds a project folder ' +
      "that holds a file of this name, so the shell runs that file, not the package: migrate " +
      "the file and the command together",
  ],
  [
    "a variable run after a PATH change to a folder the tool cannot read",
    {
      kind: "old-name-in-command",
      location: "gen.sh:7",
      word: NAME,
      searchPath: "open",
      pathUse: "$GEN",
    },
    'gen.sh:7: "openapi-typescript" was kept, with the flags of its uses: its variable runs as ' +
      "$GEN after a PATH change that adds a folder the tool cannot read, which may hold a file " +
      "of this name that the shell runs instead of the package: check it and migrate by hand",
  ],
  [
    "a name of an unknown program's argument, with flags kept after it",
    { kind: "old-name-in-command", location: "gen.sh:8", word: NAME, keptFlags: ["-it"] },
    'gen.sh:8: "openapi-typescript" names an old package where the tool cannot tell what runs ' +
      "it (a script name, an argument of a program it does not know), so it was kept: migrate " +
      `it by hand; ${KEPT_FLAGS} -it to --immutable`,
  ],
  [
    "a name blocked by a word that cannot be renamed",
    {
      kind: "old-name-in-command",
      location: "gen.sh:9",
      word: NAME,
      blockedBy: "$FLAGS",
      keptFlags: ["-it"],
    },
    'gen.sh:9: "openapi-typescript" was kept with its flags: $FLAGS after it cannot be renamed ' +
      "where it is written, so the new generator would get an old flag: rename the name and " +
      "the flags together, with -it to --immutable",
  ],
  [
    "a name blocked by a value the tool cannot see",
    { kind: "old-name-in-command", location: "gen.sh:10", word: NAME, blockedBy: "$FLAGS" },
    `gen.sh:10: "openapi-typescript" was kept with its flags: $FLAGS after it ${UNSEEN} (such ` +
      "as -it to --immutable)",
  ],
  [
    "a name blocked by a make value from the command line, with flags kept",
    {
      kind: "old-name-in-command",
      location: "Makefile:11",
      word: NAME,
      blockedBy: "$(FLAGS)",
      blockerValue: "make-command-line-or-environment",
      keptFlags: ["-it"],
    },
    'Makefile:11: "openapi-typescript" was kept with its flags: $(FLAGS) after it may hold old ' +
      "flags that the tool cannot see (make may take its value from its command line or the " +
      "environment), so the new generator could get one: rename the name together with the " +
      "old flags it holds, and -it to --immutable",
  ],
  [
    "a name blocked by an npm config value",
    {
      kind: "old-name-in-command",
      location: "scripts.gen",
      word: NAME,
      blockedBy: "$npm_package_config_flags",
      blockerValue: "npm-config-or-environment",
    },
    'scripts.gen: "openapi-typescript" was kept with its flags: $npm_package_config_flags after ' +
      "it may hold old flags that the tool cannot see (npm takes its value from the config of " +
      "package.json, which npm config or the environment may replace), so the new generator " +
      "could get one: rename the name together with the old flags it holds (such as -it to " +
      "--immutable)",
  ],
  [
    "a name that make joins from pieces",
    {
      kind: "old-name-in-command",
      location: "Makefile:12",
      word: NAME,
      pieces: [
        { text: "openapi-", location: "Makefile:12" },
        { text: "typescript", location: "Makefile:1" },
      ],
    },
    'Makefile:12: the word built of "openapi-" (Makefile:12) and "typescript" (Makefile:1) ' +
      "names an old package where the tool cannot tell what runs it (a script name, an " +
      "argument of a program it does not know), so it was kept: migrate it by hand",
  ],
  [
    "an old name left in a file",
    { kind: "old-name-left", location: "notes.txt:1", word: NAME },
    `notes.txt:1: still names "openapi-typescript"; ${LEFT_NAME}`,
  ],
  [
    "an old name left in a document with one more line in code",
    { kind: "old-name-left", location: "docs.html:1", word: NAME, alsoLines: [12] },
    `docs.html:1: still names "openapi-typescript" (and in code at line 12); ${LEFT_NAME}`,
  ],
  [
    "an old name left in a document with more lines in code",
    { kind: "old-name-left", location: "docs.html:2", word: NAME, alsoLines: [12, 40] },
    `docs.html:2: still names "openapi-typescript" (and in code at lines 12, 40); ${LEFT_NAME}`,
  ],
  [
    "the words of an unlisted included file",
    {
      kind: "unlisted-file-text",
      location: "local.mk:2",
      renames: [
        { from: NAME, to: "openapi-typesafe" },
        { from: "-it", to: "--immutable" },
      ],
    },
    "local.mk:2: a Makefile includes this file and runs the generator with words of it, but " +
      "the project does not list it (git ignores it), so the tool did not edit it: rename " +
      "openapi-typescript to openapi-typesafe, -it to --immutable",
  ],
  [
    "a pinned old package run by its program",
    { kind: "pinned-package", location: "scripts.gen", name: NAME, program: NAME },
    "scripts.gen names a pinned openapi-typescript@<version> and runs its program " +
      "openapi-typescript: no version of the new package matches the pinned one, so the tool " +
      "renamed neither; change both together, the package to openapi-typesafe@<version> and " +
      "the program to openapi-typesafe",
  ],
  [
    "a removal of an old package",
    { kind: "removed-package-kept", location: "scripts.clean", name: NAME },
    "scripts.clean removes openapi-typescript, kept as it is: the migration takes it out of " +
      "the manifests, and pnpm and yarn fail on removing a package that is not there: delete " +
      "the command, or keep it for an install the tool does not see",
  ],
  [
    "a path to the old CLI run with old flags in code",
    { kind: "cli-path-kept", line: 4, specifier: "openapi-typescript/bin/cli.js", flags: ["-it"] },
    'line 4: "openapi-typescript/bin/cli.js" runs the generator with words that hold old flags, ' +
      "so it was kept: the new generator would get them; rename the path and the flags " +
      "together: -it to --immutable",
  ],
  [
    "a renamed CLI path run with words the code computes",
    { kind: "cli-path-open-words", line: 5, specifier: "openapi-typesafe/bin/cli.js" },
    'line 5: "openapi-typesafe/bin/cli.js" runs the generator with words the code computes: ' +
      "where one of them is an old flag (such as -it), rename it to its new name",
  ],
];

describe("manualStepMessage of flag steps", () => {
  it.each(FLAG_STEPS)("manualStepMessage words %s", (_, step, message) => {
    expect(manualStepMessage(step)).toBe(message);
  });
});

describe("manualStepMessage of kept names", () => {
  it.each(KEPT_NAME_STEPS)("manualStepMessage words %s", (_, step, message) => {
    expect(manualStepMessage(step)).toBe(message);
  });

  it("manualStepMessage tells a make call's --redoc=r.yaml what version 7 did with it", () => {
    const makefile =
      "run = npx openapi-typescript a.yaml $(1)\ngen:\n\t$(call run,--redoc=r.yaml)\n";

    const { manualSteps } = migrateMakefile(makefile, "Makefile");

    expect(manualSteps.map(manualStepMessage)).toContain(
      'Makefile:1: "openapi-typescript" was kept: Makefile:3 passes --redoc=r.yaml to it, where ' +
        "the tool does not rename them, so the new generator would get an old flag: rename the " +
        "name here and the flags there together, with --redoc=r.yaml (which openapi-typescript " +
        "7 ignored: remove it to keep the output of version 7, or write --redocly to act as " +
        "version 6 did)",
    );
  });
});
