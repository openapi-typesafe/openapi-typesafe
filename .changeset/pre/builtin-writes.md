---
"openapi-typesafe-migrate": patch
---

More writes of bash 5 now keep the generator's name with a step where they may change a copy
of the arguments or a literal value before the generator reads it: a write through a name
reference (`local -n r=$1; r=-it`), a quoted append (`declare "v+=-it"`), a `mapfile -C`
callback, a case or integer attribute (`declare -l v`), the REPLY of `select`, and a
`${ …; }` substitution. Every builtin of bash 5 is now read on purpose. A script with
thousands of functions called through variables no longer runs out of memory.
