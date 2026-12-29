import {
  assignmentsOf,
  exportedNames,
  isAllExported,
  valueExpression,
} from "../just-assignments.js";
import { attributeLines } from "../just-attributes.js";
import type { JustValue } from "../just-concatenations.js";
import { dependenciesOf, type JustDependency } from "../just-dependencies.js";
import { assignedValues, type JustText } from "../just-expression-values.js";
import { type RecipeHeader, recipeHeaders } from "../just-recipe-parameters.js";
import type { JustSource } from "../just-source.js";
import {
  type ExpressionWords,
  expressionStart,
  expressionWords,
  isFlaglessText,
  type NameFacts,
  passedWords,
} from "../just-value-words.js";
import { appendAll, pushTo } from "../list-append.js";
import { type Slot, slotKey } from "./caller-slots.js";
import type { BodyKey, NamedParameter } from "./graph-calls.js";
import { recipeBody } from "./shell-bodies.js";

/**
 * A just module as the call graph reads it (just-calls.ts): the recipes of its files with their
 * parameters by position and by name, and its variables with what the files give them. A recipe is
 * keyed by its own file, whatever module reads it.
 */

/** A recipe: what a call fills, and the recipes it runs. */
export interface JustRecipe {
  readonly name: string;
  /** The file that defines it. */
  readonly path: string;
  readonly body: BodyKey;
  readonly header: RecipeHeader;
  /** The most words of a command line that just gives it; the next names another recipe. */
  readonly maxArguments: number;
  readonly parameters: ReadonlyMap<string, NamedParameter>;
  /** Whether its shells get its arguments as `$1` and `"$@"`. */
  readonly isPositional: boolean;
  readonly dependencies: readonly JustDependency[];
}

/** `alias t := types` */
const ALIAS_RE = /^alias[ \t]+([A-Za-z_][A-Za-z0-9_-]*)[ \t]*:=[ \t]*([A-Za-z_][A-Za-z0-9_:-]*)/gm;
const POSITIONAL_SETTING_RE =
  /^set[ \t]+positional-arguments(?:[ \t]*:=[ \t]*true)?[ \t]*(?:#.*)?$/m;
const POSITIONAL_ATTRIBUTE_RE = /[[,][ \t]*positional-arguments[ \t]*[\],]/;
const DEFAULT_ATTRIBUTE_RE = /[[,][ \t]*default[ \t]*[\],]/;
const NAME_RE = /[A-Za-z_][A-Za-z0-9_-]*/g;

const NAME_SEPARATOR = "\u0000";
/** The key of a name that a file defines. */
const definedIn = (path: string, name: string): string => `${path}${NAME_SEPARATOR}${name}`;

/** The names an expression reads: its words outside its strings. */
export function expressionNames(text: string, { start, end, literals }: JustValue): string[] {
  const names: string[] = [];
  let from = start;
  for (const literal of [...literals, { start: end, end }]) {
    appendAll(names, text.slice(from, literal.start).match(NAME_RE) ?? []);
    from = literal.end;
  }
  return names;
}

/** The parameters of a recipe by name, each default with the slots it reads. */
function namedParameters(
  text: string,
  header: RecipeHeader,
  isVariable: (name: string) => boolean,
): Map<string, NamedParameter> {
  const defaults = new Map(header.defaults.map((found) => [found.name, found]));
  const named = new Map<string, NamedParameter>();
  header.parameters.forEach(({ name, isVariadic }, index) => {
    const value = defaults.get(name);
    const read = value === undefined ? [] : expressionNames(text, value);
    const slots = read.flatMap((one): Slot[] => {
      const earlier = named.get(one);
      if (earlier !== undefined) {
        return [earlier.slot, ...earlier.defaults];
      }
      return isVariable(one) ? [{ kind: "variable", name: one }] : [];
    });
    const unique = new Map(slots.map((slot) => [slotKey(slot), slot]));
    const slot = { kind: isVariadic ? "from" : "at", position: index + 1 } as const;
    named.set(name, { slot, defaults: [...unique.values()] });
  });
  return named;
}

/** The recipes and variables of one just module (above). */
export class JustFile {
  readonly source: JustSource;
  /** The path of the module (just-source.ts). */
  readonly path: string;
  readonly text: string;
  readonly recipes: readonly JustRecipe[];
  readonly assignments: ReturnType<typeof assignmentsOf>;
  readonly headers: readonly RecipeHeader[];
  private readonly isAllExported: boolean;
  /** Whether the shells of every recipe get its arguments as `$1` and `"$@"`. */
  private readonly isAllPositional: boolean;
  private readonly exported: ReadonlySet<string>;
  private readonly values: ReadonlyMap<string, JustValue>;
  private readonly textOf: (name: string) => JustText;
  private readonly ruledOut = new Map<string, boolean>();
  /** The variables whose values read each variable. */
  private readonly readers = new Map<string, string[]>();
  /** The recipes and the targets of the aliases that each file defines, by file and name. */
  private readonly named = new Map<string, JustRecipe[]>();
  private readonly aliases = new Map<string, string[]>();
  /** Every definition of the names that the roots of the module set in different ways. */
  private readonly ambiguous = new Map<string, JustValue[]>();

  constructor(source: JustSource) {
    const { path, text } = source;
    this.source = source;
    this.path = path;
    this.text = text;
    this.assignments = assignmentsOf(text);
    this.headers = recipeHeaders(text);
    this.isAllExported = isAllExported(text);
    this.isAllPositional = POSITIONAL_SETTING_RE.test(text);
    this.exported = exportedNames(text, this.assignments, []);
    const unknown = source.ambiguousNames(this.assignments);
    for (const one of this.assignments.filter(({ name }) => unknown.has(name))) {
      pushTo(this.ambiguous, one.name, valueExpression(one));
    }
    const sure = this.assignments.filter(({ name }) => !unknown.has(name));
    this.values = new Map(sure.map((one) => [one.name, valueExpression(one)]));
    this.textOf = assignedValues(text, this.values);
    for (const { name, ...value } of this.assignments.map(valueExpression)) {
      for (const read of new Set(expressionNames(text, value))) {
        pushTo(this.readers, read, name);
      }
    }
    this.recipes = this.headers.map((header) => this.recipeOf(header));
    this.indexNames();
  }

  private recipeOf(header: RecipeHeader): JustRecipe {
    const { text } = this;
    const isVariadic = header.parameters.some((one) => one.isVariadic);
    const attributes = attributeLines(text, header);
    const place = this.source.placeOf(header.start);
    return {
      name: header.name,
      body: recipeBody(place.path, place.at),
      path: place.path,
      header,
      maxArguments: isVariadic ? Number.POSITIVE_INFINITY : header.parameters.length,
      parameters: namedParameters(text, header, (name) => this.isVariable(name)),
      isPositional:
        this.isAllPositional || attributes.some((line) => POSITIONAL_ATTRIBUTE_RE.test(line)),
      dependencies: dependenciesOf(text, header),
    };
  }

  private indexNames(): void {
    for (const recipe of this.recipes) {
      pushTo(this.named, definedIn(recipe.path, recipe.name), recipe);
    }
    for (const match of this.text.matchAll(ALIAS_RE)) {
      const [, alias = "", target = ""] = match;
      const { path } = this.source.partAt(match.index);
      this.aliasNames.push({ path, name: alias });
      pushTo(this.aliases, definedIn(path, alias), target);
    }
  }

  /** The aliases of the module, each with its file. */
  readonly aliasNames: { readonly path: string; readonly name: string }[] = [];

  /** The recipes that the files of `scope` define by a name. */
  recipesIn(scope: ReadonlySet<string>, name: string): readonly JustRecipe[] {
    return [...scope].flatMap((path) => this.named.get(definedIn(path, name)) ?? []);
  }

  /** What the aliases of a name in the files of `scope` run. */
  aliasTargets(scope: ReadonlySet<string>, name: string): readonly string[] {
    return [...scope].flatMap((path) => this.aliases.get(definedIn(path, name)) ?? []);
  }

  /**
   * The recipes that `just` with no recipe may run: the first of a root, as just takes none from
   * an import, or one marked `[default]`.
   */
  defaultRecipes(scope: ReadonlySet<string>): readonly JustRecipe[] {
    return this.defaults.filter(({ path }) => scope.has(path));
  }

  private get defaults(): readonly JustRecipe[] {
    this.knownDefaults ??= this.readDefaults();
    return this.knownDefaults;
  }

  private knownDefaults: readonly JustRecipe[] | undefined;

  private readDefaults(): JustRecipe[] {
    const seen = new Set(this.source.parts.flatMap(({ path, isRoot }) => (isRoot ? [] : [path])));
    return this.recipes.filter(({ path, header }) => {
      const isFirst = !seen.has(path);
      seen.add(path);
      const attributes = attributeLines(this.text, header);
      return isFirst || attributes.some((line) => DEFAULT_ATTRIBUTE_RE.test(line));
    });
  }

  /** The names of the module's variables. */
  get variables(): Iterable<string> {
    return [...this.values.keys(), ...this.ambiguous.keys()];
  }

  /** `path:line` of an offset. */
  readonly locate = (offset: number): string => this.source.locate(offset);

  isVariable(name: string): boolean {
    return this.values.has(name) || this.ambiguous.has(name);
  }

  /** The one value the module sets a variable to, or undefined where there is none or several. */
  valueOf(name: string): JustValue | undefined {
    return this.values.get(name);
  }

  /** Whether the shells of a recipe get a name as an environment variable. */
  isExported(name: string, header: RecipeHeader | undefined): boolean {
    const parameter = header?.parameters.find((one) => one.name === name);
    return this.isAllExported || (parameter?.isExported ?? this.exported.has(name));
  }

  /** A variable that a call sets, and every variable whose value reads it. */
  settingsOf(name: string): ReadonlySet<string> {
    const found = new Set(this.isVariable(name) ? [name] : []);
    // A set grows while it is read, so this follows readers of readers, each once.
    for (const one of found) {
      for (const reader of this.readers.get(one) ?? []) {
        found.add(reader);
      }
    }
    return found;
  }

  /** What the names of the file's own variables give. */
  readonly facts: NameFacts = {
    textOf: (name) => this.textOf(name),
    isRuledOut: (name) => this.isRuledOut(name),
  };

  /** What the file gives a variable that no call sets. */
  wordsOf(name: string): ExpressionWords | undefined {
    const several = this.ambiguous.get(name);
    if (several !== undefined) {
      const words = several.map((one) => expressionWords(this.text, one, this.facts));
      return {
        text: undefined,
        strings: words.flatMap(passedWords),
        isFlagRuledOut: true,
      };
    }
    const value = this.values.get(name);
    return value === undefined ? undefined : expressionWords(this.text, value, this.facts);
  }

  /** Whether a variable's start rules a flag out, read along the chain of its first names. */
  private isRuledOut(name: string): boolean {
    const chain: string[] = [];
    let answer: boolean | undefined;
    for (let next = name; answer === undefined; ) {
      answer = this.ruledOut.get(next);
      const value = this.values.get(next);
      const known = this.textOf(next);
      if (answer !== undefined || value === undefined || chain.length > this.values.size) {
        break;
      }
      chain.push(next);
      const start = known === undefined ? expressionStart(this.text, value) : isFlaglessText(known);
      answer = typeof start === "boolean" ? start : undefined;
      next = typeof start === "boolean" ? next : start.name;
    }
    for (const one of chain) {
      this.ruledOut.set(one, answer === true);
    }
    return answer === true;
  }
}
