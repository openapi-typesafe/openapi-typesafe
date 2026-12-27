import { describe, expect, it } from "vitest";
import { ScannedText } from "../../src/domain/scanned-text.js";
import { isDriveColon } from "../../src/domain/url-starts.js";

describe("isDriveColon", () => {
  it.each([
    ["C:\\Users", true],
    ["C:/Users", true],
    ["C:\\\\Users", true],
    ["C:\\\\\\Users", false],
    ["C:\\/Users", false],
    ["C:x", false],
    ["C://h", false],
    ["1:/a", false],
    ["ab:/a", false],
  ])("isDriveColon of %j at its colon is %s", (text, expected) => {
    expect(isDriveColon(new ScannedText(text), text.indexOf(":"))).toBe(expected);
  });
});
