---
"openapi-typesafe": patch
---

With default options, generation of a very large document such as Microsoft Graph takes about a
third less time than with openapi-typescript 7.13.0, and a small one too, since the TypeScript
compiler is no longer loaded. Documents of a few megabytes take about the same time. The numbers
are on the benchmarks page of the docs.
