import { describe, expect, it } from "vitest";
import { OpenAPITypesafeError } from "../../src/domain/errors.js";
import {
  backedUpRanges,
  redactUrlSecrets,
  scannedUrlSecretRanges,
  urlSecretRanges,
} from "../../src/domain/free-text-urls.js";
import { redactedText, type ScannedText } from "../../src/domain/scanned-text.js";
import {
  LINEAR_SHAPES,
  LINEAR_TEXT_LENGTH,
  LONGER_TEXT_FACTOR,
  LONGER_TEXT_WORK_RATIO,
  TWO_PART_SHAPES,
  WORK_PER_CHARACTER,
  workOf,
} from "./linear-work.js";

describe("redactUrlSecrets", () => {
  it.each([
    [
      "Failed to load http://tok:pw@127.0.0.1:8080/x.yaml",
      "Failed to load http://***@127.0.0.1:8080/x.yaml",
    ],
    ["https://only-user@api.example/x.yaml#/a", "https://***@api.example/x.yaml#/a"],
    ["a http://a:b@h/ and https://c@d/", "a http://***@h/ and https://***@d/"],
    // An `@` in the path, the fragment or after a space ends no user info.
    ["https://api.example/users/@me?mail=a@b#@c", "https://api.example/users/@me?***#@c"],
    ["https://api.example/x#@c me@example.com", "https://api.example/x#@c me@example.com"],
    // `file:///` has an empty host (a stack trace), so all after it is the path.
    [
      "at f (file:///a/node_modules/.pnpm/@v+r@4/x.js:1:2)",
      "at f (file:///a/node_modules/.pnpm/@v+r@4/x.js:1:2)",
    ],
    ["file:///u:p@h/x", "file:///u:p@h/x"],
    ["http:///tok:pw/x@h", "http:///***@h"],
    ["http:///tokhttp:SECRET/x@h", "http:///***@h"],
    ["https://a:b@c@host/x", "https://***@host/x"],
    [
      "Cannot load https://api.example/s.yaml?api_key=SECRET#/a: 500",
      "Cannot load https://api.example/s.yaml?***#/a: 500",
    ],
    ['ref "https://h/x.yaml?sig=SECRET" failed', 'ref "https://h/x.yaml?***" failed'],
    ["see <https://h/x.yaml?sig=SECRET> now", "see <https://h/x.yaml?***> now"],
    ["https://h/x?a=1 and https://h/y?b=2", "https://h/x?*** and https://h/y?***"],
    ["https://h/x.yaml#/a?b", "https://h/x.yaml#/a?b"],
    ["see https://api.example me@example.com", "see https://api.example me@example.com"],
    ["no URL at all", "no URL at all"],
    // Punctuation after a URL belongs to the message, also after a hidden query.
    ["load https://h/x.yaml?key=SECRET: 404", "load https://h/x.yaml?***: 404"],
    ["(https://h/x.yaml?key=SECRET).", "(https://h/x.yaml?***)."],
    ["https://a:b@h, then", "https://***@h, then"],
    // A URL that the loader fetches without `//`: its query and user info are hidden too.
    ["load http:h/x.yaml?key=SECRET: 404", "load http:h/x.yaml?***: 404"],
    ["HTTP:\\\\tok:pw@h\\x?key=SECRET", "HTTP:\\\\***@h\\x?***"],
    ["(https:/h/x?key=SECRET).", "(https:/h/x?***)."],
    ["see http:h/x me@example.com", "see http:h/x me@example.com"],
    // A `://` in the query of such a URL does not start a URL there.
    ["load http:h/x.yaml?key=SECRET&next=http://h2/y", "load http:h/x.yaml?***"],
    ["load https://h/x.yaml?key=SECRET&next=http:h2/y?b=1", "load https://h/x.yaml?***"],
    // A scheme after other text or a bare `://` still starts a URL.
    ["at:https://h/x?key=SECRET", "at:https://h/x?***"],
    ["1http://h/x?key=SECRET", "1http://h/x?***"],
    ["a://tok:pw@h/x?key=SECRET", "a://***@h/x?***"],
    ["x.yaml: bad http: value?", "x.yaml: bad http: value?"],
    ["Pass http:, https: or file:", "Pass http:, https: or file:"],
    ["wrote out:v2.ts?x", "wrote out:v2.ts?x"],
    ["load s3://tok:pw@bucket/x?key=SECRET", "load s3://***@bucket/x?***"],
    // The URL standard keeps `'` in the user info and the path, so it does not end a URL.
    [
      "credentials: http://tok:PA'SS@127.0.0.1:9/a.yaml",
      "credentials: http://***@127.0.0.1:9/a.yaml",
    ],
    ["load http://'tok@h/a.yaml", "load http://***@h/a.yaml"],
    ["load http://h/it's.yaml?key=SECRET: 404", "load http://h/it's.yaml?***: 404"],
    ["load s3://h/x?key=it's.SECRET", "load s3://h/x?***"],
    // A quote around a URL still belongs to the message.
    ["see 'https://h/x.yaml?key=SECRET'", "see 'https://h/x.yaml?***'"],
    ["see 'https://tok:pw@h/x.yaml'.", "see 'https://***@h/x.yaml'."],
    ["'http://h/a?k=1', 'http://h/b?k=2'", "'http://h/a?***', 'http://h/b?***'"],
    ["('https://h/x?key=SECRET').", "('https://h/x?***')."],
    // URLs joined in a list without spaces: each one's secrets are hidden; what lies after a
    // hidden query, or between a user info that does not parse and its last `@`, is hidden with it.
    ["'http://h/a','http://tok:SECRET@h2/b'", "'http://h/a','http://***@h2/b'"],
    ["'http://h/a#/x','http://h/b?key=SECRET'", "'http://h/a#/x','http://h/b?***'"],
    ["'http://h/a';'http://tok:SECRET@h2/b'", "'http://h/a';'http://***@h2/b'"],
    ["'http://h/a?k=1'],['http://h/b?k=2']", "'http://h/a?***']"],
    ["http://h/a'http://tok:SECRET@h2/b", "http://h/a'http://***@h2/b"],
    ["http://h/a,http://tok:SECRET@h2/b", "http://h/a,http://***@h2/b"],
    ["http://tok:SECRET@h,http://tok:SECRET@h2/b", "http://***@h2/b"],
    ["['http://h/a?k=1']", "['http://h/a?***']"],
    ["'http://h/a?k=1',http://tok:SECRET@h2/b", "'http://h/a?***"],
    ["{'http://h/a?k=1'}", "{'http://h/a?***'}"],
    // A later URL start inside the user info or the query is hidden with it.
    ["http://tok:pa','http://h2@h/x", "http://***@h/x"],
    ["http://tok:pa','http:%2F%2Fh2@h/x", "http://***@h/x"],
    ["http://h/a?x=1,http://tok:SECRET@h2/b", "http://h/a?***"],
    ["http://[::1/a','http://tok:SECRET@h2/b", "http://***@h2/b"],
    ["http://@h/x", "http://@h/x"],
    // A URL glued to the text before it still starts at its scheme.
    ["see#x'yhttp:\\\\tok:pw@h/?k=SECRET", "see#x'yhttp:\\\\***@h/?***"],
    ["xhttps:h/?k=SECRET", "xhttps:h/?***"],
    ["1http:\\\\h/x?key=SECRET", "1http:\\\\h/x?***"],
    ["-https:h/x?key=SECRET", "-https:h/x?***"],
    ["1HTTP:\\\\tok:SECRET@h/x", "1HTTP:\\\\***@h/x"],
    ["1HTTP:tok:SECRET@h/x", "1HTTP:***@h/x"],
    ["%40http:\\\\u:SECRET@h/", "%40http:\\\\***@h/"],
    ["LNws:////tok:SECRET@h:8080#@,", "LNws:////***@h:8080#@,"],
    ["yhttpftp:///tok@h:)(", "yhttpftp:///***@h:)("],
    ["news:a@b", "news:a@b"],
    // Two URLs that read the same empty query show one `***`.
    ["xhttp://h/?#a", "xhttp://h/?***#a"],
    // A read scheme inside the scheme (`xhttp:`) does not cut the authority.
    ["xhttp://u@h/a@b", "xhttp://***@h/a@b"],
    // A URL start in an authority that does not parse does not cut it short.
    ["http://tokhttp:SECRET/x@h/y", "http://***@h/y"],
    ["ftp://userfile:pa/SECRET@h/x", "ftp://***@h/x"],
    ["s3://VSECRET1http:h/j@o", "s3://***@o"],
    ["https://u:xhttps:SECRET/a@h/x", "https://***@h/x"],
    ["http://tok:9://SECRET@h/y", "http://***@h/y"],
    ["http://tok:1234://x@h/y", "http://***@h/y"],
    // A hidden query hides the rest of the run: a query may hold a quote and a list too.
    ["s3://h/x?k='TOKEN.http://h2/y'", "s3://h/x?***'"],
    ["s3://h/x?k=''TOKEN.http://h2/y'", "s3://h/x?***'"],
    ["1http://tok:pw@h/x?k=SECRET", "1http://***@h/x?***"],
    ["'http://h/a?k=1',http://tok:pw@h2/b", "'http://h/a?***"],
    ["'http://h/a?k=1'http://tok:pw@h2/b", "'http://h/a?***"],
    ["Failed: 's3://h/x?k=a','http://h2/SECRET'", "Failed: 's3://h/x?***'"],
    ["'http://h/a?k=1', 'http://h2/b'", "'http://h/a?***', 'http://h2/b'"],
    // Over-hiding that the rules above accept: a `:/` with no scheme the URL parser reads
    // (`node:`), so its authority does not parse.
    ["error at node:/internal@x", "error at node:/***@x"],
    ["node:/x?k=SECRET", "node:/x?***"],
    // `http:` reads its host after any slashes; `file:` after two, so its host here is empty. A
    // read scheme glued in the path starts a URL of its own (`http:b@h`).
    ["file:///ahttp:b@h/x@y", "file:///ahttp:***@h/x@y"],
    ["file:/u:p@h/x", "file:/u:p@h/x"],
    ["http:///u:p@h/x@y", "http:///***@h/x@y"],
    // Another scheme reads only `//` before its authority; the rest of the slashes is in it.
    ["s3://\\u:p/x@h", "s3://***@h"],
    // A backslash ends the authority of a special scheme only.
    ["http://u@h\\x@y", "http://***@h\\x@y"],
    // One letter before two slashes is no drive; its bare `:/` authority does not parse.
    ["c://u@h/a@b", "c://***@b"],
    ["C://Users/me/@scope/x.yaml", "C://***@scope/x.yaml"],
    ["xc://u@h/a@b", "xc://***@h/a@b"],
    // A digit before `:` is no drive letter, so `1:/` is a bare start.
    ["at 1:/a@b", "at 1:/***@b"],
  ])("redactUrlSecrets(%j) is %j", (text, expected) => {
    expect(redactUrlSecrets(text)).toBe(expected);
  });

  // Real messages with no secret in them: package paths with `@`, drives, stack frames.
  it.each([
    // Drive paths with escaped backslashes, as JSON and quoted YAML write them.
    '"C:\\\\Users\\\\me\\\\node_modules\\\\@scope\\\\x.yaml"',
    "C:\\\\Users\\\\me\\\\node_modules\\\\@scope\\\\pkg@1.0.0\\\\x.yaml",
    '  2 | "$ref": "C:\\\\specs\\\\@scope\\\\a.yaml#/X"',
    "at C:\\\\a\\\\@b\\\\c.js:1:2",
    "Refused to load https://unpkg.com/@scope/pkg@1.0.0/openapi.yaml: its host is not allowed",
    "Failed to fetch https://unpkg.com/@scope/pkg@1.0.0/openapi.yaml: 404 Not Found",
    "Failed to fetch https://cdn.jsdelivr.net/npm/@scope/pkg@1/spec.yaml",
    "Failed to fetch https://registry.npmjs.org/@types/node",
    "Failed to fetch https://github.com/o/r/blob/main/@v2/api.yaml",
    "Can't resolve $ref http://localhost:3000/@v2/a.yaml",
    "s3://bucket/key@v1/a.yaml",
    "https://example.com/@user",
    "file://localhost/Users/me/@work/x.yaml",
    "Cannot read C:\\Users\\me\\proj\\node_modules\\@scope\\pkg\\x.yaml",
    "ENOENT: no such file or directory, open 'C:\\Users\\me\\node_modules\\@scope\\x.yaml'",
    "    at Object.<anonymous> (C:\\Users\\me\\node_modules\\@redocly\\core\\resolve.js:12:5)",
    "    at load (file:///C:/Users/me/proj/node_modules/@redocly/core/resolve.js:1:2)",
    "Failed to resolve file:///C:/x/@scope/a.yaml",
    "Schema load failed for D:\\work\\api@2024\\openapi.yaml",
    "C:/Users/me/proj/node_modules/@scope/pkg/x.yaml",
    "D:\\team@x\\a.yaml",
    "urn:x:/a@b",
    "Expected a:/b@c",
    "'http://h/a'by@me",
    "/home/me/node_modules/@types/node/index.d.ts",
  ])("redactUrlSecrets leaves %j as it is", (text) => {
    expect(redactUrlSecrets(text)).toBe(text);
  });

  it.each(LINEAR_SHAPES)(
    "redactUrlSecrets reads a long run of %j a linear number of times",
    (unit) => {
      const redact = (read: ScannedText) => read.withHidden(urlSecretRanges(read));

      const once = workOf(redact, unit, LINEAR_TEXT_LENGTH);
      const longer = workOf(redact, unit, LONGER_TEXT_FACTOR * LINEAR_TEXT_LENGTH);

      expect(once.work).toBeLessThanOrEqual(WORK_PER_CHARACTER * once.length);
      expect(longer.work).toBeLessThanOrEqual(LONGER_TEXT_WORK_RATIO * once.work);
    },
  );

  it.each(TWO_PART_SHAPES)(
    "redactUrlSecrets reads a run of %j and then of %j a linear number of times",
    (unit, trailer) => {
      const redact = (read: ScannedText) => read.withHidden(urlSecretRanges(read));

      const once = workOf(redact, unit, LINEAR_TEXT_LENGTH, trailer);
      const longer = workOf(redact, unit, LONGER_TEXT_FACTOR * LINEAR_TEXT_LENGTH, trailer);

      expect(once.work).toBeLessThanOrEqual(WORK_PER_CHARACTER * once.length);
      expect(longer.work).toBeLessThanOrEqual(LONGER_TEXT_WORK_RATIO * once.work);
    },
  );

  // The scan hides each user info and leaves each query to the backstop, so both find a range
  // in every URL and the backstop's ranges are read back through all of the scan's.
  it.each(["http://u:p@h/x?q ", "x://u@h/?a&b ", "'http://u:p@h/?a',"])(
    "backedUpRanges with the queries left to the backstop reads %j a linear number of times",
    (unit) => {
      const userInfoOnly = (read: ScannedText) =>
        scannedUrlSecretRanges(read).filter((_range, index) => index % 2 === 0);
      const backUp = (read: ScannedText) => backedUpRanges(read, userInfoOnly(read));

      const once = workOf(backUp, unit, LINEAR_TEXT_LENGTH);
      const longer = workOf(backUp, unit, LONGER_TEXT_FACTOR * LINEAR_TEXT_LENGTH);

      expect(once.work).toBeLessThanOrEqual(WORK_PER_CHARACTER * once.length);
      expect(longer.work).toBeLessThanOrEqual(LONGER_TEXT_WORK_RATIO * once.work);
    },
  );

  it("backedUpRanges with the queries left to the backstop hides them all", () => {
    const text = "http://u:p@h/x?q http://v:w@h/y?r ";
    const userInfoOnly = (read: ScannedText) =>
      scannedUrlSecretRanges(read).filter((_range, index) => index % 2 === 0);

    const shown = redactedText(text, (read) => backedUpRanges(read, userInfoOnly(read)));

    expect(shown).toBe("http://***@h/x?*** http://***@h/y?*** ");
  });

  // Messages that an earlier version of the free-text scan showed a secret of (the marker).
  it.each([
    [
      "/x-y.z:/h/u1@CHE?[::1]PSEKQ116846X\\a^\nws://h:/}%s3://%40?JS'],['whttp://https:SEKQ116847X}kNd)(https:///[::1]/http://@https:'[::1]?K#o{USEKQ116848Xhttp:h/file:;4?next=http://x/=",
      "SEKQ116847X",
    ],
    [
      "ghttp://h:/'],['qa%40.E?'https:SEKQ132469Xhttp:h/yhttp:Hu:http://file:file:OSEKU132470X@127.0.0.1/:%`http://[::1]/]#x'*';'",
      "SEKQ132469X",
    ],
    [
      "0HTTP:\\\\xn--e1a.ru/\\]y%40Uhttps:?https:SEKQ162199X_yhttp:yhttp::http://@XM,//SEKU162200X@http://0@LOCALHOST?os3://SEKQ162201X'http://&w%`",
      "SEKQ162199X",
    ],
    [
      "yhttphttps:///lSEKU250083X@LOCALHOST#yhttp:e%40 https:/\\LOCALHOST?b','V4://%SEKQ250084Xq;ws:hg.X+SEKU250085X://l&cs@é.com/file:t?]'],['[::1]S:8080SEKQ250086X@file:IZfile:#@A'],['",
      "SEKQ250084X",
    ],
    [
      "(https:/(UpFSEKU397090X@[2001:db8::1]/S8#xJé|P*x-y.z:///?next=http://x/a://SEKU397091X//)@h:8080?'],['s3://[::1]http:h/SEKQ397092XL@Mhttp://ftp:_'}http://ryhttp:SEKU397093X0t@'={@é.com'",
      "SEKQ397092X",
    ],
    [
      "https://*3~?fSEKU491397X?-'],['?U@h.example?$','s3://Khttps:aSEKQ491398X&`ftp:\\\\file:yhttp:C\\|wSEKU491399X.s3://)\\Qfile:@é.com??yhttp:}R\\%SEKQ491400X[::1]s3://yr','D#Au%')",
      "SEKQ491398X",
    ],
    [
      "s3://%40https:QHTTP:///`SEKU656306X8xS@127.0.0.1/N3W6z?uhttp:h/?SEKQ656307XV ws:@','éftp:%40v'SEKU656308X]http:h/cU@h:/.9?R~UN%40aSEKQ656309X*,",
      "SEKU656306X",
    ],
    [
      "?next=http://x/)qyIshttps:///$PSSEKU668316X}pyhttp:c@é.com?','http://lQ2https:SEKQ668317X`)(ftp:///https:\\b.rSEKU668318X@LOCALHOST?^=?next=http://x/-O1SEKQ668319Xhttp:h/g'}",
      "SEKQ668317X",
    ],
    [
      "G%40vHTTP:xn--e1a.ru/6q:8080:8080??j1http://SEKQ692090Xhttp:h/%40)&ftp:///vm|SEKU692091X@h:/2.','2?''],['%SEKQ692092X//1%404R#'],['",
      "SEKQ692090X",
    ],
  ])("redactUrlSecrets of fuzz message %# does not show its secret", (text, marker) => {
    expect(redactUrlSecrets(text)).not.toContain(marker);
  });

  it("scannedUrlSecretRanges of a file: URL with two slashes hides its user info", () => {
    const text = "file://tok:pw@h/x";

    const shown = redactedText(text, scannedUrlSecretRanges);

    expect(shown).toBe("file://***@h/x");
  });

  it("backedUpRanges of a text whose scan missed a secret hides it by the backstop", () => {
    const text = "see http://tok:SECRET@h/x?k=SECRET and more";

    const shown = redactedText(text, (read) => backedUpRanges(read, [{ start: 0, end: 1 }]));

    expect(shown).toBe("***ee http://***@h/x?*** and more");
  });

  it("a typed error never carries the user info or the query of a URL in its message", () => {
    const error = new OpenAPITypesafeError({
      code: "SCHEMA_LOAD_FAILED",
      message: "Failed to load http://tok:SECRET@host/x.yaml?key=SECRET",
    });

    expect(error.message).toBe("Failed to load http://***@host/x.yaml?***");
  });
});
