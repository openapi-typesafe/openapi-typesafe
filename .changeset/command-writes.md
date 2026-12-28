---
"openapi-typesafe-migrate": patch
---

A copy of the arguments, or a literal value, that reaches the generator is no longer trusted
when a command the tool did not read as a write changes it between the set and the use:
`read 'a[0]'`, `: "${a[1]:=x}"`, `declare 'v=x'`, `export "v=x"`, a `trap` action on a signal,
an alias, a function run through a variable, or a builtin a function replaces. Such a
generator keeps its name with a step. A `shift` or `set` that a function, an alias, `eval` or
`enable -n` replaces no longer counts as the builtin. Projects with many call lines, such as
8,000 files of 20 lines or one file of 150,000 lines, no longer stop with a stack overflow.
