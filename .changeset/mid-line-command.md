---
"openapi-typesafe-migrate": patch
---

Give a step for the old generator run in the middle of a line of a file the tool does not read
(`if exist a.yaml openapi-typescript a.yaml -o x.ts`, `cmd /c openapi-typescript …`, `time
openapi-typescript …` in a Python string), where a spec or an option follows the name and a
generator option comes later in the same command.
