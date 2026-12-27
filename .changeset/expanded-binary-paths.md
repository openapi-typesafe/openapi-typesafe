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

An expansion before the name (`$(X)openapi-typescript`, `"$(X)"/openapi-typescript`) gets a
manual step naming the whole word, in listed and in ignored files alike. A file of the package
under an expanded folder (`$(NM)/openapi-typescript/bin/cli.js`, `./$(NM)/…`, `{{NM}}/…`) gets
the same step in every form. A name glued to `$$(V)`, `$$$$(V)` or `$$$$V` in text that
`$(eval …)` reads keeps its glued-name step instead of a rename, and `openapi-typescript{{X}}/x`
names another path, so it gets no step. A shell substitution or parameter glued to a name
(`$(X)openapi-typescript`, `` `X`openapi-typescript ``, `${X}openapi-typescript`) gives a step
naming the whole word instead of a rename, and `openapi-fetch$(V)/x` names another path. A shell parameter before the name is read to its own end:
`$1openapi-typescript` gets a step, `$_openapi-typescript` names the variable `_openapi` and
gets none.
