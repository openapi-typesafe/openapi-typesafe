/** A call alone in a value: the name before it, or none, the function and its arguments. */
const CALL_RE =
  /^[{$]*\s*(?:(\w+)\.(?:(?:path|posix|win32)\.)?)?(join|resolve)\(((?:[^()]|\([^()]*\))*)\)\s*}?$/;
const FLAG_RE = /\s-\w/;
/**
 * What takes names from a module of paths, in JavaScript and in Python. The names are one word or
 * one pair of braces, so no text is read again from a second start.
 */
const IMPORT_RES: readonly RegExp[] = [
  /\bimport\s+((?:\w+\s*,\s*)?(?:\{[^{}]*\}|\*\s*as\s+\w+)|\w+)\s*\bfrom\s*["'](?:node:)?path["']/g,
  /\b(?:const|let|var)\s+(\w+|\{[^{}]*\})\s*=\s*require\(["'](?:node:)?path["']\)(?!\s*\.)/g,
  /^[ \t]*from +(?:os(?:\.path)?|posixpath|ntpath)[ \t]+import\b([ \t]*\([^()]*\)|[^\n;#()]+)/gm,
];
const OS_RE = /^([ \t]*import +(?:\w+ *,[ \t]*)*)os(?:\.path)?(?= *(?:[,;#\r]|$))/gm;
/** An import of every name of a module, whichever they are. */
const STAR_RE = /\bimport[ \t]+\*(?!\s*as\b)/;
/** A place of a name that may set it: none of a member, a call, a quoted name or prose. */
const OTHER_RE =
  /(?<![\w$-]|\w\/|(?<!\.\.)\.)(\w+)\b(?![ \t]*[.("'`]|[ \t]+(?!(?:in|of|from|as)\b)\w)/g;
const DECLARED_RE = /\b(?:function\*?|def|class)\s+(\w+)/g;

/**
 * The calls that join one path of its parts. The name of the function, or of its module, must come
 * from a module of paths, and no other place in the file may set it: `" ".join(…)` and a `join`
 * of the file's own give a text of several words.
 */
export class PathJoins {
  private names: ReadonlySet<string> | undefined;
  private readonly source: string;

  constructor(source: string) {
    this.source = source;
  }

  /** Whether a value is one path for sure. */
  isOnePath(written: string): boolean {
    const [, module, name, parts = ""] = CALL_RE.exec(written) ?? [];
    if (name === undefined || FLAG_RE.test(parts)) {
      return false;
    }
    this.names ??= STAR_RE.test(this.source) ? new Set() : pathNames(this.source);
    return this.names.has(module ?? name);
  }
}

/** The names that a file takes from a module of paths and that nothing else sets. */
function pathNames(source: string): ReadonlySet<string> {
  const names = new Set<string>();
  let rest = source.replace(OS_RE, (_, before: string) => {
    names.add("os");
    return before;
  });
  for (const imports of IMPORT_RES) {
    rest = rest.replace(imports, (_, clause: string) => {
      for (const one of clause.split(/[{},()]/)) {
        names.add(one.replace(/\*\s+as\s/, "").trim());
      }
      return "\n";
    });
  }
  for (const [, name = ""] of [...rest.matchAll(OTHER_RE), ...rest.matchAll(DECLARED_RE)]) {
    names.delete(name);
  }
  return names;
}
