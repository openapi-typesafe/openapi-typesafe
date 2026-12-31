---
"openapi-typesafe-migrate": patch
---

`--write` says when the git tree has uncommitted changes.

One line on stderr, before the first file is written, says how many files have changes that no commit holds, since
the diff will show them together with the migration. The run goes on and its exit code is the same.
