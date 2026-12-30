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
- Windows batch files: the commands of each line. A line of `if`, `for` or `set` still gets a step.
- A question whether the generator is there (`which`, `Get-Command`, `shutil.which`) is renamed with the
  run it guards. Where its result is run, it gets a step.
- A value that may hold several words (`$args`, `${list.join(" ")}`, the only word after the generator)
  keeps the name with a step.
- A call of a mise, poe or pixi task with an old flag (`mise run gen -it`) gets a step.
- Nix: the scripts of phases, hooks and tasks (`preBuild`, `buildPhase`, `exec`, `command`).
