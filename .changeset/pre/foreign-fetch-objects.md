---
"openapi-typesafe-fetch": patch
---

`Request`, `Response`, `Headers`, `FormData`, `Blob`, `File`, `ReadableStream` and `Error` objects
from `undici` or another realm (iframe, `node:vm`, Jest) are accepted, in options, as bodies and
from middleware. The client used `instanceof`, so it rejected them, dropped their headers or sent
them as `{}` (upstream [#1847](https://github.com/openapi-ts/openapi-typescript/issues/1847), [#2562](https://github.com/openapi-ts/openapi-typescript/issues/2562), [#2637](https://github.com/openapi-ts/openapi-typescript/issues/2637)).
