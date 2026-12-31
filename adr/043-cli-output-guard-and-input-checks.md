# ADR-043: The CLI output guard and input checks of the rc.3 hunt

- Status: Accepted
- Date: 2026-11-08

## Context

The hunt on `main` after 1.0.0-rc.3 found these problems in the CLI and the Node API:

| Finding | What happened |
| --- | --- |
| G1, G2 | `CLI_OUTPUT_DUPLICATE` missed `gen/Types.ts` and `gen/types.ts`, or a path through a symlinked directory, when the files did not exist yet: on the first run one API overwrote the other |
| G3 | `-o newdir/` wrote a file named `newdir` and exited with `0` |
| G4 | `-o https://…` and an `https:` `x-openapi-ts.output` exited with `70` and a stack trace |
| G5 | An API without a string `root` exited with `70`, and no other API was generated |
| G6 | `file:a.yaml` became `/a.yaml`, so the output guard compared the output with a file the run did not read |
| G11 | The output guard knew the root schemas only: `-o models.yaml` replaced a `$ref`'d schema file, and an output named `redocly.yaml` replaced the config |
| G12 | IR callback results such as `{}`, `42` or `""` crashed the printer without a code or printed `a?: ;`; `fix: "all"` gave a `TypeError` |
| G13 | `root-types: "true"` was ignored without a word; an unknown fix of an API did not name the API |
| G14 | Text on stdin that is only a YAML string got advice for the Node API |
| #42 | Without `--output`, the CLI silenced the generator, so every warning was lost; debug lines went to stdout, into the types |
| #43 | `silent: true` still printed `Can't resolve $ref` |

## Decision

1. **File identity.** Two paths are one file when their keys are equal: the real path of the
   nearest existing ancestor (links resolved, letter case as stored) followed by the segments that
   do not exist yet. Those segments compare in the letter case rules of the file system that will
   hold them, which the CLI asks the file system: an entry of the directory is looked up in the
   other case. It is not assumed from the OS, since macOS and Windows volumes can be
   case-sensitive and Linux mounts can ignore case. With nothing to look up, names are taken as
   case-sensitive. Unicode normalization (APFS ignores it) is not compared.
2. **An output must be a file.** A URL of another scheme, a `file:` URL without a local path, a
   path that ends with a separator and an existing directory fail with the new usage error
   `CLI_OUTPUT_INVALID` (exit code `2`) before anything is generated. With several APIs only that
   API fails. The file adapter names a location without a local path by its URL, so its own errors
   stay typed.
3. **Relative `file:` URLs** resolve against the working directory, or against `redocly.yaml` for
   an API, as in openapi-typescript (`new URL(location, base)`).
4. **The guard covers every local file the run reads that a user writes**: the schema, every local
   file a `$ref` loads, and the Redocly config file. The schema loader reports the local files it
   read with the bundled document (`LoadedSchema.localFiles`, an internal port). The roots and the
   config are checked before generating; the `$ref`'d files after the documents are read and
   before anything is written. With several APIs, every API is generated first and written after,
   so no output replaces a file another API still reads, and no output may be a file any API
   read. Files the Redocly config loads by itself (a lint ignore file, configs that `extends`
   names, plugins) are not checked: the docs name the checked files exactly.
5. **API entries fail one by one.** An API without a string `root`, an `x-openapi-ts` that is no
   map, an `output` that is no text and a known setting of the wrong type fail that API with
   `CLI_CONFIG_INVALID`, naming the API and the key as written; an unknown fix of an API fails
   with `OPTION_FIX_UNKNOWN`, naming the API. The other APIs are generated. A wrong type fails
   instead of warning: ignoring it generates other types than the config asks for.
6. **Diagnostics go to stderr.** The CLI no longer passes `silent` when the types go to stdout,
   and the terminal logger writes debug lines to stderr too. `silent: true` in the Node API hides
   warnings and the problem lines of a failing document, which the rejected `SCHEMA_INVALID` lists
   in `details.problems`; deprecations and `DEBUG` lines still show. The CLI's logger is never
   silent.
7. **IR callback results are checked** against the IR the printer writes as TypeScript: every
   node kind and its fields, no cycle, a non-empty union, a block comment without `*/`. A bad
   result fails with `CALLBACK_RESULT_UNREADABLE`, as the legacy callbacks do. Type text is printed
   as written and not parsed, because parsing needs the `typescript` package that IR callbacks
   exist to avoid; only blank text fails. A `fix` option that is no list fails with
   `OPTION_FIX_UNKNOWN` instead of being read as a list.
8. **stdin advice.** The loader marks text that came from a stream (`details.received:
   "stream"`), and the CLI tells its users to pass the path as an argument.

`CLI_OUTPUT_INVALID` is a new code, which a minor release may add (ADR-034, decision 2).

## Alternatives

| Option | Pros | Cons |
| --- | --- | --- |
| Letter case from `process.platform` | no file-system query | wrong on case-sensitive APFS and NTFS directories and on case-insensitive Linux mounts |
| Leave non-file outputs to the writer (before) | no new code | exit code `70`, which the docs reserve for bugs |
| Check the `$ref`'d files after writing | no change to the write order | the file is gone before the check runs |
| Parse IR type text with TypeScript when it is installed | catches `"string \|"` | output and errors would depend on whether an optional package is installed |
| Warn about a wrong-typed setting | the run goes on | the output silently differs from what the config asks for |

## Consequences

- With several APIs, the outputs are written after every API is generated, in the order of the
  config, and the generated texts are held in memory until then.
- `silent: true` users no longer see the problem lines on stderr; they read
  `error.details.problems` as before.
- The deprecated `debug()` export writes to stderr, as the docs already said.

## Amendment (2026-11-09): the file system decides output identity; `.` and `..` name directories

The round-2 hunt found two APIs that still overwrote each other on the first run, although their
outputs were one file on disk: `café.ts` written in NFC and in NFD on APFS, `straße.ts` and
`STRASSE.ts` (full case folding), `_/Types.ts` and `_/types.ts` in an empty directory whose name
has no letters (nothing to probe the letter case rules with), and `link/x.ts` next to
`missingdir/x.ts` with `link -> missingdir`. And `-o newdir/.`, `-o a/b/..` and
`output: ./gen/.` wrote a file named like the directory, with exit code `0`.

Decision 1 now reads:

1. **File identity is the file system's own.** Names can prove that two paths are one file, never
   that they are two: no rule on names can follow every file system's normalization and case
   folding. So the name key above stays as an early check, before anything is generated, and
   resolves a link to a missing file or directory by its target (`readlink`, at most 40 hops,
   the Linux limit), and the decision is made at write time: with several APIs, every output is
   claimed before the first byte is written. A claim opens the file for appending, which creates
   it empty when it is missing (through a link too) and never truncates it; the device and file
   number of the open file are its identity, or its real path on a file system without file
   numbers. APIs whose claimed files have one identity all fail with `CLI_OUTPUT_DUPLICATE`, and
   their claims are released: a file and directories a claim created are removed, a directory
   that holds another file since stays, an existing file keeps its content. A failed write
   releases its claim too. `--check` claims nothing: it writes nothing, and every output it
   compares must exist, so its file number already decides. The claim is the `FileClaims` port,
   with an in-memory fake in tests.

Decision 2 adds: a path whose last segment is `.` or `..`, checked as written before resolving
drops it, and a `file:` URL whose parsed path ends with `/` (the URL parser drops `.`, `..` and
`%2E`) name a directory and fail with `CLI_OUTPUT_INVALID`, as a trailing separator does.

| Option | Pros | Cons |
| --- | --- | --- |
| Normalize names (NFC, Unicode case folding) in the key | no file is created early | still a guess: each file system folds and normalizes in its own way, and HFS+ uses NFD |
| Create each output exclusively (`wx`) | a collision is an `EEXIST` | fails for an existing output and for a link to a missing file, which the CLI must write through |
| Claim, then compare file numbers (chosen) | the file system decides; exact for links, case and normalization | outputs exist, empty, for a moment before the types are written |

Consequences: with several APIs, missing outputs exist as empty files between the claim and the
write, which is the same run; a run that fails on a duplicate leaves no new file or directory.
Review trigger: a file system on which two open files of different paths share a device and file
number (then the claim would see a duplicate that is none).

## Amendment (2026-11-09): reference names are checked

Decision 7 checked every IR field except the `name` of a `reference`, which only had to be
non-blank, so `{ kind: "reference", name: "a b" }` from an IR callback printed invalid
TypeScript. A reference name must now be a type name as TypeScript reads one: identifiers (the
property name rules) joined by `.`, optionally after `typeof ` (the generator writes
`typeof Status` and `Status.active`); anything else fails with `CALLBACK_RESULT_UNREADABLE`. The
generator itself wrote one name with type arguments in it, `FlattenedDeepRequired<components>`;
it is now a reference with a type argument, which prints the same text.

## Amendment (2026-11-09): the recheck of claims and reference names

The recheck of the amendments above found four gaps.

- **A claim through a link to a missing directory failed.** `mkdir` with `recursive: true` fails
  on the link itself. A trailing separator makes it follow the link on macOS only; Linux and
  Windows still fail. Claims and writes now follow such links themselves, as the identity key
  does, and create the real path of the target: `link/x.ts` with `link -> missing` creates
  `missing`. The directories they created are then real paths, which a failed run removes.
- **A failed claim kept the directories it created**, and so did a failed single-output write
  (a file name too long for the file system). Both now remove them, deepest first, as a released
  claim does. A directory that was removed since needs no removal, and its new parents are still
  removed; any other failure to remove one fails the run with `OUTPUT_WRITE_FAILED`. Windows
  reports a file put in place of the directory as missing too (ENOENT), so a path that still
  exists is never taken as removed.
- **Reference names that are TypeScript keywords passed.** `keyof`, `typeof`, `readonly`,
  `unique`, `infer` and `new` start a type operator where a type is expected, and `import`,
  `let`, `yield` and the strict-mode reserved words cannot start a type name. The first name of a
  reference is checked against these lists, which were found by compiling `typeof <name>` and
  `<name>` with TypeScript 5.4 and 6.0 over every reserved word and contextual keyword; a name
  after a `.` may be any identifier.
- **An index signature's parameter type of `{}` printed a syntax error** (TS1268). The parameter
  type must now be `string`, `number`, a reference, raw type text, or a union of these.

A rest element whose type is not an array (TS2574) still prints: it is a type error, as a
reference to a missing name is, and decision 7 checks only what can print as TypeScript syntax.

## Amendment (2026-11-09): the third recheck of output paths and index signatures

- **A relative link inside a linked directory was read from the wrong place.** With `a -> real/sub`
  and `real/sub/link -> ../missing`, the identity key and the creation path read `a/link` as
  `missing`, while the system reads `real/missing`, so the write failed with ENOENT. A relative link
  target is now read from the real directory of the link.
- **A recursive `mkdir` that failed part of the way kept the directories above the failing one**
  (`new1/<a name too long>/types.ts` kept `new1`). The directories that exist after the failure
  are removed again, as after a failed write.
- **The index signature check refused types that TypeScript takes.** TS1268 and TS1337 are
  decided by the resolved type, not by syntax: `K["a"]` and a tagged primitive (`string & {}`)
  are valid, and a reference can fail as well. The check now refuses only what can never be a
  parameter type (an object, an array, a tuple, a literal, `readonly`, other keywords) and passes
  an indexed access and an intersection with one valid part; TypeScript checks the rest.

## Amendment (2026-11-09): intersections are reduced as TypeScript reduces them

The third recheck passed an intersection with one valid part. That let through intersections that
TypeScript reduces to something else: `string & "a"` is the literal `"a"` (TS1337), and
`string & number` is `never` (TS1268). The check now reduces the type as TypeScript does, over
atoms: `string`, `number`, and a tag (an object type, as in `string & {}`). A union joins the
atoms of its members; an intersection spreads over unions and keeps the atoms both sides share,
where a tag keeps the other side. The type is a valid parameter type when it reduces to at least
one atom and to no bare tag; a name, an indexed access or type text in it leaves the decision to
TypeScript, as before.

## Amendment (2026-11-10): arguments as written, locations, `--check` and per-stream colors

1. **A flag that takes a value has no `--no-` form.** yargs-parser reads `--no-output` as
   `output: false`, which the CLI used as the text `false` (a file named `false`, a local root
   `<cwd>/false`). The `--no-` form of `--output`, `--redocly`, `--fix`, `--local-ref-root`,
   `--remote-ref-hosts` and their aliases fails with `CLI_FLAG_INVALID`, as a boolean flag with
   another value does. Reading it as "unset" was rejected: the flag is unset when it is left out,
   and `--no-redocly` meaning "no config" would be a new feature.
2. **One schema argument.** A second positional argument fails with the new `CLI_INPUT_EXTRA`
   (exit code 2): an unquoted glob that the shell expanded generated its first file and passed,
   and `CLI_GLOB_UNSUPPORTED` never saw the `*`. A notice was rejected: the run would still
   generate only one of the schemas the user named.
3. **An unknown flag takes no value.** yargs-parser gives an undeclared flag the next argument,
   so `--alphabetise api.yaml` read stdin. Unknown flags, as written, are declared boolean before
   parsing; `--flag=value` still parses, and the notice names the flag as before. Positional
   arguments are not coerced to numbers (`1.10`, `0x10`).
4. **What a URL is.** A location is a URL when it starts with a scheme the generator reads
   (`http:`, `https:`, `file:`), or with any scheme and `//`. Any other text before a colon is part
   of a file name (`-o out:v2.ts`), as the docs promised ("a path is never read as a URL").
5. **`--check` compares lines.** Both texts are compared with LF line ends, so an output that Git
   checked out with CRLF (`core.autocrlf`) is up to date when its lines are.
6. **Colors per stream.** The logger writes to stderr and decides its colors by stderr; the CLI's
   own lines, and the exported `c`, follow stdout.
7. **An API's output errors name the API.** With several APIs, every failure of an API's output
   (`CLI_OUTPUT_*`, `OUTPUT_*`) is an `ApiFailure`, so the line starts with `API <name>:`, and
   `CLI_OUTPUT_DUPLICATE` no longer names the API a second time inside the message.


## Amendment (2026-11-11): redirected names, `file:` URLs, flag spellings and the `c` type

1. **A redirected document keeps its requested URL as its name.** The lint ignore file lists
   problems by the URL `redocly lint` requested, so naming the document by its final URL dropped
   its entries. Only the base of its relative `$ref`s is the final URL (RFC 3986, section
   5.1.3); ADR-033 is amended. Accepting both URLs as keys was rejected: Redocly never writes the
   final one, and two names for one document would also show two names in its problems.
2. **A `file:` URL that names no local path is checked once.** `file://specs/a.yaml` (a host,
   where `file:specs/a.yaml` was meant) and `file:///a%2Fb` name no path, and Node.js throws on
   every file operation with them. One check (`isLocalFileUrl`) serves the `cwd` and
   `localRefRoot` options, `--local-ref-root`, `local-ref-root` in `redocly.yaml` and the output
   guard. A local root that names no path fails before loading (`OPTION_INVALID`,
   `CLI_FLAG_INVALID`, `CLI_CONFIG_INVALID`), as `cwd` does. The output guard compares only
   locations that are local files: a schema or `root` with such a URL is no file an output can
   be, and fails where it is read (`SCHEMA_LOAD_FAILED`, as in the Node API), for its API alone;
   such an output fails with `CLI_OUTPUT_INVALID`, also for its API alone. Failing the schema
   with a CLI code was rejected: the Node API reports the same source as `SCHEMA_LOAD_FAILED`.
3. **A long flag is known only in the spellings yargs-parser is told about.** Those are the
   kebab-case and camelCase names, with or without `--no-`. Kebab-casing the written name first
   made `--Enum`, `--root_types` and `--enum-Values` known, so they took the schema as a value,
   and the notice named another flag. Declaring such a flag boolean is not enough: yargs-parser
   also turns `--enum-Values` into `enumValues`, which set the option. Unknown long flags are
   therefore removed from the arguments before parsing (with their `=value`), and the notice
   names each unknown flag as written. Unknown letters of a short group are still declared
   boolean, since a group can hold known letters too.
4. **The exported `c` is typed by a namespace import.** Its declaration was
   `import colors from 'ansi-colors'`, a default import of a CommonJS module, which is TS1259
   with `module: commonjs` and no `esModuleInterop` (a fifth error beyond the documented four).
   The type is now the return type of `create()` from a namespace import, which is the instance
   type in every module setting. The namespace type itself was rejected: in an ES module the
   namespace of a CommonJS module has a `default` member that the instance has not. The
   declaration test checks such a project with TypeScript 5.4; TypeScript 6 deprecates and 7
   removes its node10 resolution.

## Amendment (2026-11-12): URL text is a URL, flag spellings with `--no-`, redirect duplicates

1. **A source that is URL text is resolved into that URL once, before the load.** A string,
   `Buffer` or stream (CLI stdin) that holds only text starting with `file://`, `http://` or
   `https://` was parsed as a URL late, inside the parser, while the root's name, the redirect
   rule of ADR-017 and the output guard asked whether the source was a `URL` object. So the same
   URL as text threw a `TypeError` for a `file:` URL that names no local path, failed its
   redirects with `SCHEMA_REF_FORBIDDEN`, and let `-o` overwrite the schema it read from stdin.
   The loader now reads a stream or buffer and turns URL text into a `URL` first; every later
   step sees one resolved source (a URL, document text with its origin, or an object), so text
   and a `URL` take one code path. Patching each check for text as well was rejected: a fourth
   check would miss it again.
2. **A `--no-` flag and a removed flag are matched in the spellings yargs-parser reads.** As in
   item 3 of the previous amendment, only the kebab-case and camelCase names, with or without
   `--no-`, name a flag. Kebab-casing the written name made `--no-Output` and `--no-O` a value
   flag (`CLI_FLAG_INVALID`) and `--Immutable-Types` a removed flag (`CLI_FLAG_REMOVED`), while
   `--no-Enum` was unknown. They are now unknown flags with a notice. "Either form" of a removed
   flag in docs/cli.md meant with or without a value; it now says so, and other spellings are
   unknown, as yargs-parser would not have read them as that flag in openapi-typescript either.
3. **A document reached through a redirect and through its final URL stays two documents.** When
   `/latest` redirects to `/pet.yaml` and another `$ref` names `/pet.yaml` itself, the bundle has
   two equal components (`latest-pet` and `pet`); the types are correct. Merging them by final URL
   was rejected: the document is named by the URL it was requested by (item 1 of the previous
   amendment), and here it was requested by two, so a merge must drop one name. Its problems
   would then name one URL only, and the lint ignore entries `redocly lint` writes for the other
   would no longer apply; `redocly lint` itself also reads two documents.

## Amendment (2026-11-12): one rule for location text

1. **Text is a location by the rule of the schema argument.** Item 1 of the previous amendment
   took URL text by its own pattern (`file://`, `http://`, `https://`), while the CLI argument
   used `hasUrlScheme` (item 4 of the 2026-11-10 amendment). So `file:api.yaml` loaded as the
   argument but was a YAML string on stdin. Text of a string, `Buffer`, stream or stdin is now a
   location when, trimmed, it is one word that `hasUrlScheme` accepts (`locationInText`), and it
   resolves against `cwd` as the argument resolves against the working directory
   (`parseUrlLocation`), both in `domain/location-text.ts`. The one-word condition keeps YAML
   documents: a YAML key needs whitespace after its colon (`http://host/a: b`), so do a comment
   and a second line, and one word is at most a lone string or a key without a value, which is no
   OpenAPI document. The old pattern also took such a document for a URL.
2. **A location on stdin that does not parse fails as the argument does.** The loader reports it
   with `SCHEMA_SOURCE_INVALID` (the Node API has no CLI codes), and `details.text` holds the
   location, redacted. The CLI reports that error for stdin as `CLI_LOCATION_INVALID`, as it
   gives stdin its own advice for a YAML string (item 8). Reading stdin in the CLI to resolve it
   there was rejected: the stream would then be read in two places, and its text would lose the
   stream origin that names it in parse errors.

## Amendment (2026-11-13): empty locations, relative `file:` URLs without a local base, option types

1. **An empty location is a usage error.** An empty schema argument (`openapi-typesafe "$SPEC"`
   with `SPEC` unset) read stdin, since one check asked whether the argument was truthy and
   another whether it was set; so stdin skipped the mapping of item 2 of the previous amendment and
   the output line named a blank source. It now fails with `CLI_LOCATION_INVALID` while the
   arguments are parsed, and every later step asks only whether the argument is set. An empty
   `--output` or `--redocly` (`-o "$OUT"`, `--output=`, a trailing `-o`) fails with
   `CLI_FLAG_INVALID`, as `--no-output` does: read as unset, it wrote the types to stdout or looked
   for another `redocly.yaml`. The list flags `--fix` and `--remote-ref-hosts` may be empty (an
   empty host list allows no host), and `--local-ref-root` without a value stays the working
   directory, as documented. Reading an empty location as unset was rejected: the user named a
   location, and the run would silently do something else.
2. **A relative `file:` URL needs a `file:` base.** The URL parser ignores a base of another
   scheme for a `file:` URL, so `openapiTS("file:api.yaml", { cwd: "https://host/specs/" })` read
   `/api.yaml` from the file system root, and `localRefRoot: "file:specs/"` with such a cwd limited
   `$ref`s to `/specs/`. `parseUrlLocation` now returns why a location has no URL: it does not
   parse, or it is a relative `file:` URL and the base is no `file:` URL. A URL is relative when
   it parses to two URLs against two file bases, which asks the URL parser itself instead of
   copying its rules into a pattern. The schema text then fails with `SCHEMA_SOURCE_INVALID`
   (`details.reason: "relative-file"`), as text that does not parse does, and `localRefRoot` with
   `OPTION_INVALID`, as a relative path does (ADR-023). `OPTION_INVALID` for `cwd` was rejected for
   the schema: that `cwd` is valid for every other source, and the relative text is what names no
   file. The CLI resolves against local directories only, so it never meets this case.
3. **A location in `redocly.yaml` that does not parse fails its API by name.** A `root` that is
   no valid URL failed with a bare `CLI_LOCATION_INVALID`; it is now an `ApiFailure`, as the
   other failures of an API are. A `local-ref-root` that does not parse first failed as its
   other bad values do, with `CLI_CONFIG_INVALID`. That decision is reversed: it now fails with
   `CLI_LOCATION_INVALID`, which names the API and the key as written, so one rule holds for
   every location input, `--local-ref-root` and an API's `output` included (ADR-033); its other
   bad values keep `CLI_CONFIG_INVALID`. A location flag that does not parse (`--redocly`,
   `--local-ref-root`, `-o`, also an API's `output`) fails with `CLI_LOCATION_INVALID` and names
   the flag (`--local-ref-root http://***@[::1/x is not a valid URL`), from one place,
   `unparsedLocationError` in cli-output.ts, so one rule holds for all: a URL that does not parse
   is `CLI_LOCATION_INVALID`, as the schema argument and a `root` are, and a URL that parses but
   names no fit location fails with the flag's own code (`CLI_FLAG_INVALID`, or
   `CLI_OUTPUT_INVALID` for an output, which names what an output must be). rc.16 failed an
   unparsable `--local-ref-root` with `CLI_FLAG_INVALID` and an unparsable `-o` with
   `CLI_OUTPUT_INVALID`, so one fault had three codes.
4. **The Node API checks the types of its options.** A boolean option, a callback, `inject` and
   `redocly` of another type fail with `OPTION_INVALID` before anything runs, as `cwd`,
   `localRefRoot`, `remoteRefHosts` and `fix` already did. A raw Redocly config object or a
   number as `inject` failed with a plain `TypeError` deep in the run, and `enum: "false"` turned
   enums on. A Redocly config is recognized by the parts the loader reads (`resolve.http`,
   `styleguide.extendTypes`), not by `instanceof`, since the user's copy of
   `@redocly/openapi-core` has its own class. `version` stays unchecked: no code reads it.
   Zod was not added for this: the checks are a few type tests with the existing error helper.

## Amendment (2026-11-13, second): relative `file:` URLs by the URL standard, option shapes

1. **A relative `file:` URL is told by the URL standard's rule.** Asking the parser with two file
   bases one level deep missed `file:../api.yaml` and `file:..`: `..` climbed out of both bases,
   so the two URLs were equal and the location was taken as absolute; with an `http:` cwd it read
   `/api.yaml`, and `localRefRoot: "file:../specs/"` limited `$ref`s to `/specs/`. Deeper bases
   only move the limit. The check now follows the "file state" of the URL standard: after
   `file:` (any letter case), with tabs and newlines removed as the parser removes them, a slash
   or a backslash starts a path from the root, and a leading Windows drive (`C:` or `c|`, then the
   end, a slash, a backslash, `?` or `#`) replaces the base path, so `file:C:/specs/api.yaml` is
   `file:///C:/specs/api.yaml` against any base without a host. Any other text (`file:a`,
   `file:../a`, `file:..`, `file:?q`, `file:`) keeps the base path and is relative. The rule was
   compared with Node's parser on every mix of these parts.
2. **A `fix` option that is no list is a type error.** `fix: null` was read as no fixes, while
   `null` fails every other option; `fix: "all"` failed with `OPTION_FIX_UNKNOWN`, the code for an
   unknown name. Both now fail with `OPTION_INVALID` (`details.option: "fix"`), as a value of the
   wrong type does for every option; `OPTION_FIX_UNKNOWN` is left for unknown names in a list.
   This replaces the last sentence of item 7 of the decision. In `redocly.yaml`, a `fix` of the
   wrong type stays `CLI_CONFIG_INVALID`.
3. **Options that are no object fail with `OPTION_INVALID`.** `openapiTS(source, "x")`, `true`,
   `null` or a list failed with a plain `TypeError` from the option check. `undefined` stays no
   options, as the signature says; `null` is a value of another type, as the docs say for every
   option. The error has no `details.option`, since no single option is wrong.
4. **A Redocly config must have what the loader calls.** A config from `@redocly/openapi-core`
   1.0 to 1.25 has `resolve.http` and `styleguide.extendTypes`, but its styleguide names
   `getRulesForSpecVersion` `getRulesForOasVersion`, so lint and bundle failed with a plain
   `TypeError`. The check now asks for every styleguide method the loader's openapi-core calls
   (`extendTypes`, `getRulesForSpecVersion`, `addProblemToIgnore`) and names a config with the old
   method as one from before 1.26; the docs give 1.26 as the minimum. Calling the old name for an
   old config was rejected: the bundled openapi-core calls the config, not this package.
5. **An `output` in `redocly.yaml` is missing only when its key is.** `output: ""`, `0` or
   `false` reported a missing key (`CLI_CONFIG_OUTPUT_MISSING`). A value that is no text now
   fails with `CLI_CONFIG_INVALID`, as documented, and empty text fails the same way ("not
   empty"), as an empty `--output` fails with `CLI_FLAG_INVALID`: the config has its own code for
   a wrong value, and read as unset an empty value would name no file.

## Amendment (2026-11-14): URLs the generator cannot read, local roots that are files

1. **A schema that is a URL of another scheme fails before it is read.** Redocly takes only
   `http://` and `https://` for URLs and reads any other name as a path relative to
   `process.cwd()`. So `openapi-typesafe s3://bucket/a.yaml -o s3:/bucket/a.yaml` read
   `./s3:/bucket/a.yaml` and then overwrote it with exit code `0`, as did a `root: s3://…` and the
   Node API with such a `URL` or string; the output guard missed the root, since the loader listed
   only absolute paths as local files. The loader now fails a source URL whose scheme is not
   `file:`, `http:` or `https:` with `SCHEMA_SOURCE_INVALID` (`details.reason:
   "unsupported-scheme"`), once the source is resolved, so a `URL`, text and stdin take one path;
   the CLI keeps the code, as for a `file:` URL that names no local path (item 2 of the
   2026-11-11 amendment). The loader also lists every document that is no http(s) URL as a local
   file, resolved against the working directory as `fs` reads it, so no root Redocly reads from
   disk can escape the guard. A CLI code for the argument was rejected for the same reason as
   then: the Node API reports the same source with this code.
2. **A `$ref` is a URL by the same rule.** In a local document, a `$ref` with a scheme the
   generator does not read and `//` (`s3://bucket/pet.yaml`, `ftp://…`) was read from
   `<folder>/s3:/bucket/pet.yaml`, and `file:///specs/pet.yaml` from `<folder>/file:/specs/…`. A
   `file:` URL now names its file, resolved against the document (RFC 3986), so it is checked
   against the local root as any path is; any other URL, and a `file:` URL that names no local
   path, is refused with `SCHEMA_REF_FORBIDDEN` (`reason: "unsupported-url"`). Text without `//`
   before a colon stays a file name (`out:v2.yaml`, `C:/specs/pet.yaml`, `urn:x`), as for every
   location (item 4 of the 2026-11-10 amendment). In a remote document every `$ref` that is no
   http(s) URL stays refused as `local-ref-from-remote`. Refusing `file:` URLs too was rejected:
   they are valid references to local files, and the docs already name them so.
3. **Locations in `redocly.yaml` resolve against its folder.** They resolved against the config
   file's URL, so a `file:` URL with an empty path (`local-ref-root: "file:"`, `file:?x`) named
   `redocly.yaml` itself, and every local `$ref` was then refused as outside that root. Paths and
   other relative URLs name the same files against the folder; only these now name the folder,
   as `""` and `file:.` did, and as `--local-ref-root file:` names the working directory.
4. **A local `$ref` root must not be a file.** `--local-ref-root spec.yaml` and `localRefRoot`
   with a file were accepted and refused every local `$ref`, also one next to the schema. A root
   that is an existing file now fails before anything loads: `CLI_FLAG_INVALID`,
   `CLI_CONFIG_INVALID` naming the API and the key, or `OPTION_INVALID` (`details.option:
   "localRefRoot"`). The Node API asks a `FileCheck` port of its run (`GeneratorPorts.files`), as
   the CLI asks its own. A root that does not exist yet stays valid: no `$ref` can load a file
   from it, and the refusal then names the root. Reading a file root as its folder was rejected:
   the flag names a directory, and a silent change of meaning would hide the mistake.

## Amendment (2026-11-15): file roots by their path, `http(s)` `$ref`s by the URL standard

1. **A local `$ref` root is checked by its resolved path, and its parents too.** The check of item
   4 of the previous amendment asked the file system about the URL as written, so a root written
   with a trailing slash (`--local-ref-root file:api.yaml/`, `localRefRoot: new URL("api.yaml/",
   base)`, `local-ref-root: "file:../specs/api.yaml/"`) passed: `stat` of `api.yaml/` fails with
   "not a directory", which read as "no file", and every local `$ref` was refused again. The path
   forms passed the check only because `path.resolve` drops the slash. One check now serves the
   flag, `redocly.yaml` and the Node API (`fileRootKindOf`): it resolves the path first, and fails
   a root with a file at it or at one of its parent folders (`api.yaml/specs/`), since no
   directory can be there either; the Node API names the two as `a file` and `a path below a
   file`. It asks the `FileCheck` port for each folder, not for a "not a directory" error code,
   which Windows does not report for a trailing backslash. A root that does not exist yet stays
   valid.
2. **An `http:` or `https:` `$ref` is resolved by the URL standard.** The rule that tells a URL
   from a path (`urlSchemeOf`) already counted `http:host/pet.yaml` as a URL, but Redocly takes
   only `http://` and `https://` for URLs, so it read that `$ref` from
   `<folder>/http:host/pet.yaml`, while the same text as the schema argument was fetched. The
   resolver now resolves every `$ref` with one of these schemes, in any letter case and with or
   without `//`, against its document with `new URL()` (`remoteRefUrl`), as the schema argument
   resolves against the working directory, so it is fetched and limited by `--remote-ref-hosts`
   like any remote `$ref`. This replaces the lowercasing of `HTTP://`. A `$ref` that does not
   parse fails with the URL parser's error, as it did. Other text before a colon stays a file name
   (`a:b.yaml`, `ab:c.yaml`, `C:/x`). Keeping the old reading was rejected: the docs give one rule
   for every location, and a file named `http:…` is far less likely than a URL written without
   `//`. The URL is the parser's normal form (`HTTPS://Host/x` is `https://host/x`), which is also
   the document's name in messages.
3. **`--redocly` reads `file:` URLs as other path flags do.** `--redocly file:redocly.yaml` was
   looked up as a path named `file:redocly.yaml` and failed with `CLI_CONFIG_NOT_FOUND`, while the
   docs say `file:` URLs work wherever a path does. A location written as a URL now resolves by
   the rule of every CLI location and is found by its path; a URL that names no local file, or
   that does not parse, fails with `CLI_CONFIG_NOT_FOUND`, as before (changed by the amendment of
   2026-11-23). Correcting the docs instead was rejected: every other location flag accepts
   `file:` URLs.

## Amendment (2026-11-15, second): `$ref` URLs keep Redocly's name

1. **Only the `$ref`s Redocly misreads are resolved by the URL standard.** Item 2 of the previous
   amendment resolved every `http:` and `https:` `$ref` with `new URL()`, also those that start
   with `http://` or `https://`, so a document's name was the parser's normal form. Redocly keeps
   such a `$ref` as written (`isAbsoluteUrl` is `startsWith("http://") || startsWith("https://")`,
   and `resolveExternalRef` returns it unchanged) and names the document, its cache entry and the
   lint ignore file entries by that text. So `http://LOCALHOST:8080/bad.yaml`, `x/../bad.yaml`,
   `my bad.yaml` or a port with a leading zero no longer matched the entries that
   `redocly lint --generate-ignore-file` writes, and ignored problems failed the run with
   `SCHEMA_INVALID`. The rule now follows Redocly's own test: `remoteRefUrl` resolves a `$ref`
   only when its scheme is `http:` or `https:` and it does not start with `http://` or
   `https://` (another letter case, or no `//`); Redocly would read it as a file below the
   document's folder, so no ignore entry of `redocly lint` can name it, and its name stays the
   normal form. Every other `$ref` gets Redocly's name. In a remote document Redocly resolves
   relative `$ref`s with `new URL()` already, so both rules give the same URL there. The host
   limit, the local root check and `local-ref-from-remote` parse the name as before.
2. **The same document written two ways is two documents, as in `redocly lint`.**
   `http://LocalHost/pet.yaml` and `http://localhost/pet.yaml` are linted, counted against the
   remote document limit and listed in the ignore file once each, as for a redirect (item 3 of the 2026-11-12
   amendment); the bundle still makes one component of them, since Redocly's bundler reuses a
   component with the same name and the same content. Naming both by their normal form was
   rejected: the ignore file would then match neither, and messages would name a URL that
   `redocly lint` does not show.
3. **A `$ref`'s name is hidden as one URL.** A name as written may hold a space or a quote
   (`http://host/my pet.yaml?key=…`), which end a URL for the redaction of free text, so the query
   after them showed in messages. Where the loader puts a document's name in a message (a
   problem's `in <document>`, a refusal, the `details.source`, `details.ref` and `details.base`)
   it hides the secrets of the name as a whole (`redactLocationSecrets`), and Redocly's load
   errors (`Failed to load <ref>: 404`) have the known name replaced by its hidden form.

## Amendment (2026-11-16): names are locations, at the source of each message

1. **Every message hides a document's name as one location, where the message is made.** Item 3
   of the previous amendment covered the places the loader named a document itself, but other
   messages took the name from elsewhere: the YAML parser writes its `filename` into its message
   (`… in "http://host/my pet.yaml?key=se cret" (2:4)`), Redocly copies that into its problem,
   and the problem only got the redaction of free text, which ends a URL at the space; the
   parse error of a URL root added the name as written, and a malformed `$ref` and an unsupported
   key named their document as it is. A document's name is a location, so each place that puts
   one into a message now hides its secrets as one URL (`redactLocationSecrets`) where it makes
   the text: the parser gets the hidden name as its `filename`, a root's parse error carries a
   `source` with the hidden name, the time limit and redirect limit messages name the hidden
   URL, and a malformed `$ref` hides the `$ref` and its document in the message and in
   `details.refs`, as an unsupported key does in `details.keys`. The redaction of free text
   stays on every message and logged line as the last guard. Pattern-matching names out of
   finished text was rejected: a space or a quote cannot be told from the end of the URL there.
2. **The CLI names every location it prints by the same rule.** The line for a written file hid
   the query of its source by the free-text rule (`?*** cret`). It and every other CLI line that
   names a location the user wrote (an output in `CLI_OUTPUT_INVALID`, `CLI_OUTPUT_IS_INPUT`,
   `CLI_OUTPUT_DUPLICATE` and `OUTPUT_STALE`, the schema or `root` an output would overwrite,
   `--redocly`, `--local-ref-root`, the ignored `--output` and extra schema arguments) now hide
   it as one location; a path has no secret and stays as written.
3. **A URL root gets Redocly's name, as `$ref` URLs do.** The root was named by `url.href`, so a
   root that `redocly lint` names as written (`root: "http://host/my root.yaml"`, or
   `http://LOCALHOST/x/../root.yaml` as the argument) did not match the entries of its lint
   ignore file, and ignored problems failed the run with `SCHEMA_INVALID`. One function now
   names both (`redoclyUrlName`): the text as written when it starts with `http://` or
   `https://`, else the URL standard's normal form. The CLI passes the schema argument and each
   API's `root` as written to the loader with the `URL` (`SchemaLoadRequest.writtenSource`), and
   a string source that is a location is its own text. A `URL` given to the Node API has no text,
   so it keeps `url.href`. The redirects of the root are matched against that name, so they stay
   free of `--remote-ref-hosts`. Passing the text as a string source was rejected: a string with
   a space is a document, not a location.

## Amendment (2026-11-23): `--redocly` URLs that name no config

Item 3 of the amendment of 2026-11-15 kept `CLI_CONFIG_NOT_FOUND` for a `--redocly` URL that
names no local file or does not parse. "Not found" hid that the location was read as a URL, and
`C://specs/redocly.yaml`, a Windows path with a doubled slash, is such a URL (ADR-033). A
`--redocly` URL that names no local file (`https://…`, `c://…`) now fails with
`CLI_FLAG_INVALID` and says it is a URL that names no local file; one that does not parse fails
with `CLI_LOCATION_INVALID` (`--redocly http://[::1/x is not a valid URL`). Both name the flag,
as `--local-ref-root` does, hide the location's secrets, and add the drive hint for a one-letter
scheme. A path that names no file still fails with `CLI_CONFIG_NOT_FOUND`. Keeping one code for
all was rejected: a script can not tell a missing file from a location that can never name one.

## Amendment (2026-12-30): a backslash separates folders on every system

A path was resolved by the rules of the system the CLI runs on (item 4 of the amendment of
2026-11-10), so on macOS and Linux `.\specs\api.yaml` was the name of one file. openapi-typescript
7.13.0 resolved the schema, `root` and `output` with `new URL(path, base)`, which reads a backslash
as `/`. A `redocly.yaml` written on Windows therefore worked in its Linux CI job, and here it
failed with `SCHEMA_LOAD_FAILED`, or wrote a file named `.\gen\api.ts` next to `redocly.yaml` and
exited with `0`.

Decision: `filePathOf` (next to `hasUrlScheme`, the other half of the rule for location text) reads
a backslash of a path as `/`, on every system, for each location the user writes: the schema
argument, `root`, `-o`, `output`, `--local-ref-root`, `local-ref-root` and `--redocly` (which 7.13.0
read by the rules of the system; one rule for all is easier to know). `-o gen\` is a directory
like `-o gen/`. The output guards compare the resolved files, so two spellings of one file are one
file. Messages show the text as written.

- A path the system gives (the config file Redocly found, the working directory) is taken as it is
  (`fileUrlOf`): a folder may have a backslash in its name on macOS and Linux.
- A file with a backslash in its name is named by its URL (`file:a%5Cb.yaml`). Asking the file
  system first which of the two exists was rejected: an output does not exist yet, and one text
  would name different files on different days.
- The `cwd` and `localRefRoot` options of the Node API are paths of the program that calls it, and
  `$ref`s are URI references; both keep their rules.

## Amendment (2026-12-30, second): short flags are read before yargs-parser

Item 4 of the amendment of 2026-11-11 told yargs-parser about the unknown letters of a group of
short flags, and left the rest of the group to it. yargs-parser guesses where a value starts:

| Written | Was read as |
| --- | --- |
| `-oo.ts` | `-o` without a value, then `-o .ts`: a file named `.ts`, exit code `0` |
| `-o./gen/a.ts`, `-o.ts` | the key `o.ts` of an object, with the next argument (the schema) as its value: a file named `[object Object]` |
| `-o/abs/a.ts` | the right path, with notices about the unknown flags `-a`, `-b` and `-s` |
| `-xt=yes`, `-t5` | `-t` set to false |
| `-é a.yaml` | the flag `é` with the schema as its value |

Decision:

1. **A group is written out as single flags first** (`withSingleShortFlags`): each letter is a flag,
   and the text from the first character that is no letter is the value of the flag before it. Then
   each check and yargs-parser see single flags only, and the checks for long flags hold for short
   ones (`-xt=yes` fails as `-t=yes` does).
2. **`-o` and `-c` refuse a letter right after them** with `CLI_FLAG_INVALID`. Reading the rest as
   the value, as POSIX tools do, was rejected: `-output=api.ts`, a long flag with one dash, would
   write a file named `utput=api.ts`.
3. **A short alias may have two dashes** (`--o out.ts`, `--c`, `--t`, `--no-t`), as yargs-parser
   reads it and openapi-typescript accepted it. Here `--o=out.ts` was an unknown flag: the types
   went to stdout, and the exit code was `0`. The checks of the values and of `--no-` count
   these spellings.

## Amendment (2026-12-30, third): the extra input names the unknown flag before it

An unknown flag takes no value (item 4 of the amendment of 2026-11-11), so a script that passed
`--prettier-config x api.yaml` to openapi-typescript 7.13.0, which took `x` as the value, fails with
`CLI_INPUT_EXTRA`. The rule stays: with a value, a misspelled `--alphabetise api.yaml` takes the
schema. But the message explained a glob that the shell expands, and the notice about the unknown
flag comes only after the arguments are read, so nothing named the cause. When a word stands right
after an unknown flag, the message now names the flag and the word and says what to do
(`extra-inputs.ts`); otherwise it explains the glob, as before.
