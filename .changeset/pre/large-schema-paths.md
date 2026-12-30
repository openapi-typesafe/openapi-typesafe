---
"openapi-typesafe-fetch": patch
---

Type fixes of calls and options:

- Schemas with hundreds of paths no longer give TS2589 (upstream [#1882](https://github.com/openapi-ts/openapi-typescript/issues/1882)).
- `createClient<any>()` needs no init argument (upstream [#2526](https://github.com/openapi-ts/openapi-typescript/issues/2526)).
- The method types, such as `ClientMethod`, take the generated `interface paths` (upstream [#2267](https://github.com/openapi-ts/openapi-typescript/issues/2267)).
- A call whose method is typed `HttpMethod` (`client.request(method, path)`) takes the arguments of
  every operation; its path was `never` (upstream [#2178](https://github.com/openapi-ts/openapi-typescript/issues/2178)).
- A `parseAs` that may be left out, such as a wrapper's `{ parseAs?: "text" }` or
  `"text" | undefined`, types `data` as each body it may give; it was the JSON body only.
- `headers` accepts any iterable of `[name, value]` pairs, such as a `Map`.
- Every option accepts `undefined`, which counts as left out, so a wrapper that passes its own
  optional options on compiles with `exactOptionalPropertyTypes`. `style` and `explode` of
  `querySerializer` can be given one without the other.
