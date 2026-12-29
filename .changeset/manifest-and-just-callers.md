---
"openapi-typesafe-migrate": patch
---

Package.json scripts and just recipes are now followed like shell scripts. An old flag that reaches
the generator through a function (`f() { npm run gen -- "$1"; }`), another script, a recipe's
arguments, a default, a dependency or an exported just variable keeps the generator's name with a
step at the line that writes the flag, instead of a rename that left the flag. A call of one recipe
no longer blocks the rename in another. `shift 2` and a `shift` in a function after a sourced file
are read exactly, so more scripts are renamed with no step; after a `shift` that may not run, an old
flag keeps the name. `--` is read as each package manager reads it, also through two of them (`pnpm
a -- -it` into `npm run gen`), and `node --run`, `npm "$@"` in a function and `$PM gen` are followed
too. A flag that a shell puts into `bash -c "… $1"` or `eval "… $*"` keeps the name. Only a caller
that passes an old flag can block a rename. Justfiles are read with their imports and modules, a
call runs the justfile of its folder, `-f` or `-d`, and `*.just` files are migrated too. The rest of
a shell file after a test with a regex group (`[[ $v =~ (a|b) ]]`) is read now. Keys such as
`openapi-typescript>typescript` in `pnpm-workspace.yaml` always get a step, and a script run through
a variable path no longer causes needless steps. A flag is also found in a variable
with several words (`npm run gen -- $ARGS`), in a command that a function or another program runs
(`retry npm run gen -- -it`), in a script that runs itself, and in an `npm run` that bun runs as its
own. A call that names one package (`pnpm --filter web gen -it`, `yarn workspace web gen`) counts for
that package only.
