import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/** A type-checked program of domain modules, with test fixtures added as virtual files. */

const PACKAGE_ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const DOMAIN_DIRECTORY = path.join(PACKAGE_ROOT, "src", "domain");

/** The options the package's strict code compiles with. */
function compilerOptions(): ts.CompilerOptions {
  const configPath = path.join(PACKAGE_ROOT, "tsconfig.strict.json");
  const config = ts.readConfigFile(configPath, (file) => ts.sys.readFile(file));
  return ts.parseJsonConfigFileContent(config.config, ts.sys, PACKAGE_ROOT).options;
}

/** The path of a module of src/domain by its file name. */
export function domainPath(name: string): string {
  return path.normalize(path.join(DOMAIN_DIRECTORY, name));
}

/**
 * A program of the modules `names` (file names in src/domain) and of `extraFiles` (file name to
 * source), which may also replace a module of src/domain.
 */
export function domainProgram(
  names: readonly string[],
  extraFiles: ReadonlyMap<string, string>,
): ts.Program {
  const options = compilerOptions();
  const host = ts.createCompilerHost(options);
  const extra = new Map([...extraFiles].map(([name, code]) => [domainPath(name), code]));
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, version, ...rest) => {
    const code = extra.get(path.normalize(fileName));
    return code === undefined
      ? getSourceFile(fileName, version, ...rest)
      : ts.createSourceFile(fileName, code, version, true);
  };
  const fileExists = host.fileExists.bind(host);
  host.fileExists = (fileName) => extra.has(path.normalize(fileName)) || fileExists(fileName);
  const rootNames = [...names.map(domainPath), ...extra.keys()];
  return ts.createProgram({ rootNames, options, host });
}

/** The source file of the module `name` of src/domain in `program`. */
export function domainFile(program: ts.Program, name: string): ts.SourceFile {
  const file = program.getSourceFile(domainPath(name));
  if (file === undefined) {
    throw new Error(`${name} is not in the program`);
  }
  return file;
}
