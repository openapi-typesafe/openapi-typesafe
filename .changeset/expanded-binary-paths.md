---
"openapi-typesafe-migrate": patch
---

An old package name followed by a make or shell expansion (`openapi-typescript$(V)`,
`openapi-typescript${EXT}`) or a justfile interpolation (`openapi-typescript{{V}}`) now gets a
manual step, in listed files and in ignored files that a Makefile includes, since with the
variable empty it runs the generator. A path to the generator's binary whose folder is an
expansion (`$NODE_BIN/openapi-typescript`, `$(BIN)/openapi-typescript`,
`$$PWD/node_modules/.bin/openapi-typescript`) is read as any path is: it is renamed where the
tool can, and gets a manual step elsewhere. An ignored file is read with its continued lines
joined, as make reads it.
