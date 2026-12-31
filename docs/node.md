---
title: openapi-typesafe Node.js API
description: Programmatic usage and unlimited flexibility.
---

# Node.js API

The Node API may be useful if dealing with dynamically-created schemas, or you’re using within context of a larger application. Pass in either a JSON-friendly object or a YAML or JSON string to load a schema from memory, or a `URL` to load it from a local file or a remote URL.

## Setup

```bash
npm i --save-dev openapi-typesafe
```

Add `typescript` (`npm i --save-dev typescript`) to type-check the generated file; the generator does not need it.

::: info TypeScript is optional

The generator does not need the `typescript` package. Only callbacks or helpers that use TypeScript compiler nodes (the legacy forms, see [IR callbacks](#ir-callbacks)) load it: `typescript` 6 or earlier, or `@typescript/typescript6` in a TypeScript 7 project.

The declarations type-check with TypeScript 5.4 to 7 and `skipLibCheck: false`, except for four errors from the schema loader's own declarations; see [Type-checking the declarations](./typescript-7.md#type-checking-the-declarations). They read the compiler-node types from the `typescript` package, and the types of Node.js from `@types/node`, so with `skipLibCheck: false` the project needs both installed.

:::

::: tip Recommended

For the best experience, use Node ESM by adding `"type": "module"` to `package.json` ([docs](https://nodejs.org/api/esm.html#enabling))

:::

## Usage

The Node.js API accepts either a `URL`, `string`, or JSON object as input:

|   Type   | Description                 | Example                                                                                                                          |
| :------: | :-------------------------- | :------------------------------------------------------------------------------------------------------------------------------- |
|  `URL`   | Read a local or remote file | `await openapiTS(new URL('./schema.yaml', import.meta.url))`<br/>`await openapiTS(new URL('https://myapi.com/v1/openapi.yaml'))` |
| `string` | Read dynamic YAML or JSON   | `await openapiTS('openapi: "3.1" … ')`                                                                                           |
|  `JSON`  | Read dynamic JSON           | `await openapiTS({ openapi: '3.1', … })`                                                                                         |

A string that is only a location is loaded exactly like that `URL`, by the rule the CLI applies to its schema argument: after trimming, it is one word (no whitespace) that starts with `file:`, `http:` or `https:`, or with another scheme and `//`. A relative `file:` URL such as `file:api.yaml` or `file:../api.yaml` names that file from `cwd`; with an `http:` or `https:` `cwd` it names no file and fails with `SCHEMA_SOURCE_INVALID` (it used to read `/api.yaml` from the file system root). A `file:` URL is relative, as the URL standard reads it, unless the text after `file:` starts with a slash, a backslash or a Windows drive (`file:/specs/api.yaml`, `file:C:/specs/api.yaml`). It fails the same way as the `URL` (a `file:` URL that names no local path, such as `file://host/a.yaml`, fails with `SCHEMA_LOAD_FAILED`, and a URL of a scheme other than `file:`, `http:` and `https:`, such as `s3://bucket/a.yaml`, fails with `SCHEMA_SOURCE_INVALID` and `details.reason: "unsupported-scheme"` before anything is read; openapi-typescript read it as the file `./s3:/bucket/a.yaml`), and its redirects are not limited by `remoteRefHosts`, as the root's are not. A remote root given this way is named as `redocly lint` names it: a string that starts with `http://` or `https://` keeps its text (`http://LOCALHOST/x/../api.yaml`), so the entries of `.redocly.lint-ignore.yaml` written for it apply; a `URL` has only its normal form (`url.href`). A location that does not parse as a URL (`http://[::1/x`) fails with `SCHEMA_SOURCE_INVALID`. One letter and `//` is a URL too (`C://specs/a.yaml`), not a Windows path with a doubled slash: as a string source it fails with `SCHEMA_SOURCE_INVALID`, as a `$ref` with `SCHEMA_REF_FORBIDDEN`, and as the `cwd` or `localRefRoot` option with `OPTION_INVALID`, each with a hint to write the path as `C:/specs/a.yaml` or `file:///C:/specs/a.yaml`, also when it does not parse (`C://[::1/x`). A refused URL shows as it was written. Any other string, a file path included, is parsed as YAML or JSON; a string with whitespace is always a document, so YAML whose first key looks like a URL (`http://host/a: b`) is parsed as YAML. To load a file by its path, pass `pathToFileURL(path)` from `node:url`.

It also accepts `Readable` streams and `Buffer` types that are resolved and treated as strings (validation, bundling, and type generation can’t really happen without the whole document), so a stream or buffer that holds only a location is loaded like that URL too, by the same rule.

An object is only read, never changed: `openapiTS()` works on a copy of it, so you can pass one object to several calls. Callbacks (`transform`, `postTransform`, `transformProperty`) receive nodes of that copy: a comparison with a schema of your own object by identity (`schemaObject === document.components.schemas.Pet`) is always false. Compare `options.path`, or a field of the schema, instead.

The Node API returns a `Promise` with the generated declarations as plain IR objects (`IrDeclaration[]`). Each one is a small object with a `kind` (`interface`, `typeAlias`, `enum`, `constArray`, `rawDeclaration`).

To print the declarations, use the `astToString()` helper. It prints IR with the package's own printer; given TypeScript nodes or TypeScript printer options, it falls back to [TypeScript’s printer](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API#re-printing-sections-of-a-typescript-file):

::: code-group

```ts [src/my-project.ts]
import fs from "node:fs";
import openapiTS, { astToString } from "openapi-typesafe";

const ast = await openapiTS(new URL("./my-schema.yaml", import.meta.url));
const contents = astToString(ast);

// (optional) write to file
fs.writeFileSync("./my-schema.ts", contents);
```

:::

### Errors

When generation fails, `openapiTS()` rejects with an `OpenAPITypesafeError`. Each error has a stable `code` (for example `SCHEMA_INVALID` or `SCHEMA_LOAD_FAILED`) and structured `details`; `cause` holds the lower-level error, if any. The message, every text in `details` and the `cause` chain show the user info and the query of any URL in them as `***` (in text, a URL ends at a space, a double quote or an angle bracket, which a URL always encodes). Where free text can not tell what a URL holds, more is hidden than the secrets: a user info that the URL parser can not read is hidden up to the last `@` before the query (`http://tok:pa/ss@h/x@y` shows `http://***@y`, `user@host:/path/@x` shows `user@host:/***@x`), a query after a Windows path is hidden as the query of a URL (`C:/specs/a.yaml?k=1` shows `C:/specs/a.yaml?***`), and text joined to a query without a space is hidden with it (`'http://h/a?k=1','http://h2/b'` shows `'http://h/a?***'`). A URL with no secret and a Windows or POSIX path otherwise show as they are. Decide by `code`: messages are for people and may change. The codes are listed under [CLI exit codes](/cli#exit-codes); `openapiTS()` never fails with the CLI's own codes (those that start with `CLI_` or `OUTPUT_`). A minor release may add codes, so keep a fallback for a code you do not know. Of `details`, only these keys are stable; other keys may change in any release ([Versioning](./compatibility.md#versioning)):

| Code | Key | Type |
| :--- | :-- | :--- |
| `SCHEMA_INVALID` | `problems` | `string[]`: one text per problem found |
| `OPTION_INVALID` | `option` | `string`: the option with a value of the wrong type, such as `remoteRefHosts`; absent when the options themselves are no object |
| `SCHEMA_REF_FORBIDDEN` | `ref` | `string`: the refused `$ref` as an absolute URL; user info and the query show as `***` |
| `SCHEMA_REF_FORBIDDEN` | `reason` | `string`: one of `outside-local-root`, `host-not-allowed`, `local-ref-from-remote`, `unsupported-url`, `too-many-remote-documents`, `remote-document-too-large`, `remote-documents-too-large`, `remote-documents-too-many-nodes` (see [Untrusted documents](./advanced.md#untrusted-documents)); a minor release may add reasons |

`details` is typed as `Readonly<Record<string, unknown>>`, so check a value before you use it.

```ts
import openapiTS, { isOpenAPITypesafeError } from "openapi-typesafe";

try {
  await openapiTS(new URL("./my-schema.yaml", import.meta.url));
} catch (error) {
  if (isOpenAPITypesafeError(error) && error.code === "SCHEMA_INVALID") {
    console.error(error.details.problems);
  }
  throw error;
}
```

### Deprecations

These keep working in 1.x and are removed in 2.0:

- `stringToAST()`: return type text from an [IR callback](#ir-callbacks) instead. It needs a
  TypeScript JavaScript API (`typescript` 6 or earlier, or `@typescript/typescript6`).
- The TypeScript-node form of `transform`, `postTransform` and `transformProperty`: use
  [IR callbacks](#ir-callbacks).
- `resolveRef`, `scanDiscriminators`, `walk`, `c`, `debug`, `warn` and `error`, and the TypeScript
  node helpers `addJSDocComment`, `tsArrayLiteralExpression`, `tsDedupe`, `tsEnum`, `tsEnumMember`,
  `tsIsPrimitive`, `tsModifiers`, `tsPropertyIndex`, `tsReadonlyArray`, `QUESTION_TOKEN` and
  `enumCache`: rarely used internals, marked `@deprecated` in the types (no runtime warning).

When one of the first two is used, Node.js prints a `DeprecationWarning` with one of these codes,
once per process for each code. `DEPRECATION_CODES` exports them. Node's own switches work on
them: `node --no-deprecation` hides them, `--throw-deprecation` makes them errors,
`--trace-deprecation` shows where they come from, and `process.on("warning", …)` receives them.
The `silent` option does not hide them.

| Code | Used |
| :--- | :--- |
| `OPENAPI_TYPESAFE_DEP_STRING_TO_AST` | `stringToAST()` is called |
| `OPENAPI_TYPESAFE_DEP_TS_TRANSFORM` | `transform` returns a TypeScript node |
| `OPENAPI_TYPESAFE_DEP_TS_POST_TRANSFORM` | `postTransform` runs without `irCallbacks: true` |
| `OPENAPI_TYPESAFE_DEP_TS_TRANSFORM_PROPERTY` | `transformProperty` runs without `irCallbacks: true` |

### Redocly config

A Redocly config isn’t required to use openapi-typesafe. By default it extends the `"minimal"` built-in config. But if you want to modify the default settings, you’ll need to provide a fully-initialized Redocly config to the Node API. You can do this with the helpers in `@redocly/openapi-core` version 1.26 or a later 1.x, the version openapi-typesafe uses (`npm i -D @redocly/openapi-core@1`). A config made with 1.25 or earlier fails with `OPTION_INVALID`, which says so: openapi-typesafe calls a method of the config that came in 1.26. A config made with version 2 has another shape and does not work: openapi-typesafe 1.x stays on Redocly 1 ([ADR-005](https://github.com/openapi-typesafe/openapi-typesafe/blob/main/adr/005-schema-loader.md)). A value that is no such config, such as the raw object you would pass to `createConfig` (`{ extends: ["recommended"] }`), fails with `OPTION_INVALID`.

::: code-group

```ts [src/my-project.ts]
import { createConfig, loadConfig } from "@redocly/openapi-core";
import openapiTS from "openapi-typesafe";

// option 1: create an in-memory config
const inMemory = await createConfig({
  extends: ["recommended"],
  rules: { "operation-4xx-response": "off" },
});

// option 2: load it from a redocly.yaml file
const fromFile = await loadConfig({ configPath: "redocly.yaml" });

const ast = await openapiTS(mySchema, { redocly: inMemory });
```

:::

## Options

The Node API takes the generator flags of the [flags table](/cli#flags) in camelCase (`--no-lint` is `lint: false`; `--output`, `--redocly`, `--check`, `--help` and `--version` are CLI only), plus the following options:

| Name               |      Type       |     Default     | Description                                                                                  |
| :----------------- | :-------------: | :-------------: | :------------------------------------------------------------------------------------------- |
| `transform`        |   `Function`    |                 | Override the default Schema Object → TypeScript transformer in certain scenarios             |
| `postTransform`    |   `Function`    |                 | Same as `transform` but runs _after_ the TypeScript transformation                           |
| `transformProperty`|   `Function`    |                 | Transform individual property signatures for Schema Object properties                        |
| `irCallbacks`      |    `boolean`    |     `false`     | Callbacks receive and return IR nodes instead of TypeScript nodes (see [IR callbacks](#ir-callbacks)) |
| `silent`           |    `boolean`    |     `false`     | Print nothing on stderr: no warnings, and no problem lines of a document that fails (the error lists them in `details.problems`). [Deprecations](#deprecations) and `DEBUG` lines still show |
| `lint`             |    `boolean`    |     `true`      | Lint the document with the Redocly config first. `false` skips it; bundling errors still fail |
| `cwd`              | `string \| URL` | `process.cwd()` | The directory that relative `$ref`s of a string, object, buffer or stream source resolve from, and that a relative `file:` URL given as text (`"file:api.yaml"`) names a file in. A file or URL source resolves from its own location. A string is read as `localRefRoot` is: a URL when it starts with `file:`, `http:` or `https:` (or a scheme and `//`), else a path relative to `process.cwd()`. A URL other than `file:`, `http:` or `https:`, a `file:` URL that names no local path, or another type fails with `OPTION_INVALID`; with an `http:` or `https:` `cwd`, a relative `localRefRoot` (a path or a relative `file:` URL) fails the same way |
| `localRefRoot`     | `string \| URL` |                 | Load local `$ref` files only from this directory and below it; a relative path resolves against `cwd`, and a string that starts with `file:`, `http:` or `https:`, or with a scheme and `//`, is a URL (`"file:///specs/"`), as for `--local-ref-root`. A URL other than `file:`, a `file:` URL that names no local path, an existing file (also with a trailing slash, `new URL("api.yaml/", base)`) or a path below one, or another type fails with `OPTION_INVALID` before anything loads |
| `remoteRefHosts`   |   `string[]`    |                 | Load remote `$ref` documents only from these hosts (`name` or `name:port`); `[]` allows none. A value that is no list of strings fails with `OPTION_INVALID` |
| `fix`              | `OutputFixName[]` |               | Opt-in fixes of the output, by name, or `["all"]`; see [fix](/cli#fix). `OUTPUT_FIXES` lists them. A value that is no list, such as `"all"` or `null`, fails with `OPTION_INVALID`; an unknown name with `OPTION_FIX_UNKNOWN` |
| `inject`           |    `string`     |                 | Inject arbitrary TypeScript types into the start of the file                                 |
| `redocly`          |     `Config`    |                 | A Redocly config object; see [Redocly config](#redocly-config). Without it, Redocly's `minimal` config with `operation-operationId-unique` as an error (the CLI makes it a warning); the Node API does not look for `redocly.yaml`
| `version`          |     `number`    |                 | Accepted for compatibility with openapi-typescript; no code reads it

An option set to a value of another type fails with `OPTION_INVALID` before anything runs, and `details.option` names it: a boolean option (a generator flag, `irCallbacks`, `silent`, `lint`) that is not `true` or `false` (`enum: "false"` used to turn enums on), a callback that is no function, an `inject` that is no string, a `fix` that is no list, and a `redocly` that is no Redocly 1 config of version 1.26 or later. `undefined` leaves an option unset; `null` is a value of another type. Options that are no object (`null`, a string, `true`, a list) fail with `OPTION_INVALID` too, without `details.option`; `openapiTS(source)` and `openapiTS(source, undefined)` run with no options.

### Options types

To type an options object, use `GeneratorOptions`: it takes either callback form, and it stays the
name of the options in 2.0. `OpenAPITSOptions` (openapi-typescript's name, the TypeScript-node form)
and `OpenAPITSIrOptions` (the IR form) are compatibility names; in 2.0 both become deprecated aliases
of `GeneratorOptions`. In 2.0 `irCallbacks: true` is still accepted and does nothing, with a
deprecation warning, so code that set it in 1.x keeps compiling; it is removed in 3.0.

`Parameters<typeof openapiTS>` is that of openapi-typescript 7, `[source, options?:
OpenAPITSOptions]`, so a wrapper typed from it takes the TypeScript-node form only.
`ReturnType<typeof openapiTS>` is `Promise<IrDeclaration[]>`, not openapi-typescript 7's
`Promise<ts.Node[]>`: the declarations are IR objects (see [Usage](#usage)).
A wrapper that takes the IR form (`irCallbacks: true`) types its options as `GeneratorOptions`.
Make the parameter required: TypeScript does not pick the callback form of an optional one (`options?: GeneratorOptions`) by the keys of the object, so
inline callbacks there have implicit `any` parameters.

```ts
import openapiTS, { type GeneratorOptions, type SchemaSource } from "openapi-typesafe";

const generate = (source: SchemaSource, options: GeneratorOptions) => openapiTS(source, options);
```

#### Other exported types

- `TransformNodeOptions` is the type of the `options` a callback receives: `path` (where the schema
  is, as a pointer), `schema` and `ctx`.
- `GlobalContext` is the type of `options.ctx`: the options of the run, `resolve($ref)` for the object
  a `$ref` points to, and `injectFooter`, the list of declarations written after the main types, to
  which a callback may add its own (`FooterEntry`: an IR declaration, or a TypeScript node). Other
  state you find on the object at run time is internal.
- `LegacyCallbackOptions` holds the callbacks in their TypeScript-node form, a part of
  `OpenAPITSOptions`.
- `AstToStringInput` is what `astToString()` takes, `TypeInput` what the `ts*` helpers take: IR, or
  TypeScript nodes.
- `ResolveRefOptions` belongs to the deprecated `resolveRef()`; use `options.ctx.resolve($ref)`.

### IR callbacks

With `irCallbacks: true`, `transform`, `postTransform` and `transformProperty` work on the generator’s own type nodes (IR) instead of TypeScript compiler nodes, and you don’t need the `typescript` package. The TypeScript-node form (`transform` returning a TypeScript node, `postTransform` and `transformProperty` without `irCallbacks`) still works in 1.x, emits a Node.js `DeprecationWarning` (see [Deprecations](#deprecations)), and is removed in 2.0. The examples below use the IR form.

Without `irCallbacks: true`, a `transform` result that is neither a TypeScript node nor an object, such as type text (`"Date"`) or a number, is ignored as in openapi-typescript 7: the schema keeps its generated type. The run then warns once with `CALLBACK_RESULT_IGNORED`, naming the schema path of the first such result. To return type text, set `irCallbacks: true`.

- A type result is an IR type (from the helpers, such as `tsUnion([STRING, NULL])`) or a string of TypeScript type text, printed as written.
- `transform` may also return `{ schema, questionToken: true }` to make the property optional.
- `postTransform(type, options)` receives the generated IR type.
- `transformProperty(property, schemaObject, options)` receives the generated IR property (`name`, `type`, `isOptional`, `isReadonly`, `comments`) and returns a new one.
- Returning `undefined` keeps the generated type or property.
- A result the generator cannot print fails with `CALLBACK_RESULT_UNREADABLE`, which names the callback and the schema path: a value that is no IR node (`{}`, `42`), IR that would not print as TypeScript (an empty union, a property without `name`, `type` or `comments`, a reference whose `name` is not identifiers joined by `.`, optionally after `typeof ` (`a b`, `A<B>`: type arguments go in `typeArguments`), or starts with a word TypeScript reads as no type name there (`keyof`, `infer`, `unique`, `readonly`, `new`, `typeof`, `import`, `let`, `yield` and the other strict mode reserved words), an index signature whose parameter type is not `string`, `number`, a reference, an indexed access, type text, a union of these or an intersection with one of them (`string & {}`), a block comment that contains `*/`), and empty type text. Type text is printed as written and not parsed (that would need the `typescript` package), so a syntax error in it, such as `"string |"`, shows when your project type-checks the output.

::: code-group

```ts [src/my-project.ts]
import openapiTS, { astToString, NULL, tsUnion } from "openapi-typesafe";

const ast = await openapiTS(mySchema, {
  irCallbacks: true,
  transform(schemaObject) {
    if (schemaObject.format === "date-time") {
      return schemaObject.nullable ? "Date | null" : "Date";
    }
  },
  postTransform(type, options) {
    return options.path?.endsWith("/id") ? tsUnion([type, NULL]) : undefined;
  },
  transformProperty(property) {
    return property.isOptional ? { ...property, isReadonly: true } : undefined;
  },
});
const contents = astToString(ast);
```

:::

#### Building and reading IR

- To build a type, use the helpers and constants (`tsUnion`, `tsIntersection`, `tsLiteral`,
  `tsRecord`, `tsNullable`, `tsOmit`, `tsWithRequired`, `oapiRef`, `STRING`, `NUMBER`, `NULL`,
  `UNKNOWN`, …) or return TypeScript type text as a string. These are the supported ways; the
  constructors inside the package (`dist/domain/ir/…`) are not part of the API.
- To change a property or a type you receive, spread it and replace fields:
  `{ ...property, isReadonly: true }`.
- The node types (`IrType`, `IrPropertySignature`, `IrDeclaration`, …) are exported for reading.
  A minor release may add a node kind, so a `switch` over `kind` needs a `default` branch that
  keeps an unknown node as it is (see [Versioning](./compatibility.md#versioning)).
- `encoding` on a string literal (`IrStringEncoding`) and `origin` on a raw type are printer details: leave
  `encoding` out (the printer writes JSON text) and never set `origin`.

### transform / postTransform

Use the `transform()` and `postTransform()` options to override the default Schema Object transformer with your own. This is useful for providing nonstandard modifications for specific parts of your schema.

- `transform()` runs **before** the conversion to TypeScript (you’re working with the original OpenAPI nodes)
- `postTransform()` runs **after** the conversion to TypeScript (you’re working with the generated IR type)

#### Example: `Date` types

For example, say your schema has the following property:

```yaml
properties:
  updated_at:
    type: string
    format: date-time
```

By default, openapiTS will generate `updated_at?: string;` because it’s not sure which format you want by `"date-time"` (formats are nonstandard and can be whatever you’d like). But we can enhance this by providing our own custom formatter, like so:

::: code-group

```ts [src/my-project.ts]
import openapiTS from "openapi-typesafe";

const ast = await openapiTS(mySchema, {
  irCallbacks: true,
  transform(schemaObject, metadata) {
    if (schemaObject.format === "date-time") {
      return schemaObject.nullable ? "Date | null" : "Date";
    }
  },
});
```

:::

That would result in the following change:

::: code-group

```ts [my-openapi-3-schema.d.ts]
updated_at?: string; // [!code --]
updated_at?: Date; // [!code ++]
```

:::

#### Example: `Blob` types

::: tip
[`binaryAsBlob: true`](/cli#binaryasblob) (`--binary-as-blob`) does this without a `transform`, also for
OpenAPI 3.1 `contentMediaType` and nullable schemas. The example below still shows how a `transform`
works.
:::

Another common transformation is for file uploads, where the `body` of a request is a `multipart/form-data` with some `Blob` fields. Here's an example schema:

::: code-group

```yaml [my-openapi-3-schema.yaml]
Body_file_upload:
  type: object
  properties:
    file:
      type: string
      format: binary
```

:::

Use the same pattern to transform the types:

::: code-group

```ts [src/my-project.ts]
import openapiTS from "openapi-typesafe";

const ast = await openapiTS(mySchema, {
  irCallbacks: true,
  transform(schemaObject, metadata) {
    if (schemaObject.format === "binary") {
      return schemaObject.nullable ? "Blob | null" : "Blob";
    }
  },
});
```

:::

Resultant diff with correctly-typed `file` property:

::: code-group

```ts [my-openapi-3-schema.d.ts]
file?: string; // [!code --]
file?: Blob; // [!code ++]
```

:::

#### Example: Add "?" token to property

It is not possible to create a property with the optional "?" token with the above `transform` functions. The transform function also accepts a different return object, which allows you to add a "?" token to a required property. Here's an example schema:

::: code-group

```yaml [my-openapi-3-schema.yaml]
Body_file_upload:
  type: object
  required: [file]
  properties:
    file:
      type: string
      format: binary
```

:::

Here we return an object with a schema property, which is the same as the above example, but we also add a `questionToken` property, which will add the "?" token to the property.

::: code-group

```ts [src/my-project.ts]
import openapiTS from "openapi-typesafe";

const ast = await openapiTS(mySchema, {
  irCallbacks: true,
  transform(schemaObject, metadata) {
    if (schemaObject.format === "binary") {
      return {
        schema: schemaObject.nullable ? "Blob | null" : "Blob",
        questionToken: true,
      };
    }
  },
});
```

:::

Resultant diff with correctly-typed `file` property and "?" token:

::: code-group

```ts [my-openapi-3-schema.d.ts]
file: string; // [!code --]
file?: Blob; // [!code ++]
```

:::

Any [Schema Object](https://spec.openapis.org/oas/latest.html#schema-object) present in your schema will be run through this formatter (even remote ones!). Also be sure to check the `metadata` parameter for additional context that may be helpful.

There are many other uses for this besides checking `format`. Because it can return TypeScript type text, you can produce any type you'd like (even your own custom types).

### transformProperty

Use the `transformProperty()` option to modify individual property signatures within Schema Objects. This is particularly useful for adding JSDoc comments, validation annotations, or modifying property-level attributes that can't be achieved with `transform` or `postTransform`.

- `transformProperty()` runs **after** type conversion but **before** JSDoc comments are added
- It receives the property (with `irCallbacks: true`, an IR property: `name`, `type`, `isOptional`, `isReadonly`, `comments`), the original schema object, and transformation options
- It returns a changed property, or `undefined` to leave the property unchanged

#### Example: JSDoc validation annotations

A common use case is adding validation annotations based on OpenAPI schema constraints:

::: code-group

```yaml [my-openapi-3-schema.yaml]
components:
  schemas:
    User:
      type: object
      properties:
        name:
          type: string
          minLength: 1
          pattern: "^[a-zA-Z0-9]+$"
        email:
          type: string
          format: email
        age:
          type: integer
          minimum: 0
          maximum: 120
      required: [name, email]
```

:::

::: code-group

```ts [src/my-project.ts]
import fs from "node:fs";
import openapiTS, { astToString } from "openapi-typesafe";

const ast = await openapiTS(mySchema, {
  irCallbacks: true,
  transformProperty(property, schemaObject) {
    // Add validation JSDoc tags based on schema constraints
    const constraints = schemaObject as Record<string, unknown>;
    const validationTags = ["minLength", "maxLength", "minimum", "maximum", "pattern", "format"]
      .filter((key) => constraints[key] !== undefined)
      .map((key) => `@${key} ${constraints[key]}`);
    if (validationTags.length === 0) {
      return undefined;
    }

    // A JSDoc block: the comment text goes between `/*` and `*/`
    const text = `*\n * ${validationTags.join("\n * ")}\n `;
    return { ...property, comments: [...property.comments, { kind: "block", text }] };
  },
});

const contents = astToString(ast);
fs.writeFileSync("./my-schema.ts", contents);
```

:::

This transforms the schema into TypeScript with validation annotations:

::: code-group

```ts [my-schema.d.ts]
export interface components {
  schemas: {
    User: {
      /**
       * @minLength 1
       * @pattern ^[a-zA-Z0-9]+$
       */
      name: string;
      /**
       * @format email
       */
      /** Format: email */
      email: string;
      /**
       * @minimum 0
       * @maximum 120
       */
      age?: number;
    };
  };
}
```

:::

The `transformProperty` function provides access to:
- `property`: The generated IR property (without `irCallbacks`, a TypeScript `PropertySignature` node; deprecated)
- `schemaObject`: The original OpenAPI Schema Object for this property
- `options`: Transformation context including path information and other utilities
