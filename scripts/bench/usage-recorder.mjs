// Loaded with `node --import` into a generator run by `speed.mjs`. When the process exits, it
// writes the CPU time of all its threads and its peak memory to the file that
// `BENCH_USAGE_FILE` names. Node.js has no portable way to read a child's resource usage, so
// the child reports its own.
import { writeFileSync } from "node:fs";
import process from "node:process";

const usageFile = process.env.BENCH_USAGE_FILE;

if (usageFile !== undefined) {
  process.on("exit", () => {
    const { user, system } = process.cpuUsage();
    const usage = {
      cpuMicroseconds: user + system,
      maxRssKilobytes: process.resourceUsage().maxRSS,
    };
    writeFileSync(usageFile, JSON.stringify(usage));
  });
}
