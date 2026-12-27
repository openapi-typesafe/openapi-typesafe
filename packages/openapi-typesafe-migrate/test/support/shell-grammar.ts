import { seededRandom } from "./seeded-random.js";

/**
 * A small grammar of shell and Makefile text for the differential fuzz (shell-fuzz.ts) and the
 * growth cases of each reader (reader-growth-cases.ts): old package names and near misses,
 * quotes of every kind, `$(…)`, `${…}`, backquotes, arithmetic, `$$` runs, `-c` strings, `/`
 * suffixes and the openers left unclosed that once made a reader scan to the end of the text;
 * and for the fuzz the shell structures around a command (`case`, here-documents, functions,
 * subshells, groups, arrays) that the readers must see through (ADR-048, step 0).
 * One seed gives one sequence, so the first N pieces of a run of 4N are the pieces of a run of N.
 */

/** The text a generator picks from. */
export type Pick = <T>(items: readonly T[]) => T;

/** A piece picker over a seeded sequence. */
export function picker(seed: number): { pick: Pick; chance: (rate: number) => boolean } {
  const random = seededRandom(seed);
  return {
    pick: (items) => items[Math.floor(random() * items.length)] as never,
    chance: (rate) => random() < rate,
  };
}

export const OLD_NAMES = ["openapi-typescript", "openapi-fetch", "openapi-react-query"] as const;
const NEAR_MISSES = ["openapi-typescriptx", "xopenapi-typescript", "openapi_typescript", "openapi"];
const PLAIN = ["foo", "a.yaml", "-it", "--immutable", "x", "node_modules/.bin"];
const NAMES = [...OLD_NAMES, ...OLD_NAMES, ...NEAR_MISSES, ...PLAIN];
/** Shell expansions; `{V}` is replaced by a variable name. */
const SHELL_EXPANSIONS = ["$(V)", `\${V}`, "`V`", "$(npm bin)", "$((1+2))", "$V", "$1", "$@"];
const SUFFIXES = ["", "", "/x", "/bin/cli.js", ".cmd", "@1"];
const PROGRAMS = ["npx", "foo", "chronic", "node", "pnpm exec", "openapi-typescript"];
const SEPARATORS = [" ; ", " && ", " | ", " || "];
/** Openers left unclosed, which the shell reports and a reader must not scan from each. */
const OPEN = ["$(", "`", "${", "'", '"', "(", "$$(", "$$$$("];

/** One word of a few glued pieces: names, expansions, quotes and a suffix. */
export function shellWord({ pick, chance }: ReturnType<typeof picker>): string {
  const pieces = [chance(0.3) ? pick(SHELL_EXPANSIONS) : "", pick(NAMES)];
  if (chance(0.3)) {
    pieces.push(pick(SHELL_EXPANSIONS));
  }
  const word = `${pieces.join("")}${pick(SUFFIXES)}`;
  if (chance(0.15)) {
    return `'${word}'`;
  }
  return chance(0.15) ? `"${word}"` : word;
}

/** One shell command line: a program, its words, and now and then a `-c` string or a list. */
export function shellLine(random: ReturnType<typeof picker>): string {
  const words = Array.from({ length: 1 + Math.floor(random.chance(0.5) ? 3 : 1) }, () =>
    shellWord(random),
  );
  const command = `${random.pick(PROGRAMS)} ${words.join(" ")}`;
  if (random.chance(0.15)) {
    return `sh -c "${command.replaceAll('"', '\\"')}"`;
  }
  return random.chance(0.2) ? `${command}${random.pick(SEPARATORS)}${shellLine(random)}` : command;
}

/**
 * Pieces of adversarial text for the growth cases: words, and the openers left unclosed that a
 * reader scanning from each to the end of the text or line would make square.
 */
export function adversarialPieces(seed: number, count: number): string[] {
  const random = picker(seed);
  return Array.from({ length: count }, () =>
    random.chance(0.3) ? `${random.pick(NAMES)}${random.pick(OPEN)}` : shellWord(random),
  );
}

/** The fuzz grammar: the generator, its near misses, and the pieces glued around its name. */
export const GENERATOR = "openapi-typescript";
const NEAR_NAMES = ["openapi-typescriptx", "xopenapi-typescript", "openapi_typescript", "foo"];
export const FUZZ_NAMES = [GENERATOR, GENERATOR, GENERATOR, "openapi-fetch", ...NEAR_NAMES];

/** Shell expansions as a shell script writes them; a recipe doubles their `$`. */
export const FUZZ_EXPANSIONS = [
  "$(V)",
  `\${V}`,
  "`v`",
  "$(npm bin)",
  "$((1+2))",
  "$V",
  // The oracle's `b` writes a marker; bash's own `echo` writes what it writes.
  "$(b)",
  // A quote ends a parameter's name: the name glued after it is still part of the program.
  '"$V"',
  "$V''",
  // An escaped substitution is text: `"\$(V)"` is the six characters `$(V)`.
  '"\\$(V)"',
];
/** Make references, written as such in a recipe. */
export const MAKE_REFERENCES = ["$(MV)", `\${MV}`, "$(call F,x)", "$(strip $(MV))"];
/** Just interpolations, which just fills before the shell reads the line. */
export const JUST_INTERPOLATIONS = ["{{JV}}"];
/** A `/` between a glued expansion and the name: the expansion is then a folder. */
export const GLUE_SEPARATORS = ["", "", "", "/"];
export const FUZZ_SUFFIXES = ["", "", "", "/x", "@1"];
export const FUZZ_PREFIXES = ["", "", "", "./node_modules/.bin/", "/opt/bin/"];
/**
 * Windows paths and suffixes, for the kinds added in step 3 of ADR-048 only, so the cases of the
 * older kinds stay the cases of the decision dumps. cmd.exe reads `\` as a folder separator and
 * finds a bin's `.cmd` by itself; bash reads the same `\` as an escape (shell-fuzz-oracle.ts).
 */
export const WINDOWS_PREFIXES = [
  "",
  "",
  "node_modules\\.bin\\",
  "C:\\tools\\",
  "./node_modules/.bin/",
];
export const WINDOWS_SUFFIXES = ["", "", ".cmd", ".exe", "@1"];
/**
 * The generator's name in pieces that the shell joins: quotes, a variable's default, an escape,
 * a line join, ANSI-C quoting. A kind of its own (`split`), so the cases of the other kinds stay
 * the cases of the decision dumps. The last ones run another program.
 */
export const SPLIT_NAMES = [
  "'openapi-'typescript",
  '"openapi-"typescript',
  'open"api-typescript"',
  `openapi-\${K:-typescript}`,
  `\${P:-openapi-}typescript`,
  "openapi-\\typescript",
  "openapi-\\\ntypescript",
  "$'openapi-\\x74ypescript'",
  "$'\\x6fpenapi-typescript'",
  "openapi-$'typescript'",
  "'openapi-'typescriptx",
  `openapi-\${K:-fetch}`,
  `openapi-\${K:-x}`,
];
export const LAUNCHERS = ["npx ", "npx ", "", "pnpm exec ", "chronic npx "];
export const QUOTES = ["", "", "", "'", '"'];

/** Noise lines with no old name that may hide the lines after them from a careless reader. */
export const NOISE_LINES = [
  "echo don't",
  'echo a$(echo "(")',
  'echo ")"',
  "echo $(b)",
  "foo `echo x` 'a;b'",
  'sh -c "foo $(echo (x))"',
  `echo \${V:-(}`,
  "x=1; foo \\",
  "  bar",
  "case x in a) foo;; (b) bar;; esac",
  'echo "$(case x in a) echo ")";; esac)"',
  "f() { foo; }",
  "(foo; bar)",
  "{ foo; }",
  'A=(a "b)" c)',
  'echo "\\$(" x',
  `echo \${V`,
  "echo $((1",
  "A=(x",
  "echo `x",
  "echo $(x",
];
/**
 * Noise of several lines, for files that one shell reads whole (scripts, `.ONESHELL` recipes,
 * shebang recipes of just): a here-document body is data, so its quote opens nothing.
 */
export const NOISE_BLOCKS = [
  "cat <<'EOF'\nDon't ( $(\nEOF",
  'cat <<-EOF\n\techo ")" `\n\tEOF',
  'echo "$(cat <<EOF\n)\nEOF\n)"',
  // An empty body is a derived text of no characters; it must still have a place.
  "cat <<EOF\nEOF",
];

/** The structures around the generator command `CMD` that one line holds. */
export const LINE_WRAPPERS = [
  "CMD",
  "CMD",
  "CMD",
  "CMD",
  "(CMD)",
  "{ CMD; }",
  "if true; then CMD; fi",
  "f() { CMD; }; f",
  "case x in x) CMD;; esac",
  "case x in (x) CMD;; esac",
  'echo "$(case x in x) CMD;; esac)"',
  `A=(CMD); "\${A[@]}"`,
  "X=$(CMD)",
];
/**
 * Structures of a shell script around the generator command (ADR-048 step 2 review): a script
 * that another shell reads after this one expands it, and every place where bash evaluates a
 * substitution, arithmetic too. Make and just texts keep the shared lists above.
 */
export const SCRIPT_LINE_WRAPPERS = [
  'sh -c "CMD"',
  "sh -c 'CMD'",
  'eval "CMD"',
  'x="CMD"; eval "$x"',
  // eval joins its words with spaces and parses them again, at every layer.
  "eval CMD",
  'eval eval "CMD"',
  "eval 'eval \"CMD\"'",
  "builtin eval CMD",
  "(( x = $(CMD) ))",
  "((x=`CMD`))",
  "echo $(( $(CMD) + 1 ))",
  "for (( i=$(CMD); i<1; i++ )); do :; done",
  "if (( $(CMD) )); then :; fi",
  `echo \${a[$(CMD)]}`,
  "a[$(CMD)]=1",
  "select x in $(CMD); do break; done <<< 1",
  "time -p CMD",
  "coproc CMD; wait",
  "function f ( CMD ); f",
  // The text that echo or printf writes into a second shell, which parses it again: the
  // sinks (a pipe into a shell, a substitution that eval or a shell runs, a variable that eval
  // runs) and the producers, modelled or unread (escapes, a group, a program it does not know).
  "eval \"$(printf '%s ' CMD)\"",
  "eval $(printf '%s ' CMD)",
  "sh -c \"$(printf '%s ' CMD)\"",
  "x=$(printf '%s ' CMD); eval \"$x\"",
  "printf '%s ' CMD | sh",
  'eval "$(echo CMD)"',
  "echo CMD | bash",
  "printf '%b ' CMD | sh",
  "printf -v x '%s ' CMD; eval \"$x\"",
  "{ echo CMD; } | sh",
  "(echo CMD) | sh",
  "echo CMD | tee /dev/null | sh",
  "echo CMD | sudo sh",
  "echo CMD | env sh -s",
  "/bin/echo CMD | sh",
  'eval "$(echo CMD | cat)"',
  'sh <<< "$(echo CMD)"',
  "sh < <(echo CMD)",
  "echo -e CMD | sh",
  "echo -E CMD | sh",
];
/** Structures of several lines of a shell script around the generator command. */
export const SCRIPT_BLOCK_WRAPPERS = [
  "cat <<EOF\n$(CMD)\nEOF",
  "sh <<EOF\nCMD\nEOF",
  "cat <<EOF | bash\nCMD\nEOF",
];
/** Structures of several lines around the generator command. */
export const BLOCK_WRAPPERS = [
  "cat <<EOF | sh\nCMD\nEOF",
  "case x in\n  x)\n    CMD\n    ;;\nesac",
  "f() {\n  CMD\n}\nf",
  // A here-document body is data: a reader that reads line by line runs it.
  ": <<'EOF'\nCMD\nEOF",
];
