/**
 * A fresh home for one test file: a new empty `HOME` under the temp folder, and no XDG folder, so a test never
 * reads or writes the person's own settings. Every other variable, a toolchain's home among them, is kept.
 */
import { mkdtempSync } from "node:fs";
import { join } from "node:path";

/** The XDG base folders a program reads before `HOME`, dropped so it falls back to the fresh one. */
const XDG = ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"];

/**
 * Points `env.HOME` at a new empty folder under `temp` and drops the XDG folders.
 *
 * @category setup
 */
export const freshHome = (env: NodeJS.ProcessEnv, temp: string): void => {
  env.HOME = mkdtempSync(join(temp, "hh-"));

  for (const key of XDG) {
    delete env[key];
  }
};
