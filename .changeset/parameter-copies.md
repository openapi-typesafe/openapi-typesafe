---
"openapi-typesafe-migrate": patch
---

A copy of a script's or a function's arguments is now read as the arguments: `local s="$1"`,
`o="${2:-}"`, `args=("$@")` and `for x in "$@"` that reach the generator get a step where a
caller passes an old flag, instead of a rename that left the flag. The same holds for aliases,
sourced files with arguments, scripts piped to `bash -s`, and quoted calls in a line of a file
the tool does not otherwise read.
