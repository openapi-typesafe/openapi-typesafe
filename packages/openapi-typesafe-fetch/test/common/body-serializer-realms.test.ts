import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { defaultBodySerializer } from "../../src/index.js";

/**
 * Headers built in another JavaScript realm (an iframe, `node:vm`, Jest VM modules) are no
 * instance of this realm's `Headers`. The serializer then read the headers as a plain object and
 * missed the form content type (upstream #2637). Such headers iterate their pairs, as every
 * `Headers` does, and are read by them.
 */

const FORM_CONTENT_TYPE = "application/x-www-form-urlencoded";

describe("defaultBodySerializer with headers from another realm", () => {
  it("defaultBodySerializer reads the content type of foreign headers by their pairs", () => {
    const headers = runInNewContext(
      `({ *[Symbol.iterator]() { yield ["Content-Type", "${FORM_CONTENT_TYPE}"]; } })`,
    ) as Headers;

    expect(defaultBodySerializer({ a: "1", b: "2" }, headers)).toBe("a=1&b=2");
  });
});
