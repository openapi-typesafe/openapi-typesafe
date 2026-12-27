# Migration tool: one call graph for callers and their words

Status: proposed on 2026-12-27, not built. Applies to `packages/openapi-typesafe-migrate`.
It extends [migrate-reader.md](migrate-reader.md) (binding) and ADR-048 "Fail closed". No
production code changes until this design is reviewed.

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
"Silent" means the generator is renamed, the old flag reaches it, and no step names it.

| Case | main (rc.17) | rc.16 | Expected |
|---|---|---|---|
| 1a composite action `npm run gen -- -it` | silent | silent | keep `scripts.gen`, step at action.yml:4 |
| 1b composite action `pnpm gen -it` | silent | silent | same |
| 1c composite action `make gen F=-it` | silent | silent | keep Makefile:3, step at action.yml:4 |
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
  | { kind: "command-text"; path: string; at: number }; // a CI step, a Jenkinsfile line
```

`BodyId` is a branded string of the kind and its keys. A `command-text` runs itself: it is a
root that never gets a caller's words. A redefined function gives one node per definition;
`function-redefinitions.ts` binds each call to one, and a call it cannot bind is a
`dynamic-call` edge.

### Edges: calls with word parts

```ts
type Slot = { kind: "words" } | { kind: "named"; name: string };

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

A forward is one piece kind for every format: `"$@"`, `$*`, `$1` (slot `words`), just
`{{args}}` of a `*args` parameter (`words`), just `{{f}}` or an exported `f` read as `$f`
(`named f`), make `$(F)` (`named F`), the words npm passes after `--` and pnpm after the name
(`words`), the words `docker run` appends to an entrypoint (`words`), `${{ inputs.x }}` in a
composite action (`named x`). A caller that sets a slot writes it: `just f=-it gen` is a call
with a `written` piece in slot `named f`; `make gen F=-it` the same for `F`; `with: {x: -it}`
of a `uses: ./gen` step the same for `x`.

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
| YAML (CI, Compose, Taskfile, **composite actions**) | `yaml-callers-reach.ts`, `ciCallers.commandStrings` | `command-text` roots; `uses: ./dir` calls with `with:` slots |
| image | `container-run-calls.ts`, `image-entrypoint-kinds.ts` | entrypoint bodies; `docker run` calls |
| unmodelled text (Jenkinsfile, Tiltfile, other) | the lexer, on each line and on each quoted part of it | `command-text` roots only; a line it cannot lex calls nothing |

The front-ends reuse the existing readers: no new scanner, no mask, and the word split of
`callerSitesIn` and of `call-flag-accounting.ts` is deleted. Every part a front-end does not
read is an `OpenEdge` on the call (round 27): an unread manifest, a cut quote, an expansion
after make, a module just loads, a word the lexer marks open.

### The one traversal

```ts
function reachOf(generator: BodyId, graph: CallGraph): CallerReach;

interface CallerReach {
  readonly sites: readonly Site[];          // calls whose written words reach the generator
  readonly opens: readonly LocatedEdge[];   // edges with their place, for the steps
  readonly isCyclic: boolean;
  readonly isSplit: boolean;
}
```

The state is a pair (body, slot). It starts from the slots the generator's words read. An
explicit stack and a visited set of pairs: for each call into the body, the pieces that fill
the slot are read; a `written` piece is a site, a `forward` piece pushes (caller, its slot),
an `edge` is an open with the call's place. A body with no call and an `entry` edge gives an
open at the body. Each pair is visited once and each call is read once per slot its callee
reads, so the work is linear in the size of the graph. A cycle is found by Kahn's algorithm
over the reached edges (today's `hasCycle`), also linear. A followed forward is never a site
and never an open: that removes the wrong steps of case 6.

### The one decision

```ts
type CallerDecision =
  | { kind: "rename"; steps: readonly ManualStep[] }          // no old flag known
  | { kind: "rename-at-sites"; findings: readonly Finding[] } // flags renamed with the name
  | { kind: "keep"; refusal: CallerFlags; steps: readonly ManualStep[] };

function decideCallers(reach: CallerReach, generator: GeneratorUse): CallerDecision;
```

- An old flag that a site passes, at a site that is not editable, through a cycle, or through
  a split forward the tool cannot split, keeps the generator's name: `keep`, a step at each such
  site with `keptAt`, as `callerRefusal` and `withKeptAt` do today.
- Old flags at editable sites only, all reached alone (`isOnlyReader`, whole words, no cycle):
  `rename-at-sites`, one atomic change with the name (`proven-rename.ts` builds the proof).
- No old flag seen: `rename`, with one `caller-arguments` step per open, naming its edge.

The decision is a member of the body's group in `decideGroups`; the generator, its body and
every site are one group, so a caller in another format refuses the whole chain (case gr). It
replaces the `callerRefusal` calls of `just-run-callers.ts`, `image-run-callers.ts`,
`caller-groups.ts` and `json-command-migration.ts`. The step texts stay those of
`flag-step-messages.ts`.

The graph is built before any decision, lazily and once, only when a generator reads a slot
(as `scriptCallerSites` does today with `isReader`), so a project without forwards pays
nothing. `call-flag-accounting.ts` shrinks to the exit check of ADR-048 "Accounting": a call
of a renamed body with an old flag and no step is a tool bug, reported as such.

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
the graph would only give it its list of callers. That is an optional last stage, decided
after stage 4 on its measured size.

## Migration plan

Each stage is one commit that adds its part and deletes what it replaces. The gate of each
stage:

- all tests: lint, the 8 shards, the mix check, `vitest.growth.config.ts`;
- growth tests with linear work (< 6× from N to 4N) for chains and cycles of N bodies in each
  new edge kind: scripts, functions in one file, recipes that pass `{{args}}`, npm scripts,
  composite actions;
- the 696 real repos against main: 0 crashes, 0 lost renames, and every step added or removed
  explained in the stage's note in ADR-048;
- branch coverage of `src/application` ≥ 90%.

| Stage | Adds | Deletes | Fixes | Lines (+/-) |
|---|---|---|---|---|
| 0 | the acceptance cases as tests (expected outcomes above, marked open); the growth cases | nothing in `src/` | none | 0 / 0 |
| 1 | `call-graph/` model, `reachOf`, `decideCallers`, `entry` table; shell front-end | `script-run-callers.ts`, `callerSitesIn` of `script-run-flags.ts`, `segment-index.ts` (if no other user), the walks of `script-function-callers.ts` and `shell-callers.ts` | 2, 4, 6, chain control | +600 / -950 |
| 2 | manifest and just front-ends | `manifest-script-callers.ts`, `just-run-callers.ts`, `just-command-line-values.ts`, the forward part of `package-script-sites.ts`, the paste-only keep rule | 3, 3b, jr-via-script, jr-via-npm, jc-export-var | +250 / -320 |
| 3 | YAML front-end with composite actions; unmodelled-text front-end | `call-flag-accounting.ts` except the exit check (~40) | 1a, 1b, 1c, gr | +260 / -290 |
| 4 | make and image front-ends | `make-command-line-callers.ts`, `passed-on-calls.ts`, the caller half of `make-command-line-overrides.ts`, `image-run-callers.ts` | none new; one path for make and images | +260 / -530 |
| 5 (optional) | the caller list of a shell function from the graph | the caller half of `sourced-function-callers.ts`, `sourced-caller-graph.ts` | none | +60 / -200 |

Expected size: the caller mechanisms go from about 2,860 lines to about 1,840 (about 1,430 new
in `call-graph/` and the front-ends, about 410 kept rules: positional sets, split fields,
aliases, make name semantics, the exit check). `src/` goes from 73,236 to about 72,200 lines,
±300. On the real corpus, stage 1 is expected to remove the "callers the tool cannot see"
steps at followed forwarding scripts and to add keeps where a same-file forward reaches a seen
caller with an old flag; stage 3 to add keeps where a composite action or an unmodelled text
passes an old flag.

## Open questions, decided

1. *Is a followed forwarding site an open edge?* No. Only a body with no caller and an open
   `entry`, or a call with a part not read, is open. (Case 6.)
2. *Callers in the generator's own file and in other files?* One node per (file, function,
   definition); its calls come from its file and from every file that sources it. (Cases 2, 4.)
3. *Cycles?* A cycle never renames flags at sites: a site with an old flag keeps the name. A
   cycle with no old flag renames as any closed set. (Case 4.)
4. *Texts no reader models?* A front-end that lexes each line and each quoted part of it emits
   roots before the decision, so it can keep a name. A line it cannot lex calls nothing, as the
   net today; this limit stays written in ADR-048. (Case gr.)
5. *just variables?* `{{x}}` holes, `*args` and exported variables read as `$x` are slots of
   the recipe; `just x=… r`, `--set x …` and recipe arguments fill them. (Cases 3, jr, jc.)
6. *Composite actions?* Their `run` texts are `command-text` roots; `${{ inputs.x }}` is a
   named slot filled by the `with:` of each `uses: ./dir`; an action may be used from other
   repositories, so its `entry` is open. (Case 1.)
7. *Value readers and sourced values?* Not in the graph; `value-readers.ts` keeps its own walk.
   Stage 5 may reuse the caller list only.
8. *Step texts?* The step kinds and texts stay (`caller-arguments` with its edge). Only wrong
   reasons go away, and steps move to the line that writes the flag.
