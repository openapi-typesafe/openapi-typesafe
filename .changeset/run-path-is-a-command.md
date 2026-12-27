---
"openapi-typesafe-migrate": patch
---

Give a step for a line that runs the old generator by a path into `node_modules` or a `bin`
folder, or that continues the command on the next line with `\`, in a file the tool does not
read (a Nix string, a batch file). Such a line was read as prose when plain words followed.
