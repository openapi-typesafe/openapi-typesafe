---
"openapi-typesafe": patch
---

Short flags are read in full or refused:

- The short flags work with two dashes again, as in openapi-typescript 7.13: `--o api.ts`,
  `--o=api.ts`, `--c redocly.yaml`, `--t`. Earlier release candidates ignored them as unknown flags,
  so `--o=api.ts` wrote no file and exited with `0`.
- A path right after `-o` or `-c` is read as it is when it does not start with a letter
  (`-o./gen/api.ts`, `-o../api.ts`); before, the types went to a file named `[object Object]`. With a
  letter (`-oapi.ts`) the CLI fails with `CLI_FLAG_INVALID` and asks for a space or `=`;
  `-oo.ts` wrote a file named `.ts`.
- `-t` with another value than `true` or `false` in a group (`-xt=yes`) or right after it (`-t5`)
  fails with `CLI_FLAG_INVALID`; before, it turned the option off.
