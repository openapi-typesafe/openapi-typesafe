import { describe, expect, it } from "vitest";
import { lineLiterals } from "../../src/domain/host-code-literals.js";
import type { CodeLanguage } from "../../src/domain/host-code-reader.js";
import { codeTexts } from "../../src/domain/host-code-texts.js";
import { lineAt } from "../../src/domain/text-lines.js";

/** The hole that stands for a part the host fills. */
const OPEN = "$" + "{__host_value}";
/** Any number of words of the program. */
const MANY = '"$' + '{__host_words[@]}"';
const HOLE = "$" + "{x}";
const SLASH: CodeLanguage = { hasHashComments: false, hasSlashComments: true };
const HASH: CodeLanguage = { hasHashComments: true, hasSlashComments: false };

const FILE = { isTable: false, isManifest: false, isData: false, hasSections: false };
const texts = (text: string, language = SLASH, kind = {}) =>
  codeTexts(text, { ...FILE, language, ...kind });
const run = (text: string, language = SLASH, kind = {}) =>
  texts(text, language, kind)
    .filter((one) => !one.isShown)
    .map((one) => one.text);
const shown = (text: string, language = SLASH) =>
  texts(text, language)
    .filter((one) => one.isShown)
    .map((one) => one.text);

describe("codeTexts of JavaScript", () => {
  it.each([
    ["a string", 'execSync("npm run gen -- -it", { cwd });', ["npm run gen -- -it"]],
    ["a template", `exec(\`npm run gen ${HOLE} -it\`);`, [`npm run gen ${OPEN} -it`]],
    ["a tagged template", "await $`pnpm gen -it`;", ["pnpm gen -it"]],
    ["a tag with options", 'await $({ cwd: "a" })`pnpm gen -it`;', ["pnpm gen -it"]],
    ["a program and its list", 'spawn("npm", ["run",\n"gen"], o);', ["npm run gen"]],
    ["both branches", 'exec(ci ? "npm run a" : "npm run b");', ["npm run a", "npm run b"]],
    ["an alternative", 'exec(a?.b ?? "npm run a");', ["npm run a"]],
    ["a regular expression before", 'const r = /[`"]/g; exec(`npm run a`);', ["npm run a"]],
    ["comments around", '// it\'s\n/* " */ exec("npm run a"); // "', ["npm run a"]],
    ["an escaped quote", 'exec("bash gen.sh \\"-it\\"");', ['bash gen.sh "-it"']],
    ["an escape with no one meaning", 'exec("bash gen.sh \\x2dit");', [`bash gen.sh ${OPEN}2dit`]],
  ])("codeTexts with %s given to a run gives its text", (_name, text, expected) => {
    expect(run(text)).toEqual(expected);
  });

  it("codeTexts with a string of a message shows it", () => {
    expect(shown('log("run npm run gen -- -it"); const a = "gen";')).toEqual([
      "run npm run gen -- -it",
    ]);
  });

  it("codeTexts with a list for a function of its own shows its words", () => {
    expect(shown('start("npm", [...base, "run", don`t, "-it"]);')).toEqual([
      `npm "${OPEN}" run "${OPEN}" -it`,
    ]);
  });

  it("codeTexts with a table given to a function of its own shows each row", () => {
    expect(shown('all("x", [["npm", "run"], ["npm", "ci"]], { a: ["b", "c"] });')).toEqual(
      expect.arrayContaining(["npm run", "npm ci", "b c"]),
    );
  });

  it("codeTexts with an unclosed template reads the strings after it", () => {
    expect(run('a = `x\nexec("npm run a");\nb = `')).toEqual([]);
    expect(run('a = "x\nexec("npm run a");')).toEqual(["npm run a"]);
  });

  it("codeTexts places each character at its line of the file", () => {
    const text = 'spawn(\n  "npm",\n  ["run",\n  "it\'s"]);';
    const [found] = texts(text);
    const at = found?.text.indexOf("s'") ?? 0;

    expect(found?.text).toBe("npm run it\\'s");
    expect(lineAt(text, found?.offsetOf?.(at) ?? 0)).toBe(4);
    expect(lineAt(text, found?.offsetOf?.(1000) ?? 0)).toBe(4);
  });
});

describe("codeTexts of Python, Ruby and Groovy", () => {
  it.each([
    ["a joined string", 'os.system("bash gen.sh " + flags)', [`bash gen.sh ${OPEN}`]],
    ["a split string", 'run("npm run gen".split() + extra)', [`npm run gen ${OPEN}`]],
    ["a filled string", 'os.system("sh %s -it" % (a, "b"))', [`sh ${OPEN} -it`]],
    ["a formatted string", 'os.system("sh {} -it".format(a))', [`sh ${OPEN} -it`]],
    ["an f-string", "run(f'sh {{a}} {b} -it')", [`sh {a} ${OPEN} -it`]],
    ["a raw string", "run(r'sh \\d -it')", ["sh \\d -it"]],
    ["another method", 'run("sh a".upper())', [`sh a${OPEN}`]],
    ["a list and a comment", 'run([npx, "a", # "b"\n str(c), ""])', [`"${OPEN}" a "${OPEN}" ''`]],
    ["a condition", 'run("sh a" if ci else "sh b")', ["sh a", "sh b"]],
    ["a command in a name", 'cmd: list[str] = ["npm", "run"] + more', [`npm run ${MANY}`]],
    ["a value in brackets", 'run(("sh a "\n "-it"), cwd="a b")', ["sh a -it"]],
    ["an index", 'run(names["a"], "b")', [`"${OPEN}" b`]],
  ])("codeTexts with %s given to a run gives its text", (_name, text, expected) => {
    expect(run(text, HASH)).toEqual(expected);
  });

  it("codeTexts with a tripled quote reads the lines a backslash joins", () => {
    expect(run("sh '''\n  bash gen.sh \\\n    -it\n'''")).toEqual(["\n  bash gen.sh     -it\n"]);
  });

  it("codeTexts with a named argument of a step reads the script", () => {
    expect(run("sh(script: 'sh a -it', label: 'b c')")).toEqual(["sh a -it"]);
  });

  it("codeTexts with a call without brackets reads its string", () => {
    expect(run("system 'sh a -it'", HASH)).toEqual(["sh a -it"]);
  });

  it("codeTexts with the tuples of a loop shows each", () => {
    expect(shown('for c in (("a", "b"), ("c", "d")):\n  go(c)', HASH)).toEqual(["c d", "a b"]);
  });

  it("codeTexts with a comparison takes it for no name", () => {
    expect(run('run = a == "sh a"\n} ]', HASH)).toEqual([`${OPEN}sh a`]);
  });
});

describe("codeTexts of configs", () => {
  it("codeTexts with a command and its args gives one line", () => {
    const task = '{"command":"npm run","args":["gen",\n"-it"]}';

    expect(run(task)).toEqual(["npm run gen -it"]);
    expect(run('{"command":"npm","args":"run gen"}')).toEqual(["npm run gen"]);
  });

  it("codeTexts of a manifest leaves its scripts and reads its tables", () => {
    const text = '{"scripts":{"a":"sh a"},"lint-staged":{"*":["sh b","c"]},"x":{"y":"sh d"}}';

    expect(run(text, SLASH, { isManifest: true })).toEqual(["sh b", "c"]);
  });

  it("codeTexts of a table reads every string", () => {
    expect(run('{"*":"sh a","b":["c"]}', SLASH, { isTable: true })).toEqual(["sh a", "c"]);
  });

  it("codeTexts with the commands of a target reads strings and objects", () => {
    const text = '{"commands":["sh a -it",{"command":"sh b"}]}';

    expect(run(text).sort()).toEqual(["sh a -it", "sh b"]);
  });

  it("codeTexts of TOML reads the run keys and shows the others", () => {
    const text = '[tasks.a]\nrun = """\nsh a\n"""\nb = "sh b"\n';

    expect(run(text, HASH)).toEqual(["\nsh a\n"]);
    expect(shown(text, HASH)).toEqual(["sh b"]);
  });
});

describe("lineLiterals", () => {
  const literals = (line: string) =>
    lineLiterals(line).map(({ parts }) => parts.map(({ text, isOpen }) => (isOpen ? HOLE : text)));

  it("lineLiterals gives the strings of a line from left to right", () => {
    expect(literals(`a('x "y"', "b\\n", '''c''')`)).toEqual([['x "y"'], ["b\n"], ["c"]]);
  });

  it("lineLiterals skips an escaped quote, an unclosed one and a backquote", () => {
    expect(literals("\\'a' `b` it")).toEqual([]);
    expect(literals("don't")).toEqual([]);
  });

  it("lineLiterals gives an open part for an interpolation", () => {
    expect(literals('"a #{b} c"')).toEqual([["a ", HOLE, " c"]]);
  });
});
