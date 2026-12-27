import { describe, expect, it } from "vitest";
import { fileResult } from "../support/shell-fuzz-tool.js";

/**
 * An alias at any depth of a key that the readers read (step 3, review round 6). The class of an
 * alias was its last key, so `variables: { G: *g }` had the class `G`, which no reader reads, and
 * the value was given nowhere: rc.16 renamed it, the tip said nothing. Every case here is read
 * as the same file with the value written in place, at each depth: the whole node, one value
 * (also a list item) and an alias of a node that holds an alias.
 */

const MANIFEST = JSON.stringify({ devDependencies: { "openapi-typescript": "^7.0.0" } });

/** A place that a reader reads: the node it holds, built around one value. */
interface ReadPlace {
  readonly name: string;
  readonly path: string;
  /** The file, with the anchors on top and the node at the read place. */
  readonly file: (anchors: string, node: string) => string;
  /** The node in flow style around one value. */
  readonly node: (value: string) => string;
  readonly value: string;
}

const GITLAB = ".gitlab-ci.yml";
const WORKFLOW = ".github/workflows/ci.yml";
const COMPOSE = "docker-compose.yml";
const TASKFILE = "Taskfile.yml";
const TOOL = "openapi-typescript";
const COMMAND = "npx openapi-typescript a.yaml";
// Built from parts: a `${{ ... }}` in a plain string reads as a misplaced template placeholder.
const MATRIX_TOOL = ["$", "{{ matrix.tool }}"].join("");
const variable = (value: string): string => `{ G: ${value} }`;
const item = (value: string): string => `[${value}]`;

const PLACES: readonly ReadPlace[] = [
  {
    name: "GitLab job variables",
    path: GITLAB,
    file: (anchors, node) => `${anchors}a:\n  variables: ${node}\n  script: [npx $G a.yaml]\n`,
    node: variable,
    value: TOOL,
  },
  {
    name: "GitLab global variables",
    path: GITLAB,
    file: (anchors, node) => `${anchors}variables: ${node}\na:\n  script: [npx $G a.yaml]\n`,
    node: variable,
    value: TOOL,
  },
  {
    name: "a GitLab variable's value map",
    path: GITLAB,
    file: (anchors, node) => `${anchors}a:\n  variables: { G: ${node} }\n  script: [npx $G a]\n`,
    node: (value) => `{ value: ${value} }`,
    value: TOOL,
  },
  {
    name: "a GitLab script",
    path: GITLAB,
    file: (anchors, node) => `${anchors}a:\n  script: ${node}\n`,
    node: item,
    value: COMMAND,
  },
  {
    name: "a GitLab parallel matrix",
    path: GITLAB,
    file: (anchors, node) => `${anchors}a:\n  parallel: ${node}\n  script: [npx $TOOL a.yaml]\n`,
    node: (value) => `{ matrix: [{ TOOL: [${value}] }] }`,
    value: TOOL,
  },
  {
    name: "a GitLab matrix variable",
    path: GITLAB,
    file: (anchors, node) =>
      `${anchors}a:\n  parallel:\n    matrix:\n      - TOOL: ${node}\n` +
      "  script: [npx $TOOL a.yaml]\n",
    node: item,
    value: TOOL,
  },
  {
    name: "GitHub Actions job env",
    path: WORKFLOW,
    file: (anchors, node) =>
      `on: push\n${anchors}jobs:\n  a:\n    runs-on: u\n    env: ${node}\n` +
      "    steps:\n      - run: npx $G a.yaml\n",
    node: variable,
    value: TOOL,
  },
  {
    name: "GitHub Actions step env",
    path: WORKFLOW,
    file: (anchors, node) =>
      `on: push\n${anchors}jobs:\n  a:\n    runs-on: u\n` +
      `    steps:\n      - run: npx $G a.yaml\n        env: ${node}\n`,
    node: variable,
    value: TOOL,
  },
  {
    name: "a GitHub Actions matrix",
    path: WORKFLOW,
    file: (anchors, node) =>
      `on: push\n${anchors}jobs:\n  a:\n    runs-on: u\n    strategy:\n      matrix: ${node}\n` +
      `    steps:\n      - run: npx ${MATRIX_TOOL} a.yaml\n`,
    node: (value) => `{ tool: [${value}] }`,
    value: TOOL,
  },
  {
    name: "a GitHub Actions strategy",
    path: WORKFLOW,
    file: (anchors, node) =>
      `on: push\n${anchors}jobs:\n  a:\n    runs-on: u\n    strategy: ${node}\n` +
      `    steps:\n      - run: npx ${MATRIX_TOOL} a.yaml\n`,
    node: (value) => `{ matrix: { tool: [${value}] } }`,
    value: TOOL,
  },
  {
    name: "a GitHub Actions matrix list",
    path: WORKFLOW,
    file: (anchors, node) =>
      `on: push\n${anchors}jobs:\n  a:\n    runs-on: u\n` +
      `    strategy:\n      matrix:\n        tool: ${node}\n` +
      `    steps:\n      - run: npx ${MATRIX_TOOL} a.yaml\n`,
    node: item,
    value: TOOL,
  },
  {
    name: "Compose environment",
    path: COMPOSE,
    file: (anchors, node) =>
      `${anchors}services:\n  a:\n    image: n\n    environment: ${node}\n` +
      '    command: sh -c "$$G"\n',
    node: variable,
    value: `"${COMMAND}"`,
  },
  {
    name: "a Compose environment list",
    path: COMPOSE,
    file: (anchors, node) =>
      `${anchors}services:\n  a:\n    image: n\n    environment: ${node}\n` +
      '    command: sh -c "$$G"\n',
    node: item,
    value: `"G=${COMMAND}"`,
  },
  {
    name: "a Compose command",
    path: COMPOSE,
    file: (anchors, node) => `${anchors}services:\n  a:\n    image: n\n    command: ${node}\n`,
    node: (value) => `[sh, -c, ${value}]`,
    value: COMMAND,
  },
  {
    name: "Taskfile vars",
    path: TASKFILE,
    file: (anchors, node) =>
      `version: "3"\n${anchors}vars: ${node}\ntasks:\n  gen:\n    cmds:\n      - npx {{.G}} a.yaml\n`,
    node: variable,
    value: TOOL,
  },
  {
    name: "Taskfile cmds",
    path: TASKFILE,
    file: (anchors, node) => `version: "3"\n${anchors}tasks:\n  gen:\n    cmds: ${node}\n`,
    node: item,
    value: COMMAND,
  },
];

/** A depth of the alias: the anchors on top and the node at the read place. */
interface AliasDepth {
  readonly name: string;
  readonly aliased: (place: ReadPlace) => { anchors: string; node: string };
}

// Top keys that start with a dot are hidden GitLab jobs; the other front-ends ignore them.
const DEPTHS: readonly AliasDepth[] = [
  {
    name: "the whole node",
    aliased: (place) => ({ anchors: `.n: &n ${place.node(place.value)}\n`, node: "*n" }),
  },
  {
    name: "one value",
    aliased: (place) => ({ anchors: `.v: &v ${place.value}\n`, node: place.node("*v") }),
  },
  {
    name: "a node that holds an alias",
    aliased: (place) => ({
      anchors: `.v: &v ${place.value}\n.n: &n ${place.node("*v")}\n`,
      node: "*n",
    }),
  },
];

const resultOf = (place: ReadPlace, text: string) =>
  fileResult({ files: { "package.json": MANIFEST, [place.path]: text }, unlisted: {} }, place.path);

const CASES = PLACES.flatMap((place) =>
  DEPTHS.map((depth) => [place.name, depth.name, place, depth] as const),
);

describe("migrateProject and a YAML alias at any depth of a read key", () => {
  it.each(CASES)("migrateProject reads an alias in %s at %s", async (_, __, place, depth) => {
    const { anchors, node } = depth.aliased(place);
    const written = await resultOf(place, place.file("", place.node(place.value)));

    const aliased = await resultOf(place, place.file(anchors, node));

    expect(written.isRenamed || written.words.length > 0).toBe(true);
    expect(aliased).toEqual(written);
  });
});
