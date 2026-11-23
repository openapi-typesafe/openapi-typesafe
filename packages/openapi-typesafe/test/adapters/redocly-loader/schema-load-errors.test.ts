import { describe, expect, it } from "vitest";
import {
  loadFailedError,
  parseFailedError,
  refForbiddenError,
} from "../../../src/adapters/redocly-loader/schema-load-errors.js";

/**
 * One location where free text and the one-location rule read differently: free text sees a
 * second URL at `http:x@y`, the location rule sees one URL with `x@y` in its path.
 */
const LOCATION = "https://u:p@h/a,http:x@y/b.yaml";
const SHOWN_LOCATION = "https://***@h/a,http:x@y/b.yaml";

describe("schema load errors", () => {
  it("refForbiddenError hides its ref detail by the one-location rule", () => {
    const error = refForbiddenError(LOCATION, { reason: "unsupported-url" });

    expect(error.details.ref).toBe(SHOWN_LOCATION);
  });

  it("loadFailedError hides its source detail by the one-location rule", () => {
    const error = loadFailedError(LOCATION, new Error("404 Not Found"));

    expect(error.details.source).toBe(SHOWN_LOCATION);
  });

  it("parseFailedError hides its source detail by the one-location rule", () => {
    const error = parseFailedError("yaml", LOCATION, new Error("bad indent"));

    expect(error.details.source).toBe(SHOWN_LOCATION);
  });
});
