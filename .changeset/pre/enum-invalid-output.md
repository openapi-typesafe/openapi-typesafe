---
"openapi-typesafe": patch
---

Output that did not compile now compiles:

- `--enum`: empty values, quoted names, line breaks in descriptions, colliding member names and
  enums declared twice (upstream
  [#2807](https://github.com/openapi-ts/openapi-typescript/issues/2807),
  [#2812](https://github.com/openapi-ts/openapi-typescript/issues/2812),
  [#2614](https://github.com/openapi-ts/openapi-typescript/issues/2614),
  [#2838](https://github.com/openapi-ts/openapi-typescript/issues/2838)).
- `--enum-values`: readonly and nullable parents, arrays declared twice, colliding names, path item
  parameters, paths with a `number` parameter under `--path-params-as-types`, and locations that
  cannot hold the values (upstream
  [#2714](https://github.com/openapi-ts/openapi-typescript/issues/2714),
  [#2749](https://github.com/openapi-ts/openapi-typescript/issues/2749)).
- Generated names: a `--root-types` alias or an `--enum` enum that clashes with another declaration,
  a helper type or a global type the output uses gets a number (`Record_2`, `ApiPaths_2`), invalid
  characters and reserved words are handled, and `--make-paths-enum` names are unique
  (`GetUserByUserId`) (upstream
  [#2099](https://github.com/openapi-ts/openapi-typescript/issues/2099),
  [#2341](https://github.com/openapi-ts/openapi-typescript/issues/2341),
  [#2206](https://github.com/openapi-ts/openapi-typescript/issues/2206)).
- Discriminated unions whose members `allOf` them (upstream
  [#1665](https://github.com/openapi-ts/openapi-typescript/issues/1665)); an inherited discriminator
  property declared again is written once.
- `--path-params-as-types` where a template also matches a path of another type (upstream
  [#1752](https://github.com/openapi-ts/openapi-typescript/issues/1752)), and where all parameters
  of a path are `boolean`: such a path is written as the keys `"/flags/true"` and `"/flags/false"`.
- Operations with a repeated `operationId`: the first keeps the ID, each later one gets a number
  (`listItems2`).
- `--exclude-deprecated` keeps a deprecated component that kept output still references.
