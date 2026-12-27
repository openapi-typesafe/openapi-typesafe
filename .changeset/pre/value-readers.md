---
"openapi-typesafe-migrate": patch
---

A variable whose value names `openapi-typescript` is now renamed only when every command that
reads it is renamed with it. Where a command runs it and keeps an old flag (`$C a.yaml -it` after
`echo "C=npx openapi-typescript" >> "$GITHUB_ENV"`), or where a program the tool does not read gets
it in its environment (`export G=openapi-typescript` before `bash child.sh` or `node gen.js`, an
exported make variable before a recipe's script, a `.mk` file that only `MAKEFILES=` reads), the
value keeps its old name, and both the value and the reader get a step that names the other.
