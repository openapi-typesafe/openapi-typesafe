#!/usr/bin/env node
// Compares the generator's speed with a base CLI (the fork base, openapi-typescript 7.13.0, or an
// older release) on the same machine. See README.md in this folder. It prints numbers only and
// never fails on them: CPU time on a shared machine is too noisy for a gate.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OURS_DEFAULT = path.join(HERE, "..", "..", "packages", "openapi-typesafe", "bin", "cli.js");
const RECORDER = pathToFileURL(path.join(HERE, "usage-recorder.mjs")).href;
const RUNS_DEFAULT = 3;
// Large documents need more than the default heap of some Node.js versions.
const HEAP_LIMIT_MB = 16_000;

/** The option sets the comparison runs by default, by the name the table shows. */
const OPTION_SETS = {
  default: [],
  "path-params-as-types": ["--path-params-as-types"],
  "enum-values": ["--enum-values"],
};

const CPU_COLUMNS = ["base cpu s", "ours cpu s", "cpu ratio"];
const MEMORY_COLUMNS = ["base MB", "ours MB", "MB ratio"];
const HEADER = ["document", "options", ...CPU_COLUMNS, ...MEMORY_COLUMNS];

const USAGE = `usage: node scripts/bench/speed.mjs --base <cli.js> [--ours <cli.js>] [--runs <n>]
       [--options <name>]... <document>...
option sets: ${Object.keys(OPTION_SETS).join(", ")} (all by default)`;

function parsedArguments() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      base: { type: "string" },
      ours: { type: "string", default: OURS_DEFAULT },
      runs: { type: "string", default: String(RUNS_DEFAULT) },
      options: { type: "string", multiple: true, default: Object.keys(OPTION_SETS) },
    },
  });
  const runs = Number(values.runs);
  const unknown = values.options.filter((name) => !(name in OPTION_SETS));
  if (!values.base || positionals.length === 0 || !(runs >= 1) || unknown.length > 0) {
    process.stderr.write(`${USAGE}\n`);
    process.exit(2);
  }
  return {
    base: values.base,
    ours: values.ours,
    runs,
    optionSets: values.options,
    documents: positionals,
  };
}

/** One generator run: its CPU seconds and peak memory in MB. Throws when the CLI fails. */
function measuredRun(cli, document, flags, workDirectory) {
  const usageFile = path.join(workDirectory, "usage.json");
  const output = path.join(workDirectory, "output.ts");
  // A usage file left by an earlier run must not pass for this one if this one writes none.
  rmSync(usageFile, { force: true });
  const heapLimit = `--max-old-space-size=${HEAP_LIMIT_MB}`;
  const args = [heapLimit, "--import", RECORDER, cli, document, "-o", output];
  const result = spawnSync(process.execPath, [...args, ...flags], {
    env: { ...process.env, BENCH_USAGE_FILE: usageFile },
    stdio: ["ignore", "ignore", "pipe"],
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(`${cli} failed on ${document} (exit ${result.status}):\n${result.stderr}`);
  }
  const usage = JSON.parse(readFileSync(usageFile, "utf8"));
  return { cpuSeconds: usage.cpuMicroseconds / 1e6, rssMegabytes: usage.maxRssKilobytes / 1024 };
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * The medians of both CLIs on one document and option set. The runs alternate between them, and
 * which CLI runs first alternates too, so neither always runs on a warmer or busier machine.
 */
function comparedCase(settings, document, flags, workDirectory) {
  const runs = { base: [], ours: [] };
  for (let run = 0; run < settings.runs; run += 1) {
    const order = run % 2 === 0 ? ["base", "ours"] : ["ours", "base"];
    for (const name of order) {
      runs[name].push(measuredRun(settings[name], document, flags, workDirectory));
    }
  }
  const medians = (list) => ({
    cpuSeconds: median(list.map((entry) => entry.cpuSeconds)),
    rssMegabytes: median(list.map((entry) => entry.rssMegabytes)),
  });
  return { base: medians(runs.base), ours: medians(runs.ours) };
}

function row(cells) {
  const padded = cells.map((cell, index) => (index < 2 ? cell.padEnd(24) : cell.padStart(10)));
  return `${padded.join(" ")}\n`;
}

function caseRow(document, optionSet, { base, ours }) {
  return row([
    path.basename(document).slice(0, 24),
    optionSet,
    base.cpuSeconds.toFixed(2),
    ours.cpuSeconds.toFixed(2),
    (ours.cpuSeconds / base.cpuSeconds).toFixed(2),
    base.rssMegabytes.toFixed(0),
    ours.rssMegabytes.toFixed(0),
    (ours.rssMegabytes / base.rssMegabytes).toFixed(2),
  ]);
}

function main() {
  const settings = parsedArguments();
  const workDirectory = mkdtempSync(path.join(tmpdir(), "bench-speed-"));
  process.stdout.write(`median of ${settings.runs} runs per CLI\n${row(HEADER)}`);
  try {
    for (const document of settings.documents) {
      for (const optionSet of settings.optionSets) {
        const compared = comparedCase(settings, document, OPTION_SETS[optionSet], workDirectory);
        process.stdout.write(caseRow(document, optionSet, compared));
      }
    }
  } finally {
    rmSync(workDirectory, { recursive: true, force: true });
  }
}

main();
