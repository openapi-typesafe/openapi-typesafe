---
"openapi-typesafe-migrate": patch
---

A script that gets its caller's words now gets a step where the tool cannot read those words:
a Bazel rule that names it in `srcs`, a caller whose words are in quotes, a package `bin`, or an
image whose entrypoint runs the generator with no run in the project. Each step says why. A
package script with no visible run no longer gets a step of its own.
