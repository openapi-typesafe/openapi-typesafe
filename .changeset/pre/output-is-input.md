---
"openapi-typesafe": minor
---

The CLI no longer overwrites a file it should not, and checks the output before it writes anything.
These cases fail with exit code `2`:

- `CLI_OUTPUT_IS_INPUT`: an `--output` or `x-openapi-ts.output` that is a file the CLI reads (the
  schema, a local file one of its `$ref`s loads, or `redocly.yaml`). openapi-typescript replaced
  that file with the types.
- `CLI_OUTPUT_DUPLICATE`: APIs in `redocly.yaml` with the same output file. The API that finished
  last used to win. The other APIs are still generated.
- `CLI_OUTPUT_INVALID`: an output that cannot be a file, such as a directory (`-o gen/`) or
  `https://…`. It failed with a stack trace.

Symlinks, hard links and names that a file system treats as one (`a.ts` and `A.ts`) count as the
same file. An output that cannot be written leaves no new directories behind.
