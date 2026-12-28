---
"openapi-typesafe-migrate": patch
---

Package.json scripts and just recipes are now followed like shell scripts. An old flag that
reaches the generator through a function (`f() { npm run gen -- "$1"; }`), another script, a
recipe's arguments, a default, a dependency or an exported just variable keeps the generator's
name with a step at the line that writes the flag, instead of a rename that left the flag.
A call of one recipe no longer blocks the rename in another. `shift 2` and a `shift` in a
function after a sourced file are read exactly, so more scripts are renamed with no step. Keys
such as `openapi-typescript>typescript` in `pnpm-workspace.yaml` always get a step, and a script
run through a variable path no longer causes needless steps.
