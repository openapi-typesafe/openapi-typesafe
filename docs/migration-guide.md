---
title: Migration guide
description: Move a project from openapi-typescript, openapi-fetch and openapi-react-query to openapi-typesafe
---

# Migrating from openapi-typescript

openapi-typesafe is a drop-in successor. A project on these packages moves by changing names:

| Before                                         | After                          |
| :--------------------------------------------- | :----------------------------- |
| `openapi-typescript` 7.x (package and command) | `openapi-typesafe`             |
| `openapi-fetch` 0.x                            | `openapi-typesafe-fetch`       |
| `openapi-react-query`                          | `openapi-typesafe-react-query` |
| `openapi-typescript-helpers`                   | `openapi-typesafe-helpers`     |

All openapi-typesafe packages have one version number. The generated types are the same (except for the [changes below](#what-is-different)), the CLI flags are the same, and `redocly.yaml` keeps its `x-openapi-ts` settings, which [now all apply](#settings-of-an-api-in-redocly-yaml).

One thing on the command line is stricter: openapi-typesafe takes one schema and stops with an error at a second one, and an option it does not know takes no value. openapi-typescript 7 took the word after such an option as its value (`--prettier-config .prettierrc`), and also the word after a boolean option of several words (`--export-type type`), and it ignored a second schema. Remove these words. The migration tool lists the commands that have them. It does not see such a word where a script passes it on from its caller (`"$@"`, `$1`) or where a variable from outside the project holds it: there the command stops with an error that names the word.

Coming from openapi-typescript **6.x**? Follow the [upstream guide to 7.x](https://openapi-ts.dev/migration-guide) first, then this one.

Coming from openapi-fetch **older than 0.17** or openapi-react-query **older than 0.5.4**? Upgrade them upstream first (`openapi-fetch@0.17`, `openapi-react-query@0.5.4`), run your type check and tests, then follow this guide. openapi-typesafe-fetch continues openapi-fetch 0.17 and openapi-typesafe-react-query continues openapi-react-query 0.5.4, so the changes before those versions are upstream's and are listed in the [openapi-fetch changelog](https://github.com/openapi-ts/openapi-typescript/blob/main/packages/openapi-fetch/CHANGELOG.md) and the [openapi-react-query changelog](https://github.com/openapi-ts/openapi-typescript/blob/main/packages/openapi-react-query/CHANGELOG.md). For example, openapi-fetch 0.14 dropped the minified build (`dist/index.min.js`), and openapi-react-query 0.5.4 needs `@tanstack/react-query` 5.80 or newer. The `openapi-react-query@1.0.0` on npm is older than 0.5.1; upgrade it to 0.5.4 too.

The migration tool also moves older versions, and lists them in its report.

## 1. Run the migration tool

In the project root, with a clean git tree:

```bash
npx openapi-typesafe-migrate          # report what would change
npx openapi-typesafe-migrate --write  # change the files
```

It renames the packages in every `package.json` and `package.yaml` (`npm:` aliases and `peerDependenciesMeta` too), in pnpm, Yarn and bun catalogs and in Deno import maps, editing only those names and versions, the module specifiers in your sources, and the `openapi-typescript` command in `package.json` scripts, shell scripts, CI files, Makefiles (and the files they include, read with the includer's values), justfiles, Dockerfiles, husky hooks, Nx targets and Deno tasks. It reads each command word by word, so it also writes the new spelling of [CLI flags that openapi-typescript renamed](#renamed-cli-flags) in that command only (`docker run -it` keeps its flag), as well as in a Dockerfile `CMD` or a Compose or Kubernetes `command` / `args` that a generator entrypoint gets or that runs after an init entrypoint such as `["tini", "--"]`, and the new package names in install commands such as `npm i openapi-fetch`. A legacy [`transform` callback](#legacy-callbacks) that only returns `ts.factory` types becomes type text with `irCallbacks: true`, and the constants and imports that only built the old types are removed.

It reads the files git lists, so files that `.gitignore` ignores (build output, for example) stay as they are. Submodules and nested repositories are read with their own `.gitignore`.

Whatever it cannot change safely, it lists with the file and line: version specs such as `latest`, `overrides`, a package listed under both its old and new name, renamed peer dependencies, `npx openapi-typescript@<version>` and other pinned versions in commands, old flags after a program that is decided when the job runs (a variable set by a GitHub Actions expression or by a Makefile `?=`, a make function) or that a variable holds, a make function call that names an old package (`$(firstword …)`), a Kubernetes `env` item that names one, a container whose program another Compose file or the image sets (a Compose override file or `extends` file, `args` alone), an exec-form list item that holds a whole command line, a line of a file that several Makefiles include and read with different values, deep imports, strings that equal a package name outside an import (an object key or a bundler option, for example), strings that run `openapi-typescript` (`execSync("…")`), code in another language that names an old package (a CI step with `shell: python`, a justfile recipe with a `#!/usr/bin/env python3` line, `python3 -c '…'`), [swr-openapi](#swr-openapi), and callbacks it cannot rewrite. Every finding also goes to a log file whose path it prints. If the tool hits a bug of its own in one file, it lists that file under “Skipped”, still reports the changes of the other files, writes nothing (renames that belong together would be half done) and exits with `1`. See the [tool’s README](https://github.com/openapi-typesafe/openapi-typesafe/tree/main/packages/openapi-typesafe-migrate) for details.

Prefer to do it by hand? Rename the packages in the table above in `package.json`, imports and scripts; nothing else is required.

## 2. Install and regenerate once

```bash
npm install            # or pnpm install, yarn, bun install
npm run generate       # your script that runs openapi-typesafe
```

With Yarn 4 and `enableImmutableInstalls` (on by default in CI), this first install must change the lockfile: run `yarn install --no-immutable` once and commit `yarn.lock`.

Read the diff of the regenerated files once, then commit them. A passing type check is not enough here: a type that got wider, such as an optional property or `unknown`, still compiles almost everywhere. If your repository ignores the generated files, keep a copy of the old ones before you regenerate, and compare the two.

Unless your `redocly.yaml` has [settings of an API](#settings-of-an-api-in-redocly-yaml), your schemas have [enums with `additionalProperties`](#enums-with-additionalproperties) or one of the [output fixes](#output-fixes) applies, the only changes are the comments that name the generator, first the header line. Look up anything else in [What is different](#what-is-different):

```diff
 /**
- * This file was auto-generated by openapi-typescript.
+ * This file was auto-generated by openapi-typesafe.
  * Do not make direct changes to the file.
  */
```

A schema with a `discriminator` also gets the generator's name in the comment of each added
discriminator property: `@description discriminator enum property added by openapi-typesafe`.

If you check generated files in CI with `--check`, it fails until this commit lands, because the files on disk still carry the old header.

The run may print warnings that openapi-typescript did not print, while the types stay the same.
Each one ends with a code, such as `PATH_TEMPLATES_IDENTICAL` for paths that differ only in their
parameter names, or `LINT_PROBLEM` with the rule `operation-operationId-unique` for a repeated
`operationId`. A warning does not change the output or the exit code; the
[list of warnings](./cli.md#warnings) says what each one means.

## 3. Type check and test

Run your type check and tests. For the generator and the client, nothing else changes, with the exceptions below.

## What is different

### Node.js

openapi-typesafe needs Node.js **22.12** or newer (the client and helpers: Node.js 22). The CommonJS build loads ESM-only dependencies with `require()`, which Node.js supports without a flag from 22.12.

### No TypeScript dependency

The generator does not need the `typescript` package. It prints types itself, so it runs next to TypeScript 7 (see [TypeScript 7](/typescript-7)). `typescript` is an optional peer dependency, loaded only by the legacy callbacks below. Its range is `>=5.4.0`, the TypeScript versions openapi-typesafe supports; openapi-typescript said `^5.x`. On TypeScript 5.0 to 5.3, npm reports a peer conflict (`ERESOLVE`): upgrade TypeScript to 5.4 or newer.

### Node API returns IR

`openapiTS()` returns the declarations as IR objects (`IrDeclaration[]`), not TypeScript compiler nodes. `astToString(await openapiTS(…))` works unchanged and prints the same text. Code that inspected or edited the returned `ts.Node`s must use the IR objects instead. The helpers (`tsUnion`, `NULL`, `STRING`, …) and the exported transformers return IR too; they still accept TypeScript nodes as input. See [Node.js API](/node).

### Legacy callbacks

`transform`, `postTransform` and `transformProperty` that work with TypeScript nodes keep working in 1.x, with a deprecation warning, as long as a TypeScript JavaScript API can be loaded: `typescript` 6 or earlier, or `@typescript/typescript6` in a TypeScript 7 project. Move them to [IR callbacks](/node#ir-callbacks) (`irCallbacks: true`), which return IR or plain type text such as `"Date | null"`. The TypeScript-node forms are removed in 2.0.

### Callbacks receive nodes of a copy

When you pass an object to `openapiTS()`, it is no longer changed: the generator works on a copy. `transform`, `postTransform` and `transformProperty` receive nodes of that copy, so a comparison by identity with a schema of your object (`schemaObject === document.components.schemas.Pet`) is false now. Compare `options.path` (`#/components/schemas/Pet`) or a field of the schema instead.

### swr-openapi

[swr-openapi](https://github.com/htunnicliff/swr-openapi) 5 has `openapi-fetch` (0.15 or newer) as a peer dependency and takes its client type from it. Alias `openapi-fetch` to `openapi-typesafe-fetch` with `overrides` or `resolutions`, as [Libraries built on openapi-fetch](/fetch/#libraries-built-on-openapi-fetch) shows; without the alias, passing it the `openapi-typesafe-fetch` client fails with TS2345. The tool's report reminds you of this when it finds swr-openapi, until the alias is in place (in that `package.json` or in the overrides of the workspace above it).

### openapi-typesafe-helpers is not installed with the client

openapi-fetch and openapi-react-query depend on `openapi-typescript-helpers`, so code could import it without listing it. The client declares the helper types itself and the hooks name them through it, so nothing installs `openapi-typesafe-helpers` for you, and such an import fails with TS2307 (`Cannot find module 'openapi-typesafe-helpers'`). Add `openapi-typesafe-helpers` to the dependencies, or import the types from `openapi-typesafe-fetch/helpers`. The tool's report names each such import.

### Renamed CLI flags

As in openapi-typescript 7, the old spellings fail with an error that names the new one: `--immutable-types` and `-it` (use `--immutable`), `--support-array-length` (`--array-length`), `--redoc` (`--redocly`) and `-ap` (`--additional-properties`).

### CLI exit codes and errors

Failures now exit with a documented code: `1` stale output with `--check` (as before), `2` usage or configuration, `3` input document, `4` output files, `70` unexpected error. Before, every failure exited with `1`. See [exit codes](/cli#exit-codes). `--check` without `--output` (and without `apis` in `redocly.yaml`) now fails with `2` and `CLI_CHECK_OUTPUT_MISSING`; before, it printed the types and passed without checking anything. Without a schema, with nothing piped into stdin (stdin is a terminal) and without `apis` in `redocly.yaml`, the CLI now fails with `2` and `CLI_INPUT_MISSING`; before, it waited for input with no prompt, which looked like a hang. An `--output` (or `x-openapi-ts.output`) that is a file the CLI reads (the schema, a local file one of its `$ref`s loads, or `redocly.yaml`) now fails with `2` and `CLI_OUTPUT_IS_INPUT` and writes nothing; before, the types replaced that file. APIs in `redocly.yaml` with the same `x-openapi-ts.output` now all fail with `2` and `CLI_OUTPUT_DUPLICATE`; before, the API that finished last silently won. An output that is a directory (`-o gen/`) or a URL that is no local file now fails with `2` and `CLI_OUTPUT_INVALID` before anything is generated; before, it failed with a stack trace. An unknown flag takes no value, so that a misspelled flag never takes the schema path: `--prettier-config x api.yaml` now fails with `2` and `CLI_INPUT_EXTRA`, since `x` counts as a second schema argument; before, `x` was the value of the unknown flag. Remove flags that the CLI does not have together with their values.

Without `--output`, the types still go to stdout, and warnings now go to stderr; before, they were not printed at all. Debug lines (`DEBUG=openapi-ts:*`) go to stderr too; before, they went to stdout, into the types.

OpenAPI 3.2 documents get types for `query` and `additionalOperations` operations, `itemSchema` (an `itemContent` map next to `content`), `in: querystring` parameters and `components.mediaTypes`; openapi-typescript leaves them out. `HttpMethod` from `openapi-typesafe-helpers` includes `"query"`, and the fetch client has `QUERY()`. A `Record<HttpMethod, …>` you write yourself needs a `query` entry. The path-based client no longer offers `PARAMETERS()`, which was typed but always failed. The types of these 3.2 additions are experimental in 1.x and may change in a minor release. See [OpenAPI 3.2 support](/introduction#openapi-3-2-support).

Command lines that openapi-typescript misread without a word now fail with `2`:

- a second schema argument, often an unquoted `*.yaml` that the shell expanded (only the first schema was generated);
- a boolean flag with a value other than `true` or `false` (`--enum=1` turned the flag off);
- a path joined to `-o` when it starts with a letter (`-oapi.ts`): the types went to stdout and no file was written. Write `-o api.ts` or `-o=api.ts`;
- an empty `--output` or schema argument, such as `-o "$OUT"` with `OUT` unset;
- `--no-output`, which counted as no `--output`: the types went to stdout;
- a Windows path with a doubled slash (`C://specs/api.yaml`), which is read as a URL: exit code `2` for an output, `3` for a schema. Write `C:/specs/api.yaml`;
- a removed flag in another spelling (`--immutableTypes`, `--redoc=…`), which was ignored.

A setting of the wrong type under `x-openapi-ts` in `redocly.yaml`, such as `root-types: "true"` (a text, not a boolean), fails that API with `2` and `CLI_CONFIG_INVALID`; openapi-typescript ignored it. Write `root-types: true`. An unknown CLI flag, such as `--silent`, gets a notice and changes nothing; openapi-typescript passed it on without a word.

An option of the wrong type in the Node API rejects with `OPTION_INVALID`; `enum: "false"`, a text, turned enums on.

Errors thrown by the Node API are `OpenAPITypesafeError`s with a stable `code` (see [errors](/node#errors)). The messages are unchanged. A file system error is kept as `cause`: check `error.cause.code` instead of `error.code === "ENOENT"`. With `silent: true`, the Node API no longer prints the problem lines of a document that fails (such as `Can't resolve $ref`); the error lists them in `details.problems`.

A document that repeats a large `example`, `default`, `description`, `const` or `enum` value, or a schema's list of `examples`, through `$ref`s or YAML aliases fails with `SCHEMA_TOO_DEEP` when all copies together have more than 1,000,000 nodes (keys and values) and more than 100 times the nodes that the document stores. openapi-typescript wrote every copy into the comments: one `example` file of 187 kB in 150 operations gave 85 MB of types. Put such an example under `examples` of the media type, which the types leave out.

### Settings of an API in `redocly.yaml`

openapi-typescript 7.13.0 read only `output` from the `x-openapi-ts` of an API and ignored every
other setting without a word. openapi-typesafe applies them all
([openapi-typescript#2646](https://github.com/openapi-ts/openapi-typescript/pull/2646), merged
upstream after 7.13.0). So look through your `redocly.yaml` before you regenerate: with
`enum: true` in it, an enum that was a union of strings becomes a TypeScript `enum`, and with
`default-non-nullable: false` a property with a default becomes optional. Remove a setting whose
effect you do not want.

The `rules` and `decorators` of one API (under `apis.<name>`) apply too, as `redocly lint <name>`
and `redocly bundle <name>` apply them; 7.13.0 used only those of the root. A decorator such as
`remove-x-internal: on` takes the paths it removes out of the types, and a rule with the severity
`error` that the document breaks stops that API with exit code `3`.

### Enums with `additionalProperties`

`additionalProperties` next to an `enum` says whether other values are accepted. openapi-typescript
7.13.0 dropped the listed values as soon as the keyword was there:

| Schema | openapi-typescript 7.13.0 | openapi-typesafe |
| :-- | :-- | :-- |
| `type: string`, `enum: [active, inactive]`, `additionalProperties: true` | `string` | `("active" \| "inactive") \| (string & {})` |
| the same with `additionalProperties: false` | `string` | `"active" \| "inactive"` |
| `type: integer`, `enum: [1, 2]`, `additionalProperties: false` | `number` | `1 \| 2` |

With `true`, the type accepts the same strings as before, and editors suggest the values. With
`false`, the type is narrower: code that assigns any `string` or `number` no longer compiles, and
such a value was never valid. This change was merged upstream after 7.13.0 was published
([openapi-typescript#2415](https://github.com/openapi-ts/openapi-typescript/pull/2415)) and is on
by default.

### Discriminator mappings to escaped keys

A discriminator `mapping` to a schema whose key needs a JSON Pointer escape (`a~b` written
`#/components/schemas/a~0b`, `c/d` written `c~1d`), or a `$ref` from another file back to such a
schema (`./openapi.yaml#/components/schemas/a~0b`), no longer adds a copy of that schema under the
escaped name. openapi-typescript 7.13 wrote both `"a~b"` and `"a~0b"`; only `"a~b"` is left, so
write `components["schemas"]["a~b"]` where you used `components["schemas"]["a~0b"]`.

### Where relative `$ref`s resolve

In the Node API and on stdin, relative `$ref`s of a source that has no address of its own (a string,
an object, a buffer or a stream) resolve in `cwd`. openapi-typescript 7.13.0 resolved them in the
parent folder of `cwd`, so with files of the same name in both folders the types can change: pass
the `cwd` that the `$ref`s are written for.

### Remote documents

Relative `$ref`s of a remote document that redirects resolve from the URL it was redirected to, not
from the one you asked for. If they relied on the first address, write them as full URLs.

A remote document whose URL has a `/` in its query (`pet.yaml?ref=feature/new`) is named after its
file: `components["schemas"]["pet"]`, was `["new"]`. Rename such keys where you use them.

### Headers for remote documents

Headers from `resolve.http.headers` in `redocly.yaml` go over plain HTTP only to this machine
(`localhost`, `127.0.0.0/8`, `::1`) or when the pattern starts with `http://`. A header for a plain
HTTP server on another machine needs its pattern written as `http://api.internal:8080/**`. Each
redirect is matched again: a URL that no pattern matches gets none of the headers, also when the
first URL got them.

### Output fixes

Where openapi-typescript’s output did not compile, was unsafe or had wrong types, it changes:

- `--enum` and `--enum-values` output that did not compile now does.
- `--exclude-deprecated`: a schema that extends another by `allOf` and lists a deprecated property of it in `required` no longer requires that property, which the option leaves out. Most such output did not compile.
- `--root-types` with `--enum`: a root type alias that had the same name as an enum gets a suffix (`ClusterState_2`).
- `--root-types`: a root type alias that had the same name as a helper type of the file (a schema named `WithRequired` with `--root-types-no-schema-prefix`) gets the same suffix (`WithRequired_2`).
- `--root-types`: an alias that had the name of `ApiPaths` (with `--make-paths-enum`), a root interface, a `--read-write-markers` type or a type declared in `inject` gets the same suffix (`ApiPaths_2`); that output did not compile (TS2567, TS2300).
- `--enum`: an enum that had the name of a global type the output refers to gets a number. With `--binary-as-blob`, a schema enum named `Blob` took the place of the global `Blob`, so every `format: binary` field silently got the enum's type; it is now `Blob_2`, and the fields are `Blob` again. An enum named `Record`, `Omit` or `Partial` did not compile; it is now `Record_2`. The same holds for the name of a helper type and of `ApiPaths`. An enum keeps its name where the output does not use the global (`Blob` without `--binary-as-blob`).
- `--enum`: two schemas whose enum names came out the same (`status` and `Status`, `my-status` and `myStatus`) were merged into one enum, which compiled, but each schema then accepted the values of the other. The later schema's enum now gets a number (`Status_2`), so the type of that schema changes. If you import such an enum, check its name after you regenerate. The requests of one schema location (a property and an inline `allOf` item of it) still share one enum, declared once with the values of all of them; a request that lists fewer values is typed by its members (`IssueState.open` where the enum also has `closed`), so it no longer accepts the values only the other lists. The elements of one `prefixItems` tuple are typed at the tuple's location, so they were merged the same way; an element whose values differ from an earlier element's now gets a number too (`[Pair, Pair_2]`, numbered by position in the tuple, and two tuples of one name one after the other in the order of the document), wherever the tuple is (a component, a property, an `items`, a union member, a parameter or a body), and elements of the same values still share one enum. A number skips every name another location asks for, so a component `Pair_2` keeps its name and the element gets `Pair_3`; the same holds for a property `sort_2` next to a tuple `sort`. The properties of tuple elements, of array `items` and of record values (`additionalProperties`, `patternProperties`, `unevaluatedProperties`) are named after the same location too (each `kind` of the elements of `Shape` is `ShapeKind`, and a `mode` of the record values of `Settings` meets the own property `mode`), so their enums were merged the same way; such an enum whose values differ now gets a number too (`ShapeKind_2`, `SettingsMode_2`), and enums of the same values there share one enum, also with the own property's enum. The items, record values, tuple elements and nested properties of a property and of an inline `allOf` item of one schema share one enum too, as the property does (`TList.a[] & TList[]`, not `TList.a[] & TList_2[]`, which was `never`). With `--dedupe-enums`, an enum is shared only between schema locations whose whole enums have the same members, so a schema that lists the values of only the property or only the `allOf` item of another schema gets its own enum (`UMode`). With several APIs in `redocly.yaml`, an enum no longer takes the name of a schema of another API: import it by its own name.
- `--enum` and `--enum-values`: a key that contains `#/` (a property `a#/b`, a path `/items/#/x`) was read as a `$ref`, so its enum was named by the text after the last `#/` (`RateB` for the property `a#/b` of `Rate`), and such a key with `%` in it threw `URIError`. The whole key now names the enum (`RateAB`); update the imports of such an enum after you regenerate.
- `--root-types` names that were not identifiers now are: `--root-types-keep-casing` writes characters such as `-` as `_` (`SchemaAddress_3`), and `--root-types-no-schema-prefix` keeps the prefix before a digit (`Schema1`) and before a name that TypeScript reserves, which only `--root-types-keep-casing` can give (`Schemavoid`, not `void`).
- `--enum`: an enum whose name, the schema's with the property's after it, has no Latin letter and no digit is named by all of it (`状態`). A property `状態` of a schema `Order` still gives `Order`. openapi-typescript failed for such a name, or, right after a name such as `Order状態`, gave only its last character (`態`). Rename the imports of such an enum.
- A property named `constructor`, `toString` or `__proto__` that is a `$ref` is written as the reference (`constructor?: components["schemas"]["Maker"]`); openapi-typescript wrote a copy of the schema there. The type is the same. With `--enum` the copy also had an enum of its own, which is gone: import the enum of the schema the `$ref` names.
- `--root-types`: a character of a schema name that TypeScript 5.4 cannot read in a name (a letter newer than its Unicode tables, or a zero-width joiner) becomes `_` in the alias. Rename the imports of such an alias.
- Names and URLs from the document are escaped where they reach code (`--root-types`, `--path-params-as-types`), so a document can no longer add code to the generated file.
- An object with `properties` next to `additionalProperties` or `patternProperties`: the index signature also takes the types of the properties it does not admit (`{ total: number } & { [key: string]: string | number }`, was `[key: string]: string`). TypeScript checks the signature against the declared keys too, so the old type took no value that has them. Reading an unknown key gives the wider type: check it before you use it.
- `const: null` is typed `null`; it was `unknown`.
- A `required` that is not a list is ignored. The text `required: id` made the property `id` required, and also every property whose name is part of the text; write `required: [id]`. With `--properties-required-by-default`, a `required:` without a value counts as no `required`, so the option makes the properties of that schema required.
- A `$ref` to a property of another schema has the type of that property's schema. It had the value that a `discriminator` gives the property there (`"dog"` for a `type: string`), or what an `allOf` next to it left of it.
- `--enum`: properties of the same name in tuple elements and in record values (`additionalProperties`, `patternProperties`) that list other values get an enum of their own (`SettingsMode_2`); they were merged into the first one.
- A webhook that is a `$ref` (often to `components/pathItems`) is typed as the path item it points at (`petAdded: components["pathItems"]["PetEvent"]`); every method of it was `never`.
- The `inject` option is printed as written, so comments in it are kept.
- `--make-paths-enum`: `ApiPaths` members whose names collided (`GetUser` for both `/user` and `/user/{user_id}`) did not compile. Colliding names built from the URL now name the path parameters (`GetUserByUserId`); names that still collide, such as a repeated `operationId`, get a number (`listItems2`). Names that did not collide stay the same.
- A repeated `operationId` gave the `operations` interface two members of one name, which did not compile (TS2300). The first operation keeps the ID and each later one gets the lowest free number (`listItems2`, as in `ApiPaths`); the path items refer to it. The `LINT_PROBLEM` warning stays.
- `--enum` and `--make-paths-enum`: values whose member names come out the same after invalid characters are replaced (`reactions-+1` and `reactions--1` are both `reactions_1`) did not compile. A repeated name gets a number: `reactions_1_2` (a quoted name gets it inside the quotes). Names that did not collide stay the same.
- `--exclude-deprecated`: a deprecated schema that kept output still references (an array's `items`, a kept operation's response) was left out, so the output named a missing `components["schemas"]` key. It is kept now; a deprecated schema that only dropped parts reference is still left out.
- `--exclude-deprecated`: a `$ref` to a property it leaves out (`#/components/schemas/A/properties/old`) named a key the type no longer has; it is typed as the property's schema in place now. With `--make-paths-enum`, `ApiPaths` lists only the operations the `paths` type keeps.
- `--path-params-as-types`: a template key such as `` `/apps/${string}` `` also matches `/apps/regions` and `` `/apps/${string}/restart` ``, and that output did not compile (TS2411, TS2413) when their types do not fit the template's. When a path surely does not fit (a method or a parameter location one has and the other has not, or an operation or response schema that lacks a required property of the template's), `paths` is now an intersection type alias, ``{ … } & { [path: `/apps/${string}`]: … }``, and every path keeps its type. Output that compiled stays the same, `export interface paths` included.
- A parameter `$ref` to a parameter of another operation or path item (`#/paths/~1a/get/parameters/0`) read `paths["/a"]["get"]["parameters"]["query"]["q"]`. When every parameter of that location is optional, the location is an optional member (`query?:`), and that did not compile (TS2339); it now reads `NonNullable<paths["/a"]["get"]["parameters"]["query"]>["q"]`. A `$ref` to an OpenAPI 3.2 `in: querystring` parameter reads the `query` member it types (`paths["/a"]["get"]["parameters"]["query"]`). A location with a required parameter keeps the type it had.
- JSON Schema `$defs` (OpenAPI 3.1): a schema's `$defs` member is optional (`$defs?: { … }`), and a `$ref` into it reads `NonNullable<components["schemas"]["Foo"]["$defs"]>["bar"]`. The root `export type $defs` has one member per subschema; before, it was `Record<string, never>` and `#/$defs/<name>` refs were `never`.
- `--read-write-markers`: the `Readable` and `Writable` types written into the output keep arrays, tuples, brands, `allOf` members, optional `null`, function types and properties typed `any`, as those of `openapi-typesafe-helpers` do ([Client fixes](#client-fixes)); non-exported `ReadWrite…` helper types are written next to them. A type read through them can be narrower than before: a tuple stays a tuple.
- A schema that `allOf`s a discriminated union which lists that schema (`Cat: { allOf: [Pet] }`,
  `Pet: { oneOf: [Cat, Dog] }`) referred to itself through `Omit<Pet>` and did not compile
  (TS2502, upstream #1665). It is now typed with the keywords of `Pet` itself, without the union.
  When `Pet` inherits the discriminator through `allOf`, neither `Pet` nor its keywords get the
  value `"Pet"`, which every member would contradict.

All other output stays the same. The [compatibility report](./compatibility.md) checks this on
1,820 real-world documents with 28 option sets (50,960 cases): 99.99% of the outputs are the same
byte for byte and 100% have the same types. Its golden output is the 7.13 code at tag `fork-base`,
which already has the two upstream changes above
([settings of an API](#settings-of-an-api-in-redocly-yaml) and
[enums with `additionalProperties`](#enums-with-additionalproperties)).

### New options

These are off by default, so the output does not change until you turn one on.

- [`--binary-as-blob`](/cli#binaryasblob) (`binaryAsBlob`): raw binary strings (`format: binary`, or
  a `contentMediaType` that is not text) become `Blob` instead of `string`. It replaces the `Blob`
  `transform` recipe; the names follow openapi-typescript PR #2878.

- [`--fix`](/cli#fix) (`fix`): opt-in fixes of the output of valid schemas, by name or `all`.
  They become the default in 2.0. The first one, `allof-required`, makes the keys of an `allOf`
  member with only `required` required instead of adding `Record<string, never>`.
  `anyof-oneof-required` makes an `anyOf` or `oneOf` of `required`-only variants the parent with
  each variant's keys required, instead of `unknown`.
  `anyof-properties` intersects `anyOf` with its sibling `properties` instead of adding them to the
  union.
  `array-length-tuples` corrects the `--array-length` tuples (`minItems` to `maxItems` items,
  nested arrays, `readonly`).
  `discriminator-values` gives a schema that a discriminator `mapping` names one enum with the
  mapped values, instead of also adding its schema name, which made the property `never`.
  `root-type-numbering` (with `--root-types --root-types-no-schema-prefix`) gives each schema of one
  root name an alias: the later keeps the name, the earlier get `_2`, `_3`, instead of none.
  `unevaluated-properties` types the keys that no other keyword declares with the
  `unevaluatedProperties` schema, instead of ignoring it.
  `discriminator-values` also keeps a schema's own `mapping` when it inherits a discriminator,
  adds no second property to a member that declares its value, and with `--enum` types the value
  as a member of the owner's enum (`PetType.Cat`).
  `allof-discriminated-union` types an `allOf` `$ref` to a discriminated union as the union,
  without `Omit` or an invented value.
  `discriminator-member-required` keeps `WithRequired` next to an `allOf` `$ref` to a
  discriminator member.
  `anyof-oneof-descriptions` lists the descriptions of `anyOf` and `oneOf` members in the JSDoc.
  `dedupe-enum-names` (with `--enum --dedupe-enums`) names a shared enum by a rule that does not
  depend on the document order.
  `default-input-locations` (with `--default-non-nullable`, on by default) finds parameters and
  request bodies by the document's structure, not by the word `parameters` in a location.
  `exploded-query-objects` makes the properties of an exploded object query parameter keys of
  `query`, as they are sent.
  `nullable-enums` (with `--enum`) declares an enum that lists `null` and adds `| null` to its type.
  `path-param-type-names` (with `--path-params-as-types`) gives a path parameter named `number`,
  `string` or `boolean` its own placeholder.
  `prefix-items` makes a `prefixItems` tuple open, with the elements after `minItems` optional.
  `read-write-refs` makes a property `readonly` when the schema it references is `readOnly`.
  `ref-pointers` gives a `$ref` into another schema's keywords the type it points at also where
  an index signature made the original compile as `unknown`, and leaves out the `undefined`
  that a `$ref` to an optional property adds.
  `parameter-header-content` types a parameter or a header with `content` (a JSON query
  parameter) by the schema of its media type, instead of `string` or a map of media types.
  `ref-siblings` applies the keywords next to a `$ref` in OpenAPI 3.1 and 3.2 documents
  (`required`, `properties`), instead of dropping them; OpenAPI 3.0 keeps ignoring them.

### Libraries built on openapi-fetch

A library that imports types from `openapi-fetch`, such as swr-openapi, needs `openapi-fetch`
aliased to `openapi-typesafe-fetch` with `overrides` (npm, bun, `pnpm-workspace.yaml`) or `resolutions` (yarn). See
[Libraries built on openapi-fetch](/fetch/#libraries-built-on-openapi-fetch).

### Client fixes

- A string body with a non-JSON `Content-Type` such as `text/plain` is sent as is, not JSON-encoded. A JSON `Content-Type` is `application/json` or a `+json` type; line-based JSON formats such as `application/x-ndjson`, `application/jsonl` and `application/json-seq` send a string body as is too.
- A path parameter that makes a `.` or `..` segment is rejected before the request is sent.
- openapi-typesafe-react-query fails on every non-OK response, also one without a body. Without an error body (none, or JSON `null`) it throws a `ResponseError` (`status`, `response`). The hooks' `error` type is the error body, `ResponseError`, or TanStack Query's `DefaultError` (`Error`) for a request that got no response to read (a network, parse or middleware error, which reached `error` before too). Tell a `ResponseError` apart with the exported `isResponseError(error)`; `error instanceof Error` also matches the other errors, and narrows out the error body before you read its fields. See [Errors](/react-query/#errors).
- Middleware request ids come from a counter instead of `Math.random()`.
- A request URL that starts with `//` once the path parameters are in (an empty first parameter, with no `baseUrl` or with `"/"`) is rejected before the request is sent, since a browser sends it to another host. With a `baseUrl` that names a host the request goes there, as before.
- An error response with an empty body gives `error: undefined`, also without `Content-Length`; it gave `""`.
- An error body is parsed as JSON only when its `Content-Type` is a JSON media type (`json` or a `+json` suffix), or when there is no `Content-Type` and the body parses. Any other error body is the text: a `text/plain` `429`, `true`, `0` or `null` was a number, a boolean or `null`, and a `0` or `null` skipped `if (error)`. The `error` type says so: a non-JSON error media type is a `string` whatever its schema (a `text/plain` error with an `integer` schema is a `string`), and a media range (`*/*`, `application/*`, `text/*`) is the schema or a `string`.
- openapi-typesafe-react-query: the init in a query key has its `headers` as a plain object of the names and values they send, a `URLSearchParams`, `FormData`, `Blob` or bytes body by its content, and the `baseUrl` of the fetch client when the init has none, so two requests with different headers or bodies or two clients with different base URLs no longer share a cache entry (and one no longer got the other's data). If your server renders with another base URL than the browser uses, give both `createClient(fetchClient, { keyScope: "…" })` so the browser finds the server's data. `[method, path]` still matches every query as a prefix. Code that reads or writes an entry with a key written out (`setQueryData(["get", "/pets"], …)`) must take the key from `queryOptions(...).queryKey`, which has the `baseUrl`. The request is sent with the init of the call, and it stops when the query is cancelled even when the init has its own `signal`.
- openapi-typesafe-react-query: `useInfiniteQuery` has its own query key, `[...queryKey, "infinite"]`, so it no longer shares a cache entry with `useQuery`. `[method, path]` still matches it as a prefix; a `pageParamName` other than `"cursor"` follows it as `{ pageParamName }`. Code that reads or writes the entry with the exact key takes it from the new `infiniteQueryKey(queryKey, pageParamName?)`.
- A `Blob`, `File`, `ArrayBuffer`, typed array, `URLSearchParams`, `ReadableStream` or async iterable (a Node.js `Readable`) body is sent as is (a stream with `duplex: "half"`); before, it was JSON-encoded (to `{}`, or to the internal fields of a `Readable`).
- A nested object in an `application/x-www-form-urlencoded` body, also as an array item, throws instead of being sent as `[object Object]`; write a `bodySerializer` for the format your server reads.
- An object body with `Content-Type: multipart/form-data` is sent as `FormData` (one part per field), not as JSON, with the boundary the platform picks (a boundary set by hand in the header is dropped), and a `multipart/form-data` header without a boundary no longer breaks a `FormData` upload.
- A path that already has a query string gets `&` before `params.query`, not a second `?`.
- Query parameter names and object keys are percent-encoded like values, so data in a key cannot add a parameter, a path segment or an object member. Names keep `[ ] $ : @ ,` as written (`filter[status]`, `$filter`); object keys are encoded without exceptions.
- `defaultBodySerializer` declares the type it returns instead of `string`: a raw body as its own type, `undefined` for `undefined`, and `FormData` or `string | FormData` for an object with a multipart or an unknown `Content-Type`. An object without headers, or with headers written as a record, is still `string` unless the `Content-Type` is multipart. Code that used the result as a `string` in the other cases, or in a global `bodySerializer` (its `body` is typed `undefined`), no longer compiles: check `typeof result === "string"`.
- A `Date` parameter is sent as ISO 8601 (`toISOString()`) in every query and path style, and so is a `Date` field of a form or multipart body. Before, a `Date` on its own in the query or the path was left out (it is an object without members), one in an exploded query array or object (the default styles) threw "Deeply-nested arrays/objects aren't supported", and one in a query array or object with `explode: false` or in an `application/x-www-form-urlencoded` body was sent as `String(date)`, a local time text. Format a `Date` yourself if your server reads another format.
- A query parameter that serializes to nothing (an empty array or object, `null`) no longer leaves a stray `&` (`a=1&&b=2`), and `null` and `undefined` items and members of arrays and objects are left out too, in every style and in the path and headers (`ids=1,null` and `filter=owner,undefined` before).
- `querySerializer: { array: { style: "pipeDelimited" } }` (or `"spaceDelimited"`, with `%20`) without `explode` sends `id=3|4|5`, since OpenAPI makes `explode` default to `true` for `form` only; before, the style was ignored and `id=3&id=4&id=5` was sent. Set `explode: true` for the old output.
- A success body that is not JSON (for example a proxy's HTML page) throws a `SyntaxError` that names the status, the `Content-Type` and the length of the body (not its text, which can hold a secret) and says which `parseAs` to set (`parseAs: "text"` for a `text/*` response); before, it was the parser's bare `SyntaxError`, whose message quotes the body. It has no `cause`, since that would be the same parser error. Bodies are still parsed as JSON unless `parseAs` is set, as in openapi-fetch. See [response body](/fetch/api#response-body).
- `TRACE()` is unchanged, and its platform differences are documented: browsers, Node.js and Deno reject it, Bun sends it and returns an empty body. See [TRACE](/fetch/api#trace).
- `Readable` and `Writable` keep function types, so a `Blob` or `Date` in response data keeps its methods (`data.file.arrayBuffer()`).
- `Readable` and `Writable` keep properties typed `any`; `Writable` typed them `undefined`.
- A call with a union of paths types `data` and `error` as the union of each path's types. `FetchOptions` of a union of operations is the union of their inits, so an init that mixes the parameters of one operation with the body of another no longer compiles.
- `SuccessResponseJSON`, `ErrorResponseJSON` and the `data` and `error` of a client made with `` createClient<paths, Media>() `` type a response with none of the media types asked for by what the client returns for it. Before, such a response added its whole `content` map, so a `text/html` 500 typed the error as `{ "text/html": string }`. Now a JSON body gives its schema (`application/problem+json`, `application/vnd.api+json` and `application/json; charset=utf-8` are JSON), another error body gives a `string` (the text the client returns), and another success body gives nothing, since the default `parseAs` rejects it (with `parseAs: "text"` the `data` is a `string`). The JSON helpers pick every JSON media type, not only those ending in `/json`.
- `createClient<any>()` types `data` and `error` as `any`, as openapi-fetch does; `SuccessResponse<any>` and `ErrorResponse<any>` are `any`.
- In code generic in its operation or its paths, a constraint that leaves the responses open (`Op extends { responses: any }`, `Op extends OperationObject`, `Paths extends Record<string, any>`) types `data`, `error` and the response helpers as `unknown`, where openapi-fetch's fit any type. Check the value before you use it. The callers of such code still get the types of their operations. In generic code, name the types of a result by `FetchResponse<…>["data"]` and `["error"]`: `Readable<ErrorResponse<ResponseObjectMap<Op>>>` no longer relates to them.
- A call whose method is typed `HttpMethod` (`client.request(method as HttpMethod, path)`, or `Parameters<typeof client.request>`) accepts every path that has some method, as `PathsWithMethod<Paths, HttpMethod>` now means (upstream [#2178](https://github.com/openapi-ts/openapi-typescript/issues/2178)). The method is not checked against the path then; pass the method as a literal type to have it checked.
- `ReturnType`, `Parameters` and `vi.spyOn` of a client method (`typeof client.GET`) give the types of a call. With the generated `interface paths`, openapi-fetch gave `any` or `never` there (upstream [#2267](https://github.com/openapi-ts/openapi-typescript/issues/2267)), so a test double such as `spy.mockResolvedValue({ data: undefined, error: undefined })` compiled. Now the value needs a `response`, and `error` must fit the error type of the operations: write the whole result (`{ data, error: undefined, response: new Response() }`), or cast a partial one.
- `Client<paths>` has a `QUERY()` method for OpenAPI 3.2. An object you write by hand with the type `Client<paths>`, such as a fake client in tests, needs a `QUERY` member too, or TypeScript fails with TS2741.
- A request header given as an array replaces the client's header of that name, as a string does: client `Accept: "application/json"` and request `Accept: ["text/csv"]` send `text/csv`, where openapi-fetch appended and sent `application/json, text/csv`. An empty array sends nothing and keeps the client's header, and only `null` removes it. To send both, list both in the request. Headers given as pairs (an array, a `Map`, `map.entries()`) follow the rule of a record: `null` removes the header and `undefined` sends nothing. openapi-fetch read every form but `Headers` with `Object.entries`: an array of pairs became headers named `0`, `1`, …, and a `Map`, an iterator or a `URLSearchParams` sent nothing. An object with a `get` method is read by its pairs when it is iterable (a `URLSearchParams` that repeats a name sends every value) and as a record when it is not. See [Headers](/fetch/api#headers).
- A custom `fetch` must return a `Response` of any realm or Fetch implementation. An object without `ok`, `status`, `headers` and `text()`, such as a hand-written test double, throws `fetch: must return new Response()`, as such a result of middleware does; return `new Response(body, init)` from the double. openapi-fetch took such an object, and one without `ok` put the body of a 200 into `error`.
- The client declares every helper type in its `openapi-typesafe-fetch/helpers` entry, `openapi-typesafe-helpers` re-exports them (it depends on the client now), and the hooks name them through the client. The names of both packages are one declaration, so they mix, also in generic code. So the declarations of a library built with `declaration: true` under pnpm or Yarn PnP name `openapi-typesafe-fetch/helpers` instead of `openapi-typesafe-helpers`, which such a library does not depend on: no TS2742 under pnpm, no unresolvable import for its users under Yarn PnP. The main entry of the client exports the names of openapi-fetch and no helper type, as before. Types of TanStack Query keep two limits; see [Libraries that export hooks](/react-query/#libraries-that-export-hooks).
- `$api.queryOptions(...)` types its `queryKey` with the exported `QueryKeyWithDataTag`, so a library that exports a `queryOptions` result gets declarations that its users can read.
- A `null` or `undefined` field of an `application/x-www-form-urlencoded` body is left out: `{ a: 1, b: null }` sends `a=1`, where openapi-fetch sent `a=1&b=null`. If your server reads the text `null`, send it as a string. A `Content-Type` with a parameter (`application/x-www-form-urlencoded; charset=utf-8`) sends a form too; openapi-fetch sent JSON under that header.
- A success response without a body (`204`, `HEAD`, or `Content-Length: 0`) follows `parseAs`: `"text"` gives `""`, `"blob"` and `"arrayBuffer"` an empty value of that type, and `"stream"` gives `response.body`, which is `null` for a `204`. openapi-fetch gave `undefined` for each. With the default `parseAs`, `data` is still `undefined`.
- A header parameter (`params.header`) is sent in the OpenAPI `simple` style: an array as `a,b` (it was `a, b`), an object as `role,admin` (it was `[object Object]`) and a `Date` as ISO 8601.
- An array or object inside an array or object query parameter with `explode: false` throws before the request is sent, as it does with `explode: true`; openapi-fetch sent `f=a,1%2C2`, which a server cannot read back. Write a `querySerializer` for the format your server reads.
- `querySerializer` options of a request are merged with those of the client: with `array: { style: "pipeDelimited", explode: false }` on the client, a request that sets only `array: { explode: false }` keeps the style. openapi-fetch replaced the client's `array` or `object` options as a whole. The types of openapi-fetch asked for both fields, so this can change plain JavaScript only.
- openapi-typesafe-react-query: `useInfiniteQuery` with a page parameter that is `undefined` sends no page parameter; openapi-react-query sent `cursor=0`. Set `initialPageParam: 0` if your first page is `0`.
- openapi-typesafe-react-query: a query gives `data: null` for every successful response without a body, and the type says so: `data` of an operation that also declares a response without a body is `Pet | null | undefined`, so `const pet: Pet | undefined = data` needs `data ?? undefined`.
- A tuple in the schema (`[number, number]`) stays a tuple in the types of `body` and `data`; openapi-fetch made it an array, so a body with a plain `number[]` no longer compiles. Type the value as the tuple.
- A test double `new Response(JSON.stringify(error), { status: 400 })` has the type `text/plain`, which the platform sets, so its `error` is a string now. Use `Response.json(error, { status: 400 })`.

The full lists, with the upstream issues each change closes, are in the changelogs of the
[generator](https://github.com/openapi-typesafe/openapi-typesafe/blob/main/packages/openapi-typesafe/CHANGELOG.md),
[openapi-typesafe-fetch](https://github.com/openapi-typesafe/openapi-typesafe/blob/main/packages/openapi-typesafe-fetch/CHANGELOG.md) and
[openapi-typesafe-react-query](https://github.com/openapi-typesafe/openapi-typesafe/blob/main/packages/openapi-typesafe-react-query/CHANGELOG.md).
