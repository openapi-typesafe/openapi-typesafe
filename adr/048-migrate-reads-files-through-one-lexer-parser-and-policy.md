# ADR-048: Migrate reads files through one lexer, parser and policy

- Status: Accepted
- Date: 2026-11-29

## Context

`openapi-typesafe-migrate` finds the generator and the old packages in shell text of many file
kinds: shell scripts, `package.json` scripts, Makefile recipes and eval text, justfiles,
Dockerfiles, CI and Compose files, and ignored files that a Makefile includes. ADR-015 records
nineteen rounds of review of these readers. Each round fixed the cases it found and the next
round found new regressions in the newest code. The review of 2026-11-29 traced them to the
shape of the code, not to single mistakes:

- **Masked text.** A reader rewrites the text into a masked copy of the same length (`$$` runs
  as blanks, make references as `$` and a private-use character, YAML references padded) and
  hands it to the next step. Every rewrite that is not one character for one character needs
  its own span repair afterwards, and each repair missed a form (`writtenFinding`,
  `overExpandedEscapes`, `overPadding`, `withWrittenWords`, whose key is the raw text, so two
  equal words collide).
- **Words without structure.** A word is a string. Glue (`openapi-typescript$(V)`,
  `$(X)/openapi-typescript`) is found by `indexOf("$")` in a re-masked copy, and two decision
  paths read two encodings of one word (`programFindings(programPath(word.value))` and
  `wordNamesOldPackage(decisionValue(raw))`).
- **No close index.** Each opener (`$(`, `${`, `$((`, `` ` ``, a quote, `A=(`) scans to its close
  on its own; an unclosed one scans to the end of the text from every opening, so time grows
  with the square of the text (an unclosed `${` in a 80,000 character script: 78 s).
- **Copied rules.** "Names an old package" lives in four places, the word grammar in three,
  nine bracket matchers disagree on what nests (`callArguments` counts `(` and `{` together,
  `referenceCloses` does not), and six places deduplicate findings by `JSON.stringify`.
- **No nodes for what spans lines.** Recipes are read line by line, so `.ONESHELL` has no place
  to live, and a `case` pattern's `)` closes the `$(` around it.
- **A wrong oracle.** The differential fuzz compares with `/bin/bash`, which is bash 3.2 on
  macOS and has its own `case`-in-`$(` bug, and its grammar has no `case`, here-document,
  function or subshell.

## Decision

The binding design is [docs/architecture/migrate-reader.md](../docs/architecture/migrate-reader.md):
every change to how the package reads files follows it, and a change that differs from it
updates it in the same commit. This ADR records the decision and its gates.

The design covers commands: every place where a file runs or names the old command or a package
binary. Dependency names in manifests and catalogs and imports in source files keep their
structured edits through the JSON, YAML and TypeScript parsers behind ports.

The readers of commands are replaced, behind the public API, by one model and seven layers. The old code
stays the oracle until each step switches its path. Each step deletes the old code that no
reader uses after its switch; code that the readers of later steps still use is deleted with the
last of them, and the step table names that step.

### Model

- **Source**: the text of a file. It is the only text that edits change and the only text that
  step words are sliced from.
- **Span**: a half-open range `[start, end)` of offsets, always offsets of the Source.
- **SourceMap**: a composable map from a derived text to the Source, stored as runs of
  contiguous characters, not one offset per character. Quote removal, `$$` unescaping, eval
  expansion and YAML de-indenting each build one; maps compose (`derived2 -> derived1 ->
  Source`). A derived span maps back to one Source span only when its characters are in one
  piece; otherwise it has no single place and is reported, never edited.
- **EmbeddedScript**: `{ text, map, dialect, holes, mode }`, the shell text that a front-end
  finds in a file, with `mode` `line` (one shell per logical line, as make and just run
  recipes) or `whole` (`.ONESHELL`, a just recipe with a shell shebang, a script file). A just
  recipe with a shebang for another program, such as Python, is not shell text.
- **Hole**: a span of an EmbeddedScript that another tool fills before the shell reads it: a
  make reference, a just `{{ }}`, a CI `${{ }}`, a Compose variable; with its value when the
  tool knows it. A Hole is a part of a word. No character is replaced, so no mask can leak into
  a step.
- **Part trees**: a word is a list of parts: `Literal`, `SingleQuoted` (and ANSI-C `$'…'`),
  `DoubleQuoted` (with its own parts), `Escape`, `Param` (`$NAME`, `$1`, `${…}`), `Subst`
  (`$(…)`, and `<(…)` / `>(…)`), `Arith` (`$((…))`), `Backquote`, `ArrayList` (the `(…)` of
  `NAME=(…)`) and `Hole`. Every part has its Span. Glue is a fact about neighbouring parts,
  not a search in a string.

### Layers

1. **Shell lexer, linear by construction** (`src/domain/shell-lexer/`). Pass 1, the structure
   scan, walks the text once with one stack of frames (code, double quotes, single quotes,
   ANSI-C quotes, backquotes, `${`, `$((`, comment) and records for every opener its close, or
   that nothing closes it; it also records comments and here-document bodies, and it reads
   `case` patterns, so a pattern's `)` closes nothing. Pass 2 reads tokens (words as part
   trees, operators, here-document bodies) and asks the structure index at every opener, so it
   never scans for a close. A nested script (`$(…)`) is read lazily, once, by the same pass 2
   over the same index. A backquoted script is a derived text (its `\\`, `` \` `` and `\$`
   unescaped, and `\"` too inside double quotes) with a SourceMap. Both passes take blanks,
   operators, line continuations, names and the here-document delimiter from one module
   (`shell-syntax.ts`). A Hole is a part wherever it is, in single quotes and here-document
   bodies too, and no escape, opener or operator reaches into it. A CR LF is a line break in
   every dialect, so a file written on Windows reads the same; a lone CR is a plain character,
   as bash reads it.
2. **Shell parser**: recursive descent over the tokens for the POSIX subset that the tool
   needs: lists, pipelines, simple commands, subshells, `{ }` groups, functions,
   `if`/`while`/`for`/`case` with parsed patterns, here-documents attached to their command,
   arrays. A depth cap gives an `Unread` node, which the policy always turns into a manual step:
   deep text is never silently skipped.
3. **Make parser**: logical lines, assignments, rules and recipes, conditionals, `define`,
   `include`, `.ONESHELL`, and make text as `Literal | DollarEscape | Ref | Call`. Eval is
   expand and parse with a SourceMap (this removes `make-eval-escapes.ts`). The value history,
   include closure, remade files, wildcards, `CalledMakefiles` and joined sources stay.
4. **Front-ends** return only `EmbeddedScript[]`: the exec form of a Dockerfile, Compose or
   Kubernetes list returns words that are already split; recipes are `line` mode, or `whole`
   under `.ONESHELL` and for a just recipe with a shell shebang; ignored files use the same lexer in
   the make-text dialect.
5. **One visitor**, `InvocationFinder`, walks the parse trees with the existing tables of
   launchers and command roles. The words of `eval` are an EmbeddedScript: bash joins them
   with single spaces after expansion and quote removal, each expansion of the shell outside a
   Hole, and parses that text again; nested evals repeat it up to the depth cap, past which the
   text is `Unread`.
6. **One pure policy**: `decide(word, role, variables)` gives `Rename(span)`,
   `Step(kind, span)` or `Ignore`. Glue rules read parts, not strings. It is the only place
   that decides whether a shell word names an old package. `Unread` text is never silent: its
   lines that parse alone, and then its words in the roles the role tables give them, get the
   policy's decision as a step where the same text would be renamed or reported. The words in
   the text of an expansion that fills an embedded script get a step too, since its value is
   code the tool cannot read; a here-document that it writes is read as the shell writes it.
   Text that reaches a second shell is one model of a sink and its producer. The sink: a pipe
   into a shell program (found by the role tables, so `sudo sh`, `env sh`, `bash -s` count;
   `cat` and `tee` pass input on), a substitution that eval, `sh -c`, `sh <<<` or `sh < <(…)`
   runs, and a variable that such a sink expands (`printf -v` too). The producer: `echo` with
   known options and no escape, `printf` with `%s`, `\n`, `\t` formats whose `%s` stand alone,
   and `cat <<EOF` are modelled, and their written text is read as a script. Any other
   producer (escapes under `echo -e`, `%b` or `xpg_echo`, a directive glued to a name, an
   unknown option or format, `/bin/echo`, a group or subshell, any other program) is
   `Unread`: each of its words, or glued pieces, that names an old package gets a step. A
   source of `/dev/stdin`, `. <(…)`, `bash /dev/stdin` and a pipe through a filter (`sed`,
   `rev`, `tr`; then unread) are sinks too. This is the precise layer. A safe fallback, decided
   by the same policy, covers every other text that may run: what `echo`, `printf` or a
   here-document writes to a program the tool does not know (`xargs sh -c`, `mapfile < <(…)`),
   to a descriptor or a process substitution, or to a file, a function's output or an array
   that a later command runs (`sh F`, `. F`, `./F`, `cat F | sh`, `f | sh`,
   `eval "${a[*]}"`). Where text goes is read from the AST, never from raw text: one pass back
   along each pipe, and one walk over the commands that read a file or a function's output
   once the whole text is read. It is read as a script, and each command in it whose
   program names an old package gets a step, never a rename; its arguments (prose, URLs) get
   none. The default fails toward a step: data text (a variable's value, what `echo`,
   `printf` or a here-document writes, a written file, a function's output, an array) that
   parses as a command running an old package gets a step unless every use of what holds it
   is proven safe. The safe uses are a closed, small list: output into a program that drops
   or sends it away (`pbcopy`, `wc`, `grep -q`, `curl`, `gh`, `mail`), a redirect to a file
   that no later word names (by its last path segment, so a `cd` changes nothing), stderr,
   the terminal, and a variable whose only uses are modelled ones that run nothing (`echo` or
   `printf` into a safe sink, `>> docs.md`, `[ … ]`, a plain copy `y=$x` into a safe
   variable). A program is safe only when no argument, option or subcommand of it runs
   anything (`safe-programs.ts`, with the reason per entry): `git` only for `add`, `commit`,
   `diff`, `status` and `log` with no word before them (`-c alias.g=!…`, `git config`,
   `rebase --exec`, `bisect run` and `submodule foreach` run text), `[ … ]` not with `-v`,
   and no program that a function of the Source shadows. Only the plain parts of an argument
   are safe: a command substitution in it (`rm -f "$(echo "$x" | sh)"`) is decided by
   itself. A copy before a program or by `export` (`GIT_PAGER=$x git log`) gives the value to
   a program, so it is no plain copy. Where a writer's output goes includes the files of a
   `tee` after it, the target of the last top-level `exec >…` (`exec > g.sh`), and the place
   the redirect of a compound or of a function's body, or the pipe after a compound, sends it
   (`{ …; } > g.sh`, `f() { …; } > g.sh`, `{ …; } | cat > g.sh`); an `exec` anywhere else or
   to a descriptor of its own may send it anywhere, so it may run. A shell
   run whose file word is more than plain text (`sh g*.sh`, `sh "$f"`, `source $n.sh`,
   `sh $(ls)`, `find -exec sh {}`, `xargs sh`) may run every written file.
   The destination analysis may only conclude "safe" when it is certain. Any uncertainty (a
   conflict, an unknown, a file that a program may read on its own) means "not proven safe",
   so a step; each case follows this rule, not a special case of its own:
   - A file that a program reads on its own as config, hooks or recipes runs what is written
     to it, though no command names it: any path under `.git/`, `.husky/` or `.ssh/`,
     `.gitattributes`, `.gitconfig`, `.npmrc`, the startup files of bash and zsh, `.envrc`,
     `Makefile`, `makefile`, `GNUmakefile`, `package.json`, a justfile, a Taskfile, a
     Dockerfile or Containerfile, a compose file, a `Procfile`, `.pre-commit-config.yaml` and
     a lefthook config (the list and the reason for each are in `data-destinations.ts`), and
     every file under a folder that the script sets as `core.hooksPath`. The program reads it
     as config, not as a script, so every old name written there gets a step. The readers of
     the Source's own Makefile or `package.json` never see what the script writes there. The
     list is open-ended by nature: only these names are run on their own, and every other
     written file is followed by the rules for named runs.
   - A list of names by a prefix (`${!GEN_@}`, `${!GEN_*}`, `compgen -v GEN_`) names every
     variable that starts with the prefix, which `${!v}` or `eval` then reads; a dump of every
     variable (`set`, `declare -p`, `env` alone, found by its program word) names them all. Such a place, unless proven
     safe (a dump never is), makes those variables not proven safe.
   - Arithmetic (`$((x))`, `$[x]`, a subscript `${a[x]}`, an offset `${x:0:x}`) evaluates the value of a variable named in it as an
     expression, and an index there runs a command (`x='a[$(cmd)]'`), so it is never a plain
     part of a safe word.
   - A process substitution is never a plain file: `tee >(sh)` sends its input to `sh`, and
     the text of `<(writer)` goes where the program that reads it gives its input
     (`cat <(…) | sh` runs it, `wc -l <(…)` drops it).
   - After a branch, a loop, a group or `&&`/`||`, an `exec` may or may not have run, so the
     output after it goes to either place (`exec > g.sh; if …; then exec > /dev/null; fi`
     still writes to `g.sh`); either of two files, or a file and a program, may run.
   - Output and error are a table of two descriptors that the redirections of the compounds,
     functions and commands around a command change in bash's order, from the outside in:
     `{ echo "$x" >&2; } 2>&1 | sh` and `f 2>&1 | sh` or `f |& sh` (a body that writes to its
     error) run `$x`, while `{ echo "$x"; } 2>&1 >/dev/null | sh` and
     `>/dev/null 2>&1 | sh` do not. `<>` writes as `>` does (on the input when no number is
     given), and `{fd}>` opens a new descriptor that leaves the output alone. A descriptor of
     its own (`>&3`, `> /dev/fd/3`, `> /dev/stdin`) may lead anywhere.
   - An include cycle that make follows (a file that includes itself, directly, through other
     files or through a glob) makes make crash or read in an order the tool cannot prove. So
     every variable that a file of the cycle assigns (`=`, `:=`, `+=`, `?=`, `override`) is
     uncertain from the include that closes the cycle on, also after a later assignment, and a
     use of it is a step, never a rename (`make-include-cycles.ts`, fixture 404).
   Every other place in the Source that names the variable, file or function is
   not proven safe, so it gives the step: `cd`, `mv` of a folder, a variable program or file
   name (`$g | sh`, `F=g.sh; sh "$F"`), `trap`, `${!n}`, `${y:=…}`, `${x%…}`, an array copy,
   a function argument, `for c in "${a[@]}"`. Exact sinks stay exact where that is cheap:
   `bash < F`, the arguments of `-o`, `-O`, `+o`, and `cp F G` or `mv F G` as a reader of `F`
   that writes `G`. A command line held in a variable whose uses are all proven safe has no
   second-shell expansions. Steps name whole Source words and never repeat a span. Inline code of another language
   (`python3 -c '…'`, `node -e '…'`) has no shell words, so the policy cannot read it: any
   mention of an old package in it gets a step.
7. **Patches keyed by span**: overlapping patches become a step; `applyTextEdits` applies them
   once; a step's text is always `Source.slice(span)`.

### Strangler steps and their gates

The public API stays: `migrateCommand`, `migrateCommandLines`, `migrateMakefile`,
`migrateJustfile`, `migrateDockerfile`, `migrateYamlCommands`, the ignored-file reader and the
CLI. Step 0 builds the tests and oracles. Step 1 runs the new lexer in shadow mode only; no
production path calls it. In steps 2 to 5 the new path first runs in shadow mode in the tests,
next to the old one; their differences must equal the list in
`test/support/intended-differences.ts`, where each entry names the rule it follows and is keyed
to the word or line it explains. Then the path is switched, and the old code that only that path used is
deleted in the same step, so the first switch and the first deletion are in step 2; old code that
readers of later steps still use goes with the last of them. A decision
of rc.16 that is lost (renamed or reported to nothing) is never on that list: when the base of
the refactor already has it, it is a known regression (`test/support/known-regressions.ts`)
with its root cause, a witness and the step that closes it; step 5 emptied that list and
deleted it.
GNU make 4 answers three ways for a Makefile: it runs the generator (a printed command line
whose program word, after assignments and launchers, is the generator; a name in an argument,
a comment, a `$(info …)` message or another package's name runs nothing), it does not, or it
does not know, because a dry run stops with an error (a missing mandatory include, no rule for a
target, a crash). An unknown answer never makes a change intended. The one exception to the loss
rule is a report of rc.16 that make shows wrong: make reads the file, and no goal runs the
generator, with its included files and remade-file rules, even with every variable set to the
generator in the environment. Such a case is listed by itself
(`decision-dumps/make-oracle-cases.json`) and checked with make in the oracle job. Of the 135
reports lost after an `include`, 17 are such false positives; in 77 a value from the environment
or from a file the tool cannot see runs the generator, and in 41 make stops: these are known
regressions closed by step 4, where the make AST follows ADR-015. A new decision on a file make
stops on is unverified until step 4; like the known regressions, the list of unverified
changes must be empty when the refactor merges. No rule calls a change intended where bash or make rejects
the new decision: with the oracles, such a change is a known miss or a bug
(`test/support/checked-changes.ts`).

| Step | Content | Gate |
|---|---|---|
| 0 | this ADR; fuzz grammar with `case`, here-documents and `\| sh`, functions, subshells, `{ }` groups, arrays, `.ONESHELL`, shebang just recipes, nested define and eval, glued forms, escaped `"\$(…)"`, CRLF, unclosed openers; pinned oracles; decision dumps of rc.16 and the tip; one growth case per opener per front-end | the new `${` growth case fails on the tip |
| 1 | Span, SourceMap, structure index, lexer with part trees, in shadow mode | word boundaries equal the old ones except the listed differences; linear (blocks and native work); mutation-checked |
| 2 | parser, visitor, policy for `.sh`, `package.json`, deno and nx, husky. Deleted: the old `migrateCommand` and `migrateCommandLines` path, the run scan of unread text, `topLevelWords` and the step 1 boundary shadow. Decision paths A (`shellTextFindings`, `programFindings`) and B (`unmigratedWordFindings`) no longer decide for these readers and are deleted in step 4 with the make reader, their last user; the splitter `shellCommands` (`placedCommands`, `SPLIT_COMMAND_READER`) is deleted in step 5 with the ignored-file reader | shadow diff equals the list; fuzz against bash 5 and unbash |
| 3 | YAML, Compose, Dockerfile and just as EmbeddedScript; padding and span repairs deleted | the same, and the CI and Compose fixtures |
| 4 | make AST, recipes as EmbeddedScript, `.ONESHELL`, eval as expand and parse | GNU make parity, make fuzz, joined sources; memory and growth no worse than now |
| 5 | ignored files on the same lexer and policy; masks, `decisionValue`, the splitter and the second word scanner deleted; YAML values with parent-linked places; ADR-015 amended | listed and ignored parity; no dead code; every growth case linear |

**Status.** Steps 0 to 5 are done (step 5: "Step 5 as built"; the open-entry lists and their
step counter are deleted with it). Step 2 switched `.sh`, husky,
`package.json`, Deno and Nx to the parser and policy. Step 3 switched justfiles, Dockerfiles,
CI YAML, Compose and pre-commit hooks: each front-end gives only `EmbeddedScript` values to the
same InvocationFinder, `decide()` and data-safety rule, and the padding, masks and span repairs
of these formats are deleted. Its canonical decisions are recorded in
`docs/architecture/migrate-reader.md` ("Step 3 as built"): one script and map per text; just,
CI, parameter, tool and Compose references as holes; exec forms as pre-split words escaped
with `\`; an edit only where the Source slice equals the derived one
(every new text is plain), else a step; YAML values aligned through quoting, escapes and folding, with
`${{ }}` literals as scripts of their own; Compose `$$` placed at its first sign; a pre-commit
`entry` split as `shlex` splits it; a Docker `SHELL` of another program gives
`script-not-shell`, and a bare `RUN <<EOF` runs its body; a Windows suffix or path is read as
cmd.exe reads it, and a Windows path in no program role is read both ways. Paths A
(`commandWordFindingList`) and B (`unmigratedWordFindings`) and the expansion masks now serve
only the make reader and go in step 4; the splitter goes in step 5. Every open entry belongs to
step 4 or 5.

**Step 3, review round 1.** Decided and recorded here:

- An empty embedded text is valid: its map keeps its place, also when maps compose.
- The shells of one file system (the shell forms of a Dockerfile stage, the items of one CI
  list, the lines of a recipe) carry the facts of written files to later shells, in order;
  their texts are never joined.
- A `${{ matrix.KEY }}` hole can be any value its job lists. A matrix value is shared data, so
  it is never edited, and nothing is renamed across the hole: a program word that a value makes
  the generator gets a step. Compose `healthcheck.test` is a command of its service.
- One `script-not-shell` rule (`other-programs.ts`) covers every program that is no shell:
  Docker `SHELL` and a bare RUN's shebang, a CI `shell`, inline code, and just's `set shell`,
  `[script(…)]` and shebangs.
- The generator's name with a Windows suffix (`.cmd`, `.exe`, `.ps1`) as the first argument of
  an unknown program (`chronic`), or as what a launcher among its arguments runs
  (`chronic npx openapi-typescript.cmd`), gets a step, never a rename. A writer's text
  (`echo openapi-typescript.cmd`) stays quiet, as review rounds 3 and 5 decided.
- The gate of command files (`mayNameGenerator`) also lets in a file that holds one half of the
  generator's name and a backslash, since a JSON or YAML escape decodes to the name
  (`openapi-\u0074ypescript`). It stays linear. A name with an escape in each half is a known
  miss. Shell-level escapes (`$'\x74'`, printf `\x74`) are decoded since the step 3 review
  follow-ups below.
- Known misses kept from rc.16, with their reason: a name that a just expression builds by
  `+` concatenation (`{{ "openapi-" + "typescript" }}`) or that only an interpolation's value
  completes. Just computes such values; the tool reads each literal as written, as rc.16 did.

**Step 3, review round 2.** Decided and recorded here:

- The files that later shells of one file system run are kept in one index per file system
  (`shared-file-runs.ts`): each shell adds the files it runs and asks only about the files it
  writes, so the work is linear. A relative path resolves against the shell's working
  directory where the front-end knows it (`WORKDIR`, `working-directory`); a path that cannot
  be resolved for certain matches by its last segment, so a written file that may run gets a
  step. A Dockerfile stage that starts from another stage shares its file system. A copy
  from another stage (`COPY --from=a`, a bind mount of `RUN --mount=…,from=a` or a cache
  mount seeded from `a`, its keys and type in any case as BuildKit reads them) maps its
  source paths to its destination: a file of `a` runs where its copy runs, for a file and for
  the files of a folder; `COPY --parents` keeps the source's folders under the destination,
  from the root or from a `/./`. A chain of copies is searched on an explicit stack
  (`explicit-stack.ts`), so a stage per copy never overflows the call stack. A copy whose paths are not known for certain (a glob, a variable)
  may bring any file, so a written file of `a` gets a step when the copying stage runs any
  file. A copy that keeps every path (`COPY --from=a / /`) shares the file system, as
  `FROM a` does. Stages are numbered from the first `FROM` (`--from=0`), as Docker numbers
  them. Paths are nodes of one tree per file, so a path costs its own length, never the depth
  of its directory. Exec forms are read with the shell forms in the order they run, `CMD` and
  `ENTRYPOINT` last.
  The recipes of a justfile share one file system in any order (review round 3, replacing
  the order of dependencies and `&&`): a user runs any recipes in any order (`just write
  run`), so a file that any recipe writes and any recipe runs gets a step. A written path
  that a recipe parameter or a variable fills (`cat > {{f}}`) is unknown, whatever its
  default or the arguments of the recipes that call it (review round 4): the user passes
  any value (`just write x.sh`, `just f=x write`), so a default only adds a value and never
  limits the set. A written path that is not known (an expansion, a hole, a glob) may be any
  file: it gets a step when any shell of its file system runs a file.
- Whether a front-end's program is a shell is one check (`program-shells.ts`) on all the words
  the front-end has. It walks past the launchers that the shell policy knows (now with
  `busybox` and `nix develop`) and takes the last segment of a path with either slash and
  blanks, without a Windows suffix. Fish and Nushell are not read as shells: their grammar is
  not the one the parser reads, so their scripts get `script-not-shell`.
- Just joins a recipe line that ends in `\` with the next one itself, before any shell reads
  it: it drops the `\` and the line break, and takes the blanks off the start of the next
  line. It checks one trailing `\`, not an odd run (`a\\` continues too). Checked in the just
  source on GitHub (casey/just, master, December 2026): `src/line.rs` `Line::is_continuation`
  (`lexeme().ends_with('\\')` on the last text fragment), `src/recipe.rs` `run_shell` (appends
  each evaluated line and pops the `\`), and `src/evaluator.rs` `evaluate_line`
  (`trim_start()` on the first text fragment of a continued line). The just front-end gives the
  shell that joined text; a word cut by the join is not in one piece of the file, so it gets a
  step.

**Step 3, review round 5.** Decided and recorded here, replacing the alias budget of round 4:

- YAML aliases are shared nodes, never copies. Each anchored node is read where it is
  written, and its findings and edits belong to that span (an edit applies once). An alias
  gives its node's values again only under a use class that has not read the node yet; the
  classes are the keys whose values the file kind reads (its command keys, variable maps,
  container keys, health checks, matrices and includes, `yaml-alias-classes.ts`), a fixed few,
  and every other place is one class. A later alias of a class is a reference to the place
  where the values are given (`DocumentAliasUse`). So the work is linear in the text and the
  aliases: a chain of anchors that use each other, one block that 1000 jobs merge, and anchors
  that double at each level are read once each. Growth cases hold all of them.
- Facts that depend on the place of an alias are references to what the node gives where it
  is read: a map that merges an anchor gets the container keys of the anchor's map (a Compose
  service, a GitLab job), and `entrypoint: *gen` gets the strings where they are given. The
  containers that share values are read once. The variables of a file are read once for each
  set of scopes that reaches a value, so a file of many variables reads each definition once.
- Nothing is refused for its aliases: no budget, no "cannot be parsed" for valid YAML. The
  include relationship and the kinds of included files never depend on the aliases of the
  including file. A config that does not parse gets its step when it may name the generator,
  also with an escape (`mayNameGenerator`).
- An operator inside an array list (`A=(x && y`, `A=(x | y`) is a syntax error after which
  bash 5 drops the line that holds the operator, its here-documents too, and runs the next
  lines; the reader reads them as a script of its own, one level deeper, so a chain of such
  errors stops at the depth limit. Every other syntax error still stops the reading.

**Step 3, review round 6.** The class of an alias is the nearest key of its path that the
file kind reads, past list indexes and the keys under it; a key right under a variable map is a
variable's name and never decides a class. So an alias of one variable (`variables: { G: *g }`),
of a list item or of a matrix entry has the class of the map or list that holds it, as an
alias of the whole map does. The last key of the path (`G`) decided it before, and the value
was given nowhere. A guard reads every read place of every front-end with an alias at each
depth (the whole node, one value or list item, a node that holds an alias) and wants what the
same file gives with the value written in place. The readings that containers share are keyed
by exactly what a reading uses: the entrypoint's key and strings, the command's strings, and
whether the program is known.

**Step 3, review round 7.** Three silences that rc.16 had too are closed, and one rule is made
the same in every YAML front-end:

- **GitLab `!reference`.** A list tagged `!reference [.job, key, ...]` is read as an alias of
  the node at that key path of the file (`gitlab-references.ts`): its values are read at the
  place of the reference with the class of that place. So a reference in a command list
  (`script`, `before_script`, `after_script`, the other command keys) runs the referenced
  values as commands, whatever key holds them (`.d.cmds`, `.d.description`, a top-level list).
  A path that the file does not hold for certain (a missing key, an empty path, an item that is
  no plain key, such as an alias) is an unread reference: in a command list it gets a
  `reference-not-read` step, since an included file may hold the node; elsewhere it runs
  nothing. A referenced map in a command list is rejected by GitLab, so it adds nothing. The
  keys of each map on a path are indexed once, so many references read in linear time.
- **GitLab `parallel: matrix`.** Its variables are job variables with several values, read by
  the rules of the GitHub matrix (`job-matrices.ts`, `gitlab-matrix.ts`): a literal value that
  makes the generator gets a step, and nothing is renamed across a matrix variable. Aliases at
  and below `parallel` are followed, as for a GitHub `strategy`. `STRATEGY_KEY` stays: the
  strategy place of the alias depth guard needs it.
- **Data strings.** A string that no reader of the file kind reads (a description, a step
  name, a label, an action input, a hidden GitLab job's data) is data. Data that parses as a
  command line of an old package gets one step per such command, never a rename, in every
  YAML front-end (`yaml-data-strings.ts`), by layer 6 above: no program that may read it is
  proven safe. Prose and a single word (a name) give none, and a place that a reader reads
  anywhere, through an alias too, is not data. A string under a command key is read as a
  command wherever it is (`x-meta.script`, a Compose `labels.command`), by the key-name rule
  that every front-end shares.
- **Deep chains.** The walk of the values keeps its own stack: a chain of aliases or
  references deeper than the call stack threw a `RangeError` (an alias chain did so in rc.16
  too, untested until now). Such a chain in a command list gives paths as long as the chain,
  as written nesting does; GitLab allows ten levels of `!reference`.

**Step 3, review round 8.** A chain of aliased lists in a command list was quadratic in its
depth: each level copied its key path and walked it again for its class. A place of the walk
is now its parent and its key (`DocumentPlace`), the use class scope of a place is made from
its parent's and its key (`AliasUseClasses.below`), and a key path is built only for a value
the walk gives. What a value inherits from the maps above it (a step `shell`, a
`working-directory`, variable groups) is looked up in a trie of key paths
(`path-prefixes.ts`), once along the path; the Jest config walk shares places the same way. So
the work is linear in the text and in the key paths of the values given. A value given at each
level of a chain still carries its whole key path. Two surviving mutants showed dead code: a
data string given in two classes was deduplicated, which `textFindings` already does by
offset, and its naming flag is now the one the readers of embedded commands use.

**Step 3, review round 9.** Two silent or wrong results. A step named a name with an escape at
its end only up to the escape's first character (`openapi-typescrip\x`): a decoded character
was mapped to its start alone. A map run of a decoded character now carries the width of its
piece of the Source, the front-ends that decode characters give where each ends, and every
placer ends a span after the whole piece. A property over every front-end and escape form
guards it. A name that the shell completes (`npx openapi-$KIND`, `npx 'openapi-'typescript`)
was silent: the command-file gate knew only `\` and `{{` as completers. The gate now lets a
file in when a half of the name has a completer within a fixed reach on the side of the other
half, a program word whose texts can still spell the name gets a step, and `$'…'` is decoded
as bash decodes it. A `split` fuzz kind checks such names against bash; the make readers keep
the miss until step 4. The per-level value chain (`.aN: [*aN-1, echo N]`) stays quadratic,
since each value given carries its whole key path: an expected growth failure until step 5
(DocumentPath as parent-linked places everywhere), measured at 1.5, 3.5 and 14.9 s for 4k, 8k
and 16k levels.

**Step 3, closing review follow-ups.** Silences that rc.16 had too, closed before step 4 goes on:

- **The file gate is exact.** A command file is read when it holds a half of the generator's
  name and any completer anywhere (`\`, `$`, `{`, a quote, a backquote): two linear passes, no
  window. A close (`}`, `)`) needs no entry, since each construct that completes a name opens
  with one of these. A name split so that no half is written anywhere (`A=openapi`,
  `"$A-$B"`) is not let in: the same limit as an escape in each half.
- **Known values compose.** A program word made of expansions is read with each expansion that
  the script sets by exactly one definition to plain text filled with that text, and the others
  as any text (`A=openapi-; B=typescript; npx "$A$B"`). When the result can be the generator,
  the word gets a step, never a rename. A word that expands one variable as a whole stays with
  the variable rules.
- **printf and `echo -e` escapes are decoded as bash 5 decodes them** (`backslash-escapes.ts`,
  `escaped-texts.ts`): a printf format's `\NNN`, `\xHH`, `\uHHHH`, `\"`, `\?`, `\'`, and the
  text of `echo -e` and `%b` with `\0NNN` and a `\c` that ends the output. The decoded text is
  read as the second shell reads it; an expansion of the first shell keeps its place as a hole.
  An escape that writes a NUL or a character outside the basic plane leaves the text unread.
- **A NUL ends `$'…'`.** Bash keeps C strings, so `$'openapi-typescript\0junk'` is the name.

**Step 4, decisions of the make front-end.**

- **A make reference in a recipe stays a hole for the name check.** `$(VAR)`, `${VAR}` and
  `$V` are not filled with the value the file sets when the policy checks whether a word may
  be the generator: `make VAR=x` on the command line replaces any value the file sets without
  `override` (GNU make manual, "Overriding Variables"). So `/opt/bin/$(MV)openapi-typescript`
  gets a step even after `MV := x`. Uncertain means a step, never a rename. The file's values
  are still read where the variable rules already read them (a program variable `$(GEN)`,
  appended flags). The fuzz models such a value as unknown (`MV := %mv%`), and the old reader
  read it the same way.
- **A file that make refuses to parse gives a step, not a rename.** An unterminated reference
  (`openapi-typescript a.yaml -it $(X -it` in a recipe) makes GNU make 4.4.1 stop before it
  runs anything: `make -n gen` prints `Makefile:2: *** unterminated variable reference.  Stop.`
  and exits with 2. Nothing of the recipe runs, so it is Unread text: a step, as for a shell
  line with a syntax error.
- **Eval is expand, then parse.** Each text that eval reads (a call argument, a value it
  expands) is derived as make leaves it: a run of `$` is halved once per expansion around it
  (`$$$$` two levels in is one `$`), and references stay as written (holes, by the rule above).
  The derived text is read again as Makefile lines; the recipes of its rules are recipe
  scripts whose map is composed back to the Source. A word there is looked up in the derived
  text, so the file's `$$(GEN)` is the reference `$(GEN)`. Eval inside foreach or call, a
  `define` template and eval on a recipe line are all this one path.
- **A recipe is a shell script.** After the switch, recipe words follow the shared policy, so
  make decides as gen.sh does: `GEN="npx openapi-typescript"; $$GEN a.yaml -it` renames `-it`;
  `foo openapi-typescript$(X)/x` gets a step (the folder is the old package's when the value
  is empty); `npx 'openapi-typescript$$$$V'` in eval text is left alone, since its `$` ends in
  single quotes (make 4.4.1 runs `openapi-typescript$V`). The ignored-file reader still reads
  words by the old rules until step 5: three glued folder words are named in listed files only
  (`listed-ignored-parity.test.ts`, `LISTED_ONLY_WORDS`).
- **An included `.mk` file is read through its includer only.** Make reads such a file only
  where a Makefile includes it, so the plan no longer reads it again on its own (that read the
  rest of an include chain once per file: square work). Its own includes then count only as the
  includer reads them (`unreadIncludes`, missing paths). A recipe that runs make on it
  (`$(MAKE) -f tools.mk`) still gets its replaced names: it is joined on first use, and a file
  not read then is an unread include, never an empty one. With every listed Makefile read before
  the first round, an open-include set and a replacing assignment that ends a name's history
  (`make-include-values.ts`), both include-chain growth cases are linear.
- **A word a wrapper may run is decided as a program too.** The first argument of an unknown
  program and the word a launcher among its arguments runs (`chronic npx …`) get the step the
  policy gives them as programs, never a rename (`wrapped-programs.ts`); a program rename there
  stays an argument (a URL that ends in the name), but for the Windows suffix form. A line that
  `echo` writes is text and gets no such reading. Found by the fuzz at seed 1, split kind.
- **Eval of a variable that eval text defines.** `$(eval $(T))` where T holds `define U`, then
  `$(eval $(U))`: U's value is read as eval text when a call references it, as one the file
  defines, however deep (`make-evaluations.ts`).

**Step 4 as built.** Every recipe, of the file and of the rules that eval
makes, is an EmbeddedScript read by the shared InvocationFinder, policy and data rule; the
step-4 known misses and the fuzz known regressions are closed, and the include chains are
linear. The recipe reader now reports `$(GEN) a.yaml -it` with GEN from outside. Decided: the
tool still reads a Makefile only when it names an old package or is linked (`whenNamed`), as
ADR-015 says ("Only the files that name an old package are read"); reading every Makefile
would give `$(RUN) exec -it app` a step in the quiet projects of `nothing-to-migrate.test.ts`.
So the former known gaps and the two fixture regressions of an outside value are the rule
`UNREAD_MAKEFILE_RULE`, keyed to the listed fixtures, each checked to name no old package.
The make text that is no recipe moved in the same step, each as an embedded script with its
map (`command-reads.ts`): the command line of an assignment's value with the parts its chain
joins (`+=` across lines, a program reference make replaces by another value), whose pieces are
copied as the Source writes them and joined by make's blank, so each word maps to its own piece
and a span across two pieces maps to no Source and gives a step; the command of `$(shell …)`
as a whole script wherever the call is; the text of `$(foreach …)` as a command line where it
is written, as the value arguments of `$(if …)` are, while a `$(call …)` template is a value
read where it is set; and text appended to a variable, by the file or on a sub-make's command
line, read after the program its value runs. A reference inside a call's argument is a hole of
its own. The make reader finds these command lines with the shared lexer (`make-commands.ts`);
an assignment that eval text inside a value holds is cut out of it and read as its own range.
Then the old paths went: decision paths A and B, the make split reader, both shadows (the
seed gate `fuzz-seeds.test.ts` runs their seeds against bash and make on the new path),
`recipeLineCommands` and the make use of the masks. Kept: the masks of the eval escapes
(`make-eval-escapes.ts`), which keep a glued reference one word in the text where values in
eval text are found, until those values are read through the maps of `evaluated-text.ts`; and
the splitter and `maskExpansions` for the ignored-file reader of step 5. The two unverified
gains are on Makefiles GNU make stops on (a self-recursive sub-make, an include it cannot read):
no make run can confirm them, so an ADR-015 rule decides them and the oracle test checks that
make stops on each. The include walk runs on an explicit stack, so a chain of any depth reads.

**Step 5 as built.** An ignored file that a Makefile includes is read alone as a listed
Makefile is, by the make front-end, the shared lexer, the InvocationFinder, `decide()` and the
data-safety rule (`ignored-makefiles.ts`): it names an old package when that read renames a name
or gives a step about one, and the step shows the word the listed reader decides. A condition, a
prerequisite, a `vpath` and a shell comment in a define name nothing, as make and bash run
nothing there and a listed file reports nothing (ADR-015 amendment of 2026-12-05). Deleted: the
ignored-file word reader, the splitter (`shell-words.ts`, `openHeredocs`), `here-documents.ts`,
`word-substitutions.ts` and `decisionValue`, the expansion masks, and the second word scanner
(`readWord`, `wordPart`, `parameterExpansionEnd`, `unquoted-text.ts`, `substitution-scan.ts`):
a Dockerfile line's here-documents come from the lexer's scan (`lineHeredocs`, `bodiesEnd`), a
value after quote removal from the lexer's word parts, and the plain parts and the parameter
expansions of a raw word from one structure index of it. Decided too: a program word with an
unquoted brace list is decided per alternative, glued to the text around it (each alone past 64,
to stay linear), a gain over rc.16 in every file kind; a backslash that ends a text stays in the
value, as bash keeps it; a YAML value has a parent-linked place that keeps its last mapping key,
its list holder and its first five keys, and the inherited values are looked up once per place
(`placeLookup`), so the per-level value chain is linear (blocks 4.0, bytes 3.9, native 4.1 from N
to 4N); the `CommandReader` port stays with one implementation, and the JSON key of
`makefile-reads.ts` stays, as it compares independent reads of one file. Shadow runs on the make
fuzz kinds (seeds 19, 1414, 4444, 5555) and the fixtures: every loss is a file that bash and make
show runs no generator, every moved word is the listed reader's word, every gain a real name.
`known-regressions.ts` and `known-misses.ts` were empty and are deleted.

**Step 5, review rounds 1 to 5: make pastes values.** Make pastes the value of each reference
into a recipe line before the shell reads it, so a value of shell syntax (a quote, an operator,
a bracket, a line break, a backslash, a comment or a reserved word) changes how the line splits.
Decided: such a value, where the tool knows it for certain, is pasted into the derived text of
the line (`pasted-values.ts`), each piece mapped to where it is written; a value of plain words
stays a hole. A full paste at each use is not linear: `Vi = $(Vi-1) ; $(Vi-1)` builds 2^15
copies from 15 lines (49 s, rc.16 0.34 s), and a long value on each of many lines grows with
their product.

Round 2 bounded all pasted text of a file to 16 times the file. Round 3 rejected that: a bound
per file is the wrong tool. One `define SETUP` of 20 lines used in 50 to 200 rules gave 18 to
114 false steps, and a generator line after those uses lost its rename (rc.16 renamed it).
Decided instead: shared value reads (`value-nodes.ts`, `shared-lists.ts`).
- Each value is read once per joined file, as a node: its text with its own references pasted,
  each a node too. A doubling chain is a graph of shared nodes, not copies.
- The text around a use joins only the first and the last top-level pipeline of a value (split
  by `;`, `&`, `&&`, `||`, a line break). The pipelines between them are shared when their
  effect summary is empty, whatever programs they run (round 4; round 3's list of programs made
  `grep`, `node` or `git` in a middle quadratic again: 2000 uses took 65 s). The summary has
  two halves. Of the language (`shell-parser/command-effects.ts`): the pipelines write no state
  the reader tracks (an assignment, a loop variable, `printf -v`, a builtin of
  `shell-parser/state-builtins.ts`, a function, a redirection to a file, a here-document, a
  command substitution) and read none (`$var`, a positional parameter, `$?`, a redirection
  from a file). Of the reader (`shell-invocations/script-effects.ts`): read alone, they write
  no file, run no text and send no output to another command. What they read or run (`cat f`,
  `sh gen.sh`) and the files a program the reader does not know may copy into (`foo a b`) are
  kept with the value as its flow (`make-scripts/shared-flows.ts`, round 5). The one fixed
  list is `STATE_BUILTINS`: the POSIX special built-ins (XCU 2.14) that change state, with
  `read`, `getopts`, `hash`, `alias`, `unalias` and the bash builtins of the same kind; it
  is a property of
  the language, not a list of programs. The value as a whole must change no name, code or
  descriptor (`eval`, `.`, `alias`, `exec`, a function) and hold no here-document.
- A middle that reads a variable is not shared: `SETUP = G=openapi-typescript; echo a; npx $$G
  a.yaml -it; echo b` reads `$G` in its use's text, so each use pastes it whole and `-it` is
  renamed there (round 3 lost that rename). Carrying the bindings into a shared read was
  rejected: a binding can come from the use's line, from another value or from the environment,
  and the paste reads all of them as the shell does.
- A use pastes the first pipeline, a stub (`:`) and the last pipeline. The shared pipelines are
  one script, read once for all uses; a rename there is made once, at the value.
- The seams are checked in each shell that reads a use: each logical line of a recipe, or the
  whole recipe under `.ONESHELL`. The stub must be a top-level pipeline of its own, or one in
  the line of a `sh -c` that is quoted whole and that the outer shell does not expand; the
  shell must hold no here-document and change no name, code or descriptor, and define no
  function of a name the shared pipelines run. Where that is not certain (the stub is in a
  group, a pipe, `$( )`), that use pastes the whole value.
- The data the shell of a use reads or writes meets the shared pipelines through their flow
  (round 5). Round 4 pasted the whole value at each use that read a file the middle may copy
  into (`GEN = cp a.yaml b.yaml ; … ; npx …`, `cat b.yaml` in each rule): 2000 copies in 2000
  rules took 73 s. Decided: the flow of the middle is read once per node, as groups of the files
  it runs and the copies it may make, joined by the keys they share (a file whose name is not
  known as written meets every group). A use takes only the groups of the keys its shell reads or
  writes, and the reader adds them to its data flow at the stub, as if read there; a repeated
  copy counts once. Data flows join as sets, so a read before the stub and one after give what a
  flat read gives (that is the order rule: a read before the stub is no worse than a flat read,
  which also joins it). No conflict pastes a value whole any more. paste-cp-rules at N=2000 now
  takes 1.3 s.
- Only recipe lines paste stubs: the output of `$(shell)` is text make reads again, and an
  uncertain line may not run, so they paste each value whole.

The work of a file is then linear: each value is lexed and parsed once, and each use reads its
own text with the two ends of what it pastes. A residual bound stays, per use only: one
use, one reference of a recipe, pastes at most 64 KiB in full (`MAX_PASTED_TEXT`), which only a
single pipeline of that size or a value whose pipelines are not shared reaches. Round 3 charged
that bound to the whole recipe, so one rule of 2000 lines that each paste a long value got
`deep-paste` steps; round 4 charges each reference. A value that reaches itself is not pasted
(make stops on it). The depth bound `MAX_PASTE_DEPTH` (16 values) is gone since the fifteenth
review: the values a value pastes are read first, deepest first, on a stack of their own with
a guard against cycles and a node per value, so a chain of any depth pastes in linear work.
Past these, the reference stays a hole and the line gets the step
`uncertain-make-text` with the cause `deep-paste`, which names the renames a read of the line
with the reference as one word would make (item 6: never silence). Ordinary files reach none of
these: the GNU make cases in `gnu-make-shared-values.test.ts` (200 uses of a 20-line value)
get no step and the right rename. So do the 30 cases of round 4 in
`gnu-make-shared-pipelines.test.ts` and the 20 of round 5 in `gnu-make-shared-flows.test.ts`
(a middle that copies `x.sh` into the script a later command runs, sets a variable from input,
or hashes a name), run by GNU make before and after the migration with every migrated file.
Round 5 also reads a here-string of a command that may run its input (`read -r G <<< …`,
`foo <<< …`, `sh <<< …`) as data, as a here-document is, and the variables that `read`,
`mapfile`, `readarray` and `getopts` set as values the run decides: rc.16 gave those steps,
step 5 had lost them. Review
trigger: a real project that gets the `deep-paste` step. Growth cases: `paste-doubling-uses`,
`paste-deep-doubling-uses`, `paste-long-value`, `paste-long-list-uses`, `paste-chain-uses`,
`paste-long-unshared`, `paste-unshared-rules`, `paste-unshared-doubling-uses`,
`paste-quoted-uses`, `paste-cp-rules`, `paste-cp-readafter`, `paste-cp-1k-uses`.

**Step 5, review rounds 6 and 7: second shells and Dockerfile shells.**
- A shell that reads its script from its input (`sh`, `bash -s`, no `-c`, no script file)
  runs its here-string as a script: `sh <<< 'npx openapi-typescript a.yaml -it'` is read as
  the `-c` word of a shell is, and renamed, as rc.16 did. A here-string of another program
  stays data that may run, with a step; a here-document of a shell was a script already.
- The body of `$'…'` that becomes script text (a here-string, `sh -c`, eval, any copy of a
  word after quote removal) is decoded as bash decodes it (`shell-lexer/ansi-c.ts`
  `ansiCPieces`): each escape is one character of the derived text, placed at its escape with
  the SourceMap `write` that printf and YAML escapes use, and a NUL ends the text. So `\n`
  and `\t` split commands and words as they run (`-it\n` was silent before, `\t` in rc.16
  too). A word or a generator name that holds a decoded character is longer in the Source than
  in the text: it is not written as it is, so it gets a step, never a patch (`\x2dit`).
- A Dockerfile `SHELL` of cmd.exe or PowerShell sets the RUN, CMD and ENTRYPOINT shell forms
  after it to the Windows reading, by the rule the CI front-ends use (`windows-shells.ts`
  `isWindowsShellProgram`). A later `SHELL` changes it, a bare `RUN <<EOF` with a shebang
  runs its own program, and a `FROM` starts with the shell of the stage it names (by `AS`
  name or number, as the image keeps it) or, for an image, with the default.

A value of shell syntax set in the branches of a conditional (`ifdef`, `ifeq`, a later `=` in
one branch) has no single value, and make runs one branch the tool cannot know. Decided: each
branch is pasted (`variants` of the script, `make-variant-findings.ts`) and read on its own. A
step of any branch stays. A rename stays only where every branch whose text reaches its place
makes it; else the line gets one `uncertain-make-text` step with the cause `conditional-value`
that names the renames (item 6). Each extra branch is a copy of the shell that reads the
reference: its logical line, or the whole recipe under `.ONESHELL`; the copies of one shell
share the paste bound of a use, so the work stays linear. Rejected: pasting the first branch only (silent where the other
branch runs another program) and a hole for every conditional value (silent where `;` in the
value ends the generator before the flag).

**Oracles.** The tip before each switch (shadow mode); rc.16 and rc.15 through
`shell-fuzz-cli.ts`; GNU bash 5.3 and GNU make 4.4.1, built from pinned GNU tarballs by
`scripts/build-shell-oracles.sh` in the `shell-oracles` CI job, and the runner's GNU make 4.3
for the make parity tests in the test job; unbash for command and word
boundaries. A local run without bash 5 skips the bash cases and says so: bash 3.2 is not used
where it is known to be wrong. `BASH5` and `GNU_MAKE` name the binaries.

### Simplification audit after step 5

Done on 2026-12-07 at 46600320, with no change of behaviour: the output (patches and steps) of
13,017 projects (the fuzz of 4 seeds and 11 kinds, the fixture projects and the review cases of
step 5) is the same before and after. src went from 39,774 lines in 297 files to 39,718 lines in
295 files; 8,345 lines are comments.

- **Merged copies of one rule:** the POSIX and Windows shell names (`shell-scripts.ts`), the
  writers `echo` and `printf` (`producer-texts.ts`), the start of a command
  (`shell-word-parts.ts`), the make recipe prefix (`make-programs.ts`), a lone process
  substitution (`second-shells.ts`), the lists inside a compound command (`shell-ast.ts`), and
  the operators `<` and `<<<` (`shell-syntax.ts`).
- **Removed:** exports that no reader used, or only their own test.
- **Why the size stays near 40k:** no other copied rule was found. The growth from rc.16
  (19.4k) is new reading: the shell parser and lexer (3.3k), the second-shell and data-flow
  models (5.1k in `shell-invocations/`) and the pasted make values (2.3k in `make-scripts/`).
  The lint rules of this package (300 lines per file, 30 per function) keep modules small, so
  merging a small module into its only user mostly breaks the file limit and saves only imports.
- **Fixed after the audit (`fix(migrate)`):** two rules decided whether a shell reads a
  here-document as its script. `heredoc-scripts.ts` read only the first word (`sh` with options
  only) and `cat`; `second-shells.ts` reads past launchers with the role tables. So
  `sudo sh <<EOF`, `env sh <<EOF`, `bash -s a b <<EOF`, `cat <<EOF | sudo sh` and
  `tee <<EOF | sh` were silent (rc.16 too). Now one rule decides, the one of
  `second-shells.ts` (`readsScriptInput`, `passesInput`), and `heredoc-scripts.ts` is gone; a
  `tee` or `cat` with a here-document writes that, not the pipe. `heredoc-shell-argv.test.ts`
  checks the forms against bash 5. The review after it narrowed the pass-through: `cat` passes
  its input only with `-u` or `--`, `tee` only with `-a` or `-i`, and each also passes a
  here-string. Any other program that reads a here-document or a here-string and feeds a shell
  (`sed`, `tr`, `cat -n`, an unknown one) writes that input unread, so a step; `sudo -s` and
  `sudo -i` with no command are shells that read their input.
- **Atomic renames (second review):** a flag of the generator was renamed where its name could
  not be (a YAML escape in the name, a make value pasted into it), so the old program got
  `--immutable`. Now the invocation policy (`atomic-renames.ts`) renames the flags only with
  the name; otherwise one step names the name and the flags kept with it. The shell fuzz checks
  that no output gives a renamed flag to an old generator name. The same review fixed three
  reads: `xargs` gives its input as arguments, so `xargs sh <<EOF` reads no script; `@` after
  `&&` in a make value is no recipe prefix; and make takes the prefix off each line that a
  `define` of many lines pastes into a recipe.
- **Caller words (second review):** words a caller passes on to a body that runs the generator
  reach the generator, so the renamed generator got the caller's `-it`. Now the policy gives a
  `caller-arguments` step (item 6: a step unless proven safe) where the words come from: at
  the generator when a whole word of its argv is a positional parameter (`"$@"`, `$1`,
  `$(1)`; not `$(1).yaml`), at each use of an alias whose value ends in the generator (at the
  alias when the text has no use), and at a package.json script that passes words to a
  script that runs the generator (`npm run gen -- -it`, `pnpm gen -it`, `run-s "gen -- -it"`;
  `package-script-calls.ts`). Literal words with no old flag give no step.
- **Atomic renames in both directions (third review):** a flag that quotes split (`-"i"t`,
  `$'\x2dit'`) or a variable holds (`$FLAGS`) cannot be renamed where it is written, yet the
  name was renamed, so the new generator got `-it`. Now such a flag blocks the invocation as a
  name does: it keeps its name and every flag, and one `old-name-in-command` step lists the
  kept flags and the blocking word, as the Source writes it (`-"i"t`, `$'\x2dit'`: step text is
  Source slices). A whole variable after the generator that the file gives no value, or one
  whose value expands another (`FLAGS="$1"`), may hold old flags too (item 6: a step unless
  proven safe), so it blocks the same way: `$FLAGS`, `$(OPENAPI_FLAGS)`, `{{args}}`,
  `{{.CLI_ARGS}}`, `${{ env.FLAGS }}`. A variable that is the value of an option that takes
  one (`-o $OUT`, `--output=$OUT`) or the spec (the first word that is no option) blocks
  nothing; positional parameters stay with the caller model. The shell fuzz checks both
  directions: no old name with a new flag, and no new name with an old flag of its own command
  unless a step covers it.
- **Caller model (third review):** a step is given only where an old flag can reach the new
  generator. When every caller is in the file (function callers, `sh -c 'script' sh args`)
  and none passes an old flag, there is no step; a caller that passes one gets a step that
  lists only the flags it passes. Callers the tool cannot see (`"$@"` of an entrypoint) give
  one short step at the generator; a lone `$1` of an unseen caller is most often a value and
  gives none. Words that the command line of make, just or Task fills (`$(ARGS)` of
  `$(MAKE) gen ARGS=-it`, a just `*args` parameter, `{{.CLI_ARGS}}`) are unknown variables:
  they block the rename, as above.
  Package scripts are read across the workspace: `pnpm -r`/`--filter`, `yarn workspace(s)`,
  `npm --workspace(s)`, `turbo run`, `nx run`/`run-many`/`affected` and `lerna run` call a
  script of any workspace package.json (`nx g` is nx's own command). Each format reuses its own
  reader; no new scanner.
- **Where a variable is known (fourth review):** a shell variable is known at a use only when
  every path from the start of the script to the use sets it in the same shell, with no unknown
  code in between. One module holds the rule (`shell-policy/variable-reach.ts`): a set counts
  when it runs on every path (not in a branch, a subshell, a pipeline of more than one command,
  a function body or a held text); a `read` of the name or a `source`/`.` ends what is known;
  a set after the use says nothing. The value at a use is read only from the sets that reach
  it (the last sure set and the sets after it), found by binary search, so a script that sets
  and uses one name N times is linear (it was quadratic: each use read all N values). A
  workflow input, a `vars` expression and a matrix value are open: a run may give any value,
  so a whole word of one blocks the rename as an unknown variable, and a matrix word whose
  values hold an old flag blocks it with the word as written (`${{ matrix.flags }}`, `$FLAGS`
  of a GitLab `parallel: matrix`); the step names that word, not the matrix lines, since the
  values may be on many lines. The step has no list of the matrix values that hold the flag
  (`heldBy`): the matrix reader gives a job its values as shared data, without places (pairs
  of jobs that alias one matrix are read once, and a `fromJSON` text gives values with no
  span of their own), and a step's places are in the script's coordinates, mapped through the
  embedded Source, while matrix values are in the document's; listing them needs spans in the
  matrix pairs, a second locator and a new field through findings and the report. Review it
  when a user asks where the value is.
- **Reach per scope (fifth review):** "every path from the start of the script" blocked a set
  and a use in one function body, branch, loop body, subshell, pipe part or `sh -c` script.
  The InvocationFinder now gives each command its scope (`command-scopes.ts`: script, branch,
  loop, subshell, function; a `{ …; }` group is none, it runs where it is) and whether it runs
  on every path from that scope's start (not after `&&`/`||`, not held by a variable). A set
  reaches a use when it is sure in the use's scope or in one around it; a set in a scope inside
  says nothing outside (a branch's set may still give the value, as one of the sets after the
  last sure one). A loop may run again, so the sets later in it reach a use before them. A
  function body is read where it is called: a use that its own sets do not give takes what
  reaches every call (none called: unknown), and a call gives its caller the sets of the body's
  own shell at the call (`function-effects.ts`, each body read once, `local` and subshell sets
  kept inside; a recursive call is unknown code). A `for` loop's name, `printf -v`, `read`,
  `source` and an eval of text the run gives end what is known. Each use walks its scopes up
  and stops at the first sure set, a binary search per scope, so the work stays linear.
  A word that blocks the rename because it may hold flags the tool cannot see carries why
  (`blockerValue`), so a Makefile `?=` step says that make may take the value from its command
  line or the environment.
- **A second shell and the value from outside (sixth review):** a script that a second shell
  runs (`sh -c '…'`, a here-document a shell runs, `FLAGS=x sh -c`, `env FLAGS=x sh -c`) has
  its own scope kind, `shell`. Bash passes a name on when it is exported or came from the
  environment, and an assignment changes the value it passes, so a use there that its own sets
  do not give has the value that reaches the shell's start, or none: both are known when that
  value is. A name the command gives the shell has that value there; `unset` sets no value. A
  hole of the shell's text (`sh -c "… $FLAGS"`, an unquoted here-document) is filled by the
  outer shell, so it reads the outer scope. Where no set of the text is sure before a use, the
  value from outside the text (a workflow's `env`, a Makefile's variable, the environment)
  reaches it with the sets after the text's start (`OUTSIDE_VALUE`): a set after `&&`, a set
  later in a loop, a `read` or a `source` there keep the file's value from being the known
  one. A set in a subshell beside the use gives it nothing. The events in a function's body
  count for the uses in that body only: a call gives the others what it does, and a call of a
  function in its own body gets what reaches the other calls. A recipe's `$$FLAGS` reads make's
  value as `$(FLAGS)` does. `$npm_package_config_*` stays open, and its step says that npm
  takes it from package.json's `config`, which `npm config` or the environment may replace.
- **A sourced file (seventh review):** a shell script's `source FILE` or `. FILE` with one plain
  path word that holds a `/` (`set -a; . ./.env`) runs the file in the script's own shell, so
  the tool reads it (`shell-policy/sourced-scripts.ts`): the sets the file leaves at its end, as
  a use there reads them, are sets at the source, sure where the source is on every path and
  the file's sets give the whole value. A `.env` is shell assignments and is read as a script;
  `set -a` changes nothing here, as a second shell already gets the value or none. The path
  starts from the script's folder or the project's; it names a file only when exactly one of
  them holds one and none is unknown. The plan reads the sourced files through the read context
  of the files Makefiles include (`makefile-read-context.ts`), so a file both name is read once,
  an ignored `.env` too; a listed file that no kind reads by its name is migrated as a shell
  script. Each file's effect is kept per folder list, so N sources of one file read it once.
  Stays open, as before: a missing or unreadable file, a path with an expansion, a glob or no
  `/` (bash looks for it on `PATH`), a path outside the project, a source with arguments or
  assignments before it, a source after a `cd` of the script's shell, and a file that runs
  `cd`, `return`, `exit`, `exec` or a declaration builtin at its top level, or sources what the
  tool does not read. A file sourced again while it is read is a cycle: open. Sources are read
  16 deep: a chain then costs at most 16 times its length; deeper is open. Only shell script
  files read sourced files: in package.json scripts, CI steps and recipes the current folder is
  the front-end's, which they do not pass yet, so a source there stays open. A path with a
  known expansion (`. "$DIR/env"`) stays open too: its value comes from the reach the source
  itself feeds. A source refers to the file's one effect and does not copy its names: a name's
  events at a source are made when a use reads that name (`reach-timelines.ts`
  `eventsOfName`), so N sources of a file of M names cost N + M, not N × M (review round 7:
  8,000 sources of a file of 8,000 names ran out of memory). A value that is one other name the
  file sets (`FLAGS=${BASE}`) is read through the file's own reach, 16 deep; one the file does
  not set is open. A function a sourced file defines is part of the file's summary: its body's
  sets, as the function-call rule reads them (`sourced-functions.ts`), so a call in the script
  after the source applies them; a body that sets a name with a value the tool cannot read,
  reads it, changes the folder, sources a file or calls itself makes the call open. A `local`
  name stays in the body. A function's own body sees what its callers leave at their calls
  (ninth round, `sourced-function-callers.ts`): the callers are known when every file of the
  project that names the sourced file (or a file in its chain of sourcers) by its last path
  segment is a script the plan reads and sources it. Each caller's calls of the function then
  give a value per name: a known text, the run's own value (no set before the call), or open
  (a prefix assignment, an unread value); the body is read with the join of them all
  (`function-caller-events.ts`), and the run's PATH where a caller gives none. A program word
  the tool cannot read (`eval gen`, `$CMD`), another word naming the function, or a file it
  does not read that names the sourced file make the callers unknown: the body is read as
  before, with open values, and a flag a caller sets stays a step.
- **Shells that CI values share (seventh review):** the items of a GitLab job's
  `before_script` and `script` run in one shell, and `after_script` in another
  (`gitlab-job-shells.ts`). Each item is read on its own, with what the items before it leave at
  its start (`shell-effects.ts` `priorShellAfter`): a `read FLAGS < f` or `FLAGS=$EXTRA` in an
  earlier item makes the name open in the later ones. A job without its own `before_script` runs
  that of the last job it `extends` that has one, else `default`'s (or the old top-level key);
  one it extends from another file is unknown: open. A job that `needs` or depends on a job with
  `artifacts: reports: dotenv`, or lists neither while such a job exists (an earlier stage,
  whose order is not read), starts open: the report's names come from the run. A GitHub Actions
  step that writes `$GITHUB_ENV` passes names to the later steps of its job
  (`github-step-shells.ts`): an `echo NAME=value` redirected there sets NAME, known when the
  value is literal, else open; any other write (`cat file`, `tee`, `printf`, a heredoc) may set
  any name. Those names may stand beside the step's own `env`, so a name may have either value.
  Each item adds only the names it sets as a layer over the earlier ones (`prior-names.ts`), so a
  job of N items costs N layers, not N copies. A value two shells run (an alias, a `!reference`)
  is read once: where its shells leave different things, it starts open. A folder written to
  `$GITHUB_PATH` comes first in PATH in the later steps; it is read by the PATH rule below.
- **A bare generator name after a PATH change (eighth review):** `openapi-typescript …` without
  a runner is found through PATH (`search-path.ts`, in the program rule of
  `script-findings.ts`). The PATH that reaches it is read with the one reach machinery: the
  command's `PATH=…` prefix (or `env PATH=…`), the text's own sets, a sourced file's sets, the
  earlier items of a CI job, `$GITHUB_PATH`, a GitLab `variables` or Dockerfile `ENV` value.
  An added folder that the project holds with a file `openapi-typescript` (`.cmd`, `.ps1`)
  makes the name run that file, a wrapper the migration does not rename: a step. An added folder
  the tool cannot read (an unknown expansion, an absolute folder that is not the system's, any
  project folder where the project's files are not given) is a step too. `node_modules/.bin`,
  `$HOME`, system folders and folders out of the project change nothing; neither does a
  runner (`npx`, `pnpm exec`, `yarn`), which finds the package itself. Only a PATH set
  that reaches the use counts (tenth review): one after the use, in a subshell, in a function
  that is never called, or a `local PATH` leaves the use running the package, so it is renamed;
  the rule reads the same reach as every variable, so it stays linear. A prefix of another
  command does not count. In make, `PATH := …` and `export PATH := …` reach the recipe
  shells, for a bare name and for a `$(GEN)` that holds it. A set whose value expands the name
  itself (`PATH=./bin:$PATH`, `FLAGS="$FLAGS -x"`) keeps the value before it, as an append
  does (`variable-events.ts`), so the folders that earlier texts, sourced files and CI items
  added still reach the use. A name a variable holds (`GEN=openapi-typescript`, `$GEN …`)
  runs where the variable is used as the program, so the rule reads the PATH at each use
  (ninth round, `held-path-uses.ts`). If any use runs after a PATH change that leads to a
  wrapper or a folder the tool cannot read, the definition is not renamed: its value and every
  use keep their names and flags, and one step at the value names the use (`$GEN at
  gen.sh:3`). The decision is atomic across the definition and its uses, as a rename in a
  value is: each reading tags what it finds with the variable (`Finding.held`), and one pass
  over the file's findings keeps or drops them together. Every format that sets a variable
  takes part: shell sets, YAML `env`/`variables`, Dockerfile `ENV`/`ARG`, just assignments and
  make values (linked by the spans of the value, as make pastes it at the use). A value's own
  PATH step still blocks its name (an over-approximation: a step, never a wrong rename).
- **A rename inside a variable's value:** a rename in a command that a variable holds
  (`GEN_CMD="npx openapi-typescript …"` in a `.env` migrated as a script) rewrites that value's
  text; the report says so (`… (value of GEN_CMD rewritten)`). Only where a shell the tool
  reads uses the variable (tenth review, `unrun-values.ts`): the text or a file that sources
  it expands it or exports all it sets (`set -a`), or a program gets the set (`export`,
  `cross-env GEN=… node x.js`). A plain set that no such shell uses is data that a reader the
  tool does not see may take (`dotenv` in Node): its old name gets a step, not an edit.
- **Compose `env_file` and `$$NAME`:** Compose passes `$$FLAGS` to the container as `$FLAGS`;
  the container's shell, where one runs the command, reads it from the environment that
  `env_file` and `environment` give (`compose-env-files.ts`). The plan reads each service's
  env files (a string, a list, `path` items) from the Compose file's folder, an ignored one
  too; their `NAME=value` lines are sets at the start of the service's command values, as a
  Dockerfile `ENV` is for a `RUN`, under the service's own `environment`, which wins. A plain
  or quoted value is known (a quoted one may end in ` # comment`); one with `$` or `\` (Compose
  interpolates it), a line that is not `NAME=value`, and a file that is missing or out of the
  project make the names open. The `ENV` of the image a service builds (`build`: context,
  `dockerfile`, `dockerfile_inline`, `target`) comes first and `env_file` wins over it; an
  `ENV` value with `$`, or one in an `ONBUILD`, is open (tenth review).
- **Compose interpolation (tenth review):** a single `$FLAGS` (or `${FLAGS}`) in a Compose
  file is filled when Compose reads the file, from the host's environment and the project
  `.env`, not from `env_file` (`compose-interpolation.ts`). Such a word is read from those
  values: open, unless the project's `.env` gives it and the host may not (a name the tool
  cannot see is open). `$$FLAGS` stays the container's, as above; in an exec form
  (`["sh", "-c", "… $$FLAGS"]`) the same holds.
- **Workflow environment (tenth review):** the runner merges the job's global environment,
  `$GITHUB_ENV` writes included, first and the step's `env` after it (actions/runner,
  `StepsRunner.cs`), so a step's own `env` wins over an earlier write. A literal write
  (`echo "FLAGS=--alphabetize" >> $GITHUB_ENV`) is a known value. A step that runs a project
  script (`./setup.sh`, `bash setup.sh`) has the script's writes read as its own
  (`github-env-scripts.ts`, at most 64 reads a step); an expression `env:` makes every name
  open.
- **GitLab `inherit` (tenth review):** `inherit: default: false`, or a list without
  `before_script` (through `extends` too), drops the default `before_script` from the job.
- **Callers of a sourced file's functions (tenth review):** a CI file whose commands are all
  that name the file (`. ./lib.sh && gen` in a step) gives those commands as callers, with the
  step's variables (`yaml-callers.ts`); a document (`.md`, `.rst`, `.txt`, …) that names it
  is no caller. A source of `"$(dirname "$0")/lib.sh"` or `${BASH_SOURCE[0]}` resolves from
  the script's own folder, and is no computed call.
- **A value that joins names (tenth review):** `FLAGS="${BASE} --redocly r.yaml"` reads as
  each plain text of `BASE` there, joined with the rest (`text-values.ts`, at most 16 texts);
  any other expansion, quote or escape in it leaves it open.
- **Linear time for redefined names (tenth review):** a GitLab job that sets one name and reads
  it across many items was square: each read walked every earlier set. A sure set at the same
  offset as the earlier start events now replaces them (`reach-timelines.ts`), and a growth
  guard keeps such jobs linear.
- **Reach without a cap (eleventh review):** a use no longer reads at most 128 reaching sets.
  `reach-witnesses.ts` keeps, per name, function body and shell, a sorted list of the offsets of
  the sets of each class a use asks about (`value-classes.ts`: open, holds the old flag, puts a
  wrapper folder first or last in PATH, adds a folder the tool cannot read). A use walks its
  ancestor shells and binary-searches each list in `[from, until)`, where `from` is the sure set
  before it: O(depth × log N). There is no value list: the found set is the blocker and the
  step's example. 400 subshells or guards that each set PATH give the same answer as 100.
- **`$0` and `BASH_SOURCE` (eleventh review):** in a sourced file `$0` is the outer script, so
  `$(dirname "$0")` resolves from the folders of the scripts that source it, through the whole
  chain (`zero-folders.ts`); a chain the tool cannot close (a CI file sources one of them) makes
  it open. `${BASH_SOURCE[0]}` stays the file's own folder. A file that a project file only runs
  as a program (`bash scripts/b.sh`) is its own `$0` and has no unknown caller (`file-runs.ts`).
- **The folder after `cd` (eleventh review):** `folder-timeline.ts` gives the folders after each
  `cd` that runs on every path of the script's shell, to a plain relative folder or to
  `$(dirname "$0")`; any other change makes the folder unknown from there on. Sources and
  relative PATH folders resolve from it, and an unknown folder makes a relative PATH folder
  open. A folder path longer than 1024 characters is unknown, so a chain of `cd d` stays linear.
- **A branch that ends (eleventh review):** an `if` or `case` branch whose list ends in `exit` or
  `return` is a shell of its own for reach (`variable-reach.ts`): its sets do not reach a use
  after the branch.
- **Make targets (eleventh review):** a target-specific value reaches only its target's recipe
  (`make-target-assignments.ts` indexes them by plain target name; a pattern or a reference
  reads all). A reference's value is the text of the chains that reach it (`lookupAt`), each
  assignment once, with the `$(eval …)` sets of the name where a chain has a computed part.
  8,000 targets that each export PATH now take 3 s, not 64.
- **Dockerfile stages (eleventh review):** `dockerfile-stage-variables.ts` gives each
  instruction the `ARG`/`ENV` sets that reach it: its stage's earlier sets, the last `ENV` of
  the stages it starts from, and the sets before the first `FROM`. A set after the `RUN` or in
  another stage does not reach it. Each stage's last `ENV` of a name is found once, and a value
  that names another variable is followed through the chain summaries of the twelfth review,
  so long stage chains stay linear.
- **GitLab `inherit: variables` (eleventh review):** `false`, or a list without the name
  (through `extends` too), drops the top-level `variables` from the job, so the name comes from
  the CI settings: open (`gitlab-variable-inheritance.ts`).
- **Files a CI step runs (eleventh review):** `npm|pnpm|yarn|bun run X` reads the root
  package.json script X (npm also its `pre` and `post` scripts), and `uses: ./path` reads the
  `run` texts of a local composite action (`ci-step-files.ts`); their `$GITHUB_ENV` writes are
  the step's. A script or action the tool cannot read makes the environment open.
- **Dotenv files (eleventh review):** `.env` and `.env.*` are migrated as shell scripts, so a
  command they hold (`GEN_CMD=…`) gets a rename or a step even when nothing the tool reads uses
  it (`dotenv -e .env.local -- sh -c '$GEN_CMD'`). A Compose env file line whose value is only
  `$NAME`, `${NAME}` or `"${NAME}"` takes an earlier value of that file. (Replaced in the
  twelfth review: dotenv files are data.)
- **Dotenv files are data (twelfth review):** Node (`util.parseEnv`, `--env-file`), `dotenv`,
  Docker and Compose take a dotenv value whole, to the end of its line: `GEN=npx
  openapi-typescript a.yaml -it` is one value, `#` cuts only an unquoted value, and a quote may
  hold several lines. `dotenv-entries.ts` ports Node's parser with offsets (checked against
  `util.parseEnv` on 4,000 texts, and in `dotenv-entries.test.ts`). A `.env` or `.env.*` that no
  shell the tool reads sources is data (`dotenv-migration.ts`): an old name gets a step at the
  word, a value with old flags (`OPENAPI_FLAGS=-it`) one `flags-in-variable` step, never an
  edit. A dotenv file that a shell sources is also read as that shell reads it, and an edit
  stays only in an entry that sh and dotenv read alike (one line, a plain or simply quoted
  value: `isShellAlike`); any other entry gets the data steps. `.envrc` is shell (direnv
  sources it). Searches of a long file read it once (`nextFinder`).
- **Package-manager runners (twelfth review):** `pnpm x`, `pnpm run x`, `yarn x` and `bun run
  x` that write `$GITHUB_ENV` are read as `npm run x` is: the call words go to
  `package-script-calls.ts` before command roles take `pnpm` and `yarn` for launchers.
- **Counts that changed the answer (twelfth review):** removed. `$GITHUB_PATH` and
  `$GITHUB_ENV` writes are operations applied once per step (`github-env-ops.ts`): a called
  script's operations are read once and memoized, a cycle is open, and a PATH keeps one value
  per kind of what a search finds there (wrapper, open, none), so 16 or 17 writes, 60 or 70
  called scripts, answer alike (`MAX_PATH_VALUES`, `MAX_SCRIPT_READS` are gone). Dockerfile
  stage chains keep, per set, one set of each kind of its chain (expansion, old flags, PATH
  search; `dockerfile-name-chains.ts`), built from the set before it (`MAX_NAME_SETS` is gone).
  A shell value that joins references (`FLAGS="${B0} ${B1} --redocly"`) is read as one text
  where each reference is replaced by the words of all its values (`joined-values.ts`,
  `text-values.ts`), as a use joins the values that reach it: it holds every word any
  combination holds (`MAX_JOINED_TEXTS` is gone). A value that adds to its own name keeps
  the name, which the PATH search reads.
- **Bounds that stay, each step-only (twelfth review, rechecked in the thirteenth to
  fifteenth):** where the
  exact reading grows faster than linear, a bound stays, and past it the answer is a step,
  never a rename or a block that the whole reading would not give. Each one below was checked
  for what its overflow returns. `MAX_COMBINATIONS` (64, `matrix-holes.ts`): only the list of
  enumerated texts of a matrix word; whether a combination spells an old flag or package is
  decided exactly (above), and a cut list marks the program as one the run decides, so the
  overflow adds a step and never removes one. `MAX_GLUED_ALTERNATIVES` (64,
  `word-pieces.ts`): each glued alternative of a brace list is as long as the word; past it a
  word whose text holds part of the generator's name is a step (brace flags are exact, above).
  `MAX_FOLDER_LENGTH` (1,024,
  `folder-timeline.ts`): a longer path is a folder the tool does not know, an open search, a
  step. Depth bounds against crafted nesting, each giving an unread node or an unknown value,
  so a step: `MAX_SCRIPT_DEPTH` and `MAX_LEXED_DEPTH` (16 levels of scripts in words),
  `MAX_PARSE_DEPTH` and `MAX_SUBST_DEPTH` (100), `MAX_EVAL_NESTING` (16 levels of eval text,
  reported unread), `MAX_CALL_DEPTH` (16 nested make calls, reported unread),
  `MAX_PASTED_TEXT` (a use not pasted is named in `unpasted`, a step), and
  `MAX_UNLISTED_FILE_BYTES` (an ignored file over 1 MiB that a Makefile includes or a Compose
  file names is unknown to its reader, and the report names it among the skipped paths,
  `unlisted-reads.ts`, since the fifteenth review). These bound the nesting of written syntax,
  not the length of a chain of values. The fourteenth review removed the three that cut a chain
  of values: `MAX_EARLIER_TEXTS`, `MAX_SOURCE_DEPTH` and make-programs' `MAX_REFERENCE_DEPTH`
  (below); the fifteenth removed `MAX_PASTE_DEPTH`.
- **Places the reach reads (twelfth review):** `pushd d` is a `cd d` that keeps the folders
  before it, and `popd` goes back to them. A group after `||` or `&&` that ends with `exit` or
  `return` (`[ -z "$1" ] || { FLAGS=$1; exit 0; }`) is a branch that ends. After `set -e` (or
  `-o errexit`, until `set +e`), a branch that ends with `false` ends the shell; an `if`
  condition does not. `$(cd "$(dirname "$0")" && pwd)` names the script's folder as
  `$(dirname "$0")` does. A Makefile `$(eval …)` call that is a line of its own, outside any
  recipe, value or conditional block, with no reference in its text, runs in order as the line
  it holds (`make-own-line-evals.ts`). A Dockerfile name that no `ARG` or `ENV` of the stage
  chain sets is unset in the `RUN` (a base image sets no generator flags), except the names the
  runtime gives (`PATH`, `HOME`, …) and a name an `ARG` declares without a value, which
  `--build-arg` gives. `$0` folders are read by strongly connected groups of the sourcing
  graph (`zero-folders.ts`), each once, so a chain of sourced scripts stays linear. (The
  Docker rule is narrowed in the thirteenth review.)
- **No count changes a decision (thirteenth review):** the bounds that could turn a block
  into a mix or change a rename are gone. Matrix words: whether any glued combination of a
  word's matrix values spells an old flag (as a whole word, also with `=value`) or names an
  old package is read exactly, by carrying the set of reachable states of a word automaton
  (and a KMP text automaton for the package names) across the holes, with one witness per
  state (`word-automata.ts`, `matrix-witnesses.ts`); the witnesses join the enumerated texts.
  Shell values that name other values are read with a memo per set and a cycle guard
  (`resolved-values.ts`; `MAX_REFERENCE_DEPTH` is gone from `text-values.ts` and
  `joined-values.ts`), so a chain of 16 or 17 references answers alike. Brace lists in
  arguments (`-{x0,it}`) are read by state sets over the same automata (`brace-flags.ts`):
  one that may expand to an old flag is a `flags-in-variable` step.
- **Places the reach reads (thirteenth review):** `! cmd` is never an exit under `set -e`
  (the parser keeps `!` on the pipeline). `pushd +N`/`-N` rotate and `popd +N`/`-N` drop
  as bash's dirs stack does (`folder-stack.ts`). A Dockerfile name no stage sets is unset only
  when every image of the stage chain is one the tool knows (`node`, `alpine`, … in
  `dockerfile-stage-variables.ts`); any other image (an outside one, or one a project
  Dockerfile builds, with its own `ENV`) may set it, so it is open. An `ARG NAME=default` is
  open: compose `args`, `--build-arg` and CI build args replace it, as a shell
  `${FLAGS:-d}` is. A global `ARG` reaches a stage only through an `ARG NAME` there. Scripts
  that write `$GITHUB_ENV` are read in the folder they run in: the step's
  `working-directory` (or `defaults.run`), a `cd` before them, `pnpm -C`/`--dir`, `yarn
  --cwd`, `npm --prefix`; the nearest `package.json` at or above that folder gives the
  scripts. A folder the tool cannot read makes a script call open. direnv's `.envrc`
  (`PATH_add bin`, `path_add PATH`, `export PATH=…`) sets the start PATH of the scripts in its
  folder and below (`direnv-path.ts`).
- **Dotenv, thirteenth review:** a `KEY: value` line, which the npm `dotenv` package reads, is
  an entry (not shell-alike); a line with an empty key (`='`) is skipped as Node skips it, so
  it hides no later line. A sourced `.env` edit is checked over the whole lines of the entry,
  so a `#` or a heredoc that sh reads otherwise gives a step; an entry no shell finding
  covers gets the data steps. Compose `env_file` paths of any name are read as dotenv.
- **Makefile values, thirteenth review:** several plain `$(eval …)` calls on one line run in
  order, as lines of their own (read in one pass over the calls). A value whose references
  all have one known plain value (`FLAGS2 := $(FLAGS)`) is read with them expanded where make
  expands them (`make-value-ranges.ts`), but only when the result holds no old flag, no old
  name and no shell syntax; otherwise it stays unknown, so the tool never needs an edit inside
  it. A program word that glues known values to text (`$(MV)openapi_typescript@1`,
  `MV := %mv%`) runs that text: it is another program unless it names an old package, a path,
  a shell or a launcher.
- **No count changes a decision (fourteenth review):** the last bounds on chains of values are
  gone, each replaced by an exact reading in linear work, with a growth case for each.
  `MAX_SOURCE_DEPTH`: sourced files are read by strongly connected groups of the source graph,
  bottom up, each once, as `$0` folders are; a text that sources one file on every path at
  root scope keeps its own names over that file's effect (`LayeredEffect`,
  `prior-names.ts`), so a chain of sources stays linear. `MAX_EARLIER_TEXTS`: a PATH value keeps
  the first text of each class (`none < open < wrapper`, what a search finds there) instead
  of every earlier text (`byClass`, `text-values.ts`); other names keep their distinct texts.
  Values that name each other are resolved by strongly connected groups
  (`resolved-values.ts`): a cycle that only passes words keeps its least value, any other is
  open. Make: a reference's known text is read once per name and place (`KnownTexts`,
  `make-value-ranges.ts`), deep at a use and plain inside an assignment value, so `:=` and `=`
  chains of any depth answer alike. A program word that names a variable
  (`P1 := $(P0)`) is walked on an explicit stack of frames (`make-reference-walk.ts`), with a
  memo per value and lookup that a cycle cut does not fill (`make-chain-programs.ts`), and
  branches that expand to the same words joined (`make-command-expansion.ts`), so a chain of
  any length, order or branching is read exactly (make-programs' `MAX_REFERENCE_DEPTH` is
  gone). A Dockerfile stage chain finds the last `ENV` of each name a stage reads by one walk
  of the stage tree with a stack per name (`baseFinals`), so 8,000 stages no longer overflow
  a map.
- **Glued values (fourteenth review):** a variable glued to text, or two glued variables, can
  spell an old flag together (`F=-i; … ${F}t`, `-$F`, `"${F}t"`, `-$1`, make `$(F)t`, GitHub
  `env`, Docker `ENV`, npm config). This was a silence rc.16 had too; it is no longer kept. Each
  glued word is read with the flag automaton over its pieces, a known value's text carried as
  states and an open one as any text (`glued-flag-words.ts`): a word that may spell an old flag
  is a `flags-in-variable` step. Quotes are quoting, not word characters: `"${{ matrix.f }}"`,
  `'…'` and GitLab `"$F"` are the value. A dynamic matrix (`fromJSON(…)`, a whole-matrix
  expression) and `inputs.*` may hold any text, so they are open. The same matrix key used
  twice in a word takes one value.
- **Places and dialects (fourteenth review):** `$GITHUB_ENV` writes are read through `(cd web
  && npm run …)`, `make setup-env`, `make -C web`, a composite action's `working-directory`
  and `npx turbo run`. direnv's `PATH_add` reaches make recipes, `source_env .envrc.local` and
  `dotenv` files that set PATH. A Docker image is one the tool knows only with a published tag
  (`node:20-alpine`, `node:lts`); `FROM node:custom`, which a project Dockerfile may build, may
  set any name. `dirs -c` clears the folder stack. Brace lists are read only in shells that
  expand them: `#!/bin/dash`, `ash` and `posh` do not, `#!/bin/sh` may be bash (macOS) and
  does. Make `$(eval F := $$(X))` is read. A dotenv line `A=1#; npx …` renames again, since the
  edit is after the value's end. A sourced `.env` entry whose value a sourcing script uses gets
  its step there, once; an entry no sourcing script uses keeps its own data step.
- **Words the run fills (fifteenth review):** these were silences of rc.16 too, and are no
  longer kept. A positional parameter as a flag word (`$1`, `"$1"`, `${1}`, `$2`) is open
  unless the script sets the parameters itself: a `set -- …` on every path before the use
  gives its words, any other change (`shift`, a `set` in a branch or a loop) leaves them open
  (`positional-sets.ts`), and otherwise the callers decide, as for `"$@"`
  (`caller-arguments`). A command substitution as a word, in backquotes or nested in another
  (`$(echo $(printf %s -it))`), is read as `$(…)` is: a word the run fills.
- **Make values decided together (fifteenth review):** a program reached through a reference
  (`V0 = cd . && npx openapi-typescript`, `V1 = $(V0)`, recipe `$(V1) a.yaml -it`) is pasted
  through a chain of any depth, so the rename in `V0` is decided with the flags at each use and
  never leaves the old flag beside the new name. A make function that gives one of its
  arguments (`$(if x,--alphabetize)`, `$(or …)`, `$(and …)`, `$(strip …)`) gives each argument
  or nothing (`make-value-choices.ts`, at most 64 choices, 16 calls deep, past them open). A
  value make reads from the environment until the file sets it (`$(X)` before `X := -it`) is
  open, as GNU make reads it; this was checked with GNU make 4.4.
- **Steps that change the environment (fifteenth review):** a `make` or `npx turbo run` step
  of a workflow opens the values after it only if a target or task it reaches writes
  `$GITHUB_ENV` or runs code the tool cannot read: the reached targets are read from the
  Makefile (`make-step-recipes.ts`, `-C` folders and goals by `make-step-calls.ts`; includes,
  `eval` and computed targets are unknown), and turbo tasks by the `dependsOn` of
  `turbo.json`. A remote action (`uses: acme/x@v1`) may write `$GITHUB_ENV`, so the values
  after it are open; `actions/checkout` does not. A sourced file whose sources form a cycle is
  read to a fixed point of its effect (`sourced-cycles.ts`; the 8-round bound of then is gone
  since the sixteenth review), and a
  `return` at file scope ends what the file sets on that path (`sourced-returns.ts`).
- **Work (fifteenth review):** the texts of any name keep the first text of each class, with
  the program word and whether it names the old package in the class (`byClass`), so a GitLab
  job whose items each add to the flags (`FLAGS="$FLAGS --a1"`) is linear (105 s at 4,000
  items before). Make lookups are shared by place (`lookupKeyAt`), so the known texts and the
  program walks of a chain are read once for all the recipe lines that see the same values
  (35 s at 2,000 lines of a 2,000-deep chain before). Each has a growth case.
- **CI values and goals (sixteenth review):** `${{ env.FLAGS }}` reads what earlier steps wrote
  to `$GITHUB_ENV` (a prior step, a `make` step, a remote action) exactly as `$FLAGS` does, and
  a step's own `env:` wins over such a write. A computed `make` goal (`make $TARGET`, `make
  $(echo env)`, `make ${{ inputs.target }}`) is a call the tool does not read; `.DEFAULT_GOAL`
  counts only when its value is plain text. `turbo --filter=api` runs the tasks of the named
  packages only (`turbo-filters.ts`; paths, globs, `...` walks and git ranges stay every
  package). The official actions (`actions/setup-*`, `cache`, `checkout`, `upload-artifact`,
  `download-artifact`, `pnpm/action-setup` and the like) have a table of the names each writes,
  read from their sources (`github-official-actions.ts`, a link per entry); every other remote
  action still opens every name.
- **Make readings (sixteenth review):** a use in a Makefile is decided over every reading that
  reaches its line: `ifdef` branches, target-specific and pattern values (`make-use-words.ts`,
  one paster per reading). A reference whose values differ by branch, one of them shell syntax,
  is a step at the use (`conditional-value`). A flag is renamed in a shared value only where
  every read of that value makes the same edit; else each read keeps it and gets a step
  (`shared-value`), so `--immutable` never reaches another program through a shared value.
  `$(if COND,…)` whose condition is plain text gives the argument make picks, and only `if` is
  decided so: `or` and `and` still give each argument or nothing (`strip` gives its argument
  since the seventeenth review).
- **Callers and parameters (sixteenth review):** a function has parameters of its own: its
  `set --` and `shift` decide its `"$@"` (`positional-sets.ts`). A function's callers in the
  script (also through `f() { g "$@"; }`) that give it only literal words, where each function of
  the chain reads its parameters in that one command, get their old flags renamed with the
  generator's name (`script-function-callers.ts`), in the same atomic decision. Every other step
  of `$1` or `"$@"` names the old flags the tool sees: past a `shift` or a `set` in a branch,
  those of the earlier sets and of the callers, and for a script the flags its runs in the
  project pass after its path (`sh gen.sh -it` in package.json, a recipe or a CI step,
  `script-run-callers.ts`). These runs are not renamed: anyone may run the script with other
  words.
- **Sourced programs (sixteenth review):** a program a sourced file sets (`lib.sh`
  `CMD="npx openapi-typescript"`, then `$CMD a.yaml -it` in `gen.sh`) is decided with the flags
  at the use, as one the script sets itself (`sourced-programs.ts`): every value runs the
  generator, so the flags are renamed with the value; some may run another program, so a step
  names them. A script that sources, up its chain, a file that names the old package is read
  even when it names none itself (`namingSourcers`); other sourced files are not read for it.
- **Exact forms for the caps (sixteenth review):** a cycle of sourced files is read by a
  worklist to its fixed point (`sourced-cycles.ts`): a file is read again only when a file it
  sources changes, and a file whose summary changes more times than the cycle has files makes
  the cycle open (a step); `MAX_CYCLE_ROUNDS` is gone. A file that returns and sources another is
  read without layers, so a `return` guard no longer opens a cycle. The three caps on make
  values and calls that stayed then are gone since the seventeenth review (below).
- **Work (sixteenth review):** a make step or a turbo step of a workflow reads the Makefile's
  parse and target map once per file, and the recipes reached from a target once per (file,
  target), by a walk with a memo per target; turbo tasks are memoized per (`turbo.json`, task).
  Growth cases cover many make steps, many default goals and long turbo dependencies.
- **Reports (sixteenth review):** the Skipped text no longer says "flags kept" where flags were
  renamed.
- **Callers as a graph (seventeenth review):** the callers of a function are found by one pass
  over the call graph of the script (`script-function-callers.ts`): the calls are indexed by
  the name they call once, each function is walked once with a memo and a visited set on an
  explicit stack, so a chain of 3,000 functions does not overflow and a chain where each
  function calls the one before twice (`f1() { f0 "$@"; f0 "$@"; }`) is linear, not exponential.
  A recursive call (`f -it` inside `f`) is a caller, and a call written before the definition
  at top level runs nothing. Where a caller script is visible (a package.json script, a recipe,
  a CI step, a script that sources the function's file), the step of the generator's `"$@"` is
  given at the caller's own `path:line` with the flags it passes (`script-run-flags.ts`
  `callerSitesIn`); only where no caller is visible does the step stay at the generator, and
  only then does it say the callers are not seen. A package.json script may get more words from
  its runner (`npm run a -- -it`), so its site is never known.
- **Sourced programs in CI and under a condition (seventeenth review):** a CI step that sources
  a file (`. ./lib.sh` in a `run:` block) reads the file's program at the use, as a script does
  (`ciSiteOf`), and a source under a condition (`[ -n "$X" ] && . ./lib.sh`) is a layer that may
  not run: the use is decided over every reading, the value before and the sourced one, so a
  step names the flags when one of them is another program. Each summary of a sourced file is a
  delta over the summary of the file it sources (`layered-effect.ts`, iterative), keyed by a
  hash of its names (`effect-hashes.ts`), so a ring of sourced files compares versions, not JSON,
  and is linear.
- **Command-line values of make (seventeenth review):** `make gen V0='npx other'` in a CI step,
  a script or a package.json script gives the Makefile's `V0` another reading
  (`make-command-line-overrides.ts`, `make-command-line-callers.ts`): a use that reaches it gets
  a step, and its flags are not renamed.
- **Words of a value (seventeenth review):** `CMD="cd . && npx openapi-typescript"` holds the
  word `&&`, not an operator: `$CMD a.yaml -it` runs `cd` with the words after it, so the value
  is not renamed and the use gets a step (`held-commands.ts`, `valueDefinition`); only a value
  that `eval` or `sh -c` runs is read as code.
- **Exact forms for the last caps (seventeenth review):** `MAX_CALL_DEPTH`, `MAX_VALUE_CHOICES`
  and `MAX_CHOICE_DEPTH` are gone. The calls of a make text are parsed once (its closes) and the
  tree is walked with an explicit stack (`make-expansions.ts`, `make-unread-calls.ts`). The words
  of a value with choices (`$(if …)`, `$(or …)`, `$(and …)`, `$(strip …)`) are read as a DAG of
  segments (`make-value-choices.ts` `valueWords`): each segment once, each choice the union of
  its options, so the work is the length of the value, not the product of its choices. A word
  is known only where it lies in one segment on every path; where text glues across a choice
  (`-$(if $(X),it,)`) the words differ by path, so the value is open and its use gets a step.
  `$(strip …)` gives its one argument for certain, its blanks made one. A nested call whose
  arguments are read on their own is held as one stand-in character in the scripts that hold
  it (`short-holes.ts`, `EmbeddedScriptBuilder.writeHole`), each word given its text back after
  the read; an argument that is one such call is not read again as a line of one word. A
  `$(strip …)` of a name is expanded on an explicit stack (`strippedText`). A nest of any depth
  is read in linear work; the growth case of nested calls guards it.
- **Make prerequisites (seventeenth review):** the dependents of each target are indexed once
  (`make-rules.ts` `dependentsIndex`) and read only for a name some target assignment sets, so a
  chain of 2,000 rules is read in 1 s (29 s at 1,000 before). The step of a value set for a
  target says that the value also holds in the recipes of its prerequisites.
- **Official actions (seventeenth review):** an action named by a commit SHA may be an imposter
  commit of a fork, so only a tag or a branch of an official owner reads the table; a SHA or a
  missing ref opens every name. The conditional writes (`GOROOT` of old Go, `NODE_AUTH_TOKEN`
  with `registry-url`, `LD_LIBRARY_PATH` on Linux) are read from the sources linked per entry and
  are names the action may write, which open the value they hold.
- **Gates (seventeenth review):** the reviewer's mixed-rename check (each case run before and
  after the migration: scripts by their shells, Makefiles by GNU make, package.json scripts by
  bash, with stubs for npx and the generators) is a permanent gate on every case set; it finds
  no use whose program and flags differ without a step. Growth cases cover chains, diamonds and
  fans of shell functions, rings of sourced files (also with `return`), chains of make
  prerequisites and nests of make calls.
- **Callers that change the words (eighteenth review):** a caller on a forward chain that runs
  `set -- …` before it forwards (`h() { set -- -it; f "$@"; }`) is no pure forward: its `set`
  words are its literal arguments, so the call gets a step; a `shift` keeps the rename. A call
  through a variable (`c=f; $c -it`) is read through the variable's literal values, and gives a
  step where they are not known. An unquoted forward (`f $@`) splits the caller's words, so
  `f "-it --alphabetize"` passes `-it` (`passedFlags`).
- **Command lines of make everywhere (eighteenth review):** each make call is read with the
  shared command reader in every reader (CI blocks with `\`, GitLab lists, quoted items and
  `!reference`, justfile, Dockerfile `RUN`, compose `command`, package.json scripts). Words the
  tool does not see after make (`$ARGS`, xargs, stdin), a `MAKEFLAGS` assignment or `make -e`
  with the environment may set any name (`isAnyOnCommandLine`), so a use that reaches a name
  gets a step. `npm run gen -- V0=x` with `"gen": "make gen"` passes `V0` to make; that script
  also gets a step at its own line, since run alone it gives make the file's value
  (`namePassingScripts`).
- **Package scripts as callers (eighteenth review):** each command of a CI file, Makefile,
  justfile, Dockerfile or shell script that runs a package script (npm, pnpm, yarn, bun; the
  package found by cwd, `working-directory`, `-C`, `--prefix`, `--filter`) is a caller of the
  script, like a function call: npm passes the words after `--`, the others every word after
  the script's name. A script that runs the generator gets a step at each caller that passes
  old flags or words not seen, named with the flags; a `"$@"` forward continues through the
  shell callers. The generic "anyone may run it" step stays one line on package.json.
- **Linear forms (eighteenth review):** function effects are read on an explicit stack with a
  memo per forward call (`function-effects.ts`); the owner of a name in a stack of layered
  effects is found by binary lifting (`layer-owners.ts`); target-specific values are pushed down
  the prerequisite graph once, over its strongly connected parts, with a summary of 0, one or
  many values per name (`MANY_LISTS`). A ring summary compares the values themselves when the
  hashes are equal, so exactness does not rest on a hash. The stand-in of a short hole is a
  side table by position (`Hole.isShort`), not a sentinel character in the text.
- **Make value shapes (eighteenth review):** a value with choices is read as a set of shapes:
  solid, or split with its first and last words, its head and tail text, and an inner count of
  0, 1 or many words; past `MANY_SHAPES` (32) shapes the value is open and its use gets a step.
  `$(strip …)` is applied per path, and an inner word next to a blank end becomes a word only
  once text glues to that end. `$(call NAME,args)` and `$(value NAME)` with plain arguments are
  read as NAME's template with `$(n)` replaced. A computed call word in a recipe
  (`$(if $(X),-it,--alphabetize)`) is a reference to its known words, so its flags get a step;
  inside an assignment value the options are renamed in place, and the calls nested in a call
  already read are skipped, which keeps the reading linear. The value `x ; y` holds `;` as a
  word, not an operator, so it is not renamed.
- **Regressions of this round and their guards (eighteenth review):** a whole-file test for
  `MAKEFLAGS` ran per make call (quadratic in make steps): it is memoized per file, guarded by
  the growth case of many make steps. The folders of YAML places were built from their full key
  paths (quadratic in deeply aliased lists): they are read by parent and head, guarded by the
  growth case of a chain of aliased lists. Growth cases also cover forward chains, back rings,
  prerequisites with references, chains of target values, layered rings, many choices and
  recipe nests.
- **Gates (eighteenth review):** the mixed-rename check runs each case with `X` unset and with
  `X=1`, runs GitHub `run:` blocks and GitLab jobs (with `!reference` expanded), and stubs any
  other program and npm, pnpm and yarn; it is a permanent gate on every case set, with the
  round's cases added.
- **Make names set from outside (nineteenth review):** a `MAKEFLAGS` exported by a file a shell
  script sources (followed transitively) reaches its make calls. `MAKEFLAGS += -e` in the
  Makefile itself lets the environment win for every run, so a CI `env:` name is a command-line
  name. A Compose exec-form list (`command: ["make", "gen", "V0=x"]`) is one command of its
  quoted items; the body of a Dockerfile `RUN <<EOF` heredoc run by a shell is shell text; a
  Taskfile's `cmds` are commands in the Taskfile's folder. Each outside call that may set a name
  a Makefile assigns gives the step `outside-make-value` at the outside call's own line, named
  with the Makefile and the names, since the mixed-rename check and a reader look there first.
  `make -C dir` and `-f file` select the Makefile the call reads (`make-call-targets.ts`), so a
  call of another folder's Makefile sets nothing in this one.
- **Pattern rules and passed-on calls (nineteenth review):** a pattern rule's target (`%.gen`)
  is built for each literal prerequisite it matches (`top: x.gen`), so the target-specific
  values of `top` reach its recipe. Passed-on script calls are found by a post-order walk with a
  memo of ends per command (`passed-on-calls.ts`), not a visited set per call, which lost the
  second path of a call reached with other words.
- **Callers through names and splitting (nineteenth review):** `${!c}` names the function that
  `c`'s value names (two levels). An assignment to `IFS` anywhere in a script makes the split of
  an unquoted `$@` unknown, so its callers get a step. The names of a variable are one set per
  variable, added in place, which fixed an out-of-memory read of many reassignments.
- **Launchers and where words go (nineteenth review):** `corepack`, `npx`, `env`, `time`,
  `sudo` and the other pass-through launchers run the package manager after them with the same
  words, so `corepack pnpm a -it` and `npx npm run a -- -it` are calls of script `a`
  (`launchedWords`). Whether a caller's words reach the generator is read by the one policy: the
  script is migrated again with an old flag appended, as the manager appends it. Where the flag
  is renamed the script is `renaming`; where the migration gives a step more it is a receiver;
  else the words go to a comment, an `&& echo` or a pipe, and callers need nothing.
- **Atomic same-manifest callers (nineteenth review):** a script of a package.json that calls a
  `renaming` script of the same manifest with literal words, whose old flags all go to that
  script, has them renamed with the script (`scriptCallRenames`): both change in one file, so
  the pair stays right. A caller in another file stays a step: a file's plan edits only that
  file, so a rename split across two plans could be applied half.
- **Open Dockerfile ARGs (nineteenth review):** an `ARG` default is open, since `--build-arg`
  replaces it; where the default runs the generator its flags stay and the use gets a step. A
  default of another program is read as any outside value is.
- **Regressions of this round and their guards (nineteenth review):** the folder after a `cd` in
  a script grew with each `cd d` (quadratic text in a chain): a `cd` to a folder that holds no
  project file now leaves the folder unknown, guarded by the growth case of many files named by
  unproven uses. A Dockerfile heredoc regex was polynomial; it no longer anchors its tail,
  guarded by the linear-regex test. New growth cases: one variable reassigned many times, and
  many scripts that pass an old flag to the generator script.
- **Gates (nineteenth review):** the mixed-rename check (`mixcheck3`) also runs package.json
  scripts through npm, pnpm, yarn and bun stubs, stubs any other program, expands GitLab
  `!reference`, and runs justfile, Dockerfile, Compose and shell script runs; it is the
  permanent gate on every case set, with r17 and r17b added. The shell fuzz runs in three groups.
- **Where a script call runs (twentieth review):** a call in a package.json script runs the
  script of its own manifest only where nothing moves it (`script-call-targets.ts`): no folder
  change before it in the text (`cd web &&`, `cd web;`, a subshell `cd`, `pushd`) and no folder
  option of the manager (`pnpm -C`/`--dir`, `npm --prefix` and `--prefix=`, `yarn --cwd`,
  `bun --cwd`). A moved call may run that name of any package, so it is read against every
  package's receivers and never renamed with a script of its own file; it gives the caller a
  step, as before the atomic rename. A call whose name is an expansion (`npm run $S`) may run
  any script; names a call sets before the manager (`GEN=x npm run g`) flow into the script,
  so a script that expands one may run the generator. Scripts of one manifest that pass their
  appended words on in place (`"m": "npm run g --"`) are receivers too, found by one walk back
  from the receivers. `npm run g -w p/a` runs that one workspace, not every package with `g`.
- **Where appended words go (twentieth review):** a runner's appended words reach a script's
  last command only where they parse as its last words: not in a comment, a heredoc, or after a
  word they make a syntax error of (`fi -it`, `} -it`, `) -it`, `esac -it`); npm without `--`
  keeps them for itself. A chain of scripts is followed only through calls that pass them on. A
  script that already passes outside words to the generator (`sh -c '… "$@"' sh`, `bash -c … --`)
  is a receiver, so its callers get their own steps on their own lines.
- **Launchers (twentieth review):** a program may carry its version (`corepack pnpm@9.0.0`,
  `npx npm@10`); `pnpm dlx`, `npm exec --`, `yarn dlx` and the like run the command after them
  (`launched-words.ts`); `xargs` appends words the tool does not see, so its call passes unknown
  words.
- **Dockerfile build arguments (twentieth review):** an `ARG` default is the value of the
  default build, so it is read as a known value and migrated with the text that reads it:
  `ARG GEN=openapi-typescript` and `RUN npx $GEN a.yaml -it` change together, and the default
  build stays right. This replaces the nineteenth review's open `ARG`, which renamed the value
  but kept the flag and mixed the default build. Each changed instruction that reads or sets a
  build argument gets the step `build-argument`, once per name (`dockerfile-build-arguments.ts`):
  a build that sets it (`--build-arg`, Compose `build.args`) runs its own value with the
  migrated text.
- **Values the tool cannot follow (twentieth review):** `declare -n`, `local -n` and
  `typeset -n` make a name reference, so neither name has a known value (`open-names.ts`). A
  script that sets `IFS` splits an unquoted expansion at separators the tool does not follow, so
  no value it sets is known, and a whole unquoted variable may hold the spec and flags
  (`FileVariables.splitsAt`). make reads a quoted command-line word with blanks around `=`
  (`'V0 = other'`) as an assignment. A `cd` to a folder that is not a project folder but sits in
  one keeps the folder, so `cd docs && make gen` reads no Makefile there.
- **Regressions of this round and their guards (twentieth review):** (1) the atomic rename of the
  nineteenth review read a same-manifest call by its name only, so a call after `cd web` or with
  `pnpm -C web` was renamed with the root script while it runs the web one. Cause:
  `callRenames` ignored where a call runs. Test gap: the round 19 cases had no folder change.
  Guard: the round 18 cases of every folder form, and `isMoved` on every text call, which the
  rename and the steps both read. (2) The passed-on walk rebuilt its visited set from the memo
  per call, quadratic over many packages. Cause: a set per call. Test gap: no growth case with
  many packages. Guard: one visited set per walk, and the growth case of a root script that runs
  the generator script of many packages (N=8000 runs in seconds). (3) The open `ARG` split the
  value from its flags. Cause: openness renamed the value but kept the flags. Guard: the
  Dockerfile cases of round 18 assert both change together. The pattern rules were quadratic
  twice: `needingOf` matched every literal prerequisite, and a pattern target's assignments were
  all candidates; prerequisites are now indexed by suffix (`make-prerequisites.ts`), and a
  pattern target looks up its own assignments. Guard: the growth case of many pattern rules.
- **Gates (twentieth review):** mixcheck3 with r18 and r18b, judged by a step on the same file;
  writecheck at the baseline of 19; the corpus of 6016 projects with no throw; the fuzz in three
  groups; every growth chunk with the two new cases.
- **One package-manager reader, and proof of the same folder (twenty-first review):** the
  "moved" check is no longer a list of known folder changes. A call of a package script is
  renamed with its own manifest's script only when the reader proves that it runs in that
  manifest's folder and targets that manifest's script; any other call gives its caller a step.
  `manager-invocations.ts` is the one reader of npm, pnpm, yarn and bun invocations: options
  anywhere before `--`, `--x=y`, joined short forms (`-Cweb`), npm `-ws`; the scopes `-w`,
  `--workspace`, `--workspaces`, `--include-workspace-root`, pnpm `-r`, `--filter`, `-w` and
  `--workspace-root`, yarn `-T`, bun `--filter`; a folder option gives a known folder, any
  option it does not know gives an unknown place. `npm_config_*` settings (prefix assignments,
  `env`), `env -C`, `sudo -D` (`launched-words.ts`) and a state change before the call in the
  text (`cd`, `pushd`, `source`, `.`, `eval`, `alias`, an `export` of `npm_config_*`, a program
  that is an expansion: `shell-state-changes.ts`) make the place unknown. `scriptCalls`, the
  passed-on calls, `callRenames`, the folder of a run and the launched words all read it.
- **`npm -w` from a nested workspace root (twenty-first review):** npm resolves a `-w` path from
  the workspace root, the nearest manifest with `workspaces` above the folder it runs in, not
  from the project root. Cause: `namedWorkspaces` resolved the path from the project root.
  Test gap: no case with a workspace root below the project root. Guard: the path is resolved
  from every manifest folder at or above the call's folder (`rootCandidates`), so a call reads
  every package it may run; the round 19 cases nw-nested-root*.
- **Readers of this round (twenty-first review):** xargs before the generator passes words the
  tool does not see (a caller step); a positional default (`"${1:--it}"`) with an old flag blocks
  the rename; a name reference (`declare -n r`, set later or not) has no known value; a sourced
  file's `IFS` splits the unquoted words it reaches; an `ARG` with no value is empty, so
  `${GEN:-openapi-typescript}` is the generator; `"$@"` of a package script outside a function is
  empty (the runner appends words to the text), so `if …; then npm run a -- "$@"; fi` passes
  nothing.
- **GNU make pattern rules (twenty-first review):** a pattern rule's pattern with no `/` is
  matched against the file name with its folders taken off (`x%.o:` builds `d/xa.o`, GNU make
  4.4.1), while a pattern-specific variable matches the whole name (`x%.o: P = 1` does not reach
  `d/xa.o`) (`make-prerequisites.ts`, `ruleMatches`). An assignment that holds for some files of
  a pattern rule only (`d/%.o: P = …` for `%.o:`, `g%n%:` for `gen%:`) is one more value of the
  recipe, not its only one, so a recipe the rule runs for other goals is not renamed alone.
  Checked against the GNU make oracle in the round 19 tests.
- **Atomic renames across a variable program (twenty-first review):** `GEN=openapi-typescript;
  FLAGS=-it; npx $GEN a.yaml $FLAGS` renamed the name in the value of GEN while the flags stayed
  in FLAGS. Where a command runs a variable as its program and has a blocking word or a kept
  flag variable, the value keeps the old name with a step (`held-program-blocks.ts`), in shell
  scripts, Dockerfiles (`ARG`, `ENV`) and YAML commands. A set before a program that runs package
  scripts by name (`GEN=openapi-typescript npm run g`) is held too: the script reads the value
  and its flags are migrated where they are written.
- **Old flags in a variable stay blocked (twenty-first review, db-arg-flags-only):**
  `ARG FLAGS=-it` with `RUN npx openapi-typescript a.yaml $FLAGS` keeps the command with a step
  rather than renaming the `ARG` default. A value of a variable is the user's data that other
  commands and builds may read; the atomic rule never edits it, so the command that reads it
  keeps its old name and the user decides. The same rule holds for a shell or make variable.
- **Compose values for a built image (twenty-first review):** Compose `build.args` (a map or a
  list of `NAME=value`) with an old flag gets a `flags-in-variable` step where Compose writes it
  (`compose-build-arguments.ts`), and a service's `command` that passes old flags to an image's
  `ENTRYPOINT` gets a caller step (`compose-image-arguments.ts`). A Compose file whose image's
  Dockerfile or env file names the generator is read whatever it names itself. The
  `build-argument` step carries the flags the file renamed, and no longer says to keep them.
- **An old name left without a word (twenty-first review):** the migration removes the old
  package, so any text that still names the generator after the run may start a program that is
  gone. Cause of the class: each reader decided alone what to report, and files no reader reads
  (`bin/*` with a shebang, `.vscode/tasks.json`, `.devcontainer/devcontainer.json`,
  `netlify.toml`, `vercel.json`) were never looked at. Test gap: the mixed check looked only at
  renamed text. Guard: one class check after every file's migration
  (`application/left-old-names.ts`): a file that still names the generator as a word and has no
  step gets one `old-name-left` step at its first such line, for read and unread files alike
  (lockfiles excepted). The mixed gate now also flags any file left with the old name and no
  step (`MIXLEFT`).
- **The reach of a sourced IFS (twenty-first review, a regression in the round):** the check
  for a sourced file's `IFS` asked where IFS sets reach for every unquoted word, and that walk
  follows each function call: a chain of 1000 forwarding functions overflowed the stack (the
  work-growth cases of round 16). Cause: the question was asked of every text, not only of a
  text whose sourced or earlier texts leave a value of IFS. Test gap: the round's IFS case had no
  function chain, and the growth tests ran after the change. Guard: the question is asked only
  where those texts leave IFS (`SourcedValues.leavesValue`), with a test of a sourced IFS and the
  growth cases.
- **Walks over chains use an explicit stack (after the twenty-first review):** a chain of
  about 4000 shell functions through which a variable reaches overflowed the stack, and so did
  other walks that called themselves once per link: a chain of sourced-file functions, GitLab
  `extends` (to a `before_script` and to an `inherit: default`), Compose `extends`, a make
  include named by a chain of recursive or simple references, and the climb to the nearest
  scope over nested subshells. Cause: each walk was written as a recursive function, so its
  depth was the depth of the input. Test gap: the growth cases used chains of at most 1000
  links, below the stack limit. Guard: every such walk keeps its own stack of frames
  (`shell-policy/reach-call-frames.ts`, `gitlab-extends-walk.ts`, the generator search of
  `explicit-stack.ts` for make texts, loops for Compose and the scope climb) and keeps each
  answer once (GitLab answers are kept only off a cycle, where a plain walk decides instead);
  `deep-chains.test.ts` runs each of the eight shapes at 8000 links, and the same shapes are
  work-growth cases. The output on every deep shape at 5 links is the same as before. Gates:
  tests 1–8 with the oracles, all work-growth cases (two slow cases timed out under a machine
  load of about 80 and were checked by work counts: linear and equal to the round's commit),
  mixcheck3 on r17–r19f with MIXLEFT (456 cases, 0 silent), tsc, biome, depcruise and the size
  rules.
- **Gates (twenty-first review):** tests 1–8 with the bash and GNU make oracles required; the
  work-growth cases in chunks; mixcheck3 on all 3243 cases with MIXLEFT: 0 silent mixes and no
  left name without a step (the left check now uses the bounds of `OLD_NAME_RE` and skips
  files a run writes); the corpus of 6317 projects (fuzz, the 433 fixture projects, every review
  case) with 0 thrown, where 9 fixture projects gain an `old-name-left` step, each on a line that
  names the generator as a command or a value; writecheck with only the 12 known flags of the
  fuzz sets; the fuzz in three groups; tsc, biome, depcruise and the size rules.
- **An old name is left only in a command position (twenty-second review, narrows the step
  above):** the class check fired on every mention (lockfiles, changelogs, `name:` and
  `description` keys, `pnpm.overrides`, URLs, comments), so its steps were noise and hid the real
  ones. Cause: the check matched the whole text of every file. Test gap: the fixtures counted
  steps, not whether each named a command. Rule, by role:
  - a file the tool reads as shell text (a script, the recipes of a Makefile or a justfile, the
    `RUN`, `CMD` and `ENTRYPOINT` texts of a Dockerfile) counts a name only in a word token of
    the shared lexer, its redirections and here-documents included (a here-string may be split
    and run: `read -a A <<< "npx,openapi-typescript"; "${A[@]}"`), never in a comment; config
    readers (YAML, package.json) give their own step for every command string that names it,
    so their data (`name:`, `description`, labels, keys) gets none;
  - a file the tool does not read counts only when its role is to run commands: an executable
    or shebang script, or a run config listed as data (`run-config-files.ts`: `.vscode/tasks.json`
    and `launch.json`, `.devcontainer/*.json`, `netlify.toml`, `vercel.json`, `Procfile`,
    `Jenkinsfile`, `Earthfile`, `Tiltfile`, `mise.toml`, `flake.nix`, `nodemon.json`, `.replit`),
    outside its comment lines and URLs;
  - never: lockfiles, generated headers, docs and prose, issue templates, `.gitignore`,
    tsconfig, cspell, CODEOWNERS, snapshots, `.sql`, `.py`, `.env.example`.
  Non-standard Dockerfiles (`*.Dockerfile`, `Dockerfile.*`, and a Compose `build.dockerfile`
  path) are read as Dockerfiles, and `LABEL` / `MAINTAINER` are metadata, never commands. Guard:
  the role rule lives in one module (`left-old-names.ts`); `review-round20-cases.test.ts` checks
  the noise kinds and the run configs; the MIXLEFT gate checks run files only, by the same role.
- **The same-folder proof fails past a state change it cannot follow (twenty-second review):**
  a `trap` (any signal, `DEBUG` runs before each command), a `cd` later in a loop body, a
  function called after a `cd`, and a function that shadows the package manager (`npm() {
  command npm --prefix web "$@"; }`) each may move a script call to another folder or target.
  Cause: the proof read `cd` only on the straight path to the call. Guard: these are state
  changes of `shell-state-changes.ts` and `script-call-targets.ts`, so the call keeps its words
  with a caller step.
- **Lifecycle aliases and runner strings are script calls (twenty-second review):** `npm
  restart` runs `restart` or else `stop` and `start`; `t` and `tst` run `test`; `concurrently
  "npm:g -- -it"`, `npm-run-all`, `run-p` and `run-s` name scripts in their arguments. Each is
  read by the one package-manager reader as a call of that script (`package-script-calls.ts`).
- **A held generator value keeps every use (twenty-second review):** where one use of `GEN` holds
  the old name, every command that runs `$GEN` keeps its old flags, also through a function's
  `"$@"` and through `export GEN=…` to the scripts that a later `npm run` reads
  (`held-program-blocks.ts`). An `ARG` or `ENV` default is always set, so `${GEN-word}` never
  uses its word (`isAlwaysSet`). A pinned launch (`npx -p openapi-typescript@7
  openapi-typescript`) keeps the program and its flags under the pinned step.
- **GNU make's escaped percent (twenty-second review):** a `\%` in a target or prerequisite is
  matched as GNU make does: a prerequisite keeps its backslash, so `x\%0.o` matches the pattern
  `%\%0.o` with its own text; a target written `x\%0.o` is the file `x%0.o`. Checked against
  GNU make in `review-round20-cases.test.ts`; the matching is one pass per name, with a growth
  case of many escaped targets and patterns.
- **Callers of a generator image (twenty-second review):** a run passes its words to the image's
  exec `ENTRYPOINT` when that names the generator (`image-entrypoint-kinds.ts`); a shell-form
  entrypoint, a `CMD` only, another program and `entrypoint: []` pass none. A Compose service
  that uses another service's built image through `image`, a `docker compose run <service> …`,
  and a `docker run <tag> …` of a tag that `docker build -t` builds from such a Dockerfile get a
  caller step at the run (`image-run-callers.ts`). Compose anchors and merge keys are read at
  each alias use (`compose-service-strings.ts`), so a step names the value where it is written.
- **Square work found by the round's gates (twenty-second review):** three readers did work in
  the product of two sizes of the input.
  - The first Compose alias walk copied an anchor's strings at every service that used it, so
    1000 services that merge one block of 250 variables gave 250 000 strings. Cause: the copies
    were made per alias use, not per class. Test gap: none for this new code until the growth
    gate ran. Guard: services that use one node at one key form one group, which is read once
    (`compose-service-strings.ts`).
  - `shared-container-places.ts` (older code) pushed a reading once per container that shares
    it and scanned its places and findings for every place, which is cubic for many services
    with one long command. Guard: the shared readings are counted, not repeated, and each
    reading's findings are put in their places once by binary search.
  - A matrix word's values were parsed again at every program question; round 20's caller
    check asked once more per command, so jobs that alias one matrix did 40% more square work.
    Guard: each matrix word answers once (`matrix-holes.ts`); the held-value checks use sorted
    spans (`source/span-cover.ts`).
  The test gap of all three: no growth case had many users of one long shared node. The new
  work-growth cases cover a shared build with many arguments and a shared long command, and
  the matrix cases are now linear with about a third of the work they had.
- **Gates (twenty-second review):** tests 1–8 with the bash and GNU make oracles required; all
  work-growth cases (under a machine load of 70 to 130 from other jobs, chunks were split down
  to one case each, all passing); mixcheck3 on all 3469 cases with MIXLEFT: 0 silent mixes and
  no left name without a step; the corpus of 6317 projects with 0 thrown, where the fixture
  projects with an `old-name-left` step drop from 9 to 0 (fuzz 188 to 179, review cases 168 to
  113; the 21 fuzz projects that gain one hold a glued program word, `'${V}openapi-typescript'`,
  in a recipe or Dockerfile); the writecheck over the corpus's written files, equal to round
  19's; the fuzz in three groups; tsc, biome, depcruise and the size rules.
- **The docker and Compose CLI readers fail closed (twenty-third review, flip A; item 6: a step
  unless proven safe):** the round 20 readers were allow-lists that skipped the options they knew
  and read the next word as the image or the service, so an option they did not know (`--cpus
  2`, `-m 1g`, `docker --context ci`, `docker compose -p x`, `--profile p`, `--project-directory
  .`) shifted the words and the run went silent. Cause: an unknown word was read as a position.
  Test gap: the cases used only the options in the table. Rule: the known options are data
  (`container-cli-options.ts`: the global options of docker, podman and Compose, the options of
  `run` and of `build`, each a flag or a value), read by one option reader (`cli-option-reader.ts`)
  that answers `unknown` on any option it does not know; then the image, the service and their
  arguments are unknown, and the run gets a caller step (`container-run-calls.ts`). A computed
  image (`$(docker build -q .)`, `$T`) is unknown too, and so is a build whose file or context
  is computed. `--entrypoint` replaces the image's entrypoint, so that run passes nothing. Guard:
  `review-round21-cases.test.ts` runs unknown global, run and build options for docker, podman,
  Compose v1 and v2; growth cases of many docker and Compose runs.
- **The old-name step in unread files is a deny-list (twenty-third review, flip B):** the round 20
  rule listed the run configs it knew (`run-config-files.ts`), so `fly.toml`, `railway.toml`,
  `nixpacks.toml`, `devbox.json`, `wrangler.toml`, `firebase.json`, `docker-bake.hcl`,
  extension-less scripts and `.ps1`, `.cmd`, `.bat` files went silent. Cause: an allow-list of an
  open set. Rule: every unread text file gets the step where its old name is in a command-like
  place (`command-places.ts`: a line or list item start, after a quote, `=`, `:`, `,`, a bracket
  or an operator, after a runner and its options, a `node_modules` path; never a key), except
  the kinds that never run their text (`non-run-files.ts`): lockfiles, docs and prose (`.md`,
  `.txt`, `CHANGELOG`, …), generated headers, issue and PR templates and forms, spelling
  dictionaries (cSpell files and a `cSpell.words` list in any JSON), `.gitignore`-like files,
  tsconfig, CODEOWNERS, snapshots; comment lines and URLs are skipped. `run-config-files.ts` is
  gone. The place check is a scan back from each name, linear per line (one regular expression
  was polynomial: `linear-regexes.test.ts`). Guard: the review cases list both sides.
- **Compose `extends` (twenty-third review):** a service's build, image and entrypoint come
  through its `extends` chain in the same file (`compose-extended-images.ts`, an iterative walk
  with memo); a base in another file, a missing base or a cycle makes the image unknown, so a
  `docker compose run` of it gets a caller step, while its own `command` gets the
  `container-not-known` step of the command reader (one step per line). A file linked only by
  `extends.file` is migrated with the file that names it (`project-target.ts`).
- **Runner placeholders (twenty-third review):** `concurrently -P` and `run-s`, `run-p`,
  `npm-run-all` fill `{1}`, `{@}` and `{*}` with the words after `--` (`runner-placeholders.ts`);
  a placeholder left unfilled makes the words unknown (`caller-arguments.ts`).
- **A folder change in a function called in a loop (twenty-third review):** a function whose body
  changes the folder (also through the functions it calls, found by a worklist) changes state
  where it is called (`shell-state-changes.ts`), and the folder of a project command is read at
  the call, not at the definition (`project-commands.ts` `folderReadings`). Cause: a `cd` in a
  function body was applied where the function was defined. Guard: the review cases for gen.sh
  and a Makefile recipe, and a growth case of many such functions in one loop. A safe round trip
  (`trap … EXIT`, `cd web; cd ..`, balanced `pushd`/`popd`) stays a step: proving it needs the
  folder stack on every path, and the step costs one line.
- **Package removals and bun's own commands (twenty-third review):** a removal of an old package
  (`npm uninstall`, `rm`, `un`, `pnpm remove`, `yarn remove`, `bun remove`, `deno remove`) is
  not a generator call and is kept with a `removed-package-kept` step: renaming it would remove
  a package that was never installed, and dropping it would leave the old one. `bun test`, and
  the other built-in commands of pnpm, yarn and bun (`manager-own-commands.ts`), run no script,
  so their words are never read as a script's arguments.
- **Text is no command place (twenty-third review):** what `echo` and `printf` write, and the
  arguments of a program that runs none of them (`grep`, `cat`, `curl`, … in `safe-programs.ts`,
  `takesTextArguments`), get no step and no rename; a path into `node_modules` keeps its step,
  since it breaks once the package is gone. Where such text reaches a shell (`| sh`, a file a
  later command runs, `eval`), the data model still reads it there. The prose of a here-document
  counts only at a command-like place of one of its lines, and make's `$(info …)`, `$(warning
  …)` and `$(error …)` print their text (`withoutPrintedText` keeps the calls inside them). The
  written-line reading of round 13 is gone: a writer's quoted line is data, never edited.
- **Square work in sourced function chains (twenty-third review):** a chain of sourced files that
  each define a function took 54 s at 8000 files. Causes: each file's summary copied the
  functions of its whole chain, and each sourced file asked for all the files above it as
  callers and read every one for every function. Test gap: the growth cases had many calls of
  one file's functions, not a deep chain of files with functions. Guard: function tables are
  layered, never copied (`function-tables.ts`); the sourcing graph above the files is read once,
  with the callers indexed by the names they run or mention and the unknown and computed callers
  spread down the graph once (`sourced-caller-graph.ts`); 22 s at 8000 files, linear, with a
  work-growth case of the shape. A lookup in the layered tables first went down the layers by
  recursion, so a chain of 8000 sourced files overflowed the call stack (the two sourced-chain
  growth cases). Cause: one stack frame per layer. Test gap: the unit cases had a few layers.
  Guard: the lookup reads the layers below on an explicit stack, and `function-tables.test.ts`
  looks up through 100000 layers.
- **Square work in justfile recipes (twenty-third review):** many recipes with a parameter of
  one name (`f="g1.sh"`, `f="g2.sh"`, …) joined the growing text of that name at each one, and
  each interpolation scanned all the skipped spans of the file; the native work grew 6.06 times
  from N to 4N. Cause: a join per value and a scan per interpolation. Test gap: the growth case
  "recipes that each call the next with an argument" passed under the limit before, so its square
  part went unseen until this round's reading added to it. Guard:
  each name's values are joined once (`just-joined-values.ts`), the skipped spans are a sorted
  cover (`source/span-cover.ts`); that growth case now grows about 4.2 times.
- **Gates (twenty-third review):** tests 1–8 with the bash and GNU make oracles required (6797
  tests); all work-growth cases, chunks split under load; the fuzz of all eleven kinds;
  mixcheck3 on all 3693 cases with MIXLEFT: 0 silent mixes; the only left names without a step
  are text that `echo`, `printf` or `grep` is given (the rule above), and the `npm it` and `cit`
  rows are a known fault of the gate's stub; the corpus of 6317 projects with 0 thrown, where
  fuzz projects with an `old-name-left` step drop from 179 to 156 (text arguments), review cases
  stay at 113, and two fixture projects gain one for an extension-less file that runs the old
  name (flip B); the writecheck over the corpus's written files, equal to round 20's; tsc,
  biome, depcruise and the size rules.
- **The output of a substitution is a value (twenty-fourth review, regression):** `C := $(shell
  printf 'npx openapi-typescript a.yaml -it')` (also `echo`, `!=`, a just backtick) and then
  `$(C)` in a recipe was silent. Cause: round 23 made what `echo` and `printf` write text only
  (`takesTextArguments` in `nested-scripts.ts`, `textArgumentSpans` in `left-old-names.ts`),
  but what a substitution captures may run. Test gap: the text cases had echoes that print, not
  echoes whose output a substitution captures. Rule: what `echo` and `printf` write is text only
  where nothing consumes it. What a substitution captures (`$(…)`, backticks, make `$(shell …)`
  and `!=`, a just backtick) is a value: its text is the commands' written output
  (`isOutputValue`, `outputData` in `found-invocations.ts`), read through the value nodes like
  any value, so a command position that runs it is read or stepped. The guard of left names
  also keeps the places of a text command whose output a pipe passes on. Guard: a review case for
  every kind of substitution (`review-round22-cases.test.ts`), the piped cases of
  `shell-file-uses.test.ts`, and the gate's MIXLEFT now looks at Makefiles.
- **Runner placeholders in command lines (twenty-fourth review):** `concurrently -P "npx
  openapi-typescript a.yaml {1}" -- -it` renamed the generator and left `-it`. Cause: placeholder
  filling was read only for `npm:` shortcuts. Test gap: no case of a placeholder in a command
  line. Rule: a word that is one placeholder (`{1}`, `{@}`, `{*}`) is read like a whole variable
  the file does not set: it may hold an old flag, so it blocks the rename
  (`isPlaceholderWord`). `run-p`, `run-s` and `npm-run-all` take script names only, which the
  round 21 reading already covers.
- **Structured data files and executable scripts (twenty-fourth review):** the deny-list of round
  23 gave a step for a bare name in data (`.prettierrc`, `renovate.json`, `knip.json`, a CSV, a
  `.po`, `CITATION.cff`, a source map). Rule: in a structured data file (JSON, JSON5, YAML,
  TOML, CSV, gettext, CFF, XML, INI, source maps, extension-less data rc files) only a name in
  command shape is a command place: after a launcher (`npx`, `pnpm dlx`, `npm exec`), or at the
  start of a value with an argument after it (`command-places.ts`, `hasCommandShape`).
  `vendor/`, `node_modules/` and `.gitattributes` never run. A "generated" mark never hides an
  executable script (a shebang, no extension, `.ps1`, `.cmd`, `.bat`, a Procfile), and prose
  names match whole (`NEWS`, `HISTORY.md`; `news.cmd` and `history-gen.ps1` are scripts).
  Guard: `review-round22-file-cases.test.ts` and a growth case of structured files. A bare name in
  the config of a tool gets a step again since 2026-12-30 ("Configs of tools" below).
- **Files a shell runs (twenty-fourth review):** `bash ci/cmds.txt`, `sh ci/gen.md`, `cat f |
  bash` left the file unread. Rule: a shell or `source` given a file, or `cat` passing it to a
  shell on the same line, runs it whole, so it is read as a shell script whatever its name
  (`shell-run-files.ts`, from the project's commands); another reader passing a part of it to a
  shell (`sh -c "$(sed -n 2p run.md)"`) gives the file a step where it names the old generator,
  even when its kind never runs. Guard: the review cases and a growth case.
- **Square work in a deep sourced chain again (twenty-fourth review, regression):** a chain of
  sourced files that each define a function took 142 s at 8000 files. Cause: the round 23
  explicit-stack lookup in `function-tables.ts` pushed every layer even where a nearer table
  held the name, so each new name walked the whole chain. Test gap: the growth case ran the
  chain at 250 to 1000 files, where the square part stayed under the limit, and no case counted
  the reads of the tables. Guard: a lookup reads the sourced layers only where the own table
  lacks the name, and pushes all unread ones at once (pushing one per scan made a script that
  sources many files square, which the growth case "sources of many files of a function"
  caught); `function-tables.test.ts` counts the table reads of a chain of 8000 files (at most
  6 per file); 6.2 s at 8000 files under load. The coverage counter of the work-growth test
  cannot hold a run of 8000 files, so the guard counts reads instead.
- **Run configs split a command into strings (fix round, regression of the rule above):**
  `"runtimeExecutable": "npx", "runtimeArgs": ["openapi-typescript", …]` in
  `.vscode/launch.json` lost its step, since no string of it has command shape. Test gap: the
  structured cases had whole command strings only. Rule: run configs (`.vscode/tasks.json` and
  `launch.json`, `.devcontainer/`, `devcontainer.json`, `nodemon.json`, `vercel.json`,
  `devbox.json`, `netlify.toml`, `mise.toml`) are no data files: any old name at a command-like
  place keeps the step. Guard: a case per run config in `review-round22-file-cases.test.ts`.
- **The target variable of a recipe (fix round, found by MIXLEFT on Makefiles):**
  `openapi-typescript:` with `npx $@ a.yaml` ran the old name without a step, as `$@` was read
  as a file word. Rule: the guard of left names reads `$@` (`$(@)`, `${@}`) in a recipe as the
  first target of its rule that holds the old name (`makefileRecipeTexts`), in one pass over
  the rule lines. Guard: review cases and a growth case of rules whose recipes read `$@`.
- **A `!=` check per command (fix round, found by the growth gate):** the check whether a make
  command is the value of `!=` read its whole line for each command, square for many `eval`
  calls on one line (15× growth). It now reads the line only for a command right after `!=`.
- **Smaller fixes (twenty-fourth review):** a justfile parameter is read in its own recipe only
  (`recipeVariablesOf` in `just-file-variables.ts`), never joined with another recipe's of that
  name, and it shadows the file's value of its name. `npm ls`, `why`, `explain` (and the pnpm and
  yarn tree questions) ask about the installed tree, so their package names are renamed like an
  install's; `npm view`, `info`, `show` and `yarn npm info` ask the registry about that name,
  which still exists, so their words are data. The step at a run of a generator image now says
  that the run passes the args through the image's entrypoint and that the tool keeps a run's
  args as written. A known docker option is still not renamed in place: the project's commands
  are read as words without their places in the file (a YAML scalar is decoded first), and the
  rule for all callers keeps their words (see "Future work: renaming caller words"). A function
  whose body is a subshell (`go() ( cd web )`) and `cd "$D"` with `D=.` keep their step: proving
  either needs the folder of every path through the body, and the step costs one line.
- **Gates (twenty-fourth review):** tests 1–8 with the bash and GNU make oracles required (6887
  tests); all work-growth cases, chunks split under load and rerun by name after the last
  changes; the fuzz of all eleven kinds; mixcheck3 on all 3866 cases with MIXLEFT, which now
  also reads Makefiles: 0 silent mixes; the left names without a step are text that `echo`,
  `printf` or `grep` is given, and two Makefile values that only print after an unclosed quote
  (`q`, `mk-shell-func-quoted-paren`, `s-open-quote-end`); the corpus of 6317 projects with 0
  thrown, where three projects gain an `old-name-left` step (two `echo … | sh`, one `npx $@`)
  and none lose one; the writecheck over the corpus's written files, equal to round 23's; tsc,
  biome, depcruise and the size rules.
- **A justfile default is a value (twenty-fifth review):** `gen flags=f:`, `flags=a` (an earlier
  parameter), `flags=("-" + "it")`, `flags=(f + "t")`, `b := a` chains and `+flags=f` are read
  through the value nodes of just: strings, names and `+` (`just-expression-values.ts`,
  `just-variable-values.ts`), with the earlier parameters before the file's values, as just
  evaluates them. A backtick or a function call is an open value.
- **Glued placeholders (twenty-fifth review):** `--{1}`, `-{1}`, `x{1}y` in a `concurrently -P`
  line give a word the tool cannot know, so the line gets a step; a bare `{1}`, `{@}` or `{*}`
  is read with the passed words, and without `-P` a placeholder gets no words, so no step.
- **Make substitutions and automatic variables (twenty-fifth review):** a nested `$(shell …
  $(shell …) …)` and a `!=` command with make variables are read as values, recursively; a
  command word glued to an expansion gives the next word the program role. `$<`, `$^`, `$+`,
  `$*` and the `F`/`D` forms resolve to the first prerequisite, all prerequisites and the
  pattern stem (`make-automatic-variables.ts`), as `$@` does, and the old name left in a
  `$(shell …)` or `!=` body is found (`makefileShellTexts`).
- **`$GITHUB_OUTPUT` (twenty-fifth review):** `echo name=value >> "$GITHUB_OUTPUT"` in a step
  with an `id` sets `steps.<id>.outputs.name`, which a later `${{ steps.<id>.outputs.name }}`
  reads, as `$GITHUB_ENV` sets `env.NAME`; an unreadable write opens that step's outputs.
- **A command written to `$GITHUB_ENV` (twenty-fifth review, regression of round 21):** `echo
  "C=npx openapi-typescript …" >> "$GITHUB_ENV"`, then `$C`, was silent. Cause: round 21 made
  what `echo` writes text, and the values read from the environment file are plain strings
  with no place, so nothing read or renamed the written command. Test gap: no test ran a whole
  command passed through `$GITHUB_ENV`. Fix: the line an `echo` writes to an environment file
  is read as the assignment it makes, in place (`env-file-writes.ts`), and a part of a word
  that starts inside quotes is cut there (`copyFrom` in `script-text.ts`). Guard: review cases
  for both files and a growth case of steps that run outputs.
- **Files a shell runs, through the shared reader (twenty-fifth review):** the runs come from
  the command reader (`findInvocations(…).runFiles`, `text-run-files.ts`), so launchers (sudo,
  env, timeout, nohup, exec, nice), `bash < f`, `< f sh`, `eval "$(cat f)"`, `C="$(cat f)";
  eval "$C"`, `xargs -a f … sh -c {}` and `while read …; eval …; done < f` all read `f` as
  shell (`input-runs.ts`). A shell option with a value takes it (`shellOptionWidth`: `-o
  pipefail`, `-eo pipefail`), in every reader of shell options. Bug found on the way, there
  since the copy rule: `cat a b` was read as a copy of `a` to `b`, so `cat a b | sh` ran no
  file; `cat` now copies nothing.
- **Array commands in data files (twenty-fifth review, regression of the twenty-fourth):** a
  `fly.toml` `["npx", "openapi-typescript", …]`, a pm2 `args` list and a JSON `cmd: [...]`
  went silent. Cause: the command-shape check of structured files reads a line at a time, so
  `"npx",` and `"openapi-typescript",` on their own lines never formed a command. Test gap: the
  round 22 tests had array commands on one line only. Fix: `command-arrays.ts` reads inline
  lists (across lines, quoted or YAML plain items) and YAML block lists in one scan; the items
  form a command when the old name follows a launcher or is first with a generator argument
  after it. YAML files the YAML reader migrates get the same check. Guard: a class test over
  TOML, JSON, YAML flow and block lists (`command-arrays.test.ts`), review cases, and a growth
  case of data files with array commands. `openapi-typescript = "7.0.0"` is a TOML key, data.
- **Square work for many shell-run files (twenty-fifth review, regression):** 33 s at 16,000
  files. Cause: `planFile` built the set of whole-run files for each file. Test gap: the growth
  case ran 125 files, under the size where the square part shows. Fix: the set is built once in
  `planProject` (8.3 s at 16,000). Guard: a growth case of 500 to 2,000 shell-run files. Two
  square reads found by the growth gate in this round's own code were fixed before commit: the
  environment-file check copied the rest of the text at each `echo` (now a sticky match), and
  the input-run check searched every compound's body (now only one that reads a file).
- **Smaller fixes (twenty-fifth review):** `npm outdated`, `fund` ask about the installed tree;
  `docs`, `home`, `repo`, `bugs`, `pack`, `search` ask the registry (and the pnpm and yarn
  forms): none runs the package.
- **Gates (twenty-fifth review):** tests 1–8 with the oracles required (6982 tests); all
  work-growth chunks and the rest; the fuzz of all eleven kinds; mixcheck3 on all 4021 cases
  with MIXLEFT, whose emulation now evaluates justfile default expressions, models
  `$GITHUB_OUTPUT` and checks files another file hands to a shell: 0 silent mixes, the 16 left
  names without a step are text (`echo`, `printf`, `grep`, a phony target name that a recipe
  prints) and the known unclosed-quote Makefile values; the corpus of 6317 projects, 0 thrown,
  0 gaining or losing an `old-name-left` step against round 22; the writecheck equal to round
  22's; tsc, biome, depcruise and the size rules.
- **Make prerequisites from variables (twenty-sixth review, old):** `N = openapi-typescript`,
  `gen: $(N)`, `npx $< …` and the `.SECONDEXPANSION` form `$$(N)` ran the old name with no
  step. The automatic-variable reader (`make-automatic-variables.ts`) now reads rule lines
  through `readMakeLines`, so prerequisite lists are value nodes: `$(N)` is expanded (to a
  fixed depth), `$$` is `$` after `.SECONDEXPANSION:`. A value that a rule header names cannot
  be renamed alone, since the rule target would no longer match it, so an edit inside it
  becomes an `old-name-in-command` step at the assignment (`make-header-names.ts`). Decision:
  a step, not a two-sided rename, because the header may also name targets of other files.
- **Make automatic variables on every rule form (twenty-sixth review):** `$?` and `$|`;
  rules split over lines merge their prerequisites per target, as GNU make does; `\` in rule
  headers; `::`; static pattern rules (`$(T): run-%:` with `$*`, parsed by hand, no regex);
  recipes after `;` (`inlineRecipes`). Each case is checked against the GNU make oracle.
- **just command-line values (twenty-sixth review, old):** `just f=-it gen`, `just --set f
  -it gen`, `just --set=f -it gen` set a value at that call site
  (`just-command-line-values.ts`). When a justfile names the generator, a call that sets a value
  to an old flag gets a `caller-arguments` step at the call (`just-run-callers.ts`), with a
  note that just's command line sets it.
- **The caller line of a caller step (twenty-sixth review):** a step told of "callers the
  tool cannot see" while the caller was in the project. Shell-run files are now planned first,
  so a run file's callers (`bash ci/cmds.txt -it` in a script or a workflow) are known to the
  sourced-script plan. A function that passes its words on (`f() { g "$@"; }`) is followed
  through every sourced file that names it (`functionSitesOf`, a graph of file and function
  nodes, walked back from the generator); the step sits on the first line that passes the
  flag. A forwarding function nothing calls keeps its own step. Found on the way, in this
  round's code: a function's definition (`f() {`, `function f`) counted as a call of it; it no
  longer does (`isDefinitionAt`).
- **Command arrays (twenty-sixth review):** nested lists, comments inside (JSONC `//` and
  `/* */`, TOML `#`, YAML flow `#`), `yarn` and `node node_modules/.bin/…` launchers, and a
  folder as the first argument. JSON and JSONC are read with the JSON reader and YAML with the
  YAML reader, as the project already does; only TOML keeps the inline-list scan
  (`inline-lists.ts`). A YAML data list (`- openapi-typescript`, `- openapi.yaml`) stays data.
  Regression found by the tests, in this round's code: the tree reader read each list alone, so
  a pm2 entry whose launcher is a sibling key (`"script": "npx", "args": [...]`) lost its
  command. Test gap: the round 24 tests had the launcher inside the list only. Fix: a map entry
  whose value is a launcher starts its sibling lists (`siblingLauncher`). Guard: sibling-launcher
  cases in `command-arrays.test.ts`, for JSON and YAML.
- **Environment-file writers (twenty-sixth review):** `NAME<<EOF` multiline values, `printf`,
  `tee -a`, a group `{ …; } >>`, and multiline step outputs are read through the shared command
  reader (`env-file-writes.ts`, `env-file-readings.ts`). A writer whose value the tool does not
  read gives an open value, so a step, never silence.
- **Shell-run files (twenty-sixth review):** `cat` with globs and continued lines, `stdbuf`,
  `bash --rcfile x f` (an option's value is no file), `echo f | xargs bash` and `bash "$f"`
  (any file: each unread file that names the old generator gets a step), `find … -name N -exec
  bash {} \;` (the files that match `folder/**/N`), `bash -s -- … < f`, `mapfile -t L < f` then
  `eval` of the array, and `bash "$(dirname "$0")/x"` (the script's own folder). Globs are
  matched without regular expressions (`glob-paths.ts`). A CI file that hands a file to a shell
  but cannot be read as YAML gets `config-unreadable`. Regression found by the tests, in this
  round's code: `find -name '*.sh' -exec sh {}` in a script decided no file. Cause: glob run keys
  lost the every-file meaning in the data flow. Test gap: none, the round 10 test caught it.
  Fix and guard: a pattern key also runs the files the script writes (`liveKeys`), with
  `find` and glob cases in the round 24 file tests. Square work found by the growth gate, in this
  round's code: each glob was matched against every project file. Fix: `globMatcher` tries
  only the files with the glob's last name or its literal prefix. Guard: a growth case of
  globs and finds over many files.
- **Gates (twenty-sixth review):** tests 1–8 with the oracles required (7094 tests); all
  work-growth chunks and the rest, with seven new round 24 shapes; the fuzz of all eleven
  kinds; mixcheck3 on all 4130 cases with MIXLEFT, whose emulation now runs just's command-line
  values and counts the run commands of workflow and GitLab files: 0 silent mixes, the 23 left
  names without a step are text (`echo`, `printf`, `grep`, a target name, a PowerShell
  here-string, a name glued to an escape, a trailing backslash) and the known unclosed-quote
  Makefile values; the corpus of 6317 projects, 0 thrown, 0 gaining or losing an
  `old-name-left` step against round 23; the writecheck equal to round 23's; tsc, biome,
  depcruise and the size rules.
- **Make values that name targets, over the whole Makefile set (twenty-seventh review):** the
  header names of the twenty-sixth review were read per file and only for `$(N)`. Now
  `make-header-names.ts` reads the joined text of a Makefile and its includes once
  (`cachedByPath`) and follows every way a header can reach a value: substitution references
  (`$(N:%=%)`), indirect values (`M = $(N)`), computed names (`$($(X))`, any name), and
  `$(eval …)` templates (read with `$$` as `$`, to a depth of 16; past it, any name). The values
  that name the generator and every value that uses them are kept. The rename of such a value
  cannot be atomic with the target, since the target may be in another file or computed, so
  each edit becomes a step. A rule header that writes the old name (`openapi-typescript:`)
  beside a kept value gets a step too (`keptTargetSteps`), so the two sides are changed by hand
  together.
- **Frozen recipe lines (twenty-seventh review, regression of this round's first code):** the
  first code of this round dropped flag renames on any recipe line with an automatic variable
  (a `runsKept` filter), after the atomic decision, on one physical line only. So `$(GEN) $<
  -it` with `GEN` renamed, a continued `npx $(N) a.yaml \` then `--immutable`, and a `GEN`
  renamed in `vars.mk` ran the new generator with the old flag, or the old name with a new
  flag, and no step. Cause: the filter did not limit automatic variables to rules whose header
  names a kept value, did not follow values, and did not see continued lines. Test gap: the
  round 25 tests checked the written text for substrings, never what make runs. Fix: one graph
  walk (`frozenNames`) from the kept values over value references, their users and the logical
  recipe lines that use them; every edit in a frozen value or line becomes a step
  (`make-header-findings.ts`, one step per line with the flags it keeps, found by a binary
  search of sorted ranges, so linear). Guard: `FROZEN_CASES` in the round 25 file tests run the
  result with the GNU make oracle and require no half rename, plus `headerNames(…).frozen` unit
  cases and a growth case of many frozen rules.
- **YAML command lists and anchors (twenty-seventh review):** a list under a command key whose
  items are the words of one command (`run: [npx, openapi-typescript, a.yaml, -it]`, or an
  alias `run: *cmd` of an anchored list) was read as a list of commands, so the lone name was
  renamed and `-it` kept. The items now form one command (`command-array-shapes.ts`); in a file
  of no known kind each old name among them gets a step (`yaml-exec-lists.ts`).
- **Environment-file writers, every form (twenty-seventh review):** a write whose value the
  tool cannot read (`exec >> "$GITHUB_ENV"`, a variable heredoc delimiter `C<<$D`, `sudo tee`,
  `doas tee`, here-document lines) is `unread`, and an unknown delimiter makes the later
  writes unread too (`env-file-writes.ts`). An unread write gives a step, never silence.
- **find predicates (twenty-seventh review):** `-o`, `-not`, `!` and parentheses are read
  (`find-predicates.ts`); each action (`-exec`, `-execdir`, `-ok`) gets the names that reach
  it, so a file only gets renamed when the predicates prove which files run; the others get
  steps. Found on the way: a find with several `-exec` actions gave each the names before the
  first one. Fix: `actionNames` walks the expression once and skips each action's own words.
  Guard: per-action and per-conjunction cases in the round 24 and 25 reader tests.
- **A TOML string lexer (twenty-seventh review):** TOML arrays are read by a lexer of basic,
  literal and multiline strings and comments (`toml-strings.ts`, `toml-lists.ts`) in place of
  the regex scan; `inline-lists.ts` keeps only JSON5 and broken JSON or YAML.
- **Escaped names (twenty-seventh review):** `\u0065` in JSON and TOML strings and `\x65` in
  YAML double-quoted strings are decoded before the name is matched (`decoded-strings.ts`), so
  an escaped old name gets a step instead of passing unseen.
- **Smaller fixes (twenty-seventh review):** a function redefined later in a script
  (`function-redefinitions.ts`) no longer gives a false caller step to calls of the new body
  (`fd-redefined-safe`); a `make` call with generator values in package.json names the caller
  line (`cl-make-args`, `make-command-line-recipes.ts`); a recipe line that reads a
  command-line value (`mh-cli-var`) gets its own step.
- **Gates (twenty-seventh review):** tests 1–8 with the oracles required (7207 tests); all 22
  work-growth chunks and the rest, with the round 25 shapes; the fuzz of all eleven kinds;
  mixcheck3 on all 4283 cases with MIXLEFT: 0 silent mixes, the 25 left names without a step are
  the 23 known text rows and two text rows of round 25 (a `$GITHUB_STEP_SUMMARY` line, a
  file of another folder); 466 mixes with a step; the corpus of 6317 projects, 0 thrown, 0
  gaining or losing an `old-name-left` step against round 24, 3 projects differ, each losing
  the false caller step of a redefined function; the writecheck equal to round 24's; tsc, biome,
  depcruise and the size rules.
- **One notion of an open value (fourth review, second part):** a value is open when a run may
  give the variable text the file does not write (`VariableReference.isOpen`); the policy reads
  it in one place (`unknown-flag-words.ts`), and each reader only says which of its values are
  open. Shell: a set that does not reach the use (above), a workflow input, a `vars` or matrix
  expression. Make: a value at the use whose chain (make-chains.ts) has a part the file does
  not write: the environment that `?=` keeps (also `override ?=`, a `?=` then `+=`, a set under
  a test of `$(origin …)`), an unread include, a computed part (`!=`, `$(shell …)`), or a
  caller's command line. A recipe of any Makefile of the project that runs `$(MAKE) [-C dir]
  [-f file] NAME=…` (or `+=`) gives the called file the name as a command-line value, which
  plain assignments leave (`make-call-names.ts`, read from commands only, before any file is
  migrated); `override` replaces it, so the name is known again. A parent's `export` reaches a
  sub-make as its environment, so only a `?=` of the sub-make keeps it, as above.
- **Caller words follow each CLI (fourth review):** npm reads every option before `--` itself
  and passes only the other words and those after `--` (checked with npm 11: `npm run gen -w a
  -it` gives the script nothing); nx passes the options it does not know with or without
  `--`; `bun run --filter a gen` calls a script of the workspace.
- **Future work: renaming caller words.** Where the caller's words are literal and the link is
  certain (a script of the same package.json, an alias used in its own file), the tool could
  rename `-it` there. The trade-off: a script may be called by several callers, and a
  caller may run another package's script of the same name (workspaces, `--filter`), so a
  rename needs the full call graph; a step needs none and costs one line of the report.
- **Size:** src is 40.3k lines after the second review (39.7k after the audit). The growth is
  the new reading, not copies: atomic renames, the per-line prefixes of pasted make lines,
  the caller words and the package script calls (about 0.6k with their comments). The third
  review adds 0.5k (40.8k): the two-sided atomic rule, unknown variables that block, the
  caller model and the workspace script calls. The fourth review adds 0.3k (41.1k): the one
  module of variable reach, open inputs and matrix blockers, and the CLI argument rules.

### Fail closed: proof-carrying renames (twenty-eighth review)

Round 26 found 3 new and 5 old high findings and 10 medium ones of one family: a word, a
reader or a mention the tool did not model, and so a rename or silence. Patching each case
grows the deny-lists that cause them. This section changes the design so that the unmodelled
case is a step by construction. It was checked against the code and with probes
(`rounds/design-review/` of the gate kit: `probe-s`, `probe-f`, `probe-t`), and the probes'
silent inputs are its acceptance cases (below).

**Diagnosis (checked against the code at 61331af2).**

- *The argv rule fails open.* A rename is the default, and an unknown word is a deny-list:
  `unknownFlagWords` blocks only a word that `WHOLE_VARIABLE_RE` or `isWholeSubstitution`
  recognises (`shell-policy/unknown-flag-words.ts`). Every spelling of "another tool fills this"
  that the list does not name passes as a plain word and is renamed with the generator: `%F%`
  (cmd, and an npm script on Windows), `{% if immutable %}-it{% endif %}` (Jinja),
  `$[variables.flags]` (Azure runtime), `@FLAGS@` (autoconf), `__FLAGS__` (sed templates),
  `"{{ .Values.flag }}"` in a Helm command list, `$$F` and `"$$F"` (Buildkite). These are the
  review's silent inputs `s-cmd-percent`, `s-npm-percent`, `t-percent-both`, `s-jinja`,
  `s-azure-runtime`, `s-at-placeholder`, `s-under-placeholder`, `s-helm-list`, `s-buildkite`,
  `s-buildkite-string`.
- *The spec rule takes the first free word.* The third review let "the spec (the first word that
  is no option)" block nothing. So `openapi-typescript $FLAGS a.yaml` renames: `$FLAGS` is taken
  as the spec, and `a.yaml` is then a free literal (`s-flags-before-spec` and its workflow,
  make and two-file forms, `t-flags-first-cmdline`, `t-flags-first-braced`,
  `t-value-opt-then-flags`); `npx openapi-typescript $ARGS` renames too (`s-flags-only`),
  although an unquoted expansion may split into a spec and flags (with a known value,
  `t-spec-value-has-flag` is already a step).
- *"Unknown" has many spellings* (`UnseenValue`, `isOpen`, `isSetOutside`, `isOpenHoleAt`,
  `isOpenChain`, `UncertainCause`, `Unread`, `ContainerUnknown`, `ConsumerKind` `unknown`,
  `CallerNode.isKnown`, `UNKNOWN_CALLERS` and more), each set and read by its own modules, so a
  value can lose it on the way. The inventory below names the modules.
- *"Runs on every path" has three gaps, not a missing engine.* `function-redefinitions.ts:41`
  accepts a definition whose function scope's parent is `script`, which is also true in
  `false && f() {…}`, `true || f() {…}` and `{ f() {…}; } &`; the guard is known when the body is
  read, but `functionReading` (shell-invocations/reading-scopes.ts:187) sets `isGuarded: false`.
  The parser reads `&` as `;` (`LIST_SEPARATORS`, shell-parser.ts:45, :233), so `F=--enum &`,
  `{ F=--enum; } &` and `unset F &` look like sets in the script's shell; bash 5.3 and 3.2 both
  print `-it` for `F=-it` then any of them, `wait`, `echo $F` (gate/tmp/bg-check.sh), so the
  tool reads `--enum` or no value where the run has `-it` (`t-bg-set-group`, `t-bg-set`,
  `t-bg-unset`). `isOnEveryPath` (found-invocations.ts:313) and the reach timelines are right
  otherwise.
- *Callers.* `"$@"` with no visible caller already gets a step (`outsideSteps`,
  shell-callers.ts:259; `s-no-caller-all`), so it is no gap. The Bazel case (`bz-sh-binary`) is
  a site whose words were not read: the file's name in `srcs = ["gen.sh"]` counts as a caller
  that passes nothing. An exec-form `ENTRYPOINT` that hands
  the run's words to the generator gets steps only at runs the project shows
  (`image-run-callers.ts`), so an image that is run elsewhere is silent (`s-entrypoint`), unlike
  `"$@"`.
- *Values and files are decided one file at a time.* `planFile` (application/migrate-project.ts)
  decides each file alone, so a value renamed in one file and the use that reads it in another
  are not one decision: `export G=openapi-typescript` then `bash child.sh` (child
  `npx "$G" a.yaml -it`), and `N = openapi-typescript` in a `vars.mk` that only `MAKEFILES`
  names, are renamed because no reader was found, and "none found" is read as "none".
- *The late net checks one half of a mix, and per file.* `withLeftNameStep`
  (application/left-old-names.ts) returns early when a file has any step, and a step located by
  a key covers the whole file: in `t-pkg-early-return` the step at `scripts.a` hides
  `zz-run --cmd=openapi-typescript` in `scripts.b`. No pass looks for the other half, old flags
  left on calls of something that was renamed: `npm run gen -- -it` in a Jenkinsfile, a
  Tiltfile or a CONTRIBUTING.md (`s-implicit-npm-caller-*`, `t-caller-npm-visible-plus-jenkins`),
  `make gen F=-it` in a Jenkinsfile (`t-make-from-jenkins`). An unread file depends on place
  heuristics: `.txt` is never read (a `CMakeLists.txt` command is silent), a runner after a path
  or a key (`ExecStart=/usr/bin/npx`, `command=npx`) is not seen, a JavaScript template that runs
  the old name is silent (`s-js-spawn-args`), and `print("openapi-typescript is …")` is a false
  step.

**Target design, in short.**

1. *An argv allow-list is the safety rule.* A word of the generator's argv is proven only as a
   known option, the value of a known option, the spec, or a literal of safe
   characters; anything else is a step. No expansion syntax is named.
2. *Word knowledge keeps its pieces.* A word is a list of pieces: text, a set of possible values
   (each split into fields as the shell splits it), or open. The one question asked of it is
   "can any resulting field be an old flag?", answered by the automata of `glued-flags.ts`.
3. *The proof lives in the change.* The `command-renamed` variant of `Change` holds a
   `RenameProof` bound to its edit; the type cannot be built outside one module, and a source
   check forbids casts to it.
4. *Closed callers land with the proof,* and one project-level module decides groups of linked
   renames across files.
5. *Accounting covers both halves of a mix* in the final texts, with spans.
6. *Control flow is fixed in place:* `&` is a subshell, a function scope keeps its guard, and
   the three scope tests become exhaustive matches. No new engine, no new scope kind.

The sections below give the rules, the types, the stages with what each deletes, the
acceptance cases, the inventory and how the stages are measured.

#### The argv rule

The argv of an invocation is its words after the generator (after `--` of a runner that has
one). Each word is read from left to right and gets one role:

| Role | Rule | Examples that stay renamed |
|---|---|---|
| known option | the word is in `GENERATOR_OPTIONS` (new table: every option of openapi-typescript 6 and 7, and the new spellings), or `--name=value` of one | `--enum`, `-t`, `--immutable` |
| option value | the word after a value option of `GENERATOR_VALUE_OPTIONS` (package-names.ts:81), or the value of `--name=`; any word, as the third review decided | `-o $OUT`, `--output=$OUT`, `--output=$(pwd)/x.ts`, `--auth=$TOKEN`, `-h $FLAGS` |
| spec | the first free word (below) | `a.yaml`, `"$f"`, `"$API_URL/openapi.json"`, `"specs/**/*.yaml"` |
| safe text | a free word that is not the spec, all literal, of the characters `A-Z a-z 0-9 . _ - / + , : ~`, with `_` only between letters or digits (as built, stage c1: no `/` or extension needed) | `out/`, `x.ts`, `true`, `type` |
| none | anything else | step |

*The spec.* openapi-typescript 6 and 7 read one input. A literal free word is the spec when it is
the first free word. An open word (one with any piece that is not literal text) is the spec only
when it gives one field, by its quotes or its pieces, and no later free word can be the spec,
that is, no free word follows it. So `npx openapi-typescript "$1" -o "$2"` stays renamed
(`s-no-caller-numbered`, the third review's "a lone `$1` is most often a value"), while
`$FLAGS a.yaml`, `${FLAGS:-} a.yaml`, `-o x.ts $FLAGS a.yaml` and an unquoted `$ARGS` alone are
steps.

*What the step names.* Of the refused open words, the step names the first that may be any number of
words: an array, or an expansion outside quotes. In `gen "$SPEC" "${FLAGS[@]}"` the quoted spec alone
would refuse nothing, so a step that names it sends the reader to the wrong word.

*Decided: an open word that is the only free word is the spec.* A single open free word is the
spec, quoted or not (`openapi-typescript $API_URL -o x.ts` and `npx openapi-typescript $ARGS`
stay renamed), except a word that gives many words by definition (`"$@"`, `$*`,
`"${args[@]}"`) and a word whose open piece may glue onto a flag (`-i$X`). Any open free word
after the spec is a step (`$1/a.yaml`, `https://$HOST/x.json`, `~/$F`, `$((N+1))`). The residual
risk, named: a variable set outside that holds a spec and old flags (`API_URL="a.yaml -it"`)
gives the new generator an old flag. It is the same risk the third review accepted for an open
option value, and the real corpus shows no such value where one is visible.

*Decided: a word after an option the table does not know is a free word.* openapi-typesafe gives
such an option no value: `withoutUnknownLongFlags` (openapi-typesafe/src/cli/written-flags.ts)
drops an unknown long flag, and an unknown short letter is declared boolean, so the word after
it is read as an input. yargs-parser, which the old generator used, reads it the other way: a
long option that is not declared boolean takes the next word that does not start with `-` as
its value (yargs-parser 21.1.1, build/lib/yargs-parser.js:232-241). Either way the word is
proven when it is safe text, so the rule needs no choice between them. A plain-text option
that is not an old flag is harmless even when unknown (`--silent`, `--prettier-config
.prettierrc`, `--path-params-as-type true` stay renamed), while `--path-params-as-type @F@`
is a step.

*Safe text, wherever it stands.* A literal free word is proven when it is safe text: every
character is one of `A-Z a-z 0-9 . _ - / + , : ~`, and a `_` stands only between two letters
or digits. Safe text cannot be an old flag (it starts with no `-`) and cannot be a placeholder
that another tool fills: `%F%`, `@FLAGS@`, `__FLAGS__`, `{% … %}`, `$[…]`, `{{ … }}`, `<%= %>`
and `#{…}` all need a mark outside the list (`isSafeText` in argv-roles.ts; the property test
in argv-rule.test.ts checks the review's placeholders and generated ones). So `true`, `type`,
`x`, paths and URLs are proven as a second free word, after an unknown option and after a
boolean option alike.

*Option arity follows yargs-parser.* `GENERATOR_OPTIONS` maps each option to `"value"` or
`"boolean"`. A known boolean option takes a following `true` or `false` as its value
(`--enum true`, `-t false`), as yargs-parser reads it; any other word after it is free
(`--export-type type` is safe text). A short value option glued to an open value (`-o$1`) and
`--name=$X` of a value option are values. `--` is an option field, not the end of the
options: `npm exec openapi-typescript -- a.yaml -o x.ts` passes `--` on, and where it reaches
the generator the old generator got the same words.

*Word knowledge.* A word is a list of pieces: `text`, `values` (each value split into fields;
a value make joins from several sets, `" -i  -x"`, gives each of its words too) and `open`
with an `OpenReason` (`parameter`, `substitution`, `arithmetic`, `hole`, `split`,
`make-command-line`, `npm-config`, `unread-source`). A value is read as one argument only when
the word is one whole expansion with one value. Brace lists are read on the raw word, so an
escaped comma (`-{x\,it}`) is no list.

*A value of a word with pieces.* Where the pieces are known values, each value is split into
fields as the shell splits it, and every field gets a role by the same table, so
`OUT="x.ts -it"` then `--output=$OUT` is a step (`t-unquoted-eq`, as today) and
`F="--enum -it"` then `$F` is a step (`t-multi-word-value`). An open value of an option stays
renamed: the residual risk the third review accepted (an unquoted `--output=$OUT` whose value,
set outside, holds a flag) is unchanged and named here.

*What it costs.* A second free word that is open is a step: `a.yaml "$SECOND.yaml" -o out/`
(`f-second-spec-var`) is renamed today and becomes a step. The field question would prove it
(one field ending in `.yaml`), but it would also prove `"$$F"`, which Buildkite turns into `"$F"`
before the shell runs: the question is only as right as the dialect that answers it, which is
the deny-list again. A free `$` is therefore never safe. An option that `GENERATOR_OPTIONS` does
not list is a step; the real corpus (stage (a)) counts those lost renames, and the fix is a row
of the table (data), not an exception in the policy.

*Dialects.* The rule needs no list of expansion syntaxes. A dialect stays only where it fixes
word boundaries or supplies values: `${{ github.workspace }}` is one word in
`--output=${{ github.workspace }}/x.ts` (`f-output-eq-gha` stays renamed; read as shell, its
middle `github.workspace` would be a free word and a lost rename), a GitHub matrix or a Compose
`.env` gives the values of a word, make gives `$(X)`. These readers exist and keep their spans
(`matrix-holes.ts`, `workflow-expressions.ts`, `gitlab-interpolations.ts`,
`compose-interpolation.ts`, `just-expressions.ts`, `windows-shells.ts`, `step-shells.ts`). No
`expansion-dialects.ts` registry is added: a registry used as the safety rule would be a
deny-list of syntaxes, and every template tool not in it would be a silent mix.

*Removed options (round 27).* Some options of openapi-typescript 6 have no new name: `--auth`,
`--header` (`-h`), `--headers-object` (`-x`) and `--http-method` (`-m`). GENERATOR_OPTIONS keeps
their arity, so the argv rule still reads their values, and REMOVED_OPTIONS marks them with what
replaces them: the Redocly config (`resolve.http.headers`) for the headers and auth, nothing for
the method. The tool cannot rename such an option. The new generator ignores it, and `-h` is no
longer a header. So each run of the generator that passes one gets a `removed-option` step at
the run (proven-rename.ts), whether the name is renamed or kept.

*Round 27, the low findings.* Each is a reader that knew too little, fixed where it reads:
`env-cmd` is a launcher; `alias`
and the other builtins that read no environment are no value readers, so aliasFindings decides
an alias. An assignment written by a redirect counts as a value (gd-command) unless the target
only shows text (the job summary, a stream, a prose file). platform-labels.ts names, by file
kind and whole key path, the strings a CI platform reads itself (a workflow step name,
`concurrency.group`, a Buildkite `label`); they are no data, in the policy and in the
accounting. A caller's note that names the place where its group kept the generator is earned at
the plan's exit (kept-places.ts): an open caller of that place may rename it after all.

*Round 28: a flag renames only where the old CLI acted on it.* Round 27 renamed every spelling
yargs-parser reads as an old flag. That was wrong for version 7 (rounds/r28/v7-parse.mjs, checked
with yargs-parser 21): its `args.includes` check acts on the exact words `-it`,
`--immutable-types`, `--support-array-length`, `--redoc` and `-ap` alone, and yargs-parser
ignores `--immutableTypes`, `--immutable-types=true`, `--redoc=r.yaml` and the `--no-` forms
and reads `-it=true` as `-t`. A rename there turns on an option that did nothing, a silent
change of the generated types. So FLAG_RENAMES holds the exact words only, and any other
spelling of an old flag is an `old-flag-left` step that says version 7 ignored it and gives
both ways (keep the output, or act as version 6 did). The tool does not read the project's
major, so a version 6 project gets the same step, as it did before round 27: fail closed, never
a silent change.

*Round 28: recipe arguments reach the generator only through a recipe that passes them.* A just
call's words after its recipe (`just lint "$target"`) are that recipe's arguments, so they reach
the generator only where a line of that recipe runs it (or just again) and pastes a parameter or
the positional arguments, or a dependency takes a parameter (just-passing-recipes.ts). A name no
justfile defines (a module, an alias) still passes them, and overrides (`f=-it`) reach every
recipe as before. A line that copies the arguments into a variable (`args="$@"`) counts too in a
recipe that runs the generator, since another line may paste that variable.

*Round 28: a script that only prints an exported value does not read it.* value-uses.ts takes
any whole word as a use, which holds a value whose only reader is `echo $G` (ev-docker-env-safe).
In a shell script, a use that `echo` or `printf` prints to a stream or a prose file is no use:
the same text arguments that the policy already reads as no command place (text-arguments.ts,
read as `printed`). A print that a pipe, a file, `printf -v` or a `$( )` word passes on is still
a use.

*Round 28: a justfile recipe line's own values.* A recipe line that sets a shell value for a
program the tool does not read (`export G=openapi-typescript && bash child.sh`, `G=… bash
child.sh`) renamed the value alone; the recipe shells now go through heldProgramBlocks and
value-readers.ts as a .sh file and a package.json script do. A known limit: the same routing for
a Makefile recipe line (ie-make-export) is not done. make pastes `$(VALUE)` texts into recipes and
reads each in several variants, so a variant read gives `$$G` steps that the shell readers take
as a reader with old flags and a pasted value is held twice (gnu-make-shared-pipelines
s-var-first). It needs make's own value groups (make-value-readers.ts) to learn shell values,
not a routing.

*Round 29: a file test checks the file the renamed run needs.* A guard such as
`[ -x node_modules/.bin/openapi-typescript ] || exit 0` before a run kept its operand with a step
while the run after it was renamed, so the migrated guard looked for a file that is gone and
skipped the run. `test`, `[` and `[[` with a file operator (-e -f -x -d -s -r -L, also after `!`)
are a known program whose operand is a plain path (shell-policy/file-tests.ts). The operand is
decided by the path rule of a program: a path that ends in `.bin/openapi-typescript` renames as
a run by that path does. A path into the old package's folder renames only where the new package
publishes the same file (packages/openapi-typesafe `bin` and `files`): the folder, its
package.json, its `bin` folder and `bin/cli.js`. Any other file of the old package
(`dist/index.js`) gets the old-package-file step, and an operand with an expansion in its last
segment, a path outside node_modules or a bare name gets the old-name step. The rename is a
`package-name-renamed` change, made only where the Source writes the name as it is. Other
words of a command (other-word-findings.ts) are decided as before. On the real corpus this
renamed 8 guards that had a step and added one step (a test of `/opt/academy/bin/…`, which
rc.16 also gave).

*Round 29: `type`, `which` and `hash` are lookups like `command -v`.* `command` was a launcher
(command-launchers.ts), so `command -v openapi-typescript` renamed with the install and the run
it guards. `type`, `which` and `hash` (with `-p <file>` as an option with a value) are launchers
now too, so they rename the same way. On the real corpus this changed nothing.

*Round 29: a test that keeps an old name keeps the runs of its body.* A test that the tool cannot
rename (`grep -q openapi-typescript <<< "$DEPS" && npx openapi-typescript …`, a function called
with the bare name, `has openapi-typescript || npm i -g openapi-typescript`, a kept path) may
choose the old generator, while the run or install it guards was renamed. No link from each test
to the commands it decides is built: the body is the unit (shell-policy/guarded-groups.ts). The
InvocationFinder marks a command as a test (`Invocation.isTest`) where its status decides what
runs: a pipeline before `&&` or `||`, and the commands of an `if`, `while` or `until` condition
(reading-scopes.ts `pipelineReading`, `conditionTest`). A test whose words name the generator
more often than renames of the generator reach them keeps every command of the same body that
renames the generator (its run, its install, a renamed file test): their edits go, flags too, and
each gets a `guarded-run-kept` step that names the test and every run kept with it. The body is
the nearest function, second shell or script; a subshell or `$( )` is in its body. A writer
(`echo`, `printf`) is no test, and comments are no words. The group works the other way too: a
run that the policy would rename as the generator but whose name is kept (a refused argv such as
`"${args[@]}"`, or a test's group) keeps every renamed file test of its body, with a
`guarded-run-kept` step (`keptBy: "run"`) that names the run. Only a run whose program word is
the generator is such a run: a run by `node <path>`, whose path to `bin/cli.js` is kept with a
step, keeps no test (see the known limits of this round). On the real corpus this kept 2
installs (Softsensor install/stacks.sh:110, install/productivity_extras.sh:84) and one file test
(clawdi scripts/openapi-typescript.sh:39, whose run at :48 is kept), so test and run agree, and
added 2 steps (the clawdi step replaces its old-name step).

*Round 29: the groups of rounds 26 and 27 read their text once.* The growth gate
(work-growth.test.ts) failed on five cases, and the bisection named three commits of rounds 26
and 27. Each made one search of the whole text per finding or per read: the default holder of
a rename (`${G:-…}`, default-value-holder.ts) searched back to the last `${` from each rename,
and the call groups and value groups of a Makefile (make-call-groups.ts, make-value-readers.ts)
scanned the joined text once per read of an included file. Now the default holder finds the
expansions and their closes once per text and answers each rename by binary search. The calls
with old flags, the lines, the exported names and the lines that set a variable are read once
per joined Makefile (make-text-index.ts, from make-call-sites.ts and make-text-lines.ts), and a
read reads only the lines of its own renames. The cause of the gap: the growth gate last ran
before these commits (2026-12-25) and not on the commits of rounds 26 to 28; it is part of every
gate run from here on.

The coarse groups of this round had the same flaw: each test read every command and every rename
of the text. Now the commands are sorted into their bodies once, a test counts the renames in its
words by binary search, and each body is grouped once in each direction, by its first keeper,
whose test or run the steps name. A growth case of many tests before runs guards it.

The value groups of a Makefile (round 27) were square in the number of held values as well:
each value's lines were found by a scan of the whole text, and each hold kept its findings by a
pass over all findings of the read. Now the lines that set every variable are found in one pass
(make-call-sites.ts `allDefinitionSpans`, checked against the pass of one variable), each
finding is sorted to its held value once, and a generator offset in a command or a value is
answered by binary search (`offsetsInSpan`, `spanCover`) in the make and the shell readers.

*Round 29: calls nested with a word after each.* `X := $(if a,` × d `npx openapi-typescript
a.yaml` ` x.ts)` × d took 34 s at d = 10000 (makefile-migration.test.ts timed out under load at
d = 2000). Each level of the nest is a command whose program word is the call inside it, and the
text of such a word is read for the known text of its references (make-value-texts.ts
`strippedText`). That read first found the closes of every reference of the word, a pass over the
whole word, though a word whose first reference is a call has no known text. Now a call other than
`strip` ends the read before any close is looked for, and the closes are found only when a
reference needs one. A `$(call …)` nest was square on its own: each call's arguments were cut
from the text and split into fields again, its nested calls with them. Now the fields of the
text and the end of each call's arguments are found once for all calls (make-call-fields.ts),
and each call's old flags are read from them by binary search, checked against the old reading
in make-call-sites.test.ts. Growth cases of `$(call` nests in a value and a recipe and of `$( )`
nests in a script guard it. The same nest of `$(if`, `$(or`, `$(and` or `$(foreach` now takes
1.4 s at d = 10000 and 4 s at d = 20000, but it is not linear: see the known limits below.

*Round 29: known limits, not fixed in this round.*

- A nest of `$(if`, `$(or`, `$(and` or `$(foreach` calls with a word after each still costs the
  square of its depth, with a small factor. A script holds each nested call as a short hole, but
  short-holes.ts fills the hole's text back into the word, so each level's program word holds
  the whole nest, and each reader of a word (command-roles.ts `entryWord`, make-calls.ts
  `makeArgumentsStart`) reads all of it. A fix gives such a word a value without the hole's
  text, which every reader of word values must then accept. The growth gate has no case for it.
- A run by `node <path>` keeps no file test of its body. In SSAC_FRONTEND scripts/sync-api.sh
  (153-158) the test `[[ -f "node_modules/openapi-typescript/bin/cli.js" ]]` is renamed, the
  path is assigned to `OAT_JS` twice, and `"$NODE_BIN" "$OAT_JS"` runs it. Each `OAT_JS` value
  keeps the old path with the old-package-file step, as `node` is no generator run that the
  group knows. Until that step is done, the test sees the new package and the run fails loudly
  on a file that is gone; it does not run the old generator.
- A file test that the tool does not read gets a step where a rename was possible: the
  operators `-h`, `-w` and `-nt` (`[ -h node_modules/.bin/openapi-typescript ]`, `[ bin -nt
  a.yaml ]`), and a file operator inside a `[[ … && … ]]` (`[[ -n "$CI" && -x bin ]]`). The
  test keeps its old name with a step, and the group keeps the run of its body with it: this
  fails closed.

*Round 29: known limits found by the coverage tests, the next work after rc.17.* The first four
do not fail closed: the generator is renamed, the old flag reaches it, and no step names it.
rc.16 is just as silent on each that was checked (1 with npm, 2 and 3).

1. A composite action's run is no caller of what the plan renames. `gen/action.yml` with
   `runs: {using: composite, steps: [{run: npm run gen -- -it, shell: bash}]}` and a root
   package.json script `"gen": "openapi-typescript a.yaml -o x.ts"`: the script is renamed and
   no step names the action. The same holds for `run: pnpm gen -it` and, with a Makefile
   `gen:` recipe `npx openapi-typescript a.yaml $(F)`, for `run: make gen F=-it`. The same call
   in a workflow, a GitLab job, a justfile or a shell file keeps the name with a step. The
   action file is read (a generator run in it is renamed), so the call-flag net of
   call-flag-accounting.ts skips it as a read file.
2. A forward in the generator function's own file is not followed. `lib.sh` with
   `f() { npx openapi-typescript a.yaml "$@"; }` and `g() { f "$@"; }`, and `main.sh` with
   `. ./lib.sh` and `g -it`: lib.sh is renamed with no step. `functionCallNodes`
   (script-run-callers.ts) looks for the calls of the root function only in the files that
   name its file, not in the file itself; with each function in its own sourced file the
   chain is followed.
3. A recipe that passes its arguments to a script that passes its words on (round 28's
   jr-via-script, still open): a justfile `gen *args:` with `bash gen.sh {{args}}`, `gen.sh`
   with `npx openapi-typescript a.yaml "$@"`, and `just gen -it` in `ci.sh` or in a recipe of
   the justfile: gen.sh is renamed with no step.
4. A cycle of forwarding functions in that file: `lib.sh` as in 2 with
   `g() { f "$@"; h "$@"; }` and `h() { g "$@"; }`, and `main.sh` calling `h -it` or `g -it`:
   no step.
5. The item around a line of a YAML file (yaml-item-lines.ts) ends at the line of its map's
   end offset, which is the start of the next line: a step at the first of two list items
   (`- run: a` / `shell: bash` / `- run: …`) covers the line of the second, and a step in a
   Compose service covers the next service's key line. No input was found where a reader then
   misses a mention there, but the accounting would not report one.
6. In a cycle of scripts that pass their words on (`a.sh` with `bash gen.sh "$@"` and
   `bash b.sh "$@"`, `b.sh` with `bash a.sh "$@"`, `ci.sh` with `bash b.sh -it`), the steps at
   a.sh:1, a.sh:2 and b.sh:1 tell of "callers the tool cannot see", though they are in the
   project. ci.sh:1 gets its step and the name is kept: this fails closed, with a wrong
   reason.

*Round 28: known limits, not fixed in this round.* Not all of them fail closed; each says what
it does:

- gr-two-callers-one-kept: of two callers of one script, one the tool edits (`npm run gen --
  --immutable-types`) and one it does not (a Jenkinsfile `npm run gen -- -it`). The script is
  renamed and the second caller gets a step. This does not fail closed: until the step is done,
  the renamed generator gets an old flag.
- jc-export-var: a value that a just command line sets (`just f=-it gen`) and that reaches the
  recipe through its environment (`export f := …`, `$f`), not through a `{{f}}` paste. The
  caller gets its step, but the recipe line is renamed, as only a `{{ }}` paste keeps it: until
  the step is done, the renamed generator gets the old flag.
- A mid-line command with no option after the name (`see openapi-typescript a.yaml`) is read
  as prose and gets no step.
- jr-via-script and jr-via-npm: `just types -it` where the recipe passes its arguments to a
  script or an npm script (`bash gen.sh {{flags}}`, `npm run gen -- {{flags}}`) that runs the
  generator. The recipe line runs neither the generator nor just, so the call gets no step and
  the renamed generator gets `-it`. rc.16 gives no step here either.
- ct2-yaml-run-caret: a `shell: cmd` step of a workflow whose `run` continues the generator's
  command with `^`. The YAML reader reads the run as shell text, so the name renames and the
  `-it` on the next line is left without a step. rc.16 does the same.
- JerikH scripts/ci/lib.sh:161: a `bash -c '…openapi-typescript…'` script is an argument of a
  shell function (`ci_run`), which passes it on through another (`"${@:2}"`, `shift`, `-C`) to
  `"$@"`. Proving that it runs needs positional arguments followed through functions, which the
  tool does not do, so it keeps the name with a step; rc.16 renamed it.
- The CI labels in broscapstone and GazettEl get a step: a sed-everything script
  (scripts/init.sh) reads every file as text, so the label is not proven to be only a label.
- A string in code that names a run path (`print("see bin/openapi-typescript …")`) and a
  plugin name of another tool (qraft's `--plugin openapi-typescript`) get a rename advice. No
  general rule tells them from a command without a rule for one tool or one language.

#### Types and modules

All new types are closed unions, matched with `assertNever` (domain/assert-never.ts).

```ts
// domain/shell-policy/word-knowledge.ts (stage c). The pieces of glued-flags.ts, kept whole.
export type OpenReason =
  | "parameter"        // $X, ${X}, $1, "$@": no proven value at this use
  | "substitution"     // $(…), `…`: the run's output
  | "arithmetic"       // $((…)): a number the run computes
  | "hole"             // a dialect's expansion that another tool fills
  | "split"            // IFS, or a reader the tool does not follow (open-names.ts)
  | "reference"        // a name reference (declare -n)
  | "set-outside"      // environment, make command line, npm config
  | "unread-source";   // the value comes from a file the tool did not read
export type WordPiece =
  | { readonly kind: "text"; readonly text: string; readonly isQuoted: boolean }
  | { readonly kind: "values"; readonly values: readonly string[]; readonly isQuoted: boolean }
  | { readonly kind: "open"; readonly reason: OpenReason; readonly span: Span;
      readonly isQuoted: boolean };
export interface WordKnowledge { readonly pieces: readonly WordPiece[]; readonly span: Span }
/** The fields a word may give; "open" where a piece may split into any fields. */
export function fieldsOf(word: WordKnowledge): readonly (readonly WordPiece[])[] | "open";
/** Whether any field of the word may be an old flag (the automata of glued-flags.ts). */
export function mayBeOldFlag(word: WordKnowledge): boolean;

// domain/shell-policy/argv-roles.ts (stage c)
export type ArgvRole = "option" | "option-value" | "spec" | "path" | "none";
export function argvRoles(words: readonly WordKnowledge[]): readonly ArgvRole[];

// domain/shell-policy/proven-rename.ts (stage c)
declare const PROOF: unique symbol;               // not exported
/**
 * Every old flag of the argv has its own edit in the same atomic change; no caller is known to
 * pass an old flag, and every open edge of the callers has its step.
 */
export interface RenameProof {
  readonly [PROOF]: true;
  readonly flagEdits: readonly Span[];            // the edits of the old flags it renames
  readonly openSpec: Span | undefined;            // an open word proven as the spec
  readonly openValues: readonly Span[];           // open values of known options
}
export type RenameRefusal =
  | { readonly kind: "free-word"; readonly span: Span }     // role none
  | { readonly kind: "split-flag"; readonly flag: string; readonly span: Span }
  | { readonly kind: "split-name"; readonly span: Span }    // `open"api"-typescript`
  | { readonly kind: "flags-in-variable"; readonly span: Span }
  | { readonly kind: "open-callers"; readonly edge: OpenEdge };
export type RenameDecision =
  | { readonly kind: "renamed"; readonly proof: RenameProof }
  | { readonly kind: "kept"; readonly refusals: readonly RenameRefusal[] };
export function proveRename(input: RenameInput): RenameDecision;

// domain/migration-findings.ts: the variant carries its proof.
//   | ({ kind: "command-renamed"; location: string; proof: RenameProof } & InValue)
// decision-findings.ts builds it (it does at line 19 today); literal-edits.ts stays the
// char-for-char guard of every edit and builds no change.

// domain/closed-set.ts (stage c for callers, stage e for value readers)
export type OpenEdge =
  | "no-visible-caller"   // a body that passes caller words ("$@", an exec ENTRYPOINT)
  | "unread-site"         // a caller site whose words were not read (Bazel, cron)
  | "exported-to-child"   // a value exported into a script the tool does not follow
  | "makefile-set"        // MAKEFILES, `-f $(X)`, an unread include
  | "env-file"            // $GITHUB_ENV, a dotenv report, a `tee` the tool cannot read
  | "dynamic-call";       // `"$cmd"`, `eval`, `$(MAKE) $(T)`
export type ClosedSet<T> =
  | { readonly kind: "closed"; readonly items: readonly T[] }
  | { readonly kind: "open"; readonly edge: OpenEdge; readonly at: Span | undefined };

// domain/linked-renames.ts (stage c for callers, stage e for values), as built
export interface LinkedMember<Refusal> {
  readonly ends: readonly string[];     // the ends it links through: a function, a variable
  readonly refusal: Refusal | undefined; // why it refuses alone: a caller that passes old flags
}
/** For each member, the first refusal of its group, or undefined where the group renames. */
export function decideGroups<Refusal>(members: readonly LinkedMember<Refusal>[]):
  (Refusal | undefined)[];

// application/mention-accounting.ts (stage b)
export type SafeReason = "comment" | "prose" | "url" | "dependency-key"
  | "printed-text" | "data-value" | "non-run-file";
export type MentionOutcome =
  | { readonly kind: "step" }
  | { readonly kind: "safe"; readonly reason: SafeReason }
  | { readonly kind: "unaccounted" };
```

*The proof check.* `RenameProof` has a `unique symbol` key that only proven-rename.ts declares,
so no other module can write the object. A new test, `test/no-proof-casts.test.ts`, scans the
sources as `test/no-wall-clock.test.ts` does and fails on `as RenameProof`, `<RenameProof>`,
`as unknown as` in a file that names `RenameProof`, and on `RenameProof` in any file of `src/`
other than proven-rename.ts, migration-findings.ts and decision-findings.ts.

*The refusals* map to the step kinds that exist: `free-word`, `flags-in-variable` and
`open-callers` to `old-name-in-command` with its kept flags and blocking word (as the third
review's atomic rename writes it), `split-flag` to `split-flag`, `split-name` to the step of a
split name. No new message where one exists; each `OpenEdge` gets one sentence.

#### Groups of linked renames

`application/linked-renames.ts` decides, for the whole project, the renames whose two halves
sit in different places: a package script, make target, just recipe, script or image and the
calls that pass it words; a value and the uses that read it (an export into a child script, a
`MAKEFILES` value, an env file). It replaces the per-file final decision of `planFile`:

1. Each file is read as today, and its plan gives `RenameCandidate`s: a local decision and the
   link ends it names (the name of the script it is, the value it sets, the uses it reads).
2. `decideGroups` joins candidates whose link ends meet, with a union-find over the ends, so a
   group is a connected component. A group is renamed only when every member's decision is
   `renamed` and no link is `open`; otherwise every member is kept with its step, and each step
   names the member that refused.
3. The edits of the renamed groups are applied, then the accounting runs at the single exit.

*Cycles.* A cycle of links (two scripts that source each other, a value that a use passes back)
is one component of the union-find, so it is decided as one group, with no order and no fixpoint.
The cost is the number of ends and links, times the inverse Ackermann factor of the union-find.

*When the callers of a package script are Closed.* npm, pnpm and yarn append the caller's words
after `--` to every script, so any script can get old flags from a person who types them. The
callers are Closed when every call site the project shows passes known words that are not old
flags; with no visible site, they are Closed and empty: the words a person types are not in the
project, and the documents that tell them what to type are checked by the accounting (below).
So "no visible caller" alone never adds a step to every project. A body whose contract is to
receive caller words is different: `"$@"` of a script (as today, `outsideSteps`) and an
exec-form `ENTRYPOINT` that runs the generator with no `CMD` of fixed words get the
`no-visible-caller` edge when no caller is visible (`s-entrypoint`).

*Round 27: one group rule.* Some callers and readers kept an old flag with a step while the body
or value they reach was renamed alone, so the new generator got the old flag. The rule now holds
everywhere: where a caller or a reader keeps an old flag, the body or value keeps the old name.

- A package.json call that runs a script of its own manifest from another folder or through
  another runner (`npm --prefix . run gen -- -it`, `pnpm --filter x run gen -it`, `turbo run gen
  -- -it`) refuses the script's rename, as a plain `npm run gen -- -it` does where its flag is not
  renamed. A call of a computed name or a glob (`run-p "t:* -- -it"`) refuses every script of the
  manifest it may run.
- A script of another manifest that runs a script (`npm run types -w web -- -it`, `pnpm -r run
  types -- -it`) refuses the rename of the script it runs (`scriptRefusers`,
  manifest-script-callers.ts). Its step stays with its own manifest.
- A default of a parameter expansion (`: "${G:=openapi-typescript}"`, `G=${G:-…}`, a program
  word `${G:-openapi-typescript} a.yaml -it`) holds the value of G, so G's readers decide it
  (default-value-holder.ts). An alternative (`${G:+…}`) is no value of G; it has a holder of its
  own, which only the commands that expand it read, so G itself is still renamed.

#### Accounting: both halves, with spans

One pass at the single exit of the project plan (`accountedFile`, migrate-project.ts) reads every
final text. Its inputs are sorted once: the mentions of each text by offset, the steps of each
file by span, the index of renamed callables by name.

- *Old names.* Every mention of the old generator gets one outcome: a step that covers it, or safe
  with a reason of `SafeReason`; any other mention gets an `old-name-left` step at its line.
  JSON steps carry the span of the value they name (`scripts.a`), so one step covers only its own
  value and never the file (`t-pkg-early-return`).
- *Old flags on calls of a renamed callable.* The index lists what the plan renamed: package
  scripts, make targets, just recipes, scripts by path, functions of sourced files, images. A call
  of an indexed name in any final text that passes an old flag (`npm run gen -- -it`,
  `make gen F=-it`, `local('bash gen.sh -it')`, `sh 'npm run gen -- -it'`) and no step covers
  gets a step; in Markdown only code spans and code blocks are read (`s-implicit-npm-caller-md`).
- *The unique long flags outside prose.* `--immutable-types`, `--support-array-length` and their
  camelCase spellings, which yargs reads as the same flags (openapi-typesafe
  `cli/written-flags.ts:62`), get a step wherever they are not in prose: a v6 options object in
  another file (`immutableTypes: true` in `options.ts`, `s-api-options-elsewhere`; the new Node
  API names it `immutable`, `types/generator-options.ts`) is silent today. The short
  flags (`-it`, `-ap`) are too common to look for outside calls.
- *Which texts.* `.txt` files are read for command shape only (a runner, or a command name with
  argument-like words after it), so `f-txt-prose` and `f-txt-deps` stay silent;
  `CMakeLists.txt` and a text that a shell runs (`bash x.txt`, `. x.txt`, `find … -exec`) are
  read as commands, line by line. Docs (`.md`, `.rst`) stay non-run files for old names.

*As built in stage (b).* The modules are `project-accounting.ts` (the pass),
`step-coverage.ts`, `mention-accounting.ts` with `mention-outcomes.ts`,
`shell-text-mentions.ts` and `data-value-mentions.ts`, `call-flag-accounting.ts` and
`long-option-accounting.ts`; `left-old-names.ts` is deleted. The rules the code fixes:

- *What a step covers.* A step at a line covers that line; in a YAML file also the item around
  it (the innermost map below the root, so a Compose service's step at `command` covers its
  `entrypoint`). A step located by a key covers the lines of that key's value. A mention in a
  shell word that spans lines (`bash -c '…'`, an open `A=(`) is placed at the name's line and is
  covered by a step at any line of the word, as readers place theirs at the word's start. Only
  `config-unreadable` and `manifest-not-read` cover a whole file.
- *Line numbers of shell texts* are counted in the shell text itself, which keeps the line breaks
  of its file but may drop a prefix (a Dockerfile's `RUN `).
- *Printed text.* An argument of a printing command is printed text, as before. A here-document
  is printed only when a lone `cat` at the top of the text reads it, with no file argument, and
  its output goes to the terminal or to a file nothing runs (`$GITHUB_STEP_SUMMARY`, the
  devices), and the body is quoted or has no command substitution (printed-heredocs.ts). A body
  that a shell reads, a pipe passes on, or a `cat > b.sh` writes keeps its command places.
- *A package.json script* that still names the old generator is a command unless its shell only
  prints the name (`echo openapi-typescript`).
- *An API description* (an OpenAPI document, or a part one reaches by `$ref`) is data, as the YAML
  command migration treats it, so its mentions are safe.
- *The call net reads only texts no reader read* (Markdown, Tiltfile, Jenkinsfile, `.txt` and
  other unread files). A file a reader read (a workflow, a script) has its callers modelled by
  that reader, which follows `cd`, `--prefix` and `echo`. npm takes the options before `--` as
  its own, so `npm run gen -it` passes nothing to the script; pnpm, yarn and bun pass them on.
- *Long options* are found as option-like words that are keys of `LONG_OPTION_RENAMES`, so the
  map is the one list of them.
- *Command places.* A name glued to an expansion (`openapi-typescript$(V)`) is no prose, and a
  runner after the `(` of a substitution (`$(npx openapi-typescript …)`) is a runner.

*The real corpus (2026-12-25).* A run over 696 real repositories (`corpora/real/`) gave 1473
steps where rc.16 gave 364. Each rule below is fixed by a fixture of its own
(`real-corpus-accounting.test.ts`); none names a file or a tool.

- *A run of a file the tool cannot name* (`sh "$1"`) makes every file a script may run, but a file
  of a kind that never runs (a lockfile, a document) stays one: `isRun` is the run-any-file case
  only for files that are not non-run files. This cut the 237 lockfile steps.
- *A document* is read, not run. Only its code is a mention: a line of a fenced block, a code
  span, the command after a shell prompt (`$ npx …`, document-code.ts), and only in command
  shape; prose and a code span of the name alone name the package. A document gets one step, at
  its first such line, and the step lists the others (`alsoLines`).
- *Comments.* The lines of a block comment (`/*`, ` * …`, ` */`) are comment lines.
- *A step that names its line by number* (`command-string`, a string the tool kept) covers that
  line, so the accounting gives the same string no second step.
- *Line of a multi-line value.* A TOML multi-line string drops the line break after its opening
  quotes, so its first line is the next one (a mise task's `run = """`). In a basic string a
  backslash at the end of a line joins the next line, and the blank lines after it, to the
  value's line: the step counts those file lines, so it names the line of the command.
- *A value the run decides.* A matrix that a job output or an input gives
  (`${{ fromJSON(needs.p.outputs.m) }}`) is open: its value may be any text. A program word that
  such a hole fills is no longer taken as the generator, since no text names it; the flags after
  a named generator still treat an open hole as unseen flags. *Residual risk:* a value that comes
  from outside the repository (a workflow input) and is the old generator gets no step; a value
  that a file of the repository writes names the package there, and the accounting reads it.
- *Option values before the name.* After a runner, a word right after an option reads as the
  option's value (`npx --prefix web openapi-typescript`, `-p x@7 openapi-typescript`); a program
  name loses a quiet `@` prefix and a Windows suffix (`npx.cmd`); a package path may use Windows
  separators (`node_modules\.bin\openapi-typescript.cmd`), and `\` starts a word of the name.
- *A dependency selector key* (`"openapi-typescript>typescript": "6"`) is a part of the removed
  package's tree, so it matches nothing after the migration: it gets a step.
- *A pinned launch* (`npx -p openapi-typescript@7.13.0 openapi-typescript spec`) is not renamed:
  no version of the new package matches the pinned one, and the flags may be those of that
  version. Its `pinned-package` step names the program it runs too (`program`), so the user
  changes both together.
- *Prose in code font and comment blocks (2026-12-26).* A document's code piece that only names
  the package, perhaps with a version (`openapi-typescript 7.13.0`, `openapi-typescript@7`), has
  no runner and no argument: it is prose (document-code.ts). A Python docstring (the string
  first in a module or a body) and a PowerShell `<# … #>` block are comment lines
  (comment-blocks.ts); a triple-quoted string a call takes or a name holds is no docstring and
  stays read. A Nix attribute that defines a package of the name
  (`openapi-typescript = final.callPackage ./packages/openapi-typescript { };`) is a definition
  key; a relative path there names the project's folder (nix-bindings.ts). A value that names
  the generator in any other way keeps the line read. *Amended 2026-12-30:* the shell texts that
  nix-commands.ts finds in a Nix file are accounted word by word, as those of a script
  (`nixShellOutcomes`); the line rules read only the rest of the file.

#### Control flow

No new engine and no `guarded` or `background` scope kind. Three tests treat every kind they do
not name as a shell or frame of its own: `shellOf` (shell-policy/variable-reach.ts:139,
`scope.kind !== "loop"`), `isInShell` (shell-policy/end-layers.ts:18,
`at.kind !== "branch" && at.kind !== "loop"`) and `frameOf` (shell-policy/function-effects.ts:129,
the same). A new kind for `[ -n "$X" ] && F=-it` would make that set invisible to the use after
it, a silent mix where `t-guarded-set` is a step today. Instead:

- `AndOrList` gains `isBackground` (the parser keeps the `&` it reads at shell-parser.ts:233),
  and `listScope` reads a background list as a `subshell` scope, which all three tests already
  handle: `F=--enum &`, `{ F=--enum; } &` and `unset F &` reach no use after them.
- The function scope gains `isGuarded`, which `functionReading` copies from the reading instead
  of dropping it; `definitionStarts` accepts only an unguarded definition whose parent is the
  script. With the background subshell, `false && f() {…}`, `true || f() {…}` and
  `{ f() {…}; } &` replace no body.
- `shellOf`, `isInShell` and `frameOf` become exhaustive `switch`es over `CommandScope["kind"]`
  with `assertNever`, so a future kind breaks the build where it must be handled.

*As built in stage (d) (2026-12-26).* The parser marks a list that `&` ends (`isBackground`,
in `parseList` and `parseLine`), and `listReading` reads it in a `subshell` scope;
`readingAfter` lets no `set -e` or `exec` redirection of it reach the lists after it. The
function scope keeps `isGuarded` from the reading of its definition. The exhaustive match is
one record, `SCOPE_KINDS` (command-scopes.ts), over every kind: `isOwnShell`, `isOutOfOrder`
and `isPartOfOuter`. A record type over `CommandScope["kind"]` fails the build for a kind it
does not list, as a `switch` with `assertNever` does, and keeps the answer in one place:
`shellOf`, `isInShell`, `frameOf`, `callerShellFunction`, `isOutOfOrder`, `ownShellOf` and
`isOnEveryPath` (function-redefinitions.ts, a definition replaces a body only where its scope
is neither its own shell nor out of order, and no guard holds it) read it. Fixtures:
redefinition-scopes.test.ts; growth: "guarded and background definitions before each call".
`fr26-sourced-redef` and `fr26-call-in-func-redefined` keep their (false, not silent) steps:
the call-graph reading above is not built in this stage.
- `fr26-sourced-redef` and `fr26-call-in-func-redefined` (false steps) use the call graph of
  reach-call-frames.ts: a call inside a function body is read at each call of that body (the
  frame's calls), and a definition in a sourced file counts at the source command, so the later
  top definition before `run` or after `. ci/lib.sh` replaces the body.
- `isOnEveryPath` and the reach timelines stay the one answer to "on every path"; `reachOf` is
  not added.

*Bugs of the tool (2026-12-26).* Any error thrown while the tool migrates or accounts for one
file is a bug of the tool, never a fact about the project: the readers give what they cannot
read as values (`unreadable`, `skipped`). Such a file is skipped with the error's kind and text
(`migration-bug`, tool-bugs.ts `bugText`), the other files are still reported, the report asks
for a bug report, and the command exits with `1`. A write run then writes nothing (project-writes
.ts, `held`): each rename has ends in other files (a manifest's dependency and the imports and
commands that use it, a script and the callers that pass it flags, a Makefile and the files make
reads with it), and which ends the skipped file holds is what the bug hid, so the whole rename is
kept rather than written half. A reader of the whole project wraps its work on each file in
`readingFile`, so its error is a `FileReadingBugError` that names the file; the plan cannot go
on without that reader, so the run stops before anything is written, and the message names the
file and asks for a report. Work that joins many files after each was read (the script call
index, the make command-line overrides) names no single file; its errors keep the plain message.
Fixtures: tool-bugs.test.ts, run-cli.test.ts.

*One command, one step (2026-12-26).* A step covers the command it is about, not only the line
it names. A pinned launch keeps every word of its command under the package's step, so that
step carries `through`, the location of the launch's last word, when it is on a later line
(`npx --yes \`, `-p "openapi-typescript@7" \`, `openapi-typescript "$url"`), and the coverage
covers each line up to it. A location that names no planned file at a line is a key of the
step's own data file: a script name may hold a colon (`scripts.gen:api`, even `scripts.build:2`),
which the key reading of the coverage did not take before, so a pinned or versioned script got
an `old-name-left` beside its own step. The real corpus lost 21 such second steps, each on a
line that keeps its command's step, and no other step or rename. Fixtures: "one step for one
command" in real-corpus-accounting.test.ts.

#### Linear time

- No pairwise query of definitions by calls: the definition starts of each name are sorted once
  per script and a call finds the next one by binary search (as `isReplacedAt` does).
- No `lineOf` per mention: each text gets one table of line starts, and the mentions, sorted by
  offset, are merged with the sorted step spans in one pass.
- The index of renamed callables is one map by name; each final text is scanned once for calls.
- `decideGroups` is a union-find over link ends.
- Growth cases (gate/growth-one.sh), one per rule: 10,000 background lists before one use;
  10,000 guarded definitions and calls; a file of 10,000 mentions and 10,000 key steps; 5,000
  scripts each called from one Jenkinsfile; a chain and a ring of 5,000 linked values; an argv of
  10,000 words; a word of 10,000 pieces.

#### Stages: what each one deletes, and why the code is consistent after it

One commit each, in this order; each stage deletes the code it replaces in the same commit.

- **(a) The real corpus and its base numbers.** The 6317-project corpus is recorded test
  projects (2640 fuzz, 433 test fixtures, 3244 review cases up to set `r19f`), not real
  repositories, so it cannot say whether a new step is false. A separate agent collects pinned
  public repositories into `corpora/real/` of the gate kit. This stage runs them at 61331af2
  and records, per project, the renames and the steps. A counter, `gate/corpus/lost-renames.cjs`,
  then prints per later stage the LOST AUTOMATIC RENAMES (renamed at 61331af2, kept now) and the
  added steps, each listed for reading. No source changes; the 6317 corpus stays the regression
  gate (no thrown error, no unexplained change).
- **(b) Accounting for names and flags, with spans.** New `application/mention-accounting.ts`
  and `domain/prose-words.ts`; step findings of JSON and YAML values carry the value's span; the
  call index and the long-flag rule as above. Deleted: `application/left-old-names.ts`
  (`withLeftNameStep` and its early return, `unreadFileSteps`, `shellWordLine`,
  `commandPlaceLine`, `decodedLine`), the step branch of `unreadFilePlan`, `.txt` in
  `non-run-files.ts`, and the own step of `decide.ts` for an old name in no role of a data file
  (the Buildkite `label` false step), which the accounting now gives or not. Consistent after it:
  `accountedFile` is the one exit for read and unread files, so no reader gives an
  `old-name-left` step of its own, and every final mention has one outcome.
- **(c) Pieces, the argv rule, the spec rule, the proof and the closed callers of a command.**
  New `word-knowledge.ts`, `argv-roles.ts`, `proven-rename.ts`, `domain/closed-set.ts`,
  `application/linked-renames.ts` with the caller links, `GENERATOR_OPTIONS`, and
  `test/no-proof-casts.test.ts`; `FlagPiece` of glued-flags.ts becomes `WordPiece`. Deleted:
  `WHOLE_VARIABLE_RE`, `isWholeSubstitution`, `closingBackquote`, `closingParenthesis`,
  `EXPANSION_RE` and `unseenValue` of `unknown-flag-words.ts` (it shrinks to the old flags of
  known texts), `isBlocking` and `isOnlyBlocking` of `atomic-renames.ts` (the proof says it),
  the first-free-word spec rule, `UNKNOWN_CALLERS` and the `sites.length === 0` branches of the
  caller modules (an `OpenEdge`), and the per-file final decision of `planFile`. Consistent
  after it: `command-renamed` cannot be built without a proof, so no path renames a command on
  the old rules, and the callers that make a proof Closed are decided in the same commit.
- **(d) `&` and the function guard.** `AndOrList.isBackground`, the background subshell, the
  guarded function scope, the three exhaustive matches, the call-graph reading of
  redefinitions. Deleted: `isGuarded: false` in `functionReading` and the bare
  `parent.kind === "script"` test. Consistent after it: no scope kind is added, and a kind that
  is added later breaks the build in the three tests.
- **(e) Value readers and the group decision for values.** The readers of a value return
  `ClosedSet`: exports into child scripts (`script-run-callers.ts` gains the environment link),
  `MAKEFILES` and `-f` (`called-makefiles.ts`, `makefile-read-context.ts`), env files
  (`env-file-readings.ts`, `github-env-scripts.ts`, GitLab dotenv reports), and their links join
  the groups of stage (c). Deleted: the rename of a value with no reader found, and the export
  rule of `held-program-blocks.ts` where a group now decides (its same-file holds stay links).
  Consistent after it: a value that names the generator is renamed only in a group whose every
  reader is read and proven.

*The gate of each stage* is the real-corpus count: zero lost renames that were provably right,
and every other lost rename explained in the stage's entry of this ADR; every added step read.
The tests, fuzz, growth, mix and the 6317 corpus run as in round 25.

*Status of the stages (2026-12-26).* All built, each in its own commit, with its as-built note
below: (a) done (corpus and counters); (b) done; (c) done as (c1) the argv rule and the proof,
(c2a) closed and open callers, (c2b) the groups of a body and its callers; (d) done; (e) done.
Where the plan above named a module that was not built, the as-built note names what was: the
groups live in `domain/linked-renames.ts`, and the value readers are read where the value is
(`shell-policy/value-readers.ts`, `make-value-readers.ts`), not in the caller modules.

*As built, stage (c1): the argv rule, the pieces and the proof.* `argv-roles.ts` reads the
words as an allow-list over states (value next, boolean next, free words, open spec);
`spelled-flags.ts` answers which old flags the known pieces spell; `proven-rename.ts` is the
only builder of `command-renamed`, with a `RenameProof` under a module symbol, and its
refusals are the typed `RenameRefusal` of `rename-refusals.ts`. A refusal alone is no finding
of its word, so an old name there keeps its own decision and step. Deleted:
`atomic-renames.ts`, `unknown-flag-words.ts`, `glued-flag-words.ts`, and the `open?` flags the
pieces replace. The callers (`ClosedSet`, `UNKNOWN_CALLERS`, `decideGroups`) are stage (c2).

Real corpus (696 projects) against stage (d): 0 failures, 0 gained renames, 1 lost rename,
`"${args[@]}"` (Clawdi-AI/clawdi scripts/openapi-typescript.sh:48), now an
`old-name-in-command` step. The first run lost 39; 33 of them were gaps of the option model,
not of the rule: booleans that take `true`/`false` (`--enum true`) and `npm exec … --`
(RedHat uhc-portal, 9). Five more (`--path-params-as-type true`, `--export-type type` twice,
`--path-params-as-hash-map false` twice) were lost while a free word after the spec had to be
a path or URL; the safe-text rule above proves them. In the acceptance table, `s-flags-only`
stays renamed (the risk above), and `{1}` with no `-P`, a free `;`, a private-use or emoji
character, and an open word after the spec become steps.

*As built, stage (c2a): closed and open callers.* `domain/closed-set.ts` holds `ClosedSet<T>`
and `OpenEdge`; `PassedFlags` is `ClosedSet<string>`, and `CallerSite` carries it in place of
`flags` and `isKnown`. `UNKNOWN_CALLERS` is deleted: each place that gave it names its edge.
The edges as built are `no-visible-caller` (a body's `"$@"`, an alias, an exec `ENTRYPOINT` with
no run), `unread-site` (a site whose words were not read: a name that ends an element of a
list of words, `srcs = ["gen.sh"]` or `["bash", "gen.sh", "-it"]`; a reading cut at a quote,
`sh gen.sh '-it --alphabetize'`; xargs's input; a manifest that is no JSON), `open-words`
(words the shell computes, a run of a computed image) and `dynamic-call` (a call of a function
defined more than once). Each edge has one sentence in the step (flag-step-messages.ts, an
exhaustive record). An open edge keeps the rename and adds the step; it does not refuse.

Decided with it: a package script with no visible run is Closed and empty (`ps-run-safe`,
`ps-run-none`, `na-npm-no-dashes` lose their step); a script that a manifest's `bin` names is
run by the package's users, so its manifest sites are `no-visible-caller` (`c-bin-npx` keeps
its step). An image whose exec `ENTRYPOINT` gets the run's words gets the
`no-visible-caller` step when the project shows no run of a generator image and no Compose
file (`s-entrypoint`, `t-entrypoint`); a `CMD` gives the run its own words, so it gets none,
and a run with `--entrypoint` is a visible run whose words reach no generator. The limit,
named: one visible run or Compose file counts for every generator image of the project.

Real corpus against the rule fix (4209a6ff): 0 failures, 0 lost renames, no step added or
removed. `decideGroups` (the union-find of linked renames across files) is stage (c2b): the
real corpus has no closed caller that passes an old flag, so it changes no project there.

*As built, stage (c2b): a body and its callers decide as one group.* A caller known to pass an
old flag that the tool does not rename where it is written is a proven break: the renamed
generator would get the old flag. So the group keeps the old name (decided: option 1), with a
step at both ends: the body's `old-name-in-command` names the caller and its flags
(`calledWith`), and the caller's `caller-arguments` step names where the name was kept
(`keptAt`). A caller the tool cannot see past (an `OpenEdge` with no flag seen) is only a
possible break: the body is renamed, and the step says what to check. That is why the proof
reads "no caller is known to pass an old flag, and every open edge has its step", not
"callers Closed": an open set with a flag seen (`npm run gen -- -it $X`) refuses as a closed one
does, and an open set with none does not. The tool does not edit a flag in a file whose words it
only read as a caller: that would be a new kind of edit with its own proofs, for a case the real
corpus does not have.

The group is decided where both ends meet, with no second pass over the files: a caller never
carries an edit of the group, so the body's reading decides it, given its callers.
`domain/linked-renames.ts` holds `decideGroups` (a union-find over link ends, with path halving
and union by size), `callerRefusal`, `withKeptAt` and the kept findings. It is in `domain/`,
not `application/` as planned, because the readers that decide are domain readers. The places:

- shell texts (`shell-policy/caller-groups.ts`): the generator commands of a text are members,
  linked through the function they are in and the variable they run as their program, so a kept
  `npx $GEN "$@"` keeps the value of `GEN` and every other command that runs it (the program
  word refuses, and held-program-blocks.ts holds the value); the callers are the script's own
  calls, its aliases, its `set --`, and the outside sites of `ScriptCallerSites`;
- package scripts (json-command-migration.ts): a call in the manifest (`scriptCallRefusals`) or
  a site of another file keeps the script's string as written, with its step;
- make `$(call NAME,…)` (`make-call-groups.ts`): a call that passes an old flag keeps the lines
  that set `NAME`; the call gets the step;
- images and just calls (image-run-callers.ts, just-run-callers.ts): a run or a just call is not
  tied to one Dockerfile or justfile, so one that passes old flags keeps the `ENTRYPOINT` and
  `CMD` of every generator Dockerfile, and the lines that paste a value of every generator
  justfile (`keptBodies` of the project target). The limit, named: one such caller keeps them
  all.

The accounting's calls of a renamed callable (`call-flag-accounting.ts`: Markdown code, a
Tiltfile, a `.txt`) stay open edges: those texts are read only for the accounting, so their
calls are possible breaks, renamed with a step, as the acceptance table says
(`s-implicit-npm-caller-md`). Real corpus against stage (c2a): 0 failures, 0 lost renames, no
step added or removed. The tests that expected a rename with a step at a caller that passes
`-it` (four shell bodies, an alias, `$(call run,-it)`, a Compose `sh -c` entrypoint whose
command passes `-it`, `npm run gen -- -it $X`) now expect the kept name: each was a mix.

*As built, stage (e): the readers of a value.* A value that names the generator is renamed only
together with every reader. Two readers refuse, each a proven or possible break of the value
itself, so each keeps the value with a step at both ends:

- a command that runs the variable and keeps old flags after it (the `variable-not-only-
  generator` step with flags: `$C a.yaml -it` where C is written to `GITHUB_ENV` in another
  step, `$(GEN) a.yaml -it` after an include whose order make's locale decides): the value's
  `old-name-in-command` step names it (`calledWith`), and the reader's step names the value
  (`keptAt`). Before, the value was renamed and the reader kept `-it`: the new generator got
  the old flag;
- a program that gets the value in its environment and that the tool does not read: an export
  (`export`, `declare -x`, `typeset -x`, `set -a`), a set before or after the program
  (`G=… bash child.sh`, `env G=…`, `cross-env G=…`), a line written to an environment file
  (`GITHUB_ENV`; a GitLab dotenv value already gives its reader's step), and a later program
  that is not a shell builtin, a safe program, or a command the policy read as the generator.
  The value's step names it (`readBy`), and the program gets a `value-reader` step. For make,
  an exported variable (`export N`, `.EXPORT_ALL_VARIABLES:`) and a recipe program the same
  way; a sub-make is not one, since the tool reads the Makefile it runs with the call's values.

*Why an open reader keeps and an open caller renames.* A caller passes words that may hold an
old flag: the generator's name is still right, and the step says which words to check. A reader
gets the very value the tool renames: renamed alone, the value breaks or mixes its unseen use
(a `node` script that runs it with `-it`, a check of the old name). So an unseen reader is a
refusal, an unseen caller is an `OpenEdge`.

A value that sets another (`D=$C`, a written `D=$C`) links the two, so a reader of D holds C;
the links go through `decideGroups`, so a cycle is one group (`gh-env-cycle`). A `.mk` file read
on its own (no Makefile the tool reads includes it: another project's include, `MAKEFILES=…`,
`make -f` from outside) keeps a renamed value that no line of it uses, with a step: its readers
are all unseen (`mk26-makefiles-env`). `shell-policy/value-readers.ts` reads the shell readers
for scripts, YAML files and Dockerfiles through `heldProgramBlocks`, which replaces its own
export rule for package-script runs (`exportedToScripts`, `scriptRunSets`: deleted);
`make-value-readers.ts` reads the make readers after `makeCallGroups`.

What a value is, exactly: a set that only one program gets (`env GEN=… make`, `G=… bash x.sh`)
is not the shell's variable, so a later `$GEN` of the shell does not link to it; only that
program reads it. A parameter expansion (`${C:+…}`, `${C#…}`) tests or changes C, so it passes on
no value of C; only `$C` and `${C}` link. A make value is all its assignments with the lines a
trailing `\` continues them on (a kept `export GEN ?= npx openapi-typescript \` keeps its
continued `--redoc` too), and a recipe line's `G=…` is shell text, not a make assignment. The
reader's `keptAt` names the kept word, not the first assignment of the variable.

Known limits, as steps: readers in another file are linked only through what the readers of
that file see (a child script's `"$G"` is named by the value's step at the call, not by a step
of its own); two cases of round 26 keep a conservative step: `fr26-sourced-redef` and
`fr26-call-in-func-redefined` keep the generator's name with a caller step, though the call
that passes `-it` reaches the other definition. Reading which definition a call reaches at run
time is the call-frame analysis of `reach-call-frames.ts`, which reads functions of one text;
a definition in a sourced file and a redefinition after the call's function was defined are not
in its frames, so the tool keeps the name and says so (a lost rename with a step, never a mix).

What stays of the old flags, and why: `caller-arguments.ts` builds the `ClosedSet` from its
local `isOpen`; `function-callers.ts` reads the kinds of a `ClosedSet`; `isUncertain` of
`word-pieces.ts` and `decide.ts` is a brace word whose expansion the tool cannot know, not a set;
`isOpen` of `search-path.ts` is the `open` kind of a PATH change, and of `step-words.ts` a quote
state; `isSetOutsideChain` of `make-chains.ts` is a make value from the command line or the
environment, which gives the `outside-make-value` step; the `uncertain` lines of the make
readers are lines make may read in another way (an `eval`, an include order). Each meets the
contract (an edge or a step for every unseen part) in its own terms, so none was converted.

Real corpus against stage (c2b): 0 failures, 0 lost renames, no step added or removed. The tests
that expected a renamed value with a reader that kept old flags, or with an exported value and an
unread program after it, now expect the kept value: each was a mix.

*Round 27: closed is earned, the way a rename is.* The proof checked the words of each caller,
but a set was still called closed because no form the tool knows was found. The old high
findings of round 27 (`av-indirect-declare`, `cl27-xargs-caller`, `vr27-just-export`,
`vr27-just-set-export`, `vr27-docker-env`, `rb-just-param`, `ac27-require-resolve`) were each a
part of a set that the tool did not see and counted as absent. The rule now: a set is closed
only where every part of it was read; any part not read is an `OpenEdge`.

- *Callers.* Every mention of a body's path or name in the project's texts is a caller site
  (`segment-index.ts` finds the files, `script-run-flags.ts` reads each whole-name mention): the
  same index the accounting reads, not a second scanner. A site whose program appends words it
  reads from its input (`xargs`, `parallel`, `find -exec … +`) gives `open-words`: the words it
  writes are not all the script gets. A just call gives its recipe arguments as caller words
  (`just types -it`), as it gives its `name=value` overrides, so a recipe line that pastes
  `{{ flags }}` is held by the same group rule.
- *Writers.* A write whose variable name the run computes (`declare "$N=-it"`, `export "$N=…"`,
  `local`, `printf -v "$N"`, `read "$N"`, an `eval` of run-time text) is an open write: a
  `source` event of `variable-events.ts`, which ends what is known of every name read after it.
- *Readers.* A value that names the generator and leaves its file through an environment
  (`export N :=` and `set export` of a justfile, a Dockerfile's `ENV` and `ARG`, a YAML `env:` or
  `environment:` of GitHub Actions, Taskfile or Compose) has as readers all texts of the project
  that use its name without setting it. One place decides this for all formats
  (`exported-value-readers.ts`); each format only says which values it exports
  (`exported-values.ts`). A use is any whole-word occurrence (`value-uses.ts`), so a form the
  tool has no model of (`process.env.G`, `os.environ['G']`, `%G%`, `$env:G`) still counts. With
  a reader the value is kept, its step names the reader, and the reader gets a `value-reader`
  step. Shell and make exports keep their rule of stage (e): any program of their own text that
  the tool does not read is a reader. A dotenv line is data the tool does not rename, so it
  needs no reader.
- *A path to the generator's program in a source file* (`require.resolve("openapi-typescript/
  bin/cli.js")` in a spawn's arguments) runs the generator with the words after it, so its
  rename goes through the proof (`cli-path-arguments.ts`): string literals that hold an old flag
  keep the path with a step (`cli-path-kept`); a name, a spread or a path kept in a variable
  gives open words, so the path is renamed with a step (`cli-path-open-words`).

The property test (`closed-sets.test.ts`) runs every exporting format against readers in forms
the tool has no model of, and every appending caller, and asserts that none leaves the set
closed. Real corpus against stage (e): 0 lost renames, 3 added caller steps (just calls with
computed recipe arguments).

#### Acceptance cases

The review's inputs (`rounds/design-review/probe-cases.mjs` of the kit) become test cases of the
stage that answers them. "Step" means the old name and its flags are kept
with a step; "renamed" means the rename stays as today.

| Case | Today | After | Stage |
|---|---|---|---|
| `s-cmd-percent`, `s-npm-percent`, `t-percent-both`, `s-jinja`, `s-azure-runtime`, `s-at-placeholder`, `s-under-placeholder`, `s-buildkite`, `s-buildkite-string`, `s-helm-list` | renamed, silent | step: a free word of role none | c |
| `s-flags-before-spec` (shell, workflow, make, two files), `t-flags-first-cmdline`, `t-flags-first-braced`, `t-value-opt-then-flags` | renamed, silent | step: the open word is not the spec | c |
| `s-entrypoint` | renamed, silent | renamed, with the step for callers it cannot see | c |
| `t-bg-set-group`, `t-bg-set`, `t-bg-unset` | renamed, silent | step: `$F` is `-it` | d |
| `s-implicit-npm-caller-md`, `-tilt`, `-txt`, `t-caller-npm-visible-plus-jenkins`, `t-make-from-jenkins` | renamed, silent | renamed, with a step at the call that passes `-it` | b |
| `t-pkg-early-return` | step at `scripts.a` only | and an `old-name-left` step at `scripts.b` | b |
| `s-js-spawn-args` | silent | `old-name-left` step in `gen.mjs` | b |
| `s-api-options-elsewhere` | callbacks step only | and a step at `immutableTypes`, `supportArrayLength` in `options.ts` | b |
| `f-second-spec-var` | renamed | step (a cost of the rule, above) | c |
| `t-guarded-set`, `t-multi-word-value`, `t-unquoted-eq`, `t-spec-value-has-flag`, `t-flags-first-known`, `s-circleci-param`, `s-circleci-param-block`, `s-pwsh-splat`, `s-jinja-var-yaml-list`, `s-erb`, `s-azure-macro`, `s-make-goal-flags`, `s-no-caller-all`, `s-no-caller-all-only`, `t-caller-tilt-script`, `t-caller-tilt-function-default`, `f-cd-and-flag`, `f-stderr-var`, `f-export-unknown-child` | step | the same step | all |
| `s-flags-only` (the named risk), `f-output-eq-var`, `-env`, `-pwd`, `-make`, `-gha`, `f-auth-eq`, `f-spec-env`, `f-spec-loop`, `f-glob`, `f-npm-plain`, `f-cd-and`, `f-export-unrelated-child`, `f-guarded-def`, `f-redirect`, `t-h-is-value-option`, `s-no-caller-numbered` | renamed | renamed (lost-rename guards) | all |
| `f-txt-prose`, `f-txt-deps` | no step | no step | b |

The round 26 findings fall out as follows: `fr26-false-and`, `fr26-true-or`,
`fr26-background-group` (d); `fr26-sourced-redef`, `fr26-call-in-func-redefined` (d, false steps
removed); `hm-values-flag`, `bk-env-flag`, the zx template with `${flags}` (c, and b for the
mention); `bz-sh-binary` (c: `unread-site`); `sh26-export-child`, `mk26-makefiles-env`, GitLab
dotenv and `tee -a "$GITHUB_ENV"` (e, with b for the mention left); CMake, systemd,
supervisord and `find -exec cat | bash` files, zx `console.log`, noxfile `print`, Buildkite
`label`, `mk26-sub-make-var` (b); the just `mod`/`import` caller line, `cl-two-callers`,
`jm-positional`, `cl-three-mixed` (c: a Closed set of sites, each with its line and words).

#### Inventory: who answers the four questions today

Q1 "is it unknown", Q2 "does it run on every path", Q3 "who calls", Q4 "who reads". The table
names 176 modules of 61331af2 that answer one of them on their own (counted with
gate/tmp/count-inventory.mjs). "Moves" means the module keeps its reading but returns the new
type, or feeds the new module, in that stage.

| Modules | Q | Today | Stage, or why it stays |
|---|---|---|---|
| shell-policy/unknown-flag-words.ts (`WHOLE_VARIABLE_RE`, `unseenValue`, `UnseenValue`) | 1 | deny-list of variable spellings | c: shrinks to the old flags of known texts; the argv rule replaces the deny-list |
| shell-policy/glued-flag-words.ts, glued-flags.ts, glued-pieces.ts, brace-flags.ts, word-pieces.ts (`{kind:"open"}` pieces, `isUncertain`) | 1 | open pieces of a word | c: `FlagPiece` becomes `WordPiece`; the automata answer the one field question |
| shell-policy/atomic-renames.ts (`isBlocking`, `isOnlyBlocking`) | 1 | a blocker finding keeps the name | c: the proof's `flagEdits`; the module keeps the grouping of an invocation's findings |
| shell-policy/decision-findings.ts, literal-edits.ts | 1 | builds `command-renamed`; guards each edit | c: decision-findings.ts builds the change with its proof; literal-edits.ts stays the guard |
| shell-policy/open-names.ts (IFS, `declare -n`) | 1 | values the run splits or redirects | c: gives `open` pieces with `split` and `reference` |
| variable-programs.ts (`generator-or-other`, run-decided definitions) | 1, 4 | which program a variable runs | c: a program variable is known only when every definition runs the generator; the reader stays |
| shell-policy/held-program-blocks.ts | 4 | keeps a value's rename when its use is blocked, set before a script run, or exported | c: same-file holds become links of a group; e: the export rule goes to the export link |
| windows-shells.ts, step-shells.ts | 1 | which shell reads a CI script (cmd, PowerShell, python) | stay: they choose the reader; `%F%` and `@f` are steps by the argv rule, with no syntax table |
| argument-findings.ts (`blockerValue`), migration-findings.ts (`UnseenValue`) | 1 | the reason in a step | c: the reason is a `RenameRefusal` |
| file-variables.ts (`isOpen`, `isSetOutside`, `isAlwaysSet`, `isOpenHoleAt`), shell-variables.ts, script-variables.ts, filled-words.ts, yaml-scripts.ts, matrix-holes.ts | 1, 4 | the variable contract, re-derived in several places | c: `FileVariables` gives `WordPiece`s; the flags go |
| reached-variables.ts, just-file-variables.ts (`SHELL_VARIABLE_RE` twice), derived-readings.ts and gitlab-matrix.ts (`VARIABLE_RE`), make-programs.ts (`VARIABLE_REFERENCE_RE`), file-command-texts.ts (`MAKE_VARIABLE_RE`) | 1 | regex spellings of a variable | c: the lexer's parts; a regex that only finds a value for the reader stays |
| shell-value-definitions.ts, dockerfile-stage-variables.ts, dockerfile-name-chains.ts (`isOpen`, `isKnownChain`, `isAfterOutside`), dockerfile-image-env.ts | 1, 2, 4 | open values of shell and Dockerfile chains | c: they give `WordPiece`s; the chain walks stay |
| make-chains.ts (`MakeSegment`, `isOpenChain`, `isSetOutsideChain`), make-values.ts (`addUncertain`), make-variables.ts, make-value-history.ts, make-superseded-values.ts | 1, 2 | open make values, `?=`, environment, `+=` | c: a segment maps to a piece; the value history stays (make semantics) |
| make-line-types.ts and make-scripts/uncertain-scripts.ts (`UncertainCause`), application/uncertain-make-notes.ts | 1, 2 | branches that disagree | stays: a reading that disagrees is already a step with its own message |
| make-unread-calls.ts, make-includes.ts, make-include-words.ts, make-include-values.ts, make-include-order.ts, make-wildcards.ts, make-include-cycles.ts, make-remade-files.ts, make-scripts/included-config.ts | 1, 4 | unread includes and calls, wildcard order | e: the make set is a `ClosedSet<path>` (`makefile-set`, with `MAKEFILES`); the readers stay |
| application/called-makefiles.ts, makefile-read-context.ts (`ReadContext.unknown`), make-step-calls.ts and make-call-names.ts (`MakeCall unknown`), make-command-line-overrides.ts, make-command-line-callers.ts | 1, 3, 4 | which Makefiles a call reads and what it sets | c: calls as a `ClosedSet`; e: command-line values as links |
| shell-parser/shell-parser.ts, shell-ast.ts | 2 | `&` read as `;` | d: `AndOrList.isBackground` |
| shell-invocations/command-scopes.ts, reading-scopes.ts, found-invocations.ts and invocation-finder.ts (`isOnEveryPath`, `isConditional`, `isGuarded`) | 2 | the scope of each command | d: a background list is a subshell; the function scope keeps its guard |
| shell-policy/function-redefinitions.ts | 2 | a later body replaces an earlier one | d: only an unguarded top definition; calls in bodies through reach-call-frames.ts |
| shell-policy/variable-reach.ts, end-layers.ts, function-effects.ts | 2 | treat an unnamed scope kind as an own shell or frame | d: exhaustive matches |
| shell-policy/reach-timelines.ts, reach-witnesses.ts, reach-call-frames.ts, variable-events.ts (`isSure`, `end`, `source`) | 2, 3 | which sets reach a use | stay: they are the one answer to "on every path"; d reuses the call frames |
| shell-policy/positional-sets.ts, folder-timeline.ts, shell-state-changes.ts, search-path.ts, value-classes.ts (`PATH_OPEN`), direnv-path.ts, held-path-uses.ts | 1, 2 | `set --`, `cd`, `exec`, PATH changes on every path | stay: they use `isOnEveryPath`, which d makes right for `&` |
| shell-policy/sourced-returns.ts, sourced-functions.ts, layered-effect.ts, layer-owners.ts, prior-names.ts, shell-effects.ts, sourced-scripts.ts, source-paths.ts, source-targets.ts, sourced-cycles.ts, effect-hashes.ts, function-tables.ts | 2, 4 | what a sourced layer leaves, maybe conditionally | stay; d: a definition in a sourced layer counts at its source command |
| shell-parser/nested-syntax.ts (`Unread`), command-effects.ts, state-builtins.ts, input-assignments.ts, unread-readings.ts, unread-lines.ts | 1 | text not parsed, values only the run knows | stays: `Unread` is already a node and a step |
| shell-invocations/env-file-writes.ts, env-file-readings.ts, written-texts.ts, producer-texts.ts (`"unread"`), github-env-ops.ts (`EnvOp open`, `ANY_NAME`), github-step-shells.ts, github-env-scripts.ts, ci-step-files.ts (`ActionRead unknown`), github-step-outputs.ts | 1, 4 | what reaches an env file and the later steps | e: an env file is a `ClosedSet` of readers; an unread write is the `env-file` edge |
| shell-invocations/reading-flow.ts, data-sinks.ts (`ConsumerKind unknown`), data-destinations.ts, data-texts.ts, data-flow.ts, script-effects.ts | 1, 4 | where piped data goes and who runs it | e: a consumer is a reader; `unknown` is an open edge |
| shell-policy/caller-arguments.ts and shell-callers.ts (`UNKNOWN_CALLERS`, `outsideSteps`), script-function-callers.ts, function-callers.ts and function-caller-events.ts (`CallValue open`), script-call-targets.ts, script-run-flags.ts, file-runs.ts, variable-calls.ts | 1, 3 | callers of a body and the words they pass | c: `ClosedSet<CallerSite>`; `UNKNOWN_CALLERS` becomes `no-visible-caller` |
| application/sourced-caller-graph.ts (`CallerNode.isKnown`), sourced-function-callers.ts, script-run-callers.ts, segment-index.ts, manifest-script-callers.ts, project-command-index.ts, image-run-callers.ts, just-run-callers.ts, yaml-callers-reach.ts, naming-sourcers.ts, sourcer-expansions.ts, sourced-levels.ts, zero-folders.ts | 3, 4 | the project's callers and sourcers | c: links of `linked-renames.ts`; a site whose words are not read is `unread-site`; an exec ENTRYPOINT is `no-visible-caller` |
| package-scripts.ts, package-script-sites.ts, package-script-calls.ts, passed-on-calls.ts, manager-invocations.ts, cli-option-reader.ts, runner-placeholders.ts, just-command-line-values.ts | 1, 3 | package-manager and runner calls | c: callers as links (Closed and empty with no site); the CLI tables stay (data) |
| container-run-calls.ts, unknown-containers.ts, yaml-container-keys.ts, yaml-entrypoints.ts (`ContainerUnknown`), compose-services.ts, compose-extended-images.ts, compose-interpolation.ts, compose-env-files.ts, compose-image-arguments.ts, compose-includes.ts | 1, 3, 4 | containers whose program or values another file sets | c: an image's runs are links; the Compose model and its interpolation stay (values and word boundaries) |
| workflow-matrix.ts, gitlab-matrix.ts, job-matrices.ts, matrix-witnesses.ts, input-defaults.ts, yaml-parameters.ts, yaml-scoped-variables.ts, yaml-environment-entries.ts, yaml-environments.ts, yaml-value-variables.ts, yaml-generator-variables.ts, yaml-includes.ts, gitlab-include-patterns.ts, yaml-callers.ts | 1, 4 | matrix, inputs and CI variable maps | stay: they supply values and word boundaries; c: they give `values` pieces |
| dotenv-entries.ts, dotenv-migration.ts, application/dotenv-kinds.ts, ignored-sources.ts, application/yaml-file-reach.ts, ci-step-file-reads.ts, direnv-start-paths.ts, unlisted-reads.ts, ports.ts | 1, 4 | data files and their unseen readers | e: readers as `ClosedSet`; an unreadable file is `unread-source` |
| application/left-old-names.ts, non-run-files.ts, command-places.ts, shell-policy/decide.ts (`OLD_NAME`) | 1 | the late net for old names | b: `mention-accounting.ts`; the place rules stay as its line rules |
| application/flag-step-messages.ts (`UNKNOWN_CALLERS_NOTE`) | 3 | message text | c: one sentence per `OpenEdge` |

#### Risks, and what would prove the design wrong

- *Flood.* If real projects gain steps where the rename was right faster than readers can give
  proofs, fail closed costs more than it saves. Measured on the real corpus per stage; the design
  is wrong if a stage loses renames that were provably right and no general rule (a table row, a
  value reader) restores them.
- *The option table.* `GENERATOR_OPTIONS` must list every option of openapi-typescript 6 and 7;
  a missing one is a lost rename in every project that uses it. It is data, checked against the
  published CLI help of both majors, and the real corpus shows the misses.
- *Open option values* stay renamed (third review); an unquoted one set outside may split. This is
  the one accepted hole of the argv rule, named so that a probe can test it.
- *Readers that hide openness.* A piece is only as good as the reader that gives it; a reader
  that returns a value it did not prove (an unread include read as empty) moves the fail-open
  point inside it. `WordPiece` has an `open` kind with a reason, so a reader must say so.
- *The call scan in docs* may step on a command a document shows as wrong on purpose; only code
  spans with a call of a renamed name and an old flag are read, and the real corpus counts them.
- *Proven wrong if* a rename cannot be proven without a branch for one tool's name, or the group
  decision needs an order that a cycle breaks; either means the questions are not separable as
  designed.

**Alternatives rejected.** More deny-list rows (the cause of the findings). A dialect registry as
the safety rule (a deny-list of syntaxes; `s-buildkite-string` shows that the field question is
only as right as the dialect that answers it). The field question alone for free words (it proves
`"$$F"`). A `guarded` or `background` scope kind (the three scope tests would read it as an own
shell: a silent mix). A `reachOf` engine (it would repeat `isOnEveryPath` and the reach
timelines). A rewrite of the parsers (they already give the parts and the AST the design needs).
An allow-list of file kinds for the accounting (the same deny-list turned around). Making every
unread file a step, or every package script with no visible caller (a flood that hides the real
steps).

#### Regression: the empty pipeline (real corpus, 2026-12-25)

*What broke.* 61331af2 threw "Cannot destructure property 'command' of 'piped'" on 243 of the
696 real projects (35 %), and the throw ended the whole run, so those projects got no report at
all. rc.16 did not throw there.

*Code cause.* The parser reads a lone `time`, `time -p` or `!` before a list operator or the
end as a pipeline with no command. `Pipeline.commands` was `readonly Command[]`, so nothing in
the type said it could be empty, and the readers of written text in a pipeline took a command by
index behind a cast (`commands[at] as PipedCommand` in written-texts.ts). For an empty pipeline
that index was -1 and the cast hid the `undefined` from the compiler. `sharedPipelines` had the
same hole: it put the span of an empty pipeline at offset 0.

*Fix.* The type now carries the case. `Pipeline.commands` is a non-empty tuple
(`PipelineCommands`), and an and-or list holds a `ListedPipeline`: a `Pipeline` or an
`EmptyPipeline` (`commands: readonly []`). A reader that wants commands must narrow with
`hasCommands` first, and the compiler rejects any reader that does not. The finder skips an
empty pipeline (it runs nothing). The list of piped commands the written-text readers get is
non-empty too (`PipedCommands`), so `reaching` takes its producer without a cast. A text with an
empty pipeline among its shared pipelines is not shared: the empty pipeline has no span.

*Test gap.* The grammar fuzz and the round cases always put a command after `time` and `!`. No
case had a text made only of keywords and operators, and the corpus gate ran only on our own
cases.

*Class guard.* test/application/keyword-texts.test.ts parses every pair of about fifty short
keyword and operator texts (`!`, `time`, `time -p`, `coproc`, `{`, `;;`, `&&`, `if`, …), and runs
each text through every reader of shell text: alone, before and after a generator command, in a
substitution, and after a pipe. A throw fails it. The test fails on 61331af2 in all nine readers.
Every later commit also gates on "0 thrown on corpora/real/".

#### Regression: a run path read as prose (round 27)

*What broke.* `node ./node_modules/.bin/openapi-typescript \` in a Nix string (real case:
romank-foxcale/control-center `templates/workflow.nix:32`) and `node_modules/.bin/openapi-typescript
schema` got no step. rc.16 gave one for each.

*Code cause.* The prose rule of the accounting (command-places.ts, prose-words.ts) reads a name
at the start of a value followed only by plain words as a sentence. A package path counted only
as a value start, so the plain words after it made the line prose. The `\` that continues a
command on the next line was a plain word, so the arguments on the next line were never seen.

*Test gap.* The prose cases had sentences after a bare name, and commands with an option on the
same line; none had a run path with plain words after it, nor a continued line.

*Class guard.* A name run by a path into `node_modules` or a `bin` folder (`.bin/`, `bin/`, both
separators) is a command whatever follows, and a word that starts with `\` is an argument, never
a word of a sentence. test/application/prose-mention-accounting.test.ts runs each command form
(run path, Windows run path, package file run by node, continued line) with plain words after it
and asserts a step, beside a sentence that stays prose.

*A name in the middle of a line* (`if exist a.yaml openapi-typescript a.yaml -o x.ts`, `cmd /c
openapi-typescript …`, `'time openapi-typescript …'`, `& $npm.Source openapi-typescript $url -o
$out`) is a command only when both hold (mid-line-command.ts): the first word after it can be the
spec or an option (a path or URL, a file name, an expansion, or a word that starts with `-`; a
version number is none), and an option of GENERATOR_OPTIONS follows in the same command. A
first try that took any argument-like word after the name added 31 false steps on the real
corpus (version numbers, `${code}` in messages, "in …/package.json", "from openapi.json", the `*`
of an escaped comment, a regular expression); with both conditions it adds none. Each name reads
only the words up to the next name, so a line costs its length. *Known limit:* a mid-line
command with no option at all (`if exist a.yaml openapi-typescript a.yaml`) gets no step. No
exception by file or by name is made for it.

#### Call graph, stage 1: shell callers through one graph

Design: docs/architecture/migrate-call-graph.md. The shell callers of a generator (scripts run by
path, functions in the file and in the files that source it, `sh -c` scripts) are now read as one
graph of bodies and calls with word positions, walked once per project over strongly connected
components. `script-run-callers.ts`, `script-function-callers.ts`, `callerSitesIn` and the walks
of `shell-callers.ts` are deleted. The manifest, just, YAML and make callers keep their own code
until stages 2 to 4.

*Changes against main, each one checked with bash 5* (rounds/call-graph cases; the acceptance
cases in test/support/call-graph-cases.ts):

- A forward in the generator's file reaching a caller in another file with an old flag
  (`g() { f "$@"; }` with `g -it` in main.sh, also through a cycle `g`/`h` and through
  `"${@:2}"` with `g x -it`): main renamed the generator and left `-it` (a mixed run); now the
  name is kept with a step at the line that writes `-it`. (Round 29 items 2 and 4, p3.)
- A forward chain of scripts (`ci.sh` runs `b.sh -it`, `b.sh` and `a.sh` forward): main also
  gave "callers the tool cannot see" steps at `a.sh` and `b.sh`, which have callers; now only the
  step at `ci.sh:1` is given. (Round 29 item 6 and its control.)
- Positions: `"$2"` with `f -it x.ts`, `shift` before `"$@"` with `f -it --enum`, and `"${@:2}"`
  with `g -it --enum` do not give `-it` to the generator. Main kept the name with steps, or, in
  the generator's own file, renamed the `-it` that never reaches it; now the name is renamed and
  `-it` is left alone. (p3.)
- A position past an unproven piece (an unquoted `$X`, `"${arr[@]}"`, a glob, a brace word, a
  forward) or past the cap of slots per body (16, below) is not exact: its old flags keep the
  name and are
  never edited (`f $X -it` read as `$1` and as `$2`; a body past the cap whose `-it` goes to
  another command).
- An `sh -c` script word is a body of its own whose calls are the words after `$0`: a forward in
  `xargs bash -c 'gen "$@"' _` gets the `open-words` step there, as on main, and never follows the
  file's callers.
- `rename-at-sites` needs every site in the generator's own file; a site in another file keeps
  the name with steps, as main did.
- Quoted text on a line no reader models is read by the lexer: `local('bash gen.sh -it')` is a
  call with `-it`; a quoted part whose unquoted `$@` splits its words names the flag instead of an
  `unread-site` step. A line that names a shell function and does not run it gives nothing.
- A top-level forward (`"$@"` in a file with no caller) gives the `no-visible-caller` edge at
  that call, instead of `open-words`.

*Gate.* 696 real repositories against main 5e83e879: 0 differences (0 renames lost or gained, 0
steps added or removed; 990 steps, 8 of them caller-arguments). The mix check: 4,971 runs, 4
mixed rows, the two known leftovers that main also gives (`vr27-compose-env`, `ie-make-export`,
each in two case files). The growth cases pass, the new "generators at the end of one shared
chain of forwards" included, which main fails. Branch coverage: `src/application` 91.5%,
`src/domain` 90.9%.

*Third review of stage 1.* The rule is: a word of a generator command or of a call that is not
proven literal is a slot or open; there is no third outcome. Words are read once
(`call-graph/word-reading.ts`), with the forms of a parameter named once
(`shell-lexer/parameter-forms.ts`); a test fails on any other regular expression that reads a
positional parameter. Changes on top of the first stage 1 commit, each one checked with bash 5:

- A copy of a parameter is read as the parameter: `local s="$1"; shift; gen "$s" "$@"`,
  `o="${2:-}"`, `${1-d}`, `args="$@"`, `args=("$@")` with `"${args[@]}"`, `for x in "$@"` and
  bare `for x`, through `local`, `declare`, `readonly` and `export`. Where more than one set
  reaches the use, or a set cannot be ordered against it (a branch, a loop, another function,
  `read`, `mapfile`, `printf -v`, `eval`), the word is open. Main read the copy as a literal and
  renamed the generator with `-it` left (a mixed run).
- `${N:…}` is a slice, not `$N`; a `shift` or `set` in a subshell or in an `sh -c` text moves
  only that frame; a word in nested `sh -c` texts reads the innermost one; a `$( )` in a function
  reads that function's parameters (main read the script's).
- A `from 1` slot is filled by every piece wherever it stands (`f $EXTRA "${@:2}"`), and the cap
  is by position: past position 16 (`MAX_POSITION`) a slot reads `from 1` and is not exact,
  whatever the order of the questions. The cap bounds the work only (at most 64 states per body)
  and no real script meets it; a cap of 4 cost renames (`gen "$1" … "$5"`, `"${10}"`).
- A text line is read whole: its own runs and those of each quoted part are joined; a part
  continued after its quote (`'bash gen.sh '"$X"`), a comment, or an unclosed part is an
  `unread-site` step. A comment or the first quoted part no longer decides the line.
- Aliases (`alias h='g x'`), sourced files with words (`. "$L" -it`) and fed scripts
  (`cat gen.sh | bash -s -- -it`) are calls with a forward `from 1`. A source without words
  passes the caller's words.
- Make's `$@`, `$*` and `$<` and a glued make argument (`$(1).yaml`) are not parameters of the
  shell body. A first build of this review read them as `"$@"` and gave 11 wrong steps in four
  real repositories; a test now holds both forms.

*Known limits.* A symlink made at run time (`ln -s gen.sh g; ./g -it`) is not followed. A glob
that matches nothing under `nullglob` (`g nomatch* -it`) is read as one word. An npm script run
by hand with `--` (`npm run gen -- -it`) is a stage 2 case. A position read both as `"$@"` and
`$@` at one site gives one step, where main gave two. Dockerfile `RUN` continuations, Jenkins
`'''` texts, YAML `|` blocks and multiline `tasks.json` arguments are acceptance cases of stages 3
and 4 (expected failures now).

*Gate of the third review.* 696 real repositories against main: 0 crashes, 0 renames lost or
gained; 34 `caller-arguments` steps added in 12 repositories. The fourth review found that none
of them was needed (below).

*Fourth review of stage 1: flag places.* A word the tool does not see needs a step only where
an old flag could get through it. One predicate says where (`call-graph/flag-places.ts`; design,
"Flag places"), and parameters, their copies, the open words of seen callers, text lines and the
argv rule's open free words all ask it. A step needs all three: the word reaches a place where
the generator takes a flag (not the spec, not the value of `-o` or another option that takes
one); its literal start may begin an old flag spelling; and the command is known to run the
generator (a literal, or a variable one of whose values in the file names it; `"$PROTOC"` or
`$(MAKE)` from the run is renamed nowhere). A literal old flag a seen caller writes keeps its
treatment wherever it stands: `f -it a.yaml` still renames `-it`.

- The review asked that a `/` or a file extension in the word rule a flag out. That rule is not
  sound: with a caller's `--redoc=conf`, `"$1/redocly.yaml"` gives the generator
  `--redoc=conf/redocly.yaml`, and any option may be written `--name=value`. Only a literal
  start that begins no old flag rules a flag out (`"specs/$1.yaml"`); an acceptance case holds
  the `--redoc=` shape.
- A variable word is read by every value that reaches it; a value set outside the file may be
  anything.
- A package script's appended words reach a flag place only past the spec it lacks and the value of
  its last option: `npm run gen -- "$1"` into a script that takes the spec there gives no step.
- Markdown and other documents are read through their code only: code spans, fenced lines and
  `$` prompts. Prose is no caller through a backtick.
- The cap is 16 positions (`MAX_POSITION`, above). It bounds the work only, and the growth
  cases stay linear.

*Gate.* 696 real repositories against main: 0 crashes, 0 renames lost or gained. 8
`caller-arguments` steps of main go: in five repositories the word is the spec (`"$1"` and
`"$API_URL/openapi.json"` given to a script that reads it as the spec), and in three the program
is known only at run time (`$$($(STACK) cmd $(1))`, `${PSQL:-docker run …}`,
`${APP_COMPOSER:-composer}`, `$(COMPOSE_SERVICE) run`). 1 step is added:

- Clawdi-AI/clawdi `scripts/check-deploy-generated-api.sh:79`, `if ! "$script_dir/generate-deploy-api.sh" "$raw_spec" "$expected_path"; then`.
  `expected_path` is `"$tempdir/deploy.generated.ts"`, and `tempdir` is
  `"$(mktemp -d "${TMPDIR:-/tmp}/…")"`, from the run. The word reaches the generator as the
  value of `-o` (`generate-deploy-api.sh:23`). But `openapi-typescript.sh` passes it through
  `args=("$@")` with `args[0]=…` written in a branch and then `"${args[@]}"`, and the tool
  keeps no word places through an array with element writes. So its place is unknown, and its
  first part is a run-time value, which may start with `--redoc=`. Main was silent here only
  because it did not follow copies. Keeping places through such an array would make the step
  go; it is a known limit, not noise of the predicate.

Against rc.16 the counts are main's with these changes. The random check (eight sets of 120 to
150 generated projects, bash 5, before and after `migrate --write`) counts steps that no
possible old flag needs next to mixed runs: main 27, this commit 17. Two steps are new against
main, and both are needed: a script that passes unquoted `$@` on to the generator, whose own
callers are unseen, and a function that nothing in its file calls, in a file that may be
sourced. Mixed runs with no step: main 6, this commit 0. Mixed runs with a step: main 86, this
commit 59. In those the tool cannot tie an old flag to one edit: the case writes a new flag
before migration already, or the old flag reaches the generator through words the shell
computes (`${1+"$@"}`, `"${@: -1}"`, a function defined twice, an `sh -c` with its words). One
word site then serves both old and other words, so no rename fits every run, and the name is
kept with a step. The growth cases pass with linear work; the package-script walk now reads the
passers once (it read them twice, and the growth case of many scripts grew 1.4 times).

*Fifth review of stage 1: host strings, copies, growth.*

- A quoted part of a text line was read as raw text, not as the value of its host-language
  string. `execSync("bash gen.sh \"-it\"")`, `os.system(…)`, a Jenkinsfile `sh "…"`, a JSON
  value and a single-quoted string with `\'` gave `gen.sh` no `-it`, so the rename was mixed
  with no step. One decoder now reads each literal (`host-string-literals.ts`): `\"`, `\'` and
  `\\` are decoded; any other escape (`\x2d`, `\u002d`, `\n`, `\$`) and a Ruby `#{…}` make the
  part open, so it is `unread-site` and never read raw; a tripled quote (Python `'''`, Groovy
  `"""`) reads to the same three. Stages 2 to 4 use the same decoder.
- A comment line that holds a run was a caller. In shell scripts, Python, Ruby, Perl and YAML
  a `#` line is now no caller, in the graph and in the exit check.
- N lines of `v="$1"; shift` grew as N²: each copy counted the shifts before it again, each
  command asked again whether the file sets `IFS`, and each word was matched against every
  copied name. The shifts of a frame are now counted once with running totals and looked up
  by binary search, the `IFS` answer is kept per file, and a word looks its parameters up by
  name. The case is a growth case; N = 1000 to 4000 now takes 0.9 s to 2.4 s (10.6 s before).
- `s="$1"; gen "$s"` with a seen caller `g x -it` gave the argv rule's step ("`$s` may hold
  old flags") before the graph read the copy. The exact copy reading now answers first, so the
  copy is decided as `"$1"` is, in a function and at the top level. A copy whose array gets an
  element write (`args[1]=-it`) is open, not exact.
- A word after a literal `--` is no flag place. An `sh -c` script with all its words written in
  a project file is a seen call, not one from callers the tool cannot see.
- The random check found a silent mixed run: `g() { shift 2; for x; do gen "$x"; done; }` with a
  caller `g -it`. Given one word, bash fails `shift 2` and drops none, so the loop reads `-it`.
  The graph counted `shift 2` as a sure drop of two words since stage 1 (`f() { shift 2; gen
  "$1"; }; f -it` was renamed silently too); the argv rule hid it for the copy until the copy
  reading answered first. The test gap: the sure-shift unit cases asserted `shift 2` drops 2,
  and no case gave a caller fewer words than the count. Now only `shift` and `shift 1` are sure
  (`positional-sets.ts`); a larger count leaves the place open. The unit case and an
  acceptance case hold it.

*Fifth review: known limits.*

- yargs-parser does not take a following word that starts with `-` as the value of a string
  option, so in `-o "$1"` a caller's `--immutable-types` is a flag, not the value of `-o`. A
  step for every `-o "$1"` would be noise on almost every project, so the value place of an
  option still rules an unseen word out. A literal old flag that a seen caller writes at a
  value place still counts (acceptance case "a seen old flag at the value of an option").
- Implicit string joining over two lines (`os.system("bash gen.sh "` then `"-it")`) is read
  line by line, so the second part is no word of the run.
- A YAML doubled quote (`'it''s'`) and a literal glued to another one are read as continued
  parts, so they are `unread-site` and get a step; they are not decoded.
- An array with element writes keeps no word places (the Clawdi step of the fourth review
  stays).

*Gate.* 696 real repositories against main: 0 crashes, 0 renames lost or gained, the same 8
steps removed and 1 added as in the fourth review, and no difference to the fourth review's
commit. The random check (the same eight sets): mixed runs with no step, main 6, this commit 0;
mixed runs with a step, main 86, this commit 46; steps no possible old flag needs, main 27,
this commit 9. The mixed-rename check of all 4,938 written cases gives the same 32 rows as
main. Branch coverage of the package is 91.4%.

*Sixth review of stage 1: one reading of writes.*

- A copy or a literal counted as exact although a write the tool did not read changed it:
  `read -r 'a[0]'`, `: "${a[1]:=-it}"`, `declare 'a[1]=-it'`, `local 'a[1]=-it'`,
  `declare 'v=-it'`, `export "v=-it"`, `trap 'v=-it' DEBUG`, `alias go='v=-it'`, a function
  run through a variable (`f=put; $f`), a builtin a function replaces (`local() { :; }`). The
  code cause: each reader had its own partial list of writing commands (an element-write
  pattern in `parameter-copies.ts`, set and source helpers in `variable-events.ts`), and none
  read quoted names, words that write as they expand, traps, aliases or replaced builtins. The
  test gap: the cases wrote only plain `NAME=value` and unquoted element writes. Now one total
  function, `commandWrites`, maps a command to its writes or to any name, and the three
  readers ask it ("One reading of writes" in `docs/architecture/migrate-call-graph.md`). The
  class guard: 28 acceptance cases (`command-write-cases.ts`) that fail on the commit before,
  unit cases of each module, and a write style of the random generator that puts each form
  between a copy and its use.
- `shift` and `set` that a function, the function keyword, an eval of written text, `enable -n`
  or an alias takes over still counted as the builtin (`positional-sets.ts`). The same rule of
  replaced builtins now answers them (`positional-changers.ts`): a function call is no change
  of the caller's parameters, anything else is a change the tool does not read. Package script
  calls ask that rule too, in place of their own list of functions.
- 8,000 files of 20 call lines, and one file of 150,000 lines, overflowed the stack:
  `list.push(...items)` passes every item as an argument (`caller-pass.ts`, and about 150 more
  places). Lists now grow by `appendAll` (`domain/list-append.ts`); a test of the source
  forbids the spread form, and a unit case appends 500,000 items.
- The corpus gate found two precision losses of this change, both fixed in the design. A
  program the run names beside functions that write nothing (`"$CODEGEN" …` next to
  `die() { …; exit 1; }`) was read as any write; it is now a maybe call of each function of
  the text. A command's own unknown write was placed at its start, so its own words and the
  PATH that finds its program read it; it is now placed after its words. The guards are the
  two control cases at the end of `command-write-cases.ts` and a unit case.
- One corpus difference stays, and is right: a word passed to a function of a sourced file the
  tool does not find (`check "openapi-typescript pinned" …` after `. tests/p0/lib.sh` behind a
  `cd`) was renamed; that file may change PATH, and the earlier build did not see the source
  from the function's arguments, which the shell-aware sources of this review now do.

*Sixth review: known limits.*

- A program the run names whose value comes from outside the text may be a writing builtin
  (`CMD=read` in the environment): it is read as a maybe call of the text's functions, not as
  any write. An external program cannot write the shell, and a value outside the text is
  unknown to every reader; only a literal value in the text that starts with a writing builtin
  makes it any write.
- The call graph reads `shift` and `set` without the files a text sources, so after any source
  a `shift` in a function body is a change it does not read: a step, never a wrong rename. The
  acceptance case "a shift in a function body after a source of a file the tool reads" is
  marked for stage 2, where the graph gets the sourced functions.
- A sure `shift 2` where every seen call gives at least two proven words needs each caller's
  word count at the shift, which `positional-sets.ts` does not have; it stays open.

*Gate.* 696 real repositories against the fifth review's commit: 0 crashes, 0 renames gained,
the one rename above lost with a step. The random check: the eight sets of the fifth review
give no mixed run without a step (main 6), and fewer mixed runs with a step and fewer unneeded
steps than the fifth review, but for two steps of the source-and-`shift` limit above; five new
sets of the write style give mixed runs with no step: main 44, this commit 0. The 8,000-file
and 150,000-line projects run.

*Seventh review of stage 1: every builtin of bash 5, attributes, one summary of calls.*

- The oracle had a hole. The random runner put stubs first in PATH but no `bash`, so a nested
  `bash gen.sh` ran `/bin/bash` 3.2: name references, `${ …; }` and other bash 5 forms were
  judged by the wrong shell, and the sixth review's random numbers missed them. The runner
  now links `bash` among its stubs. In the package's tests, `makeArguments` (`gnu-make.ts`)
  and the caller-arguments runs had the same hole; both now link `bash` and `sh` to `BASH5`
  (`linkShells`). The other oracles already put their own `bash` in a PATH of their own.
- A delta review read the builtins of bash 5 one by one and found writes the one reading
  missed. The code cause was one: `commandWrites` read a list of builtins it knew, and every
  other builtin counted as writing nothing. Now `builtin-writes.ts` has one entry for each
  builtin of `compgen -b` of bash 5.3, `nothing` stated on purpose where it writes none; a unit
  test asks the oracle bash for its builtins and fails on one with no entry. The entries this
  review adds: `mapfile -C` and `readarray -C` run their callback (a maybe call of that
  function, else any name); `compgen -V` sets its array and `-F`, `-C` run code; `fc` runs
  history again (but `fc -l`); `jobs -x` runs its command; `cd`, `pushd`, `popd` and `dirs`
  set `PWD`, `OLDPWD`, `DIRSTACK`. A quoted operand `declare "v+=x"` (also `export`, `local`,
  `readonly`) was read as the name `v+`; it is now `v`.
- Attributes change what a later write gives, and no reader knew them. `variable-attributes.ts`
  reads `declare`, `local` and `typeset` with `-n`, `-l`, `-u`, `-c` and `-i` over the whole
  text, and `attributed-writes.ts` applies them to every command's writes: a write through a
  name reference writes its target where the declaration gives a literal one, any name where
  the run computes it (`local -n r=$1`) or a later set names it; a set of a cased name gives
  no value the tool reads (`typeset -l v; v="$1"` with `-IT`); a set of an integer name is
  arithmetic, any name unless its value is a plain number. The old rule that only ended the
  sets of a reference (`referenceSetEnds`) is gone; the program reader of variables asks the
  same attributes.
- `select` writes REPLY, the line it reads, beside its name: the loop gives both, and a copy
  in REPLY is open. `${ …; }` and `${| …; }` run their commands in the current shell; the tool
  does not read them there, so a word with one may write any name.
- Memory: N functions and N calls through a variable gave N lists of N calls, and N = 4000
  ended in a V8 abort with no report. A call that may run any function is now one event, and
  one summary of what all bodies do, read once, stands for it as a sourced file's effect does:
  a use reads only its own name of it, and the calls of any function share one list of
  offsets. 4000 and 8000 functions take 2 s and 4 s in the same memory. Two growth cases guard
  the shape, at the top of the script and inside the bodies.
- The class guard: 23 acceptance cases and 3 controls (`builtin-write-cases.ts`), unit cases
  of each module, the table test, and the write style of the random generator with each new
  form.

*Seventh review: gate.* 696 real repositories against the sixth review's commit: no
difference at all. The random check with the fixed oracle: the thirteen earlier sets and four
new ones give no mixed run without a step (main 79); the two new sets of the write style with
the forms of this review give main 19 of them, this commit 0.

#### Call graph, stage 2: package.json scripts and just recipes as bodies

Design: docs/architecture/migrate-call-graph.md, "Stage 2 as designed" and "Stage 2 as built".
The scripts of a package.json and the recipes of a justfile are bodies of the one graph. A
generator in them is decided by the same code as in a shell script, and a call through them is
followed to its own callers by position and by name. The two separate walks, the appended-word
probes and the paste-only keep rule of just are deleted.

*Changes, each held by an acceptance case* (`runner-call-cases.ts`,
`manifest-generator-cases.ts`, `just-generator-cases.ts`, `command-write-cases.ts`):

- `f() { npm run gen -- "$1"; }` with `f -it`, a script that passes its words to a script, and a
  recipe that passes them to an npm script: the step is at the line that writes `-it`.
- A recipe that reads `"$@"` under `set positional-arguments`, an exported variable, a default
  or a dependency's argument was renamed with the old flag left (a mixed run with no step). It
  now keeps the name with a step at the call.
- A call of one recipe no longer keeps the generator of another recipe. A call of a recipe that
  no justfile defines gives no step.
- `shift 2` is answered by each call: `f -it y.ts` gives the generator nothing and it is
  renamed; `f -it` keeps its word, as bash does, and keeps the name.
- A `shift` in a function after `. ./lib.sh` is the builtin where the tool reads the file and
  the file does not take it over. This ends the two known limits of the sixth review of stage 1.

*Decision: a just call never edits its flags.* The tool finds the justfile as just does, but a
folder is not always known, and one recipe may have many callers. A step at the call needs no
proof. The cost is a kept name where a rename would be right.

*Decision: a just module is one text.* The files that imports join are read as one text with a
map back to each file, as just reads them. The other option, a list of settings, variables and
aliases that cross an import, had to be known by every reader, and each reader forgot some of them.
A consequence is that `*.just` files are migrated: the generator in a variable of an import and the
old flag in the root file are one change.

*Decision: appended words carry the rules of their runners.* npm, pnpm, yarn 1, yarn 4, bun and
`node --run` each treat `--` in their own way, checked with the real programs. The rules are data in
the slot, and the caller that writes the words applies them.

*Decision: shift counts are part of the slot.* The other option, a proof that every caller gives
enough words, makes one short call decide for all. With the counts in the slot each call answers
for itself, at the cost of more states per body. The counts are bounded (three, with a sum of 16)
and are never joined across a call.

*Found on the way.*

- The corpus showed two needless steps once `*.just` files were read. The cause was older: a
  program run by a path the tool cannot name counted as a shell that may run any file. Removing
  that alone lost the step of a pnpm key, `openapi-typescript>typescript: "6"`
  (lukemundy/cdr-lab, web/pnpm-workspace.yaml:29): the selector rule read only double-quoted
  keys, and the wrong count had hidden it. The rule now reads plain and single-quoted YAML keys
  and a name after `>`.
- The first build of the sourced shift renamed silently after a file with `alias shift=:` or
  `enable -n shift`, as the reading of a sourced file told only its functions. Such a file is now
  code the tool does not read, for variables as well.
- The setting `positional-arguments` was searched in the whole justfile once per recipe (N²).
  The growth cases of just recipes hold it.
- The manager calls of a text were indexed again for every script the text runs (N² for a root
  script that runs N packages). Two growth cases that existed failed on it, but the first parts of
  the stage ran only the growth cases of their own subject, and in the full run the two cases
  looked like time limits. The index now lives as long as the graph (`SiteCalls`). A growth case
  that stops at the time limit is run alone and counted before it is called slow.

*Review of stage 2.* Real programs (just 1.60, yarn 1.22 and 4.19, npm, pnpm, bun) replaced the
models of the first checks and showed four classes of silent mixed runs: a `shift` that may not
run was read as no shift; a setting, a variable or an alias across an import, and a recipe of a
module, were not seen; and `--` that an outer runner passes on was read by an inner npm. They also
showed renames lost to callers that pass no old flag, and steps for the justfile of another
folder. A fifth class came up on the way: the words that a shell puts into the double quotes of
`bash -c "… $1"` or `eval "… $*"` were not seen. The cases are in `unsure-shift-cases.ts`,
`appended-word-cases.ts`, `partial-caller-cases.ts`, `just-module-cases.ts`,
`second-shell-cases.ts` and `word-form-cases.ts`.

*A test is one command.* The corpus showed a step at a wrapper whose callers were all in its file.
The parser took `[[ $v =~ ^v([0-9]+)$ ]]` for a syntax error, so it read nothing after it: a call
`f -it` below such a line was lost, and the function's generator was renamed silently (in rc.18
too). `[[ … ]]` is now read to its `]]` as one command, checked against `bash -n`.

*Second review of stage 2.* It found two silent mixed runs that the first answers had made:

- The question whether a value may hold a flag looked at the start of the value, but the shell
  splits an unquoted one (`ARGS="b.yaml -it"; npm run gen -- $ARGS`). It is now asked for each field
  where the word is split, and for the whole value where it is quoted (`hidden-flags.ts`).
- The word after an option was read as the value of the option although a wrapper may take the
  option for itself (`[ "$1" = -o ] && shift`). It is a value only where both words are proven to
  arrive next to each other.

Four older silences of the same kind went with them (`word-runner-cases.ts`,
`workspace-call-cases.ts`, `bun-script-cases.ts`, `own-run-cases.ts`): a function or a program that
runs a command among its words, a script that bun changes before it runs it, a file that runs
itself, and N calls that each name one of N packages, which were read as N calls of every package
(400 packages gave 160,400 steps).

*Decision: a command among the words of another is a call that is never sure.* The other option, a
body whose program is a slot, needs a state for each command that reaches it. The words are
written where the caller stands, so they are read there; the body is asked only whether it runs
its words. The cost is a step where a program takes such words as data.

*Guard.* `runner-fuzz.test.ts` makes random projects of package.json scripts, shell files and just
recipes (with imports) that call each other, and wrappers (variables with several words, options a
file takes for itself, functions that run their words, files that run themselves), runs them with
the real npm and just before and after the migration, and fails on a mixed run with no step or on
any other change of the words. The oracles job builds the pinned just for it.

*Known limits.* A call in a folder the tool does not know counts for every justfile that has the
recipe: a step, never a silent rename. A flag that a recipe glues from two parts (`-{{a}}`) is
not seen.

*Gate.* 696 real repositories against stage 1: no difference at all. A new random set of 800
shell projects in bash 5, before and after `migrate --write`, gives no mixed run without a step, no
foreign edit and no crash. Against stage 1 it loses no correct rename: the two projects that rename
less gave the new name an old flag before (a `shift` in a sourced function). Three projects get
one step more: one step at the generator became a step at each line that writes `-it`. Some of those
flags never reach the generator, as `shift 2` drops them; the tool does not prove it, because the
words come through an open word (`${1+"$@"}`) or a forward with a word after it (`g "$@" --enum`).
The name was kept there before too. The random projects hold no package.json script and no just recipe; those
rest on the acceptance cases and the real repositories. Branch coverage is 91.3%.

#### Call graph, stage 3: callers in files of other languages

Design: docs/architecture/migrate-call-graph.md, "Stage 3 as designed" and "Stage 3 as built".

*Context.* A CI step, a task table or a program could pass an old flag to a script whose generator was
renamed, with no step. The command index read only CI, Compose and Task files, and the check at the
exit skipped every file that some reader had read.

*Decision.*

- One reader turns YAML, JSON, TOML and program files into shell texts, and the command index and the
  graph read the same texts. One decoder reads string literals.
- A text is run or shown. Only a run text keeps a name; a shown one gets a step.
- The check at the exit skips no file that may run its text, read by another reader or not. It takes
  the bodies from the graph.
- A call with an old flag is settled only by a record: a reader saw this call, at its place in the
  file, reach the body with that flag, or it is proven to run something else. Without a record it gets
  a step ("The answer record").
- One rule stands for all commands whose program is not known: an old flag after the name of a
  body is a step. Held commands and rare just forms are not modelled.
- Workflow inputs and Taskfile variables get no slots: a generator that reads one keeps its step, and
  no real repository passes an old flag there.

*Cost.* +2,200 / -438 lines against an estimate of +1,560 / -420 with a part that was not built. Leaving
out forms of a command would have kept silent mixed runs, the worst defect.

The answer record, added after the review, took +650 net lines more.

*Found by the gate.* The tool ended a just header at the line break, so a flag or a dependency on
the next line was lost. A first fix for one form made another one silent; the rule of just about where
a line ends is now one function.

*Found by the review.* The check first took "the index read this line" for an answer. So a call in
another folder, a flag under a condition, a command in a container and a second call on the same line
were silent. The record replaces that rule. It is kept by the span of the command, since a record by line
let one call answer for another. The alternative, a longer list of exceptions to the old rule, would
have left every form that nobody listed silent. A call whose folder has no such script is open for the
same reason: the folder was guessed wrong, and no list of the ways to change one is complete.

*Gate.* 696 real repositories against stage 2: no lost rename and one new step, a needless one.
Growth is linear for thirteen new shapes. Branch coverage is 91.5%. The silent forms that are left are
listed in "Left after stage 3".

#### Two readers of a host file

A file of another language is read by two readers, a named exception to "one reader". The reader of
the call graph asks "could this be a call?" and must miss nothing. The reader of the edits asks "is this
exactly a command?" and must never be wrong. They share the string decoders and the word builder
(`host-words.ts`). A new language needs the exact reader only for edits. The alternative, one reader with a
mark for sure and unsure texts, was rejected: each rule for a guess would then stand beside a rule for
an edit. The risk is a command that only the exact reader sees, whose old flag would be silent; a test
holds the two together. In the 696 real repositories the graph finds all 369 commands of the exact readers.

Three rules decide where the edits stop, and each prefers a kept name with a step to a wrong edit:

- a lookup (`which`, `Get-Command`, `shutil.which`) is renamed with a run beside it, and only where its
  result is proven to be just tested. A result that is run may get old flags that no reader sees, so a
  use that no reader knows counts as a run: each place of the variable's name in the text must be a test;
- a value of the program is one word only where that is likely by its form, and a joined one only where it is
  proven that the function makes a path. A value that may be several words may hold an old flag, and so
  may a value that is the only word after the generator. A few commands with one plain value
  (`npx openapi-typescript ${spec}`) keep the name for it;
- tasks of mise, poe and pixi are no bodies of the call graph: the net gives a step to a call with an old
  flag. Bodies would also rename that flag, for about 220 lines more.

`test/application/host-fuzz.test.ts` holds the first two against node, python and pwsh: with only the new
generator installed, each block of a random program runs it with the same words, or has a step.

#### Configs of tools (amendment, 2026-12-30)

The twenty-fourth review made a bare package name in a data file safe, to end the noise of license
lists, reports and lockfiles. That also hid the names a tool acts on. Biome's `noRestrictedImports`
that bans `openapi-fetch` was an error before the migration and passes after it, and an
`ignoreDependencies` entry of knip names a package that is gone. Nothing tells the user.

So the config of a tool that names an old package gets one step (`config-names-package`,
`tool-config-names.ts`) with its lines. The file is not edited: a ban may be meant for the old
package for good, and only the project knows. The names of all four packages count here, not the
generator's alone, since no command is meant.

*Which files.* No list of tools: it would be out of date at once, and the tool would be silent about the
rest. A structured data file is the config of a tool by what it says itself:

- it names its schema (`$schema`, also in the comment of the YAML language server), and that is
  not a draft of JSON Schema, which makes the file a schema itself;
- or it has a config's name (`.<tool>rc`, `.<tool>rc.json`, `<tool>.config.toml`);
- or it has the name of a package that a manifest at or above it declares (`biome.json` and
  `@biomejs/biome`).

In the 696 real repositories 57 of 71 `biome.json`, 20 of 21 `knip.json`, 38 of 41 `renovate.json` and
70 of 74 `.oxlintrc.json` name their schema; no license list or dependency report does. In a manifest the
rule is turned around: each field that no package manager, Node or TypeScript defines is a tool's
(`manifest-tool-fields.ts`), so `knip` and `eslintConfig` count and `keywords` does not.

*Which names.* A name that is a value, a key or a part of a pattern (`^openapi-fetch$`,
`openapi-fetch/**`, `node_modules/openapi-fetch`). A name in a sentence, in a comment, in the name of
another package or in a path of the project's own is none. A line that another step covers gets no
second one, and files whose names the migration renames itself (manifests, catalogs, import maps,
TypeScript, Jest and Dependabot configs) are left to their readers.

*Known limits.* A config with none of the three marks (`renovate.json` without a schema, a tool run
by `npx` alone) stays silent, as before. A config written in JavaScript is a source file: a string that
equals the name has a step there already.

#### Manifests above the project (amendment, 2026-12-30)

*What broke.* With `--root` of one package of a workspace, the scripts and imports of the package
got the new names while the manifest of the workspace root kept `openapi-typescript`. Nothing
installed the new package, and the report was silent.

*Decision.* When the changed files use an original package that no manifest of the project
declares, the port `readAbove` gives the manifests and Deno configs in the folders above the
project, up to the root of its git repository. The project gets one `outer-manifest-declares` step
for each that declares the package (outer-declarations.ts). They are read like files outside the
listing, and never written: a run changes only the folder it was given. Without a git repository
nothing above is read, since no boundary says where the project ends.

#### A step answers for the words it names (amendment, 2026-12-30)

*What broke.* The accounting took a line with any step as answered. A new step about a word read as a
schema (`extra-schema`) stood on the first line of a CI step, and hid the old flag two lines below it
that had a step before. `removed-option` did the same on its own line.

*Decision.* A step answers for the old names and the old flags that it names, and for nothing else on
its lines (`step-answers.ts`). Every kind of step has its rule there, and the table is typed by the
kinds, so a new kind does not compile without one. A step at a kept name answers for the flags it
lists; one at a pinned `openapi-fetch` does not answer for `openapi-typescript`. Only the steps about
a text or a value that the tool did not read (`script-not-shell`, `options-not-inspected`, a file it
could not read) answer for any word there.

A step also covers less of a YAML file: a line of a literal block (`run: |`) is a command of its own, so
a step there no longer covers the other commands of the block. It still covers the rest of the item
around the block, such as the name of the CI step, and elsewhere in the file a step covers the whole item
around its line, since readers name a container or a CI step by one line of it.

#### Credentials in what the tool prints (amendment, 2026-12-31)

A step quotes the project, and a quoted URL may hold a login (`https://user:password@host/a.yaml`).
Hiding it was left to each step that thought of it, and the word that blocks a rename (`blockedBy`)
did not. The findings now quote the project as written, and the three ways out (the report, the log, the
message of a run that failed) hide the part before the `@` in everything they write
(url-secrets.ts), so a new kind of step cannot forget it.

They hide the query of a URL as well, as the generator does (ADR-033): a signature or a key stands
there, and no name tells which part is one. The end of the user info follows the generator's rule too. It
is the last `@` before the path where the authority parses as a host; where it does not
(`https://user:pa/ss@host`, a port that is no number), the `/` belongs to the password, and all up to the
last `@` before the query is hidden. *Residual risk:* `https://user:12/ss@host` parses as a host with a
port and a path, so it is shown. The README says so.

#### Flags that the new generator refuses (amendment, 2026-12-31)

openapi-typescript 7 took any value of any flag. openapi-typesafe checks them, and stops at `--enum=1`,
`--no-output`, `-ct redocly.yaml`, an empty `-o` and a `--check` with nothing to compare. Such a run was
renamed without a word. It gets a `refused-flag` step now, next to the steps for removed options and
for schemas too many (new-generator-steps.ts), so it is given for a renamed and for a kept run. What each
flag takes stands in the one table of generator-options.ts. The tool runs without the generator package,
so `refused-flags.test.ts` passes every flag of the generator with every form of a value through the
generator's own reader of the command line, and the two must agree. *Residual risk:* a flag at the
end of the command with no value has no step, since a caller may add the value; `--check` has none
where a word may hold flags that the tool does not see.

#### What applies or is needed after the move (amendment, 2026-12-31)

Two steps are about files that name no old package. A Redocly config with settings under
`x-openapi-ts` other than `output` changes the types once openapi-typesafe reads it, so it gets one
step where some file of the project moves the generator (api-setting-steps.ts); without that condition
a project that already uses openapi-typesafe would get it at each run. A manifest that installs the
generator gets one for a `typescript` or `engines.node` range with no version that fits
(older-toolchain.ts). Only the ranges of that manifest are read: a lockfile, `.nvmrc`, a catalog or the
`setup-node` of a CI job would each need a reader of its own.

#### Words of a step in a host file (amendment, 2026-12-30)

A reader of another language puts a stand-in where the language fills a word (host-words.ts). Steps
that took their word from the text the policy reads showed it (`${__host_value}`). Every kind of
step that names a word of a command now carries the word's span, and `step-words.ts` is the one place
that puts the Source's text into it. `host-step-words.test.ts` runs all host languages against the
commands that give a step and allows no stand-in in a step or its message.

#### Programs that the tool keeps (amendment, 2026-12-30)

A pinned version (`npx openapi-typescript@7`, `npx -p`), a file of the old package and the generator
at another path are changed by hand. Their words were not read, so an old flag or a word that the new
generator takes for a schema came to light only after that change. They are now read by the same rule as
those of a renamed run (`keptRun`, proven-rename.ts): the step of the program lists the old flags, and
a removed option or a schema too many has its own step.

This needs the right program word. `pnpm --package=x@7 dlx y` names a package before its subcommand, and
the reader of launchers took that package for the program; it now reads the options that stand before a
subcommand, with the packages they name (`optionsBefore`, command-launchers.ts).

A launch that installs the package of its program (`npx -p openapi-typescript openapi-typescript …`)
changes both words or neither (pinned-launches.ts), each kept word with a step. So the package stays
where the program is kept (`$FLAGS` after it, a quoted command line that `pnpm -c dlx` gives a
shell), and the program stays where the package is pinned, also by a variable
(`P=openapi-typescript@7; npx -p $P …`). *Limit:* the two may differ, with a step at the word that
stays, where `npx -p <package> -c '<commands>'` runs the program inside a text of its own, and where a
variable holds a package with no version and the program is kept.

*Limit.* The words that a caller passes to a kept program (`"$@"`, `$1`) are not followed: the
summaries of the call graph hold old flags of runs that the tool renames, and no other word. So a
second schema or a value of an unknown option that a caller passes has no step at any run, and an
old flag that a caller passes to a pinned run has none.

#### How many schemas a word gives (amendment, 2026-12-30)

- *An option openapi-typesafe does not know is left out* before the argv is read (its CLI,
  `withoutUnknownFlags`), so the word after it goes to the option before it: `--enum --tsconfig false`
  is `--enum false` and gets no step. A group of short options is one option per letter.
- *A word with several known values* (the branches of a conditional in a Makefile) is read once for
  each value, through a set of states, up to 64.
- *A brace list* gives bash one word for each alternative (`{a,b}.yaml`), and the step names the one
  that is too many, not the list: "remove {a,b}.yaml" would remove the only schema.
- *A list the tool cannot count* gets a step that says so where it most likely is more than one file: an
  unquoted `*` or `{1..3}`, `$(wildcard …*…)` as a word of its own (not `$(firstword …)` of it), and
  `$^` in a rule with two prerequisites or more. `$^` with one prerequisite is one file (make runs each
  `::` rule of a target apart, so their prerequisites do not add up), and so are `?` and `[…]`, which
  mostly are a query or a folder of a router. Any other open word (`$SPEC`) is read as one word,
  without a step.

#### Repeated steps and recorded output (amendment, 2026-12-30)

*One line for one advice.* Steps of a file that differ in nothing but their line are one line of the
report, with all their lines (repeated-steps.ts); the real corpus had 116 such lines more than it
needs, 12 of them for one Go test. The accounting and the log keep a step for each line.

*Recorded output.* A `.log` file is a non-run file: it quotes commands that ran. It is read all the
same where a shell of the project names it or it has a shebang, and it keeps its steps where a command
of the project gives it to another program that runs its text: the file option of make, a container
engine, Compose, just or task, and the input or the arguments of `xargs` and `parallel`
(recorded-output-runs.ts). *Residual risk:* a `.log` file with no shebang gets no step when it is run
by something outside the project, by a program that this list does not name, by its own path
(`chmod +x x.log && ./x.log`), through a variable (`F=x.log; sh "$F"`, `make -f "$f"`), or by a loop that
reads it (`while read … done < x.log`). A `.txt` file keeps its steps,
since command lists have that name too.

### Build or reuse

Both parsers are written in the package (about 1,200 to 1,600 lines for the shell, about 1,500
for make on top of the kept modules). Checked on npm on 2026-11-29:

| Option | Decision |
|---|---|
| unbash 6.0.5 (ISC, no dependencies, linear, reads `case` in `$(` right) | a devDependency only, pinned exactly, as a differential oracle of command and word boundaries. Not a runtime dependency: no holes (make and CI references), a stack overflow at about 500 nested `"$(`, six releases of major version 6 since October 2026, one maintainer. ADR-003 would need a runtime review it does not pass yet. |
| sh-syntax | rejected: a 4.4 MB WASM build |
| tree-sitter-bash, web-tree-sitter | rejected: native or WASM runtime, a CST, no holes |
| mvdan-sh | rejected: deprecated |
| bash-parser | rejected: last release in 2022 |
| bash-ast | rejected: too new to judge |
| make parsers on npm | rejected: unmaintained |

### What becomes impossible by construction

- **A mask in a step.** No text is masked; a step is `Source.slice(span)`.
- **A span repair that misses a form.** Spans are Source offsets from the start; derived
  texts carry a SourceMap; there is nothing to repair.
- **Square time from an unclosed opener.** Every close is found by one pass with one stack;
  pass 2 never scans for a close; each nested script is read once.
- **A `case` pattern closing `$(`.** The structure scan reads patterns.
- **Two decisions for one word.** One policy reads one part tree.
- **Copied rules drifting.** The word grammar, the bracket matching and "names an old
  package" each live in one module.
- **Silence on deep or unread text.** The depth cap gives an `Unread` node and a step.
- **Equal texts colliding.** Findings are keyed by span, not by text.

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| Strangler refactor behind the API, before 1.0 (chosen) | regression classes closed by construction; the old code is the oracle until each switch | 9 to 12 rounds of work and review |
| More fix rounds on the current readers | no new code | each round found new regressions in the newest code; the causes stay |
| unbash at runtime | a complete bash parser for free | no holes; a new runtime dependency with one maintainer and a young major version |
| Refactor after 1.0 | 1.0 sooner | 1.0 would ship the known classes of silent misses and square time |

## Consequences

- Until step 5, two readers lived side by side; each step deleted the old code that no later
  reader used, and shared old code went with its last reader. After step 5 one reader is left.
- Until step 5, the fuzz cases that the old readers got wrong were known misses, each keyed to
  the generator command or noise line that showed it and with the step that removed it, and the
  square growth cases were expected failures with their step. Step 5 emptied both and deleted
  them: a broken property or a square case now always fails.

## Review trigger

A step's shadow diff is not equal to the list of intended differences; unbash becomes a
candidate for a runtime dependency (holes or a stable major version); bash or GNU make release
a version that changes how a pinned case is read.
