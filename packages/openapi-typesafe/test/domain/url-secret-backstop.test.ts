import { describe, expect, it } from "vitest";
import { applyHiddenRanges } from "../../src/domain/hidden-ranges.js";
import { missedUrlSecretRanges } from "../../src/domain/url-secret-backstop.js";

function hiddenByBackstop(text: string): string {
  return applyHiddenRanges(text, missedUrlSecretRanges(text));
}

describe("missedUrlSecretRanges", () => {
  it.each([
    // User info: any run after `:` and slashes that ends in `@`, unless it is hidden already.
    ["http://tok:SECRET@h/x", "http://***@h/x"],
    ["http:\\\\tok:SECRET@h", "http:\\\\***@h"],
    ["x://a@b@h", "x://***@h"],
    ["http://***@h/x?***", "http://***@h/x?***"],
    ["http://@h", "http://@h"],
    ["http://:@h", "http://:@h"],
    ["http://h/a@b", "http://***@b"],
    ["http://a:9://x/y@h", "http://***@h"],
    ["file:///a/.pnpm/@v@4/x.js", "file:///a/.pnpm/@v@4/x.js"],
    ["file:///u:p@h/x@y", "file:///***@h/x@y"],
    ["see me@example.com", "see me@example.com"],
    ["http://a b@h", "http://a b@h"],
    // Query: after a URL mark, a `?` not followed by `***` hides the rest of the run.
    ["http://h/x?k=SECRET", "http://h/x?***"],
    ["http://h/x?k=SECRET).", "http://h/x?***)."],
    ["http:h?k=SECRET", "http:h?***"],
    ["HTTPS:h?k=SECRET", "HTTPS:h?***"],
    ["file:h?k=SECRET", "file:h?***"],
    ["http://h/x?***?k=SECRET", "http://h/x?***"],
    ["http://h/x?***#a", "http://h/x?***#a"],
    ["http://h/x?***,http://b/y", "http://h/x?***"],
    ["http://h/x#a?b", "http://h/x#a?b"],
    ["http://a#x,http://b?k=SECRET", "http://a#x,http://b?***"],
    ["see http://h/?", "see http://h/?"],
    ["what? http://h", "what? http://h"],
    ["why?http://h", "why?http://h"],
    ["x?y", "x?y"],
    ["http://h/x a?b", "http://h/x a?b"],
  ])("missedUrlSecretRanges of %j shows %j", (text, expected) => {
    expect(hiddenByBackstop(text)).toBe(expected);
  });

  it.each([
    ["`:/`", ":/"],
    ["`:/a@`", ":/a@"],
    ["`http:?`", "http:?"],
    ["`.`", "."],
    ["`a`", "a"],
  ])("missedUrlSecretRanges is linear on a long run of %s", (_name, unit) => {
    const text = unit.repeat(200_000);
    const startedAt = performance.now();

    missedUrlSecretRanges(text);

    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });
});
