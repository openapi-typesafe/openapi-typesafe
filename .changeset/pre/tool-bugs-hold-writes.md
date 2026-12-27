---
"openapi-typesafe-migrate": patch
---

Any error of the tool while it migrates one file now skips that file with the error in the
report, keeps reporting the other files, asks you to report the bug and exits with `1`. With
`--write` nothing is written then, so a rename whose other end is in the skipped file (a
dependency and its imports, a script and its callers) is not written half. An error while the
tool reads the whole project names the file it was reading.
