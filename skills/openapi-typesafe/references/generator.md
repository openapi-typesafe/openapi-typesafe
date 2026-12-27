# The generator: CLI and Node API

## CLI

```bash
npx openapi-typesafe ./openapi.yaml -o ./src/api/schema.d.ts
npx openapi-typesafe https://api.example.com/openapi.json -o ./src/api/schema.d.ts
npx openapi-typesafe --redocly ./redocly.yaml   # several APIs, outputs set in the config
```

Common flags (all default to off unless noted):

| Flag | Effect |
| :-- | :-- |
| `-o, --output <file>` | Write to a file instead of stdout |
| `--check` | Exit `1` if the file on disk differs from what would be generated |
| `--enum` | Real TS `enum`s instead of string unions; an `allOf` item that narrows an inherited enum (`[a]` or `const: a` of `Pet.mode: [a, b, c]`, also through `allOf` chains and wrappers such as `oneOf: [$ref, null]` or a 3.0 `nullable` `allOf`, next to a `oneOf` of `$ref` or inline variants, and next to the union an `allOf` item is or a variant holds; a child of a base whose values took its variants' forms takes those forms) gets the base enum's members (`PetMode.a`) where the base is printed as that enum (not where `--exclude-deprecated` drops its property; after Node API callbacks the base as printed decides: members where it still prints the enum, literals where it prints literals, `PetMode.a \| "a"` where it cannot be read, and a copy a callback returns is read by the enum it names; a union variant a later `allOf` item retypes gives its finally printed form), a literal next to an enum of the same place gets that enum's members, and values the base does not list, `null` included (it stays printed), warn `ENUM_VALUES_NOT_INHERITED` |
| `--enum-values` | Also export the enum values as arrays |
| `--dedupe-enums` | Dedupe enums (with `--enum`): one enum for schema locations whose whole enums (a property and its inline `allOf` items together) have the same members |
| `--root-types` | Export `components` as root aliases such as `SchemaPet` |
| `--root-types-no-schema-prefix` | Root aliases without the `Schema` prefix |
| `-t, --export-type` | `type` instead of `interface` |
| `--immutable` | `readonly` properties and arrays |
| `--alphabetize` | Sort keys |
| `--additional-properties` | Allow extra properties unless `additionalProperties: false` |
| `--empty-objects-unknown` | Objects with no properties accept anything |
| `--default-non-nullable` | On by default: a property with a `default` is required, also in `$ref`'d components used as request bodies (parameters and inline request bodies excepted); `--default-non-nullable=false` makes them all optional, the fix for "the client must send a field that has a default" |
| `--properties-required-by-default` | Properties without `required` are required |
| `--path-params-as-types` | Template-literal path keys: `paths[\`/pets/${string}\`]` |
| `--array-length` | Tuples from `minItems` / `maxItems` |
| `--binary-as-blob` | `format: binary` and binary `contentMediaType` strings become `Blob` (file uploads and downloads); needs the DOM lib or `@types/node` |
| `--fix <names>` | Opt-in fixes of valid-schema output, comma-separated, or `all` (`fix: [...]` in `redocly.yaml` and the Node API); unknown names fail. `allof-discriminated-union`: `allOf: [{ $ref: Union }]` gives the union, not `Omit<A \| B, "kind">` and `kind: "Schema"`; `allof-required`: an `allOf` member with only `required` (`Base & Record<string, never>`) becomes `WithRequired<Base, "key">`; `anyof-oneof-descriptions`: the JSDoc lists each `anyOf` / `oneOf` member's `description` under `Any of:` / `One of:`; `anyof-oneof-required`: `anyOf` / `oneOf` of variants with only `required` over the sibling `properties` (`Props \| unknown`) becomes `WithRequired<Props, "a"> \| WithRequired<Props, "b">`; `anyof-properties`: `anyOf` next to `properties` (`Props | A | B`) becomes `Props & (A | B)`; `array-length-tuples` (with `--array-length`): `minItems: 1, maxItems: 2` gives `[T] \| [T, T]`, not `[] \| [T]`; `dedupe-enum-names` (with `--enum --dedupe-enums`): a shared enum is named by its component schema, else its shortest name, else code-unit order, not by the first schema in the document; `default-input-locations`: with `--default-non-nullable`, a defaulted property under `/system-parameters` or a property named `hyperparameters` is required like any response property, not kept optional because its location holds the word `parameters`; `discriminator-member-required`: `required` next to an `allOf` `$ref` to a discriminator member gives `WithRequired`; `discriminator-values`: a mapped schema in a `oneOf` without a mapping (`{ kind: "Cat" } & { kind: "cat" }`) gets `kind: "cat"` only, a schema's own `mapping` beats an inherited one, a member that declares `kind` (without `null`) gets no second one, a member of two discriminators gets the values of both, and with `--enum` the value is `PetType.Cat`, not a new enum `CatPetType`; `exploded-query-objects`: an object query parameter with the default `style: form, explode: true` gives `query?: Partial<Obj>` instead of `query?: { name?: Obj }`; `nullable-enums` (with `--enum`): `enum: [A, B, null]` gives `export enum E { A, B }` and `E \| null` instead of a union; `parameter-header-content`: a parameter or a header with `content` (a JSON query parameter) is typed by its media type's schema, not `string` or a map of media types; `path-param-type-names` (with `--path-params-as-types`): a path parameter named `number`, `string` or `boolean` gets its placeholder instead of a broken template; `prefix-items`: `prefixItems: [number, string]` gives `[number?, string?, ...unknown[]]` (open: `items: false` closes it, `minItems` makes elements required) instead of `[number, string]`; `read-write-refs`: a property whose `$ref` / `allOf` target is `readOnly` becomes `readonly` (and `$Read<T>` with `--read-write-markers`); `ref-pointers`: a `$ref` into schema keywords (`content/<type>/schema`, `items`, `allOf/0`) gets the type it points at also where an index signature made `["schema"]` compile as `unknown`, and a `$ref` to an optional property gives `Exclude<Owner["key"], undefined>` (where it does not compile, that is the default); `ref-siblings` (OpenAPI 3.1+): keywords next to a `$ref` apply, so `{ $ref: Base, required: [id] }` gives `WithRequired<Base, "id">`, not `Base`; `root-type-numbering` (with `--root-types --root-types-no-schema-prefix`): of schemas `PetStore` and `pet_store`, the earlier gets `PetStore_2` instead of no alias; `unevaluated-properties`: `unevaluatedProperties: { type: string }` adds `& { [key: string]: string \| <declared property types> }` instead of being ignored |
| `--exclude-deprecated` | Drop deprecated fields |
| `--make-paths-enum` | Export an `ApiPaths` enum |
| `--read-write-markers` | Mark `readOnly` / `writeOnly` with `$Read<T>` / `$Write<T>`; the client strips them from request and response types |
| `--no-lint` | Skip the Redocly lint; bundling errors still fail |
| `--local-ref-root <dir>` | Local `$ref` files only from this directory (for documents you did not write) |
| `--remote-ref-hosts <a,b>` | Remote `$ref` documents only from these hosts; empty allows none |

Flags can also go under `x-openapi-ts` per API in `redocly.yaml` (including `fix`,
`local-ref-root` and `remote-ref-hosts`); an unknown key warns with `CONFIG_SETTING_UNKNOWN`.

OpenAPI 3.2 needs no flag. A path item's `query` operation is a `query` member (only where
declared); `additionalOperations` keeps exact method names; `itemSchema` adds an `itemContent` map
next to `content` (read item types from there, not from `content`); an `in: querystring`
parameter is `parameters.query`; `components.mediaTypes` is a `components` member when present.
These 3.2 shapes are experimental in 1.x: a minor release may change them (the changelog says so).

Exit codes: `0` ok, `1` stale with `--check`, `2` usage or configuration, `3` the document cannot
be read or converted, `4` an output file cannot be read or written, `70` unexpected (a bug).

## Node API

```ts
import fs from "node:fs";
import openapiTS, { astToString } from "openapi-typesafe";

const ast = await openapiTS(new URL("./openapi.yaml", import.meta.url));
fs.writeFileSync("./src/api/schema.d.ts", astToString(ast));
```

- Input: a `URL` (file or remote), a YAML/JSON string, a parsed object, a `Buffer` or a
  `Readable`.
- Options: the CLI flags in camelCase (`rootTypes`, `enum`, `immutable`, ...), plus `transform`,
  `postTransform`, `transformProperty`, `irCallbacks`, `inject` (text added at the top), `silent`,
  `lint`, `cwd`, `redocly`, `localRefRoot`, `remoteRefHosts`.
- The result is `IrDeclaration[]` (plain objects with a `kind`). Print it with `astToString`.

## IR callbacks

Use `irCallbacks: true` for every new callback. A result is TypeScript type text (printed as
written) or IR from the helpers; `undefined` keeps the generated type.

```ts
import openapiTS, { astToString, NULL, tsUnion } from "openapi-typesafe";

const ast = await openapiTS(source, {
  irCallbacks: true,
  transform(schemaObject, options) {
    if (schemaObject.format === "binary") {
      return options.path?.includes("/requestBody") ? "Blob" : "Blob | null";
    }
    if (schemaObject.format === "date-time") return "Date";
  },
  postTransform(type, options) {
    return options.path?.endsWith("/id") ? tsUnion([type, NULL]) : undefined;
  },
  transformProperty(property, schemaObject) {
    return schemaObject.deprecated ? { ...property, isReadonly: true } : undefined;
  },
});
```

- `transform(schemaObject, options)` runs before conversion. It may return
  `{ schema, questionToken: true }` to make the property optional.
- `postTransform(type, options)` receives the generated IR type.
- `transformProperty(property, schemaObject, options)` receives
  `{ name, type, isOptional, isReadonly, comments }`.
- Helpers: `tsUnion`, `tsIntersection`, `tsNullable`, `tsOmit`, `tsRecord`, `tsLiteral`,
  `tsWithRequired`, `oapiRef`, and the constants `STRING`, `NUMBER`, `BOOLEAN`, `NULL`, `UNKNOWN`,
  `NEVER`, `TRUE`, `FALSE`, `UNDEFINED`.
- Callbacks without `irCallbacks: true` that build `ts.factory` nodes are deprecated and need the
  TypeScript JavaScript API (see [migration.md](migration.md)). They, and `stringToAST()`, emit a
  Node.js `DeprecationWarning` with an `OPENAPI_TYPESAFE_DEP_*` code (`DEPRECATION_CODES`), once
  per process; `silent` does not hide it, `node --no-deprecation` does. Type text returned by a
  `transform` without `irCallbacks: true` is ignored (the generated type stays), with one
  `CALLBACK_RESULT_IGNORED` warning per run.
- Type an options object as `GeneratorOptions` (either callback form, and the 2.0 name);
  `OpenAPITSOptions` and `OpenAPITSIrOptions` are compatibility names.

## Errors

`openapiTS()` rejects with `OpenAPITypesafeError`. Decide by `code`, never by message.

```ts
import openapiTS, { isOpenAPITypesafeError } from "openapi-typesafe";

try {
  await openapiTS(source);
} catch (error) {
  if (isOpenAPITypesafeError(error) && error.code === "SCHEMA_INVALID") {
    console.error(error.details.problems);
  }
  throw error;
}
```

| Group | Codes |
| :-- | :-- |
| Usage / config | `CLI_FLAG_REMOVED`, `CLI_FLAG_INVALID`, `CLI_GLOB_UNSUPPORTED`, `CLI_CONFIG_NOT_FOUND`, `CLI_CONFIG_INVALID`, `CLI_CONFIG_OUTPUT_MISSING`, `CLI_CHECK_OUTPUT_MISSING`, `CLI_INPUT_MISSING`, `CLI_INPUT_EXTRA`, `CLI_OUTPUT_IS_INPUT`, `CLI_OUTPUT_DUPLICATE`, `CLI_OUTPUT_INVALID`, `CLI_LOCATION_INVALID`, `TYPESCRIPT_NOT_FOUND`, `CALLBACK_RESULT_UNREADABLE`, `OPTION_FIX_UNKNOWN`, `OPTION_INVALID` |
| Document | `SCHEMA_SOURCE_EMPTY`, `SCHEMA_SOURCE_INVALID`, `SCHEMA_LOAD_FAILED`, `SCHEMA_PARSE_FAILED`, `SCHEMA_VERSION_UNSUPPORTED`, `SCHEMA_INVALID`, `SCHEMA_REF_INVALID`, `SCHEMA_REF_FORBIDDEN`, `SCHEMA_OBJECT_INVALID`, `SCHEMA_PROPERTY_INVALID`, `SCHEMA_TOO_DEEP`, `SCHEMA_KEY_UNSUPPORTED`, `ENUM_NAME_EMPTY` |
| Output | `OUTPUT_STALE`, `OUTPUT_READ_FAILED`, `OUTPUT_WRITE_FAILED` |

`ERROR_CODES` exports them all. `openapiTS()` never fails with the CLI-only codes (`CLI_*`,
`OUTPUT_*`). A lower-level error (file system, parser) is in `cause`. Of `details`, only
`problems` (`string[]`, `SCHEMA_INVALID`), `option` (`string`, `OPTION_INVALID`: the option with
the wrong value; absent when the options are no object) and `ref` and `reason`
(`SCHEMA_REF_FORBIDDEN`) are stable; other keys may change in any release.

Warnings do not fail the run; their codes are `WARNING_CODES` (union `WarningCode`), listed in
https://openapi-typesafe.github.io/openapi-typesafe/cli#warnings. A minor release may add error
or warning codes, so give a `switch` over them a `default` branch.
