import { describe, expect, it } from "vitest";
import { redactedText } from "../../src/domain/scanned-text.js";
import { missedUrlSecretRanges } from "../../src/domain/url-secret-backstop.js";
import {
  LINEAR_SHAPES,
  LINEAR_TEXT_LENGTH,
  LONGER_TEXT_FACTOR,
  LONGER_TEXT_WORK_RATIO,
  TWO_PART_SHAPES,
  WORK_PER_CHARACTER,
  workOf,
} from "./linear-work.js";

function hiddenByBackstop(text: string): string {
  return redactedText(text, missedUrlSecretRanges);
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
    ["http://h/a@b", "http://h/a@b"],
    ["s3://tok:pw@h/a@b", "s3://***@h/a@b"],
    ["file://u@h/x", "file://***@h/x"],
    // A scheme starts with a letter, so `1http` reads only `http`, whose authority is `h`.
    ["1http://h/a@b", "1http://h/a@b"],
    // `tok:pa` does not parse as an authority, so the last `@` of the part ends the user info.
    ["http://tok:pa/ss@h/x", "http://***@h/x"],
    ["file:/u:p@h/x", "file:/u:p@h/x"],
    // A drive is no URL mark: the next mark of the part is read.
    ["C:\\Users\\@scope\\x", "C:\\Users\\@scope\\x"],
    ["C:\\a,http://tok:pw@h/x", "C:\\a,http://***@h/x"],
    // Where the authority does not parse, all to the last `@` of the part is hidden.
    ["node:/internal@x", "node:/***@x"],
    ["1x:/a@b/c", "1x:/***@b/c"],
    ["http://h/a,http://tok:pw@h2/b", "http://h/a,http://***@h2/b"],
    ["http://tok:9://SECRET@h/x", "http://***@h/x"],
    ["s3://a:\\b@h/x", "s3://***@h/x"],
    ["http://a:9://x/y@h", "http://***@h"],
    ["file:///a/.pnpm/@v@4/x.js", "file:///a/.pnpm/@v@4/x.js"],
    ["file:///u:p@h/x@y", "file:///u:p@h/x@y"],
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

  it.each(LINEAR_SHAPES)(
    "missedUrlSecretRanges reads a long run of %j a linear number of times",
    (unit) => {
      const once = workOf(missedUrlSecretRanges, unit, LINEAR_TEXT_LENGTH);
      const longer = workOf(missedUrlSecretRanges, unit, LONGER_TEXT_FACTOR * LINEAR_TEXT_LENGTH);

      expect(once.work).toBeLessThanOrEqual(WORK_PER_CHARACTER * once.length);
      expect(longer.work).toBeLessThanOrEqual(LONGER_TEXT_WORK_RATIO * once.work);
    },
  );

  it.each(TWO_PART_SHAPES)(
    "missedUrlSecretRanges reads a run of %j and then of %j a linear number of times",
    (unit, trailer) => {
      const scan = missedUrlSecretRanges;

      const once = workOf(scan, unit, LINEAR_TEXT_LENGTH, trailer);
      const longer = workOf(scan, unit, LONGER_TEXT_FACTOR * LINEAR_TEXT_LENGTH, trailer);

      expect(once.work).toBeLessThanOrEqual(WORK_PER_CHARACTER * once.length);
      expect(longer.work).toBeLessThanOrEqual(LONGER_TEXT_WORK_RATIO * once.work);
    },
  );
});
