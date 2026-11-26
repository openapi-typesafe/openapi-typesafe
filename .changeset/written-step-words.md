---
"openapi-typesafe-migrate": patch
---

A manual step for a Makefile or a justfile names the word as the file writes it
(`$(BIN)/openapi-typescript`, `{{BIN}}/openapi-typescript`), not the masked form the tool reads
it in (`$_____/openapi-typescript`).
