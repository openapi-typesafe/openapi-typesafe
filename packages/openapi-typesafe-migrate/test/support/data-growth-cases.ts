import type { GrowthCase } from "./growth-cases.js";
import { stepsOf } from "./reader-growth-cases.js";

/**
 * Growth cases of where data goes (ADR-048, the second-shell fallback, review round 8): the
 * destination of each command of a pipe is found in one pass back from its end, the keys that
 * run in one walk over the readers, and a `+=` its place in one pass over the assignments. Each
 * was once a scan per command, per redirection or per assignment.
 */

const BASE = 1000;
const COMMAND = "npx 'openapi-typescript$V' a.yaml -it";

/** One script file, in a project. */
const scriptCase =
  (text: (size: number) => string) =>
  (size: number): Promise<number> =>
    stepsOf({ "gen.sh": text(size) });

/** Lines of `size` copies of a piece, numbered. */
const numberedLines = (size: number, line: (index: number) => string): string =>
  Array.from({ length: size }, (_, index) => `${line(index)}\n`).join("");

/** A long pipe of programs the tool does not know: each stage may run what reaches it. */
const unknownPipe = scriptCase((size) => `echo ${COMMAND}${" | foo".repeat(size)} | sh\n`);

/** A long pipe of filters into a shell: past them, the text is data. */
const filterPipe = scriptCase((size) => `echo ${COMMAND}${" | sed s/x/x/".repeat(size)} | sh\n`);

/** Many writes to one file, which one command runs: each redirection is read once. */
const writesToOneFile = scriptCase((size) => `${`echo ${COMMAND} > g.sh\n`.repeat(size)}sh g.sh\n`);

/** A chain of files, each copied from the one before, and the last run. */
const fileChain = scriptCase((size) => {
  const copies = numberedLines(size, (index) => `cat g${index}.sh > g${index + 1}.sh`);
  return `echo ${COMMAND} > g0.sh\n${copies}sh g${size}.sh\n`;
});

/** A chain of functions, each calling the one before, and the last piped into a shell. */
const functionChain = scriptCase((size) => {
  const calls = numberedLines(size, (index) => `f${index + 1}() { f${index}; }`);
  return `f0() { echo ${COMMAND}; }\n${calls}f${size} | sh\n`;
});

/** Many substitutions that eval runs, each holding a function call. */
const evaluatedCalls = scriptCase(
  (size) => `gen() { echo ${COMMAND}; }\n${'eval "$(gen)"\n'.repeat(size)}`,
);

/** Many `+=` of one variable, which eval runs: each place is found in one pass. */
const appendsToOneVariable = scriptCase((size) => `a=npx\n${"a+=' x'\n".repeat(size)}eval "$a"\n`);

/** Many command lines that echo writes to the terminal, read as plain values. */
const writtenLines = scriptCase((size) =>
  'echo "npx openapi-typescript\\$V a.yaml"\n'.repeat(size),
);

/** Many variables that hold a command line, each written to the terminal: every use is safe. */
const safeVariables = scriptCase((size) =>
  numberedLines(size, (index) => `x${index}='${COMMAND}'; echo "$x${index}"`),
);

/** Many files written and copied, each named by a use that is not proven safe (`cd`). */
const unprovenFiles = scriptCase((size) =>
  numberedLines(size, (index) => `echo ${COMMAND} > g${index}.sh; cp g${index}.sh d; cd d`),
);

/** Many copies of one variable, the last run by trap: each is followed back once. */
const copiedVariables = scriptCase((size) => {
  const copies = numberedLines(size, (index) => `x${index + 1}=$x${index}`);
  return `x0='${COMMAND}'\n${copies}trap "$x${size}" EXIT\n`;
});

/** One find with many commands that it runs: each command is read once. */
const findRuns = scriptCase(
  (size) => `echo ${COMMAND} > g.sh\nfind . ${"-exec sh {} \\; ".repeat(size)}\n`,
);

/** Many writes that `exec` sends to files, which a glob runs. */
const execWrites = scriptCase((size) => {
  const writes = numberedLines(size, (index) => `exec > g${index}.sh; echo "$x"`);
  return `x='${COMMAND}'\n${writes}exec >/dev/tty; sh g*.sh\n`;
});

/** One argument of a safe program with many command substitutions in it. */
const substitutedWord = scriptCase(
  (size) => `x='${COMMAND}'\nrm -f "${"a$(echo b)".repeat(size)}$x"\n`,
);

/** One argument of a safe program with many process substitutions in it. */
const processWord = scriptCase((size) => `x='${COMMAND}'\nrm -f ${"a<(echo b)".repeat(size)}$x\n`);

/** Many `exec` redirections in branches, each joined with the one before. */
const branchExecs = scriptCase(
  (size) => `x='${COMMAND}'\n${"if a; then exec 2>&1 > g.sh; fi\n".repeat(size)}echo "$x"\n`,
);

/** Many files of one name in different folders, each a place of all the others. */
const sameNameFiles = scriptCase((size) =>
  Array.from({ length: size }, (_, index) => `echo '${COMMAND}' > d${index}/Makefile\n`).join(""),
);

/** Many hooks folders and many writes, each write looked up among all the folders. */
const hooksFolders = scriptCase((size) =>
  Array.from(
    { length: size },
    (_, index) => `git config core.hooksPath h${index}; echo '${COMMAND}' > f${index}.sh\n`,
  ).join(""),
);

/** Many lists of names by a prefix, each a place of every variable that it starts. */
const PREFIX_LIST = "for v in $" + "{!x@} $(compgen -v x); do :; done\n";
const prefixLists = scriptCase((size) => `x='${COMMAND}'\n${PREFIX_LIST.repeat(size)}`);

/** One variable with a long name, listed by a prefix: each name walks the prefixes once. */
const longListedName = scriptCase((size) => {
  const name = `x${"y".repeat(size * 8)}`;
  return `${name}='${COMMAND}'\n${PREFIX_LIST}`;
});

/** A safe word of many subscripts, each of them arithmetic. */
const SUBSCRIPT = "$" + "{a[i]}";
const subscriptWord = scriptCase((size) => `x='${COMMAND}'\nrm -f ${SUBSCRIPT.repeat(size)}$x\n`);

export const DATA_GROWTH_CASES: Readonly<Record<string, GrowthCase>> = {
  "a long pipe of unknown programs into a shell": { base: BASE, run: unknownPipe },
  "a long pipe of filters into a shell": { base: BASE, run: filterPipe },
  "many writes to one file that a shell runs": { base: BASE, run: writesToOneFile },
  "a chain of copied files that a shell runs": { base: BASE, run: fileChain },
  "a chain of functions piped into a shell": { base: BASE, run: functionChain },
  "many evaluated substitutions of a function": { base: BASE, run: evaluatedCalls },
  "many appends to one evaluated variable": { base: BASE, run: appendsToOneVariable },
  "many command lines that echo writes": { base: BASE, run: writtenLines },
  "many variables whose every use is safe": { base: BASE, run: safeVariables },
  "many files that unproven uses name": { base: BASE, run: unprovenFiles },
  "a chain of copied variables that trap runs": { base: BASE, run: copiedVariables },
  "one find with many commands it runs": { base: BASE, run: findRuns },
  "many writes that exec sends to files": { base: BASE, run: execWrites },
  "a safe word with many substitutions": { base: BASE, run: substitutedWord },
  "a safe word with many process substitutions": { base: BASE, run: processWord },
  "many execs in branches": { base: BASE, run: branchExecs },
  "many files of one name": { base: BASE, run: sameNameFiles },
  "many hooks folders and writes": { base: BASE, run: hooksFolders },
  "many lists of names by a prefix": { base: BASE, run: prefixLists },
  "a long name listed by a prefix": { base: BASE, run: longListedName },
  "a safe word with many subscripts": { base: BASE, run: subscriptWord },
};
