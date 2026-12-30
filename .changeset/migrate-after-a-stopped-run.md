---
"openapi-typesafe-migrate": patch
---

`--write` finishes after a run that was stopped midway.

- A run stopped with Ctrl+C or killed could leave a hidden temporary file, and every later `--write` then
  stopped with `EEXIST`. Such a file is removed now, and the write goes on.
- Ctrl+C, a stop signal and a full disk no longer leave a temporary file.
- A write that fails because of another file names that file.
