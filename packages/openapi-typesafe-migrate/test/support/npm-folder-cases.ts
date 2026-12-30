/**
 * The options of npm and npx that name the folder whose program they run, before and after the
 * subcommand. `{name}` stands for the name of the program, so npm runs the same lines on a stub.
 */
export const NPM_FOLDER_COMMANDS: readonly string[] = [
  "npx --prefix web {name} a.yaml -o b.ts",
  "npx --prefix=web {name} a.yaml -o b.ts",
  "npx --yes --prefix web {name} a.yaml",
  "npx -C web {name} a.yaml",
  "npm --prefix web exec -- {name} a.yaml -o b.ts",
  "npm --prefix=web exec -- {name} a.yaml",
  "npm -C web exec -- {name} a.yaml",
  "npm --prefix web x -- {name} a.yaml",
  "npm exec --prefix web -- {name} a.yaml",
];
