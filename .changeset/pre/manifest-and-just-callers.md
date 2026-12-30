---
"openapi-typesafe-migrate": patch
---

Package.json scripts and just recipes are now followed like shell scripts. Where a caller passes an
old flag that the tool does not rename, the generator keeps its name and a step names the line with
the flag, instead of a rename that left the flag.

- Flags are followed through npm, pnpm, yarn, bun and `node --run`, each with its own rule for `--`,
  and through functions, other scripts, recipe arguments, defaults, dependencies and variables with
  several words (`npm run gen -- $ARGS`).
- Commands that a function runs for its caller are followed too: `retry npm run gen -- -it`.
- Justfiles are read with their imports, modules and aliases, and `*.just` files are migrated. A call
  runs the justfile of its folder, `-f` or `-d`.
- Fewer needless steps: only a caller that passes an old flag can block a rename, a call that names
  one package (`pnpm --filter web gen`) counts for that package only, and `shift 2` is read exactly.
- The rest of a shell file after a test with a regex group (`[[ $v =~ (a|b) ]]`) is read now, and keys
  such as `openapi-typescript>typescript` in `pnpm-workspace.yaml` always get a step.
