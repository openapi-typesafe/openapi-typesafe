import type { KeptCase, ProgramCase } from "./javascript-command-cases.js";

/** Files of Python that start the generator, and strings beside them that start nothing. */

const SUB = "import subprocess\n";
const VALUES = 'spec = "a b.yaml"\nout = "b.ts"\n';
const GEN = "npx openapi-typescript";
const LIST = '"openapi-typescript", "a.yaml", "-it"';

/** Commands that are renamed, with their flags; python runs each before and after. */
export const RENAMED_PYTHON: readonly ProgramCase[] = [
  ["a list", `${SUB}subprocess.run(["npx", ${LIST}], check=True)\n`],
  ["a tuple", `${SUB}subprocess.check_call(("npx", ${LIST}))\n`],
  [
    "a list over lines with values",
    `${SUB}${VALUES}subprocess.run(\n    [\n        'npx',\n        "openapi-typescript",  # it's\n        str(spec), "-o", out,\n        "-it",\n    ],\n    cwd=".",\n)\n`,
  ],
  ["a line of a shell", `${SUB}subprocess.run("${GEN} a.yaml -it", shell=True, check=True)\n`],
  [
    "a line with fields",
    `${SUB}${VALUES}subprocess.run(f"${GEN} '{spec}' -o {out} -it", shell=True)\n`,
  ],
  [
    "joined strings",
    `${SUB}subprocess.run("npx "\n    "openapi-typescript a.yaml " + "-it", shell=True)\n`,
  ],
  [
    "a line after an empty string",
    `${SUB}subprocess.run("" "${GEN} a.yaml " + "" + "-it", shell=True)\n`,
  ],
  [
    "a path of its parts",
    `import os\nos.system(f"${GEN} -it {os.path.join(os.curdir, 'a.yaml')}")\n`,
  ],
  [
    "a path of an imported function",
    `import os\nfrom os.path import exists, join\nos.system(f"${GEN} -it {join('x', 'a.yaml')}")\n`,
  ],
  ["a line for os.system", `import os\nos.system("${GEN} a.yaml -it")\n`],
  ["a module of another name", `import subprocess as sp\nsp.check_output(["npx", ${LIST}])\n`],
  ["an imported function", `from subprocess import check_call, run as sh\nsh(["npx", ${LIST}])\n`],
  [
    "functions of asyncio",
    `import asyncio\nasync def main():\n    p = await asyncio.create_subprocess_exec("npx", ${LIST}, cwd=".")\n    await p.wait()\nasyncio.run(main())\n`,
  ],
  [
    "a program that which finds",
    `import shutil\n${SUB}npx = shutil.which("npx") or "npx"\nsubprocess.run([npx, ${LIST}])\n`,
  ],
  [
    "a file with raw strings that hold quotes",
    `${SUB}import re\nA = re.compile(r"[^\\s\\"']+")\nB = r'["\\']x\\\\'\nsubprocess.run(["npx", ${LIST}])\n`,
  ],
  [
    "a program by the system",
    `import os\n${SUB}npx = "npx.cmd" if os.name == "nt" else "npx"\nsubprocess.run([npx, ${LIST}])\n`,
  ],
];

const RUN = 'subprocess.run(["openapi-typescript", "a.yaml", "-it"])\n';

/** Lookups that guard a run: python finds the one generator that is installed before and after. */
export const LOOKUP_PYTHON: readonly ProgramCase[] = [
  ["a condition", `import shutil\n${SUB}if shutil.which("openapi-typescript"):\n    ${RUN}`],
  [
    "a condition with not",
    `from shutil import which\n${SUB}if not which('openapi-typescript'):\n    raise SystemExit(0)\n${RUN}`,
  ],
  [
    "a name that conditions read",
    `import shutil\n${SUB}tool = shutil.which("openapi-typescript")\nif not tool:\n    raise SystemExit(0)\n${RUN}`,
  ],
  [
    "a condition with and",
    `import shutil\n${SUB}if shutil.which("npx") and shutil.which("openapi-typescript"):\n    ${RUN}`,
  ],
  [
    "a condition over lines",
    `import shutil\n${SUB}if (\n    shutil.which("npx")\n    and shutil.which("openapi-typescript")\n):\n    ${RUN}`,
  ],
  [
    "a cast",
    `import shutil\n${SUB}has = bool(shutil.which("openapi-typescript"))\nif has:\n    ${RUN}`,
  ],
  [
    "a run of which",
    `${SUB}if subprocess.run(["which", "openapi-typescript"]).returncode == 0:\n    ${RUN}`,
  ],
  [
    "a comparison",
    `import shutil\n${SUB}found = shutil.which("openapi-typescript") is not None\nif found:\n    ${RUN}`,
  ],
];

/** Lookups that keep the old name: the program they find is run, or the run is not seen. */
export const KEPT_LOOKUPS_PYTHON: readonly ProgramCase[] = [
  [
    "a function that gives it",
    `import shutil\nfind = lambda: shutil.which("openapi-typescript")\n`,
  ],
  [
    "a result that is run",
    `import shutil\n${SUB}tool = shutil.which("openapi-typescript")\nsubprocess.run([tool, "a.yaml"])\n`,
  ],
  [
    "an output that is run",
    `${SUB}p = subprocess.check_output(["which", "openapi-typescript"]).decode().strip()\nsubprocess.run([p, "a.yaml", "-it"])\n`,
  ],
  [
    "a list in a variable",
    `import shutil\n${SUB}cmd = ["openapi-typescript", "a"] if shutil.which("openapi-typescript") else ["npx", "openapi-typescript", "a"]\nsubprocess.run(cmd)\n`,
  ],
];

/** Commands whose name stays with a step that names what blocks it. */
export const KEPT_PYTHON: readonly KeptCase[] = [
  ["an empty word", `${SUB}subprocess.run(["npx", "openapi-typescript", "a", ""])\n`, '""'],
  [
    "words joined beside an import of os.path",
    `${SUB}from os.path import exists\nsubprocess.run(f"${GEN} {' '.join(args)}", shell=True)\n`,
    "{' '.join(args)}",
  ],
  [
    "words joined at the end",
    `${SUB}from os.path import join\nsubprocess.run("${GEN} " + " ".join(args), shell=True)\n`,
    '" ".join(args)',
  ],
  [
    "a join of shlex",
    `import os\nfrom os.path import exists\nfrom shlex import join\nos.system(f"${GEN} {join(args)} -o b.ts")\n`,
    "{join(args)}",
  ],
  [
    "a second join",
    `import os\nfrom os.path import join\ndef gen(join):\n    os.system(f"${GEN} {join(args)} -o b.ts")\n`,
    "{join(args)}",
  ],
  ["a spread", `${SUB}subprocess.run(["npx", "openapi-typescript", "a", *flags])\n`, "*flags"],
  [
    "a value and a spread",
    `${SUB}subprocess.run(["npx", "openapi-typescript", str(spec), *flags])\n`,
    "*flags",
  ],
  [
    "a list and more",
    `${SUB}subprocess.run(["npx", "openapi-typescript", "a"] + flags)\n`,
    "+ flags",
  ],
  [
    "a word of a condition",
    `${SUB}subprocess.run(["npx", "openapi-typescript", "a", "-it" if x else "-t"])\n`,
    '"-it" if x else "-t"',
  ],
  ["a field at a flag place", `${SUB}subprocess.run(f"${GEN} a {flags}", shell=True)\n`, "{flags}"],
  ["the one field of a line", `${SUB}subprocess.run(f"${GEN} {args}", shell=True)\n`, "{args}"],
  [
    "a name of several words",
    `${SUB}args = "a.yaml -it"\nsubprocess.run(f"${GEN} {args} -o b.ts", shell=True)\n`,
    "{args}",
  ],
  ["a name joined at the end", `${SUB}subprocess.run("${GEN} a " + args, shell=True)\n`, "args"],
  [
    "a held program and a spread",
    `${SUB}npx = "npx"\nsubprocess.run([npx, "openapi-typescript", *flags])\n`,
    "*flags",
  ],
  [
    "a list over lines and more",
    `${SUB}subprocess.run(\n    ["npx", "openapi-typescript", "a"]\n    + extra,\n)\n`,
    "+ extra",
  ],
  [
    "a name that holds a flag",
    `${SUB}FLAG = "-it"\nsubprocess.run(["npx", "openapi-typescript", "a", FLAG])\n`,
    "FLAG",
  ],
];

const CALL = `subprocess.run(["npx", ${LIST}])\n`;
const KNOWN = `subprocess.run([npx, ${LIST}])\n`;

/** Texts that this file does not start for sure: they never change. */
export const UNCHANGED_PYTHON: readonly ProgramCase[] = [
  [
    "a second parameter of a lambda",
    `import subprocess\nf = lambda a, subprocess: subprocess.run("${GEN} a -it", shell=True)\n`,
  ],
  [
    "a name of a case",
    `import subprocess\nmatch x:\n    case subprocess:\n        subprocess.run("${GEN} a -it", shell=True)\n`,
  ],
  ["a method of another object", `${SUB}job.run(["npx", ${LIST}])\n`],
  [
    "a function of its own",
    `from subprocess import run\ndef run(words):\n    pass\nrun(["npx", ${LIST}])\n`,
  ],
  ["a module that a parameter hides", `${SUB}def f(subprocess):\n    ${CALL}`],
  ["a module that a loop hides", `${SUB}for a, subprocess in x:\n    ${CALL}`],
  ["a module that is not imported", CALL],
  ["a program that a parameter gives", `${SUB}def f(npx):\n    ${KNOWN}`],
  ["a program with two values", `${SUB}npx = "npx"\nif x: npx = "npm"\n${KNOWN}`],
  [
    "a program that another command finds",
    `import shutil\n${SUB}npx = shutil.which("npx") or find()\n${KNOWN}`,
  ],
  [
    "a program that the environment may give",
    `import os\n${SUB}npx = os.environ.get("NPX", "npx")\n${KNOWN}`,
  ],
  ["a program set again in a branch", `${SUB}npx = "npx"\nif x:\n    npx = find()\n${KNOWN}`],
  ["a program that a loop gives", `${SUB}for npx in ("npx", "pnpm"):\n    ${KNOWN}`],
  [
    "a program that a comprehension gives",
    `${SUB}npx = "npx"\nx = [${KNOWN.trim()} for npx in y]\n`,
  ],
  [
    "a program that a class attribute sets too",
    `${SUB}npx = "npx"\nclass Tool:\n    npx = "echo"\n    ${KNOWN}`,
  ],
  [
    "a program that is a member",
    `${SUB}class Tool:\n    npx = "npx"\n    def f(self):\n        subprocess.run([self.npx, ${LIST}])\n`,
  ],
  ["a module set to another value", `${SUB}subprocess = Fake()\n${CALL}`],
  ["a module of two imports", `${SUB}import fake as subprocess\n${CALL}`],
  ["a module that a block sets", `${SUB}with fake() as subprocess:\n    ${CALL}`],
  [
    "the generator in a name",
    `${SUB}TOOL = "openapi-typescript"\nsubprocess.run([TOOL, "a", "-it"])\n`,
  ],
  ["a message", `${SUB}print("Run ${GEN} a.yaml")\n`],
  ["a doc string", `${SUB}"""\n${CALL}"""\n`],
  ["a comment", `${SUB}# ${CALL}`],
  ["a call in a string", `${SUB}x = 'subprocess.run(["npx", ${LIST}])'\n`],
  ["a line that no shell gets", `${SUB}subprocess.run("${GEN} a.yaml -it")\n`],
  ["a held command", `${SUB}cmd = ["npx", ${LIST}]\nsubprocess.run(cmd)\n`],
  ["a version", `${SUB}subprocess.run(["npx", "openapi-typescript@7", "a", "-it"])\n`],
  ["a filled string", `${SUB}subprocess.run("${GEN} %s -it" % spec, shell=True)\n`],
  ["a file with an open bracket", `${SUB}${CALL}x = [\n`],
  ["a file with an open quote", `${SUB}${CALL}x = "\n`],
];
