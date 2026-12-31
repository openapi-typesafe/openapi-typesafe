---
"openapi-typesafe": major
---

First stable release of openapi-typesafe, the successor of openapi-typescript 7.13. The package and
the command are now `openapi-typesafe`; `npx openapi-typesafe-migrate --write` moves a project over
([migration guide](https://openapi-typesafe.github.io/openapi-typesafe/migration-guide)). Flags,
`redocly.yaml` settings, the Node API and the output of valid schemas stay those of 7.13, except the
changes below, output that did not compile, and the opt-in `--fix` list. From 1.0 these contracts
follow semver
([versioning](https://openapi-typesafe.github.io/openapi-typesafe/compatibility#versioning)).

Highlights: no TypeScript dependency (the generator runs next to TypeScript 7), OpenAPI 3.2 support,
typed errors and exit codes, a code on every warning, 20 opt-in output fixes, and limits for
documents you did not write.

Changes that can need work when you move from openapi-typescript 7.13:

**Install and command line**

- Node.js 22.12 or newer (`engines.node`).
- `typescript` is an optional peer, `>=5.4.0` (was `^5.x`). On TypeScript 5.0 to 5.3 npm stops with
  a peer conflict (`ERESOLVE`) and pnpm warns: upgrade TypeScript. Legacy `ts.Node` callbacks need
  `typescript` 6 or earlier, or `@typescript/typescript6` in a TypeScript 7 project.
- Exit codes: `1` stale `--check` output (as before), `2` usage or configuration, `3` input
  document, `4` output files, `70` unexpected error. Every failure used to exit with `1`.
- `--check` without an output file fails with `CLI_CHECK_OUTPUT_MISSING`; it passed unchecked.
- Command lines that were misread without a word now fail with exit code `2`: a second schema
  argument (often an unquoted `*.yaml`), a boolean flag with a value other than `true` or `false`
  (`--enum=1` turned it off), an empty `--output` or schema argument (an unset shell variable),
  `--no-output`, and a removed flag written as `--immutableTypes` or `--redoc=…`.
- A Windows path with a doubled slash (`C://specs/a.yaml`) is read as a URL and fails, with exit code
  `3` for a schema and `2` for an output: write `C:/specs/a.yaml`.
- An output that is a file the CLI reads, or that two APIs of `redocly.yaml` share, fails with exit
  code `2` (see Minor Changes): give each output a file of its own.
- Undocumented CLI flags such as `--silent` no longer reach the Node API.
- In `redocly.yaml`, every `x-openapi-ts` setting of an API now applies (`enum: true`,
  `defaultNonNullable: false`); openapi-typescript read only `output` and ignored the rest without a
  word, so the types can change. Remove a setting you do not want. One of the wrong type
  (`root-types: "true"`) fails that API with `CLI_CONFIG_INVALID`.
- In `redocly.yaml`, the `rules` and `decorators` of `apis.<name>` now apply to that API, as in the
  Redocly CLI; only the root ones did. A decorator such as `remove-x-internal` can remove paths from
  the types, and a rule with severity `error` can stop the run (exit code `3`): fix the document, or
  lower the rule.

**Generated types**

- The header of generated files and the comments on discriminator properties name
  `openapi-typesafe`: regenerate once, or `--check` fails on the old files.
- The index signature of `additionalProperties` or `patternProperties` also takes the types of the
  properties next to it that do not fit it:
  `{ total: number } & { [key: string]: string | number }`, was `{ [key: string]: string }`, a type
  that no value with `total` fits. Code that reads other keys gets the wider type: check the value
  before you use it.
- An enum that also has `additionalProperties` was typed as a plain `string` or `number`. With
  `additionalProperties: false` it now lists its values (`"a" | "b"`, `1 | 2`), so code that assigns
  any string or number no longer compiles. With `true`, a string enum still accepts any string (see
  Minor Changes).
- `--enum`: two places whose enum names come out the same get two enums, such as `Status` and
  `Status_2` for the schemas `Status` and `status`. They were merged into one enum, so each place
  accepted the values of the other. This also holds for the elements of a `prefixItems` tuple
  (`Pair`, `Pair_2`) and for properties of tuple elements and record values (`SettingsMode_2`).
  Import the later enum by its new name.
- `--dedupe-enums` shares an enum only between schemas with the same values and member names, and no
  longer names an enum after a schema of another API in `redocly.yaml`. Import such an enum by its
  own name.
- `--enum` and `--enum-values`: the enum of a property whose key contains `#/` is named by the whole
  key: `RateAB` for the property `a#/b` of `Rate`, was `RateB`. Update the imports.
- `--enum`: the enum of a name with no Latin letter right after a name such as `Order状態` has its
  whole name, `状態`, was `態`. Update the imports.
- A property named `constructor`, `toString` or `__proto__` that is a `$ref` is the reference, was a
  copy of the schema. With `--enum` the extra enum of that copy is gone: import the one of the schema
  the `$ref` names.
- A document that repeats large `example` or `default` values through `$ref`s or YAML aliases, with
  more than 1,000,000 nodes in all copies and more than 100 times what it stores, fails with
  `SCHEMA_TOO_DEEP`: move such an example under `examples` of the media type.
- `--make-paths-enum` with `--exclude-deprecated`: `ApiPaths` lists only the operations that `paths`
  keeps, so the members of deprecated operations are gone.
- Types that were wrong but compiled are now right: `const: null` is `null` (was `unknown`), a
  webhook that is a `$ref` has its methods (were `never`), and a `$ref` to a property has the type
  of that property's schema, not the value a discriminator gives it or what is left after an `allOf`
  narrows it.
- A schema's `$defs` member is optional (`$defs?: { … }`), as JSON Schema keywords are: a type that
  indexes it reads `NonNullable<components["schemas"]["A"]["$defs"]>["D"]`.
- `--read-write-markers`: the `Readable` and `Writable` types written into the output keep tuples,
  brands, `allOf` members, optional `null`, function types and properties typed `any`. A type read
  through them can be narrower than before (a tuple stays a tuple).
- `--root-types`: a character of a schema name that TypeScript 5.4 cannot read in a name (a letter
  newer than its Unicode tables, or a zero-width joiner) becomes `_` in the alias. Rename the
  imports of such an alias.
- A discriminator `mapping` to a schema whose key needs a pointer escape (`a~b`, `c/d`), or a `$ref`
  from another file back to such a schema, no longer adds a copy under the escaped name (`a~0b`,
  `c~1d`): use the schema's own key, `components["schemas"]["a~b"]`.
- A remote document whose URL has a `/` in its query (`pet.yaml?ref=feature/new`) is named after its
  file: `components["schemas"]["pet"]`, was `["new"]`.
- A `required` that is not a list is ignored: the text `required: id` made `id` required, and every
  property whose name is part of the text. Write `required: [id]`.
- `inject` is printed as written, comments included.

**Node API and `$ref`s**

- `openapiTS()`, the `ts*` helpers, the type constants (`STRING`, `NULL`, …) and the exported
  transformers return IR, not TypeScript nodes. `astToString()` prints the same text as before.
- `openapiTS(object)` works on a copy: callbacks get nodes that equal yours but are not the same
  objects, and your object stays as it was.
- Errors are `OpenAPITypesafeError`s with a `code`; a file system error is the `cause`
  (`error.cause.code === "ENOENT"`).
- An option of the wrong type (`enum: "false"`, which turned enums on) rejects with
  `OPTION_INVALID`.
- Relative `$ref`s of a string, object, buffer, stream or stdin source resolve in `cwd`, not in its
  parent. Those of a remote document that redirects resolve from the URL it was redirected to, not
  from the one you asked for.
- Headers from `resolve.http.headers` go over plain HTTP only to this machine (`localhost`,
  `127.0.0.1`, `::1`) or to a pattern that starts with `http://`. Each redirect is matched again: a
  URL that no pattern matches gets none of them.
