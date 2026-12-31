import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { formatDuration } from "../adapters/terminal-logger/terminal-logger.js";
import { isLocalFileUrl } from "../api/local-file-url.js";
import type { RedoclyConfig } from "../application/ports/redocly-config-source.js";
import {
  filePathOf,
  hasUrlScheme,
  parseUrlLocation,
  withDriveHint,
} from "../domain/location-text.js";
import { terminalSafeText } from "../domain/terminal-text.js";
import { redactLocationSecrets, redactUnparsedUrl } from "../domain/url-secrets.js";
import type { CliArguments } from "./cli-arguments.js";
import type { CliDependencies, GeneratedTypes } from "./cli-dependencies.js";
import { cliError } from "./cli-errors.js";

/** Writing one generated file, or checking it with `--check`, and the line printed for it. */

/** One CLI run: its dependencies, its arguments and when it started. */
export interface CliRun {
  readonly deps: CliDependencies;
  readonly args: CliArguments;
  readonly startedAt: number;
}

/** An output as the user wrote it: `source` names the schema, `output` is the path or URL. */
export interface NamedOutput {
  readonly source: string;
  readonly output: string;
}

/** A generated file: an output with the location of its local file. */
export interface OutputFile extends NamedOutput {
  readonly file: URL;
}

/**
 * `CLI_LOCATION_INVALID` for a location written as a URL that does not parse (the schema
 * argument, stdin, an API's `root`): shown redacted, with the hint for a one-letter scheme
 * (`C://u:p@[::1/x`), as every location flag shows it.
 */
export function locationInvalidError(location: string): Error {
  return unparsedLocationError(LOCATION_NAME, location);
}

/** How an error names a location that no flag names. */
const LOCATION_NAME = "The location";

/**
 * `CLI_LOCATION_INVALID` for the location of a flag, written as a URL that does not parse: every
 * location flag fails so, named as the user gave it (`--redocly`, `The output`), and redacted,
 * with the hint for a one-letter scheme (`C://[::1/x`). A URL that parses but is of the wrong
 * kind fails with the flag's own code instead.
 */
export function unparsedLocationError(name: string, location: string): Error {
  const message = `${name} ${redactUnparsedUrl(location)} is not a valid URL`;
  return cliError("CLI_LOCATION_INVALID", withDriveHint(message, location));
}

/**
 * The URL of a location written as a URL; undefined when it does not parse. The CLI resolves
 * locations against local directories only (the working directory, the folder of
 * `redocly.yaml`), where a relative `file:` URL always has a base.
 */
function urlOfLocation(location: string, base: URL): URL | undefined {
  const resolved = parseUrlLocation(location, base);
  return resolved.kind === "url" ? resolved.url : undefined;
}

/**
 * The URL of a location the user wrote: a URL, else a file path, absolute or relative to the
 * directory of `base` (a directory or file URL). A relative `file:` URL (`file:api.yaml`) resolves
 * against `base` too, as in openapi-typescript. A path is not parsed as a URL, so `#`, `?` and `%`
 * are part of the file name; a backslash separates folders (`filePathOf`). A location with a
 * scheme that does not parse as a URL (`http://[::1/x`) fails with `CLI_LOCATION_INVALID`.
 */
export function resolveLocationUrl(location: string, base: URL): URL {
  if (hasUrlScheme(location)) {
    const url = urlOfLocation(location, base);
    if (url === undefined) {
      throw locationInvalidError(location);
    }
    return url;
  }
  return fileUrlOf(filePathOf(location), base);
}

/**
 * The URL of a path the system gave (the config file Redocly found), taken as it is: a folder of
 * the working directory may have a backslash in its name on macOS and Linux.
 */
export function fileUrlOf(filePath: string, base: URL): URL {
  const baseDirectory = fileURLToPath(new URL(".", base));
  return pathToFileURL(path.resolve(baseDirectory, filePath));
}

const FILE_PROTOCOL = "file:";

/** Segments that name a directory: the directory itself and its parent. */
const DIRECTORY_SEGMENTS: ReadonlySet<string> = new Set([".", ".."]);

/**
 * Whether the location names a directory as written, before resolving drops the sign: a trailing
 * `/` or backslash (`filePathOf`), or a last segment `.` or `..` (`-o gen/.`, `-o a/b/..`). For a
 * URL the parsed path tells it too, since the URL parser drops `.`, `..` and their `%2E` forms.
 */
function namesDirectory(location: string, file: URL): boolean {
  const lastSegment = filePathOf(location).split("/").at(-1);
  return (
    lastSegment === "" || DIRECTORY_SEGMENTS.has(lastSegment ?? "") || file.pathname.endsWith("/")
  );
}

/** How an error names the output. */
const OUTPUT_NAME = "The output";

function invalidOutput(output: string, reason: string): Error {
  const message = `${OUTPUT_NAME} ${redactLocationSecrets(output)} ${reason}`;
  return cliError("CLI_OUTPUT_INVALID", withDriveHint(message, output));
}

/** The URL of the output, if it is a local file that can be written; it may not exist yet. */
function outputUrlOf(run: CliRun, output: string, base: URL): URL {
  const file = parseLocationUrl(output, base);
  if (file === undefined) {
    throw unparsedLocationError(OUTPUT_NAME, output);
  }
  if (file.protocol !== FILE_PROTOCOL) {
    throw invalidOutput(
      output,
      "is not a local file. Write the types to a file path or a file: URL.",
    );
  }
  if (!isLocalFileUrl(file)) {
    throw invalidOutput(output, "names no file on this computer. Use a file path instead.");
  }
  if (namesDirectory(output, file) || run.deps.files.isDirectory(file)) {
    throw invalidOutput(output, "is a directory. Name the file to write the types to in it.");
  }
  return file;
}

/**
 * The output file of `source`, as the user wrote it in `output`, relative to `base`. Fails with
 * `CLI_LOCATION_INVALID` when it is a URL that does not parse, and with `CLI_OUTPUT_INVALID`
 * before anything is generated when it is not a local file (a URL of another scheme) or is a
 * directory (a trailing separator, a last segment `.` or `..`, or a
 * directory on disk). Without this check, `-o dir/` and `-o dir/.` wrote a file named `dir`.
 */
export function outputFileOf(run: CliRun, named: NamedOutput, base: URL): OutputFile {
  return { ...named, file: outputUrlOf(run, named.output, base) };
}

/** A file the CLI reads or writes: `name` is how an error names it, `location` where it is. */
export interface NamedFile {
  readonly name: string;
  readonly location: URL;
}

/**
 * The `files` that are the local file `output`, also through a link or in another letter case. A
 * location that names no local file (a remote schema, `file://host/a.yaml`) is none of them; it
 * fails where it is read or written, for its own schema or API alone.
 */
function filesAtOutput(run: CliRun, output: OutputFile, files: readonly NamedFile[]): NamedFile[] {
  return files.filter(
    ({ location }) => isLocalFileUrl(location) && run.deps.files.isSameFile(location, output.file),
  );
}

/** A location as a path relative to the working directory, as error messages name files. */
function displayPathOf(run: CliRun, location: URL): string {
  return path.relative(fileURLToPath(run.deps.cwd), fileURLToPath(location)) || ".";
}

/** The Redocly config file the run read, if any: no output may replace it. */
export function redoclyConfigFiles(run: CliRun, redocly: RedoclyConfig): NamedFile[] {
  if (!redocly.configFile) {
    return [];
  }
  const location = fileUrlOf(redocly.configFile, run.deps.cwd);
  return [{ name: `Redocly config ${displayPathOf(run, location)}`, location }];
}

/** The local files that `owner` (a schema or an API) was generated from, `$ref`'d ones too. */
export function filesReadBy(run: CliRun, types: GeneratedTypes, owner: string): NamedFile[] {
  return types.localFiles.map((location) => ({
    name: `schema ${displayPathOf(run, location)} that ${owner} reads`,
    location,
  }));
}

/**
 * Fail with `CLI_OUTPUT_IS_INPUT` when `output` is one of the `schemas` (or the Redocly config).
 * Writing it would replace that file with the types, which upstream did without a word. The CLI
 * checks the files it knows before generating, so nothing is loaded or written, and the files
 * that `$ref`s loaded after generating, before anything is written.
 */
export function ensureOutputIsNotSchema(
  run: CliRun,
  output: OutputFile,
  schemas: readonly NamedFile[],
): void {
  const [schema] = filesAtOutput(run, output, schemas);
  if (schema) {
    throw cliError(
      "CLI_OUTPUT_IS_INPUT",
      `The output ${redactLocationSecrets(output.output)} is the ${schema.name}: ` +
        "writing the types would overwrite it. Choose another output file.",
    );
  }
}

/**
 * Fail with `CLI_OUTPUT_DUPLICATE` when the output of an API is also one of `otherOutputs`.
 * Whichever write came last would win, so every API with that output fails, before anything is
 * generated.
 */
export function ensureOutputIsOwn(
  run: CliRun,
  output: OutputFile,
  otherOutputs: readonly NamedFile[],
): void {
  const clashes = filesAtOutput(run, output, otherOutputs);
  if (clashes.length > 0) {
    throw duplicateOutputError(
      output,
      clashes.map(({ name }) => name),
    );
  }
}

/**
 * `CLI_OUTPUT_DUPLICATE` for `output`, which is also the output of the `others` (named). Only
 * APIs share outputs, and the CLI names the API before the message (`ApiFailure`).
 */
export function duplicateOutputError(output: NamedOutput, others: readonly string[]): Error {
  return cliError(
    "CLI_OUTPUT_DUPLICATE",
    `The output ${redactLocationSecrets(output.output)} is also the output of ` +
      `${others.join(", ")}: they would overwrite each other. Give each API its own output file.`,
  );
}

/** As `resolveLocationUrl`, but undefined for a URL that does not parse instead of a throw. */
export function parseLocationUrl(location: string, base: URL): URL | undefined {
  if (hasUrlScheme(location)) {
    return urlOfLocation(location, base);
  }
  return resolveLocationUrl(location, base);
}

/**
 * The line for a written file. It goes to the job log, so the source and the output show no
 * secrets: each is one location as the user wrote it, so its query is hidden also after a space
 * or a quote. A line break or escape sequence in a name cannot start a forged line.
 */
function printDone(run: CliRun, output: OutputFile): void {
  const { style, now } = run.deps;
  const source = terminalSafeText(redactLocationSecrets(output.source));
  const written = terminalSafeText(redactLocationSecrets(output.output));
  const target = style.green(`${source} → ${style.bold(written)}`);
  const duration = style.dim(`[${formatDuration(now() - run.startedAt)}]`);
  run.deps.console.info(`🚀 ${target} ${duration}`);
}

const CRLF = /\r\n/g;
const LF = "\n";

/**
 * The text with LF line ends. Git with `core.autocrlf` checks a committed file out with CRLF on
 * Windows, so `--check` compares lines, not line ends.
 */
function withLfLineEnds(text: string): string {
  return text.replace(CRLF, LF);
}

/**
 * With `--check`, fail with `OUTPUT_STALE` when the file differs from `contents` (line ends
 * aside) and leave it alone otherwise. Without it, write the file and print where it went.
 */
export function emitOutput(run: CliRun, output: OutputFile, contents: string): void {
  if (run.args.isCheck) {
    if (withLfLineEnds(run.deps.files.readText(output.file)) !== withLfLineEnds(contents)) {
      // The original message, then the file: with several APIs it tells which one is stale.
      throw cliError(
        "OUTPUT_STALE",
        `Generated types are not up-to-date! ${redactLocationSecrets(output.output)} differs ` +
          "from its schema.",
      );
    }
    return;
  }
  run.deps.files.writeText(output.file, contents);
  printDone(run, output);
}

/** Write (or `--check`) the types, unless the output is one of the files the run read. */
export function writeOutput(
  run: CliRun,
  output: OutputFile,
  types: GeneratedTypes,
  readFiles: readonly NamedFile[],
): void {
  ensureOutputIsNotSchema(run, output, readFiles);
  emitOutput(run, output, types.contents);
}
