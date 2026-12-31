import { describe, expect, it } from "vitest";
import { hideUrlSecrets } from "../../src/domain/url-secrets.js";

describe("hideUrlSecrets", () => {
  it("hideUrlSecrets hides a token and a user with a password", () => {
    expect(hideUrlSecrets("git+https://ghp_SECRET@github.com/acme/api.git")).toBe(
      "git+https://***@github.com/acme/api.git",
    );
    expect(hideUrlSecrets("https://user:pass@npm.acme/x.tgz")).toBe("https://***@npm.acme/x.tgz");
  });

  it("hideUrlSecrets hides the credentials of every URL in a text", () => {
    expect(hideUrlSecrets('at "https://a@x.io/p" and ssh://b:c@y.io:22?q=1#f')).toBe(
      'at "https://***@x.io/p" and ssh://***@y.io:22?***#f',
    );
  });

  it.each([
    ["https://h.io/a.json?api_key=word", "https://h.io/a.json?***"],
    ["https://u:p@h.io/a?sig=x&next=https://v:q@i.io/b#/c", "https://***@h.io/a?***#/c"],
    [`'https://h.io/a?sig='"$SIG": remove it`, `'https://h.io/a?***": remove it`],
    [
      "kept https://h.io/a?sig=x, https://h.io/b?sig=y.",
      "kept https://h.io/a?***, https://h.io/b?***.",
    ],
    ["https://a.io/x,https://u:p@b.io/y?z=1", "https://a.io/x,https://***@b.io/y?***"],
    ["https://h.io/a? b", "https://h.io/a? b"],
  ])("hideUrlSecrets hides the query of %s", (text, shown) => {
    expect(hideUrlSecrets(text)).toBe(shown);
  });

  it.each([
    ["https://user:pa/ss@h.io/x", "https://***@h.io/x"],
    ["https://user:p/a/s@s@h.io/x?q=1", "https://***@h.io/x?***"],
    ["git+https://user:pa/ss@h.io/x", "git+https://***@h.io/x"],
  ])("hideUrlSecrets hides the password with a slash of %s", (text, shown) => {
    expect(hideUrlSecrets(text)).toBe(shown);
  });

  it("hideUrlSecrets shows a password that reads as a port and a path", () => {
    expect(hideUrlSecrets("https://user:12/ss@h.io/x")).toBe("https://user:12/ss@h.io/x");
  });

  it("hideUrlSecrets hides up to the last @ of the authority", () => {
    expect(hideUrlSecrets("https://u@x:p@ss@host.io/@path")).toBe("https://***@host.io/@path");
  });

  it("hideUrlSecrets hides a password that quotes part from the rest of the URL", () => {
    expect(hideUrlSecrets(`https://user:'pa"ss'@host.io/x`)).toBe("https://***@host.io/x");
    expect(hideUrlSecrets('"https://user:"$PASS"@host.io/x"')).toBe('"https://***@host.io/x"');
  });

  it("hideUrlSecrets keeps text without secrets", () => {
    for (const text of [
      "^0.13.1",
      "https://registry.npmjs.org/openapi-fetch/-/openapi-fetch-0.13.1.tgz",
      "github:acme/api#v1",
      "git@github.com:acme/api.git",
      "npm:openapi-fetch@0.13.1",
      "https://host.io/a@b",
      "file://",
      "file:///a@b/c",
      "https://$HOST:80/openapi-fetch@0.13",
      "openapi-fetch?url",
    ]) {
      expect(hideUrlSecrets(text)).toBe(text);
    }
  });
});
