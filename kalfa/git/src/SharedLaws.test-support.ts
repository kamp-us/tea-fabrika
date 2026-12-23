// The laws every adapter of `Repository` passes (S1 to S48), in groups, and the index of those groups. `RepositoryTest.suite`
// runs every group; the memory adapter runs one group a file, through `part`. Each group is written in its own file,
// SharedLaws.<group>.test-support.ts, or for rebase and squash in Rebase.test-support.ts and Squash.test-support.ts (K7).
// A runner gives a `Subject`: how to seed a history into its own kind of store. Each law draws a texture, makes one
// history for each shape class from it, seeds each, and compares every answer with the model in History.test-support.ts.
// A subject that passes these laws answers as every other one does.
import { describe } from "@effect/vitest";

import * as Rebase from "./Rebase.test-support.ts";
import type { Run } from "./Rebase.test-support.ts";
import type { Subject, SuiteOptions } from "./RepositoryTest.test-support.ts";
import type { Laws } from "./SharedChecks.test-support.ts";
import { diffs } from "./SharedLaws.diffs.test-support.ts";
import { files } from "./SharedLaws.files.test-support.ts";
import { history } from "./SharedLaws.history.test-support.ts";
import { noWorkingCopy } from "./SharedLaws.no-working-copy.test-support.ts";
import { patchIdLaws } from "./SharedLaws.patch-ids.test-support.ts";
import { ranges } from "./SharedLaws.ranges.test-support.ts";
import { reads } from "./SharedLaws.reads.test-support.ts";
import { spans } from "./SharedLaws.spans.test-support.ts";
import { text } from "./SharedLaws.text.test-support.ts";
import { treeEdits } from "./SharedLaws.tree-edits.test-support.ts";
import { writes } from "./SharedLaws.writes.test-support.ts";
import * as Squash from "./Squash.test-support.ts";

/**
 * Every group of the shared laws, in the order the suite registers them. A new law joins a group; a new group needs its
 * memory file, `MemoryRepository.<group>.test.ts` (K6).
 */
export const GROUPS = {
  reads,
  history,
  spans,
  "no-working-copy": noWorkingCopy,
  "patch-ids": patchIdLaws,
  ranges,
  diffs,
  writes,
  files,
  text,
  "tree-edits": treeEdits,
  // Ticket 1936: the laws of `rebase` (S37 to S41) are in their own file, as the call is written once over the raw calls.
  rebase: Rebase.clean,
  "rebase-checks": Rebase.checks,
  "rebase-span": Rebase.span,
  // Ticket 1937: the laws of `squash` (S42 to S46) are in their own file, as the call is written once over the raw calls.
  squash: Squash.clean,
  "squash-empty": Squash.empty,
  "squash-checks": Squash.checks,
  "squash-span": Squash.span,
} as const satisfies Record<string, Laws>;

type Group = keyof typeof GROUPS;

const isGroup = (name: string): name is Group => Object.hasOwn(GROUPS, name);

/** The describe every adapter's laws sit in: one title, so a law's full name is the same in a part as in the suite. */
export const title = (name: string): string => `${name}: the shared laws of Repository`;

export const runOf = (options: SuiteOptions): Run => ({
  arbitrary: { runs: options.runs, seed: 119120 },
  timeout: options.timeout,
});

// The group a part file is named for, read from the last name of its path: `<Adapter>.<group>.test.ts`.
const PART_FILE = /(?:^|[\\/])[A-Za-z]+\.([^\\/]+)\.test\.ts$/;

/**
 * One group of the shared laws, in the file named for it: `MemoryRepository.<group>.test.ts` runs `<group>`. The group
 * comes from the file's own name, so a file cannot run a group other than the one it is named for, and a name that is no
 * group throws on load.
 */
export const part = (name: string, subject: Subject, options: SuiteOptions, file: string): void => {
  const group = PART_FILE.exec(file)?.[1];

  if (group === undefined || !isGroup(group)) {
    throw new Error(`${file} names no group of the shared laws: name it <Adapter>.<group>.test.ts`);
  }

  describe(title(name), () => {
    GROUPS[group](subject, runOf(options));
  });
};
