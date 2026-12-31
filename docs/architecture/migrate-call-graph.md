# Migration tool: one call graph for callers and their words

Status: proposed on 2026-12-27; the one-graph option was accepted in review the same day,
with seven points that this version answers ("Review of the first version", at the end).
Stages 0 to 3 are built, but for one part of stage 3, which is designed ("Generators started by
programs, as designed"). Stage 4 is not built ("Decided: no make and image front-ends"). Applies to
`packages/openapi-typesafe-migrate`. It extends [migrate-reader.md](migrate-reader.md) (binding) and
ADR-048 "Fail closed".

## The question

Many rules of the tool ask one question: **which places run this body, and with which words?**
A body is a runnable text that may get its caller's words: a shell script, a shell function,
a package.json script, a make recipe, a just recipe, a composite action, an image entrypoint.
The answer decides whether the generator's name in the body is renamed, kept with a step, or
left alone, because an old flag that a caller passes must reach the old generator, not the new
one.

Today eight mechanisms answer it, each for some formats, each with its own rule for a forward
(`"$@"`, `{{args}}`, `npm run x -- …`, `$(F)` set on make's command line, `docker run` words).
Where a chain crosses from one mechanism to another, it breaks.

## Acceptance cases (round 29 items 1-4 and 6, round 28 limits)

The cases are small projects in the gate kit, `rounds/call-graph/cases.json`, built by
`build-cases.mjs` and run by `repro.mjs` through the CLI of main (5e83e879) and of rc.16.
"Silent" means the generator is renamed, the old flag reaches it, and no step names it. The table
says what main and rc.16 did when the graph was designed; no case of it is silent now.

| Case | main (rc.17) | rc.16 | Expected |
|---|---|---|---|
| 1a composite action `npm run gen -- -it` | silent | silent | keep `scripts.gen`, step at action.yml:4 |
| 1b composite action `pnpm gen -it` | silent | silent | same |
| 1c composite action `make gen F=-it` | silent | silent | keep Makefile:3, steps there and at action.yml:4, which sets `F` |
| control: same call in a workflow | keep + step | silent | unchanged |
| control: generator run in the action | renamed with `-it` | same | unchanged |
| 2 forward in the generator's own file | silent | silent | keep lib.sh:1, step at main.sh:2 |
| control: forward in another sourced file | keep + step | silent | unchanged |
| 3 `just gen -it` → `bash gen.sh {{args}}` | silent | silent | keep gen.sh:1, step at ci.sh:1 |
| 3b same, caller is a recipe | silent | silent | keep gen.sh:1, step at justfile:4 |
| 4 cycle of forwarding functions, one file | silent | silent | keep lib.sh:1, step at main.sh:2 |
| 6 cycle of forwarding scripts | keep + step, 3 wrong steps | silent | keep, one step at ci.sh:1 |
| control: plain chain ci.sh → a.sh → gen.sh | keep + step, 1 wrong step | silent | keep, one step at ci.sh:1 |
| jr-via-script | silent | silent | keep gen.sh:1, step at ci.sh:1 |
| jr-via-npm | silent | silent | keep `scripts.gen`, step at ci.sh:1 |
| jc-export-var | step at caller, recipe renamed | silent | keep justfile:3, step at package.json:6 |
| gr-two-callers-one-kept | `gen` and `ci` renamed, step at Jenkinsfile:1 | `gen` renamed, `ci` left | keep both, steps at Jenkinsfile:1 and package.json:7 |

Ten cases fail open on main; one more fails closed with a wrong reason. rc.16 gives no step in
any of them.

Cases added in review (same kit):

| Case | main (rc.17) | rc.16 | Expected |
|---|---|---|---|
| p3 `f() { gen a.yaml "$2"; }`, `f -it x.ts` from another file | keep + step at main.sh:2 | silent | rename, no step: `-it` is `$1` |
| p3 the same in one file | renamed, and `-it` at the call renamed too (it reaches nothing) | silent | rename the name only |
| p3 `shift` before `"$@"`, `f -it --enum` | keep + step | silent | rename, no step |
| p3 `g() { f "${@:2}"; }`, `g -it --enum` | step "args the shell computes" | silent | rename, no step |
| p3 the same, `g x -it` | step "args the shell computes" | silent | keep, step at main.sh:2 |
| p4 `just f=-it gen`, `export f`, recipe `bash gen.sh`, gen.sh reads `$f` | keep + step at gen.sh:1 (open `$f`) | silent | unchanged (value owner, below) |
| p4 CI `env: FLAGS: -it`, gen.sh reads `$FLAGS` | keep + step at gen.sh:1 | silent | unchanged (value owner) |
| p4 `make gen F=-it` through `$(MAKE) -C sub gen` | **silent** | silent | rename sub/Makefile:3, step at ci.sh:1: rename `-it` there |
| p7 Taskfile `{{.CLI_ARGS}}`, `task gen -- -it` | keep + step at Taskfile.yml:5 | silent | keep, step at ci.sh:1 (stage 3) |
| p7 reusable workflow `${{ inputs.flags }}`, `with: {flags: -it}` | keep + step at gen.yml:10 | silent | keep, step at ci.yml:6 (stage 3) |

## Inventory of the caller mechanisms

Sizes are lines on main (5e83e879); the whole `src/` is 73,236 lines.

| Mechanism | Finds | Forwards it follows | Cycle | Unseen caller | Used by | Lines |
|---|---|---|---|---|---|---|
| `script-run-callers.ts` `runSitesOf` | runs of a script by path in any file that names it | `"$@"` script to script | visited set | `no-visible-caller` on every forwarding site, even the followed ones | `sourced-scripts.ts` → `shell-callers.ts` | 225 |
| `script-run-callers.ts` `functionSitesOf` | calls of a sourced function in the files that source it | `"$@"` function to function, across files | visited set + `yieldingNodes` | forward with no caller stays a site | same | (in 225) |
| `shell-policy/script-run-flags.ts` `callerSitesIn` | the words after a name, by `indexOf` and regexes (a text scanner, not the lexer) | `"$@"`, `$*` only; `{{args}}` is a plain word | none | forwarding site is opened `no-visible-caller` | both above, `manifest-script-callers.ts`, `package-script-sites.ts` | 258 |
| `shell-policy/script-function-callers.ts` | calls of a function in its own file | `"$@"`, `set --`, unquoted split | Kahn → not sure | a forwarding function with no caller in the file is **closed** | `shell-callers.ts` | 310 |
| `shell-policy/shell-callers.ts` | joins the two above, `sh -c`, aliases, xargs | `$1`, `$@`, make `$(1)` | from above | `outsideSteps` only when the file shows no caller | `script-findings.ts` | 330 |
| `manifest-script-callers.ts` + `package-script-sites.ts` | commands that run a manifest script | npm after `--`, pnpm/yarn/bun all words, script → script | visited set | bin or unread manifest only | `json-command-migration.ts` | 74 + 188 |
| `just-run-callers.ts` + `just-command-line-values.ts` + `just-passing-recipes.ts` | `just f=-it gen`, `just gen -it` when a recipe runs the generator | `{{x}}` paste, `*args` of that recipe | none | recipe no justfile defines | `project-target.ts` | 106 + 77 + 125 |
| `image-run-callers.ts` | `docker run`, `docker compose run` of an image whose entrypoint runs the generator | docker appends words | none | open words | `project-target.ts` | 232 |
| `make-command-line-callers.ts` + `make-command-line-overrides.ts` + `passed-on-calls.ts` | make calls that set names on the command line | npm `--` into a make call | none | `$ARGS`, MAKEFLAGS, `-e` → any name | `called-makefiles.ts` | 40 + 263 + 124 |
| `sourced-function-callers.ts` + `sourced-caller-graph.ts` | callers of a sourced function, for **values** that reach it (env, prefixes) | none (values, not words) | visited set | file named by a file it cannot read | `sourced-scripts.ts` | 110 + 178 |
| `domain/yaml-callers.ts` + `yaml-callers-reach.ts` | CI commands that source a file and call its functions | none | none | file named otherwise | the two above, `project-command-index.ts` | 93 + 83 |
| `call-flag-accounting.ts` | the net: old flags on calls of a renamed script, target or file, in texts no reader models (Jenkinsfile, Tiltfile); its own word split | npm `--`, make `$(F)`, `"$@"` | none | skips every file a reader read | `project-accounting.ts`, **after** the decision | 293 |
| `application/segment-index.ts` | files that hold a path segment | none | none | none | the runs above | 65 |

The shared parts that stay: `project-command-index.ts` (299, the commands of every file read
once by the lexer), `project-commands.ts` (230), `domain/closed-set.ts` (40),
`domain/linked-renames.ts` (156, `decideGroups`), `shell-policy/proven-rename.ts` (310),
`positional-sets.ts`, `function-redefinitions.ts`, `variable-calls.ts`, `make-calls.ts`,
`container-run-calls.ts`, `just-passing-recipes.ts` (its recipe reading).

Replaced in full or in part: about **2,860 lines** (the rows above without the shared parts).

## What the hypothesis got right and wrong

The hypothesis: callers are found by separate mechanisms, each with its own forward rule, so a
chain breaks where two formats meet. Checked against the code, case by case:

- **Right for 3, 3b, jr-via-script, jr-via-npm.** `{{args}}` is a forward only in
  `just-run-callers.ts`, and only when the recipe runs the generator itself. When the recipe
  runs a script or an npm script, the run is read by `callerSitesIn` or `ScriptCallIndex`,
  where `{{args}}` is a written word that holds no flag: a closed set with no old flag, so a
  rename with no step.
- **Right in kind, wrong in place for 2 and 4.** The break is between two traversals of the
  *same* format. `script-function-callers.ts` walks the generator's own file and treats a
  forwarding function with no caller there (`g`) as closed, so `calledRenames` returns no
  finding and the name is renamed; `functionCallNodes` searches the root only in other files
  (`isOwnFile = false`). Neither asks the other.
- **Wrong for 6.** Not a cycle problem. A plain chain `ci.sh → a.sh → gen.sh` gives the same
  wrong "callers the tool cannot see" step: `siteOf` opens every forwarding site, and
  `runSitesOf` keeps that site after it has followed it, while `functionSitesOf` drops it
  (`yieldingNodes`). Two traversals in one file with two rules for one forward.
- **Wrong for 1a-1c.** No forward is involved. `action.yml` is not a file whose commands the
  command index reads (`isYamlCommandFile` lists CI folders, Compose and Taskfiles), so no
  caller edge exists. The net in `call-flag-accounting.ts` would find the call, but it skips
  files a reader has read, and the action file is read for its own generator runs.
- **Wrong for gr-two-callers-one-kept.** The Jenkinsfile caller is found, but only by the net,
  which runs after the decision: it can add a step, never keep the name. An ordering cause.
- **Partly right for jc-export-var.** The step side (`just-command-line-values.ts`) follows an
  exported just variable into the recipe; the keep side (`justfile-migration.ts`) keeps only a
  `{{f}}` paste. One edge, two rules: the caller gets a step and the recipe is renamed anyway.
- **Out of scope: `sourced-function-callers.ts`.** It answers another question (which values
  reach a body), not which words. It shares only "who calls this body".

So the shared cause is real but wider than forward rules: **callers are found, followed and
decided in separate places, and some are found after the decision.**

## The design

One graph, built once per project by the front-ends, read by one traversal, turned into
renames and steps by one decision. Front-ends emit facts; they never follow an edge and never
decide.

### Nodes: runnable bodies

```ts
type Body =
  | { kind: "script-file"; path: string }
  | { kind: "shell-function"; path: string; name: string; definedAt: number }
  | { kind: "manifest-script"; manifest: string; name: string }
  | { kind: "make-target"; makefile: string; target: string }
  | { kind: "just-recipe"; justfile: string; name: string }
  | { kind: "composite-action"; folder: string }
  | { kind: "image-entrypoint"; image: string }
  | { kind: "task"; taskfile: string; name: string }          // {{.CLI_ARGS}}
  | { kind: "reusable-workflow"; path: string }               // workflow_call inputs
  | { kind: "command-text"; path: string; at: number }; // a CI step, a Jenkinsfile line
```

`BodyId` is a branded string of the kind and its keys. A `command-text` runs itself: it is a
root that never gets a caller's words. A redefined function gives one node per definition;
`function-redefinitions.ts` binds each call to one, and a call it cannot bind is a
`dynamic-call` edge.

### Edges: calls with word parts

```ts
type Slot =
  | { kind: "from"; position: number }    // "$@" is from 1, "${@:3}" from 3, after shift 2
  | { kind: "at"; position: number }      // "$2"
  | { kind: "named"; name: string };      // {{f}}, $(F), inputs.x

type ArgPiece =
  | { kind: "written"; word: WordKnowledge; span: Span }   // from the lexer
  | { kind: "forward"; slot: Slot; isSplit: boolean };     // the caller's own words

interface Call {
  readonly from: BodyId;
  readonly to: BodyId;
  readonly at: Location;           // path:line, for the step
  readonly pieces: readonly ArgPiece[];
  readonly isEditable: boolean;    // the decision may rename flags here
  readonly edge?: OpenEdge;        // a part of the call the front-end did not read
}

interface BodyFacts {
  readonly entry: OpenEdge | undefined;   // who else may run it (below)
  readonly reads: readonly Slot[];        // the slots its generator words read
}
```

A forward is one piece kind for every format: `"$@"`, `$*` (`from 1`), `"${@:k}"` (`from
k`), `$k` (`at k`), just `{{args}}` of a `*args` parameter (`from 1`), just `{{f}}` or an
exported `f` read as `$f` in the recipe's own line (`named f`), make `$(F)` (`named F`), the
words npm passes after `--` and pnpm after the name (`from 1`), the words `docker run` appends
to an entrypoint (`from 1`), Task's `{{.CLI_ARGS}}` (`from 1`), `${{ inputs.x }}` in a
composite action or a reusable workflow (`named x`).

**Positions.** A call's pieces have positions 1, 2, … in order. A slot `at k` is filled by the
piece at position k, `from k` by the pieces at k and after. A piece whose number of fields is
not proven makes the positions after it unknown: a forward, and also an unquoted expansion
(`f $X -it`; an empty `$X` gives no field at all), `"${arr[@]}"`, a glob, a brace word. The
word knowledge (`fieldsOf`) says which pieces are proven to give exactly one field. A slot that
starts after an unproven piece is filled by that piece (a forward widened to start where it
does) and by every written piece after it, and it is **uncertain**. A slot `from 1` reads
every word, so every piece fills it wherever it stands: an unproven piece before a piece makes
that piece no less certain for it (`f $EXTRA "${@:2}"`, `f "$@" -it`). A `shift n` that runs
before the reading command in its frame adds n to the positions it reads, where the call gives
at least n words; a `set --` in the
body is a call of the body to itself made at the `set` (its words written, its `"$@"` a
forward), as `positional-sets.ts` reads it. After a `shift` that may not run or whose count the
tool does not know (a branch, a loop, `shift $n`), every positional word is open over all words of
the caller: `ownParameters` gives that one answer to the calls and to the generator.

**Finite slots.** Offsets grow in a cycle (`f() { f "${@:2}"; }` reads `from 2`, then `from
3`, …). One rule keeps the slots finite and the work linear: a slot past position
`MAX_POSITION` (16) is widened to `from 1`. It bounds the work only: a body has at most 64
states (16 `at` and 16 `from` slots, each at a flag place or not) for each list of `shift` counts
that reaches it, so the pass stays linear in the calls. A cap of 4 cost correct renames
(`gen "$1" "$2" "$3" "$4" "$5"`, `"${10}"`); 16 is past what a script passes by position, and the growth tests stay linear with it. The rule is by
position, not by the number of slots a body was asked for, so the answer does not depend on
the order of the questions. A widened slot is uncertain too: the summary of a question that
reaches one is not exact.

**Uncertain positions never edit.** Widening and unproven pieces only add words, so they can
add a step or a kept name, never lose one; but a word they add may belong to another command
(`f() { other "$1"; gen a.yaml "$2"; }` past the cap). Renaming it there would edit a flag of
that command. So the summary carries `isExact`: false as soon as a reached state is uncertain.
An old flag reached with `isExact` false never gives `rename-at-sites`: it keeps the name, with
a step at the site. The position rules are checked against bash 5 as the oracle, by a script
that prints the arguments the generator receives, as the other shell rules are. Main reads
every position as all words (`$2` and `shift` keep the name; `${@:2}` is `open-words`). The
positions lose no precision main has only because a `from 1` slot is filled by every piece
wherever it stands (above): without that rule a forward after an unproven piece
(`f $EXTRA "${@:2}"`, `f "$@" -it`) was uncertain and kept a name that main renames.

### One reading of words

Every reader of a word of a shell command goes through one function, `readWord` (the
`WordReader` of `word-reading.ts`, with the copies of `parameter-copies.ts`). It maps a word,
with its place in the text, to a closed union, matched exhaustively:

- `literal`: the word reads none of its body's parameters;
- `slot`: the word is exactly one slot (`"$1"`, `"${@:2}"`, `${1:-a.yaml}`, a variable that
  copies one, a make `$(1)`), with whether the shell splits it and whether it is one field;
- `open`: any other word that reads a parameter; it may hold any of the body's words, never
  none.

There is no fourth answer. The forms of a parameter expansion are one closed union too
(`parameterFormOf` in `shell-lexer/parameter-forms.ts`): positional, positional with a
default, open positional (`${1:+…}`, `${1:1}`, `${@:+…}`, `${!#}`), named, other. A form not
listed as exact is open; no regular expression outside that module says what a parameter form
means. A default that may give an option (`${1:--it}`) is not exact. A word that glues a
parameter to text (`"$1.yaml"`) is open: a caller's `--flag=x` gives `--flag=x.yaml`. Whether
an open word may be an old flag is the question of "Flag places" below, not of the reading.

A **copy** is a variable whose value is one exact parameter: `s=$1`, `local`, `declare`,
`readonly` or `export` of it, `${1:-d}`, `args=("$@")` read as `"${args[@]}"`, `a="$@"` or
`"$*"`, and the name of `for x in "$@"` or `for x`. A use of the copy reads the slot at the
assignment, moved by the shifts before the assignment, so a `shift` between the assignment and
the use does not move it. The copy is a slot only where the one set that reaches the use
(`variable-reach.ts`) is in the same frame as the use and its value is one exact parameter;
where more than one set reaches it, or one that cannot be ordered against the use (a branch, a
loop, another function, `read`, `mapfile`, `printf -v`, `eval`), the word is open. A use whose
every reaching set is a written value is literal. An element write (`args[1]=-it`,
`args[i]+=x`) changes the array in a way no set of it shows, so every use of that name is open.

The exact reading of a copy answers before the argv rule (`word-knowledge.ts`, through
`readsCopiedSlot`): a word that copies a slot is a caller's word, decided by the graph as the
slot itself is, so `s="$1"; gen "$s"` gets the same answer as `gen "$1"`. Two rules never answer
one word.

**Frames.** One function, `parameterFrame`, gives the frame of a command: the subshells,
`sh -c` scripts and function bodies around it, up to the one that owns its parameters (a
script, a function, an `sh -c` script). A `shift` or `set --` changes a command's parameters
when its frame is in that chain and it runs before the command; it is sure when it runs on
every path of its frame and not in a loop of the frame. So `( shift; gen "$1" )` reads `at 2`,
and `( shift ); gen "$1"` reads `at 1`. `shift` and `shift 1` move the position. Given one word,
bash fails `shift 2` and drops none (a POSIX shell exits), so what it drops depends on the
callers: the slot keeps the count, and each call answers it ("Stage 2 as built"). The shifts of a
frame are counted once, in text order, with running totals (`positional-sets.ts`); a place looks its total up by binary search, so a
file of N copies each after a `shift` costs N log N, not N². A command inside nested `sh -c`
scripts belongs to the innermost one, whose `$1` is the first word after its own `$0`.

A caller that sets a slot writes it: `just f=-it gen` is a call with a `written` piece in slot
`named f`; `make gen F=-it` the same for `F`; `with: {x: -it}` of a `uses: ./gen` step the
same for `x`.

### One reading of writes

What a command writes has one reader too, `commandWrites` (`shell-policy/command-writes.ts`):
a command maps to its known writes (sets with values, empties, `local` names, ends, and the
functions it may call) or to `unknown`, any name. The copy reading (`parameter-copies.ts`), the
reach of sets (`variable-reach.ts`) and the events of a text (`variable-events.ts`) all ask it;
no reader keeps its own list of writing commands. An element write counts as its array.

- The words write as they expand: `${v:=x}`, `${v=x}`, `${a[1]:=x}` and an assignment in
  arithmetic, in any word of any command (`word-writes.ts`). Single-quoted parts are skipped.
- Every builtin of bash 5 has one entry that says what it writes (`builtin-writes.ts`), and
  `nothing` is stated on purpose; a test asks the oracle bash (`compgen -b`) and fails on a
  builtin with no entry. The declaration builtins (also an operand the shell unquotes into an
  assignment, `declare 'v=-it'`, `declare "v+=x"`), `read`, `mapfile` (and the function or
  code of its `-C` callback), `getopts`, `printf -v`, `wait -p`, `compgen -V`, `let`, `unset`,
  `cd` and the folder stack write; `fc`, `jobs -x` and `compgen -F`/`-C` run code. A quoted
  name is read as the shell unquotes it; a computed one (`read "$n"`, `declare "$n=x"`) is
  `unknown`.
- The attributes a text gives its names (`variable-attributes.ts`) change every write of them
  (`attributed-writes.ts`): a write through a name reference writes its literal target, or any
  name where the run computes the target; a set of a cased name (`-l`, `-u`, `-c`) gives no
  value the tool reads; a set of an integer name (`-i`) that is no plain number may write any
  name. `select` writes REPLY too, and `${ …; }`, `${| …; }` may write any name.
- A source the tool does not read and an eval of text the run gives are `unknown`.
- A command whose name a function, an alias or `enable -n` takes over runs that, not the
  builtin (`builtin-replacements.ts`): a function call writes what its body writes, anything
  else is `unknown`. After code the tool does not read (an unread source, an open eval, an
  alias or `enable` of a computed name), every later command and every function body may be
  replaced. The same rule answers `shift` and `set` (`positional-changers.ts`) and package
  script calls (`manifest-calls.ts`).
- An external program cannot write a shell variable. A program the run names (`$f`) runs only
  external programs where every value of its name is a literal whose first word is no
  function and no writing builtin, set on every path before it (`computed-programs.ts`). A
  value that starts with a writing builtin (`f=read`) is `unknown`; any other may name each
  function of the text, so it is a maybe call of any of them: one event, which one summary of
  all bodies (`function-effects.ts`) answers as a sourced file's effect, so N such calls beside
  N functions cost N + M, not N × M; after a source or unshown code it is `unknown`.
- A `trap` action on any signal but the end of the shell runs between any two later commands
  (`deferred-writes.ts`): the names its commands write, or any name for an action the run
  gives or one that may run a function of the project, are open at every use after the trap.

What a command runs writes after its words expand, so its own words (and the PATH that finds
its program) read the values before it; a word's own write applies from that word on. A copy
is exact only when no unknown write and no second write can come between it and the use.

### Flag places

A word the tool does not see (a caller it cannot see, an open word of a seen caller, a copy of
a parameter, a word of a text line) needs a step only where an old flag could get through it to
the generator. One predicate says where, in `call-graph/flag-places.ts`; parameters, their
copies, the open words of seen callers and text lines all ask it, and no other module repeats
it. All three must hold:

1. **The word stands at a place where the generator takes a flag** (`isFlagPlace`): not the
   value of an option that takes one (`-o "$out"`, `GENERATOR_VALUE_OPTIONS`), not the
   spec's place (the first literal positional word, else the first positional word), and not a
   word after a literal `--`, which ends the options. A word the shell may split (unquoted
   `$1`, `"$@"`) may fill any place, so its own place does not rule it out (`mayGiveFlag`).
2. **Its literal parts do not rule a flag out** (`mayHoldUnseenFlag`): only a literal start
   that cannot begin an old flag spelling does (`"specs/$1.yaml"`, `"build/$x"`). The old
   spellings are the keys of `FLAG_RENAMES` and the `-` keys of `LONG_OPTION_RENAMES`. A `/`
   or a file extension later in the word rules nothing out: a caller's `--redoc=conf` makes
   `"$1/redocly.yaml"` the old flag `--redoc=conf/redocly.yaml`, and any option may be written
   `--name=value`. A variable word (`"$want"`) is read by every value that reaches it
   (`ParameterCopies.hiddenFlags`, `hidden-flags.ts`): a literal value is a flag only where it
   starts with `-`, an open value by this rule, and a value from outside the file may be
   anything. After a command that may set any name (`run "$@"`) it is not known which sets reach
   a use, so any set of the name in the text, or a value from outside, may (`writtenHides`):
   `run npm run gen -- -o "$F"` with `F=-it` gets the same step as without `run`. Each value has two answers, one read whole and one for the fields the shell splits
   it into: `F="b.yaml -it"` hides a flag in `$F` and none in `"$F"`. A quoted word keeps both,
   since the body it reaches may split it (`$1`); the site then answers by the reading that
   holds there (`ReachedSite.edge`, `splitEdge`). Where the file sets IFS, an old flag anywhere
   in the value counts. The
   argv rule asks the same predicate for an open free word (`argv-roles.ts`), so a word ruled
   out here keeps the rename there too.
3. **The command is known to run the generator** (`GeneratorRun.isKnown` in
   `script-findings.ts`): a literal generator, a variable whose every definition runs it, or a
   variable one of whose values in the file names it (`GEN="npx openapi-typescript"` in one
   branch): the tool renames that value, so a caller's old flag may meet the new name. A
   variable whose values come from the run alone (`"$PROTOC"` from the environment, `$(which
   x)`, `$(MAKE)`) is renamed nowhere, so its unseen words need no step.

The pass asks each slot with its place (`AskedSlot`): a state is (body, slot, place). At a
place that is not a flag place, an open edge, the entry of the body and the open words of a
call add nothing; a literal old flag a caller writes there still counts, wherever it stands
(`f -it a.yaml` renames `-it`, since bash gives the generator `-it` there whatever the place
would be), and so does one that a value of the file writes (`F=-it` and `-o "$F"`, `HiddenFlag`
`flag`). A written word whose literal parts rule a flag out gives the site no edge, and a
generator word whose literal parts rule a flag out asks no slot at all. A package script asks
the same place: its appended words are slots of its generator (`appendedSlots`), of which the
first may be the spec or the value of its last option, so `npm run gen -- "$1"` into a script that
takes the spec there gives no step. The value of an option among the words of a call
(`npm run gen -- -o "$OUT"`) is no flag place either (`slot-filling.ts`), but only where both
words are proven to reach the generator next to each other: the slot is asked `isInOrder`, which
a forward keeps only where it gives all the words as they stand (`"$@"`, `keepsOrder`). A body
that may take the option for itself (`[ "$1" = -o ] && shift`), pick one word (`"${@: -1}"`) or
run once for each word (`for a in "$@"`) does not keep it, and `"$OUT"` is an open word again.

A document (Markdown, reStructuredText, AsciiDoc) is read through its code only
(`application/document-code.ts`): a code span, a line of a fenced block, the command of a `$`
prompt, each read whole. Prose around a code span is no caller, and a span that names a script
without running it (`` `gen.sh` ``) is no call.

### Commands among the words

A call may write another command among its words: `run npm run gen -- -it` with
`run() { "$@"; }`, `bash retry.sh pnpm gen -it`, `docker compose run web npm run gen`. A word
that names a script file was always read as a call of the file, whatever the program before it;
`word-runners.ts` gives the same to the other targets. The first word that names a package
manager or a task runner starts a command that is read as if the caller wrote it alone
(`ProjectCommand.innerAt`), and each word after a function that runs its words may be the name of
another function (`TextCall.isInner`). A function of the text runs its words where a command of
its body has an expansion as its program (`"$@"`, `"${cmd[@]}"`), evaluates them, or gives them
to one that runs them; another program may always, but for the builtins and the few programs
that take their words as data (`echo`, `grep`, `git`). The words of a quoted message
(`warn "pnpm $a differs"`), which the reader takes for a command only because it does not know the
program, are not asked. The graph has no special case for it: these are calls like any other, never
sure, so an old flag there keeps the name with a step.

`entry` is one exhaustive match over `Body["kind"]`, in one module: a script file and a
composite action may be run by anyone (`no-visible-caller`); a manifest script is closed
unless it is a `bin` or its manifest is unread (today's `manifestEdge`); a shell function is
closed when every file that names its file is a read sourcer (today's `isKnown` of the sourced
graph); a just recipe and a make target are closed except for names set outside (MAKEFLAGS,
`-e`, an unread just module); an image entrypoint is open to runs outside the project.

### Front-ends emit only nodes and edges

| Front-end | Reads with | Emits |
|---|---|---|
| shell | lexer, parser, InvocationFinder, `variable-calls.ts`, `positional-sets.ts` | script and function bodies; calls by path, by function name, `sh -c`, aliases; xargs/`find +` as `open-words` |
| manifest | `ScriptCallIndex`, `manager-invocations.ts` | script bodies; manager calls with npm `--` / pnpm forwards |
| make | make parser, `make-calls.ts`, `make-call-targets.ts` | target bodies; make calls, command-line names as named slots |
| just | `just-passing-recipes.ts`, lexer holes | recipe bodies; `just` calls, `{{x}}` and exported variables as slots |
| YAML (CI, Compose, **composite actions**, **reusable workflows**) | `yaml-callers-reach.ts`, `ciCallers.commandStrings` | `command-text` roots; `uses: ./dir` and job-level `uses: ./.github/workflows/x.yml` calls with `with:` slots |
| Taskfile | the Taskfile reading of `yaml-file-reach.ts` | task bodies; `task x -- …` calls, `{{.CLI_ARGS}}` as `from 1` |
| image | `container-run-calls.ts`, `image-entrypoint-kinds.ts` | entrypoint bodies; `docker run` calls |
| unmodelled text (Jenkinsfile, Tiltfile, Bazel, other) | the lexer, on each line that names a body and on each quoted part of it | `command-text` roots; a naming line it cannot read as a run is an `unread-site` call |

The front-ends reuse the existing readers: no new scanner, no mask, and the word split of
`callerSitesIn` and of `call-flag-accounting.ts` is deleted.

**Unmodelled text fails closed.** A file that names a body (its path segment, the way
`callerSitesIn` finds the files today) and that no front-end models is read line by line: a
line where the lexer finds a run of the body gives a call with its words; a line that names the
body and is not such a run (a Bazel `srcs = ["gen.sh"]`, a quote the line does not close, a
name inside a word) gives an `unread-site` call at that line. It is never silent. This is what
`callerSitesIn` does today with its own word split (`isListElementAt`, `isCut`), now with the
lexer; the count of steps it adds or removes on the real repositories is part of the stage 1
gate (it replaces `callerSitesIn` there).

**A line is read whole.** Stages 2 to 4 follow the same rule for every text they read as
lines. The reader reads the line as it is and the text inside each of its quoted parts, and
joins the runs all of them give, once each by place; no part decides the line alone, and a
comment is no run (`os.system('bash gen.sh -it')  # runs gen.sh` is read at its quote). A quoted
part that the text continues after its closing quote (`'bash gen.sh ' + flags`,
`'… %s' % flags`, `'…{}'.format(flags)`, `sh 'bash gen.sh ' + flags` in a Jenkinsfile), a part
with a prefix glued to its opening quote (`f'…'`), and a part the line does not close are open:
their runs are `unread-site` calls, as the words after the quote reach the run unread. A part
is closed only where the line ends after its quote or goes on with `,`, `:`, `;`, `)`, `]` or
`}`. A run in such a text is any word that names the body, with the words after it: the line
need not be a shell command (`- run: bash gen.sh -it`).

### Values that reach a body without a forward piece

Some words reach a body through its environment, not through the call's arguments. Each kind
has one owner:

| Path | Owner | Why |
|---|---|---|
| a slot the body's own text reads: `{{f}}`, an exported just `f` read as `$f` in the recipe's own line, `$(F)` in the recipe, `inputs.x` | the graph (named slot) | the call that sets it is a call of this body |
| a make command-line name through a sub-make (`$(MAKE) -C sub gen`) | the check at the exit of the plan (`call-flag-accounting.ts`): a call that gives an old flag to a variable of a target that runs the generator gets a step | make is not in the graph ("Decided: no make and image front-ends") |
| MAKEFLAGS, `make -e`, `$ARGS` after make | the make front-end: an open part of the call (`open-words`), as `make-command-line-overrides.ts` reads it today | the names are not known |
| an exported just variable, a CI `env:`, an `export` in a script, read by a grandchild script (`bash gen.sh` reads `$f`) | `value-readers.ts` and the word knowledge of the reading script: a variable the script does not set is open, so the name is kept with a step at the reader | the reader is another body; the graph would need environment flow, which is the value question |
| a variable of the body that holds a parameter of the body: `s=$1`, `local o="${2:-}"`, `args=("$@")`, `for x in "$@"`, `printf -v f %s "$1"` | the graph, through `readWord` ("One reading of words"): a copy of one exact parameter is a forward of the slot at its assignment; any other is open | the value is the body's own parameter, which only its callers give |
| the words of an alias use, which bash appends to the alias's value | the graph: the value's last command gets a forward `from 1`, and the uses are its calls | the use is the call |
| a file sourced with no words (`. ./lib.sh` in `f`), or piped into a shell (`cat gen.sh \| bash -s -- -it`) | the graph: the sourced file reads the parameters of the body that sources it, after its shifts; the piped file is a call by the shell's command | bash runs the file with those parameters |

No case is decided twice: the graph never reads a variable of a body that its own call does
not set, unless the body sets it from its own parameters; the value side never reads a slot. No
case is decided by nobody: an unset variable is open in the word knowledge, whatever sets it
outside, and a variable set from a parameter is a slot or open, never literal.

### The exit check

`call-flag-accounting.ts` shrinks to the exit check of ADR-048 "Accounting". When it finds a
call of a renamed body that passes an old flag and has no step, the user gets the
`caller-arguments` step at that call, as today, and the `--log` records it as a tool bug (a
call the graph missed). The step is never replaced by the bug report. Every part a front-end does not
read is an `OpenEdge` on the call (round 27): an unread manifest, a cut quote, an expansion
after make, a module just loads, a word the lexer marks open.

### The one pass

```ts
function callerReaches(graph: CallGraph): CallerReaches;   // once per project

interface CallerReaches {
  /** The summary of the words that reach a slot of a body. */
  readonly summaryOf: (body: BodyId, slot: Slot) => ReachSummary;
  /** The sites, each once, with the flags its written words hold. */
  readonly sites: readonly Site[];
}

interface ReachSummary {                       // a constant size, joined by union
  readonly flags: ReadonlySet<OldFlag>;        // of the five flag renames at most
  readonly refusal: Site | undefined;          // the first site, in path order, with one
  readonly open: LocatedEdge | undefined;      // the first open, in path order
  readonly isCyclic: boolean;
  readonly isSplit: boolean;
  readonly isAllEditable: boolean;
  readonly isExact: boolean;                   // no widened or uncertain position reached
}
```

The pass runs once for the whole project, not once per generator: G generators at the end of
one chain of N bodies cost N + G, not G·N (the square that round 21 removed from
`sourced-caller-graph.ts`).

1. **States and their edges.** A state is a pair (body, slot). The pieces of every call are
   indexed once by (callee, slot) they fill: the positional pieces by position, the named ones
   by name. A state reads only the pieces of its own key, so a Makefile with N names and N
   calls is read in N + N, not N·N. An open part of a call is kept once per call: it joins the
   summary of every state of its callee (one join per state, through a callee-level summary),
   and its step is made once.
2. **Components.** Tarjan's algorithm, with an explicit stack, condenses the state graph into
   strongly connected components; a component with more than one state or a self-edge is
   cyclic.
3. **Summaries.** The components are visited once in topological order, callers first. A
   component's summary is the join of its own written pieces, the open parts of the calls into
   it, its bodies' `entry` edges, and the summaries of the components it forwards from.
4. **Sites and steps.** A site is a call that writes pieces into a reached state. Each is made
   once with its flags, and its step is made once, owned by the first generator in path order
   that reaches it; another generator that the site reaches names it through `refusal`.

A followed forward is never a site and never an open: that removes the wrong steps of case 6.
The pass is built lazily, on the first question a reader asks, and only when some generator
reads a slot.

### The one decision

```ts
type CallerDecision =
  | { kind: "rename"; steps: readonly ManualStep[] }          // no old flag known
  | { kind: "rename-at-sites"; findings: readonly Finding[] } // flags renamed with the name
  | { kind: "keep"; refusal: CallerFlags; steps: readonly ManualStep[] };

function decideCallers(summary: ReachSummary, generator: GeneratorUse): CallerDecision;
```

The decision reads only the summary, so it costs the same for every generator. The flags it
renames at sites are the edits of the sites themselves, each made once: a site and the states
it fills are linked ends in `decideGroups`, so a site that two generators reach is renamed only
when both decide `rename-at-sites`.

- An old flag that a site passes, at a site that is not editable, through a cycle, or through
  a split forward the tool cannot split, keeps the generator's name: `keep`, a step at each such
  site with `keptAt`, as `callerRefusal` and `withKeptAt` do today.
- Old flags at editable sites only, all reached alone (`isOnlyReader`, whole words, no cycle)
  and at exact positions: `rename-at-sites`, one atomic change with the name (`proven-rename.ts`
  builds the proof). Only the sites that pass an old flag are asked: a caller with other words
  (`npm run gen -- --enum` in ci.sh) never keeps the name, and one the tool cannot see past gets
  its step beside the rename.
- The kept name, the flags its step lists and the renames come from one answer of the summary, a
  `FlagReach` for the words as written and one for the fields the shell splits them into: the
  first site that passes an old flag, and whether all that do may be renamed.
- No old flag seen: `rename`, with one `caller-arguments` step per open, naming its edge.

The decision is a member of the body's group in `decideGroups`; the generator, its body and
every site are one group, so a caller in another format refuses the whole chain (case gr). It
replaces the `callerRefusal` calls of `just-run-callers.ts`, `image-run-callers.ts`,
`caller-groups.ts` and `json-command-migration.ts`. The step texts stay those of
`flag-step-messages.ts`.

The graph is built before any decision, lazily and once, only when a generator reads a slot
(as `scriptCallerSites` does today with `isReader`), so a project without forwards pays
nothing.

## Alternatives and costs

| Option | Source change | Fixes the 11 cases | Cost later |
|---|---|---|---|
| Leave as is | 0 | no: 10 fail open, 1 wrong reason | each new format pair is a new join; rounds 24-29 each found some |
| Smaller: patch the joins | about +200, deletes nothing | yes, one patch each | six traversals stay; `{{x}}` must be copied into the text scanner (a copied rule, forbidden); the net still runs after the decision |
| One graph (this design) | about -1,000 net, five stages | yes, by construction | one traversal, one decision; a new format is one front-end |

The smaller option patches: the action file as a command file (+5), the own file in
`functionCallNodes` and an outer lookup in `calledRenames` (+25), `yieldingNodes` for script
runs (+25), `{{x}}` in `callerSitesIn` and `ScriptCallIndex` (+40, copied rule), the net before
the decision (+60), the export rule in `justfile-migration.ts` (+30). It is one or two days.
It fixes today's list and keeps the cause: the next pair of formats breaks the same way.

A full merge is worth it for the word question (shell, manifest, just, YAML, image, make).
It is **not** worth it now for `sourced-function-callers.ts`: it answers a value question, and
the graph would only give it its list of callers. That is an optional last stage.

## Migration plan

Each stage is one commit that adds its part and deletes what it replaces. The gate of each
stage:

- all tests: lint, the 8 shards, the mix check, `vitest.growth.config.ts`;
- growth tests with linear work (< 6× from N to 4N) for chains and cycles of N bodies in each
  new edge kind: scripts, functions in one file, recipes that pass `{{args}}`, npm scripts,
  composite actions; N generators at the end of one shared chain of N forwards; a cycle of
  offset forwards (`"${@:2}"`);
- the 696 real repos against main: 0 crashes, 0 lost renames, and every step added or removed
  explained in the stage's note in ADR-048;
- branch coverage of `src/application` ≥ 90%.

| Stage | Adds | Deletes | Fixes | Lines (+/-) |
|---|---|---|---|---|
| 0 | the acceptance cases as tests (expected outcomes above; each open one an expected failure keyed to its stage); the growth cases | nothing in `src/` | none | 0 / 0 |
| 1 | `call-graph/` model, the one pass, `decideCallers`, `entry` table; shell front-end with positions; unmodelled-text reading of the files that name a script | `script-run-callers.ts`, `callerSitesIn` of `script-run-flags.ts`, the walks of `script-function-callers.ts` and `shell-callers.ts` | 2, 4, 6, chain control, p3 | +600 / -950 |
| 2 | manifest and just front-ends | `manifest-script-callers.ts`, `just-run-callers.ts`, `just-command-line-values.ts`, the forward part of `package-script-sites.ts`, the paste-only keep rule | 3, 3b, jr-via-script, jr-via-npm, jc-export-var | +250 / -320; redone as +1,100 / -600 ("Stage 2 as designed") |
| 3 | YAML front-end with composite actions and reusable workflows; Taskfile front-end; unmodelled texts as callers of manifest scripts and make targets | `call-flag-accounting.ts` except the exit check (~40) | 1a, 1b, 1c, gr, p7 | +320 / -290; redone as +2,200 / -440 ("Stage 3 as built") |
| 4 (not built) | make and image front-ends, sub-make forwards | `make-command-line-callers.ts`, `passed-on-calls.ts`, the caller half of `make-command-line-overrides.ts`, `image-run-callers.ts` | p4 sub-make | +280 / -530 |
| 5 (optional) | the caller list of a shell function from the graph | the caller half of `sourced-function-callers.ts`, `sourced-caller-graph.ts` | none | +60 / -200 |

Expected size: the caller mechanisms go from about 2,860 lines to about 1,840 (about 1,430 new
in `call-graph/` and the front-ends, about 410 kept rules: positional sets, split fields,
aliases, make name semantics, the exit check). `src/` goes from 73,236 to about 72,200 lines,
±300. On the real corpus, stage 1 is expected to remove the "callers the tool cannot see"
steps at followed forwarding scripts and to add keeps where a same-file forward reaches a seen
caller with an old flag; stage 3 to add keeps where a composite action or an unmodelled text
passes an old flag.

### Decided: no make and image front-ends

Stage 4 was to put make targets and image entrypoints into the graph. It is not built:

- *Reason.* Almost no case of it is silent (the limits are below). A Makefile that reads a name its
  command line may set keeps the generator's name, with a step there and one at the call. Where the
  make call reaches the target through a sub-make, and where a Dockerfile `RUN` calls a script over two lines, the generator is
  renamed and the exit check gives the call a step that says which flag to rename
  (`test/application/call-graph-acceptance.test.ts` holds the step, its line and the texts). The
  graph would only make some of these renames itself.
- *Limits, silent.* Where a make call reaches the target through a sub-make and the sub-make's Makefile
  sets the variable too, nothing is said of a value from the environment (`export F=-it` and `make -e
  gen`) or of one the tool does not know (`make gen F=$X`): the exit check reads only the flags that
  the call writes (`make F='-it --enum' gen`).
- *What stays.* `make-command-line-callers.ts`, `passed-on-calls.ts`, `image-run-callers.ts` and the
  make half of the exit check, which other parts of this document call "until stage 4".
- *What would change it.* A real project with a mixed run through make or an image and no step.

### Stage 1 as built

- `src/domain/call-graph/`: slots and pieces (`caller-slots.ts`), bodies and calls
  (`graph-calls.ts`), the graph and its memo (`caller-graph.ts`), the one pass
  (`caller-pass.ts`), the summaries (`caller-summary.ts`), the shell front-end
  (`shell-calls.ts`, `shell-call-pieces.ts`, `shell-graph-source.ts`) and the unmodelled-text
  reading (`text-line-calls.ts`). The decision is
  `shell-policy/graph-caller-steps.ts`; the project wiring is
  `application/project-caller-graph.ts`.
- An `sh -c` script word is its own body (`held`): its calls are the words after `$0`, and its
  entry is open (`no-visible-caller`), or `open-words` when xargs, parallel or `find -exec +`
  appends words. It replaces the `sh -c` walk of `shell-callers.ts`.
- `rename-at-sites` needs every site in the generator's own file: a site in another file keeps
  the name with steps, as before stage 2 gives the other front-ends one edit plan.
- A forward in a body that nothing calls (a top-level `"$@"` of a file read as text) is a
  `no-visible-caller` edge at that call.
- In a file that is not a manifest, a quoted list element naming a script is `unread-site`. A
  line that names a function and does not run it gives nothing: a function name is a common
  word, and a non-shell file cannot call a shell function.
- Words are read once (`word-reading.ts`, "One reading of words"): a word is literal, an exact
  slot or open. Copies of parameters (`local s="$1"`, `args=("$@")`, `for x in "$@"`) are read
  by `parameter-copies.ts` over the variable reach of `variable-events.ts`; the forms of a
  parameter are named once in `shell-lexer/parameter-forms.ts`, and a test
  (`one-parameter-reading.test.ts`) fails on any other regular expression that reads them.
  The frame of a word (script, function, `sh -c` text) comes from `positional-sets.ts`, and
  the body that owns a call from `shell-bodies.ts` (`owningFunction`), so a `$( )` in a
  function reads that function's parameters. A make or just hole (`$@`, `$*`, `$<`,
  `$(1).yaml`) is never a parameter of the shell body: make's automatic variables name the
  target, and a make argument is read by the make template reading.
- Aliases and sourced files are front-end edges (`appended-calls.ts`): bash appends the words
  of an alias use and of `. lib.sh -it` to the body, so they are a forward `from 1` of the
  value's last command or of the sourced file. The alias walk of `shell-callers.ts` is gone. A
  script fed to a shell (`cat gen.sh | bash -s -- -it`, `fed-scripts.ts`) is a call of that
  script.
- The xargs and `find -exec +` input stays a step of `script-findings.ts` (`inputSteps`): those
  words are appended to the generator command itself, not passed from one body to another, so
  there is no edge to draw.
- `caller-groups.ts` stays: it is main's grouping of steps by caller for the report, and only
  its function link changed (8 lines). It decides nothing.
- `caller-graph.ts` keeps no cache of its own: the one pass reads each (body, slot) state once,
  and `listed` keeps each site once. The first version had both; the cache was the same set.
- A text line is read whole (`text-line-calls.ts`): its own runs and the runs of each of its
  quoted parts are joined, and a part continued after its closing quote, a comment, or a part
  that is not closed is `unread-site`. Stages 2 to 4 read their texts by the same rule.
- A quoted part is a host-language string literal (`host-code-literals.ts` since stage 3, one decoder):
  `\"`, `\'` and `\\` are decoded to their characters, a tripled quote reads to the same three,
  and any other escape or a `#{` interpolation makes the part open (`unread-site`), never read
  raw. So `execSync("bash gen.sh \"-it\"")` gives `gen.sh` the word `-it`. Each decoded
  character keeps its offset in the line, so a location points at the line's own text.
- A comment line (`#` in shell scripts, Python, Ruby, Perl and YAML; `#!` is no comment) is no
  caller, in the graph and in the exit check alike.
- An `sh -c` script held in a project file whose words are all visible is a seen call: its edge
  is the appended words' edge, not `no-visible-caller`.
- Lines: `src/` +2,273 / -1,259 against main (planned +600 / -950). The new part is larger
  than planned: the front-end keeps per-call positions, the held bodies, the unmodelled-text
  reader, and the one word reading with copies and frames (about 400 lines, from the third
  review).
- The flag places of the fourth review ("Flag places") add `flag-places.ts` and
  `variable-uses.ts` (170 lines) and change 17 files by +419 / -187.
- Gate: on the 696 real repositories, 0 crashes, 0 lost and 0 gained renames against main.
  8 `caller-arguments` steps of main go (a parameter that is the spec, or a program known only
  at run time) and 1 is added (ADR-048, fourth review, lists each with its line). Against
  rc.16 the counts are main's with those changes. A random check runs 1,290 generated projects
  in bash 5 before and after `migrate --write`: main has 7 runs where the generator gets a
  mixed name and flag with no step at that place, this stage none.

### Stage 2 as designed

The manifest and just front-ends add bodies and calls to the one graph, and the generator in a
package.json script or a just recipe is decided by `graph-caller-steps.ts`, as in a shell
script. Today each of them has a walk of its own with its own forward rule; the acceptance
cases of this stage are in `test/support/runner-call-cases.ts` and the just rows of
`call-graph-cases.ts`.

Where the build differs from this plan, "Stage 2 as built" says so and is the rule.

**Walks that go away** (lines on main 91d49cee):

| Walk | File | Lines |
|---|---|---|
| the script-to-script walk `ScriptCallIndex.callers`, `passingNames`, `scriptCaller`; the index that resolves a call to its manifests stays | `domain/package-script-sites.ts` | ~50 of 189 |
| the appended-word probes: `appendedReach`, `takesUnseenFlags`, `passedOnTo`, `passersOf`, `passingTo`, `receivers`, `openReceivers`, `passedTo` | `domain/package-scripts.ts` | ~110 of 213 |
| `outsideCallSteps` and the `outsideCallers` / `manifestCallers` surroundings | `domain/json-command-migration.ts` | ~35 of 250 |
| `manifestScriptCallers`; its `passesMakeNames` moves unchanged to the make owner of stage 4 | `application/manifest-script-callers.ts` | 74 |
| `manifestEdge`, `manifestScriptCalls`, the manifest branch of `runsOf` | `application/project-caller-graph.ts` | ~40 of 207 |
| the steps and refusals of calls between scripts, `scriptCallSteps`, `scriptCallRefusals`, `reachesGenerator`, `givenFlags`; the renames of written flags in the same manifest stay as the edit plan of `rename-at-sites` | `shell-policy/script-call-findings.ts` | ~100 of 190 |
| `justRunSteps`, `passingRecipes`, `justRunStep` | `application/just-run-callers.ts` | 106 |
| `justCommandLineValues`; its option table moves to the just call reader | `domain/just-command-line-values.ts` | 82, ~25 kept |
| the paste-only keep rule, `pastingLines` and `keptInSpans` of a just call | `domain/justfile-migration.ts` | ~25 of 294 |

About 600 lines go. The make-names step of a script (`namePassingScripts`) is a make edge and
stays for stage 4.

**Manifest front-end** (`call-graph/manifest-calls.ts`):

- *Bodies.* `manifest:<path>:<name>`, one per script of each manifest the tool reads.
- *Body text.* The script string is a shell text (`ShellCalls`, not a whole file). The package
  manager appends the call's words to the string, so they reach its last command
  (`lastTakesAppended`): that command gets one more piece, a forward `from 1` of the body, not
  split, with no proven number of fields. A generator command there reads the slot as it reads
  `"$@"`, at a flag place. A script that runs `bash gen.sh` is a call of `script:gen.sh` from
  the body, with that forward last; a script that runs `npm run gen -- -it` is a call of
  `manifest:…:gen` from the body. This replaces the probes and the script-to-script walk.
- *Calls into a body.* Each command that runs the script through a package manager, resolved to
  its manifests by `ScriptCallIndex` as today. In a shell file the shell front-end reads the call
  with its words, so `npm run gen -- "$1"` in a function is a forward of the function's slot 1
  and the graph follows it to the function's callers. In any other file the passed words are
  written pieces, read by the one word reading (an expansion is open).
- *Pieces by runner* (`manager-invocations.ts`). npm drops the first `--` and passes the words
  after it, and the operands before it (npm docs, `npm run-script`); an expansion before the
  `--` may be read by npm as its own option, so it is a piece with no proven number of fields.
  pnpm passes every word after the name, `--` included, from version 7 (pnpm changelog 7.0.0):
  a written piece of one field. yarn and bun pass every word after the name, but yarn 1 and bun
  drop a `--` that yarn 4 passes: it is a written piece of zero or one field, so the positions
  after it are not exact. A runner's own option after the name (bun's `--watch` before the name only) is read as
  today.
- *Entry.* Closed, as decided above, except: a script of `bin` is `no-visible-caller`; an
  unread manifest is `unread-site`; and a script whose last command ends with `--` is
  `no-visible-caller`. The decision: an author writes a trailing `--` only for words a run
  appends, and the project shows no such run when it has none (a run by hand,
  `npm run gen -- -it`). On the 696 repositories, 20 manifests have such a script and none of
  them runs the generator in it.

**Just front-end** (`call-graph/just-calls.ts`):

- *Bodies.* `recipe:<justfile>:<name>`; its texts are the recipe lines that `just-scripts.ts`
  gives the policy today, with their holes.
- *Slots.* A parameter by position: `gen a b *rest` reads `a` at 1, `b` at 2, `rest` from 3.
  A hole `{{rest}}` is a forward of that slot that the shell splits; `$rest` of an exported
  parameter is the same forward read by the shell. A file variable that a call may set
  (`{{flags}}`, an exported `flags` read as `$flags`) is the `named` slot of the design
  (`named flags`), which the pass reads without positions: a named slot is never shifted and
  fills only itself.
- *Calls into a body.* `just r a b`, `just x=v r`, `just --set x v r` in any file, and a recipe
  line that runs `just r …` (case 3b). The words after the recipe name fill its positions; an
  override fills the named slot of its name; a name past the first recipe ends the call's words
  for that recipe.
- *Entry.* Closed, except a recipe name no justfile defines and an unread module
  (`unread-site`), as `passingRecipes` reads them today.

**Shift.** A `shift n` with n > 1 at a sure place drops n positions where every seen call of the
body gives at least n words of proven fields before any unproven piece and the entry is closed.
A call with fewer words keeps all of them: bash shifts nothing when n is greater than `$#`. The
shift in a function after a source is read with the functions of the sourced files the graph
knows, so a sourced file that defines no `shift` leaves the builtin.

**Estimate.** The plan said +250 / -320. Stage 1 added 2.3 times its planned lines (the
per-call positions and the one word reading were not in the plan), so this estimate counts the
parts one by one: manifest front-end ~350, just front-end ~300, named slots in
`caller-slots.ts` and the pass ~120, the decision for manifest and recipe bodies in
`graph-caller-steps.ts` and its wiring ~250, shift by n ~60: about **+1,100 / -600**. The real
corpus is expected to change where a script passes a function's or a recipe's words on: keeps
with steps at the calling line in place of a generic step, and renames in place of steps where
a position proves the old flag does not reach the generator.

### Stage 2 as built

- *Manifest front-end* (`call-graph/manifest-calls.ts`, `application/manifest-graph-calls.ts`).
  Each script is a body, and the generator in it is decided by `graph-caller-steps.ts`.
  `package-scripts.ts`, `manifest-script-callers.ts`, the script-to-script walk and the
  appended-word probes are deleted.
- *Just front-end* (`call-graph/just-file.ts`, `just-names.ts`, `just-command-line.ts`,
  `just-calls.ts`, `application/just-graph-calls.ts`). Each recipe is a body; the runs of its
  lines are shell texts with holes. `just-run-callers.ts`, `just-command-line-values.ts`,
  `just-passing-recipes.ts` and the paste-only keep rule are deleted.
- *Named slots.* A slot is a position, a `variable` of the file or a `parameter` of the recipe.
  A call gives them in `GraphCall.names`: the variables it sets, the position each parameter
  stands for, and whether other names pass on to the callee: all of them for a call in the same
  text, the variables for a dependency, none for a new `just` process. `call-filling.ts` says
  what a call gives a slot; an unset parameter is filled by what its default reads.
- *Appended words go through each runner by its own rule* (`runner-rules.ts`, `runner-pieces.ts`),
  checked with the real programs: npm 11 reads its options before the first `--` and drops it;
  `node --run`, turbo and the runners with placeholders pass only what follows the `--`; pnpm 11 and
  yarn 4.19 pass every word; yarn 1.22 drops the first `--` and bun 1.4 a leading one, and the tool
  does not know which version runs. A forward of all words keeps the rules in its slot (`through`,
  at most three; past them it gives any word), and the caller that writes the words answers them. So
  `pnpm a -- -it` with `"a": "npm run gen"` keeps the name, and `pnpm a -it` does not.
- *A just module is one text* (`just-source.ts`, `just-modules.ts`). just reads an import as if its
  text stood in the root file, so the files that imports join are read as one text by every reader:
  the graph, the values and the migration. Each file takes the findings at its own offsets. A
  file that two roots import joins both; a name they set in different ways has no known value.
  `mod` names another justfile, found by a path of names (`just ci gen`, `just ci::gen`, an alias).
- *A just call runs the justfile just finds* (`just-call-files.ts`): `-f`, else the nearest one up
  from the folder, `-d` or the folder in `just web/gen`, and those above it with `set fallback`.
  Where the folder is not known, the call runs a hub of its recipe's name, which every justfile's
  recipe of that name reads: one edge per call and one per recipe, not one per pair. What such a
  call sets may be any variable. A name before other words that the tool does not see
  (`just {{a}} gen`) may be an option or a setting: an open edge.
- *A just call never edits.* An old flag at a call keeps the generator with a step there. A name
  that no justfile defines runs no body and gives no step, not `unread-site` as designed: just
  stops on it.
- *A value is named where it is written.* `f := '-it'`, a default or an argument that reads one
  gives a site at that line (`OwnWord.location`), not at `{{f}}`: the user changes it there.
- *Positional arguments.* `$1` and `"$@"` in a recipe read the call's words only with
  `set positional-arguments` or the attribute.
- *Imported files.* `*.just` files are read and migrated as a justfile: their generator gets its
  new name in the same change as the flags of the files they are joined with.
- *Shift.* A slot keeps the counts of the shifts before it (`parameter-shifts.ts`): `shift 2;
  shift` reads the words that `[2]` leaves, from position 2. Each call answers them by its own
  words (`fillingOf`), so no body needs the word counts of all its callers, as the design asked.
  A call with fewer words than a count keeps them, not exact. A call that starts with `"$@"` hands
  the counts to its own callers unchanged; words written after it are then at no known place. A body keeps at most three counts with a sum of 16,
  and the counts of a caller and its callee are never joined, so recursion makes no new states.
- *A second shell* (`second-shell-holes.ts`). In `bash -c "npx gen $1" _ x` the shell outside puts
  its own `$1` into the text before the second shell reads it; in single quotes `$1` is the
  second shell's. So the text of a second shell has holes the outside fills: a named slot
  `outer`, with the place of the hole as its name, which the call that starts the second shell
  answers with the words of its own body. `eval "… $1"` stays in its body and reads the same `$1`.
- *Forms that give a caller's words* (`parameter-forms.ts`). `${1+"$@"}` is `"$@"` where the call
  gives words. `"${@: -1}"`, `${@:$n}` and `${!#}` give some of the words unchanged: open, but the
  callers answer for them, so callers with no old flag leave the rename free.
- *A held name of a program or a script.* `npm "$@"` and `pnpm run "$@"` in a function run any
  script, and the words that hold its name are passed too. `PM=pnpm; $PM gen -it` is a pnpm call
  where the text gives the variable one name (`programValues`).
- *A body's own `set` or `eval`* gives a step where it stands, beside the steps at the callers
  whose words it may keep.
- *Sourced files.* `sourced-names.ts` tells the graph which sources the tool reads and which
  functions they define, by the same `SourcedValues` that answers for variables. A source
  itself is still a change of the parameters of its own frame. A sourced file whose `alias` or
  `enable` may take over a builtin (`alias shift=:`) counts as not read.
- *Runner calls are read once per text.* `SiteCalls` (`call-graph/site-calls.ts`) indexes the
  package manager or just calls of a text for every script the text runs, and `shellsBySegment`
  finds the scripts and recipes that name a file.
- *Two rules that hid behind each other.* A program run by an unknown path (`"$d"/gen`, a sed
  script `s/^/[WEB] /`) counted as a shell that may run any file, which gave needless steps. The
  same wrong count was the only reason that a pnpm key `openapi-typescript>typescript: "6"` got
  its step in YAML. Both rules now stand on their own (`isAnyScriptRun`, `isSelectorMention`).
- *A call names its packages* (`workspace-packages.ts`). `pnpm --filter web gen -it`, `bun --filter`,
  `yarn workspace web gen` and npm's `-w` with a name run the script of that package only; a pattern,
  a dependency walk or a word the run gives may select every package. A filter by a name that no
  package has selects none, as in the real programs. A turbo filter does not bound a call: turbo
  gives the words to the same task of the packages it depends on.
- *bun changes a script before it runs it* (`bun-scripts.ts`). It replaces `npm run ` by `bun run `,
  so the words that npm keeps for itself are passed on. In a project that runs bun (a command, a lock
  file) such a script has two texts of one body, the written one and bun's, with the same offsets.
- *A file that runs itself* (`bash "$0" -it "$@"`, `./gen.sh -it` in gen.sh) is a caller of its own
  body (`CommandIndex.ownRuns`), so the rule for cycles holds for files: an old flag there keeps the
  name. Such a call shows no other caller, so the body stays open where there is none.
- Lines: `src/` +6,651 / -2,727 against main (planned +1,100 / -600). The just front-end is
  larger than planned: its defaults, dependencies, settings, attributes and command line each need a reader, where
  the deleted walk kept every recipe with an interpolation.

### Stage 3 as designed

The files that start commands and are no shell file, manifest or justfile give their calls to the
graph: YAML and JSON command tables, workflows and actions, Taskfiles, and programs in JavaScript,
Python and other languages. Where the build differs from this plan, "Stage 3 as built" will say so
and be the rule.

**What the tool does today.** One small project per calling file and per callee, run with the tool
of the start commit (62cae335). The callee renames its generator when no caller gives an old flag;
each file here gives it `-it`. *Mixed* is the worst defect: the name is new, the old flag stays at
the call, and there is no step.

| Calling file | `npm run gen -- -it` | `bash gen.sh -it` |
|---|---|---|
| workflow, GitLab, CircleCI, Azure, Taskfile, shell | kept, step | kept, step |
| Compose (list form) | kept, step | renamed, step |
| workflow, continued line (`\`) | kept, step | **mixed** |
| composite action, lefthook, pre-commit `entry`, lint-staged, nx | **mixed** | kept, step |
| pre-commit `args` | **mixed** | **mixed** |
| `.vscode/tasks.json` `args` | **mixed** | renamed, step |
| mise, pyproject, Procfile, Jenkinsfile, PowerShell, README | renamed, step | kept, step |
| Jenkinsfile `'''` block, continued line | **mixed** | **mixed** |
| Python string | renamed, step | kept, step |
| Python list over several lines | **mixed** | **mixed** |
| JavaScript string, zx template | **mixed** | kept, step |
| JavaScript list on one line | **mixed** | renamed, step |
| JavaScript list over several lines | **mixed** | **mixed** |

With `just gen -it` nothing is mixed: a recipe that pastes `{{args}}` is kept. In the files the
command index does not read, the step stands at the recipe and not at the call.

The rows have two causes. The command index reads only CI, Compose and Task files, so no other
file has a call of a package.json script. The net behind it (`call-flag-accounting.ts`) skips each
file that some reader of the migration read, whether or not that reader looks for calls.

**What real projects hold.** Lines / repositories, of the 696. The counts are line patterns, read
by hand where they are small, so they are upper bounds.

| File | Runs the generator itself | Calls a body that reaches it |
|---|---|---|
| package.json | 1102 / 560 | 963 / 177 |
| workflow | 109 / 78 | 438 / 169 |
| shell | 154 / 82 | 375 / 65 |
| Makefile (stage 4) | 79 / 57 | 116 / 51 |
| JavaScript | 63 / 43 | 98 / 42, of which about 21 / 13 are run; the others are messages |
| Python | 64 repositories, 36 / 33 as a list on one line | 327 / 68, of which about 11 / 8 are run |
| justfile | 52 / 45 | 52 / 20 |
| nx | 58 / 44 | 1 / 1 |
| Taskfile | 45 / 32 | 22 / 7 |
| Dockerfile (stage 4) | 45 / 37 | 38 / 18 |
| PowerShell and cmd | 95 / 56 | 18 / 13 |
| mise | 30 / 26 | 12 / 3 |
| pre-commit | 6 / 5 | 13 / 12 |
| lefthook | 0 | 9 / 6 |
| pyproject | 0 | 7 / 6 |
| composite action | 5 / 1 | 3 / 2 |
| GitLab, CircleCI, Compose | 11 / 8 | 23 / 5 |
| lint-staged file, vscode tasks | 1 / 1 | 3 / 2, one of them a run |
| Jenkinsfile, Procfile, Azure, turbo | 0 | 0 |
| documents (README) | not counted | 614 / 143 |

| Form | Lines / repositories |
|---|---|
| an old flag that a caller gives to a body that reaches the generator, in any file | **0** |
| `caller-arguments` steps of the start commit | 3 / 3 |
| local reusable workflow that reaches the generator | 19 of 346 called |
| … with an input on the generator's own line | 1 (`_docker-build.yml`, glued into a path) |
| local composite action that reaches the generator | 3 of 229 |
| `{{.CLI_ARGS}}` | 61 / 13, none reaches the generator |
| other Taskfile variables on a generator line | 5 repositories, as the spec or a folder |
| a package manager in a variable, shell | 54 / 19 |
| a package manager in a variable, Makefile (stage 4) | 34 / 19 |
| a command in an array, shell | about 8 repositories, 1 with the generator |
| a function that adds words after `"$@"` | 4 / 4, none a flag or near the generator |
| `just ci::f=…`, `JUST_JUSTFILE`, `[arg(long=…)]`, `just_executable()` | 0 |

So this stage closes silent misses that the corpus does not hold, and it should change few of its
696 results. The three `caller-arguments` steps of the corpus are all needless; part 5 looks at
one of them. The larger count, the generator started by Python or JavaScript itself, is no call question:
the tool keeps such a name with a step today, never mixed.

**Walks that go away** (lines at 62cae335):

| Walk | File | Lines |
|---|---|---|
| the callables, `receiverScripts`, `commandCalls`, `lineCalls`, `addTextCalls` for scripts and files, and their three word splits | `application/call-flag-accounting.ts` | ~170 of 298; ~90 for make targets stay until stage 4, ~40 are the exit check |
| `quotedTexts`, `lineCalls`, `hasWordLists`: the reading of a line's quotes and lists | `call-graph/text-line-calls.ts` | ~90 of 302 |
| `withAssignedFlags`, `assignedWords`: a second reading of assignments by a regular expression | `call-graph/assigned-flags.ts` | ~50 of 302; the use for a Makefile's `$(ARGS)` stays until stage 4 |
| `isYamlCommandFile`, `yamlTexts`, `execFormGroups` | `application/project-command-index.ts` | ~45 of 315, moved into the front-end below |
| the own list scanner, where a host list is read | `application/inline-lists.ts` | up to 127, if `command-arrays.ts` can read the new lists |

About 350 to 480 lines go in this stage and about 140 more in stage 4. The other deletions in the
table of parts are changed lines.

**One reading of a host file** (`call-graph/host-texts.ts` and one small reader per kind). A reader
turns a file into *command texts*. The command index and the graph read the same texts, once:

- the text as a shell reads it. A list of words that no shell splits is its quoted words, and a
  part the host fills (a template hole, a joined string, a name in a list) is an open word;
- the offset of each character in the file, so a step names the line of the command;
- the folder it runs in, where the file says it;
- whether it is *run* or *shown*. Run: the file's format or the call around it starts it (`run:`,
  `entry:`, `execSync(…)`, `subprocess.run([…])`). Shown: a message, a document, a list or a string
  that no known call runs, a line of a language with no reader.

Calls of a package manager, just or a script are then found by the code that reads them in a shell
file; there is no second word split. The two kinds differ in one rule, the same for each callee:

- a *run* text is a call as in a shell file: an old flag in it keeps the generator's name, and an
  open word gives a step;
- a *shown* text never keeps a name. The old flags it writes get a step at its line, and its unknown
  words say nothing: `Run "npm run gen" (see ${url})` is a message. It counts as a seen caller of a
  script, as today. Before this stage a README that shows `bash gen.sh -it` kept the name.

**Readers:**

| Reader | Run texts | Shown texts |
|---|---|---|
| YAML: workflow, action, GitLab, CircleCI, Azure, Compose, Taskfile, lefthook, pre-commit, lint-staged | the command values the YAML reader knows, block scalars whole, so a continued line is one command; `entry` with `args` is one command | the other lines |
| JSON: package.json outside `scripts`, lint-staged, nx, simple-git-hooks, vscode | the values at the paths of `command-paths.ts`; `command` with `args` is one command | the other strings |
| programs and data in other languages: JavaScript, Python, Ruby, Jenkinsfile, TOML | the literals and lists given to a function that runs a command, or to a key that holds one (`run = "…"`), also over several lines and in tripled quotes and templates | the other literals and lists |
| no reader (PowerShell, cmd, prose) | none | each line, with those a `\` continues; the code of a document |

JavaScript is read by the same literal reader as the other languages. The syntax tree is used only
if a case fails without it.

- *Edits.* None before the last part. An old flag in a run text keeps the generator with a step.
- *Cost.* A file is read as a host file only where the project has a body whose callers matter, and
  only when its text holds a runner's name or the name of a script. One pass over the text.

**The net.** `call-flag-accounting.ts` skips no file. It asks the graph which bodies hand their words
to a generator, so a chain of forwards counts too, and which lines the graph has read as calls. A
command on any other line that names such a body after a runner, with an old flag after the name,
gets a step. The half for make targets stays until stage 4.

**One rule for a program that is not known** (in place of models of held commands and of the rare
just forms): where the program of a command, or a part of it, is not known (`$PM gen -it`,
`$RUN gen -- -it`, an element of an array, `just ci::f=-it gen`), and its written words name a body
of the project and hold an old flag, the result is a step. Nothing is followed: the name of the
generator may change, and the step is at the line that writes the flag.

**Parts.** Each is one commit with its failing cases first, its deletion and the gate.

| Part | What | Lines (+/-) |
|---|---|---|
| 1 | the host texts, the command index and the graph on them; the YAML and JSON tables; action files; continued lines | +600 / -110 |
| 2 | the literal and list reader of the other languages, and the lines with no reader; shown texts never keep a name | +450 / -140 |
| 3 | the net: the exit check on the bodies of the graph, and the make half | +200 / -170 |
| 4 | the one rule for a program that is not known | +150 / 0 |
| 5 | a word split on one path only, and `run npx openapi-typescript a.yaml -it`, each only if it costs under 80 lines | +160 / 0 |
| 6 | the generator started by Python or JavaScript in one literal command, renamed with its flags; designed after part 4 | its own estimate |
| | together, without part 6 | about **+1,560 / -420**, at most +1,800 |

The permanent acceptance table (`host-call-cases.ts`) runs every kind of calling file against every
kind of callee, and a mixed run fails it.

**What stays open, and why:**

- The entry of an action, a reusable workflow and a task. Their callers may be outside the project,
  so a generator that reads their input keeps its step.
- A function of a program that runs a command (`start("npx", […])`). To follow it the graph would
  need the calls of that language. Its list is a shown text, so an old flag in it gets a step.
- `make` in any of these files: the target and its names are not in the graph, and the net keeps them.
- The variable of a GitHub `env:` that a script of the project reads stays with its owner,
  `value-readers.ts`.

**Decided: no slots for workflow inputs and Taskfile variables.** The first version of this design had
two parts that made actions, reusable workflows and tasks bodies with slots (`${{ inputs.x }}`,
`{{.CLI_ARGS}}`), about 950 lines. They are not built:

- *Reason.* A generator that reads such a hole keeps its name with a step today, so nothing there is
  silent. In the 696 repositories no caller passes an old flag to any body, `{{.CLI_ARGS}}` never
  reaches the generator, and one workflow input does, glued into a path. The gain would be a better
  place for a step that nobody gets, and the package has 81,000 lines already.
- *What would change it.* A real project where the step at the hole is wrong or costs a rename, or
  a mixed run through such a hole.

The two acceptance cases of these forms (a task with `CLI_ARGS`, a reusable workflow with an input)
now expect the step at the generator.

**Decided: held commands and rare just forms are not modelled.** They fall under the one rule above.
The corpus has a package manager in a variable in 19 repositories, never with an old flag.

### The answer record

The review of stage 3 found silent mixes with one cause: the net took "the index read this line" for
an answer. A line can be read and the call still go to another manifest, lose the flag on the way,
or be no call the tool found. So the net now asks for each pair of a call and an old flag whether
there is a *record*, and gives a step where there is none.

A record says: this call at this place reaches this body, and these old flags were among the words
it was seen to pass. The readers of the graph write it, never the net:

- a call of a package.json script: each call site of the index, with the words it passes;
- a call of a script file, a function or a recipe: each call the graph read, with its written words;
- a command that calls none of these: the index read all its words, and its program is written out. Any
  program counts but an expansion or a substitution (`$PM gen -it`), so one that the tool does not know
  is trusted to run no script. For a recipe, no word of it may start `just` either, but for a program
  that takes its words as data (`echo`, `grep`).

**The place is the span of the command in its file** (`call-graph/call-places.ts`), from its first word
to its last. The line is not enough, as one line may hold a call that a reader saw and one that none
did: `execSync("echo gen -it"); run(["pnpm gen -it"])`, or a `package.json` on one line. The net asks
with the offset of the callee's word in the source, the text before the edits: a rename makes a line
shorter, but it puts a word for a word. A text whose places are not known (a recipe line without its
`@`, a list whose words the program keeps in another order) is known by its line.

**The folder is a part of the call.** A call of `gen` reaches the manifest of its folder.

- A folder that the file writes is read by one table of keys for every format
  (`domain/command-folders.ts`): `cwd`, `dir`, `root`, `workdir`, `working-directory` and its spellings. The key
  of the nearest object around the command counts.
- A folder that is written but not literal (`cwd=ROOT`), a program that changes its folder
  (`os.chdir`, `dir('web') { … }`) and a container are *open*: the call may reach every manifest
  that has the script, and each of them keeps its name.
- A format says where its commands start: a workflow in the root, a `package.json`, a Taskfile, a
  mise, lint-staged or pyproject file in its own folder. A program or a shell script does not say it:
  the root and the package that holds the file are both possible, so both get the call.
- Where the folder that the tool found has no script of the name, or none that a pattern may be
  (`gen:$KIND`), the guess was wrong and the call is open. So `cd web` in another line or key (GitLab,
  Drone, Travis, a buildspec, `.ONESHELL`) needs no reader of its own. A name that no manifest has is
  no call.

**A list element the reader cannot give exactly is any number of words** (`anyWords` in
`domain/host-command-texts.ts`): `...(ci ? ["-it"] : [])`, `*(["-it"] if ci else [])`. It is written into
the shell text as an unquoted expansion, which every reader of the text takes for that already. It
is never nothing.

The host texts of a file are read once: the net asks the index for them. It still cuts the plain lines
of each file into words itself, as a call may stand where no reader looks.

### Stage 3 as built

Three parts, seven commits, **+2,200 / -438** lines in `src/`. The rule of this section wins where
the design above differs.

| Part | What | Lines (+/-) |
|---|---|---|
| 1 | the host texts and their readers, the command index and the graph on them, action files, continued lines | +1,244 / -108 |
| 2 | one decoder of string literals (`host-string-literals.ts` is deleted), shown texts in the graph | +151 / -144 |
| 3 | the check at the exit on the bodies of the graph, with the one rule for a program that is not known; the planned parts 3 and 4 in one commit, as they are one reading | +841 / -214 |
| fixes | what the gate of part 3 found | +137 / -145 |

The commits add up to more than the total, as a later one rewrites lines of an earlier one. The
estimate was +1,400 without part 5. Part 1 took twice its share: strings, brackets, joined values
and calls of many languages need a real reader. Part 3 took 490 more, for the forms of a command
that no reader models.

**Readers.**

- *Programs and data* (`host-code-reader.ts`): one pass for JavaScript, Python, Ruby, Groovy, TOML and
  JSON. `host-code-literals.ts` decodes a literal, `host-code-frames.ts` keeps the open brackets, and
  `host-code-texts.ts` says which call or key runs a text. No syntax tree was needed. A part the
  host fills is an open word, and a value is never taken for exact when something beside it is
  not known.
- *YAML* and the choice of a reader by the name of the file: `application/host-files.ts`. The
  command index, the graph and the check at the exit ask it for the same texts, read once a file.
- A text of a program knows the offset of each of its characters (`HostText.offsetOf`).
- *A text is run or shown.* A run text keeps the name for an old flag. A shown text (a message, a
  document, a call of a function the tool does not know) never does; its line gets a step.

**The check at the exit** (`call-flag-accounting.ts`):

- `call-graph/reached-bodies.ts` gives every body whose words reach a renamed generator, over any
  number of forwards; `reached-callees.ts` names them.
- `scanned-commands.ts` cuts any text file into commands: lines that go on, arrays, code of a
  document, lists and strings of a program. Comments, word lists and the files that never run their
  text (`non-run-files.ts`: lock files, licences and the like) are left out.
- `reached-call-flags.ts` finds a callee with an old flag after it, behind a program that runs such
  a callee or behind a word that is not known.
- A call needs a step at one of its lines, or an answer record of its place ("The answer record").
  Else the generator's file gets a step at the call.

**After the review of stage 3** the net asks for the answer record instead of "the index read this
line": +674 net lines in `src/` in five commits. The folder of a call, words under a condition,
commands in containers, methods after a list and misread quotes are read, and two calls on one
line no longer share an answer. The needless steps of `kubectl exec`, `docker compose exec`, the second
command of a list and a comment at the end of a line are gone.

**Why the check matches names itself.** The bodies come from the graph only. A name that the check
matches counts only where the graph read no call, so there is none that the graph could resolve.
Where it read one, its answer holds: it knows which definition of a function a call runs, and which recipe a
dependency names. So no two places answer "which body does this name mean" for one call.

**The one rule for a program that is not known** covers `$PM gen -it`, `$RUN gen -- -it`, arrays,
`just ci::f=-it gen` and the options of a recipe. The name may change; the step is at the line of the
flag.

**A line of just goes on** inside parentheses and after a `\`, as in just 1.60. `endsLine` in
`just-expressions.ts` says so for headers, defaults, dependencies and values. The graph reads a
dependency over lines, which was planned as a case of the one rule. The tool follows indented
lines only, so that many open headers stay linear; a header that goes on without an indent gets a
step.

**Not built:**

- Part 5. A word that one path splits still counts as split on every path, and
  `run npx openapi-typescript a.yaml -it` keeps its name. Both give a step, never a silent run.
- Slots for workflow inputs and Taskfile variables ("Stage 3 as designed" gives the reason).
- `make` in the texts of programs (`sh 'make gen F=-it'`). A program's `make` commands are dropped from
  the index; the make half of the check gives the step.
- The generator started directly by Python or JavaScript (the planned part 6). Its name is kept
  with a step; "Generators started by programs, as designed" is the plan.

**Gate.** The acceptance table (`host-call-cases.ts`) runs each kind of calling file against each kind of
callee: no cell is mixed without a step, and there is no list of exceptions. On the 696 real
repositories no rename is lost and one step is new. It is needless:
`subprocess.run(["scripts/openapi-typescript.sh", str(schema_path), "-o", …])` in
`backend/scripts/check_generated_api.py` of Clawdi-AI/clawdi passes a path that the tool cannot read.
No repository passes an old flag to a body, so the safety itself rests on the acceptance cases
and the reviewer sets. Branch coverage is 91.5%.

*After the answer record:* the same 696 repositories give the same result, one new step. With `-it` added
to 177 real calls of 112 repositories, 22 calls that were silent in stage 2 have a step. Seven lost one:
six are comments, texts or documents, one is a list of file names. 2,927 projects of the reviewer sets and random
ones against stage 3 before the review: no lost rename, no new silent mix, and 22 projects with a
needless step more, most of them for a call that just refuses.

### Left after stage 3

These calls pass an old flag with no step, as they did before stage 3:

- the name and the flag in two commands: `RUN="npm run gen --"` and then `$RUN -it`; `CMD=(npm run gen --)`
  and then `CMD+=(-it)`; a function that adds the flag (`n() { "$@" -it; }; n npm run gen --`) or
  gives it to a second shell (`bash -c "$1 -it"`);
- a flag glued in a recipe (`-{{a}}` with `just gen it`);
- a recipe that runs a script, called through `JUST_JUSTFILE`, through a justfile with another
  case of its name (`JUSTFILE`), or by a script that another one starts in the folder of a second
  justfile (`cd ci && bash run.sh`);
- a field separator that `printf -v`, `read` or a sourced file sets (`read -r IFS`);
- a workflow input between two commands of one line (`${{ inputs.flags }}`), before a call of a
  sourced function;
- a flag that a program adds to a list later: `args.push("-it")`, `cmd.append("-it")`, `[...base, "-it"]`;
- a name and a flag in a list with no program and no `run` beside them: `[["gen", "-it"]]`, which a loop
  gives to `spawnSync("pnpm", …)`;
- a call in a folder that the tool guessed wrong, where that folder has a script of the same name with
  other work: `cd web` on another line of a CI job, `build: ./web` in Compose, `cd "web" do` in a Rakefile, a
  key `dir` that means something else. Four forms had a step before the call graph and lost it in stage 3: `pushd` and a
  helper that takes the folder, both from another Python module, `[task_config] dir` of mise and `base`
  of Netlify;
- a flag under a condition on another line of a list whose program runs the call:
  `spawnSync("timeout", ["60", "npm", "run", "gen", "--",` and then `...(ci ? ["-it"] : [])])`; the same in a shell,
  `if …; then args+=(-it); fi`;
- a quoted text for a shell in a container or on another host (`compose exec web sh -c "npm run gen -- -it"`,
  `ssh host "…"`), where the root has a script of the same name with other work;
- `lerna run gen -- -it` in a program or a README, and `concurrently 'npm:gen -- -it'` in a README;
- a call over several lines in a form that no reader knows: `sh "npm", "run", …` or `%w[…]` in a Rakefile, a
  PowerShell array, `commandLine` of Gradle, `.arg("…")` in Rust, `postCreateCommand` of a dev container,
  `runtimeArgs` of a VS Code launch file; also `<pre>` in HTML and `nx:run-script` with `__unparsed__`;
- a name or a list that a program builds: `const n = "gen"` with `npm run ${n} -- -it`, `new URL("./gen.sh", …)`,
  an escape in the name (`"g\u0065n"`);
- a runner that the tool does not read: `moon run`, `deno task`, `nr`, `rushx`, `vp`, and
  `task gen -- -it` for a task that gives `{{.CLI_ARGS}}` to a script;
- a regular expression of pnpm for script names: `pnpm run "/gen:.*/" -it`.

These get a step, or keep the name, although the tool could decide:

- a test of a program that writes a call as data: `run("npm run gen -- -it")` keeps the name;
- the two forms of part 5 above;
- words after the text of a second shell: in `bash -c 'npm run gen -- "$1"' -it` the flag is `$0`;
- a call in a folder that is written out and has no such script (`npm --prefix web run gen -- -it`), which
  the package manager refuses; the tool does not tell a written folder from a guessed one here;
- a word `gen` that is a name of a container: `kubectl exec "$POD" -c gen -it`,
  `docker run "${OPTS[@]}" --name gen -it`;
- a `cd` in a subshell (`(cd web && just gen)`) leaves the folder unknown, for just as for the package
  managers;
- `just` started by its own path inside a recipe (`{{just_executable()}} gen -it`) keeps the name;
- `npm run gen $@`, without quotes and `--`: npm takes the flags, but the words may be split first,
  so the tool still counts them as passed;
- a recipe that sources a file and gives `{{args}}` to a function of it, also where every call of the
  recipe is seen: a caller found through a source reads the hole as an open word.

### Generators started by programs, as designed

This is the planned part 6 of stage 3: a generator that JavaScript, Python, a TOML task, PowerShell,
a batch file or nix starts itself. Today its name is always kept with a step. Where the build
differs from this plan, "as built" below says so and is the rule.

**What real projects hold.** The steps of label `s3i` on the 696 repositories (the same places as
`s3base`), 379 lines in 231 repositories. JavaScript, Python and TOML were classified by the reader
of stage 3 and the shell policy, PowerShell, batch and nix by a rough prototype, and the rest by hand.
Lines per language; the last column counts repositories.

| Class | JS/TS | Python | TOML | PowerShell | batch | nix | all | repos |
|---|---|---|---|---|---|---|---|---|
| one exact command (a line or a list) | 11 | 3 | 33 | 17 | 8 | 7 | 79 | 69 |
| a line with holes | 50 | 0 | 0 | 26 | 0 | 4 | 80 | 70 |
| a list with holes | 6 | 14 | 0 | 0 | 0 | 0 | 20 | 20 |
| a variable program (`[npx, …]`, `[*npm, …]`, `& $npm`) | 0 | 12 | 0 | 2 | 0 | 3 | 17 | 17 |
| held in a variable first | 7 | 5 | 0 | 1 | 0 | 0 | 13 | 9 |
| given to a function of the project (`run(…)`) | 6 | 6 | 0 | 4 | 0 | 0 | 16 | 14 |
| no command (message, path, package list, fixture) | 54 | 66 | 11 | 11 | 1 | 11 | 154 | 68 |
| **all** | 134 | 106 | 44 | 61 | 9 | 25 | 379 | 231 |

What the policy of today answers for those texts, when it is asked:

| Planned result | JS/TS | Python | TOML | PowerShell | batch | nix | all |
|---|---|---|---|---|---|---|---|
| renamed, lines / repositories | 60 / 49 | 24 / 22 | 28 / 25 | 31 / 28 | 8 / 8 | 11 / 10 | 162 / 141 |
| step: a version pin | 6 | 3 | 1 | 8 | 0 | 0 | 18 |
| step: another reason of the policy | 1 | 1 | 4 | 4 | 0 | 0 | 10 |
| step as today | 67 | 78 | 11 | 18 | 1 | 14 | 189 |

In 123 of the 141 repositories no step for the old name is left in these languages. The 24 Python
lines include 11 with a known program (below). C# projects (`<Exec Command>`, 4 repositories, 3 of
them pinned), Rust (4, forks of one file) and Go (1 command) do not earn a reader.

**One decision.** A front-end finds *sure texts* and gives them as `EmbeddedRead[]` to
`embeddedFindings`, as the pre-commit front-end does with `entry` and `args`. The policy, the
callers, the version pins, `literalFinding` and the patches are those of a CI step. No module of a
host language names a flag, a runner's option or the generator. A name or a flag that the file does
not write in one piece (`"openapi-" + "typescript"`, an escape in it) is a step already.

**Sure is less than run.** Stage 3 marks a text as *run* to be safe for callers: a wrong mark costs a
step. For an edit a wrong mark changes a message. The reader of today takes these for run texts:
`RE.exec("npx openapi-typescript a.yaml")` and the fixture `{ command: "pnpm openapi-typescript …" }`
of a test. So `HostText.isShown` becomes `use: "shown" | "run" | "sure"`, and only a sure text is
edited; the call graph reads run and sure texts alike. Sure is:

- *JavaScript, Python*: the argument of a call whose function comes from a module that runs commands:
  `child_process`, `execa`, `zx`, `bun`; `subprocess`, `os`, `asyncio`. The import, the receiver
  (`subprocess.run`, not `job.run`) and the bracket (`run(`, not the body of `function run() {`) are
  checked, and a function that the file declares itself is not one, but for `promisify(exec)`. No
  key of an object is sure.
- *TOML*: the key `run` of a task, and each entry of a table `[tasks]` or `[….tasks]`.
- *PowerShell, batch*: a statement whose first word is written and is a runner or a path to the
  generator. `Write-Warning "Install with: pnpm add …"` and `throw "…"` are none.
- *nix*: a `''` string set to a key that nix or devenv runs (`buildPhase`, `preBuild`, `exec`, …),
  or given to `writeShellScript` or `writeShellScriptBin` after its name.

A sure text that the policy keeps gets the policy's step, which gives the reason, in place of the
step of `commandStringSteps`. Every other string keeps the step it has today.

**Holes.** A hole becomes a `Hole` of a new kind, `host-value`, so a step shows the file's own text
(`${OPENAPI_FILE}`) and never a stand-in. In a list it is one field; in a line the shell may split
it, as it splits `$SPEC` in a script, and the policy answers both as it does there: renamed at the
place of the spec or of an option's value, kept with a step at a flag place.

A *spread* (`*flags`, `...args`, `@args`, `+ flags`) is any number of words. The reader writes it as one
field today. In `["npx", "openapi-typescript", *args]` the policy would take it for the spec, and an
`-it` in it would be a silent mixed run. It becomes `"${HOST[@]}"`, which the policy keeps already.

**A known program** (Python, 11 repositories). `npx` in `[npx, "openapi-typescript", …]` is read as
the word `npx` where every assignment of that name in the file is built only from `"npx"`,
`"npx.cmd"` and `shutil.which(…)` of these, joined by `or` or `if … else`; the same for the other
runners. A parameter, a loop variable, an import or a second program (`exe = shutil.which("npm")`)
leaves it open, and the step stays.

**Each language decodes its own literals.** The decoder of stage 3 reads all languages alike, which
was enough for open words. An edit and a flag need the exact text: TOML has no holes
(`${usage_check:+--check}` belongs to the shell) and no escapes in `'''`, and JavaScript has holes only
between backquotes. `codeLiteralAt` gets the rules of the language as a value (`LiteralRules`) and
also gives the end of each character, which `placedScript` needs.

**PowerShell, the simple form only.** One pass knows comments, both kinds of strings and
here-strings, so the text of a here-string is never a statement. A statement starts at a line, after
`;`, `{` or `=`, with an optional `&`. Its words are bare words, `'…'`, `"…"` (a `$` in it is a
hole), `$name.member` and `( … )` as a hole. It goes on after a backtick at the end of a line and
ends at a line break, `;`, `}`, `|`, or a redirection. A splat, an array, a script block among the
words, `--%` or any other sign makes the statement unread, and its line keeps today's step.
`@scope/name` is a word, not a splat; this rests on the documents, as no PowerShell is installed here.

**Batch**: a line that starts with a runner, after `@` and `call`; `%X%` and `!X!` are holes and `^` at
the end goes on. `if`, `for`, `echo`, `rem` and `::` lines are not read.

**The policy itself** gets one rule for all formats: `npx --prefix DIR openapi-typescript` and
`npm --prefix DIR exec -- openapi-typescript` name the program after the folder. `pnpm --dir` does
so today; the npm forms are kept with a step, also in a shell script.

**Ten real lines.**

| Line | Result |
|---|---|
| ``execSync(`npx openapi-typescript ${OPENAPI_FILE} -o ${OUTPUT_DIR}/index.ts`, {`` | renamed |
| ``await execAsync(`npx openapi-typescript ${escape([sourcePath])} --immutable-types > ${…}`)`` | the name and `--immutable-types` renamed |
| `execFileSync("npx", ["openapi-typescript", specPath, "-o", outputPath], {` | renamed |
| `[npx, "openapi-typescript", str(schema), "-o", str(output)],` with `npx = shutil.which("npx") or "npx"` | renamed |
| `["npx", "--no-install", "openapi-typescript", str(document), "-o", str(target), *flags],` | kept, step: `*flags` may hold an old flag |
| `[*npm, "exec", "--", "openapi-typescript", str(schema), "-o", str(output)], check=True` | kept, step: the program is a spread |
| `try { & pnpm --dir packages/contracts exec openapi-typescript $freshOpenApi -o $freshTypes }` | renamed |
| `Invoke-Frontend @("openapi-typescript", "../docs/openapi.json", "-o", "src/lib/api-types.gen.ts")` | step as today: a function of the project |
| `run = 'mise run … \| npx openapi-typescript … --dedupe-enums{% if usage.check %} --check{% endif %}'` | kept, step: a template at a flag place |
| `if (cmd.includes('openapi-typescript input.yaml -o output.ts')) return '';` | step as today: a test that holds the text |

A test that holds the old command, as the last line does, fails after the rename of the script it
tests. Its line has the step, as today.

**Parts.** Each is one commit with its failing cases first and the corpus gate after it. Parts of stage 3
took up to twice their estimate, so the second number is the limit at which a part stops and is
looked at again.

| Part | What | Lines in `src/`, limit | Repositories |
|---|---|---|---|
| 1 | sure texts through `embeddedFindings`, `host-value`, spreads, `LiteralRules`; TOML; the `--prefix` rule | +380 / -40, 600 | 25 |
| 2 | JavaScript: imports, receivers, the join with `commandStringSteps` | +180 / -20, 300 | 49 |
| 3 | Python, with the known program (about 80 of the lines) | +170, 280 | 22 |
| 4 | PowerShell | +240, 350 | 28 |
| 5 | batch | +80, 120 | 8 |
| 6 | nix `''` strings | +110, 130 | 10, of which 4 are forks of one file |
| | together | about **+1,160 / -60**, limit 1,780 | 141 |

**Gate.** For each part: every changed line of the 696 repositories is read, no line outside a sure
text changes, no rename of `s3i` is lost, and `--write` run twice changes nothing the second time. The
acceptance table gets each language with each of: an exact command, a hole as the spec, a hole and
a spread at a flag place, an old flag, a version pin, and the same text in a message, a fixture, a
comment and a regular expression. The growth cases get one file with N commands and one with N names.

**Not planned**, each keeps its step:

- a command held in a variable (`cmd = […]`, then `run(cmd)`): about 5 repositories would gain, and the
  proof that nobody appends to `cmd` costs about 100 lines;
- a function of the project that runs its words (`run("npx", […])`, `Invoke-Step npx …`): 14
  repositories, but it needs the calls of each language followed;
- paths to `bin/cli.js` or `.bin/openapi-typescript` that a program builds from parts;
- `"npm:openapi-typescript" = "7.13.0"` in the `[tools]` of mise: a package with a version.

### Generators started by programs, as built

Each reader gives its commands as `HostCommand` (`domain/host-words.ts`), and
`domain/started-commands.ts` asks the policy. The rules below replace the plan where they differ.

- **Sure texts.** There is no `use` on `HostText`: the readers of commands are apart from the reader of
  the call graph. A file that is not read exactly (an open quote or bracket) gives no command.
- **JavaScript** follows `child_process` only, with the real parser.
- **PowerShell** reads each bare word at the start of a statement as a command, but a cmdlet
  (`Write-Host`) is none. A command in a block or a bracket is read too. The word rules were checked
  with a real `pwsh`, which also runs the tests.
- **Batch**: `&`, `&&`, `||` and `|` part the commands of a line. A line with a bracket outside quotes is
  not read. **Nix**: `preX`, `postX`, `xPhase`, `exec`, `command`, `script` and `shellHook`, and
  the script given to `writeShellScript(Bin)`. No real
  `cmd.exe` or `nix` was at hand, so their tests compare texts only.
- **Lookups.** `which`, `command -v`, `where`, `Get-Command`, `gcm` and `shutil.which` are one kind, however
  they are started. A lookup is renamed only with a run in the same file, and only where it is proven that
  the file just tests its result: a condition, a comparison with nothing, `[bool](…)`, `$null = …`,
  `| Out-Null`, `.status`, or a call that is a statement. `or`, `and`, `||` and `&&` choose a value, so
  they are a test only inside a condition. A variable is proven by numbers: its name stands in the whole
  text, strings and comments too, once where it is set and else only where a condition tests it
  (`word-counts.ts`). So `f"{exe} a.yaml"`, `$script:tool` and `Get-Variable tool` need no rule of their
  own. In every other case the result may be run with old flags, so the name stays with a step that says
  that the lookup and its runs belong together.
- **How many words a value holds** (`open-words.ts`). A value in a line is one word where that is likely by
  its form: `${spec} -o ${out}` is renamed. It is any number of words, so the name stays with a step, where
  it is joined (`.join(…)`, `escapeShellArgs`, `var=true` of mise), is `$args`, is added at the end of the
  string, has a name that the file sets to a list or to a text with an option in it, or is the only word
  after the generator. A path of its parts (`path.join(dir, "a.yaml")`, `os.path.join(…)`, a bare `join(…)`)
  is one word at every place, where that is proven (`path-joins.ts`): the call is the whole value, its name
  or the name before it is imported from `node:path`, `path` or `os.path`, and no other place in the file
  may set that name. Each other join (`" ".join(args)`, a `join` of the file's own) is a list of words.
- **A name that a file sets twice** is no function that runs a command (`let run = execSync; run = fake`),
  and a PowerShell file with its own `npx` is not read.
- **The net** (`command-places.ts`) counts a name after a lookup, a search in a file (`grep`, `findstr`)
  or a global install (`npm i -g`), so a reader that says nothing of such a line leaves no silent name.
- **Tasks.** A task of mise, poe or pixi keeps its name no more, so a call that gives it an old flag gets a
  step: `mise run gen -it`, `depends = ["gen -it"]`, `{ task = "gen", args = ["-it"] }`. The net of
  `call-flag-accounting.ts` finds them by the task's name; the tasks are no bodies of the graph, which
  would rename such a flag.
- **An empty text** (`""`) has one offset, its place, so a step names it and no edit after it moves.

### Two readers of a host file

A host file is read twice, as there are two questions:

| Question | Must | Answered by |
|---|---|---|
| Could this be a call? (the call graph) | miss nothing | `host-code-reader.ts` and `host-code-texts.ts`; line by line `call-graph/text-line-calls.ts` |
| Is this exactly a command? (the edits) | never be wrong | `toml-commands.ts`, `python-commands.ts`, `powershell-commands.ts`, `batch-commands.ts`, `nix-commands.ts`, and the TypeScript parser for JavaScript |

One reader cannot do both: a guess that is good for a step is no ground for an edit. They share what
does not depend on the question: the decoders of strings and the builder of words (`host-words.ts`),
so both read the same shell text with the same places.

- **A new language needs an exact reader only for edits.** Without one, its calls are found by lines
  and its commands keep the old name with a step.
- **The graph sees every command that the exact reader sees**, at the same place: else an old flag
  that arrives there would be silent. `test/application/host-readers-agree.test.ts` holds this. A call
  found only by lines counts as shown: it keeps no name, and its old flags get a step.
- **A line with an old flag is read only if each place that names the script is.** One run read on a line
  said nothing of the others: in `if (Get-Command -Name 'gen.sh') { bash gen.sh -it }` the name in quotes
  hid the run. Now a place with no run read gives an `unread-site` call beside the runs. With no old flag
  in the line (`if (Test-Path 'gen.sh') { bash gen.sh }`) there is nothing to say.

### Left after the generators started by programs

These keep the old name with a step:

- JavaScript: `execa`, `zx`, `Bun.spawn`, and functions that a dynamic `import()` gives;
- `execSync("where openapi-typescript")`: the policy knows `which` and `command -v`, not `where`;
- batch: lines of `if` and `for`. `if not exist "node_modules\openapi-typescript"` before an install
  that is renamed then installs at each run;
- a pattern of `sed` in a nix file. The text that `substituteInPlace … --replace-fail` looks for is renamed
  as the script that it changes is, so both still agree;
- JavaScript: a `promisify` of the project, and in nix a text for node in an `exec`;
- one value as the last word (`npx openapi-typescript ${url}`), as it may hold flags;
- a lookup whose variable another word of the file names too, if only a comment, and one in brackets after
  `not` (`if not (which("a") and which("b")):`);
- a path of its parts whose module has the name of a parameter or a key elsewhere in the file (`path: x`);
- the forms under "Not planned" above.

These are renamed or left with no step, though an old flag may arrive there. Each needs a program that
hides the flag or the name from the line of the run:

- a value with many words before another flag: `${line} -o b.ts`, or `-o ${out}` where `out` holds
  `b.ts -it`;
- a lookup that a shell runs and whose result the program runs: `["bash", "-c", "command -v …"]`,
  `/usr/bin/which`, `which X || echo X`, and a run by it in one line (`$(which X) a.yaml -it`);
- a name at the top of a Python module or a PowerShell file that this file only tests, and that another
  file imports (or reads with `. ./x.ps1`) and runs;
- a PowerShell array that starts on the line after `=`;
- a call of a mise task by its alias, a task of taskipy, and a flag in a variable at a call of a task.

`$(eval NOTE := see …)` in a makefile is prose that gets a step.

## Open questions, decided

1. *Is a followed forwarding site an open edge?* No. Only a body with no caller and an open
   `entry`, or a call with a part not read, is open. (Case 6.)
2. *Callers in the generator's own file and in other files?* One node per (file, function,
   definition); its calls come from its file and from every file that sources it. (Cases 2, 4.)
3. *Cycles?* A cycle never renames flags at sites: a site with an old flag keeps the name. A
   cycle with no old flag renames as any closed set. (Case 4.)
4. *Texts no reader models?* A front-end that lexes each line and each quoted part of it emits
   roots before the decision, so it can keep a name. A line that names a body and is not read
   as a run of it is an `unread-site` call, never nothing. (Case gr; review point 5.)
5. *just variables?* `{{x}}` holes, `*args` and exported variables read as `$x` are slots of
   the recipe; `just x=… r`, `--set x …` and recipe arguments fill them. (Cases 3, jr, jc.)
6. *Composite actions?* Their `run` texts are `command-text` roots; `${{ inputs.x }}` is a
   named slot filled by the `with:` of each `uses: ./dir`; an action may be used from other
   repositories, so its `entry` is open. (Case 1.)
7. *Value readers and sourced values?* Not in the graph; `value-readers.ts` keeps its own walk
   ("Values that reach a body without a forward piece" gives the owner of each path). Stage 5
   may reuse the caller list only.
8. *Step texts?* The step kinds and texts stay (`caller-arguments` with its edge). Only wrong
   reasons go away, and steps move to the line that writes the flag.
9. *Tasks and reusable workflows?* Both are bodies (review point 7). A task's `entry` is open,
   as a user runs `task gen -- -it` by hand and main keeps the name at `{{.CLI_ARGS}}` today. A
   reusable workflow's `entry` is open too, as other repositories may call it. A seen caller
   then moves the step to the line that writes the flag. Stage 3.

## Review of the first version

The review accepted the one graph and rejected the smaller patch option. Its seven points, as
checked against the code:

1. *G generators on one chain cost G·N.* Right, and true of main as well: `runSitesOf` is
   memoized per script, not per chain, and `functionSitesOf` is not memoized. Answered by the
   one pass over strongly connected components with constant-size summaries.
2. *Work per slot.* Right. Answered by indexing pieces by (callee, slot) and folding the open
   parts of a call once per callee.
3. *Positions.* Right that one `words` slot is too coarse; wrong that main is more precise
   today. Main has no positions: `positional-sets.ts` reads `set --` and `shift` only to say
   whether the callers' words still reach, and every `$k` is read as all words (the p3 cases).
   Answered by positional slots with two widening rules. The first version of this answer said
   that no precision of main is lost; that held only after the third review of stage 1 added
   the rule that a `from 1` slot is filled by every piece wherever it stands ("Positions"
   above). Before it, `f $EXTRA "${@:2}"` and `f "$@" -it` were uncertain and kept a name that
   main renames.
4. *Values that pass through.* Right; each path now has one owner (the table above). The
   sub-make case was a silent miss on main and rc.16; the exit check gives it a step.
5. *Unmodelled text.* Right: a naming line that is not read is an `unread-site` call. As the
   shell front-end of stage 1 replaces `callerSitesIn`, which reads every naming file today, the
   rule is built and measured in stage 1, not stage 3.
6. *The exit check.* Right; the user keeps the step.
7. *Tasks and reusable workflows.* Added as bodies, stage 3. Main fails closed on both (a kept
   name with a step at the generator); rc.16 is silent.
