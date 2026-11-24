import { describe, expect, it } from "vitest";
import { isDriveColon } from "../../src/domain/url-syntax.js";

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
    expect(isDriveColon(text, text.indexOf(":"))).toBe(expected);
  });
});
