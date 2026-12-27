---
"openapi-typesafe-migrate": patch
---

Makefile values with thousands of nested function calls, each followed by a word, are read much faster: a nest of `$(call …)` is read in time that grows linearly with its depth.
