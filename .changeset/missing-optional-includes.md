---
"openapi-typesafe-migrate": patch
---

A file that an include names and that is not on disk now adds nothing, as in make: `-include
.env`, `sinclude .env`, `include .env` (make stops there before any recipe runs),
`-include $(wildcard .env)` and the `ifneq (,$(wildcard ./.env))` guard. A Makefile with one
of them and `DC := docker compose` no longer gets a manual step for `$(DC) exec -it`, and a
large Makefile that names no old package is no longer read. A file that is on disk but not in
the project list (an ignored `.env`) is now read for the values it sets, as make reads it, and
is still not migrated. A file that a rule can make, and a pattern that no listed file matches
(an ignored file may match it), may still set any variable, so the flags after a variable that
it may set are still reported.
