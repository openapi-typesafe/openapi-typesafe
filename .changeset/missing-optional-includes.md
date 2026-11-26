---
"openapi-typesafe-migrate": patch
---

A file that an include names and that is not on disk now adds nothing, as in make: `-include
.env`, `sinclude .env`, `include .env` (make stops there before any recipe runs),
`-include $(wildcard .env)` and the `ifneq (,$(wildcard ./.env))` guard. A Makefile with one
of them and `DC := docker compose` no longer gets a manual step for `$(DC) exec -it`, and a
large Makefile that names no old package is no longer read. A file that is on disk but not in
the project list (an ignored `.env`, or a file that `include mk/*.mk` or `$(wildcard mk/*.mk)`
matches) is now read for the values it sets, as make reads it, when it is a regular file in the
project folder, and is still not migrated. A pipe, a socket, a folder or a link out of the
project is not read, so the tool never waits on a `.env` that a secrets manager mounts as a
pipe. An ignored file that names an old package (a whole word, as in a command, so
`openapi-typescript-codegen` or a link in a comment does not count) is not read for values: the
flags after a variable it may set are kept, and a manual step names the file and line, so you
migrate it by hand. When the files that `include mk/*.mk` matches, or their order, depend on how
make was built or on its locale (names that differ only in case, or a name with accents under
`?` or `[…]`), the flags after a variable such a file may set are kept and reported. A file
that a rule can make, and a path in a home folder (`include ~/.local.mk`), may
still set any variable, so the flags after a variable that it may set are still reported.
