// The lint config as its own file writes it, for the readers that need its blocks as written and not
// as `oxlint --print-config` resolves them (levels such as "error", options not yet wrapped). The
// config is code (`oxlint.config.ts`), so Node runs it in a child process and prints its value.
import { spawnSync } from "node:child_process";
import { join } from "node:path";

/** The config file's name, at the top of a repo. */
export const CONFIG = "oxlint.config.ts";

/** The value `file` exports by default, as JSON text; it throws when Node cannot run the file. */
export const configTextAt = (file: string): string => {
  const ran = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      "const config = await import(process.argv[1]); process.stdout.write(JSON.stringify(config.default));",
      file,
    ],
    { encoding: "utf8", maxBuffer: 2 ** 28 },
  );

  if (ran.status !== 0) {
    throw new Error(`could not run ${file}: ${ran.stderr}`);
  }

  return ran.stdout;
};

/** The config of the repo at `root`, as JSON text. */
export const configText = (root: string): string => configTextAt(join(root, CONFIG));
