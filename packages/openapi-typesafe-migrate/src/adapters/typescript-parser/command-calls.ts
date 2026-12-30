import ts from "@typescript/typescript6";
import {
  anyWords,
  emptyPart,
  type HostCommand,
  type HostPart,
  type HostWord,
  openPart,
} from "../../domain/host-scripts.js";
import type { Span } from "../../domain/source/span.js";
import { CommandFunctions } from "./command-functions.js";
import { unwrapped } from "./generator-calls.js";
import { type LiteralNode, literalCharacters } from "./literal-characters.js";

/**
 * The commands that a script starts itself: the arguments of the calls of a function that runs
 * a command (command-functions.ts). Every other string (a message, a fixture, a pattern, a value
 * held for later) is no command here.
 */

const SHELL_OPTION = "shell";
/** How wide the `${` that opens a hole of a template is. */
const HOLE_OPEN_WIDTH = 2;
/** A cheap test that a script may start a command: it names the module that does. */
const COMMAND_MODULE = "child_process";

/** Whether an argument is the options of a call that asks for a shell (`{ shell: true }`). */
const hasShell = (value: ts.Expression): boolean =>
  ts.isObjectLiteralExpression(value) &&
  value.properties.some(
    (property) =>
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === SHELL_OPTION &&
      property.initializer.kind !== ts.SyntaxKind.FalseKeyword,
  );

/** The operands of a chain of `+`, from left to right; the parser nests one per `+`. */
function joinedOperands(node: ts.Expression): ts.Expression[] {
  const operands: ts.Expression[] = [];
  let left = unwrapped(node).value;
  while (ts.isBinaryExpression(left) && left.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    operands.push(left.right);
    left = unwrapped(left.left).value;
  }
  return [left, ...operands.reverse()];
}

/** Reads the calls of one script. */
class CommandCalls {
  readonly found: HostCommand[] = [];
  private readonly file: ts.SourceFile;
  private readonly functions: CommandFunctions;

  constructor(file: ts.SourceFile) {
    this.file = file;
    this.functions = new CommandFunctions(file);
  }

  /** Reads the calls of `node` and of all it holds. */
  read(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      this.readCall(node);
    }
    ts.forEachChild(node, (child) => this.read(child));
  }

  /** `spawn("npx", ["a"], { shell: true })`: a shell gets the words joined by blanks. */
  private readCall({ expression, arguments: values }: ts.CallExpression): void {
    const form = this.functions.formOf(expression);
    const [first, second] = values;
    if (form === undefined || first === undefined) {
      return;
    }
    const hasList =
      form === "program" && second !== undefined && !ts.isObjectLiteralExpression(second);
    const isLine = form === "line" || values.some(hasShell);
    const words = [this.partsOf(first), ...(hasList ? this.wordsOf(second) : [])];
    this.found.push({ form: isLine ? "line" : "words", words });
  }

  /** The words of a list; the words of anything else are not known, nor how many they are. */
  private wordsOf(expression: ts.Expression): HostWord[] {
    const list = unwrapped(expression).value;
    return ts.isArrayLiteralExpression(list)
      ? list.elements.map((item) =>
          ts.isSpreadElement(item) ? anyWords(this.spanOf(item)) : this.partsOf(item),
        )
      : [anyWords(this.spanOf(list))];
  }

  private spanOf(node: ts.Node): Span {
    return { start: node.getStart(this.file), end: node.getEnd() };
  }

  /** The parts of a string: what the file writes, and the values that the program fills. */
  private partsOf(expression: ts.Expression): HostPart[] {
    return joinedOperands(expression).flatMap((node) => {
      if (ts.isTemplateExpression(node)) {
        return this.templateParts(node);
      }
      return ts.isStringLiteralLike(node) ? this.literal(node) : openPart(this.spanOf(node));
    });
  }

  /** `${…}` is a value from its `$` to its brace, as a step names it. */
  private templateParts({ head, templateSpans }: ts.TemplateExpression): HostPart[] {
    const parts: HostPart[] = [this.literal(head)];
    let holeStart = head.getEnd() - HOLE_OPEN_WIDTH;
    for (const { literal } of templateSpans) {
      const span = { start: holeStart, end: literal.getStart(this.file) + 1 };
      parts.push(openPart(span), this.literal(literal));
      holeStart = literal.getEnd() - HOLE_OPEN_WIDTH;
    }
    return parts;
  }

  private literal(node: LiteralNode): HostPart {
    const characters = literalCharacters(node, this.file);
    if (characters === undefined) {
      return openPart(this.spanOf(node));
    }
    return characters.text === "" ? emptyPart(this.spanOf(node)) : { ...characters, isOpen: false };
  }
}

/** The commands that a script starts itself (above), in the order of the text. */
export function commandCalls(file: ts.SourceFile): HostCommand[] {
  if (!file.text.includes(COMMAND_MODULE)) {
    return [];
  }
  const calls = new CommandCalls(file);
  calls.read(file);
  return calls.found;
}
