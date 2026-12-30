---
"openapi-typesafe": patch
---

CommonJS consumers get types (`index.d.cts`), also without `esModuleInterop` (upstream
[#2047](https://github.com/openapi-ts/openapi-typescript/issues/2047),
[#2155](https://github.com/openapi-ts/openapi-typescript/issues/2155),
[#2342](https://github.com/openapi-ts/openapi-typescript/issues/2342)), and the declarations
type-check with TypeScript 7 and `skipLibCheck: false`.
