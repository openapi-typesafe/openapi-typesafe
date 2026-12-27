---
"openapi-typesafe-migrate": patch
---

Shell callers are now read as one graph with word positions. A function that passes its
words on (`g() { f "$@"; }`) to a caller in another file that writes an old flag keeps the
generator's name with a step there, instead of a rename that left the flag. `"$2"`, `shift` and
`"${@:2}"` are read by position, so a flag that never reaches the generator no longer blocks or
gets a rename. Scripts in a forward chain that have callers no longer get a "callers the tool
cannot see" step.
