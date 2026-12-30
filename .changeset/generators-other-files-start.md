---
"openapi-typesafe-migrate": patch
---

The generator is renamed where another kind of file starts it, not only reported.

- TOML tasks (mise, pixi, poe): the text of `run`, `cmd` and `shell` is read as the shell text it is.
- `npx --prefix web openapi-typescript` and `npm --prefix web exec -- openapi-typescript` are renamed.
- JavaScript and TypeScript: the commands given to the functions of `child_process`, as a line, a
  template or a list of words. `execa`, `zx`, `Bun.spawn` and a dynamic `import()` still get a step.
- Python: the lists and lines given to `subprocess`, `os.system` and `asyncio`, also with a program that
  the file finds itself (`npx = shutil.which("npx") or "npx"`).
- PowerShell: the commands of a script, also in blocks and brackets. A splat (`@flags`) gets a step.
  A condition that asks for the generator (`Get-Command`, `gcm`, `where.exe`) is renamed with the run.
- Windows batch files: the commands of each line. A line of `if`, `for` or `set` still gets a step.
- Nix: the scripts of phases, hooks and tasks (`preBuild`, `buildPhase`, `exec`, `command`).
