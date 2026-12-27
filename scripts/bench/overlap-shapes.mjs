#!/usr/bin/env node
// Writes an OpenAPI document of many path templates of one shape, the shapes ADR-047 measures for
// the `--path-params-as-types` overlap check. The paths are fixed by the shape and the count, so
// the same arguments always give the same document. See README.md in this folder.
import { writeFileSync } from "node:fs";
import process from "node:process";

const CYRILLIC_ZERO = 0x430;
/** Separators that a path may hold; `seps` writes a number with one of them per digit. */
const SEPARATORS = "-._~!$&*+,;=:@";

/** A number written with one Cyrillic letter per digit. */
function cyrillic(number) {
  const letterOf = (digit) => String.fromCharCode(CYRILLIC_ZERO + Number(digit));
  return [...String(number)].map(letterOf).join("");
}

/** A number written in base 14 with one separator per digit, the lowest digit first. */
function separators(number) {
  let rest = number;
  let text = "";
  do {
    text += SEPARATORS[rest % SEPARATORS.length];
    rest = Math.floor(rest / SEPARATORS.length);
  } while (rest > 0);
  return text;
}

/** The path of template `at` of each shape. */
const SHAPES = {
  dot: (at) => `/files/{name}.v${at}.{ext}`,
  mid: (at) => `/a/{x}-v${at}-{y}`,
  odata: (at) => `/e/{id}/f(k={a},v${at}={b})`,
  head: (at) => `/a/{x}v${at}-{y}`,
  tail: (at) => `/a/{x}-v${at}{y}`,
  cyrillic: (at) => `/a/{x}/${cyrillic(at)}/{y}`,
  word: (at) => `/a/{x}v${at}{y}`,
  seps: (at) => `/a/{x}${separators(at)}{y}`,
};

function operationOf(url) {
  const names = [...url.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
  const parameters = names.map((name) => ({
    name,
    in: "path",
    required: true,
    schema: { type: "string" },
  }));
  return { get: { parameters, responses: { 200: { description: "ok" } } } };
}

function main() {
  const [shape, count, output] = process.argv.slice(2);
  const pathOf = SHAPES[shape];
  if (pathOf === undefined || !(Number(count) > 0) || output === undefined) {
    const shapes = Object.keys(SHAPES).join("|");
    process.stderr.write(`usage: node overlap-shapes.mjs <${shapes}> <count> <out.json>\n`);
    process.exitCode = 1;
    return;
  }
  const urls = Array.from({ length: Number(count) }, (_, at) => pathOf(at));
  const paths = Object.fromEntries(urls.map((url) => [url, operationOf(url)]));
  const document = { openapi: "3.1.0", info: { title: shape, version: "1" }, paths };
  writeFileSync(output, JSON.stringify(document));
}

main();
