---
"openapi-typesafe-migrate": patch
---

Shorter reports: one line for the same step at many lines of a file.

- Manual steps of one file that differ only in their line are one line that lists them
  (`gen_test.go:801, 805, 823: …`). The log file still has an entry for each.
- A `.log` file, which only quotes commands that ran, gets no steps.
