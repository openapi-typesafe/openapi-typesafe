---
"openapi-typesafe": patch
---

Short flags are read in full or refused:

- A path right after `-o` or `-c` is read as it is when it does not start with a letter
  (`-o./gen/api.ts`, `-o../api.ts`); openapi-typescript 7.13 failed with a stack trace. With a letter
  (`-oapi.ts`) the CLI fails with `CLI_FLAG_INVALID` and asks for a space or `=`; 7.13 wrote no file
  and exited with `0`.
- `-t` with another value than `true` or `false` in a group (`-xt=yes`) or right after it (`-t5`)
  fails with `CLI_FLAG_INVALID`; 7.13 ignored the value.
