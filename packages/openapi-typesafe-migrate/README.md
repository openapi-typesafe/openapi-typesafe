# openapi-typesafe-migrate

Move a project from `openapi-typescript`, `openapi-fetch`, `openapi-react-query` and
`openapi-typescript-helpers` to the openapi-typesafe packages.

```sh
npx openapi-typesafe-migrate          # report what would change
npx openapi-typesafe-migrate --write  # change the files
```

Run it in the project root, with a clean git tree, so you can review the diff. With `--write` in a git
tree that has uncommitted changes, also in a submodule, it says so once on stderr before it writes, and
goes on.

Run it with `npx` (or `pnpm dlx`, `yarn dlx`, `bunx`), not as a dependency: it uses TypeScript 6
(`@typescript/typescript6`), and an npm install of it links the project's `tsc` to TypeScript 6.

## What it changes

| Where                                                                                  | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Every `package.json` and pnpm's `package.yaml`                                         | `dependencies`, `devDependencies`, `peerDependencies` and `optionalDependencies` get the new names, with the version of this tool, in the style of the old range (see below). `catalog:` stays; a dependency on a local package (`workspace:`, `link:`, `file:`) keeps its name and is reported, and so do the imports of it in the files for which that manifest is the nearest one that declares the name, as Node resolves it. An `npm:` alias of an original package (`"my-fetch": "npm:openapi-fetch@^0.13"`) points at the new package. The keys of `peerDependenciesMeta` and `dependenciesMeta` and the names in `bundleDependencies` get the new names too, and so do bun's `catalog` and `catalogs`. The targets of subpath `imports` (`"#client": "openapi-fetch"`, under any conditions) get the new names; the `#` keys stay. So do the keys and values of the `browser` field (`"openapi-fetch": false`).                                                  |
| `pnpm-workspace.yaml`, `.yarnrc.yml`                                                   | Entries of `catalog:` and `catalogs:` (pnpm, Yarn 4.10 and newer), ranges with spaces included.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `deno.json`, `deno.jsonc`, `import_map.json`                                           | Keys of `imports` and `scopes` that name an original package (`openapi-fetch`, `openapi-fetch/`), and their `npm:` values, also in the file a config names as its `importMap` (`"importMap": "./deps.json"`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `tsconfig.json`, `tsconfig.*.json`, `jsconfig.json`                                    | The `compilerOptions.paths` keys of an original package (`"openapi-fetch/*"`) and its name in `compilerOptions.types`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Commands (the files are listed below the table)                                        | The `openapi-typescript` command (also as `npx`, `pnpm exec`, `node_modules/.bin/…` or `npm:openapi-typescript`), and the flags it renamed, in that command only: `--immutable-types` / `-it` → `--immutable`, `--support-array-length` → `--array-length`, `--redoc` → `--redocly`, `-ap` → `--additional-properties`. The old package names in install commands (`npm i`, `pnpm add`, `npx -p`, …).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `.github/dependabot.yml`                                                               | Every old package name in `dependency-name` and `patterns`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Sources (`.ts`, `.tsx`, `.js`, `.mjs`, `.cjs`, `.vue`, `.svelte`, `.astro`, `.mdx`, …) | Module specifiers only: `import` / `export … from`, `import()`, `require()`, `require.resolve()`, `import("…")` types and `@import` tags in JSDoc (every block), `declare module`, `/// <reference types>`, and module mocks: `vi.mock()` and the other `vi` / `jest` module methods (`jest.setMock()`, `jest.requireActual()`, …), bun's `mock.module()`. Components: their `<script>` blocks and Astro's frontmatter; MDX: its `import` / `export` blocks. A bundler query stays (`openapi-fetch?url`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `openapiTS(source, { transform })` calls                                               | When `transform` is the only callback and returns plain `ts.factory` types (or the helper constants), the returns become type text and `irCallbacks: true` is added. The options may also be a `const` of the same file that only this call uses (without a type, the option is `irCallbacks: true as const`, which keeps the type `true` that the call needs); options or a named `transform` function that other code can reach (another use, or an export) are kept and reported. Module constants and imports that only the old returns used are removed; exported ones stay. Names are resolved by scope, so a local constant is never taken for a module one. Options declared as `OpenAPITSOptions` are declared as `OpenAPITSIrOptions` then, and a node type declared for `transform` (its return type, the type of its `const`, a JSDoc `@type` or `@returns`) becomes `string`; a declared type the tool cannot map keeps the `transform`, which is reported. |

Commands that a program starts are renamed too, with their old flags: `child_process` calls in
JavaScript and TypeScript, `subprocess`, `os.system` and `asyncio` in Python, the commands of
PowerShell (`.ps1`) and Windows batch files, the phases, hooks and tasks of Nix files, and the TOML
tasks of mise, pixi and poe. A value that may hold several words, and so an old flag (`$args`,
`${list.join(" ")}`), keeps the name and is reported. A check whether the generator is there
(`which`, `Get-Command`, `shutil.which`) is renamed with the run it guards, and reported when its
result is run.

Commands are read in `package.json` scripts, shell scripts (`.sh`, `.bash`, `.zsh`), husky hooks,
`Makefile`, `justfile`, `Dockerfile`, CI and other YAML files, Nx `project.json` targets and
`nx.json` target defaults (also their `configurations`), `deno.json` tasks, pnpm `package.yaml`
scripts, Task's `Taskfile.yml` (`cmds`, `cmd`, `sh`, `status`, `defer`, `preconditions`),
pre-commit hooks (`entry` with its `args`), and the `simple-git-hooks`, `lint-staged`,
`nx.targets` and wireit `command` commands of a manifest, also in `.lintstagedrc*` and `.simple-git-hooks.json`. The
generator is found behind the usual wrappers too (`npx`, `pnpm exec`, `yarn workspace <name>`,
`dotenvx run`, `nx exec`, `tsx`, `timeout`, `xargs`, …), and under its Windows names
(`openapi-typescript.cmd`, `.ps1`, `.exe`, `node_modules\.bin\openapi-typescript.cmd`, and the
cmd.exe path `node_modules\.bin\openapi-typescript` where cmd.exe or PowerShell runs it: a
package.json script, a CI step with `shell: cmd` or `pwsh` or on a Windows runner, a justfile
with a Windows `windows-shell`; in a POSIX shell `\` is no folder separator, so it is a
manual step there). A here-document is data, except the one a
shell runs (`bash <<EOF`, `cat <<EOF | sh`). They are read word by word, the way the shell splits
them (quotes, `\` line continuations, comments, `&&`, `|`,
`sh -c "…"`, and the commands inside `if`, `while`, `for` and `{ … }`), so only the generator's
own flags are renamed, and a script name (`npm run openapi-typescript`) is never changed. A
Dockerfile's exec form (`RUN ["npx",
"openapi-typescript", …]`, also after `RUN --mount=…`) is read word by word, and the command line of
`["sh", "-c", "…"]` as shell text. An instruction is read whole, as BuildKit reads it: its lines
joined by the file's escape character (`# escape=` too), and with the here-document bodies of
`RUN`. Keywords are read in any case (`onbuild run`, `Cmd`), as BuildKit reads them. An
`ONBUILD` trigger is read as the instruction it holds (`ONBUILD RUN npx
openapi-typescript …`, exec form too), which a child image runs. The items of an exec-form
`CMD` are the arguments of the exec-form `ENTRYPOINT` of its stage (or of the stage it starts
`FROM`), so after `ENTRYPOINT ["openapi-typescript"]` the old flags of
`CMD ["api.yaml", "-it"]` are renamed. An `ONBUILD CMD` or `ONBUILD ENTRYPOINT` is paired as
BuildKit builds an image from the stage: the triggers run first, as instructions of that image,
so its command is the last triggered `CMD` whatever its order against a triggered
`ENTRYPOINT`, and a triggered (or the child's own) entrypoint drops only the command inherited
from the stage. An entrypoint script that may pass them on is reported. A YAML `command` after an `entrypoint` of
the same map (Compose, GitLab, CircleCI) and Kubernetes `args` after a `command` are read the
same way; when both are lists, they are one exec-form command, the entrypoint first
(`entrypoint: ["npx"]` with `command: ["openapi-typescript", "-it"]`, or `command: ["/bin/sh",
"-c"]` with its script in `args`), and Compose's `$$GEN` there is the container's `$GEN`. A
GitHub Docker action's `args` after its `entrypoint` are read the same way, and so are keys that
a merge key (`<<: *gen`) gives; a key of the map itself wins, also an empty one
(`entrypoint: []`, `null` or `!reset`). A text that an anchor gives several containers is
changed once when they would all change it the same way, and reported when they would not. A
Compose service gets the `entrypoint` and `command` it does not set from the service its `extends`
names in the same file. A container whose program the file does not show is reported, not
changed: a service that another Compose file of its folder (`compose.override.yaml`, a file given
with `-f`) also gives an `entrypoint` or `command`, in both files, a service whose `extends` names
another file, the service of that file it extends when the extending service sets an `entrypoint`
or `command`, and `args` alone (Kubernetes, a `docker://` step's `with`), which the image's own
program runs. A list item that holds a whole command line of the generator
(`command: ["npx openapi-typescript api.yaml -it"]`, or a Dockerfile's
`CMD ["npx openapi-typescript api.yaml -it"]`, also in `RUN` and `ENTRYPOINT`) is one word that
no shell splits, so it is reported, not changed, unless a shell of the container runs it
(`["sh", "-c"]` before it).
The files that a Compose file's top-level `include` names (a path, or the `path` of the long form,
one file or a list) are read as Compose files, relative to the file that includes them, and
merge with it: an included service that another merged file also gives an `entrypoint` or
`command` is reported, and so is a service that a file defines again after a file it includes
(Compose rejects it). An include whose file is missing, outside the project, remote or named by a
variable, or that includes a file again (a cycle), is reported.
After an init program or an entrypoint script that runs its
command (`["tini", "--"]`, `["dumb-init", "--"]`, `["docker-entrypoint.sh"]`), a command that
runs the generator itself is migrated as its own command. A
Makefile variable that holds the generator (`OAT :=
openapi-typescript`, also for some targets only, and `GEN := $(OAT)`) is renamed where it is set,
and the flags after `$(OAT)` (or `$G` for a one-letter name) where it runs; so is an `env` variable
of a workflow and the flags after `$GEN` or `${{ env.GEN }}` (also GitLab CI `variables`,
Azure Pipelines `variables`, a map or `- name: / value:` items, with the flags after `$(gen)` or
`${{ variables.gen }}`, CircleCI, Drone, Woodpecker and Docker Compose `environment`, and
Taskfile `vars` and `env` with the flags after `{{.GEN}}`), and a Dockerfile `ARG` or `ENV`
variable and the flags after `$GEN`, and a justfile variable (`gen := "npx openapi-typescript"`)
and the flags after `{{gen}}` (or `$gen`, when `export`, a `$gen` parameter or `set export` gives
it to the recipe's shell). In a justfile every string and backtick of an expression is read
as a command line where it is written: in a value that just computes
(`env_var_or_default("GEN", "npx openapi-typescript")`, an `if`), in a recipe parameter default
(`types gen="npx openapi-typescript":`) and in an interpolation; such a value and a parameter (the
command line can set it) may run another program, so the flags after them are reported. A shell variable that a script, a `run` block or a package.json
script sets itself (`GEN="npx openapi-typescript"`, also after `export`, `local` or `readonly`,
and written with a backslash or in several quoted parts, `GEN=npx\ openapi-typescript`, which
is read as the shell reads it; the same holds for a Dockerfile `ENV` value with Docker's escape
character and for the script of `sh -c` however it is quoted; a flag in quotes, `"-it"`, is
renamed, and a name or flag that quotes split, `-i't'`, is reported) is renamed where it is set, and the flags after `$GEN` where it
runs. A command line passed to a program as a variable (`cross-env GEN="npx openapi-typescript
-it" node gen.js`, `env GEN="…" make`, `$(MAKE) GEN="…"` or `GEN:="…"`) is migrated where it is written. Text
appended to a variable the file does not set before is the value when it runs the generator
itself (`H+="npx openapi-typescript"`, a Makefile `GEN += npx openapi-typescript`), so it is
migrated where it is written. Text appended to such a
variable (a Makefile `GEN += --immutable-types`, a shell `G+=" -it"`, a justfile
`"npx openapi-typescript" + " -it"`) holds arguments of the program its value runs, so its old
flags are renamed where they are written, or reported when the variable may run another program;
a Makefile `+=` after an empty value (`CMD =`) is the value. The word of a default
(`${GEN:-npx openapi-typescript}`, `${GEN:=…}`, `${GEN:+…}`) is read as a command line where it
is written, so the old name in it is renamed; the variable may hold another program set outside
the file, so the flags after such a default are reported, as they are after a default whose
word is a workflow expression (`${GEN:-${{ inputs.gen }}}`). The same holds for the string literals
of a GitHub Actions expression (`${{ inputs.gen || 'npx openapi-typescript' }}`), which the runner
puts into the script before the shell runs, and for the default of an input
(`inputs.command.default` of an `action.yml`, `workflow_call` and `workflow_dispatch` inputs):
the old name in them is renamed, and the flags after an expression are reported, because its value
comes from the run; so are the flags after a variable that an expression sets
(`GEN: ${{ vars.GEN || 'npx openapi-typescript' }}`, then `$GEN`). A Makefile program that make
computes (`$(or $(GEN),npx openapi-typescript)`, `$(shell …)`) may run the generator too, so the
flags after it are reported; the arguments that `$(or …)`, `$(and …)` and `$(if …)` can give, and
the text of `$(strip …)`, are read as command lines where they are written, so the old name in
them is renamed. A call of any other make function whose arguments name an old package
(`$(firstword npx openapi-typescript)`, `$(filter-out …)`, `$(call …)`, `$(shell …)`) is
reported. A Makefile variable is read as the value its lines build in make's order: `G := npx`
then `G += openapi-typescript` is one command, and a later `G := mytool` replaces the earlier
value; `override`, an assignment for some targets (`gen: G += -it`, which their prerequisites
get too) and an `ifeq`/`ifdef` block (each branch is one possible value) count as make counts
them. Make's own lines are read as make reads them: a CR LF line end is a line end (the file
keeps its CR LF), the body of a `define` is the variable's
value, a comment ends at the line end that no backslash continues, an assignment may be indented
(with a tab only before the first rule), a target or a value for some targets whose name holds a
variable (`$(T): GEN = …`) may apply to any target, and the text that `$(eval …)` gets is read as
Makefile lines, after the expansion make gives it first (`$$(GEN)` in a template is `$(GEN)`
there, and `$$$$GEN`, read two `$` at a time from the left, a recipe's `$$GEN`). The files that `include`, `-include` and `sinclude` name are found as make finds them:
the line's variables are expanded with the values set before it (`include $(MK)/tools.mk` after
`MK := mk`), and a wildcard (`include mk/*.mk`, `$(wildcard mk/*.mk)`) reads the files on disk
it matches, in order, ignored ones too. Where make's match depends on how make was built or on
its locale (a name that is not ASCII under `?` or `[…]`, or a class such as `[[:alpha:]]` or
`[]a]` that glob implementations read differently), the include is one the tool cannot read.
Make reads the matched files in its locale's order, which is the same in every locale only for
names that differ first in a digit. Files in another order are read as written when no two of
them touch one name (`docker.mk` setting `DC` and `docker-dev.mk` setting `DEV`, or `.PHONY`
lines); the include is one the tool cannot read when two of them set one variable, one sets a
variable the other names outside its recipes, both have a recipe for one target, or one
includes a file or evaluates text. A UTF-8 byte order
mark at the start of a Makefile or an included file is skipped, as make skips it, and kept in
the written file. A
directive word continued on the next line (`-include\` then the file) or ended by another blank
character is read as make reads it. A file that an include names and that is not on disk adds
nothing, as in make, unless a rule of the Makefile, or one of make's built-in rules from a
project file, can make it: after `-include .env`, `-include $(wildcard .env)` or the
`ifneq (,$(wildcard ./.env))` guard make reads nothing, and after a plain `include .env` it
stops before any recipe runs. A file on disk that the project does not list (an ignored
`.env`) is read for the values it sets, as make reads it, when it is a regular file in the
project folder of at most 1 MB, and is not migrated. A larger one is not read: the flags
after a variable it may set are kept, and the report lists the file under "Skipped". A pipe (a secrets manager may mount `.env`
as one), a socket, a device, a folder or a link out of the project is not read, so the tool
never waits on it. An ignored file is read as the tool reads a listed Makefile, and it names an
old package when that reading would rename or report an old name there: the generator or a
package in a command, a pinned or versioned name, a path into the package, or code of another
program that names it. Text that a listed Makefile would leave alone (a condition, a
prerequisite, a comment of the shell, `openapi-typescript-codegen`) names nothing. Such a file
is not read for its values either: the generator it may run is each developer's own, so the
flags after a variable it may set are kept in the committed files, and a manual step names the
file and line to migrate by hand. When a Makefile runs the generator with words of an ignored
file that names no old package (`GEN = $(TOOL) a.yaml -it` with `TOOL` from the Makefile), the
tool does not edit that file: a manual step names its line and the renames it needs. An
ignored file that names an old package, a file that may be made, a path in a home folder
(`~/.local.mk`) or outside the project, or one named by a variable whose value comes from
outside the file (the environment, a `$(shell …)`, a branch of a conditional) may set any
variable: the flags after a variable are reported then unless the variable is set again after that include, and such a
Makefile is read even when it names no old package. A file that a Makefile includes
is migrated as a Makefile whatever its name (`config.make`, `.env`), with the values of each
Makefile that includes it: `$(GEN) api.yaml -it` in `mk/gen.mk` is renamed when the including
Makefile sets `GEN` to the generator, and reported when the Makefiles that include it (or make
running it alone) give that line different programs. Text a recipe appends on a
sub-make's command line (`$(MAKE) -C api GEN+=-it`) is added
by make to the value the calling Makefile exports, not to the called file's value, so its flags
are renamed when that value runs the generator, left when the called Makefile replaces the
variable by `override`, and reported when the called Makefile is not in the project. A Makefile
variable set with `?=` (the environment can override it) or to a value that make computes is
reported the same way where it runs. The flags change only when every value of the variable
sets it to the generator: a variable that another Dockerfile stage, a step `env`, a Makefile
branch or a shell assignment sets to another program is reported with its old flags. So is a
variable that runs a command but that no definition the tool reads sets: one set by another
`script` item or step (`echo "GEN=…" >> "$GITHUB_ENV"`), a Makefile recipe's `$$GEN`, a bash
array (`GEN=(npx openapi-typescript)`, whose items are renamed, run as `"${GEN[@]}"`), or one
set outside the file. A variable of old
flags that the generator gets (`$(FLAGS)` with `FLAGS := -it`, a justfile `{{flags}}` with
`flags := '-it'` or a recipe parameter `*flags='-it'`, an exported justfile `$FLAGS`, or
`${{ inputs.flags }}` with an input default `-it`, also as `${{ github.event.inputs.flags }}`,
through an `env` value `FL: ${{ inputs.flags }}`, or as a literal in an expression,
`${{ inputs.flags || '-it' }}`) may serve other commands too, so it
is reported, not changed. A GitLab variable's `options` are values of the variable. A variable map in a list item
(a step's `env`) reaches only that item. The defaults of CircleCI `parameters`
(`<< parameters.gen >>`), GitLab `spec: inputs` (`$[[ inputs.gen ]]`) and Azure Pipelines
`parameters` (`${{ parameters.gen }}`) are read as input defaults are. A file that a Taskfile
`includes`, a GitLab local `include` (also with `*` and `**`) or an Azure `template` names is read
as a file of that kind, with the `vars` that a Taskfile include gives it. A variable that a YAML variable map sets to the generator may run it in
any file the tool reads (a script that a CI job runs), so the flags after `$GEN` there are
reported. YAML files are changed only in command
keys (`run`, `script`, `command`, `entrypoint`, …), in the values of the variable maps above and in input
defaults, in block and flow style, never in other values. An anchor that an alias uses under such
a key (`script: [*gen_scripts]`, `env: *common`) is migrated where it is written, once. A CI step whose `shell` is another program (`shell: python`) runs
code of that language, so its script is not changed, and it is reported when it names an old
package. The nearest `shell` counts: the step's own, then the job's and the workflow's
`defaults.run.shell` (GitHub Actions), or the job's `shell` and then the `shell` of the
executor the job names (`executor: py`, CircleCI). `env` (`/usr/bin/env bash
-e {0}`) runs the program after it, and `msys2 {0}` and `wsl-bash {0}` run bash. The same holds for a
justfile recipe whose first line is a shebang for another program (`#!/usr/bin/env python3`), and
for code given on the command line (`python3 -c '…'`, `node -e "…"`, `ruby -e '…'`). An API description (a YAML document with a top-level `openapi`,
`swagger`, `asyncapi`, `overlay` or `arazzo` key whose value is a version, such as `openapi: 3.1.0`;
a CI config such as `.gitlab-ci.yml` or a workflow never is one, so a GitLab job named `openapi`
is migrated) is data, so it is never changed, not even an
example `command`, and neither is a YAML file that such a document (YAML or JSON) reaches by
`$ref`, directly or through other such files (a split layout's `components/schemas/Job.yaml`); a
YAML file that names no old package is not even parsed, unless make or Compose reads it with a
file that does: a Makefile and the files it includes, Compose files of one folder, a Compose
`include` or `extends` and the file it names, through any chain of them. A config that cannot be parsed and names an old package is reported with the
line and column, not changed. `Makefile`, `justfile` and `Dockerfile` are read only under the names
make, just and docker look for (also `makefile`, `GNUmakefile`, `Justfile`, `.justfile`,
`Containerfile` and `*.mk`, and any file a Makefile includes), so `Dockerfile.dev` is not
changed.

A range keeps its style: `^` and `>=` give `^1.0.0`, `~` gives `~1.0.0`, an exact version stays
exact, and a partial version keeps what it fixes (`7`, `7.x` and `0.x` give `^1.0.0`; `0.13` and
`0.13.x` give `~1.0.0`). A range of several comparators (`>=0.13 <0.18`, `^0.13 || ^0.17`) takes
the style of its first one. Anything else (`*`, `latest`, an upper bound only, a URL or a file) is
kept and reported.

Manifests, catalogs and import maps are edited in place: only the renamed keys and the new values
change, and comments, formatting, key order and line endings stay. A byte order mark is kept. An
entry whose new name is already in the same map is left and reported, and so is an entry the tool
does not edit (a YAML alias, anchor or block value). A catalog entry and the `catalog:` dependencies
on it keep one name: an entry stays while a dependency that was left or an override
(`"openapi-fetch": "catalog:"` under `overrides`, which are reported, not changed) still uses it,
and a dependency stays while its entry does, so the install never misses a catalog entry; both are
reported. Sources also get `npm:` specifiers renamed (`import x from "npm:openapi-fetch@^0.13"`).

In a git repository the tool reads the files git lists: tracked files, and untracked files that
`.gitignore` does not ignore, so ignored build output (`cjs/`, `esm/`, `types/`, …) stays out. A
submodule or a nested repository is read the same way, with its own git and its own `.gitignore`.
Outside a git repository, without `git` (or with git older than 2.31), and in a folder that the
repository around it ignores, it reads the whole tree of that folder. Either way `node_modules`,
`.git`, `dist` and the output folders `.next`, `.nuxt`, `.output`, `.svelte-kit`, `.turbo` and
`coverage` are skipped, and links are not followed. The log names the folders and how each one
was read.

The tool does not trust the folder it migrates. Git is the `git` of an absolute folder on `PATH`
outside the project and outside every `node_modules` (as written and after links, in any case,
since macOS and Windows ignore case in folder names), so neither a `git` at the project root nor
one in a `node_modules/.bin` that `npx` puts on `PATH` runs (npx adds those of the project and of
every folder above it, such as a workspace root), and it runs with `core.fsmonitor` turned off and every transport refused
(`GIT_ALLOW_PROTOCOL` set to an empty list, which no `protocol.*` key of a repository's config can
undo), so a nested repository's `.git/config` cannot make it run a command, not even through a
partial clone that fetches a missing object. It does not open a bare repository that is not named
explicitly, and the folder whose `.git` git takes as the repository is the work tree, so a
`core.worktree` in the config cannot point the listing at another folder; `GIT_DIR` and the other
variables that name a repository are not passed on. A path that git lists but that leads outside the
folder (`../`, an absolute path, a linked parent folder or a link to a file elsewhere) is not read
or written; the report lists it under "Skipped". A file is written as a new file that replaces the
old one (same mode), so a hard link to a file elsewhere keeps its old text; the log notes it.
A file whose bytes are not UTF-8 (a Latin-1 source, for example) is not changed, because its
text cannot be written back without changing other characters; neither is a file that cannot be
read. The report lists both under "Skipped". So does a file whose migration a bug of the tool
stopped (two of its edits overlap, or any other error of the tool): it is left as it was, the
other files are still reported, and the command exits with `1`. With `--write` nothing is written
then: the renames of the other files go together with those the skipped file was not given (its
dependency and the imports that use it, a script and its callers), so writing them alone would
leave the project half renamed. A bug in a reader of the whole project stops the run before
anything is written, and the message names the file it was reading. Please report such a bug.
Every file is read and migrated before the first one is written. If a write fails, the writing
stops, the command exits with `1`, and the report names the files written before it, the ones that
were not, and what stands in the way when it is another file or a folder that takes no new file. A
run that was stopped midway (Ctrl+C, a killed CI job) leaves each file with its old text or its new
one: run the command again to finish. It writes each new text under a temporary name next to the
file, a name of its own for each run (`.<run>.openapi-typesafe-migrate.tmp`). The next run with
`--write` removes such a file that a killed run left, when it is certain that the run is over (one
that `.gitignore` ignores, only from a folder where it writes). It is not certain where the file
comes from another machine, container or start of the system, or where its process id is in use
again: then the file stays, blocks nothing, and the report names it under "Skipped".
The report and the log hide what may be secret in a URL, and the file keeps it as written:
`https://<user>:<password>@host/a.yaml?sig=<key>` is shown as `https://***@host/a.yaml?***`. They do
not hide a password with an unescaped `/` after a part that reads as a port
(`https://user:12/word@host`) or as a whole host (`https://to/ken@host`), because such a URL has no
password for any program: write the `/` as `%2F`. Nor do they hide the part of a password before an
unescaped `?`, or any of one with an unescaped `#`: write `%3F` and `%23`. A secret in the path or after `#`, or outside a
URL, is shown too.

## What it leaves to you

The report lists each of these with the file and line. A step that repeats in a file is one line with
all its lines, and the log file has an entry for each. A `.log` file quotes commands that ran, so it
gets no step unless a command of the project runs it (`sh run.log`, `make -f run.log`).

- a version spec it cannot replace (`latest`, a URL, a file, an npm alias of another package;
  Yarn's `npm:^0.13.0` is a range and gets the new version), and `overrides` /
  `resolutions` and every other package manager setting (`packageExtensions`,
  `allowedDeprecatedVersions`, bun's `trustedDependencies`, …, in `package.json`,
  `pnpm-workspace.yaml` or `.yarnrc.yml`, patches included) that names an old package, except an
  override that aliases it to its
  successor (`"openapi-fetch": "npm:openapi-typesafe-fetch@^1.0.0"`), which is the migration done;
- a dependency under an old name on a local package (`workspace:*`, `link:`, `file:`, `portal:`),
  such as a fork in the workspace: it and the imports of it keep the old name, because the new
  name would point at a package the project does not have;
- a `catalog:` dependency whose catalog entry is outside the folder it migrates (`--root` of one
  package of a workspace), or missing from the workspace: it keeps its old name, because the
  entry is not edited;
- an old package that the migrated files use and only a `package.json` or Deno config above the folder
  declares (`--root` of one package of a workspace): the tool reads such files up to the root of the
  git repository and changes none of them, so nothing would install the new package. Run it on that
  folder too, or on the workspace root alone;
- a patch file of an old package (`patches/openapi-fetch+0.13.0.patch`): the new package has other
  code, so check whether the fix is still needed;
- a word in a command that names an old package where the tool cannot tell what runs it (an
  argument of a program it does not know, a script name, a one-word variable passed to a
  program such as `make GEN=openapi-typescript`), a generator installed outside the project
  (`/usr/local/bin/openapi-typescript`, `C:\tools\openapi-typescript`), and a Kubernetes `env` item
  (`- name: GEN / value: npx openapi-typescript`), which no shell reads: migrate it by hand;
- a CI step whose `shell` is another program (`shell: python`), a justfile recipe with a shebang
  for one, or inline code (`python3 -c '…'`) that names an old package: the tool does not read
  code of other languages there, so migrate it by hand;
- an import map that a Deno config names by a URL or a path outside the folder;
- a renamed peer dependency: users of your package must switch too;
- a dependency older than the versions openapi-typesafe continues (openapi-typescript 7, openapi-fetch
  0.17, openapi-react-query 0.5.4, openapi-typescript-helpers 0.1): the rename also brings every
  upstream change since your version, so update the original packages first. One step per file, and
  for a generator older than 6 it says that `-c` was the Prettier config then;
- a word that openapi-typescript 7 took as the value of an option and openapi-typesafe reads as a
  schema (`--prettier-config .prettierrc`, `--export-type type`), a second schema, and a word that may
  give several (`specs/*.yaml`, `$^` of a make rule): the new generator stops at them. A word that a
  script passes on from its caller (`"$@"`) is not listed;
- a flag that openapi-typescript 7 took and openapi-typesafe refuses: a boolean flag with another value
  than `true` or `false` (`--enum=1`, `-t=yes`), `--no-output`, an empty `-o ''`, a letter right after
  `-o` or `-c` (`-ct redocly.yaml`), and `--check` of a schema with no `--output`. A flag at the end of
  a command with its value missing is not listed, since a caller may add the value. Nor are an empty
  schema (`''`), `--check` of a schema from the standard input, and such a flag that a caller passes
  to a script (`npm run types -- --enum=1`): openapi-typesafe stops there with an error that names it;
- the settings under `x-openapi-ts` of an API in `redocly.yaml` other than `output`:
  openapi-typescript 7 ignored them and openapi-typesafe applies them, so `enum: true` there changes
  the types. One step per file, with the lines, where the project moves its generator;
- a `package.json` that installs the generator with a `typescript` range that has no version from 5.4
  on (`~5.2.0`), or an `engines.node` range that has none from 22.12 on (`^20`): openapi-typesafe
  needs those. The tool does not look at a catalog, a lockfile, `.nvmrc` or the Node.js of a CI job;
- a pnpm `package.json5` that names an old package: the tool does not read JSON5, so rename the
  packages and the command there by hand, or write it as `package.json` and run the tool again;
- `npx openapi-typescript@<version>`, and pinned old packages in install commands
  (`npm i openapi-fetch@0.13`): change them by hand to the new name and version in the step, together
  with the old flags it lists;
- a command that runs a file inside the old package
  (`node node_modules/openapi-typescript/bin/cli.js`): run `openapi-typesafe` instead;
- a generator that a source starts in a way the tool does not read (`execa`, `zx`, `Bun.spawn`), or
  whose words may hold an old flag it cannot see (`` `npx openapi-typescript ${args}` `` with nothing
  after it), with the command it should become where the tool knows it;
- a call of a mise, poe or pixi task that passes an old flag (`mise run types -it`): rename the flag
  at the call;
- deep imports such as `openapi-fetch/dist/...` (also subpath import targets and `browser` keys):
  check that the file exists in the new package;
- imports from the `node_modules` folder of an old package (`../node_modules/openapi-fetch/x.js`),
  and such paths in a tsconfig or in `typesVersions`: import from the new package instead, or
  point the path at its files;
- Jest patterns that name an old package (`moduleNameMapper`, `transformIgnorePatterns`): make
  them match the new name where they mean the package;
- a module name built at run time right after an old package name
  (``import(`openapi-fetch${suffix}`)``): the rest may go on with the name, so only you know what
  to write;
- imports of `openapi-typesafe-helpers` that no `package.json` or Deno import map at or above the
  file lists, also imports that an earlier run renamed: openapi-fetch and openapi-react-query
  installed `openapi-typescript-helpers` with them, the openapi-typesafe packages do not. Add it to the dependencies, or import the types from
  `openapi-typesafe-fetch/helpers`;
- strings that equal an old package name outside a module specifier (an object key, a label, a
  bundler option such as `external: ["openapi-fetch"]`): they are kept, because only you know
  whether they mean the package. Comments are not changed or reported;
- the config of another tool that names an old package: a lint rule that bans an import, or an ignore
  entry of a dependency check (`biome.json`, `.oxlintrc.json`, `knip.json`, `renovate.json`, the
  `eslintConfig` or `knip` field of a `package.json`). Such a rule stops working without a word once the
  package has its new name. One step per file, with the lines. The tool takes a data file for a
  config when it has a `$schema`, a name like `.toolrc` or `tool.config.json`, or the name of a
  package in your dependencies;
- `swr-openapi` in your dependencies, until the alias is in place: it takes its client type from
  `openapi-fetch` (a peer dependency), so alias `openapi-fetch` to `openapi-typesafe-fetch` with
  `overrides` or `resolutions` (see
  [Libraries built on openapi-fetch](https://github.com/openapi-typesafe/openapi-typesafe/blob/main/docs/fetch/index.md#libraries-built-on-openapi-fetch));
- `transform` callbacks it cannot rewrite (also when their options use a type built from
  `OpenAPITSOptions`, such as `Partial<OpenAPITSOptions>`, or when the type declared for them
  names another type, such as a local alias), and `postTransform` /
  `transformProperty`, also in options that other code shares, and `openapiTS()` calls whose options it cannot see (a
  parameter, a function call, a spread argument such as `openapiTS(...args)`). Options that take keys from another object (`{ ...base }`) are read
  through it when the file writes it (`...{ … }` or a `const` with an object), so its callbacks are
  reported and a `transform` in it is kept; a spread of anything else (an import, a call, a `let`)
  is reported, since it may bring callbacks the tool cannot see. They keep working with a
  deprecation warning; see
  [IR callbacks](https://github.com/openapi-typesafe/openapi-typesafe/blob/main/docs/node.md#ir-callbacks).

Then install, regenerate your types, read the diff and commit it once (the file header names
openapi-typesafe now, so `--check` fails until you do), and run your type check and tests. A type
that got wider passes a type check, so only the diff shows it.

## Options

| Option            | Default                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `--write`         | Dry run: nothing is written                                                                   |
| `--root <dir>`    | The current directory                                                                         |
| `--log <file>`    | A new JSON Lines file in a new private folder in the temporary directory; its path is printed |
| `--help`, `-h`    | Show the help                                                                                 |
| `--version`, `-v` | Show the version                                                                              |

The default log folder is new for each run and only you can open it (mode 0700). A `--log` file
that exists gets the new lines appended, and missing parent folders are created.

Exit codes: `0` done, `1` the migration failed (the message and the log say why), a file could not
be written (the report names what was written), a bug of the tool left a file as it was (the report
lists it under "Skipped", and nothing is written), the project folder does not exist or is a file,
or the log could not be created (nothing is changed then), `2` unknown option or argument.

## Versioning

Semantic versioning from 1.0.0, with one version for all openapi-typesafe packages. What the
version promises, and what may grow in a minor release, is listed under
[Versioning](https://github.com/openapi-typesafe/openapi-typesafe/blob/main/docs/compatibility.md#versioning).

## License

[MIT](./LICENSE)
