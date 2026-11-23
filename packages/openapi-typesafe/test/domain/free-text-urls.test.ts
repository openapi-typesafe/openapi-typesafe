import { describe, expect, it } from "vitest";
import { OpenAPITypesafeError } from "../../src/domain/errors.js";
import { backedUpRanges, redactUrlSecrets } from "../../src/domain/free-text-urls.js";
import { applyHiddenRanges } from "../../src/domain/hidden-ranges.js";

describe("redactUrlSecrets", () => {
  it.each([
    [
      "Failed to load http://tok:pw@127.0.0.1:8080/x.yaml",
      "Failed to load http://***@127.0.0.1:8080/x.yaml",
    ],
    ["https://only-user@api.example/x.yaml#/a", "https://***@api.example/x.yaml#/a"],
    ["a http://a:b@h/ and https://c@d/", "a http://***@h/ and https://***@d/"],
    // An `@` in the path counts as the end of a user info; in the fragment or after a space not.
    ["https://api.example/users/@me?mail=a@b#@c", "https://***@me?***#@c"],
    ["https://api.example/x#@c me@example.com", "https://api.example/x#@c me@example.com"],
    // After an empty authority (a stack trace) the path is read as a path.
    [
      "at f (file:///a/node_modules/.pnpm/@v+r@4/x.js:1:2)",
      "at f (file:///a/node_modules/.pnpm/@v+r@4/x.js:1:2)",
    ],
    ["file:///u:p@h/x", "file:///***@h/x"],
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
    // URLs joined in a list without spaces: each one's secrets are hidden; what lies between a
    // user info and the last `@`, or after a hidden query, is hidden with it.
    ["'http://h/a','http://tok:SECRET@h2/b'", "'http://***@h2/b'"],
    ["'http://h/a#/x','http://h/b?key=SECRET'", "'http://h/a#/x','http://h/b?***'"],
    ["'http://h/a';'http://tok:SECRET@h2/b'", "'http://***@h2/b'"],
    ["'http://h/a?k=1'],['http://h/b?k=2']", "'http://h/a?***']"],
    ["http://h/a'http://tok:SECRET@h2/b", "http://***@h2/b"],
    ["http://h/a,http://tok:SECRET@h2/b", "http://***@h2/b"],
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
    // Over-hiding that the rules above accept: text that only looks like a URL with a user info.
    ["D:\\team@x\\a.yaml", "D:\\***@x\\a.yaml"],
    ["error at node:/internal@x", "error at node:/***@x"],
    ["urn:x:/a@b", "urn:x:/***@b"],
    ["Expected a:/b@c", "Expected a:/***@c"],
    ["'http://h/a'by@me", "'http://***@me"],
    // A bare start after a scheme that is not a URL scheme by the loader rule.
    ["node:/x?k=SECRET", "node:/x?***"],
    // After an empty authority a host that does not parse is read by the last-`@` rule.
    ["file:///ahttp:b@h/x@y", "file:///***@y"],
    ["http:///u:p@h/x@y", "http:///***@h/x@y"],
    // Another scheme reads only `//` before its authority; the rest of the slashes is in it.
    ["s3://\\u:p/x@h", "s3://***@h"],
  ])("redactUrlSecrets(%j) is %j", (text, expected) => {
    expect(redactUrlSecrets(text)).toBe(expected);
  });

  it.each([
    ["`://`", "://"],
    ["`://?`", "://?"],
    ["`:// `", ":// "],
    ["`://.`", "://."],
    ["`://. `", "://. "],
    ["`ab:`", "ab:"],
    ["`http:`", "http:"],
    ["`http:.`", "http:."],
    ["`ab:/`", "ab:/"],
    ["`1a://`", "1a://"],
    ["`a.b-`", "a.b-"],
    ["`http:!`", "http:!"],
    ["`!`", "!"],
    ["`'`", "'"],
    ["`http:'`", "http:'"],
    ["`http://a,`", "http://a,"],
    ["`http:a`", "http:a"],
    ["`'http:a',`", "'http:a',"],
    ["`http://a@`", "http://a@"],
    ["`http:a@,`", "http:a@,"],
    ["`http://a?`", "http://a?"],
    ["`http://[`", "http://["],
    ["`http://a/`", "http://a/"],
  ])("redactUrlSecrets is linear on a long run of %s", (_name, unit) => {
    const text = unit.repeat(200_000);
    const startedAt = performance.now();

    redactUrlSecrets(text);

    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });

  // Each unit here is a URL whose host the URL parser reads, which costs more than the scan, so
  // fewer units keep the same time bound; a quadratic scan would still take far longer.
  it.each([
    ["`http:///a@`", "http:///a@"],
    ["`file:///ahttp:`", "file:///ahttp:"],
  ])("redactUrlSecrets is linear on a long run of %s", (_name, unit) => {
    const text = unit.repeat(50_000);
    const startedAt = performance.now();

    redactUrlSecrets(text);

    expect(performance.now() - startedAt).toBeLessThan(1_000);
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

  it("backedUpRanges of a text whose scan missed a secret hides it by the backstop", () => {
    const text = "see http://tok:SECRET@h/x?k=SECRET and more";

    const shown = applyHiddenRanges(text, backedUpRanges(text, [{ start: 0, end: 1 }]));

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
