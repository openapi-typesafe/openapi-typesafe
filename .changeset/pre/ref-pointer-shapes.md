---
"openapi-typesafe": patch
---

A `$ref` into a part of another schema or operation compiles and has the type it points at. These
did not compile:

- through an optional or nullable property
  (`#/components/schemas/Pet/properties/owner/properties/name`), also where `Pet` has a
  `discriminator`, `oneOf` or `anyOf`;
- into `items`, `prefixItems`, `allOf/0`, `oneOf/0`, `patternProperties` or `unevaluatedProperties`,
  and into the `schema` or `content` of a parameter or header;
- to a parameter of another operation (`#/paths/~1a/get/parameters/0`) whose location has only
  optional parameters;
- with `--path-params-as-types`, into a path with a `number` or `boolean` parameter;
- with `--exclude-deprecated`, to a property it leaves out;
- to a key with `~`, `/` or `%` in another file.

A `$ref` to `#/$defs/<name>` is no longer `never` (upstream
[#2664](https://github.com/openapi-ts/openapi-typescript/issues/2664)).
