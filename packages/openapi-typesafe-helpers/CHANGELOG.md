# openapi-typesafe-helpers

This package is a fork of `openapi-typescript-helpers`. The entries above `0.1.0` are releases of openapi-typesafe-helpers; `0.1.0` and the entries below it are the upstream history up to the fork point (upstream commit `d46a319a`), with `openapi-typescript-helpers` versions.

## 1.0.1

### Patch Changes

- Updated dependencies []:
  - openapi-typesafe-fetch@1.0.1

## 1.0.0

### Major Changes

- [#18](https://github.com/openapi-typesafe/openapi-typesafe/pull/18) [`bfd3e60`](https://github.com/openapi-typesafe/openapi-typesafe/commit/bfd3e605bdbe240d7a8a327a59d8924781016fbd) Thanks [@fedorello](https://github.com/fedorello)! - First stable release of openapi-typesafe-helpers, the successor of openapi-typescript-helpers
  0.1.0. From 1.0 the package follows semver.

  Changes that can need work when you move from openapi-typescript-helpers 0.1.0:
  - `engines.node` is `>=22`.
  - `HttpMethod` includes `"query"`: a hand-written `Record<HttpMethod, …>` needs a `query` entry.
  - `SuccessResponse`, `ErrorResponse`, `SuccessResponseJSON` and `ErrorResponseJSON` of an operation
    that is a type parameter (`Op extends { responses: any }`) no longer fit any type: check the
    value before you use it. Callers still get the types of their operations.
  - `SuccessResponseJSON` and `ErrorResponseJSON` no longer give the whole `content` map of a response
    whose media types do not end in `/json`: they give the schema of any JSON media type
    (`application/problem+json`), `string` for an error that is not JSON, and nothing for a success
    that is not JSON. Code that indexed the map (`error["text/html"]`) must use the value itself.
  - `Readable` and `Writable` keep a tuple as a tuple; it became an array, so a plain array no longer
    fits it.
  - `openapi-typesafe-fetch` declares the helper types in its `helpers` entry, and this package
    re-exports them, so it depends on the client. A library built with `declaration: true` under
    Yarn PnP that depends only on this package, and exports an inferred type that prints a helper
    type, gets `import("openapi-typesafe-fetch/helpers")` in its declarations: add
    `openapi-typesafe-fetch` to its dependencies, or annotate the type.

### Patch Changes

- [#16](https://github.com/openapi-typesafe/openapi-typesafe/pull/16) [`cd79dbd`](https://github.com/openapi-typesafe/openapi-typesafe/commit/cd79dbd39d33dc913ec101a4c46560dff801da4e) Thanks [@fedorello](https://github.com/fedorello)! - The type declarations keep their JSDoc, so editors show descriptions and mark deprecated exports.

- [#103](https://github.com/openapi-typesafe/openapi-typesafe/pull/103) [`091b864`](https://github.com/openapi-typesafe/openapi-typesafe/commit/091b864cdb6dd9e1ff5810d4d44cebee8a01a721) Thanks [@fedorello](https://github.com/fedorello)! - Response types (`data`, `error`, `SuccessResponse`, `ErrorResponse` and their `JSON` forms) follow
  what the client returns:
  - With no 2XX response, `data` is typed with the `default` response, not `undefined` (upstream
    [#1862](https://github.com/openapi-ts/openapi-typescript/issues/1862)).
  - A status is a success or an error by its first digit, as `response.ok` reads it: a declared 205,
    208 or 226 types `data`, and a 419 or a 3XX types `error`; they were left out. New helper types
    `SuccessStatusKey` and `ErrorStatusKey`.
  - A union of paths or of operations gives the union of each one's types; `error` was `undefined`,
    and a path without a response body lost the `data` of the others.
  - A client made with ``createClient<paths, `${string}/json`>()`` and the JSON helpers take every
    JSON media type (`application/problem+json`, `application/json; charset=utf-8`). A response that is
    not JSON no longer adds its whole `content` map: an error is a `string`, a success is left out.
  - Code generic in the path can assign the types to the response bodies; it failed with TS2322.
  - Hand-written types with an optional status (`404?:`) or optional `responses` keep their bodies.

- [#60](https://github.com/openapi-typesafe/openapi-typesafe/pull/60) [`fc5608a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fc5608afc7bb1ece3bb4201ff95e5ff3421a1dc1) Thanks [@fedorello](https://github.com/fedorello)! - `PathsWithMethod<Paths, HttpMethod>` is every path that has some method; it was `never` (upstream
  [#2178](https://github.com/openapi-ts/openapi-typescript/issues/2178)).

- [`d5dcbb3`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d5dcbb3f38e4d583334977c50db92461085d4a11) Thanks [@fedorello](https://github.com/fedorello)! - `Readable` and `Writable` keep arrays, tuples, brands, `allOf` members, optional `null` and function
  types such as `Blob` methods (upstream [#2615](https://github.com/openapi-ts/openapi-typescript/issues/2615), [#2620](https://github.com/openapi-ts/openapi-typescript/issues/2620), [#2632](https://github.com/openapi-ts/openapi-typescript/issues/2632), [#2717](https://github.com/openapi-ts/openapi-typescript/issues/2717), [#2765](https://github.com/openapi-ts/openapi-typescript/issues/2765)).

  They also keep properties typed `any`, which hand-written types and transform hooks can have:
  `Writable` typed them `undefined`, so a request body with such a property failed to compile.
- Updated dependencies [[`bfd3e60`](https://github.com/openapi-typesafe/openapi-typesafe/commit/bfd3e605bdbe240d7a8a327a59d8924781016fbd), [`b775891`](https://github.com/openapi-typesafe/openapi-typesafe/commit/b775891e2ac748aeab4cb3106c1df44a0b7ddf30), [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01), [`5837bac`](https://github.com/openapi-typesafe/openapi-typesafe/commit/5837baca3bbcd58bd132622d9a4723e97bc5a9bc), [`cff72cd`](https://github.com/openapi-typesafe/openapi-typesafe/commit/cff72cd19bf7a68429f302e0ece79304fcb6ba5c), [`091b864`](https://github.com/openapi-typesafe/openapi-typesafe/commit/091b864cdb6dd9e1ff5810d4d44cebee8a01a721), [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01), [`551c058`](https://github.com/openapi-typesafe/openapi-typesafe/commit/551c05889d32eaf1d328111e5c4d167e0337e5a4)]:
  - openapi-typesafe-fetch@1.0.0

## 1.0.0-rc.19

### Patch Changes

- Updated dependencies []:
  - openapi-typesafe-fetch@1.0.0-rc.19

## 1.0.0-rc.18

### Patch Changes

- Updated dependencies []:
  - openapi-typesafe-fetch@1.0.0-rc.18

## 1.0.0-rc.17

### Patch Changes

- Updated dependencies [[`fff4e9a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fff4e9acd6ef023aaef2e81161a8d8420a60dab7), [`fff4e9a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fff4e9acd6ef023aaef2e81161a8d8420a60dab7), [`fff4e9a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fff4e9acd6ef023aaef2e81161a8d8420a60dab7)]:
  - openapi-typesafe-fetch@1.0.0-rc.17

## 1.0.0-rc.16

### Patch Changes

- Updated dependencies [[`ee1a060`](https://github.com/openapi-typesafe/openapi-typesafe/commit/ee1a060b07052b66f231304ee49da986b69be756), [`ee1a060`](https://github.com/openapi-typesafe/openapi-typesafe/commit/ee1a060b07052b66f231304ee49da986b69be756), [`ee1a060`](https://github.com/openapi-typesafe/openapi-typesafe/commit/ee1a060b07052b66f231304ee49da986b69be756)]:
  - openapi-typesafe-fetch@1.0.0-rc.16

## 1.0.0-rc.15

### Patch Changes

- [#163](https://github.com/openapi-typesafe/openapi-typesafe/pull/163) [`19d10c1`](https://github.com/openapi-typesafe/openapi-typesafe/commit/19d10c1e0b7be1e24a694657b46d92fae1da63e8) Thanks [@fedorello](https://github.com/fedorello)! - A hand-written response map with only an index signature over statuses
  (`responses: Record<string, Pet>`, `{ [status: number]: Pet }`) types `data` and `error` by its
  value, as any status may answer with it. Both were `never`. `Record<string, any>` gives `any`, as
  `createClient<any>()` does, and code generic in its operation still reads such a map as `unknown`.
  Generated types always name their statuses and are not affected.
- Updated dependencies [[`19d10c1`](https://github.com/openapi-typesafe/openapi-typesafe/commit/19d10c1e0b7be1e24a694657b46d92fae1da63e8), [`19d10c1`](https://github.com/openapi-typesafe/openapi-typesafe/commit/19d10c1e0b7be1e24a694657b46d92fae1da63e8)]:
  - openapi-typesafe-fetch@1.0.0-rc.15

## 1.0.0-rc.14

### Patch Changes

- [#152](https://github.com/openapi-typesafe/openapi-typesafe/pull/152) [`d5ab7b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d5ab7b5df23c305ce1049a37c4be45c0482e3e59) Thanks [@fedorello](https://github.com/fedorello)! - Code generic in its paths or its operation no longer gets `data` and `error` that fit any type.
  With `Paths extends Record<string, any>`, `Paths extends Record<string, Record<HttpMethod, {}>>`,
  `Op extends { responses: any }` or `Op extends OperationObject`, the response types are `unknown`
  inside such code, so it must check a value before it uses it; its callers still get the bodies of
  their operations. Generic code should name a result's types by `FetchResponse<…>["data"]` and
  `FetchResponse<…>["error"]`, as `Readable<ErrorResponse<ResponseObjectMap<Op>>>` no longer relates
  to them.

- [#152](https://github.com/openapi-typesafe/openapi-typesafe/pull/152) [`d5ab7b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d5ab7b5df23c305ce1049a37c4be45c0482e3e59) Thanks [@fedorello](https://github.com/fedorello)! - An operation whose `responses` may be `undefined` or is optional (`responses?: …`), as hand-written
  types may have, keeps the bodies of its responses: `data` was `undefined`. `ResponseObjectMap` of
  it is the map without `undefined`.
- Updated dependencies [[`d5ab7b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d5ab7b5df23c305ce1049a37c4be45c0482e3e59), [`d5ab7b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d5ab7b5df23c305ce1049a37c4be45c0482e3e59), [`d5ab7b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d5ab7b5df23c305ce1049a37c4be45c0482e3e59)]:
  - openapi-typesafe-fetch@1.0.0-rc.14

## 1.0.0-rc.13

### Patch Changes

- [#145](https://github.com/openapi-typesafe/openapi-typesafe/pull/145) [`d539f22`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d539f227cad586e0946793c4dab552544a27a00a) Thanks [@fedorello](https://github.com/fedorello)! - The response types of an operation that is a type parameter are checked again. In code generic
  in the paths (a function that takes any `Client<Paths>`), `data` and `error` of a call could be
  assigned to any type, such as a `number`, and an annotated result became `undefined` for every
  caller. `SuccessResponse`, `ErrorResponse`, `SuccessResponseJSON` and `ErrorResponseJSON` of a
  generic operation could be assigned to any type too. Callers still get the bodies of their
  paths. `ResponseObjectMap` of a type without `responses` is now `never` instead of `unknown`.
- Updated dependencies [[`d539f22`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d539f227cad586e0946793c4dab552544a27a00a), [`d539f22`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d539f227cad586e0946793c4dab552544a27a00a), [`d539f22`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d539f227cad586e0946793c4dab552544a27a00a)]:
  - openapi-typesafe-fetch@1.0.0-rc.13

## 1.0.0-rc.12

### Patch Changes

- [#136](https://github.com/openapi-typesafe/openapi-typesafe/pull/136) [`68ce29a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/68ce29ad4b8f8490d38990af62bbc830b54df015) Thanks [@fedorello](https://github.com/fedorello)! - `SuccessResponseJSON` and `ErrorResponseJSON` of a union of operations are the union of each
  operation's JSON bodies again. Before, only the status codes the operations share counted, so
  `ErrorResponseJSON<OpA | OpB>` could gain a `string` that neither operation has alone.
- Updated dependencies [[`68ce29a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/68ce29ad4b8f8490d38990af62bbc830b54df015), [`68ce29a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/68ce29ad4b8f8490d38990af62bbc830b54df015)]:
  - openapi-typesafe-fetch@1.0.0-rc.12

## 1.0.0-rc.11

### Patch Changes

- [#128](https://github.com/openapi-typesafe/openapi-typesafe/pull/128) [`fad3163`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fad31635ed28508082d59c2e0a3ba6e881b20d02) Thanks [@fedorello](https://github.com/fedorello)! - A `json` inside the parameters of a media type no longer makes it a JSON media type in the types,
  as at runtime: an error declared as `text/plain; profile=urn:a+json` or
  `message/http; msgtype=application/json` is typed as the text (`string`) the client returns, and
  `JSONLike`, `RequestBodyJSON`, `SuccessResponseJSON` and `ErrorResponseJSON` leave such media
  types out. Only the media type before the `;` counts, for media ranges (`text/*`) too.
- Updated dependencies [[`fad3163`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fad31635ed28508082d59c2e0a3ba6e881b20d02), [`fad3163`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fad31635ed28508082d59c2e0a3ba6e881b20d02), [`fad3163`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fad31635ed28508082d59c2e0a3ba6e881b20d02)]:
  - openapi-typesafe-fetch@1.0.0-rc.11

## 1.0.0-rc.10

### Patch Changes

- Updated dependencies [[`e635904`](https://github.com/openapi-typesafe/openapi-typesafe/commit/e6359045a637d6edd0addf58b6703aabb2f3fceb), [`e635904`](https://github.com/openapi-typesafe/openapi-typesafe/commit/e6359045a637d6edd0addf58b6703aabb2f3fceb)]:
  - openapi-typesafe-fetch@1.0.0-rc.10

## 1.0.0-rc.9

### Patch Changes

- [#112](https://github.com/openapi-typesafe/openapi-typesafe/pull/112) [`05886b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/05886b5b8fdbb832f58abd12b9f8c741b0c73ad2) Thanks [@fedorello](https://github.com/fedorello)! - Code that is generic in the path compiles again. `SuccessResponse`, `ErrorResponse`,
  `ErrorResponseJSON` and the `data` and `error` of `FetchResponse` for `Paths[Path]` gave the whole
  `responses` map next to the response bodies, so assigning them to the bodies failed with TS2322.
  They give the bodies now. This also fixes the error type of hook wrappers generic in the path.
- Updated dependencies [[`05886b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/05886b5b8fdbb832f58abd12b9f8c741b0c73ad2), [`05886b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/05886b5b8fdbb832f58abd12b9f8c741b0c73ad2), [`05886b5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/05886b5b8fdbb832f58abd12b9f8c741b0c73ad2)]:
  - openapi-typesafe-fetch@1.0.0-rc.9

## 1.0.0-rc.8

### Patch Changes

- [#103](https://github.com/openapi-typesafe/openapi-typesafe/pull/103) [`091b864`](https://github.com/openapi-typesafe/openapi-typesafe/commit/091b864cdb6dd9e1ff5810d4d44cebee8a01a721) Thanks [@fedorello](https://github.com/fedorello)! - `createClient<any>()` types `data` and `error` as `any` again; they were `never`, so
  `if (error)` made the whole result `never`. `SuccessResponse<any>` and `ErrorResponse<any>` are
  `any` too.

- [#103](https://github.com/openapi-typesafe/openapi-typesafe/pull/103) [`091b864`](https://github.com/openapi-typesafe/openapi-typesafe/commit/091b864cdb6dd9e1ff5810d4d44cebee8a01a721) Thanks [@fedorello](https://github.com/fedorello)! - Response types follow what the client returns. `ErrorResponseJSON`, `SuccessResponseJSON` and the
  `data` and `error` of a client made with ``createClient<paths, `${string}/json`>()`` keep a
  JSON body of any JSON media type: an `application/problem+json` error, an
  `application/vnd.api+json` success and `application/json; charset=utf-8` bodies were left out,
  so the error could be `never` or miss a status. An error that is not JSON, such as the HTML page
  of a proxy, is typed `string`, the text the client returns, instead of being left out.
- Updated dependencies [[`091b864`](https://github.com/openapi-typesafe/openapi-typesafe/commit/091b864cdb6dd9e1ff5810d4d44cebee8a01a721), [`091b864`](https://github.com/openapi-typesafe/openapi-typesafe/commit/091b864cdb6dd9e1ff5810d4d44cebee8a01a721), [`091b864`](https://github.com/openapi-typesafe/openapi-typesafe/commit/091b864cdb6dd9e1ff5810d4d44cebee8a01a721), [`091b864`](https://github.com/openapi-typesafe/openapi-typesafe/commit/091b864cdb6dd9e1ff5810d4d44cebee8a01a721)]:
  - openapi-typesafe-fetch@1.0.0-rc.8

## 1.0.0-rc.7

### Patch Changes

- [#96](https://github.com/openapi-typesafe/openapi-typesafe/pull/96) [`171fa71`](https://github.com/openapi-typesafe/openapi-typesafe/commit/171fa71311107e4e26a9ae7a62b431662fb13de5) Thanks [@fedorello](https://github.com/fedorello)! - `SuccessResponseJSON`, `ErrorResponseJSON` and the `data` and `error` of a client made with
  ``createClient<paths, `${string}/json`>()`` leave out a response that has no JSON media type. It
  added its whole `content` map, so a `text/html` 500 typed the error as `{ "text/html": string }`,
  a value the client never returns.
- Updated dependencies [[`171fa71`](https://github.com/openapi-typesafe/openapi-typesafe/commit/171fa71311107e4e26a9ae7a62b431662fb13de5), [`171fa71`](https://github.com/openapi-typesafe/openapi-typesafe/commit/171fa71311107e4e26a9ae7a62b431662fb13de5), [`171fa71`](https://github.com/openapi-typesafe/openapi-typesafe/commit/171fa71311107e4e26a9ae7a62b431662fb13de5)]:
  - openapi-typesafe-fetch@1.0.0-rc.7

## 1.0.0-rc.6

### Patch Changes

- Updated dependencies [[`dfb0fe3`](https://github.com/openapi-typesafe/openapi-typesafe/commit/dfb0fe3c61a75d2b8ca512577f4b699049171a64)]:
  - openapi-typesafe-fetch@1.0.0-rc.6

## 1.0.0-rc.5

### Patch Changes

- Updated dependencies [[`0f0792b`](https://github.com/openapi-typesafe/openapi-typesafe/commit/0f0792b8efa4f5139653cd285455f7d6165ddb95), [`fbaded2`](https://github.com/openapi-typesafe/openapi-typesafe/commit/fbaded241385d032d5b28d2c93d5e0a7d6ae292b), [`0f0792b`](https://github.com/openapi-typesafe/openapi-typesafe/commit/0f0792b8efa4f5139653cd285455f7d6165ddb95), [`0f0792b`](https://github.com/openapi-typesafe/openapi-typesafe/commit/0f0792b8efa4f5139653cd285455f7d6165ddb95), [`0f0792b`](https://github.com/openapi-typesafe/openapi-typesafe/commit/0f0792b8efa4f5139653cd285455f7d6165ddb95), [`0f0792b`](https://github.com/openapi-typesafe/openapi-typesafe/commit/0f0792b8efa4f5139653cd285455f7d6165ddb95), [`0f0792b`](https://github.com/openapi-typesafe/openapi-typesafe/commit/0f0792b8efa4f5139653cd285455f7d6165ddb95), [`a74608e`](https://github.com/openapi-typesafe/openapi-typesafe/commit/a74608ec36b0a938594e0d0fac10c9fb222c1742), [`0f0792b`](https://github.com/openapi-typesafe/openapi-typesafe/commit/0f0792b8efa4f5139653cd285455f7d6165ddb95)]:
  - openapi-typesafe-fetch@1.0.0-rc.5

## 1.0.0-rc.4

### Patch Changes

- [#48](https://github.com/openapi-typesafe/openapi-typesafe/pull/48) [`cff72cd`](https://github.com/openapi-typesafe/openapi-typesafe/commit/cff72cd19bf7a68429f302e0ece79304fcb6ba5c) Thanks [@fedorello](https://github.com/fedorello)! - A call with a union of paths (`client.GET(path)` with `path: "/a" | "/b"`) types `data` and
  `error` as the union of each operation's types. In openapi-fetch a path without a response body
  typed `data` as its content map, and a path with only a `default` response typed it `undefined`.
  `SuccessResponse` and `ErrorResponse` of a union of response maps are the union of each map's
  responses.
- Updated dependencies [[`bc4d41d`](https://github.com/openapi-typesafe/openapi-typesafe/commit/bc4d41d870d13fdb5eb1303744e5235308cdc2bb), [`1c8af0d`](https://github.com/openapi-typesafe/openapi-typesafe/commit/1c8af0dc371ae8be5b595b055ee1ebc53916088f), [`2afc816`](https://github.com/openapi-typesafe/openapi-typesafe/commit/2afc816881dab23d3dd8fe4d1a2d20456dd917f8), [`cff72cd`](https://github.com/openapi-typesafe/openapi-typesafe/commit/cff72cd19bf7a68429f302e0ece79304fcb6ba5c), [`bc4d41d`](https://github.com/openapi-typesafe/openapi-typesafe/commit/bc4d41d870d13fdb5eb1303744e5235308cdc2bb), [`1c8af0d`](https://github.com/openapi-typesafe/openapi-typesafe/commit/1c8af0dc371ae8be5b595b055ee1ebc53916088f), [`cff72cd`](https://github.com/openapi-typesafe/openapi-typesafe/commit/cff72cd19bf7a68429f302e0ece79304fcb6ba5c)]:
  - openapi-typesafe-fetch@1.0.0-rc.4

## 1.0.0-rc.3

No changes in this release.

## 1.0.0-rc.2

### Major Changes

- [#18](https://github.com/openapi-typesafe/openapi-typesafe/pull/18) [`bfd3e60`](https://github.com/openapi-typesafe/openapi-typesafe/commit/bfd3e605bdbe240d7a8a327a59d8924781016fbd) Thanks [@fedorello](https://github.com/fedorello)! - First stable release of openapi-typesafe-helpers, the successor of openapi-typescript-helpers
  0.1.0. From 1.0 the package follows semver.

  Changes that can need work when you move from openapi-typescript-helpers 0.1.0:
  - `engines.node` is `>=22`.
  - `HttpMethod` includes `"query"`: a hand-written `Record<HttpMethod, …>` needs a `query` entry.

### Patch Changes

- [#16](https://github.com/openapi-typesafe/openapi-typesafe/pull/16) [`cd79dbd`](https://github.com/openapi-typesafe/openapi-typesafe/commit/cd79dbd39d33dc913ec101a4c46560dff801da4e) Thanks [@fedorello](https://github.com/fedorello)! - The type declarations keep their JSDoc, so editors show descriptions and mark deprecated exports.

## 1.0.0-rc.1

### Patch Changes

- [#9](https://github.com/openapi-typesafe/openapi-typesafe/pull/9) [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01) Thanks [@fedorello](https://github.com/fedorello)! - An operation that declares no 2XX response types `data` with its `default` response, which covers
  every undeclared status, successes too. `data` was `never` (upstream [#1862](https://github.com/openapi-typesafe/openapi-typesafe/issues/1862)). `SuccessResponse`
  follows the same rule. With a 2XX response declared, `default` still types only `error`.

- [#9](https://github.com/openapi-typesafe/openapi-typesafe/pull/9) [`14494f5`](https://github.com/openapi-typesafe/openapi-typesafe/commit/14494f5553575d15ad8f4d54f59ddabddb3a3e01) Thanks [@fedorello](https://github.com/fedorello)! - `Parameters<typeof $api.queryOptions>` (and of `useQuery`, `useSuspenseQuery` and the fetch
  client's `request`) takes the arguments of every operation; its path was `never` (upstream [#2178](https://github.com/openapi-typesafe/openapi-typesafe/issues/2178)).
  `PathsWithMethod<paths, HttpMethod>` is now every path that has some method; a known method or set
  of methods still gives the paths that have each of them, as before. Code that is generic in the
  paths, such as swr-openapi's hooks, compiles as with openapi-typescript's helpers. The init in those parameters is required when some operation
  requires one (`IsInitOptional`), so a helper passes `{}` for a path that needs none. A single call
  is checked as before, also with a union of paths or methods.
  `ReturnType` of these generic functions stays `any`; the `queryOptions` docs show what to use.

## 1.0.0-rc.0

### Minor Changes

- [`551c058`](https://github.com/openapi-typesafe/openapi-typesafe/commit/551c05889d32eaf1d328111e5c4d167e0337e5a4) Thanks [@fedorello](https://github.com/fedorello)! - The OpenAPI 3.2 `QUERY` method: `HttpMethod` includes `"query"`, the fetch client has
  `client.QUERY(url, { body })` (also through `request("query", …)` and the path-based client), and
  the react-query hooks accept `"query"`. A `Record<HttpMethod, …>` written by hand needs a `query`
  entry. The path-based client maps only HTTP method keys, so `parameters` no longer shows up as a
  `PARAMETERS()` call that always failed.

### Patch Changes

- [`e49344a`](https://github.com/openapi-typesafe/openapi-typesafe/commit/e49344a208fb3bb38cd86f62c1395f8f7ca950f6) Thanks [@fedorello](https://github.com/fedorello)! - Packages contain only their build output, sources for source maps, the CLI, and the README, license and changelog. Coverage reports, local logs and tool configs are no longer packed.

- [`63275f8`](https://github.com/openapi-typesafe/openapi-typesafe/commit/63275f86ff7ba855338f09f87fb9567c8ed91300) Thanks [@fedorello](https://github.com/fedorello)! - `Readable` and `Writable` keep function types as they are. Before, they mapped a `Blob` or a `Date`
  in response data into an object whose methods could not be called, so `data.file.arrayBuffer()`
  did not type check. The helper types that `--read-write-markers` writes into the output change the
  same way. See ADR-014, decision 6.

- [`d5dcbb3`](https://github.com/openapi-typesafe/openapi-typesafe/commit/d5dcbb3f38e4d583334977c50db92461085d4a11) Thanks [@fedorello](https://github.com/fedorello)! - `Readable` and `Writable` keep the shape of types without markers: readonly arrays stay arrays, tuples stay tuples, branded primitives (`string & { __brand }`) stay as they are, `allOf` arrays keep the properties of every member (so unions narrow again), and an optional `null` property is no longer dropped from request bodies. The `--read-write-markers` output carries the same fixed helpers (ADR-014). Fixes upstream [#2615](https://github.com/openapi-typesafe/openapi-typesafe/issues/2615), [#2620](https://github.com/openapi-typesafe/openapi-typesafe/issues/2620), [#2632](https://github.com/openapi-typesafe/openapi-typesafe/issues/2632), [#2717](https://github.com/openapi-typesafe/openapi-typesafe/issues/2717), [#2765](https://github.com/openapi-typesafe/openapi-typesafe/issues/2765).

## 0.1.0

### Minor Changes

- [#2549](https://github.com/openapi-ts/openapi-typescript/pull/2549) [`a690e52`](https://github.com/openapi-ts/openapi-typescript/commit/a690e526b7693479bc2f2f002d71a020fa5e4e16) Thanks [@abumalick](https://github.com/abumalick)! - Add readOnly/writeOnly support via `--read-write-markers` flag. When enabled, readOnly properties are wrapped with `$Read<T>` and writeOnly properties with `$Write<T>`. openapi-fetch uses `Readable<T>` and `Writable<T>` helpers to exclude these properties from responses and request bodies respectively.

## 0.0.15

### Patch Changes

- [#1937](https://github.com/openapi-ts/openapi-typescript/pull/1937) [`06163a2`](https://github.com/openapi-ts/openapi-typescript/commit/06163a2030eaf8d0579f624d86481e1205aef396) Thanks [@DjordyKoert](https://github.com/DjordyKoert)! - client data & error now return a union of possible types

## 0.0.14

### Patch Changes

- [#1948](https://github.com/openapi-ts/openapi-typescript/pull/1948) [`abfad56`](https://github.com/openapi-ts/openapi-typescript/commit/abfad5659183f95f705598dc52ae2dfe7a18ec04) Thanks [@piousdeer](https://github.com/piousdeer)! - fix SuccessResponseJSON, ErrorResponseJSON and RequestBodyJSON helpers

## 0.0.13

### Patch Changes

- [#1871](https://github.com/openapi-ts/openapi-typescript/pull/1871) [`bd88568`](https://github.com/openapi-ts/openapi-typescript/commit/bd8856854eaaf213b96d04b9eb130db1695bb1f1) Thanks [@brunolca](https://github.com/brunolca)! - fix SuccessResponseJSON and ErrorResponseJSON helpers

## 0.0.12

### Patch Changes

- [#1833](https://github.com/openapi-ts/openapi-typescript/pull/1833) [`cec023d`](https://github.com/openapi-ts/openapi-typescript/commit/cec023d3461c79ca355a88366949d0f6382e4e2a) Thanks [@ngraef](https://github.com/ngraef)! - Fix identification of required properties when `strictNullChecks` is disabled

## 0.0.11

### Patch Changes

- [#1788](https://github.com/openapi-ts/openapi-typescript/pull/1788) [`bcc9222`](https://github.com/openapi-ts/openapi-typescript/commit/bcc92223c83ba074316e17534a173fee8da9cd41) Thanks [@yukukotani](https://github.com/yukukotani)! - keep index.d.cts in npm distribution

## 0.0.10

### Patch Changes

- [#1717](https://github.com/openapi-ts/openapi-typescript/pull/1717) [`335530c`](https://github.com/openapi-ts/openapi-typescript/commit/335530c4f8f966d0154f19504585c462f5f5a409) Thanks [@kerwanp](https://github.com/kerwanp)! - Ignore configuration files in published package

## 0.0.9

### Patch Changes

- Improved handling of `SuccessResponse<T>` and `ErrorResponse<T>`
- Changed handling of `ErrorResponse<T>` to produce one and only one error type (rather than an impossible union)

## 0.0.8

### Patch Changes

- [#1610](https://github.com/openapi-ts/openapi-typescript/pull/1610) [`cc8073b`](https://github.com/openapi-ts/openapi-typescript/commit/cc8073b3ee42e7aaa546a9c6a0553c300d8882de) Thanks [@illright](https://github.com/illright)! - Fix data/error discrimination when there are empty-body errors

- [#1559](https://github.com/openapi-ts/openapi-typescript/pull/1559) [`6fe2c85`](https://github.com/openapi-ts/openapi-typescript/commit/6fe2c856331e910b9c8376fc151d63028dcfba11) Thanks [@drwpow](https://github.com/drwpow)! - Simplify build

## 0.0.7

### Patch Changes

- [#1479](https://github.com/openapi-ts/openapi-typescript/pull/1479) [`c6d945b`](https://github.com/openapi-ts/openapi-typescript/commit/c6d945be717bb3999178fb3a77292e41e1b7ab80) Thanks [@darwish](https://github.com/darwish)! - Fixed build of openapi-typescript-helpers for CommonJS environments

## 0.0.6

### Patch Changes

- [#1458](https://github.com/openapi-ts/openapi-typescript/pull/1458) [`23517a2`](https://github.com/openapi-ts/openapi-typescript/commit/23517a2c2ab94d49085391130cd7d11f4da33cfb) Thanks [@drwpow](https://github.com/drwpow)! - Add RequestBodyJSON helper

## 0.0.5

### Patch Changes

- [#1456](https://github.com/openapi-ts/openapi-typescript/pull/1456) [`5be2082`](https://github.com/openapi-ts/openapi-typescript/commit/5be20827334c60e53222445561b9cfc526f4f6a9) Thanks [@drwpow](https://github.com/drwpow)! - Add SuccessResponseJSON, ErrorResponseJSON helpers

## 0.0.4

### Patch Changes

- [#1366](https://github.com/openapi-ts/openapi-typescript/pull/1366) [`04dbd6d`](https://github.com/openapi-ts/openapi-typescript/commit/04dbd6d84fffd1d88300421bae25e946f1c303da) Thanks [@drwpow](https://github.com/drwpow)! - Add HasRequiredKeys<T> helper

## 0.0.3

### Patch Changes

- [#1357](https://github.com/openapi-ts/openapi-typescript/pull/1357) [`996e51e`](https://github.com/openapi-ts/openapi-typescript/commit/996e51e9b475f4818af77301ed5c0ab458736cb9) Thanks [@muttonchop](https://github.com/muttonchop)! - adds 500-511 error status codes

## 0.0.2

### Patch Changes

- [#1326](https://github.com/openapi-ts/openapi-typescript/pull/1326) [`e63a345`](https://github.com/openapi-ts/openapi-typescript/commit/e63a34561c8137c4cfdef858a2272be32960ca4f) Thanks [@drwpow](https://github.com/drwpow)! - Fix type bug

## 0.0.0

Initial release
