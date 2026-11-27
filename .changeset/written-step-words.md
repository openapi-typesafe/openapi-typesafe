---
"openapi-typesafe-migrate": patch
---

A manual step for a Makefile or a justfile names the word as the file writes it
(`$(BIN)/openapi-typescript`, `{{BIN}}/openapi-typescript`), not the masked form the tool reads
it in (`$_____/openapi-typescript`). A step names the whole word, an expansion glued after the
name too (`openapi-typescript$(V)`, `openapi-typescript{{V}}`), also for an ignored file that a
Makefile includes (`$(X)/openapi-typescript`, not `/openapi-typescript`).

Windows paths keep their backslashes (`$(T)\openapi-typescript.cmd`), a word after a command
substitution keeps it (`$(npm bin)/openapi-typescript`), and naming the words of many quoted
`sh -c` lines takes time in step with their number.
