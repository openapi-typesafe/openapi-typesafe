import { describe, expect, it } from "vitest";
import { manualStepMessage } from "../../src/application/manual-step-messages.js";
import type { UncertainCause } from "../../src/domain/make-line-types.js";
import type { ManualStep } from "../../src/domain/migration-findings.js";

const UNCERTAIN_CAUSES: readonly UncertainCause[] = [
  "rejected-line",
  "computed-line",
  "recipe-outside-rule",
  "unknown-prefix",
  "deep-eval",
];

const STEPS: readonly ManualStep[] = [
  { kind: "config-unreadable", position: { line: 3, column: 7 } },
  { kind: "config-unreadable", position: undefined },
  { kind: "manifest-not-read" },
  { kind: "old-package-patch", name: "openapi-fetch", to: "openapi-typesafe-fetch" },
  { kind: "import-map-not-editable", reference: "https://example.com/deps.json" },
  { kind: "entry-not-edited", field: "catalog", name: "a" },
  { kind: "name-collision", field: "dependencies", from: "a", to: "b" },
  { kind: "catalog-reference-kept", field: "dependencies", name: "a", catalog: "default" },
  { kind: "catalog-entry-outside", field: "dependencies", name: "a", catalog: "default" },
  { kind: "catalog-entry-missing", field: "dependencies", name: "a", catalog: "default" },
  { kind: "catalog-entry-in-use", catalog: "catalogs.legacy", name: "a" },
  { kind: "peer-dependency-renamed", name: "b" },
  { kind: "spec-kept", name: "b", spec: "latest" },
  { kind: "local-package", field: "dependencies", name: "openapi-fetch", spec: "workspace:*" },
  { kind: "override-names-package", field: "overrides", name: "a" },
  { kind: "setting-names-package", field: "pnpm.packageExtensions", name: "openapi-fetch" },
  {
    kind: "pattern-names-package",
    location: "jest.moduleNameMapper",
    value: "^openapi-fetch$",
    name: "openapi-fetch",
    to: "openapi-typesafe-fetch",
  },
  { kind: "versioned-command", location: "ci.yml:3" },
  { kind: "old-name-in-command", location: "ci.yml:4", word: "openapi-typescript" },
  { kind: "ignored-file-names-package", location: ".env:2", word: "openapi-typescript" },
  { kind: "script-not-shell", location: "ci.yml:9", shell: "python" },
  {
    kind: "reference-not-read",
    location: ".gitlab-ci.yml:4",
    reference: "!reference [.setup, script]",
  },
  { kind: "flags-in-variable", location: "Makefile:4", variable: "$(FLAGS)", flags: ["-it"] },
  {
    kind: "variable-not-only-generator",
    location: "Dockerfile:6",
    variable: "$GEN",
    flags: ["-it", "--redoc"],
  },
  { kind: "pinned-package", location: "scripts.setup", name: "openapi-fetch" },
  {
    kind: "old-package-file",
    location: "Makefile:2",
    path: "node_modules/openapi-typescript/x.js",
  },
  { kind: "command-string", line: 8, to: "npx openapi-typesafe a.yaml" },
  { kind: "options-not-inspected", line: 9 },
  { kind: "options-spread-not-inspected", line: 9 },
  { kind: "deep-import", line: 2, specifier: "b/x" },
  {
    kind: "old-package-import",
    line: 3,
    specifier: "../node_modules/openapi-fetch/x.js",
    name: "openapi-fetch",
    to: "openapi-typesafe-fetch",
  },
  { kind: "deep-target", location: "imports.#b", specifier: "b/x" },
  {
    kind: "old-package-path",
    location: "compilerOptions.paths.a.0",
    path: "./node_modules/openapi-fetch/dist/index.d.ts",
    to: "openapi-typesafe-fetch",
  },
  { kind: "dynamic-specifier", line: 2, value: `openapi-fetch\${x}`, to: "openapi-typesafe-fetch" },
  { kind: "string-names-package", line: 6, value: "openapi-fetch", to: "openapi-typesafe-fetch" },
  { kind: "old-peer-needed", dependent: "swr-openapi", peer: "openapi-fetch", range: ">=0.15" },
  { kind: "transform-not-rewritten", line: 4, reason: "other-callbacks" },
  { kind: "transform-not-rewritten", line: 4, reason: "not-a-function" },
  { kind: "transform-not-rewritten", line: 4, reason: "shared-function" },
  { kind: "transform-not-rewritten", line: 4, reason: "shared-options" },
  { kind: "transform-not-rewritten", line: 4, reason: "unknown-return" },
  { kind: "transform-not-rewritten", line: 4, reason: "typed-options" },
  { kind: "transform-not-rewritten", line: 4, reason: "spread-options" },
  { kind: "transform-not-rewritten", line: 4, reason: "in-spread" },
  { kind: "legacy-callback", line: 5, callback: "postTransform" },
  {
    kind: "container-not-known",
    location: "k8s/job.yaml:9",
    unknown: "image-program",
    renames: [{ from: "openapi-typescript", to: "openapi-typesafe" }],
  },
  {
    kind: "container-not-known",
    location: "compose.yaml:5",
    unknown: "other-file",
    renames: [{ from: "-it", to: "--immutable" }],
  },
  {
    kind: "compose-include-not-read",
    location: "compose.yaml:2",
    path: "a.yaml",
    problem: "not-in-project",
  },
  {
    kind: "compose-include-not-read",
    location: "compose.yaml:3",
    path: "b.yaml",
    problem: "cycle",
  },
  { kind: "compose-service-conflict", location: "compose.yaml:5", service: "gen" },
  {
    kind: "shared-container-text",
    location: "compose.yaml:4",
    renames: [{ from: "openapi-typescript", to: "openapi-typesafe" }],
  },
  {
    kind: "included-text-differs",
    location: "mk/gen.mk:2",
    readers: ["Makefile", "api/Makefile"],
    renames: [{ from: "-it", to: "--immutable" }],
  },
  {
    kind: "command-line-in-item",
    location: "k8s/job.yaml:7",
    renames: [
      { from: "openapi-typescript", to: "openapi-typesafe" },
      { from: "-it", to: "--immutable" },
    ],
  },
  ...UNCERTAIN_CAUSES.map(
    (cause): ManualStep => ({
      kind: "uncertain-make-text",
      location: "Makefile:2",
      cause,
      renames: [{ from: "openapi-typescript", to: "openapi-typesafe" }],
    }),
  ),
  {
    kind: "package-not-declared",
    line: 1,
    name: "openapi-typesafe-helpers",
    installers: ["openapi-fetch", "openapi-react-query"],
  },
];

describe("manualStepMessage", () => {
  it("manualStepMessage describes every kind of manual step", () => {
    expect(STEPS.map(manualStepMessage)).toMatchSnapshot();
  });

  // An earlier version gave every uncertain make text one reason (a computed rule head, a
  // recipe prefix or eval) and named no word: a line make rejects got the wrong reason.
  it("manualStepMessage gives each cause of uncertain make text its own reason, quoted", () => {
    const messages = STEPS.filter(({ kind }) => kind === "uncertain-make-text").map(
      manualStepMessage,
    );

    expect(new Set(messages).size).toBe(UNCERTAIN_CAUSES.length);
    expect(messages.every((message) => message.includes('"openapi-typescript"'))).toBe(true);
    expect(messages[0]).toContain("missing separator");
  });
});
