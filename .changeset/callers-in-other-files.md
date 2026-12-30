---
"openapi-typesafe-migrate": patch
---

Old flags that other files pass to your scripts are found now.

- Calls in CI files, task files, `lint-staged`, `pre-commit` and VS Code tasks, and in JavaScript, Python
  and other programs count as callers of your scripts, also over several lines.
- A README or a message never blocks a rename; an old flag in it gets a step at its line.
- A call through an unknown program (`$PM gen -it`) with an old flag gets a step.
- Justfile headers that go on in the next line are read whole.
