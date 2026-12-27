---
"openapi-typesafe-migrate": patch
---

A manual step names the word as the file writes it, in every kind of file: not the masked form
the tool reads it in (`$_____/openapi-typescript`), and not a part of it. A step names the whole
word, an expansion glued after the name too (`openapi-typescript$(V)`,
`openapi-typescript{{V}}`, ``openapi-typescript`v` ``), also for an ignored file that a Makefile
includes (`$(X)/openapi-typescript`, not `/openapi-typescript`), and for a YAML file whose tool
replaces a reference (`${{ env.BIN }}/openapi-typescript`, Compose's `$${BIN}`).

A shell command substitution is part of the word it is written in, in every reader: Windows
paths keep their backslashes (`$(T)\openapi-typescript.cmd`), and `$(npm bin)/openapi-typescript`
and `` `npm bin`/openapi-typescript `` are named whole in shell scripts, `package.json` scripts,
Makefiles, justfiles, Dockerfiles, CI files and Compose files. The commands inside a substitution
are read on their own. A quote ends a variable's name, so the name glued after the quote is
reported, not passed over: `"$BIN"openapi-typescript`, `$BIN''openapi-typescript`, and
`"${{ env.BIN }}"openapi-typescript` in a GitHub workflow. Naming the words of many quoted
`sh -c` lines takes time in step with their number.
