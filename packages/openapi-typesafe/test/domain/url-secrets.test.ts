import { describe, expect, it } from "vitest";
import { redactLocationSecrets, redactUnparsedUrl } from "../../src/domain/url-secrets.js";

describe("redactUnparsedUrl", () => {
  it.each([
    ["http://user:ab/cd@127.0.0.1:1/spec.yaml", "http://***@127.0.0.1:1/spec.yaml"],
    ["http://tok:SECRET@[::1/x.yaml?key=SECRET#/a", "http://***@[::1/x.yaml?***#/a"],
    ["http://exa mple.com/x.yaml", "http://exa mple.com/x.yaml"],
    ["https://h/x?mail=a@b", "https://h/x?***"],
    ["not a URL", "not a URL"],
    ["http:[::1/x?key=SECRET", "http:[::1/x?***"],
    ["http:tok:SECRET@[::1/x?key=SECRET", "http:***@[::1/x?***"],
    ["http:\\\\user:ab/cd@[::1\\x", "http:\\\\***@[::1\\x"],
    ["file:\\\\tok:pw@[::1\\x", "file:\\\\***@[::1\\x"],
    ["out:v2.ts?x@y", "out:v2.ts?x@y"],
    ["c://a/b@h/x", "c://***@h/x"],
    // An escaped backslash after a drive (`C:\\x` in JSON) is a path, not a URL.
    ["c:\\\\a/b@h/x", "c:\\\\a/b@h/x"],
  ])("redactUnparsedUrl(%j) is %j", (text, expected) => {
    expect(redactUnparsedUrl(text)).toBe(expected);
  });
});

describe("redactLocationSecrets", () => {
  it.each([
    ["http://h/my pet.yaml?key=SECRET", "http://h/my pet.yaml?***"],
    ["http://tok:pw@h/my pet.yaml", "http://***@h/my pet.yaml"],
    ['https://h/a"b.yaml?key=SECRET#/x', 'https://h/a"b.yaml?***#/x'],
    ["https://h/users/@me/pet.yaml", "https://h/users/@me/pet.yaml"],
    ["s3://user:ab/cd@bucket/pet.yaml", "s3://***@bucket/pet.yaml"],
    ["/specs/my pet.yaml?x", "/specs/my pet.yaml?x"],
    ["C:/specs/my pet.yaml?x", "C:/specs/my pet.yaml?x"],
    // One letter before two slashes is no drive: free text reads its authority as unparsed.
    ["c://tok:pw@h/x?k=1", "c://***@h/x?***"],
    ["c://u@h/a@b", "c://***@b"],
    ["c:///u@h/x", "c:///***@h/x"],
    ["c:\\\\tok@h", "c:\\\\tok@h"],
    [
      "C:\\\\Users\\\\@scope\\\\pkg@1.0.0\\\\x.yaml",
      "C:\\\\Users\\\\@scope\\\\pkg@1.0.0\\\\x.yaml",
    ],
    // A URL by the loader's rule, written without `//`, as the loader fetches it.
    ["http:h/my pet.yaml?key=SECRET", "http:h/my pet.yaml?***"],
    ["http:/h/x.yaml?key=SECRET", "http:/h/x.yaml?***"],
    ["http:\\\\h\\x.yaml?key=SECRET", "http:\\\\h\\x.yaml?***"],
    ["HTTP:h/x.yaml?key=SECRET", "HTTP:h/x.yaml?***"],
    ["https:h/x.yaml?key=SECRET#/a", "https:h/x.yaml?***#/a"],
    ["http:tok:pw@h/x.yaml", "http:***@h/x.yaml"],
    ["http:\\\\tok:pw@h\\x.yaml", "http:\\\\***@h\\x.yaml"],
    ["http:tok:pw@h\\users\\@me.yaml", "http:***@h\\users\\@me.yaml"],
    ["http:h/x.yaml?key=SECRET&next=http://h2/y", "http:h/x.yaml?***"],
    ["file:x.yaml?key=SECRET", "file:x.yaml?***"],
    // An `@` outside the user info that the URL parser finds is part of the name.
    ["http:h/users/@me/x.yaml", "http:h/users/@me/x.yaml"],
    ["http:h\\@me.yaml", "http:h\\@me.yaml"],
    ["file:a@b/x.yaml", "file:a@b/x.yaml"],
    ["s3://tok:pw@bucket/x.yaml?key=SECRET", "s3://***@bucket/x.yaml?***"],
    // A path by the loader's rule stays as written, also with a `://` in it.
    ["specs/http://h/x.yaml?x", "specs/http://h/x.yaml?x"],
    ["out:v2.ts?x", "out:v2.ts?x"],
    ["s3:/bucket/x.yaml?x", "s3:/bucket/x.yaml?x"],
  ])("redactLocationSecrets(%j) is %j", (location, expected) => {
    expect(redactLocationSecrets(location)).toBe(expected);
  });
});
