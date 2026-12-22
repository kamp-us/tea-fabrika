/**
 * The `globalSetup` file `base` names: it runs in main Vitest, never in a worker, once for each project. It makes the
 * project's run folder in the temp folder, hands its path to the workers as `runFolder`, and removes it when main
 * ends. A plain end runs the teardown it returns. On SIGINT or SIGTERM Vitest calls `process.exit()` and skips the
 * teardown, so an `exit` listener removes every run folder still there. Since Vitest 5.1.1 a worker is killed once
 * main is gone, so main, the process that outlives the workers, owns the removal.
 */
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { TestProject } from "vitest/node";

/** The key on `globalThis` that holds this process's run folders. Each project loads this file again, so module state
 *  is not shared between them; a `Symbol.for` key is. */
const KEY = Symbol.for("@kalfa/quality/vitest/run-folders");

/** Removes `folder` and every home in it. Synchronous, because an `exit` listener cannot wait; safe to call twice. */
const removeNow = (folder: string): void => rmSync(folder, { recursive: true, force: true });

/**
 * The run folders this process made and has not removed yet. The first call in a process puts the one `exit` listener
 * on it, which removes every folder still here, so many projects add one listener, not one each.
 */
const running = (): Set<string> => {
  const found: unknown = Reflect.get(globalThis, KEY);

  if (found instanceof Set) {
    return found;
  }

  const folders = new Set<string>();
  Reflect.set(globalThis, KEY, folders);
  process.on("exit", () => {
    for (const folder of folders) {
      removeNow(folder);
    }
  });

  return folders;
};

/**
 * Makes this project's run folder, provides it to the project's workers, and returns the teardown that removes it and
 * only it.
 *
 * @category setup
 */
export const setup = (project: Pick<TestProject, "provide">): (() => void) => {
  // Real, so a home in it is its own real path even where the temp folder is behind a link, as on a Mac. Native, because
  // plain `realpathSync` can keep a letter case the disk does not have, and `node:fs/promises` would then disagree.
  const folder = mkdtempSync(join(realpathSync.native(tmpdir()), "vr-"));
  running().add(folder);
  project.provide("runFolder", folder);

  return () => {
    removeNow(folder);
    running().delete(folder);
  };
};
