# Migration tool: how files are read

Status: decided on 2026-11-29, built on the branch `refactor/migrate-parser`
(steps 0 to 5 done, and the fail-closed stages (a) to (e) of ADR-048).
Applies to `packages/openapi-typesafe-migrate`. Every change to how this package reads files
must follow this document. A change that breaks a rule here needs an ADR.

Related decisions:
[ADR-048](../../adr/048-migrate-reads-files-through-one-lexer-parser-and-policy.md) (this
redesign and its gates), [ADR-015](../../adr/015-migration-tool-parser.md) (what the tool reads
and changes), [ADR-003](../../adr/003-dependency-policy.md) (dependencies),
[ADR-034](../../adr/034-what-semver-covers-in-1x.md) (what 1.x promises; the tool's message
texts and its `--log` format are not part of it).

Related design: [migrate-call-graph.md](migrate-call-graph.md) (proposed: one call graph for
"which places run this body, and with which words").

## Why the design changes

The tool renames the old packages and the `openapi-typescript` command in shell scripts,
package.json scripts, Makefiles, justfiles, Dockerfiles, CI files, compose files and other files.
If a change is not safe, it lists a manual step that names the word as written in the file.

This document covers commands: every place where a file runs, or names, the old command or a
package binary. Dependency names in manifests and catalogs, and imports in source files, keep
their structured edits through the JSON, YAML and TypeScript parsers behind ports; they do not
go through the lexer below.

Eight review rounds found new problems, and the later rounds kept finding regressions in the code
that the previous round had added. The cause was the design, not single bugs:

- **No syntax tree.** Make, just, YAML and eval text were turned into text of the same length:
  references became masks or blanks. Words were then decided by string rules on that masked text.
- **About 16 scanners.** Each one decided on its own where quotes, brackets and words end. There
  were 9 bracket matchers, 13 places that rewrote text into text of the same length, and 4
  functions that repaired spans afterwards.
- **Copies of one rule.** "This word names an old package" was written 4 times. One word went
  through two decision paths that read it in different forms.

Each regression class came straight from one of these choices:

| Regression class | Design cause |
|---|---|
| Masks shown in step text | Steps were cut from masked text; each rewrite needed its own span repair |
| Glued forms missed (`"$BIN"openapi-typescript`, `$(X)openapi-typescript`) | Words had no parts, so glue was guessed with string searches |
| Quadratic time on unclosed `${`, `$((`, `A=(` | No index of matching closes; each opener scanned to the end of the text |
| Readers giving different answers | Each reader had its own copy of the word rules |
| `.ONESHELL` recipes read line by line | No recipe node that could carry the mode |
| `case x in x)` closing a `$(` | Any `)` closed the innermost opener |

## The design

The tool reads files the way a compiler does. Each layer has one job, and the rules live in one
place.

```mermaid
flowchart TD
    F[File text: Source] --> FE{Front-end per format}
    FE -->|Makefile| MK[Make parser: AST]
    FE -->|justfile, Dockerfile, CI YAML, compose, package.json, scripts, ignored files| EX[Extract embedded shell]
    MK -->|recipes, line or whole mode; eval expanded with a SourceMap| ES[EmbeddedScript list]
    EX --> ES
    ES --> LX[Shell lexer: close index, then words as part trees]
    LX --> PS[Shell parser: POSIX subset AST]
    PS -->|text inside Subst, Backquote, sh -c, parsed once when needed| LX
    PS --> VI[InvocationFinder: one visitor]
    VI --> PO[Policy: decide word, role, variables]
    PO -->|Rename span| PA[Patches keyed by span]
    PO -->|Step kind, span| ST[Steps: Source.slice span]
    PO -->|Ignore| X[Nothing]
    PA --> AP[applyTextEdits, once]
```

### Model

```mermaid
classDiagram
    class Source {
      text
      path
    }
    class Span {
      start
      end
    }
    class SourceMap {
      toSource(offset) Span
      compose(other) SourceMap
    }
    class EmbeddedScript {
      text
      map: SourceMap
      dialect
      holes: Hole[]
      mode: line | whole
    }
    class Hole {
      kind: make ref, just, CI expression, compose variable
      span: Span
      value?
    }
    class Word {
      span: Span
      parts: Part[]
    }
    class Part {
      <<union>>
      Literal
      SingleQuoted
      DoubleQuoted
      Escape
      Param
      Subst
      Arith
      Backquote
      Hole
    }
    EmbeddedScript --> SourceMap
    EmbeddedScript --> Hole
    Part ..> Hole
    Word --> Part
    Word --> Span
    SourceMap --> Source
```

- **Source** is the file text. It is the only text that edits and steps are cut from.
- **Span** is always a pair of offsets into Source.
- **SourceMap** maps offsets of a derived text back to Source. Maps compose. Quote removal,
  `$$` unescaping, eval expansion and YAML de-indenting each build one.
- **EmbeddedScript** is shell text found inside another format, with its map, its holes and its
  mode: `line` for normal recipes, `whole` under `.ONESHELL` and in just recipes with a shell
  shebang. A just recipe with a shebang for another program, such as Python, is not shell text.
- **Hole** is a construct of the outer format inside the shell text, such as a make reference, a
  just `{{ }}`, a CI `${{ }}` or a compose variable. It is a part of a word, not a mask.

### Layers

1. **Shell lexer, linear by construction.** The first pass builds a close index with one
   quote-aware stack. For every `$(`, `${`, `$((`, backquote, quote and `A=(` it records the
   matching close, or "unclosed". The second pass emits words as part trees. No character is ever
   replaced.
2. **Shell parser.** A recursive-descent parser for a POSIX subset: lists, pipelines, simple
   commands, subshells, `{ }` groups, functions, `if`, `while`, `for`, `case` with parsed
   patterns, heredocs attached to their command, and arrays. Past a depth limit it returns an
   `Unread` node. The policy turns that into a step, never into silence. Nested scripts are parsed
   once, when first needed.
3. **Make parser.** It builds an AST of logical lines, assignments, rules with recipes,
   conditionals, `define`, `include` and `.ONESHELL`. Make text is a list of `Literal`,
   `DollarEscape`, `Ref` and `Call` parts. `$(eval …)` is expanded, then parsed again with a
   SourceMap. The existing value history, include closure, remade files and wildcard handling stay.
   An include cycle (a file included again while it is read, directly or through a glob) makes
   every variable that a file of the cycle assigns uncertain from that include on, for good: a
   use of it is a step, never a rename (ADR-048 item 6, `make-include-cycles.ts`).
4. **Front-ends.** One per format. A front-end only returns `EmbeddedScript[]`. The Dockerfile and
   compose exec forms return words that are already split. Ignored files go through the make
   front-end, lexer, InvocationFinder and policy alone, as a listed Makefile does, so they follow
   the same word rules as listed files (`ignored-makefiles.ts`, "Step 5 as built").
5. **InvocationFinder.** One visitor over the shell AST. It finds commands through the existing
   launcher and role tables.
6. **Policy.** One pure function, `decide(word, role, variables)`. It returns `Rename(span)`,
   `Step(kind, span)` or `Ignore`. An `Unread` node always gives a step. Glue rules are written
   on word parts, not on strings. This is the only place where rename and step rules live.
7. **Patches.** Edits are keyed by span; two edits that overlap become a step. They are applied
   once by `applyTextEdits`. A step's text is always `Source.slice(span)`.

### What becomes impossible by construction

- **A mask in step text.** No masked text exists, and steps are cut only from Source.
- **Readers that disagree.** All readers share one lexer, one parser and one policy.
- **Quadratic scans on openers.** Every close is found once, through the close index.
- **Silent misses past the depth limit.** A text that is not read becomes a step.
- **Span drift after a rewrite.** All derived text carries a SourceMap.

### Build or reuse

Both parsers are written in this repository. They are about 1,200 to 1,600 lines for shell, and
about 1,500 for make on top of the make modules that stay. The npm options did not fit (checked on
2026-11-29):

| Package | Why not as a runtime dependency |
|---|---|
| `unbash` | Young (v6 in nine months, one maintainer), stack overflow on 500 nested `"$(`, no holes. Used **only as a test oracle** (devDependency) |
| `sh-syntax` | 4.4 MB WASM, async: too heavy for a tool run with `npx` |
| `tree-sitter-bash` | Native addon |
| `web-tree-sitter` | 4.7 MB, async |
| `mvdan-sh` | Deprecated |
| `bash-parser` | No release since 2022 |
| Make parsers on npm | Not maintained |

A tool that reads every file of a repository should not depend on a young parser from one
maintainer (ADR-003).

## How the change is made without regressions

The new code grows next to the old code, behind the same public API: `migrateCommand`,
`migrateCommandLines`, `migrateMakefile`, `migrateJustfile`, `migrateDockerfile`,
`migrateYamlCommands`, the ignored-file reader and the CLI.

```mermaid
flowchart LR
    S0[0. ADR, fuzz grammar, oracles, decision dumps, growth cases] --> S1[1. Span, SourceMap, close index, lexer]
    S1 --> S2[2. Parser, visitor, policy for scripts and package.json]
    S2 --> S3[3. YAML, compose, Dockerfile, justfile]
    S3 --> S4[4. Make AST, .ONESHELL, eval]
    S4 --> S5[5. Ignored files; delete masks and heuristics]
```

Step 0 builds the tests and oracles that the other steps rely on. Step 1 builds the lexer in
shadow mode only: nothing in production calls it yet. Steps 2 to 5 each go through the same four
stages, so the first switch and the first deletion are in step 2:

1. The new path runs in **shadow mode** in the tests. Its output is compared with the old output,
   and every difference must be on the list in `test/support/intended-differences.ts`. Each entry
   on that list names the rule it follows and is keyed to the word or line it explains, never to
   a whole file. A rule that says the new output is the shell's is checked by an oracle (unbash
   for word boundaries, `bash -n` for an unclosed opener).
2. The production path switches to the new code.
3. The old code that no later reader uses is deleted in the same step; old code shared with the
   readers of later steps is deleted with the last of them.
4. An independent review round checks the step before the next one starts.

### Step 2 as built

**Status: done** (`REFACTOR_STEP_DONE = 2`, after 14 review rounds). Switched: `.sh` files,
husky hooks and the command strings of package.json, Deno, Nx, lint-staged and
simple-git-hooks read through the parser, the visitor and one policy. Deleted: the old
`migrateCommand` and `migrateCommandLines` path (both are now thin wrappers over
`scriptFindings`), the run scan of unread text, `topLevelWords` and the step 1 boundary shadow.
Kept by plan: decision paths A (`shellTextFindings` and the `programFindings` of
`command-migration.ts`) and B (`unmigratedWordFindings`) still serve the make, YAML, Compose,
Dockerfile and just readers and go with steps 3 and 4; the splitter `shellCommands`
(`placedCommands`, `SPLIT_COMMAND_READER`) goes in step 5 with the ignored-file reader. Every
open known regression, known miss and unverified gain belongs to step 3 or 4.

Shell scripts, husky hooks and the command strings of package.json, Deno, Nx, lint-staged and
simple-git-hooks configs (`migrateCommand`, `migrateCommandLines` in `script-migration.ts`) read
through the new path:

- `shell-parser/`: a recursive-descent parser for the POSIX subset above and the commands of
  bash that run commands: `select`, `time [-p]`, `coproc [name]` and `function f ( … )`. Bash
  runs nothing of a line with a syntax error, nor after it, so the rest of the text from that
  line is one `Unread` node; an opener that nothing closes is such an error, and so is nesting
  past `MAX_PARSE_DEPTH`. Bash parses `$(…)` and `<(…)` with their line, also inside quotes,
  `${…}` and `$((…))`, so a syntax error there stops that line (`nested-syntax.ts`, each
  substitution read once); a backquote's script and a here-document body are parsed only when
  they run. `NAME=(…)` stands only before the command name or after a declaration builtin.
  `parser-oracles.test.ts` checks the parser against `bash -n` (a syntax error exactly where
  bash rejects the text) and unbash (every word it finds) on the fuzz scripts.
- `shell-invocations/`: the InvocationFinder. It visits each simple command and every
  substitution that bash evaluates: in words, assignments, redirection targets, `case` words and
  patterns, `for` and `select` items, arithmetic (`$((…))`, `((…))`, `for ((…))`), the body of a
  parameter expansion (`${a[$(…)]}`, `${x#$(…)}`) and every unquoted here-document body, also
  of `cat`. It reads the scripts inside words once: a substitution's body (the same tokens), a
  backquote script, an unquoted here-document that a shell runs, the `-c` word of a shell, a
  quoted command line that is not the program word, an assignment that holds a command line,
  and the word of `${NAME:-word}`. The words of `eval` (also after `command` or `builtin`)
  are one script: bash joins them with single spaces after expansion and quote removal and
  parses the result again (`joinedWords`), so `eval eval …` repeats it at each layer, and a
  value that `eval "$x"` reads is decided where the assignment writes it. A script that a shell reads after this one expanded and
  unquoted it is a derived text (`expandedParts`) whose `holes` are the expansions of the shell
  outside: the inner lexer reads each as a Hole, also inside single quotes, since those quotes
  keep `$` literal only for the shell that takes them off. Past `MAX_SCRIPT_DEPTH` a script is
  unread.
- `shell-policy/`: `decide(word, role)` reads glue on word pieces (text and expansions after
  quote removal, a Hole an expansion too) and on their path segments, with one rule
  (`piecesNameOldPackage`) and never on masked text: an expansion glued to the name in the
  last path segment makes a program that is never renamed and gets a step, and so does a
  folder whose name is a package's with an expansion glued to it (`openapi-typescript$V/x`,
  ADR-015). A program word with blanks in it is a command line that another layer reads (a
  value that `eval` runs): each blank-separated piece of it is decided. A word that starts with
  a URL scheme (`https://`) is an address, not a path. Text after a syntax error is read again
  line by line (`unread-lines.ts`): each line that parses alone is decided as if bash ran it,
  and what the policy would rename gets a step, since bash runs none of it. What still does not
  parse, and text past the depth limit, is lexed without the parser: the lexer splits it at
  operators, the role tables find each command's program, and each word gets `decideUnread`,
  the same policy in that role, at any depth; a word with blanks is read again as a command
  line, as a quoted command line is. So such text gets a step where the same text would be
  renamed or reported, and prose and URLs get none. The expansions that fill the text of a
  script inside a word (`eval "$(cat <<EOF …)"`, `sh -c "$x"`) hold code the tool cannot read:
  each word in their own text that the policy decides gets a step, unless a command that is
  read decides it already. A here-document that a `cat` in such an expansion writes is read as
  the shell writes it, by the same rule as `cat <<EOF | sh` (`heredocScript`): an unquoted body
  loses the backslash of `\$`, a quoted one keeps it. Text that reaches a second shell is one
  sink and producer model. The sink (`second-shells.ts`, `written-texts.ts`): a pipe into a
  shell program that the role tables find (`sudo sh`, `env sh`, `bash -s`; not `sh -c` or
  `sh file`), past `cat` and `tee`, which pass input on; a substitution that eval, `sh -c`,
  `sh <<<` or `sh < <(…)` runs; and a variable that such a sink expands, through other
  variables (`y=$x; eval "$y"`), with `printf -v`. Backquotes are found where they stand. The
  producer (`producer-texts.ts`): `echo` with known options and no escape, `printf` whose
  format is plain text, `\n`, `\t` and word-aligned `%s`, and `cat <<EOF` are modelled: they
  write the values of their words after the first shell's quote removal, so a `$` that quotes
  kept literal is an expansion of the second shell, and that text is read as a script. Every
  other producer is `Unread`: escapes (`echo -e`, `%b`, `shopt -s xpg_echo`), a directive glued
  to a name, an unknown option or format, `/bin/echo`, a group or subshell, or a program the
  tool does not model. Its words, and glued pieces of them, that name an old package get a
  step (`written-findings.ts`); never silence. `source` or `.` of `/dev/stdin`, a shell
  that reads `/dev/stdin` as its file, and `. <(…)` or `sh <(…)` are sinks too; a filter
  between producer and sink (`sed`, `rev`, `tr`, `grep`, `head`) makes the text from the
  producer through the filter `Unread`. That is the precise layer. The safe fallback
  (`data-sinks.ts`, `data-destinations.ts`, `descriptors.ts`, `reading-flow.ts`,
  `data-texts.ts`, `data-flow.ts`) reads every
  other text that may run, as data: what `echo` or `printf` writes (modelled, else its words
  joined) or a here-document of `cat` or `tee` holds. Where it goes is read from the AST, in
  one pass back from the end of each pipe: a program the tool does not know (`xargs sh -c`,
  `foo`), a shell past a filter, a descriptor of its own (`>&3`) or `> >(…)` may run it now;
  a file (`> t.sh`, `tee t.sh`), the output of a function's body, or an array's values
  (`a=(…)`) are keys that may run later. A key runs when a later command runs it: a file as
  the script of `sh F`, `bash -o pipefail F`, `bash < F`, `. F`, `source F` or a program
  path (`./F`), a file that `cp F G` or `mv F G` copies when `G` runs, a function's output or a
  file that `cat F` gives on when that reader's output goes to a program that may run it or
  to another key that runs (`f | sh`, `cat a > b; sh b`, `eval "$(f)"`), an array when eval or
  `sh -c` expands it (`eval "${a[*]}"`). Keys are joined once the whole text is read, in one
  walk over the readers, so a file of docs that `git add` names and a `help()` function that
  writes to the terminal stay quiet. The substitutions that a program or a loop reads on its
  input (`mapfile < <(…)`, `done < <(…)`, `readarray <<< "$(…)"`) are data too. The policy
  reads data as a script and gives a step to each command whose program names an old package
  (`dataFindings`), never a rename, and none to its arguments, so prose and URLs stay quiet.
  A program that drops its input (`pbcopy`, `wc`, `grep -q`, `cat file`) or sends it away
  (`curl`, `gh`, `mail`), the terminal, `/dev/null`, `>&2`, and a known shell end the search.
  The default fails toward a step (`data-safety.ts`, `name-places.ts`): data text that parses
  as a command running an old package gets a step unless every use of what holds it is proven
  safe. Each place in the Source that names the variable, the file (by its last path segment)
  or the function is looked at, in comments and quotes too; a place is safe only when it is
  the write itself (`x=…`, `> F`, `f() {…}`), a reader the data flow follows (`cat F`,
  `cp F G`, a call of `f`), the plain parts of an argument of a program that runs nothing
  (`safe-programs.ts`: `rm`, `wc`, `curl`, `git add`, `[ … ]`, not `git -c`, `git config`,
  `[ -v`, `:` with `${y:=…}`, a program that a function shadows, nor a command substitution
  in the argument, which is decided by itself), an argument of `echo` or `printf` (not
  `printf -v`) whose output goes to the terminal, nowhere, or a key that does not run (with
  the files of a `tee` after it, the target of the last top-level `exec >…`, and where the
  redirect of a compound or a function's body, or the pipe after a compound, sends it; an
  `exec` elsewhere may send it anywhere), or the value of a plain copy (`y=$x`, not before a program
  nor by `export`) into a safe variable. A shell run whose file word is more than plain text
  (`sh g*.sh`, `sh "$f"`, `find -exec sh {}`, `xargs sh`) runs every written file. The
  analysis concludes "safe" only when it is certain (ADR-048 item 6): a file that a program
  reads on its own (`.git/…`, `.husky/…`, `.ssh/…`, a `core.hooksPath` folder, `.npmrc`,
  `.bashrc`, `.envrc`, `Makefile`, `package.json`, a justfile, a Dockerfile, a compose file,
  a `Procfile`, a pre-commit or lefthook config) runs what is written to it, and every old
  name there gets a step; a list of names by a prefix (`${!GEN_@}`, `compgen -v GEN_`) or a
  dump (`set`, `declare -p`) names every variable it covers (`name-enumerations.ts`);
  arithmetic (`$((x))`, `$[ x ]`, a subscript `${a[x]}` or an offset `${x:0:x}`) evaluates a
  variable as code, so it is no plain part of a word; a dump is found by its program word; a process substitution is no plain file (`tee >(sh)`;
  `cat <(…) | sh` gives on what `<(…)` writes); an `exec` in a branch, loop or group leaves the
  output going to either place; and output and error are a table of two descriptors
  (`descriptors.ts`) that the redirections around a command change in bash's order, so
  `{ echo "$x" >&2; } 2>&1 | sh` runs `$x`. Any other place (`cd`, `mv` of a
  folder, `trap`, `${!n}`, `n=x`, `F=g.sh`, `$g`, a function argument, `for c in "${a[@]}"`,
  an array copy) makes the key run, or the variable's command line be read as code. A command
  line held in a variable whose uses are all proven safe, or quoted in the words of `echo` or
  `printf`, is read with the second shell's `$` as plain text (`literal-words.ts`): no second
  shell parses it there, and where its text does reach one the layers above read it. A modelled step names the whole Source words
  that write it (`'openapi-typescript'\$V`), and a step whose span a decided finding covers is
  dropped, so steps never repeat or overlap. Every step names its word as `Source.slice(span)`, from the
  word's first character to its last, widened to whole escape pairs (`\$`, `\"`) and whole
  `'\''` quotes, and never with the line breaks that a quote that never closes runs over. The variable and append
  rules take a `CommandReader`: this path passes the parser's (`parsed-commands.ts`), so it
  never calls the old splitter `shellCommands` nor `unmigratedWordFindings`. The code of
  `python3 -c '…'` and `node -e '…'` is another language, which the tool does not lex: it has
  no shell words, so word pieces cannot read it, and any mention of an original package in it
  gets a step (`inlineCodeFindings`).

Step 2 deleted the old `migrateCommand` and `migrateCommandLines` path (`migrateShellText` of
command-migration.ts), the run scan of unread text, `topLevelWords` and the boundary shadow of
step 1. What the readers of later steps still use stays until the last of them moves: decision
path A (`shellTextFindings` and `programFindings` of command-migration.ts) and decision path B
(`unmigratedWordFindings`) serve the YAML, Dockerfile, justfile (step 3) and make (step 4)
readers and are deleted in step 4; the splitter `shellCommands`, with `placedCommands` and
`SPLIT_COMMAND_READER`, also serves the ignored-file reader and is deleted in step 5. Step 3
moved the Dockerfile, justfile, YAML and Compose readers (see "Step 3 as built"). Until step 4
deleted the old path, a shadow test compared the two paths on the fuzz scripts and on the
fixture scripts and command strings: every changed decision has a step 2 rule of
`intended-differences.ts`, and bash 5 accepts the new decision. A make recipe prefix (`@npx`) is
no launcher for the shell; the make reader keeps reading it.

A decision of rc.16 that the tip loses (renamed or reported to nothing) is never an intended
difference. Until step 5, a loss or a weakened decision (renamed to reported) that the base of
the refactor already had was a known regression, with its root cause, a witness and the step that
closed it; step 5 closed the last one and deleted the list, so such a change now always fails. GNU make
answers runs (a printed command whose program word is the generator, `printed-commands.ts`),
does not run or unknown (a dry run that stops with an error); an unknown answer
never makes a change intended. A lost report is a false positive of rc.16 only where make reads
the file and runs no generator, also with every variable set to it in the environment;
`decision-dumps/make-oracle-cases.json` lists those cases, the environment gaps and the unknown
losses (known regressions of step 4) and the unverified gains, and `make-oracle-cases.test.ts`
checks each list with make in the oracle job. The unverified gains, like the known
regressions, must be empty at merge: `decision-changes.test.ts` checks that every open entry
(known regressions, unverified gains, known misses, known gaps) names a step that is not done,
and that none is left after the last step. With the oracles, a rule never explains a change
whose new decision bash or make rejects (`checked-changes.ts`). Until step 5 the
broken fuzz properties of the old readers were known misses, each keyed to the generator command
or the noise line that showed it; that list is deleted too, so no property may break. A make variable that only
the environment or `?=` sets, in a Makefile that names no old package, gets no step: the tool
reads only files that name one (ADR-015), so the quiet projects stay quiet; the lost reports of
rc.16 there are the rule `UNREAD_MAKEFILE_RULE` (ADR-048, "Step 4 as built").

The oracles are:

- the old implementation, compared in shadow mode;
- the published 1.0.0-rc.16 and rc.15, through the fuzz command line;
- bash 5 and GNU make 4.4.1, pinned in Linux CI (macOS `/bin/bash` 3.2 is not used as an oracle),
  and GNU make 4.3 for the make parity tests. Bash comes only from `BASH5`, never from the
  PATH; a test without its oracle is skipped with the reason, and the skip is counted;
- `unbash`, for command boundaries only.

Every step must pass these gates:

- the seeded differential fuzz against the oracles finds no difference that is not on the list
  of intended differences;
- one growth test per opener and per front-end is linear, counting both V8 blocks and the work
  done inside built-ins such as `indexOf`, `slice` and regular expressions;
- mutation testing passes: mutants are built, the baseline passes first, and only assertion
  failures count as kills;
- the GNU make parity tests pass;
- coverage of the new domain modules is at least 90%.

### Step 3 as built

**Status: done** (`REFACTOR_STEP_DONE = 3`). Switched: justfile recipes (line by line, and a
shell shebang recipe whole), Dockerfile shell forms, exec forms and here-documents, CI YAML
(GitHub, GitLab, Azure, CircleCI, Bitbucket and the other step shells), Compose `command` and
`entrypoint`, and pre-commit hooks. Each front-end only gives `EmbeddedScript` values (text,
map, dialect, holes, mode) to `embeddedFindings`, which runs the same InvocationFinder,
`decide()` and data-safety rule as a script file. Deleted: `padded-references.ts`,
`yaml-written-words.ts`, `yaml-shell-text.ts`, the just masks, the escaped YAML value
re-encoding (`escapedValueFindings`) and the padding of Compose `$$` and of parameter and tool
references.

The canonical decisions of the step:

- **One script per text.** A front-end gives one embedded script per text it holds (a recipe
  line, a `run` value, a RUN instruction), each with its own SourceMap. A finding goes back to
  the Source through that map, never through offsets that a front-end repairs.
- **Shared file systems.** The shells of one file system run in order: the shell-form
  instructions of a Dockerfile stage (not `ONBUILD`), the items of one CI list (the steps of
  a job, the lines of a `script`), the lines of one recipe. A script names its file system
  (`EmbeddedRead.fileSystem`), and `embeddedFindings` reads the runs from the last to the
  first, giving each the files that later ones run (`laterRunFiles`). So
  `RUN cat <<EOF > gen.sh` and then `RUN sh gen.sh` is read as one script would read it. The
  texts are never joined; only these facts cross. A change of the working folder between
  shells (`WORKDIR`, `working-directory`) is not followed.
- **Holes.** Just `{{ }}`, CI `${{ }}`, CI parameters (`<< parameters.x >>`, GitLab
  `$[[ inputs.x ]]`), Azure `$(x)` tool references and Compose `$VAR`/`${VAR}` are holes of
  the script, never text the shell reads. A word that a hole makes is looked up in the
  variables the CI file sets (`holeVariables`). A GitHub `${{ matrix.KEY }}` hole can be any
  value that the job's matrix lists (`workflow-matrix.ts`). A matrix value is data that every
  step and name of the job shares, so it is never edited, and nothing is renamed across the
  hole: a program word that a matrix value makes the generator (whole, or glued, as in
  `openapi-${{ matrix.x }}`) gets a step, and the old flags after it are left to the user. A
  value that is an expression is known only to the run and adds nothing. The variables of a
  GitLab `parallel: matrix` are read by the same rules (`job-matrices.ts`, `gitlab-matrix.ts`).
- **GitLab `!reference`.** A reference is read as an alias of the node at its key path
  (`gitlab-references.ts`), with the class of the place where it is: in a command list its
  values are commands, whatever key holds them. A path the file does not hold for certain
  gets a `reference-not-read` step in a command list.
- **Data strings.** A string that no reader of the file kind reads is data: a command line of
  an old package in it gets a step, never a rename, in every YAML front-end
  (`yaml-data-strings.ts`); prose and single words give none. A string under a command key is
  read as a command wherever it is.
- **Deep chains.** The walk of YAML values keeps its own stack, so a chain of aliases or
  references deeper than the call stack is read, not thrown. A place of the walk is its parent
  and its key, its use class is made from its parent's, and a key path is built only for a
  value the walk gives; what a value inherits from the maps above it is looked up once along
  its path (`path-prefixes.ts`).
- **Exec forms are pre-split words.** The derived text writes each word with every
  non-plain character escaped by `\`, a line feed in single quotes, a reserved word with a
  leading `\` and an empty word as `''`, so the lexer reads exactly the words the file lists.
  A pre-commit `entry` is split as Python's `shlex` splits it, with no operators.
- **Edits only where the Source writes the word as it is.** An edit is kept when the Source
  slice equals the derived slice. Every new text (a package name, a flag) is plain, so any
  scalar or quote can hold it as it is; no further check is needed. Otherwise the edit
  becomes a step that names the whole Source word (`split-flag` for a flag that a JSON escape
  writes, `old-name-in-command` for a name).
- **YAML decoded values.** A scalar's decoded value is aligned with the Source character by
  character through its quoting, escapes and folding (`scalarCharacters`); a literal inside
  `${{ }}` is a script of its own, read whole.
- **A decoded character is its whole escape.** Every front-end that decodes characters (YAML
  escapes and line joins, JSON `\u`, Dockerfile escapes, printf escapes) gives where each one
  starts and ends in the Source (`PlacedCharacters.ends`). A map run of a decoded character
  carries the width of its escape (`MapRun.sourceLength`), so a span ends after the whole
  escape (`sourceEnd`, `sourceRange`): a step names the name as written, and an edit replaces
  all of it or none of it. A leading shell `\` stays: cmd.exe reads it as a separator.
- **Compose `$$`.** `$$` is one `$` written by both signs, so a step word with it names both.
- **Compose health checks.** `healthcheck.test` is a command of the service
  (`compose-healthchecks.ts`). A string and the second item of `["CMD-SHELL", "…"]` are run by
  the container's `/bin/sh -c`, so they are command values; the items after `"CMD"` are an exec
  form, read as an entrypoint list is; `["NONE"]` runs nothing.
- **Docker `SHELL`.** A shell form after a `SHELL` of a program that is no shell gets a
  `script-not-shell` step; the next stage starts with the default shell again. A bare
  `RUN <<EOF` (found by the lexer and parser: a script whose only command is that redirection)
  runs its body as the script, with the program of its shebang if it has one.
- **One `script-not-shell` rule.** Code that a program other than a shell runs is never read
  as commands; when it names an old package, one step names the program at its place
  (`other-programs.ts`). Its sources: Docker `SHELL` and a bare RUN's shebang, a CI step's
  `shell`, inline `python3 -c`, and just's `set shell`, `[script("…")]` (or `[script]` with
  `set script-interpreter`) and a shebang. A just `[script]` recipe of a shell is read whole,
  as a shell shebang recipe is.
- **Names the shell completes.** The command-file gate (`mayNameGenerator`) lets a file in
  that holds one half of the generator's name and a completer (a `$`, a `{`, a quote, a
  backquote, a `\`) anywhere: two linear passes. A program word whose text holds a half of the
  name and can still spell it once its expansions are filled (`openapi-$KIND`,
  `${A}typescript`; a glob match) gets a step, and so does one whose expansions the script sets
  to one plain value each that spells it (`A=openapi-; B=typescript; "$A$B"`). The pieces of
  `$'…'` are decoded as bash decodes them, cut at a NUL (`shell-lexer/ansi-c.ts`), and so are
  the escapes of a printf format and of `echo -e` and `%b` text before the second shell reads
  it (`backslash-escapes.ts`, `escaped-texts.ts`).
- **Windows paths.** A program with a Windows suffix (`.cmd`, `.exe`, `.ps1`) or written as a
  Windows path (`node_modules\.bin\openapi-typescript`) is read as cmd.exe reads it only where
  the front-end knows cmd.exe or PowerShell runs the text (`ScriptText.isWindowsShell`): a
  command string of package.json, a CI step whose `shell` is `cmd`, `pwsh` or `powershell`
  (its own, a default, an executor's), a GitHub Actions job on a Windows runner with no shell
  set (PowerShell is the default there), and the recipe lines of a justfile whose
  `windows-shell`, `windows-powershell` or `shell` setting names one (`windows-shells.ts`).
  Elsewhere a POSIX shell reads each `\` as an escape, or keeps it in one file name inside
  quotes, never as a folder separator, so the word is read both ways and a Windows reading that
  alone names the generator gives a step, not a rename (reviews 1 and 2 of step 5). A word in no program role that is a Windows path is read both ways too, and either
  reading that names an original package gives a step.

All make text is read through the shared parser and policy since step 4 (ADR-048, "Step 4 as
built"): recipes, the values of assignments with their chains, the commands of make functions
(`$(shell …)` as a whole script, the text of `$(if …)`, `$(or …)`, `$(and …)`,
`$(foreach …)` and `$(strip …)` as command lines) and the text appended to a variable
(`command-reads.ts`). The make reader finds those command lines with the shared lexer too
(`make-commands.ts`). Deleted in step 4: decision paths A and B (`commandWordFindingList`,
`shellTextFindings`, `unmigratedWordFindings`), the make split reader and its shadow, the step 2
script shadow, `recipeLineCommands`, the make use of the expansion masks and the masks of the
eval escapes (values in eval text are read in the evaluated text of `evaluated-text.ts`, mapped
back to the Source). Kept for the ignored-file reader of step 5, and deleted there: the splitter
(`shellCommands`, `placedCommands`) and `maskExpansions`; `dockerfile-instructions.ts` still
calls `openHeredocs` to find where the here-documents of a line end. The seed gate
(`test/application/seeds/`, one file per seed and kind) checks the tool on the shadow seeds
against the answers of bash and make recorded in `oracle-answers.jsonl`
(`record-oracle-answers.ts` records them again); `oracle-answers.test.ts` checks a sample of
them against the live oracles in the oracle job: a sample of 20 cases per corpus, picked by a
seed from the date, and the hash of the oracle code the dump was recorded with.

The `split` fuzz kind writes the generator's name in pieces that bash joins (quotes, a
parameter default, an escape, a line join, ANSI-C quoting) as a script; it has no dump, so the
other kinds keep their cases. A word that a wrapper may run (`chronic npx …`) is decided as a
program too, with a step in place of a rename (`wrapped-programs.ts`).

The fuzz grammar has a Dockerfile kind (a shell-form RUN per line) and a CI kind (one GitHub
`run` block), whose generator words may be Windows paths with `\` separators and `.cmd` or
`.exe` suffixes; the older kinds keep their cases, so the decision dumps stay keyed to them.
They found one miss that predates the refactor: a launcher after an unknown wrapper
(`chronic npx openapi-typescript.cmd`), whose words the policy reads as data, where a Windows
suffix form is no name. Review round 1 closed it (`wrapped-programs.ts`): the generator with a
Windows suffix as the first argument of an unknown program, or as what a launcher among its
arguments runs, gets a step. A writer's text (`echo`, `printf`) stays quiet.

Known misses outside the fuzz grammar, each with its reason:

- A generator name with an escape in each half of it (`\x6fpenapi\x2d\x74ypescript`): the
  command-file gate (`mayNameGenerator`) needs one half as written, to stay a linear check.
- A name split so that no half of it is written anywhere (`A=openapi`, then `"$A-$B"`): the
  gate needs one half as written, as for an escape in each half.
- A name that a just expression builds (`{{ "openapi-" + "typescript" }}`) or that an
  interpolation's value completes: just computes it, and each literal is read as written, as
  in rc.16.

### Step 5 as built

**Status: done** (the last step; the open-entry lists are gone). Switched: an ignored file that a
Makefile includes is read alone as a listed Makefile is, through the make front-end, the shared
lexer, the InvocationFinder, `decide()` and the data-safety rule (`ignored-makefiles.ts`). It
names an old package when that read renames a name or gives a step about one (a versioned or
pinned command, a package file, an old name, a script that no shell reads); a step about the
flags or the variable around an unknown program does not count, as it names no package. The
step names the word the listed reader decides: the whole word for a step, the renamed name for
a rename. Findings of a joined Makefile place their step word span in the read file too, so a
CRLF file names the right word.

Deleted: the old word reader of ignored files (`ignored-file-words.ts`), the splitter
(`shell-words.ts`: `shellCommands`, `placedCommands`, `SPLIT_COMMAND_READER`,
`openHeredocs`), its here-document reader (`here-documents.ts`), the old substitution and
decision values (`word-substitutions.ts`, `decisionValue`), the expansion masks
(`expansion-masks.ts`, `maskExpansions`, `EXPANSION_MASK`), the second word scanner
(`readWord`, `wordPart`, `parameterExpansionEnd` of `shell-word-parts.ts`,
`unquoted-text.ts`, `substitution-scan.ts`) and the unused `domain/compound-commands.ts`.
`shell-word-parts.ts` keeps only the `ShellWord` type. A Dockerfile instruction finds the
here-documents its line opens with the lexer's scan (`lineHeredocs`) and their ends with its
body reader (`bodiesEnd`). The value of an assignment or a flag after quote removal comes from
the lexer's word parts; the plain parts of a word (data safety) and the parameter expansions with
a word come from one structure index of the raw word (`raw-word-structure.ts`), walked once. The
source holds no mask and no second scanner.

Decided in this step:

- **Ignored and listed files follow one rule.** Make runs nothing in a condition, a prerequisite
  or a `vpath`, and a listed Makefile reports nothing there; an ignored file no longer names a
  package there either. A `#` in a define body that the shell runs is a comment there, as bash
  reads it. The make reader's `$X` is the reference `$(X)`: `$Xopenapi-typescript` and
  `openapi-typescript$X/x` name the package (a lone or glued expansion before the name or a
  folder that is the old package's when the value is empty, ADR-015), and `./$NM/…` is the
  folder `$(N)M`, which names none.
- **A brace list is several words.** `{openapi-typescript,x}` is two words once bash expands
  it; each alternative glued to the text around the list is decided, and one that names an old
  package gives a step. Past 64 alternatives each is decided alone, so the work stays linear.
  rc.16 was silent on brace lists in every file kind; this is a gain for all readers.
- **A backslash that ends a text** escapes nothing: bash keeps it in the value.
- **A YAML value has a parent-linked place.** A value carries its place (parent, key) and builds
  its key path only when a reader asks; a place keeps its last mapping key, the place that holds
  its list and its first five keys, and the readers that inherit from the maps above a value
  (step shell, working directory, scoped variables, regions of aliased matrices) look each place
  up once from its parent (`placeLookup`). The value chain growth case is linear: blocks 4.0,
  bytes 3.9 and native work 4.1 from N to 4N.
- **The open-entry lists are closed.** `known-regressions.ts` and `known-misses.ts` were empty
  and are deleted with their step counter: a lost decision of rc.16 or a broken fuzz property now
  always fails, and every growth case must be linear.
- **Make pastes a value of shell syntax into the line (`pasted-values.ts`).** Make expands a
  reference before the shell reads the line, so `GEN = sh -c 'npx openapi-typescript` and
  `$(GEN) a.yaml -it'` run `-it` with the generator; so do `;`, `&&`, `|`, a `define` line
  break, an open `(`, `{`, `if`, `for` or `case` that the line closes, and a value ending in
  `;`, `&` or an empty line ends the command before the line goes on. The recipe (and a
  `$(shell)` call, and eval text) becomes DERIVED text: the pieces of the line map to the line,
  the pieces of each value to its assignment, as make pastes them (`$$` is `$`, `\#` is `#`,
  the value's own references pasted in turn, at most 16 deep and never into themselves). The
  shared lexer and parser read that text once. A word in one piece is renamed there; a word
  that pieces of both write gets a step that names each piece as written (`EmbeddedScript.seams`).
  A value is pasted only when the tool knows it for certain (one value, all from the file, no
  `!=`, no eval) and it writes shell syntax: a value of plain words splits like a variable, so it
  stays a hole, and a flag in it that other commands share gets a step, not a rename for all of
  them. Each value is read once per file (`value-nodes.ts`): a use pastes its first and last
  top-level pipeline and a stub for the pipelines between them, which are read once on their own
  when their effect summary is empty: they write and read no shell state, whatever programs they
  run (`shared-lists.ts`, `shell-parser/command-effects.ts`, `shell-invocations/script-effects.ts`;
  the only fixed list is the language's state builtins, `shell-parser/state-builtins.ts`). Each
  shell that reads a use (a logical line, or the recipe under `.ONESHELL`) is checked, else that
  use pastes the whole value. What the shared pipelines run or may copy is their flow, read once
  (`shared-flows.ts`): a use joins only the groups of the files its shell reads or writes, and
  the reader seeds them at the stub (`EmbeddedScript.flows`). So the work is linear, with no
  bound per file or recipe; only one use, one reference, is bounded (16 values deep, 64 KiB
  pasted in full), with a `deep-paste` step past it (ADR-048, step 5 review rounds 3 to 5). rc.16 read only the value's first command,
  and 8080ce15 read its commands apart from the line; both were silent where a quote or a
  compound command crossed the two.
- **A computed line is uncertain.** A line that is no rule, assignment or directive as written
  but holds a reference (`$(GEN) a.yaml -it` indented with spaces) may expand to a rule head
  with a recipe after `;`, or make stops on it: it is uncertain text (`computed-line`) and gives
  a step, never a silent half rename.
- **Kept:** the `CommandReader` port (one implementation, the parser's; the variable and append
  rules take it as a dependency), and the JSON key of `makefile-reads.ts`, which compares the
  findings of different reads of one included file (set semantics, not a repair of duplicates).

Shadow results (make kinds of the fuzz, 60 cases per kind, and the fixture Makefiles), old reader
against new: seeds 19 and 1414 gave 46 gains, 51 moved words and 20 losses; seeds 4444 and 5555
gave 42 gains, 75 moved words and 20 losses. Every loss is a file that bash and make show runs no
generator; every moved word is the word the listed reader names; every gain is a real name the
old reader missed (`/opt/bin/openapi-typescript`). The fixtures gave no loss and one moved word
(a continued comment in a CRLF file).

### Chains of values without bounds

No count may change a decision (ADR-048, fourteenth review). A chain of values is read exactly,
in linear work, by one of these, each with a growth case:

- **Strongly connected groups.** Values that name each other (`resolved-values.ts`) and
  sourced files (as `$0` folders, `zero-folders.ts`) are read bottom up, each group once. A
  cycle that only passes words keeps its least value; any other cycle is open.
- **One witness per class.** A name keeps the first text of each class (`byClass`): for PATH
  what a search finds there (`none < open < wrapper`), for any other name the class a flag
  reader decides by with the program word, not every earlier text, so `FLAGS="$FLAGS --a"`
  in each of many items stays linear. Glued words are read with the flag automaton over their
  pieces (`glued-flag-words.ts`), one witness per state.
- **Layered effects.** A text that sources one file on every path keeps its own names over that
  file's effect (`LayeredEffect`), so a chain of sources is not copied at each level.
- **Make.** Known texts are read once per name and place (`KnownTexts`), deep at a use and
  plain inside an assignment value. Program words that name variables are walked on an explicit
  stack (`make-reference-walk.ts`) with a memo per value and lookup that a cycle cut does not
  fill (`make-chain-programs.ts`); branches that expand alike are joined. Places that see the
  same values share one lookup (`lookupKeyAt`), so these memos serve every recipe line of a
  rule at once. Pasted values are read deepest first with a cycle guard and a node per value
  (`value-nodes.ts`), with no depth bound.
- **Dockerfile.** One walk of the stage tree with a stack per name gives each stage the last
  `ENV` of each name it reads (`baseFinals`).
- **Cycles of sources.** A cycle of sourced files is read by a worklist to its fixed point
  (`sourced-cycles.ts`): a file is read again only when a file it sources changes; a summary
  that changes more times than the cycle has files makes the cycle open. No round count.
- **CI steps that run make or turbo.** The parse and target map of a Makefile are read once
  per file, the recipes a target reaches once per (file, target), and turbo tasks once per
  (`turbo.json`, task).
- **Graphs.** The callers of a function are one pass over the indexed call graph with a memo
  and a visited set (`script-function-callers.ts`); a sourced file's summary is a delta over the
  file it sources, compared by hash (`layered-effect.ts`, `effect-hashes.ts`); the dependents of
  make targets are indexed once (`dependentsIndex`).
- **Make calls and choices.** The calls of a make text are parsed once and walked on an
  explicit stack (`make-expansions.ts`); the words of a value with choices are a DAG of segments
  (`valueWords`), so the work is the value's length, not the product of its choices; a word
  glued across a choice opens the value. A nested call read on its own is one stand-in
  character in the scripts that hold it (`short-holes.ts`).
- **Eighteenth review.** Function effects are read on an explicit stack with a memo per forward
  call (`function-effects.ts`); a layer owner is found by binary lifting (`layer-owners.ts`);
  target-specific values are pushed down the prerequisite graph once over its strongly connected
  parts (`make-dependent-values.ts`). Ring summaries compare values when hashes are equal, and a
  short hole is a side table by position, not a sentinel character. The words of a make value
  with choices are a set of shapes (`make-value-shapes.ts`), open past `MANY_SHAPES`.
- **Nineteenth review.** Passed-on script calls are found by a post-order walk with a memo of
  ends per command (`passed-on-calls.ts`); the names of a variable are one set per variable; a
  `cd` to a folder that holds no project file leaves the folder unknown, so a chain of `cd d`
  gives no growing paths.
- **Twentieth review.** The passed-on walk keeps one visited set for all calls; an npm call
  with `-w` resolves to the workspaces it names. Make prerequisites are indexed by suffix and
  literal names sorted from their end (`make-prerequisites.ts`), and a pattern target looks up
  only its own target assignments, so many pattern rules stay linear.

The bounds that stay limit the nesting of written syntax (scripts in words, eval text, the size
of one paste), and each gives a step past it. Make calls and the choices of a make value have no
bound since the seventeenth review.

### One decision per use, across files and readings (sixteenth review)

A rename is decided where the program and its flags meet, whichever file holds each part:

- **Make readings.** A use is decided over every reading that reaches its line (`ifdef`
  branches, target-specific and pattern values, `make-use-words.ts`). A flag in a value that
  several reads share is renamed only where every read makes the same edit.
- **Sourced programs.** A program value a sourced file sets is decided with the flags at the
  use (`sourced-programs.ts`); a script that sources a file naming the old package is read too.
- **Callers.** A function's parameters are its own (`positional-sets.ts`). Old flags that all
  the visible callers of a function pass literally are renamed at the callers with the
  generator's name (`script-function-callers.ts`); any other `$1` or `"$@"` gets a step that
  names the old flags seen, also those of the project's runs of a script
  (`script-run-callers.ts`). Since the seventeenth review a recursive call is a caller, and
  the step is given at each visible caller's own line with the flags it passes; only with no
  visible caller does it stay at the generator.
- **Seventeenth review.** A CI step that sources a file reads its program at the use, and a
  source under a condition is a reading that may not run, so the use is decided over both.
  `make goal NAME=…` in CI, a script or a package.json script is another reading of `NAME` in
  the Makefile. `&&` inside a variable's value is a word of the value, not an operator. A file
  the project does not
list that a reader needs but that is larger than the tool reads is unknown to the reader and
named among the skipped paths of the report (`unlisted-reads.ts`): no file is left out
without a word.
- **Eighteenth review.** A caller that runs `set --` before a forward, a call through a
  variable and an unquoted forward are read as what they pass. Every reader reads make calls
  with the shared command reader; words not seen after make, `MAKEFLAGS` or `make -e` may set
  any name. A command that runs a package script is a caller of it like a function call (npm
  passes the words after `--`, pnpm, yarn and bun every word after the name), and a script whose
  make call gets names from its callers' words gets a step at its own line.
- **Nineteenth review.** Make names set outside (a sourced `MAKEFLAGS`, `MAKEFLAGS += -e`, a
  Compose list, a Dockerfile heredoc, a Taskfile) give `outside-make-value` at the outside line;
  `-C` and `-f` pick the Makefile a call reads. A pattern rule gets the values of the targets
  whose literal prerequisites it builds. `${!c}`, an assigned `IFS` and launchers (`corepack`,
  `npx npm`) are read as what they run. Whether a caller's words reach the generator is read by
  migrating the script with an old flag appended; a same-manifest caller of literal words is
  renamed with the script, a caller in another file gets a step. A Dockerfile `ARG` default
  that runs the generator is open (replaced in the twentieth review).
- **Twentieth review.** A package.json call runs its own manifest's script only where no `cd`,
  `pushd`, subshell `cd` or manager folder option (`-C`, `--dir`, `--prefix`, `--cwd`) moves
  it; a moved call is never renamed with its file's script and gives a step
  (today `package-script-sites.ts`). `npm run $S` may run any script, `GEN=x npm run g` gives `g` the
  name, and chains of one manifest pass words on. Appended words that land in a comment, a
  heredoc or a syntax error reach nothing; `sh -c '… "$@"' sh` passes them on. Launchers with a
  version, `dlx`, `exec --` and `xargs` are read (`launched-words.ts`). A Dockerfile `ARG`
  default is the default build's value: renamed with its flags, with a `build-argument` step for
  builds that set it. `declare -n` and an assigned `IFS` make values unknown (`open-names.ts`).
- **Twenty-first review.** One package-manager reader (`manager-invocations.ts`) reads every
  npm, pnpm, yarn and bun invocation: options anywhere before `--`, `--x=y`, joined short forms,
  workspace scopes, folder options; `npm_config_*`, `env -C` and a state change before the call
  (`shell-state-changes.ts`) make its place unknown. A call is renamed with its manifest's
  script only when the reader proves the same folder and script; anything else gives a step.
  `npm -w` resolves from each workspace root above the folder. A variable program whose
  command keeps old flags keeps its value too (`held-program-blocks.ts`). GNU make strips the
  folders of a name before it matches a pattern rule without `/`, not before a pattern-specific
  variable. Compose `build.args` and a `command` passed to an `ENTRYPOINT` get steps. Any file
  that still names the generator after the run and has no step gets `old-name-left`
  (`application/left-old-names.ts`), files no reader reads included.
- **Twenty-seventh review.** Make values that a rule header names are read over the joined
  text of a Makefile and its includes (`make-header-names.ts`): substitution references,
  indirect values, computed names and `$(eval …)` templates. The values that name the
  generator are kept, and one graph walk from them gives the frozen names: their users and
  the recipe lines that run them, or that run an automatic variable of a rule whose header
  names a kept value. Every edit in a frozen value or line becomes a step
  (`make-header-findings.ts`), so the target and its value change together by hand, never one
  side alone. TOML is read by its own string lexer (`toml-strings.ts`, `toml-reader.ts`);
  escaped names in JSON, TOML and YAML strings are decoded before matching
  (`decoded-strings.ts`). A YAML list that is the words of one command stays one command
  (`yaml-exec-lists.ts`). An environment-file write whose value is not read is `unread` and
  gives a step (`env-file-writes.ts`). `find` predicates are read per action
  (`find-predicates.ts`), and a function redefined later is not the generator for the calls
  after it (`function-redefinitions.ts`).

### Fail closed (twenty-eighth review)

The policy proves a rename instead of looking for reasons against it (ADR-048, "Fail closed"; the
design was revised after a review against the code):

- **The argv rule.** A word of the generator's argv is proven only as a known option, the value
  of a known option, the spec, or a plain path or URL of safe characters; anything else is a
  step. No expansion syntax is named, so `%F%`, `{% … %}`, `$[…]`, `@F@`, `__F__`, `{{ }}` and
  `$$F` are steps without a row for each. An open word is the spec only when it gives one field
  and no free word follows it.
- **Word pieces.** A word is a list of pieces: text, a set of values (each split into fields), or
  open with a reason. The one question is "can any field be an old flag?" (glued-flags.ts).
- **The proof.** `command-renamed` carries a `RenameProof`: every old flag of the argv has its own
  edit in the same atomic change; no caller is known to pass an old flag, and every open edge of
  the callers has its step. Only proven-rename.ts can build it; a source test forbids casts to it.
- **Callers.** The callers of a body that gets its caller's words are a `ClosedSet`
  (`domain/closed-set.ts`): the sites, or an `OpenEdge` (no visible caller, an unread site, words
  the shell computes, a call that cannot be tied to one definition). An open edge renames with a
  step; a closed set with no old flag gives none.
- **Groups.** `domain/linked-renames.ts` holds `decideGroups`, a union-find over link ends: a
  group is renamed only when no member refuses, and a cycle is one group. A body and its callers
  are one group: a caller known to pass an old flag that the tool does not rename where it is
  written keeps the body's old name, with a step at both ends (`shell-policy/caller-groups.ts`
  for shell texts, json-command-migration.ts for package scripts, make-call-groups.ts for
  `$(call …)`, image-run-callers.ts for images); the scripts of a package.json and the recipes of a
  justfile are bodies of the call graph (migrate-call-graph.md).
- **Value readers.** A value that names the generator is renamed only together with every reader
  (`shell-policy/value-readers.ts` through `heldProgramBlocks`, `make-value-readers.ts`): a
  command that runs it and keeps old flags, or a program that gets it in its environment and
  that the tool does not read (an export, `set -a`, a set before the program, a `GITHUB_ENV`
  line, an exported make variable, a `.mk` file read alone), keeps the value, with a step at the
  value and one at the reader. A reader keeps where a caller renames: the reader gets the value
  the tool renames, a caller only words that may hold an old flag. A set only one program gets
  (`env G=… make`) is not the shell's variable; `${C:+…}` passes no value of C; a make value
  spans its continued lines, and a recipe's `G=…` is shell text.
- **Control flow.** No new engine and no new scope kind: a list ended by `&` is a subshell, the
  function scope keeps its guard, and the three scope tests that treat an unnamed kind as an own
  shell (variable-reach.ts, end-layers.ts, function-effects.ts) become exhaustive matches.
- **Accounting.** At the exit of the project plan every mention of the old generator gets one
  outcome (a step or safe with a named reason), steps carry spans, and old flags left on calls
  of a renamed script, target, recipe or image get a step.

The stages are built, one commit each (the types, the inventory, the acceptance cases, the risks
and an as-built note per stage are in ADR-048, "Fail closed"):

| Stage | Built | Deleted or shrunk |
|---|---|---|
| (a) | the real corpus (`corpora/real/` of the gate kit), its base at 61331af2, the lost-renames counter | nothing in `src/` |
| (b) | `application/mention-accounting.ts` (`SafeReason`, `MentionOutcome`), `domain/prose-words.ts`; step spans; the call index; the long-flag rule | `application/left-old-names.ts`; the step branch of `unreadFilePlan`; `.txt` in `non-run-files.ts`; the own old-name step of `decide.ts` in data files |
| (c1) | `argv-roles.ts`, `spelled-flags.ts`, `proven-rename.ts` (`RenameProof`), `rename-refusals.ts` | `atomic-renames.ts`, `unknown-flag-words.ts`, `glued-flag-words.ts`; the first-free-word spec rule |
| (c2a) | `domain/closed-set.ts` (`ClosedSet`, `OpenEdge`) for the callers of a body | `UNKNOWN_CALLERS` and the `sites.length === 0` branches of the caller modules |
| (c2b) | `domain/linked-renames.ts` (`decideGroups`), `shell-policy/caller-groups.ts`, `make-call-groups.ts`, `dockerfile-run-groups.ts`; `keptBodies` of the project target | the rename of a body whose caller passes an old flag |
| (d) | `AndOrList.isBackground`; the guarded function scope; exhaustive scope tests | `isGuarded: false` in `functionReading`; the bare `parent.kind === "script"` test |
| (e) | `shell-policy/value-readers.ts`, `make-value-readers.ts`; the `value-reader` step | the export rule of `held-program-blocks.ts` (`exportedToScripts`, `scriptRunSets`); the rename of a value whose reader refuses |

The gate of each stage is the real corpus: zero lost automatic renames that were provably right,
every other lost rename explained, every added step read.

### Parameter forms

A parameter expansion is read in one place, `shell-lexer/parameter-forms.ts`: `parameterFormOf`
maps the written text of a `param` part (`$1`, `"${@:2}"`, `${1:-x}`, `${1:+…}`, `$X`,
`${a[@]}`) to a closed union (positional, positional with a default, open positional, named,
other), and `readsPositional` says whether a text reads a positional parameter at all. Readers
match the union exhaustively; a form not listed as exact is open, never guessed. A shell word is
then read once, by `readWord` of the call graph (migrate-call-graph.md, "One reading of words"):
literal, one exact slot, or open. No regular expression outside `parameter-forms.ts` reads a
positional form; `test/one-parameter-reading.test.ts` checks it.

## What stays

These parts are sound, and the new design reuses them:

- the ports and adapters: the TypeScript and YAML parsers behind ports, in-place JSON and YAML edits
  by offset, and the dependency-cruiser rules;
- file safety: `git ls-files`, `unlisted-files.ts` and `bounded-tasks`;
- the make semantics: value history, include closure, remade files, wildcards, called makefiles
  and joined sources;
- the policy tables: command launchers, command roles, package names, flag renames, argument
  findings, version specs, and the manifest and catalog migrations;
- the rules of the old lexer core (`shell-word-parts`, the stack in `substitution-scan`,
  `here-documents`) as rules: the new lexer defines them once in `shell-lexer/shell-syntax.ts`
  (blanks and line ends, operators, line continuations, names, the here-document delimiter),
  which both of its passes use; the old modules are deleted (the last in step 5), and
  `shell-word-parts` keeps only the `ShellWord` type. `word-places` and `applyTextEdits` stay;
- all test infrastructure: the fuzz against bash and make, the growth counters, the regex
  complexity check, the mutation runner and the GNU make parity tests.
