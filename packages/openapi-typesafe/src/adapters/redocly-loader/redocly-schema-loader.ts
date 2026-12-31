import {
  type BaseResolver,
  bundle,
  type Document,
  type LocationObject,
  lintDocument,
  type NormalizedProblem,
  type Config as RedoclyConfig,
} from "@redocly/openapi-core";
import type { Logger } from "../../application/ports/logger.js";
import type {
  LoadedSchema,
  SchemaLoader,
  SchemaLoadRequest,
} from "../../application/ports/schema-loader.js";
import { withStackOverflowReportedAsync } from "../../application/stack-overflow.js";
import { DocumentValueError } from "../../domain/openapi/invalid-value-error.js";
import { redactLocationSecrets } from "../../domain/url-secrets.js";
import { WARNING_CODES, warningText } from "../../domain/warnings.js";
import type { OpenAPI3 } from "../../types.js";
import { removeBundledMappingCopies, schemaKeysOf } from "./bundled-mapping-copies.js";
import { repairBundledRefs } from "./bundled-ref-repair.js";
import { withLoadedPlaceNamed } from "./invalid-value-places.js";
import { loadedDocuments, localFilesRead } from "./loaded-documents.js";
import { findMalformedRefs, malformedRefsError } from "./malformed-refs.js";
import { pointMappingNamesAtSchemas } from "./mapping-schema-names.js";
import { documentConfigOf, withoutEmptyTypeNames } from "./node-types.js";
import { assertOpenAPI3 } from "./openapi-version.js";
import {
  type ComponentRenaming,
  componentKeysOf,
  renameQueryNamedComponents,
} from "./query-named-components.js";
import { RefAccessResolver } from "./ref-access.js";
import { checkRefsResolve, type RefResolutionFindings } from "./ref-resolution-check.js";
import { REF_CYCLE_MESSAGE } from "./ref-resolution-steps.js";
import {
  RedirectedUrls,
  type RemoteDocumentLimits,
  resolveConfigWithAccess,
} from "./remote-fetch.js";
import {
  isFileSource,
  type ResolvedLoadRequest,
  remoteRootRef,
  sourceAbsoluteRef,
} from "./resolved-source.js";
import { refCycleError, schemaInvalidError } from "./schema-load-errors.js";
import { parseSchema, resolveSchemaSource } from "./schema-source.js";
import { unsupportedKeysError } from "./unsupported-keys.js";
import { isWalkFailing } from "./visitorless-walk.js";

/**
 * The SchemaLoader port on Redocly 1.34 (ADR-005): parse any inherited source type, then lint and
 * bundle with the given Redocly config. Problems go to the logger; errors fail the load.
 */
export interface RedoclySchemaLoaderOptions {
  readonly redoc: RedoclyConfig;
  readonly logger: Logger;
  /** A monotonic time in milliseconds, for the debug durations. */
  readonly now: () => number;
  /** Time limit of one remote fetch, unless the Redocly config brings its own `customFetch`. */
  readonly remoteRefTimeoutMs: number;
  readonly remoteDocumentLimits: RemoteDocumentLimits;
}

/** Report the document problems Redocly throws as typed errors; anything else passes through. */
async function rethrowDocumentError(
  error: unknown,
  root: Document,
  resolver: BaseResolver,
): Promise<never> {
  if (error instanceof Error && error.message === REF_CYCLE_MESSAGE) {
    throw refCycleError(error);
  }
  if (error instanceof URIError) {
    throw malformedRefsError(findMalformedRefs(await loadedDocuments(root, resolver)), error);
  }
  if (error instanceof DocumentValueError) {
    throw withLoadedPlaceNamed(error, root, await loadedDocuments(root, resolver));
  }
  throw error;
}

/** One document in a load: its resolver, and the user's config with the document's node types. */
interface LoadStep {
  readonly document: Document;
  readonly resolver: BaseResolver;
  readonly redoc: RedoclyConfig;
}

/**
 * Report a `TypeError` of the lint or the bundle as the keys it comes from, where the walk itself
 * fails on them. An error of a user's rule or decorator is not from the walk and passes through.
 */
async function rethrowStepError(
  error: unknown,
  step: LoadStep,
  { suspectKeys }: RefResolutionFindings,
): Promise<never> {
  if (error instanceof TypeError && suspectKeys.length > 0) {
    if (await isWalkFailing(step.document, step.resolver, step.redoc.styleguide)) {
      throw unsupportedKeysError(suspectKeys);
    }
  }
  return rethrowDocumentError(error, step.document, step.resolver);
}

class RedoclySchemaLoader implements SchemaLoader {
  readonly #options: RedoclySchemaLoaderOptions;

  constructor(options: RedoclySchemaLoaderOptions) {
    this.#options = options;
  }

  async load(request: SchemaLoadRequest): Promise<LoadedSchema> {
    // Resolved once, before any step reads the source: URL text is then a URL in every step.
    const source = await resolveSchemaSource(request.source, request.cwd, request.writtenSource);
    const resolved = { ...request, source };
    const resolver = this.#resolver(resolved);
    // Parsing is guarded too: `JSON.stringify` of a deep object source overflows the stack on
    // Node.js 22 and 24, before linting starts.
    const bundled = await withStackOverflowReportedAsync("load", () =>
      this.#parseAndBundle(resolved, resolver),
    ).catch((error: unknown) => {
      throw resolver.firstRefusal ?? error;
    });
    // A refused `$ref` is an unresolved-`$ref` problem, which a Redocly config can turn off.
    if (resolver.firstRefusal !== undefined) {
      throw resolver.firstRefusal;
    }
    return bundled;
  }

  async #parseAndBundle(
    request: ResolvedLoadRequest,
    resolver: BaseResolver,
  ): Promise<LoadedSchema> {
    const { logger, now } = this.#options;
    const configLoadedAt = now();
    logger.debug("Loaded Redoc config", "redoc", now() - configLoadedAt);
    const parseStartedAt = now();
    const absoluteRef = sourceAbsoluteRef(request.source, request.cwd);
    const document = await parseSchema(request.source, { absoluteRef, resolver });
    logger.debug("Parsed schema", "redoc", now() - parseStartedAt);
    assertOpenAPI3(document.parsed);
    // The resolver parses a document it loads from a URL, and points its mapping names at their
    // schemas as it parses (`RefAccessResolver.parseDocument`); a second walk would change nothing.
    if (request.source.kind !== "url") {
      pointMappingNamesAtSchemas(document.parsed);
    }
    const bundled = await this.#lintAndBundle(document, resolver, request.shouldLint);
    const isRootAFile = isFileSource(request.source);
    const localFiles = await localFilesRead(document, resolver, isRootAFile);
    return { document: bundled, localFiles };
  }

  #resolver(request: ResolvedLoadRequest): RefAccessResolver {
    const { redoc, remoteRefTimeoutMs, remoteDocumentLimits } = this.#options;
    // One record per load, as the resolver and its cache are.
    const redirects = new RedirectedUrls();
    const config = resolveConfigWithAccess(redoc.resolve, {
      timeoutMs: remoteRefTimeoutMs,
      access: request.refAccess,
      rootUrl: remoteRootRef(request.source, request.cwd),
      maxParallelFetches: remoteDocumentLimits.maxParallelFetches,
      bodyLimits: remoteDocumentLimits,
      redirects,
    });
    return new RefAccessResolver(config, {
      access: request.refAccess,
      maxRemoteDocuments: remoteDocumentLimits.maxDocuments,
      maxRemoteNodes: remoteDocumentLimits.maxNodes,
      redirects,
    });
  }

  async #lintAndBundle(
    document: Document,
    resolver: BaseResolver,
    shouldLint: boolean,
  ): Promise<OpenAPI3> {
    const { styleguide } = documentConfigOf(this.#options.redoc);
    // Redocly leaves unhandled rejections behind when a `$ref` fails in two documents (ADR-031).
    const findings = await checkRefsResolve(document, resolver, styleguide).catch(
      (error: unknown) => rethrowDocumentError(error, document, resolver),
    );
    const redoc = documentConfigOf(this.#options.redoc, findings.emptyOperations);
    const step: LoadStep = { document, resolver, redoc };
    const rethrow = (error: unknown) => rethrowStepError(error, step, findings);
    if (shouldLint) {
      await this.#lint(step).catch(rethrow);
    }
    return this.#bundle(step).catch(rethrow);
  }

  async #lint({ document, resolver, redoc }: LoadStep): Promise<void> {
    const startedAt = this.#options.now();
    const problems = await lintDocument({
      document,
      config: redoc.styleguide,
      externalRefResolver: resolver,
    });
    this.#report(problems, document.source.absoluteRef);
    this.#options.logger.debug("Linted schema", "lint", this.#options.now() - startedAt);
  }

  async #bundle({ document, resolver, redoc }: LoadStep): Promise<OpenAPI3> {
    const startedAt = this.#options.now();
    const schemaKeys = schemaKeysOf(document.parsed);
    const componentKeys = componentKeysOf(document.parsed);
    // The lint resolver: documents it already loaded are not fetched again.
    const bundled = await bundle({
      config: redoc,
      dereference: false,
      doc: document,
      externalRefResolver: resolver,
    });
    removeBundledMappingCopies(bundled.bundle.parsed, schemaKeys);
    repairBundledRefs(bundled.bundle.parsed);
    const documents = await loadedDocuments(document, resolver);
    const renaming = renameQueryNamedComponents(bundled.bundle.parsed, componentKeys, documents);
    // The problems name the components the bundle made, so they are shown by their new names.
    this.#report(bundled.problems, document.source.absoluteRef, renaming);
    this.#options.logger.debug("Bundled schema", "bundle", this.#options.now() - startedAt);
    return bundled.bundle.parsed;
  }

  /**
   * Report every problem; then throw if any of them is an error. A problem that the Redocly
   * config's `.redocly.lint-ignore.yaml` lists is left out, as `redocly lint` leaves it out
   * (upstream #2189). A name collision that the renamed components no longer have is dropped.
   */
  #report(problems: readonly NormalizedProblem[], rootRef: string, renaming = UNRENAMED): void {
    const errorMessages: string[] = [];
    for (const problem of problems.filter(
      (found) => !renaming.isResolvedCollision(found.message),
    )) {
      if (problem.ignored === true) {
        this.#options.logger.debug(
          `Ignored by the lint ignore file: ${problemMessage(problem, renaming, rootRef)}`,
          "lint",
        );
        continue;
      }
      const message = problemMessage(problem, renaming, rootRef);
      if (problem.severity === "error") {
        errorMessages.push(message);
        this.#options.logger.error(message);
      } else {
        this.#options.logger.warn(lintWarningText(message, problem.ruleId));
      }
    }
    if (errorMessages.length > 0) {
      throw schemaInvalidError(errorMessages);
    }
  }
}

/** A lint warning names its rule, which `redocly.yaml` can turn off, and ends with its code. */
function lintWarningText(message: string, ruleId: string): string {
  return warningText(`${message}, rule ${ruleId}`, WARNING_CODES.LINT_PROBLEM);
}

/** Problems found before the bundle named any component. */
const UNRENAMED: ComponentRenaming = {
  pointer: (pointer) => pointer,
  text: (text) => text,
  isResolvedCollision: () => false,
};

/** A problem location that names a JSON Pointer, not a line and column. */
type PointerLocation = Extract<LocationObject, { pointer: string }>;

/**
 * Where a problem is: its pointer, and the document when it is not the root (URL secrets left
 * out).
 */
function locationText(location: PointerLocation, renaming: ComponentRenaming, rootRef: string) {
  const pointer = renaming.pointer(location.pointer);
  const documentRef = location.source.absoluteRef;
  return documentRef === rootRef ? pointer : `${pointer} in ${redactLocationSecrets(documentRef)}`;
}

function problemMessage(
  problem: NormalizedProblem,
  renaming: ComponentRenaming,
  rootRef: string,
): string {
  const location = problem.location?.[0];
  const message = renaming.text(withoutEmptyTypeNames(problem.message));
  return location?.pointer ? `${message} at ${locationText(location, renaming, rootRef)}` : message;
}

/** A schema loader with one Redocly config and logger, for one or more loads. */
export function createRedoclySchemaLoader(options: RedoclySchemaLoaderOptions): SchemaLoader {
  return new RedoclySchemaLoader(options);
}
